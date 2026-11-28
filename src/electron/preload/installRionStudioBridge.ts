import type { RionStudioApi } from "../../shared/api";
import {
  RION_API_EVENT_METHODS,
  RION_API_INVOKE_METHODS,
  RION_API_NOTIFY_METHODS,
  type RionApiEventMethod
} from "../ipc/apiMethods";
import { bridgeErrorFromPayload, normalizeRionBridgeError } from "../ipc/errors";
import {
  parseEventEnvelope,
  parseInvokeResponse,
  RION_IPC_CHANNELS
} from "../ipc/protocol";

export const RION_STUDIO_GLOBAL = "rionStudio";

type IpcRendererListener = (event: unknown, envelope: unknown) => void;

export interface ElectronIpcRendererPort {
  invoke: (channel: string, request: unknown) => Promise<unknown>;
  send: (channel: string, request: unknown) => void;
  on: (channel: string, listener: IpcRendererListener) => void;
  removeListener: (channel: string, listener: IpcRendererListener) => void;
}

export interface ElectronContextBridgePort {
  exposeInMainWorld: (apiKey: string, api: unknown) => void;
}

type EventCallback = (...payload: unknown[]) => void;

/**
 * Multiplexes every event method over one channel listener.
 *
 * All 26 event methods share `RION_IPC_CHANNELS.event`, so one listener per
 * subscription exceeded Node's default `maxListeners` of 10 -- emitting a
 * warning in every session that would mask a genuine listener leak -- and made
 * each delivered event parse its envelope once per subscribed method.
 */
function createEventRouter(ipcRenderer: ElectronIpcRendererPort) {
  // Each subscription owns its own entry, so subscribing one function twice
  // and cancelling one subscription keeps the other delivering.
  const callbacksByMethod = new Map<
    RionApiEventMethod,
    Set<Readonly<{ callback: EventCallback }>>
  >();
  let attached = false;
  const listener: IpcRendererListener = (_event, candidate) => {
    const envelope = parseEventEnvelope(candidate);
    if (!envelope) return;
    const callbacks = callbacksByMethod.get(envelope.method as RionApiEventMethod);
    if (!callbacks) return;
    // A throwing subscriber must not starve the others of this event; the
    // first failure still surfaces once every subscriber has observed it.
    let failed = false;
    let failure: unknown;
    for (const { callback } of [...callbacks]) {
      try {
        callback(...envelope.payload as unknown[]);
      } catch (error) {
        if (!failed) failure = error;
        failed = true;
      }
    }
    if (failed) throw failure;
  };
  return (method: RionApiEventMethod, callback: EventCallback): (() => void) => {
    let callbacks = callbacksByMethod.get(method);
    if (!callbacks) {
      callbacks = new Set();
      callbacksByMethod.set(method, callbacks);
    }
    const subscription = Object.freeze({ callback });
    callbacks.add(subscription);
    if (!attached) {
      attached = true;
      ipcRenderer.on(RION_IPC_CHANNELS.event, listener);
    }
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const current = callbacksByMethod.get(method);
      if (!current) return;
      current.delete(subscription);
      if (current.size === 0) callbacksByMethod.delete(method);
      if (callbacksByMethod.size === 0 && attached) {
        attached = false;
        ipcRenderer.removeListener(RION_IPC_CHANNELS.event, listener);
      }
    };
  };
}

export function createRionStudioPreloadApi(
  ipcRenderer: ElectronIpcRendererPort
): Readonly<RionStudioApi> {
  const api: Record<string, unknown> = {};
  for (const method of Object.keys(RION_API_INVOKE_METHODS)) {
    api[method] = async (...args: unknown[]) => {
      const response = parseInvokeResponse(await ipcRenderer.invoke(
        RION_IPC_CHANNELS.invoke,
        { method, args }
      ));
      if (!response.ok) throw bridgeErrorFromPayload(response.error);
      return response.value;
    };
  }
  for (const method of Object.keys(RION_API_NOTIFY_METHODS)) {
    api[method] = (...args: unknown[]) => {
      ipcRenderer.send(RION_IPC_CHANNELS.notify, { method, args });
    };
  }
  const subscribe = createEventRouter(ipcRenderer);
  for (const method of Object.keys(RION_API_EVENT_METHODS) as RionApiEventMethod[]) {
    api[method] = (callback: EventCallback) => subscribe(method, callback);
  }
  return Object.freeze(api) as unknown as Readonly<RionStudioApi>;
}

/**
 * contextBridge copies a thrown Error with its message only, dropping `code`,
 * so the page could never localize a failure by code. A plain object keeps
 * both fields when it crosses into the page.
 */
function transferableBridgeError(error: unknown): Readonly<{
  name: "RionBridgeError";
  code: string;
  message: string;
}> {
  const payload = normalizeRionBridgeError(error);
  return Object.freeze({ name: "RionBridgeError", code: payload.code, message: payload.message });
}

export function installRionStudioPreloadBridge(
  contextBridge: ElectronContextBridgePort,
  ipcRenderer: ElectronIpcRendererPort
): Readonly<RionStudioApi> {
  const api = createRionStudioPreloadApi(ipcRenderer);
  const exposed: Record<string, unknown> = { ...api };
  for (const method of Object.keys(RION_API_INVOKE_METHODS)) {
    const invoke = (api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[method];
    exposed[method] = (...args: unknown[]) => invoke(...args).catch((error: unknown) => {
      throw transferableBridgeError(error);
    });
  }
  contextBridge.exposeInMainWorld(RION_STUDIO_GLOBAL, Object.freeze(exposed));
  return api;
}
