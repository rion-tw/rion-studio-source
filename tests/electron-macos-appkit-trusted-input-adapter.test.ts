import { compatibleModifierEvidenceForTest } from "./helpers/compatibleInputReceipt";
import type { ChromiumCompatibleInputPort } from "../src/electron/main/chromiumCompatibleInput";
import type { BrowserAction } from "../src/shared/generated";
import { describe, expect, it, vi } from "vitest";
import { NUMPAD_MACRO_KEY_CODES } from "../src/shared/macroKeys";

import { commonMacroKeyCodes } from
  "../src/renderer/src/features/macros/macroUtils";
import type {
  ChromiumRoleTrustedInputArmEnvelope,
  ChromiumRoleTrustedInputDomReceipt
} from "../src/electron/ipc/chromiumRoleTrustedInputProtocol";
import type { ChromiumNativeTrustedInputRequest } from
  "../src/electron/main/chromiumTrustedInputCoordinator";
import {
  recentTrustedInputTerminals,
  resetTrustedInputTerminalJournalForTest
} from "../src/electron/main/chromiumTrustedInputTerminalJournal";
import {
  MACOS_APPKIT_TRUSTED_KEY_CODES,
  MacosAppKitTrustedInputAdapter,
  type AppKitNativeKeySubmissionReceipt,
  type AppKitNativeMouseSubmissionReceipt,
  type MacosAppKitTrustedInputIpcEventPort,
  type MacosAppKitTrustedInputIpcMainPort
} from "../src/electron/main/macosAppKitTrustedInputAdapter";
import type {
  ChromiumRoleOverlayFrameIdentity,
  ChromiumRoleOverlayLifecycleEvent
} from "../src/electron/main/chromiumRoleSurfaceRegistry";

const INPUT_SEQUENCE_1 = "00000000-0000-4000-8000-000000000001";
const INPUT_SEQUENCE_2 = "00000000-0000-4000-8000-000000000002";

function nativeRequest(
  requestId: string,
  action: BrowserAction,
  overrides: Partial<ChromiumNativeTrustedInputRequest> = {}
): ChromiumNativeTrustedInputRequest {
  return {
    requestId,
    roleId: "role-1",
    inputEpoch: 1,
    intent: "normal",
    scheduledAtMs: 1_000,
    deadlineMs: 2_000,
    surfaceGeneration: 1,
    expectedInputNeutralityBefore: true,
    expectedInputNeutralityAfter: action.type === "key" && action.phase === "hold"
      ? false
      : true,
    action,
    ...overrides
  };
}

function keyAction(
  phase: "tap" | "hold" | "release" = "tap"
): Extract<BrowserAction, { type: "key" }> {
  return {
    type: "key",
    phase,
    key: "a",
    code: "KeyA",
    modifiers: ["primary"],
    exactModifierCodes: null,
    modifierOwnership: "synthetic",
    ownerId: "macro-1"
  };
}

function clickAction(
  button: "left" | "middle" | "right" = "left"
): Extract<BrowserAction, { type: "click" }> {
  return {
    type: "click",
    anchor: null,
    unit: "px",
    x: 100.25,
    y: 200.75,
    button
  };
}

function harness(options: Readonly<{
  compatibility?: ChromiumCompatibleInputPort;
  focusChangeAtProbe?: number;
  resolvedClick?: Readonly<{
    clientX: number;
    clientY: number;
    zoomFactor: number;
  }>;
  zoomFactor?: number;
  slotOffset?: Readonly<{ x: number; y: number }>;
  targetFlipped?: boolean;
}> = {}) {
  let nowMs = 1_100;
  let nextSequence = 0;
  let dispatchSequence = 0;
  const controls: Array<ChromiumRoleTrustedInputArmEnvelope | { readonly kind: "cancel" }> = [];
  const frame = Object.freeze({ frameToken: "frame-token-1" });
  const frameIdentity: ChromiumRoleOverlayFrameIdentity = Object.freeze({
    roleId: "role-1",
    generation: 1,
    frame,
    frameToken: frame.frameToken,
    documentInstanceId: "document-1"
  });
  const sender = Object.freeze({ id: 9 });
  const event: MacosAppKitTrustedInputIpcEventPort = {
    sender,
    senderFrame: frame
  };
  let lifecycle: ((event: ChromiumRoleOverlayLifecycleEvent) => void) | null = null;
  const timerCallbacks = new Map<number, () => void>();
  let timerId = 0;
  const cancelTimer = vi.fn((handle: unknown) => {
    if (typeof handle === "number") timerCallbacks.delete(handle);
  });
  const identity = {
    logicalWindowId: "window-1",
    launchGeneration: "launch-1",
    nativeGeneration: 1
  };
  const keySubmissions: unknown[] = [];
  const mouseSubmissions: unknown[] = [];
  const mouseReceipts: AppKitNativeMouseSubmissionReceipt[] = [];
  let nativeFocusNeutral = true;
  let nativeProbeCount = 0;
  let nativePhysicalModifierCodes: readonly string[] = [];
  let nativePhysicalInputSequence = 0;
  let nativePhysicalKeyDownSequence = 0;
  let nativePhysicalKeyUpSequence = 0;
  let targetReceivesPhysicalInput = false;
  let nativeMouseOffset = { x: 0, y: 0 };
  let nativeAppKitPointOffset = { x: 0, y: 0 };
  const zoomFactor = options.zoomFactor ?? 1.25;
  const resolvedClick = options.resolvedClick ?? {
    clientX: 100,
    clientY: 200,
    zoomFactor
  };
  const slotOffset = options.slotOffset ?? { x: 73, y: 57 };
  const targetFlipped = options.targetFlipped ?? true;
  const native = {
    probeCdpInputSurface: () => {
      if (++nativeProbeCount === options.focusChangeAtProbe) nativeFocusNeutral = false;
      return ({
      roleId: "role-1",
      surfaceGeneration: 1,
      nativeGeneration: 1,
      targetAttached: true,
      targetWindowIsKey: false,
      keyWindowAddress: "11",
      keyWindowFirstResponderAddress: "12",
      targetWindowAddress: "13",
      targetWindowFirstResponderAddress: nativeFocusNeutral ? "14" : "15",
      physicalModifierCodes: nativePhysicalModifierCodes,
      physicalInputSequence: String(nativePhysicalInputSequence),
      physicalKeyDownSequence: String(nativePhysicalKeyDownSequence),
      physicalKeyUpSequence: String(nativePhysicalKeyUpSequence),
      targetReceivesPhysicalInput,
      targetX: 0,
      targetY: 0,
      targetWidth: 800,
      targetHeight: 560
    });
    },
    submitNativeBackgroundKey: (
      _expected: typeof identity,
      request: Readonly<{
        requestId: string; roleId: string; surfaceGeneration: number;
        inputEpoch: string; deadlineMs: string;
        eventType: "rawKeyDown" | "keyUp"; code: string;
        modifierFlags: number; repeat: boolean;
      }>
    ): AppKitNativeKeySubmissionReceipt => {
      keySubmissions.push(request);
      dispatchSequence += 1;
      return {
        status: "submitted",
        requestId: String(request.requestId),
        roleId: String(request.roleId),
        surfaceGeneration: Number(request.surfaceGeneration),
        inputEpoch: String(request.inputEpoch),
        nativeGeneration: 1,
        dispatchSequence: String(dispatchSequence),
        submittedAtMs: String(nowMs),
        withinDeadline: true,
        dispatchedEventCount: 1,
        modifierFlags: /^F(?:[1-9]|1[0-9]|20)$/u.test(request.code) ||
          request.code.startsWith("Arrow") ||
          ["Insert", "Delete", "Home", "End", "PageUp", "PageDown"]
            .includes(request.code)
          ? request.modifierFlags | (1 << 23)
          : request.modifierFlags,
        targetAttached: true,
        focusNeutral: nativeFocusNeutral,
        keyWindowPreserved: true,
        keyWindowFirstResponderPreserved: true,
        targetFirstResponderPreserved: true,
        targetX: 0,
        targetY: 0,
        targetWidth: 800,
        targetHeight: 560,
        eventType: request.eventType,
        code: String(request.code),
        virtualKeyCode: 0,
        repeat: request.repeat
      };
    },
    submitNativeBackgroundMouse: (
      _expected: typeof identity,
      request: Readonly<{
        requestId: string; roleId: string; surfaceGeneration: number;
        inputEpoch: string; deadlineMs: string; clientX: number;
        clientY: number; zoomFactor: number; button: number;
        modifierFlags: number;
      }>
    ): AppKitNativeMouseSubmissionReceipt => {
      mouseSubmissions.push(request);
      dispatchSequence += 1;
      const targetX = 0;
      const targetY = 0;
      const targetWidth = 800;
      const targetHeight = 560;
      const appKitPointX = targetX + request.clientX * request.zoomFactor +
        nativeAppKitPointOffset.x;
      const appKitPointY = (targetFlipped
        ? targetY + request.clientY * request.zoomFactor
        : targetY + targetHeight - request.clientY * request.zoomFactor) +
        nativeAppKitPointOffset.y;
      const receipt: AppKitNativeMouseSubmissionReceipt = {
        status: "submitted",
        requestId: String(request.requestId),
        roleId: String(request.roleId),
        surfaceGeneration: Number(request.surfaceGeneration),
        inputEpoch: String(request.inputEpoch),
        nativeGeneration: 1,
        dispatchSequence: String(dispatchSequence),
        submittedAtMs: String(nowMs),
        withinDeadline: true,
        dispatchedEventCount: 2,
        modifierFlags: request.modifierFlags,
        targetAttached: true,
        focusNeutral: nativeFocusNeutral,
        keyWindowPreserved: true,
        keyWindowFirstResponderPreserved: true,
        targetFirstResponderPreserved: true,
        targetX,
        targetY,
        targetWidth,
        targetHeight,
        button: Number(request.button),
        clientX: request.clientX + nativeMouseOffset.x,
        clientY: request.clientY + nativeMouseOffset.y,
        zoomFactor: request.zoomFactor,
        appKitPointX,
        appKitPointY,
        windowPointX: slotOffset.x + appKitPointX,
        windowPointY: slotOffset.y + appKitPointY,
        targetFlipped
      };
      mouseReceipts.push(receipt);
      return receipt;
    }
  };
  const cdpTerminalListeners = new Set<(event: never) => void>();
  const cdp = {
    dispatchKey: async (_frame: unknown, effect: Readonly<{
      phase: "rawKeyDown" | "keyUp";
      code: string;
      activeCodes: readonly string[];
      autoRepeat: boolean;
    }>) => {
      const flags = effect.activeCodes.reduce((value, code) => value |
        (code.startsWith("Shift") ? 1 << 17
          : code.startsWith("Control") ? 1 << 18
            : code.startsWith("Alt") ? 1 << 19
              : code.startsWith("Meta") ? 1 << 20 : 0), 0);
      native.submitNativeBackgroundKey(identity, {
        requestId: `cdp-${keySubmissions.length + 1}`,
        roleId: "role-1",
        surfaceGeneration: 1,
        inputEpoch: "7",
        deadlineMs: String(nowMs + 1_000),
        eventType: effect.phase,
        code: effect.code,
        modifierFlags: flags,
        repeat: effect.autoRepeat
      });
      return { roleId: "role-1", surfaceGeneration: 1,
        documentInstanceId: "document-1", acceptedCommandCount: 1,
        requiresTrustedDomReceipt: true as const };
    },
    dispatchMouse: async (_frame: unknown, input: Readonly<{
      x: number; y: number; button: "left" | "middle" | "right";
      modifierCodes: readonly string[];
    }>) => {
      const flags = input.modifierCodes.reduce((value, code) => value |
        (code.startsWith("Shift") ? 1 << 17
          : code.startsWith("Control") ? 1 << 18
            : code.startsWith("Alt") ? 1 << 19
              : code.startsWith("Meta") ? 1 << 20 : 0), 0);
      native.submitNativeBackgroundMouse(identity, {
        requestId: `cdp-mouse-${mouseSubmissions.length + 1}`,
        roleId: "role-1",
        surfaceGeneration: 1,
        inputEpoch: "7",
        deadlineMs: String(nowMs + 1_000),
        clientX: input.x,
        clientY: input.y,
        zoomFactor,
        button: input.button === "left" ? 0 : input.button === "middle" ? 1 : 2,
        modifierFlags: flags
      });
      return { roleId: "role-1", surfaceGeneration: 1,
        documentInstanceId: "document-1", acceptedCommandCount: 2,
        requiresTrustedDomReceipt: true as const };
    },
    subscribeTerminal: (listener: (event: never) => void) => {
      cdpTerminalListeners.add(listener);
      return () => { cdpTerminalListeners.delete(listener); };
    }
  };
  let ipcListener: ((event: MacosAppKitTrustedInputIpcEventPort, value: unknown) => void)
    | null = null;
  const ipcMain: MacosAppKitTrustedInputIpcMainPort = {
    on: (_channel, listener) => { ipcListener = listener; },
    removeListener: vi.fn((_channel, listener) => {
      if (ipcListener === listener) ipcListener = null;
    })
  };
  const adapter = new MacosAppKitTrustedInputAdapter({
    hosts: { resolve: () => ({ identity, native }) },
    surfaces: {
      authorizeTrustedInputFrame: (candidateSender, candidateFrame, token) => {
        if (candidateSender !== sender || candidateFrame !== frame || token !== frame.frameToken) {
          throw new Error("unauthorized frame");
        }
        return frameIdentity;
      },
      currentTrustedInputFrame: () => frameIdentity,
      sendTrustedInputControl: (_expected, control) => {
        controls.push(control as ChromiumRoleTrustedInputArmEnvelope);
      },
      subscribeTrustedInputLifecycle: (listener) => {
        lifecycle = listener;
        return () => { lifecycle = null; };
      }
    },
    cdp,
    compatibility: options.compatibility,
    clicks: { resolve: () => resolvedClick },
    nowMs: () => nowMs,
    timers: {
      schedule: (callback) => {
        timerId += 1;
        timerCallbacks.set(timerId, callback);
        return timerId;
      },
      cancel: cancelTimer
    },
    createInputSequence: () => {
      nextSequence += 1;
      return nextSequence === 1 ? INPUT_SEQUENCE_1 : INPUT_SEQUENCE_2;
    }
  });
  adapter.register(ipcMain);

  const arm = (
    physicalModifierCodes: readonly string[] = []
  ): ChromiumRoleTrustedInputArmEnvelope => {
    const control = controls.find((candidate) => candidate.kind === "arm");
    if (!control || control.kind !== "arm") throw new Error("missing arm");
    adapter.receive(event, {
      kind: "armed",
      roleId: control.roleId,
      generation: control.generation,
      frameToken: control.frameToken,
      inputSequence: control.inputSequence,
      expectedEventCount: control.expectedEvents.length,
      modifierDisposition: "dispatch",
      modifierProjectionCodes:
        control.shortcutSuppression?.modifierProjectionCodes.filter(code =>
          physicalModifierCodes.includes(code)) ?? [],
      physicalModifierCodes
    });
    return control;
  };
  const domReceipt = (
    control: ChromiumRoleTrustedInputArmEnvelope,
    index: number,
    overrides: Partial<ChromiumRoleTrustedInputDomReceipt> = {}
  ): ChromiumRoleTrustedInputDomReceipt => {
    const expected = control.expectedEvents[index]!;
    return {
      kind: "input",
      roleId: control.roleId,
      generation: control.generation,
      frameToken: control.frameToken,
      inputSequence: control.inputSequence,
      observationSequence: index + 1,
      isTrusted: true,
      ...expected,
      ...(expected.type === "mousedown" || expected.type === "mouseup" ||
        expected.type === "click" || expected.type === "auxclick" ||
        expected.type === "contextmenu"
        ? { clientX: 100, clientY: 200 }
        : {}),
      ...overrides
    };
  };
  const receiptAll = (control: ChromiumRoleTrustedInputArmEnvelope): void => {
    control.expectedEvents.forEach((_expected, index) => {
      adapter.receive(event, domReceipt(control, index));
    });
  };
  return {
    adapter,
    cdp,
    arm,
    cancelTimer,
    controls,
    domReceipt,
    event,
    frameIdentity,
    fireDeadline: () => {
      nowMs = 2_000;
      [...timerCallbacks.values()][0]?.();
    },
    ipcListener: () => ipcListener,
    keySubmissions,
    nativeProbeCount: () => nativeProbeCount,
    mouseReceipts,
    mouseSubmissions,
    setNativePhysicalModifierCodes: (codes: readonly string[]) => {
      nativePhysicalModifierCodes = Object.freeze([...codes]);
    },
    recordPhysicalInput: (
      projectedDomEvents = 1,
      phase?: "keyDown" | "keyUp"
    ) => {
      nativePhysicalInputSequence += projectedDomEvents;
      if (phase === "keyDown") nativePhysicalKeyDownSequence += projectedDomEvents;
      if (phase === "keyUp") nativePhysicalKeyUpSequence += projectedDomEvents;
    },
    setTargetReceivesPhysicalInput: (value: boolean) => {
      targetReceivesPhysicalInput = value;
    },
    setNativeFocusNeutral: (value: boolean) => { nativeFocusNeutral = value; },
    setNativeMouseOffset: (x: number, y: number) => {
      nativeMouseOffset = { x, y };
    },
    setNativeAppKitPointOffset: (x: number, y: number) => {
      nativeAppKitPointOffset = { x, y };
    },
    receiptAll,
    emitLifecycle: (reason: ChromiumRoleOverlayLifecycleEvent["reason"]) =>
      lifecycle?.({ roleId: "role-1", generation: 1, reason }),
    setNow: (value: number) => { nowMs = value; }
  };
}

describe("macOS AppKit trusted-input adapter", () => {
  it("probes the native host only for compatible dispatch and its receipt, never per physical DOM event", async () => {
    const subject = harness({ compatibility: { dispatchCompatibleInput: vi.fn(async (_frame, command) => ({
      ...command, ...compatibleModifierEvidenceForTest(command), targetToken: "original-canvas", isTrusted: false,
      eventCount: 1, status: "applied", errorCode: null
    })) } });
    expect(subject.adapter.receive(subject.event, {
      kind: "document-input", frameToken: subject.frameIdentity.frameToken, documentObservationSequence: 1,
      isTrusted: true, type: "keydown", code: "KeyW", button: null, clientX: null, clientY: null,
      altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: true
    })).toBe(false);
    expect(subject.nativeProbeCount()).toBe(0);
    await expect(subject.adapter.dispatch(nativeRequest("key", keyAction("hold"), {
      keyEffect: { phase: "rawKeyDown", code: "KeyA", activeCodesBefore: [],
        activeCodes: ["KeyA"], autoRepeat: false, suppressShortcut: true }
    }))).resolves.toMatchObject({ status: "applied" });
    expect(subject.nativeProbeCount()).toBe(2);
    subject.adapter.dispose();
  });

  it("delivers compatible readiness, keys and clicks without CDP, arming or native focus", async () => {
    const send: ChromiumCompatibleInputPort["dispatchCompatibleInput"] = vi.fn(async (_frame, command) => ({
      ...command, ...compatibleModifierEvidenceForTest(command), targetToken: "original-canvas", isTrusted: false,
      eventCount: command.action === "focus" ? 0 : command.action === "key" ? 1 : 5,
      status: "applied", errorCode: null
    }));
    const subject = harness({ compatibility: { dispatchCompatibleInput: send } });
    const keyDispatch = vi.spyOn(subject.cdp, "dispatchKey");
    const mouseDispatch = vi.spyOn(subject.cdp, "dispatchMouse");
    const readiness = await subject.adapter.dispatch(nativeRequest("ready", { type: "focus" }));
    expect(readiness.status).toBe("applied");
    const key = await subject.adapter.dispatch(nativeRequest("key", keyAction("hold"), {
      keyEffect: { phase: "rawKeyDown", code: "KeyA", activeCodesBefore: [],
        activeCodes: ["KeyA"], autoRepeat: false, suppressShortcut: true }
    }));
    expect(key.status).toBe("applied");
    const click = await subject.adapter.dispatch(nativeRequest("click", clickAction()));
    expect(click.status).toBe("applied");
    expect(send).toHaveBeenCalledTimes(3);
    expect(subject.controls).toEqual([]);
    expect(keyDispatch).not.toHaveBeenCalled();
    expect(mouseDispatch).not.toHaveBeenCalled();
    subject.adapter.dispose();
  });

  it.each([
    { physical: ["ShiftRight"], owned: [], key: "!", mask: 8 },
    { physical: ["ControlRight", "AltLeft"], owned: ["ShiftLeft"], key: "!", mask: 11 },
    { physical: [], owned: [], key: "1", mask: 0 }
  ])("merges physical and Core modifiers in compatible key down/up: %j", async scenario => {
    const send = vi.fn<ChromiumCompatibleInputPort["dispatchCompatibleInput"]>(async (_frame, command) => ({
      ...command, ...compatibleModifierEvidenceForTest(command), targetToken: "original-canvas", isTrusted: false,
      eventCount: 1, status: "applied", errorCode: null
    }));
    const subject = harness({ compatibility: { dispatchCompatibleInput: send } });
    subject.setNativePhysicalModifierCodes(scenario.physical);
    for (const phase of ["rawKeyDown", "keyUp"] as const) {
      const result = await subject.adapter.dispatch(nativeRequest(phase, {
        ...keyAction(), code: "Digit1", key: "1", modifiers: [],
        exactModifierCodes: scenario.owned, phase: phase === "keyUp" ? "release" : "hold"
      }, {
        keyEffect: { phase, code: "Digit1", activeCodesBefore: [...scenario.owned, "Digit1"],
          activeCodes: phase === "keyUp" ? scenario.owned : [...scenario.owned, "Digit1"],
          autoRepeat: false, suppressShortcut: true }
      }));
      expect(result.status).toBe("applied");
      expect(send.mock.calls.at(-1)?.[1].key).toMatchObject({
        type: phase, code: "Digit1", key: scenario.key, modifiers: scenario.mask
      });
    }
    expect(subject.controls).toEqual([]);
    subject.adapter.dispose();
  });

  it("adopts an exact physical Shift without submitting a duplicate CDP keydown", async () => {
    const subject = harness();
    subject.setNativePhysicalModifierCodes(["ShiftLeft"]);
    const action = {
      ...keyAction("hold"),
      key: "Shift",
      code: "ShiftLeft",
      modifiers: [],
      exactModifierCodes: []
    } satisfies Extract<BrowserAction, { type: "key" }>;
    const completion = subject.adapter.dispatch(nativeRequest("adopt-shift", action, {
      keyEffect: {
        phase: "rawKeyDown",
        code: "ShiftLeft",
        activeCodesBefore: [],
        activeCodes: ["ShiftLeft"],
        autoRepeat: false,
        suppressShortcut: true
      }
    }));
    const control = subject.controls.find((candidate) => candidate.kind === "arm");
    expect(control).toEqual(expect.objectContaining({
      modifierTransition: { code: "ShiftLeft", phase: "rawKeyDown" }
    }));
    subject.adapter.receive(subject.event, {
      kind: "armed",
      roleId: "role-1",
      generation: 1,
      frameToken: "frame-token-1",
      inputSequence: control!.inputSequence,
      expectedEventCount: 0,
      modifierDisposition: "adoptPhysical",
      modifierProjectionCodes: [],
      physicalModifierCodes: ["ShiftLeft"]
    });

    await expect(completion).resolves.toMatchObject({
      status: "applied",
      confirmedInputNeutrality: false
    });
    expect(subject.keySubmissions).toEqual([]);
    expect(subject.controls.at(-1)).toEqual(expect.objectContaining({
      kind: "cancel",
      committed: true
    }));
  });

  it("reprojects physical Shift when synthetic ownership is released", async () => {
    const subject = harness();
    subject.setNativePhysicalModifierCodes(["ShiftLeft"]);
    const action = {
      ...keyAction("release"),
      key: "Shift",
      code: "ShiftLeft",
      modifiers: [],
      exactModifierCodes: []
    } satisfies Extract<BrowserAction, { type: "key" }>;
    const completion = subject.adapter.dispatch(nativeRequest("release-shift", action, {
      physicalModifierCodes: ["ShiftLeft"],
      keyEffect: {
        phase: "keyUp",
        code: "ShiftLeft",
        activeCodesBefore: ["ShiftLeft"],
        activeCodes: [],
        autoRepeat: false,
        suppressShortcut: true
      }
    }));
    const control = subject.controls.find((candidate) => candidate.kind === "arm");
    expect(control).toEqual(expect.objectContaining({
      modifierTransition: { code: "ShiftLeft", phase: "keyUp" },
      shortcutSuppression: expect.objectContaining({
        modifierProjectionCodes: ["ShiftLeft"]
      })
    }));
    subject.adapter.receive(subject.event, {
      kind: "armed",
      roleId: "role-1",
      generation: 1,
      frameToken: "frame-token-1",
      inputSequence: control!.inputSequence,
      expectedEventCount: 0,
      modifierDisposition: "releaseOwnership",
      modifierProjectionCodes: ["ShiftLeft"],
      physicalModifierCodes: ["ShiftLeft"]
    });
    await Promise.resolve();

    expect(subject.keySubmissions).toEqual([
      expect.objectContaining({
        code: "ShiftLeft", eventType: "rawKeyDown", modifierFlags: 1 << 17
      })
    ]);
    expect(subject.adapter.observeMacroKey(subject.frameIdentity, {
      altKey: false,
      code: "ShiftLeft",
      ctrlKey: false,
      dispatchId: control!.inputSequence,
      metaKey: false,
      modifierProjection: true,
      phase: "keydown",
      shiftKey: true
    })).toBe(true);
    await expect(completion).resolves.toMatchObject({
      status: "applied",
      confirmedInputNeutrality: true
    });
    expect(recentTrustedInputTerminals().at(-1)).toEqual(expect.objectContaining({
      modifierProjectionCodes: ["ShiftLeft"],
      cdpModifierMask: 8,
      lastObservedDomModifierMask: 8,
      traceSteps: expect.arrayContaining([
        expect.objectContaining({ stage: "modifier-ownership-released" }),
        expect.objectContaining({
          stage: "physical-modifier-projected", outcomeCode: "ShiftLeft"
        })
      ])
    }));
  });

  it("keeps a KeyJ sequence alive while an exact physical KeyW receipt passes through", async () => {
    const subject = harness();
    subject.setTargetReceivesPhysicalInput(true);
    const completion = subject.adapter.dispatch(
      nativeRequest("physical-key-interleave", {
        ...keyAction(), key: "j", code: "KeyJ", modifiers: []
      })
    );
    const control = subject.arm();
    subject.recordPhysicalInput(1, "keyDown");
    subject.adapter.receive(subject.event, subject.domReceipt(control, 0, {
      observationSequence: 1,
      type: "keydown",
      code: "KeyW"
    }));
    subject.adapter.receive(subject.event, subject.domReceipt(control, 0, {
      observationSequence: 2
    }));
    subject.adapter.receive(subject.event, subject.domReceipt(control, 1, {
      observationSequence: 3
    }));

    await expect(completion).resolves.toMatchObject({
      status: "applied",
      confirmedInputNeutrality: true
    });
  });

  it("does not let a same-identity physical KeyJ consume the CDP KeyJ receipt", async () => {
    const subject = harness();
    subject.setTargetReceivesPhysicalInput(true);
    const completion = subject.adapter.dispatch(
      nativeRequest("same-key-interleave", {
        ...keyAction(), key: "j", code: "KeyJ", modifiers: []
      })
    );
    const control = subject.arm();
    subject.recordPhysicalInput(1, "keyDown");
    subject.adapter.receive(subject.event, subject.domReceipt(control, 0, {
      observationSequence: 1
    }));
    subject.adapter.receive(subject.event, subject.domReceipt(control, 0, {
      observationSequence: 2
    }));
    subject.adapter.receive(subject.event, subject.domReceipt(control, 1, {
      observationSequence: 3
    }));

    await expect(completion).resolves.toMatchObject({ status: "applied" });
  });

  it("accepts a managed keydown when its physical keyup wins the receipt race", async () => {
    resetTrustedInputTerminalJournalForTest();
    const subject = harness();
    subject.setTargetReceivesPhysicalInput(true);
    subject.recordPhysicalInput(1, "keyDown");
    const action = {
      ...keyAction("hold"),
      key: "y",
      code: "KeyY",
      modifiers: [],
      exactModifierCodes: [],
      modifierOwnership: "physical-pass-through" as const
    } satisfies Extract<BrowserAction, { type: "key" }>;
    const completion = subject.adapter.dispatch(nativeRequest(
      "raced-physical-keyup",
      action,
      {
        keyEffect: {
          phase: "rawKeyDown",
          code: "KeyY",
          activeCodesBefore: [],
          activeCodes: ["KeyY"],
          autoRepeat: false,
          suppressShortcut: true
        }
      }
    ));
    const control = subject.arm();
    subject.recordPhysicalInput(1, "keyUp");
    subject.adapter.receive(subject.event, subject.domReceipt(control, 0));

    await expect(completion).resolves.toMatchObject({
      status: "applied",
      confirmedInputNeutrality: false
    });
    expect(recentTrustedInputTerminals().at(-1)).toEqual(expect.objectContaining({
      requestId: "raced-physical-keyup",
      nativePhysicalInputSequenceBefore: "1",
      nativePhysicalInputSequenceAfter: "2",
      nativePhysicalKeyDownSequenceBefore: "1",
      nativePhysicalKeyDownSequenceAfter: "1",
      nativePhysicalKeyUpSequenceBefore: "0",
      nativePhysicalKeyUpSequenceAfter: "1",
      lastObservedDomEventType: "keydown",
      lastObservedDomEventCode: "KeyY",
      lastPhysicalEvidenceClassification: "automatic"
    }));
    resetTrustedInputTerminalJournalForTest();
  });

  it("accepts every CDP-backed UI key code on macOS", async () => {
    const supported = new Set<string>(MACOS_APPKIT_TRUSTED_KEY_CODES);
    expect(commonMacroKeyCodes.every((code) => supported.has(code))).toBe(true);
    expect(MACOS_APPKIT_TRUSTED_KEY_CODES).toEqual([
      ...commonMacroKeyCodes,
      ...NUMPAD_MACRO_KEY_CODES,
      "ControlLeft", "ControlRight", "AltLeft", "AltRight",
      "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight"
    ]);

    for (const [index, code] of MACOS_APPKIT_TRUSTED_KEY_CODES.entries()) {
      const subject = harness();
      const action: BrowserAction = {
        ...keyAction(),
        key: code,
        code,
        modifiers: []
      };
      const completion = subject.adapter.dispatch(
        nativeRequest(`supported-${index}`, action)
      );
      const control = subject.arm();
      subject.receiptAll(control);
      await expect(completion).resolves.toMatchObject({ status: "applied" });
    }
  });

  it.each(["NumLock", "PrintScreen"])(
    "rejects unsupported Core DOM code %s before preload arming or native submission",
    async (code) => {
      const subject = harness();
      const action: BrowserAction = { ...keyAction(), key: code, code };

      await expect(subject.adapter.dispatch(nativeRequest(`unsupported-${code}`, action)))
        .resolves.toMatchObject({
          status: "failed",
          errorCode: "SYSTEM_TRUSTED_INPUT_CODE_UNSUPPORTED",
          confirmedInputNeutrality: true
        });
      expect(subject.controls).toHaveLength(0);
      expect(subject.keySubmissions).toHaveLength(0);
    }
  );

  it.each(["hold", "release"] as const)(
    "keeps non-shortcut Macro %s out of physical-key focus cleanup",
    async (phase) => {
      const subject = harness();
      const action = { ...keyAction(), phase, code: "Digit2", key: "2",
        modifiers: [] };
      const completion = subject.adapter.dispatch(nativeRequest("ordinary-key", action));
      const control = subject.arm();
      expect(control.shortcutSuppression).toEqual({
        code: "Digit2", phases: [phase === "hold" ? "keydown" : "keyup"],
        repeat: false,
        modifierProjectionCodes: []
      });
      subject.adapter.receive(subject.event, subject.domReceipt(control, 0));
      await expect(completion).resolves.toMatchObject({ status: "applied" });
    }
  );

  it("applies a tap only after exact native submitted and trusted key down/up receipts", async () => {
    const subject = harness();
    const completion = subject.adapter.dispatch(nativeRequest("tap-1", keyAction()));
    const control = subject.arm();
    await Promise.resolve();
    expect(control.shortcutSuppression).toEqual({
      code: "KeyA",
      phases: ["keydown", "keyup"],
      repeat: false,
      modifierProjectionCodes: []
    });
    expect(subject.keySubmissions).toHaveLength(2);
    let settled = false;
    void completion.then(() => { settled = true; });
    subject.adapter.receive(subject.event, subject.domReceipt(control, 0));
    await Promise.resolve();
    expect(settled).toBe(false);
    subject.adapter.receive(subject.event, subject.domReceipt(control, 1));
    await expect(completion).resolves.toMatchObject({
      status: "applied",
      confirmedInputNeutrality: true
    });
  });

  it("inherits physical modifiers for synthetic keys, reassertions and clicks", async () => {
    const keySubject = harness();
    keySubject.setNativePhysicalModifierCodes(["ShiftRight", "ControlRight", "AltLeft"]);
    const keyCompletion = keySubject.adapter.dispatch(nativeRequest(
      "physical-key",
      {
        ...keyAction(),
        key: "1",
        code: "Digit1",
        modifiers: [],
        exactModifierCodes: []
      }
    ));
    const keyControl = keySubject.arm(["ShiftRight", "ControlRight", "AltLeft"]);
    await Promise.resolve();
    expect(keySubject.keySubmissions).toEqual([
      expect.objectContaining({ code: "Digit1", modifierFlags: (1 << 17) | (1 << 18) | (1 << 19) }),
      expect.objectContaining({ code: "Digit1", modifierFlags: (1 << 17) | (1 << 18) | (1 << 19) })
    ]);
    keyControl.expectedEvents.forEach((_event, index) => {
      keySubject.adapter.receive(
        keySubject.event,
        keySubject.domReceipt(keyControl, index, { shiftKey: true, ctrlKey: true, altKey: true })
      );
    });
    await expect(keyCompletion).resolves.toMatchObject({ status: "applied" });

    const shiftedSubject = harness();
    shiftedSubject.setNativePhysicalModifierCodes(["ControlRight", "AltLeft"]);
    const shiftedCompletion = shiftedSubject.adapter.dispatch(nativeRequest(
      "explicit-shift-key",
      {
        ...keyAction(),
        key: "!",
        code: "Digit1",
        modifiers: ["shift"],
        exactModifierCodes: ["ShiftLeft"]
      }
    ));
    const shiftedControl = shiftedSubject.arm(["ControlRight", "AltLeft"]);
    await Promise.resolve();
    expect(shiftedSubject.keySubmissions).toEqual([
      expect.objectContaining({ code: "Digit1", modifierFlags: (1 << 17) | (1 << 18) | (1 << 19) }),
      expect.objectContaining({ code: "Digit1", modifierFlags: (1 << 17) | (1 << 18) | (1 << 19) })
    ]);
    shiftedControl.expectedEvents.forEach((_event, index) => {
      shiftedSubject.adapter.receive(
        shiftedSubject.event,
        shiftedSubject.domReceipt(shiftedControl, index, { shiftKey: true, ctrlKey: true, altKey: true })
      );
    });
    await expect(shiftedCompletion).resolves.toMatchObject({ status: "applied" });

    const reassertSubject = harness();
    reassertSubject.setNativePhysicalModifierCodes(["ControlRight", "AltLeft"]);
    const reassertCompletion = reassertSubject.adapter.dispatch(nativeRequest(
      "held-key-reassertion",
      { type: "reassertHeldKeys" },
      {
        expectedInputNeutralityBefore: false,
        expectedInputNeutralityAfter: false,
        keyEffect: {
          phase: "rawKeyDown",
          code: "Digit1",
          activeCodesBefore: ["Digit1", "ShiftLeft"],
          activeCodes: ["Digit1", "ShiftLeft"],
          autoRepeat: false,
          suppressShortcut: true
        }
      }
    ));
    const reassertControl = reassertSubject.arm(["ControlRight", "AltLeft"]);
    await Promise.resolve();
    expect(reassertSubject.keySubmissions).toEqual([
      expect.objectContaining({ code: "Digit1", modifierFlags: (1 << 17) | (1 << 18) | (1 << 19) })
    ]);
    reassertSubject.adapter.receive(
      reassertSubject.event,
      reassertSubject.domReceipt(reassertControl, 0, { shiftKey: true, ctrlKey: true, altKey: true })
    );
    await expect(reassertCompletion).resolves.toMatchObject({ status: "applied" });

    const mouseSubject = harness();
    mouseSubject.setNativePhysicalModifierCodes(["ShiftLeft"]);
    const mouseCompletion = mouseSubject.adapter.dispatch(nativeRequest(
      "physical-mouse",
      clickAction("left")
    ));
    const mouseControl = mouseSubject.arm(["ShiftLeft"]);
    expect(mouseSubject.mouseSubmissions).toEqual([
      expect.objectContaining({ modifierFlags: 1 << 17 })
    ]);
    mouseControl.expectedEvents.forEach((_event, index) => {
      mouseSubject.adapter.receive(mouseSubject.event, mouseSubject.domReceipt(
        mouseControl,
        index,
        { shiftKey: true }
      ));
    });
    await expect(mouseCompletion).resolves.toMatchObject({ status: "applied" });
  });

  it("keeps managed shortcut replacement physical modifiers", async () => {
    const subject = harness();
    subject.setNativePhysicalModifierCodes(["ShiftLeft"]);
    const action = {
      ...keyAction("hold"),
      key: "2",
      code: "Digit2",
      modifiers: [],
      exactModifierCodes: ["ShiftLeft"],
      modifierOwnership: "physical-pass-through" as const
    } satisfies Extract<BrowserAction, { type: "key" }>;
    const completion = subject.adapter.dispatch(nativeRequest(
      "managed-shortcut-replacement",
      action,
      {
        physicalModifierCodes: ["ShiftLeft"],
        keyEffect: {
          phase: "rawKeyDown",
          code: "Digit2",
          activeCodesBefore: [],
          activeCodes: ["Digit2"],
          autoRepeat: false,
          suppressShortcut: true
        }
      }
    ));
    const control = subject.arm(["ShiftLeft"]);
    await Promise.resolve();
    expect(subject.keySubmissions).toEqual([
      expect.objectContaining({ code: "Digit2", modifierFlags: 1 << 17 }),
      expect.objectContaining({
        code: "ShiftLeft", eventType: "rawKeyDown", modifierFlags: 1 << 17
      })
    ]);
    expect(subject.adapter.observeMacroKey(subject.frameIdentity, {
      altKey: false,
      code: "ShiftLeft",
      ctrlKey: false,
      dispatchId: control.inputSequence,
      metaKey: false,
      modifierProjection: true,
      phase: "keydown",
      shiftKey: true
    })).toBe(true);
    subject.adapter.receive(
      subject.event,
      subject.domReceipt(control, 0, { shiftKey: true })
    );
    await expect(completion).resolves.toMatchObject({ status: "applied" });
  });

  it("admits physical-pass-through release with the current modifier snapshot", async () => {
    const subject = harness();
    const action: Extract<BrowserAction, { type: "key" }> = {
      ...keyAction("release"),
      modifiers: [],
      exactModifierCodes: ["ShiftLeft"],
      modifierOwnership: "physical-pass-through" as const
    };
    const completion = subject.adapter.dispatch(nativeRequest(
      "physical-release",
      action,
      {
        physicalModifierCodes: ["ShiftLeft"],
        keyEffect: {
          phase: "keyUp",
          code: "KeyA",
          activeCodesBefore: ["KeyA"],
          activeCodes: [],
          autoRepeat: false,
          suppressShortcut: true
        }
      }
    ));
    const control = subject.arm([]);
    expect(subject.keySubmissions).toEqual([
      expect.objectContaining({ modifierFlags: 0, eventType: "keyUp" })
    ]);
    subject.adapter.receive(subject.event, subject.domReceipt(control, 0));
    await expect(completion).resolves.toMatchObject({ status: "applied" });
  });

  it.each([1, 1.25, 2])(
    "converts canonical CSS clicks at zoom %s without applying Retina scale twice",
    async (zoomFactor) => {
      const subject = harness({ zoomFactor, slotOffset: { x: 73, y: 57 } });
      const completion = subject.adapter.dispatch(nativeRequest("click-1", clickAction()));
      const control = subject.arm();
      expect(control.shortcutSuppression).toBeNull();
      expect(subject.mouseSubmissions).toEqual([expect.objectContaining({
        clientX: 100,
        clientY: 200,
        zoomFactor,
        button: 0
      })]);
      expect(subject.mouseReceipts).toEqual([expect.objectContaining({
        clientX: 100,
        clientY: 200,
        zoomFactor,
        appKitPointX: 100 * zoomFactor,
        appKitPointY: 200 * zoomFactor,
        windowPointX: 73 + 100 * zoomFactor,
        windowPointY: 57 + 200 * zoomFactor
      })]);
      subject.receiptAll(control);
      await expect(completion).resolves.toMatchObject({
        status: "applied",
        confirmedInputNeutrality: true
      });
    }
  );

  it.each([
    { button: "middle" as const, domButton: 1 },
    { button: "right" as const, domButton: 2 }
  ])("requires trusted auxclick for the $button AppKit mouse action", async ({
    button,
    domButton
  }) => {
    const subject = harness();
    const completion = subject.adapter.dispatch(nativeRequest(
      `auxiliary-${button}`,
      clickAction(button)
    ));
    const control = subject.arm();
    expect(control.expectedEvents.map((event) => event.type)).toEqual(
      button === "right"
        ? ["mousedown", "contextmenu", "mouseup", "auxclick"]
        : ["mousedown", "mouseup", "auxclick"]
    );
    expect(control.expectedEvents.map((event) => event.button)).toEqual(
      Array.from({ length: button === "right" ? 4 : 3 }, () => domButton)
    );
    subject.receiptAll(control);
    await expect(completion).resolves.toMatchObject({ status: "applied" });
  });

  it("validates the non-flipped AppKit Y conversion exactly", async () => {
    const subject = harness({ zoomFactor: 1.25, targetFlipped: false });
    const completion = subject.adapter.dispatch(
      nativeRequest("non-flipped-click", clickAction())
    );
    const control = subject.arm();
    expect(subject.mouseReceipts).toEqual([expect.objectContaining({
      appKitPointX: 125,
      appKitPointY: 310,
      targetFlipped: false
    })]);
    subject.receiptAll(control);
    await expect(completion).resolves.toMatchObject({ status: "applied" });
  });

  it.each([
    { clientX: 100.5, clientY: 200, zoomFactor: 1.25 },
    { clientX: 100, clientY: 200.5, zoomFactor: 1.25 },
    { clientX: 100, clientY: 200, zoomFactor: 0.24 },
    { clientX: 100, clientY: 200, zoomFactor: Number.POSITIVE_INFINITY }
  ])("rejects non-canonical resolved click $clientX,$clientY@$zoomFactor", async (
    resolvedClick
  ) => {
    const subject = harness({ resolvedClick });

    await expect(subject.adapter.dispatch(
      nativeRequest("invalid-resolved-click", clickAction())
    )).resolves.toMatchObject({
      status: "failed",
      errorCode: "SYSTEM_TRUSTED_INPUT_COORDINATE_INVALID",
      confirmedInputNeutrality: true
    });
    expect(subject.controls).toHaveLength(0);
    expect(subject.mouseSubmissions).toHaveLength(0);
  });

  it("quarantines a rejected CDP mouse command after invocation", async () => {
    const subject = harness();
    vi.spyOn(subject.cdp, "dispatchMouse").mockRejectedValueOnce(
      new Error("CDP rejected the point")
    );
    const completion = subject.adapter.dispatch(
      nativeRequest("wrong-click-point", clickAction())
    );
    subject.arm();

    await expect(completion).resolves.toMatchObject({
      status: "indeterminate",
      errorCode: "SYSTEM_TRUSTED_INPUT_PARTIAL_NATIVE_SUBMISSION",
      confirmedInputNeutrality: false
    });
  });

  it("does not fall back to AppKit when CDP mouse submission fails", async () => {
    const subject = harness({ zoomFactor: 1.25 });
    vi.spyOn(subject.cdp, "dispatchMouse").mockRejectedValueOnce(
      new Error("CDP unavailable")
    );
    const completion = subject.adapter.dispatch(
      nativeRequest("wrong-native-point", clickAction())
    );
    subject.arm();

    await expect(completion).resolves.toMatchObject({
      status: "indeterminate",
      errorCode: "SYSTEM_TRUSTED_INPUT_PARTIAL_NATIVE_SUBMISSION",
      confirmedInputNeutrality: false
    });
  });

  it("retains non-neutral held state for hold and accepts exact cleanup release evidence", async () => {
    const hold = harness();
    const held = hold.adapter.dispatch(nativeRequest("hold-1", keyAction("hold"), {
      expectedInputNeutralityAfter: false
    }));
    hold.receiptAll(hold.arm());
    await expect(held).resolves.toMatchObject({
      status: "applied",
      confirmedInputNeutrality: false
    });

    const release = harness();
    const cleaned = release.adapter.dispatch(nativeRequest("release-1", keyAction("release"), {
      intent: "cleanup",
      expectedInputNeutralityBefore: false,
      expectedInputNeutralityAfter: true
    }));
    release.receiptAll(release.arm());
    await expect(cleaned).resolves.toMatchObject({
      status: "applied",
      confirmedInputNeutrality: true
    });
  });

  it("rejects forged page IPC, stale sequence, and partial trusted sequences", async () => {
    const subject = harness();
    const completion = subject.adapter.dispatch(nativeRequest("forgery-1", keyAction()));
    const control = subject.arm();
    subject.ipcListener()?.({
      sender: Object.freeze({ id: 10 }),
      senderFrame: subject.event.senderFrame
    }, subject.domReceipt(control, 0));
    subject.ipcListener()?.({
      sender: subject.event.sender,
      senderFrame: Object.freeze({ frameToken: "stale-frame-token" })
    }, subject.domReceipt(control, 0));
    expect(subject.adapter.receive(subject.event, subject.domReceipt(control, 0, {
      inputSequence: INPUT_SEQUENCE_2
    }))).toBe(false);
    subject.adapter.receive(subject.event, subject.domReceipt(control, 0));
    subject.emitLifecycle("document-superseded");
    await expect(completion).resolves.toMatchObject({
      status: "indeterminate",
      confirmedInputNeutrality: false
    });
    expect(subject.adapter.receive(subject.event, subject.domReceipt(control, 1))).toBe(false);
  });

  it("quarantines an invoked CDP key command that rejects", async () => {
    const subject = harness();
    vi.spyOn(subject.cdp, "dispatchKey").mockRejectedValueOnce(
      new Error("debugger detached")
    );
    const completion = subject.adapter.dispatch(nativeRequest("neutrality-1", keyAction()));
    subject.arm();
    await expect(completion).resolves.toMatchObject({
      status: "indeterminate",
      errorCode: "SYSTEM_TRUSTED_INPUT_PARTIAL_NATIVE_SUBMISSION",
      confirmedInputNeutrality: false
    });
  });

  it("terminalizes navigation before submission and surface close after submission", async () => {
    const before = harness();
    const cancelled = before.adapter.dispatch(nativeRequest("before-1", keyAction()));
    before.emitLifecycle("document-superseded");
    await expect(cancelled).resolves.toMatchObject({
      status: "superseded",
      confirmedInputNeutrality: true
    });
    expect(before.keySubmissions).toHaveLength(0);

    const after = harness();
    const uncertain = after.adapter.dispatch(nativeRequest("after-1", keyAction()));
    after.arm();
    after.emitLifecycle("surface-retired");
    await expect(uncertain).resolves.toMatchObject({
      status: "indeterminate",
      confirmedInputNeutrality: false
    });
  });

  it("uses the Core deadline only for indeterminate liveness and ignores late receipts", async () => {
    const subject = harness();
    const lost = subject.adapter.dispatch(nativeRequest("lost-1", keyAction()));
    const oldControl = subject.arm();
    subject.fireDeadline();
    await expect(lost).resolves.toMatchObject({
      status: "indeterminate",
      errorCode: "SYSTEM_TRUSTED_INPUT_DOM_RECEIPT_DEADLINE"
    });
    expect(subject.adapter.receive(subject.event, subject.domReceipt(oldControl, 0))).toBe(false);

    subject.setNow(2_100);
    const next = subject.adapter.dispatch(nativeRequest("next-1", keyAction(), {
      scheduledAtMs: 2_000,
      deadlineMs: 3_000,
      inputEpoch: 2
    }));
    const nextControl = subject.controls.find((control) =>
      control.kind === "arm" && control.inputSequence === INPUT_SEQUENCE_2
    ) as ChromiumRoleTrustedInputArmEnvelope;
    subject.adapter.receive(subject.event, {
      kind: "armed",
      roleId: nextControl.roleId,
      generation: nextControl.generation,
      frameToken: nextControl.frameToken,
      inputSequence: nextControl.inputSequence,
      expectedEventCount: nextControl.expectedEvents.length,
      modifierDisposition: "dispatch",
      modifierProjectionCodes: [],
      physicalModifierCodes: []
    });
    subject.receiptAll(nextControl);
    await expect(next).resolves.toMatchObject({ status: "applied" });
  });

  it("fails neutrally when the preload never acknowledges arming", async () => {
    const subject = harness();
    const result = subject.adapter.dispatch(nativeRequest("arm-lost", keyAction()));
    subject.fireDeadline();

    await expect(result).resolves.toMatchObject({
      status: "failed",
      errorCode: "ELECTRON_MACOS_APPKIT_INPUT_ARM_RECEIPT_DEADLINE",
      confirmedInputNeutrality: true
    });
    expect(subject.keySubmissions).toHaveLength(0);
  });

  it("fails closed when a physical modifier adoption receipt is lost", async () => {
    const subject = harness();
    subject.setNativePhysicalModifierCodes(["ShiftLeft"]);
    const action = {
      ...keyAction("hold"),
      key: "Shift",
      code: "ShiftLeft",
      modifiers: [],
      exactModifierCodes: []
    } satisfies Extract<BrowserAction, { type: "key" }>;
    const result = subject.adapter.dispatch(nativeRequest("adopt-arm-lost", action, {
      keyEffect: {
        phase: "rawKeyDown",
        code: "ShiftLeft",
        activeCodesBefore: [],
        activeCodes: ["ShiftLeft"],
        autoRepeat: false,
        suppressShortcut: true
      }
    }));
    subject.fireDeadline();

    await expect(result).resolves.toMatchObject({
      status: "indeterminate",
      errorCode: "SYSTEM_TRUSTED_INPUT_MODIFIER_APPLICATION_RECEIPT_DEADLINE",
      confirmedInputNeutrality: false
    });
    expect(subject.keySubmissions).toHaveLength(0);
    expect(subject.controls.at(-1)).toEqual(expect.objectContaining({
      kind: "cancel",
      committed: false
    }));
  });

  it("defers a synthetic keyup until the earlier native physical keyup receipt arrives", async () => {
    resetTrustedInputTerminalJournalForTest();
    const subject = harness();
    subject.setTargetReceivesPhysicalInput(true);
    const action = {
      ...keyAction("release"),
      key: "2",
      code: "Digit2",
      modifiers: [],
      exactModifierCodes: []
    } satisfies Extract<BrowserAction, { type: "key" }>;
    const completion = subject.adapter.dispatch(nativeRequest(
      "synthetic-before-physical-keyup-receipt",
      action,
      {
        keyEffect: {
          phase: "keyUp",
          code: "Digit2",
          activeCodesBefore: ["Digit2"],
          activeCodes: [],
          autoRepeat: false,
          suppressShortcut: false
        }
      }
    ));
    const control = subject.arm();
    await Promise.resolve();
    subject.recordPhysicalInput(1, "keyUp");
    let settled = false;
    void completion.then(() => { settled = true; });

    subject.adapter.receive(subject.event, subject.domReceipt(control, 0, {
      observationSequence: 1
    }));
    await Promise.resolve();
    expect(settled).toBe(false);

    subject.adapter.receive(subject.event, subject.domReceipt(control, 0, {
      observationSequence: 2,
      code: "Digit3"
    }));
    await expect(completion).resolves.toMatchObject({
      status: "applied",
      confirmedInputNeutrality: true
    });
    expect(recentTrustedInputTerminals().at(-1)).toEqual(expect.objectContaining({
      requestId: "synthetic-before-physical-keyup-receipt",
      nativePhysicalKeyUpSequenceBefore: "0",
      nativePhysicalKeyUpSequenceAfter: "1",
      observedDomEventCount: 1,
      physicalInterleave: "unrelated",
      terminalCode: "APPLIED"
    }));
  });

  it("accepts an exact DOM receipt when only mutable AppKit focus proof changes", async () => {
    resetTrustedInputTerminalJournalForTest();
    const subject = harness();
    const result = subject.adapter.dispatch(nativeRequest("focus-changed", keyAction("hold")));
    const control = subject.arm();
    subject.setNativeFocusNeutral(false);
    await Promise.resolve();
    subject.adapter.receive(subject.event, subject.domReceipt(control, 0));

    await expect(result).resolves.toMatchObject({
      status: "applied",
      errorCode: null,
      confirmedInputNeutrality: false
    });
    expect(recentTrustedInputTerminals().at(-1)).toEqual(expect.objectContaining({
      terminalCode: "APPLIED",
      nativeProofChanges: expect.arrayContaining([
        "targetWindowFirstResponderAddress"
      ])
    }));
  });

  it("rebases cleanup focus before submission while retaining the exact document", async () => {
    const subject = harness({ focusChangeAtProbe: 2 });
    const request = nativeRequest("cleanup-rebase", keyAction("release"), {
      intent: "cleanup", expectedInputNeutralityBefore: false
    });
    const result = subject.adapter.dispatch(request);
    subject.receiptAll(subject.arm());
    await expect(result).resolves.toMatchObject({ status: "applied", confirmedInputNeutrality: true });
  });

  it("still rejects normal input when focus changes before submission", async () => {
    const subject = harness({ focusChangeAtProbe: 2 });
    const result = subject.adapter.dispatch(nativeRequest("normal-focus-change", keyAction("hold")));
    subject.arm();
    await expect(result).resolves.toMatchObject({ status: "superseded", errorCode: "BROWSER_ACTION_STALE" });
    expect(subject.keySubmissions).toHaveLength(0);
  });

  it("proves focus readiness without changing native focus or forging input", async () => {
    const subject = harness();
    await expect(subject.adapter.dispatch(nativeRequest("focus-1", { type: "focus" })))
      .resolves.toMatchObject({
        status: "applied",
        errorCode: null,
        confirmedInputNeutrality: true
      });
    expect(subject.controls).toHaveLength(0);
    expect(subject.keySubmissions).toHaveLength(0);
    expect(subject.mouseSubmissions).toHaveLength(0);
  });

  it("disposal terminalizes pending work and removes the private IPC listener", async () => {
    const subject = harness();
    const completion = subject.adapter.dispatch(nativeRequest("dispose-1", keyAction()));
    subject.adapter.dispose();
    await expect(completion).resolves.toMatchObject({ status: "superseded" });
    expect(subject.ipcListener()).toBeNull();
    expect(subject.cancelTimer).toHaveBeenCalled();
  });
});
