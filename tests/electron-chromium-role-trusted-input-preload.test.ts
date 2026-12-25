import { describe, expect, it, vi } from "vitest";

import {
  CHROMIUM_ROLE_TRUSTED_INPUT_ARM_CHANNEL,
  CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
  type ChromiumRoleTrustedInputArmEnvelope,
  type ChromiumRoleTrustedInputExpectedEvent
} from "../src/electron/ipc/chromiumRoleTrustedInputProtocol";
import {
  createChromiumRoleTrustedInputOverlayGuard,
  installChromiumRoleTrustedInput,
  type ChromiumRoleTrustedInputEventPort,
  type ChromiumRoleTrustedInputOverlayGuardPort
} from "../src/electron/preload/installChromiumRoleTrustedInput";

const INPUT_SEQUENCE = "00000000-0000-4000-8000-000000000001";

function keyEvent(type: "keydown" | "keyup"): ChromiumRoleTrustedInputExpectedEvent {
  return {
    type,
    code: "KeyA",
    button: null,
    clientX: null,
    clientY: null,
    altKey: false,
    ctrlKey: false,
    metaKey: true,
    shiftKey: false,
    repeat: false
  };
}

function mouseEvent(
  type: "mousedown" | "mouseup" | "click" | "auxclick" | "contextmenu",
  button: 0 | 1 | 2 = 0
): ChromiumRoleTrustedInputExpectedEvent {
  return {
    type,
    code: null,
    button,
    clientX: 100.25,
    clientY: 200.75,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false
  };
}

function deferredMouseEvent(
  type: "mousedown" | "mouseup" | "click" | "auxclick" | "contextmenu",
  button: 0 | 1 | 2 = 0
): ChromiumRoleTrustedInputExpectedEvent {
  return { ...mouseEvent(type, button), clientX: null, clientY: null };
}

function observedKey(
  type: "keydown" | "keyup",
  isTrusted: boolean
): ChromiumRoleTrustedInputEventPort {
  return {
    type,
    code: "KeyA",
    altKey: false,
    ctrlKey: false,
    metaKey: true,
    shiftKey: false,
    repeat: false,
    isTrusted
  };
}

function observedMouse(
  type: "mousedown" | "mouseup" | "click" | "auxclick" | "contextmenu",
  button: 0 | 1 | 2 = 0
): ChromiumRoleTrustedInputEventPort {
  return {
    type,
    button,
    clientX: 100.25,
    clientY: 200.75,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    isTrusted: true
  };
}

function harness(overlayGuards?: ChromiumRoleTrustedInputOverlayGuardPort) {
  let controlListener: ((event: unknown, envelope: unknown) => void) | null = null;
  const listeners = new Map<string, (event: ChromiumRoleTrustedInputEventPort) => void>();
  const send = vi.fn();
  const installed = installChromiumRoleTrustedInput({
    on: (channel, listener) => {
      expect(channel).toBe(CHROMIUM_ROLE_TRUSTED_INPUT_ARM_CHANNEL);
      controlListener = listener;
    },
    send
  }, "frame-token-1", true, {
    addEventListener: (type, listener, options) => {
      expect(options).toEqual({ capture: true });
      listeners.set(type, listener);
    }
  }, overlayGuards);
  const arm = (events: readonly ChromiumRoleTrustedInputExpectedEvent[], overrides = {}) => {
    const envelope: ChromiumRoleTrustedInputArmEnvelope = {
      kind: "arm",
      roleId: "role-1",
      generation: 3,
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      expectedEvents: events,
      shortcutSuppression: null,
      modifierTransition: null,
      ...overrides
    };
    controlListener?.({}, envelope);
    return envelope;
  };
  const emit = (event: ChromiumRoleTrustedInputEventPort) => {
    listeners.get(event.type)?.(event);
  };
  return { arm, control: (value: unknown) => controlListener?.({}, value), emit,
    installed, listeners, send };
}

describe("Chromium role trusted-input preload", () => {
  it("acknowledges exact-side physical modifier adoption with no duplicate DOM event", async () => {
    const guards: ChromiumRoleTrustedInputOverlayGuardPort = {
      arm: vi.fn(async () => ({
        armed: true,
        modifierDisposition: "adoptPhysical" as const,
        modifierProjectionCodes: [],
        physicalModifierCodes: ["ShiftLeft"]
      })),
      clear: vi.fn(async () => true),
      snapshot: vi.fn(async () => ({ admitted: true, physicalModifierCodes: [] }))
    };
    const subject = harness(guards);
    subject.arm([{
      ...keyEvent("keydown"),
      code: "ShiftLeft",
      metaKey: false,
      shiftKey: true
    }], {
      shortcutSuppression: {
        code: "ShiftLeft",
        phases: ["keydown"],
        repeat: false,
        modifierProjectionCodes: []
      },
      modifierTransition: { code: "ShiftLeft", phase: "rawKeyDown" }
    });
    await Promise.resolve();

    expect(guards.arm).toHaveBeenCalledWith(expect.objectContaining({
      modifierTransition: { code: "ShiftLeft", phase: "rawKeyDown" }
    }));
    expect(subject.send).toHaveBeenCalledWith(
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      expect.objectContaining({
        expectedEventCount: 0,
        modifierDisposition: "adoptPhysical",
        physicalModifierCodes: ["ShiftLeft"]
      })
    );
    subject.control({
      kind: "cancel",
      roleId: "role-1",
      generation: 3,
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      committed: true
    });
    expect(guards.clear).toHaveBeenCalledWith({
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      committed: true
    });
  });

  it("keeps a physical modifier projection armed after ownership release", async () => {
    const guards: ChromiumRoleTrustedInputOverlayGuardPort = {
      arm: vi.fn(async () => ({
        armed: true,
        modifierDisposition: "releaseOwnership" as const,
        modifierProjectionCodes: ["ShiftLeft"],
        physicalModifierCodes: ["ShiftLeft"]
      })),
      clear: vi.fn(async () => true),
      snapshot: vi.fn(async () => ({ admitted: true, physicalModifierCodes: [] }))
    };
    const subject = harness(guards);
    subject.arm([{
      ...keyEvent("keyup"),
      code: "ShiftLeft",
      metaKey: false,
      shiftKey: false
    }], {
      shortcutSuppression: {
        code: "ShiftLeft",
        phases: ["keyup"],
        repeat: false,
        modifierProjectionCodes: ["ShiftLeft"]
      },
      modifierTransition: { code: "ShiftLeft", phase: "keyUp" }
    });
    await Promise.resolve();

    expect(guards.arm).toHaveBeenCalledWith(expect.objectContaining({
      modifierProjectionCodes: ["ShiftLeft"],
      modifierTransition: { code: "ShiftLeft", phase: "keyUp" }
    }));
    expect(subject.send).toHaveBeenCalledWith(
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      expect.objectContaining({
        expectedEventCount: 0,
        modifierDisposition: "releaseOwnership",
        modifierProjectionCodes: ["ShiftLeft"],
        physicalModifierCodes: ["ShiftLeft"]
      })
    );
    subject.emit({
      ...observedKey("keydown", true),
      code: "ShiftLeft",
      shiftKey: true
    });
    expect(subject.send).toHaveBeenLastCalledWith(
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      expect.objectContaining({
        kind: "input",
        observationSequence: 1,
        code: "ShiftLeft",
        shiftKey: true
      })
    );
  });

  it("rolls back a prepared modifier transition when its arm receipt is rejected", async () => {
    const guards: ChromiumRoleTrustedInputOverlayGuardPort = {
      arm: vi.fn(async () => ({
        armed: false,
        modifierDisposition: "adoptPhysical" as const,
        modifierProjectionCodes: [],
        physicalModifierCodes: []
      })),
      clear: vi.fn(async () => true),
      snapshot: vi.fn(async () => ({ admitted: true, physicalModifierCodes: [] }))
    };
    const subject = harness(guards);
    subject.arm([{
      ...keyEvent("keydown"),
      code: "ShiftLeft",
      metaKey: false,
      shiftKey: true
    }], {
      shortcutSuppression: {
        code: "ShiftLeft",
        phases: ["keydown"],
        repeat: false,
        modifierProjectionCodes: []
      },
      modifierTransition: { code: "ShiftLeft", phase: "rawKeyDown" }
    });
    await Promise.resolve();

    expect(guards.clear).toHaveBeenCalledWith({
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      committed: false
    });
    expect(subject.send).toHaveBeenLastCalledWith(
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      expect.objectContaining({ kind: "rejected", reason: "invalid-control" })
    );
  });

  it("acknowledges guarded key arming only after the exact overlay sequence is ready", async () => {
    let finishArm!: (result: Readonly<{
      armed: boolean;
      modifierProjectionCodes: readonly string[];
      physicalModifierCodes: readonly string[];
      modifierDisposition: "dispatch" | "adoptPhysical" | "releaseOwnership";
    }>) => void;
    const arm = vi.fn(() => new Promise<Readonly<{
      armed: boolean;
      modifierProjectionCodes: readonly string[];
      physicalModifierCodes: readonly string[];
      modifierDisposition: "dispatch" | "adoptPhysical" | "releaseOwnership";
    }>>((resolve) => {
      finishArm = resolve;
    }));
    const clear = vi.fn(async () => true);
    const snapshot = vi.fn(async () => ({
      admitted: true,
      physicalModifierCodes: []
    }));
    const subject = harness({ arm, clear, snapshot });

    subject.arm([keyEvent("keydown"), keyEvent("keyup")], {
      shortcutSuppression: {
        code: "KeyA",
        phases: ["keydown", "keyup"],
        repeat: false,
        modifierProjectionCodes: []
      },
      modifierTransition: null
    });
    expect(arm).toHaveBeenCalledWith({
      code: "KeyA",
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      phases: ["keydown", "keyup"],
      repeat: false,
      modifierProjectionCodes: [],
      modifierTransition: null
    });
    expect(subject.send).not.toHaveBeenCalled();

    finishArm({
      armed: true,
      modifierDisposition: "dispatch",
      modifierProjectionCodes: [],
      physicalModifierCodes: ["MetaLeft"]
    });
    await Promise.resolve();
    expect(subject.send).toHaveBeenCalledWith(
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      expect.objectContaining({
        kind: "armed",
        expectedEventCount: 2,
        modifierDisposition: "dispatch",
        modifierProjectionCodes: [],
        physicalModifierCodes: ["MetaLeft"]
      })
    );

    subject.control({
      kind: "cancel",
      roleId: "role-1",
      generation: 3,
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      committed: true
    });
    expect(clear).toHaveBeenCalledWith({
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      committed: true
    });
  });

  it("executes the guard only in the locked overlay world with an exact receipt", async () => {
    const execute = vi.fn(async (_worldId: number, scripts: Array<{ code: string }>) => {
      if (scripts[0]!.code.includes("physicalModifierCodes: admitted")) {
        return {
          admitted: true,
          frameToken: "frame-token-1",
          inputSequence: INPUT_SEQUENCE,
          physicalModifierCodes: ["AltRight"]
        };
      }
      expect(scripts[0]!.code).toContain("suppressShortcutSequence");
      return {
        armed: true,
        frameToken: "frame-token-1",
        inputSequence: INPUT_SEQUENCE,
        modifierDisposition: "dispatch",
        modifierProjectionCodes: ["ShiftRight"],
        physicalModifierCodes: ["ShiftRight"]
      };
    });
    const guards = createChromiumRoleTrustedInputOverlayGuard({
      executeJavaScriptInIsolatedWorld: execute
    });
    await expect(guards.arm({
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      code: "Digit4",
      phases: ["keydown", "keyup"],
      repeat: false,
      modifierProjectionCodes: ["ShiftRight"],
      modifierTransition: null
    })).resolves.toEqual({
      armed: true,
      modifierDisposition: "dispatch",
      modifierProjectionCodes: ["ShiftRight"],
      physicalModifierCodes: ["ShiftRight"]
    });
    expect(execute).toHaveBeenCalledWith(1004, [expect.objectContaining({
      url: "rion-studio://chromium-trusted-input-guard-arm.js"
    })], false);
    await expect(guards.snapshot({
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE
    })).resolves.toEqual({
      admitted: true,
      physicalModifierCodes: ["AltRight"]
    });
    expect(execute).toHaveBeenLastCalledWith(1004, [expect.objectContaining({
      url: "rion-studio://chromium-trusted-input-modifier-snapshot.js"
    })], false);
  });

  it("merges the physical modifier snapshot before mouse propagation", async () => {
    const guards: ChromiumRoleTrustedInputOverlayGuardPort = {
      arm: vi.fn(async () => ({
        armed: true,
        modifierDisposition: "dispatch" as const,
        modifierProjectionCodes: [],
        physicalModifierCodes: []
      })),
      clear: vi.fn(async () => true),
      snapshot: vi.fn(async () => ({
        admitted: true,
        physicalModifierCodes: ["ShiftRight"]
      }))
    };
    const subject = harness(guards);
    subject.arm([mouseEvent("mousedown")]);
    await Promise.resolve();

    expect(subject.send).toHaveBeenCalledWith(
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      expect.objectContaining({
        kind: "armed",
        physicalModifierCodes: ["ShiftRight"]
      })
    );
    subject.emit({ ...observedMouse("mousedown"), shiftKey: true });
    await Promise.resolve();
    expect(subject.send).toHaveBeenLastCalledWith(
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      expect.objectContaining({ kind: "input", observationSequence: 1, shiftKey: true })
    );
  });

  it("exposes no page API and receipts only after the exact event propagation", async () => {
    const subject = harness();
    expect(subject.installed).toBe(true);
    expect([...subject.listeners.keys()].sort()).toEqual([
      "auxclick", "click", "contextmenu", "keydown", "keyup", "mousedown", "mouseup"
    ]);
    subject.arm([keyEvent("keydown"), keyEvent("keyup")]);
    expect(subject.send).toHaveBeenCalledOnce();
    subject.emit(observedKey("keydown", true));
    expect(subject.send).toHaveBeenCalledTimes(2);
    subject.emit(observedKey("keyup", true));
    expect(subject.send).toHaveBeenCalledTimes(3);
    await Promise.resolve();

    expect(subject.send.mock.calls.map(([channel]) => channel)).toEqual([
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL
    ]);
    expect(subject.send.mock.calls[0]?.[1]).toEqual({
      kind: "armed",
      roleId: "role-1",
      generation: 3,
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      expectedEventCount: 2,
      documentObservationWatermark: 0,
      deliveryReceiptVersion: 1,
      modifierDisposition: "dispatch",
      modifierProjectionCodes: [],
      physicalModifierCodes: []
    });
    expect(subject.send.mock.calls.slice(1).map(([, receipt]) => receipt)).toEqual([
      expect.objectContaining({ kind: "input", observationSequence: 1, type: "keydown",
        code: "KeyA", isTrusted: true }),
      expect.objectContaining({ kind: "input", observationSequence: 2, type: "keyup",
        code: "KeyA", isTrusted: true })
    ]);
  });

  it("keeps idle synthetic events out of the document observation stream", () => {
    const subject = harness();
    subject.emit(observedKey("keydown", false));
    expect(subject.send).not.toHaveBeenCalled();
    subject.emit(observedKey("keydown", true));
    expect(subject.send).toHaveBeenCalledExactlyOnceWith(
      CHROMIUM_ROLE_TRUSTED_INPUT_RECEIPT_CHANNEL,
      expect.objectContaining({ kind: "document-input", documentObservationSequence: 1, isTrusted: true })
    );
  });

  it("preserves exact fractional Retina/zoom coordinates without rounding", async () => {
    const subject = harness();
    subject.arm([
      deferredMouseEvent("mousedown"),
      deferredMouseEvent("mouseup"),
      deferredMouseEvent("click")
    ]);
    for (const type of ["mousedown", "mouseup", "click"] as const) {
      subject.emit(observedMouse(type));
    }
    await Promise.resolve();
    expect(subject.send.mock.calls.slice(1).map(([, receipt]) => receipt)).toEqual([
      expect.objectContaining({ clientX: 100.25, clientY: 200.75, observationSequence: 1 }),
      expect.objectContaining({ clientX: 100.25, clientY: 200.75, observationSequence: 2 }),
      expect.objectContaining({ clientX: 100.25, clientY: 200.75, observationSequence: 3 })
    ]);
  });

  it.each([
    { button: 1 as const, activation: "auxclick" as const },
    { button: 2 as const, activation: "auxclick" as const }
  ])("receipts Chromium $activation activation for auxiliary button $button", async ({
    activation,
    button
  }) => {
    const subject = harness();
    subject.arm([
      deferredMouseEvent("mousedown", button),
      deferredMouseEvent("mouseup", button),
      deferredMouseEvent(activation, button)
    ]);
    subject.emit(observedMouse("mousedown", button));
    subject.emit(observedMouse("mouseup", button));
    subject.emit(observedMouse(activation, button));
    await Promise.resolve();
    expect(subject.send.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({
      button,
      isTrusted: true,
      observationSequence: 3,
      type: activation
    }));
  });

  it("fails closed for untrusted page events, stale frames, and guessed sequences", async () => {
    const subject = harness();
    subject.arm([keyEvent("keydown")]);
    subject.emit(observedKey("keydown", false));
    await Promise.resolve();
    expect(subject.send.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({
      kind: "input",
      isTrusted: false,
      observationSequence: 1
    }));

    subject.arm([keyEvent("keydown")], { frameToken: "stale-frame" });
    expect(subject.send.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({
      kind: "rejected",
      reason: "stale-frame"
    }));
    const count = subject.send.mock.calls.length;
    subject.control({
      kind: "arm",
      roleId: "role-1",
      generation: 3,
      frameToken: "frame-token-1",
      inputSequence: "guessed",
      expectedEvents: [keyEvent("keydown")],
      shortcutSuppression: null,
      modifierTransition: null
    });
    expect(subject.send).toHaveBeenCalledTimes(count);
  });

  it("clears only an exact private cancel identity and skips child frames", () => {
    const subject = harness();
    subject.arm([keyEvent("keydown")]);
    subject.control({
      kind: "cancel",
      roleId: "role-1",
      generation: 3,
      frameToken: "frame-token-1",
      inputSequence: INPUT_SEQUENCE,
      committed: false
    });
    expect(subject.send.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({
      kind: "cancelled"
    }));

    const on = vi.fn();
    const addEventListener = vi.fn();
    expect(installChromiumRoleTrustedInput(
      { on, send: vi.fn() },
      "child-frame-token",
      false,
      { addEventListener }
    )).toBe(false);
    expect(on).not.toHaveBeenCalled();
    expect(addEventListener).not.toHaveBeenCalled();
  });
});
