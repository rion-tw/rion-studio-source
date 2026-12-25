import { describe, expect, it, vi } from "vitest";
import type { BrowserAction } from "../src/shared/generated";
import { compatibleModifierEvidenceForTest } from "./helpers/compatibleInputReceipt";
import { recentTrustedInputTerminals, resetTrustedInputTerminalJournalForTest } from "../src/electron/main/chromiumTrustedInputTerminalJournal";
import { ChromiumCompatibleInput } from "../src/electron/main/chromiumCompatibleInput";
import type { ChromiumCompatibleInputCommand, ChromiumCompatibleInputReceipt } from "../src/electron/ipc/chromiumCompatibleInputProtocol";
import type { ChromiumRoleOverlayFrameIdentity } from "../src/electron/main/chromiumRoleSurfaceRegistry";
import { ChromiumTrustedInputCoordinator, type ChromiumNativeTrustedInputRequest } from "../src/electron/main/chromiumTrustedInputCoordinator";

const frame: ChromiumRoleOverlayFrameIdentity = {
  roleId: "role", generation: 1, frame: {}, frameToken: "frame", documentInstanceId: "document"
};
const request: ChromiumNativeTrustedInputRequest = {
  requestId: "request", roleId: "role", inputEpoch: 4, intent: "normal", scheduledAtMs: 1000,
  deadlineMs: 2000, surfaceGeneration: 1, expectedInputNeutralityBefore: true,
  expectedInputNeutralityAfter: false,
  action: { type: "key", code: "KeyJ", key: "J", modifiers: [], exactModifierCodes: [],
    phase: "hold", ownerId: "owner", modifierOwnership: "synthetic" },
  keyEffect: { code: "KeyJ", phase: "rawKeyDown", autoRepeat: false, activeCodesBefore: [],
    activeCodes: ["KeyJ"], suppressShortcut: true }
};

function receipt(command: ChromiumCompatibleInputCommand): ChromiumCompatibleInputReceipt {
  return { ...compatibleModifierEvidenceForTest(command), requestId: command.requestId, ownerId: command.ownerId, roleId: command.roleId,
    inputEpoch: command.inputEpoch, generation: command.generation, frameToken: command.frameToken,
    documentInstanceId: command.documentInstanceId, sequence: command.sequence, targetToken: "canvas",
    isTrusted: false, eventCount: 1, status: "applied", errorCode: null };
}

describe.each(["darwin", "win32"] as const)("%s compatible input receipts", platform => {
  function setup(deliver: (command: ChromiumCompatibleInputCommand) => Promise<unknown>) {
    let deadline: () => void = () => undefined;
    const send = vi.fn((_frame: ChromiumRoleOverlayFrameIdentity, command: ChromiumCompatibleInputCommand) => deliver(command));
    const verifyHost = vi.fn();
    const lane = new ChromiumCompatibleInput({ platform, port: { dispatchCompatibleInput: send }, nowMs: () => 1100,
      timers: { setTimeout: callback => { deadline = callback; return 1; }, cancel: vi.fn() } });
    return { lane, send, verifyHost, expire: () => deadline(),
      dispatch: () => lane.dispatch(request, frame, [], null, verifyHost) };
  }

  it("accepts exact untrusted target delivery independently of physical/CDP receipts", async () => {
    const test = setup(async command => receipt(command));
    expect(await test.dispatch()).toMatchObject({ status: "applied", confirmedInputNeutrality: false });
    expect(test.verifyHost.mock.calls).toEqual([["admission"], ["receipt"]]);
    expect(test.send.mock.calls[0]?.[1]).toMatchObject({ action: "key", ownerId: "owner", sequence: 1 });
    expect(await test.dispatch()).toMatchObject({ status: "applied" });
    expect(test.send.mock.calls[1]?.[1].sequence).toBe(2);
  });

  it.each(["requestId", "inputEpoch", "frameToken", "generation", "sequence", "eventCount", "isTrusted"])(
    "rejects an incorrect %s without accepting partial delivery", async field => {
      const test = setup(async command => ({ ...receipt(command), [field]: "wrong" }));
      expect(await test.dispatch()).toMatchObject({ status: "indeterminate", confirmedInputNeutrality: false });
    });

  it("does not accept a different target in the same live document", async () => {
    let count = 0;
    const test = setup(async command => ({ ...receipt(command), targetToken: ++count === 1 ? "original" : "replacement" }));
    expect((await test.dispatch()).status).toBe("applied");
    expect((await test.dispatch()).status).toBe("indeterminate");
  });

  it("terminalizes retirement immediately and ignores a late success", async () => {
    let resolve!: (value: unknown) => void;
    let pending!: ChromiumCompatibleInputCommand;
    const test = setup(command => { pending = command; return new Promise(done => { resolve = done; }); });
    const operation = test.dispatch();
    test.lane.retire("role");
    expect(await operation).toMatchObject({ status: "indeterminate", errorCode: "SYSTEM_COMPATIBLE_INPUT_DOCUMENT_SUPERSEDED" });
    resolve(receipt(pending));
    await Promise.resolve();
    expect(test.send).toHaveBeenCalledOnce();
  });

  it("accepts bounded physical-reconcile transitions in the authenticated receipt", async () => {
    const test = setup(async command => ({ ...receipt(command), modifierEvidence: {
      ...compatibleModifierEvidenceForTest(command).modifierEvidence!,
      transitions: [{ sequence: 1, source: "physical-reconcile", code: "MetaLeft", phase: "keyUp",
        disposition: "dispatch", physicalCodes: [], coreCodes: [], eventModifierMask: 0 }]
    } }));
    expect(await test.dispatch()).toMatchObject({ status: "applied" });
  });

  it("deadline is indeterminate and never retries", async () => {
    const test = setup(() => new Promise(() => undefined));
    const operation = test.dispatch();
    test.expire();
    expect(await operation).toMatchObject({ status: "indeterminate", errorCode: "SYSTEM_COMPATIBLE_INPUT_RECEIPT_DEADLINE" });
    expect(test.send).toHaveBeenCalledOnce();
  });

  it("rejects a retired native host before submitting", async () => {
    const test = setup(async command => receipt(command));
    test.verifyHost.mockImplementation(() => { throw new Error("retired"); });
    expect(await test.dispatch()).toMatchObject({ status: "failed", confirmedInputNeutrality: true });
    expect(test.send).not.toHaveBeenCalled();
  });

  it("keeps a host replaced after submission indeterminate, distinct from a malformed receipt", async () => {
    resetTrustedInputTerminalJournalForTest();
    const test = setup(async command => receipt(command));
    test.verifyHost.mockImplementation(stage => { if (stage === "receipt") throw new Error("retired"); });
    expect(await test.dispatch()).toMatchObject({ status: "indeterminate",
      errorCode: "SYSTEM_COMPATIBLE_INPUT_HOST_SUPERSEDED", confirmedInputNeutrality: false });
    expect(test.send).toHaveBeenCalledOnce();
    expect(recentTrustedInputTerminals().at(-1)?.terminalCode).toBe("SYSTEM_COMPATIBLE_INPUT_HOST_SUPERSEDED");
  });

  it("rejects an overlapping request without losing the original retirement fence", async () => {
    const test = setup(() => new Promise(() => undefined));
    const first = test.dispatch();
    expect(await test.dispatch()).toMatchObject({ status: "failed", errorCode: "SYSTEM_COMPATIBLE_INPUT_LANE_BUSY" });
    test.lane.retire("role");
    expect(await first).toMatchObject({ status: "indeterminate", errorCode: "SYSTEM_COMPATIBLE_INPUT_DOCUMENT_SUPERSEDED" });
    expect(test.send).toHaveBeenCalledOnce();
  });

  it("never reports a key without a Core effect as successful readiness", async () => {
    const test = setup(async command => receipt(command));
    expect(await test.lane.dispatch({ ...request, keyEffect: undefined }, frame, [], null, test.verifyHost))
      .toMatchObject({ status: "failed", errorCode: "SYSTEM_COMPATIBLE_INPUT_INVALID" });
    expect(test.send).not.toHaveBeenCalled();
  });

  it("sends wheel and drag phases to the resolved point with their exact event counts", async () => {
    const test = setup(async command => ({ ...receipt(command),
      eventCount: command.action === "wheel" ? 1 : 2 }));
    const position = { anchor: null, unit: "percent", x: 50, y: 50 } as const;
    const actions: ChromiumNativeTrustedInputRequest["action"][] = [
      { type: "wheel", ...position, deltaX: 0, deltaY: -240 },
      { type: "pointer", phase: "down", ...position, button: "right" },
      { type: "pointer", phase: "move", ...position, button: "right" },
      { type: "pointer", phase: "up", ...position, button: "right" }
    ];
    for (const action of actions) {
      expect(await test.lane.dispatch({ ...request, action, keyEffect: undefined }, frame, [],
        { clientX: 320, clientY: 240 }, test.verifyHost)).toMatchObject({ status: "applied" });
    }
    expect(test.send.mock.calls.map(([, command]) => ({ action: command.action, pointer: command.pointer }))).toMatchObject([
      { action: "wheel", pointer: { clientX: 320, clientY: 240, deltaX: 0, deltaY: -240 } },
      { action: "pointer", pointer: { button: 2, phase: "down", releaseOnly: false } },
      { action: "pointer", pointer: { button: 2, phase: "move", releaseOnly: false } },
      { action: "click", pointer: { button: 2, releaseOnly: true } }
    ]);
  });

  it("never continues or releases a drag in the page that replaced its own", async () => {
    let current = frame;
    let documentCommitted: () => void = () => undefined;
    const test = setup(async command => ({ ...receipt(command),
      eventCount: command.action === "click" && !command.pointer?.releaseOnly ? 5 : 2,
      targetToken: `canvas-${command.frameToken}` }));
    const coordinator = new ChromiumTrustedInputCoordinator({ platform, nowMs: () => 1100,
      surfaces: {
        resolveInputSurface: roleId => ({ roleId, surfaceGeneration: 1,
          documentInstanceId: current.documentInstanceId, state: "active" }),
        subscribeTrustedInputLifecycle: listener => {
          documentCommitted = () => listener({ roleId: "role", generation: 1, reason: "document-superseded" });
          return () => undefined;
        }
      },
      native: { dispatch: nativeRequest => test.lane.dispatch(nativeRequest, current, [],
        { clientX: 320, clientY: 240 }, test.verifyHost) },
      embeddedInput: { prepare: vi.fn(), complete: vi.fn(), reassert: vi.fn(), clear: vi.fn() }
    });
    const position = { anchor: null, unit: "percent", x: 50, y: 50, button: "left" } as const;
    const run = (action: BrowserAction, intent: "normal" | "cleanup" = "normal") => coordinator.execute({
      requestId: "drag", roleId: "role", origin: "macro", inputEpoch: 1, intent,
      scheduledAtMs: 1000, deadlineMs: 2000, action });

    await run({ type: "pointer", phase: "down", ...position });
    test.lane.retire("role");
    documentCommitted();
    current = { ...frame, frameToken: "frame-2", documentInstanceId: "document-2" };

    await expect(run({ type: "pointer", phase: "move", ...position })).rejects.toMatchObject({ code: "BROWSER_ACTION_STALE" });
    await expect(run({ type: "pointer", phase: "up", ...position }, "cleanup")).resolves.toMatchObject({ status: "applied" });
    await expect(run({ type: "click", ...position })).resolves.toMatchObject({ status: "applied" });
    expect(test.send.mock.calls.map(([, command]) => [command.frameToken, command.action, command.pointer?.releaseOnly]))
      .toEqual([["frame", "pointer", false], ["frame-2", "click", false]]);
  });

  it("refuses a wheel or drag phase without a resolved point", async () => {
    const test = setup(async command => receipt(command));
    expect(await test.lane.dispatch({ ...request, keyEffect: undefined,
      action: { type: "wheel", anchor: null, unit: "percent", x: 1, y: 1, deltaX: 0, deltaY: 5 }
    }, frame, [], null, test.verifyHost)).toMatchObject({ status: "failed", errorCode: "SYSTEM_COMPATIBLE_INPUT_INVALID" });
    expect(test.send).not.toHaveBeenCalled();
  });

  it("cannot claim neutral failure after reporting a partial dispatch", async () => {
    const test = setup(async command => ({ ...receipt(command), status: "failed", errorCode: "SYSTEM_COMPATIBLE_INPUT_DELIVERY_FAILED" }));
    expect(await test.dispatch()).toMatchObject({ status: "indeterminate", confirmedInputNeutrality: false });
  });

  it("accepts the observed page modifier while native release is ahead of its DOM event", async () => {
    const test = setup(async command => ({ ...receipt(command), modifierEvidence: {
      ...compatibleModifierEvidenceForTest(command).modifierEvidence!,
      physicalCodesBefore: ["AltLeft"], physicalCodesAfter: ["AltLeft"], eventModifierMask: 1
    } }));
    expect(await test.dispatch()).toMatchObject({ status: "applied" });
  });

  it.each(["rawKeyDown", "keyUp"] as const)("accepts only exact modifier overlap evidence for %s", async phase => {
    resetTrustedInputTerminalJournalForTest();
    const test = setup(async command => ({ ...receipt(command), eventCount: 0,
      modifierEvidence: { ...compatibleModifierEvidenceForTest(command).modifierEvidence!,
        disposition: phase === "keyUp" ? "releaseOwnership" : "adoptPhysical", eventModifierMask: null } }));
    const result = await test.lane.dispatch({ ...request,
      keyEffect: { code: "AltLeft", phase, activeCodesBefore: phase === "keyUp" ? ["AltLeft"] : [],
        activeCodes: phase === "keyUp" ? [] : ["AltLeft"], autoRepeat: false, suppressShortcut: false }
    }, frame, ["AltLeft"], null, test.verifyHost);
    expect(result.status).toBe("applied");
    expect(recentTrustedInputTerminals().at(-1)).toMatchObject({
      applicationPath: "canvas-compatibility", expectedDomEventCount: 0,
      observedDomEventCount: 0, gameDeliveryConfirmed: false, physicalInterleave: "indeterminate"
    });
  });

  it.each(["missing", "zero-main", "false-mask", "false-core", "oversized-trace"])(
    "rejects forged compatible evidence: %s", async fault => {
      const test = setup(async command => {
        const response = receipt(command);
        if (fault === "missing") delete (response as { modifierEvidence?: unknown }).modifierEvidence;
        if (fault === "zero-main") return { ...response, eventCount: 0,
          modifierEvidence: { ...response.modifierEvidence, disposition: "adoptPhysical", eventModifierMask: null } };
        if (fault === "false-mask") response.modifierEvidence!.eventModifierMask = 1;
        if (fault === "false-core") response.modifierEvidence!.coreCodesAfter = ["AltLeft"];
        if (fault === "oversized-trace") response.modifierEvidence!.transitions = Array(65).fill(null);
        return response;
      });
      expect(await test.dispatch()).toMatchObject({ status: "indeterminate", errorCode: "SYSTEM_COMPATIBLE_INPUT_RECEIPT_MISMATCH" });
      expect(test.send).toHaveBeenCalledOnce();
    }
  );
  it("retains rejected claims without treating reported events as validated delivery", async () => {
    resetTrustedInputTerminalJournalForTest();
    const test = setup(async command => ({ ...receipt(command), sequence: 999 }));
    await test.dispatch();
    const terminal = recentTrustedInputTerminals().at(-1)!;
    expect(terminal).toMatchObject({ observedDomEventCount: 0, gameDeliveryConfirmed: false,
      compatibleReceiptValidation: { reason: "identity", field: "sequence", expected: "1", received: "999",
        reportedEventCount: 1, reportedStatus: "applied", reportedModifierMask: 0 } });
    terminal.compatibleReceiptValidation!.received = "mutated";
    expect(recentTrustedInputTerminals().at(-1)?.compatibleReceiptValidation?.received).toBe("999");
    expect(test.send).toHaveBeenCalledOnce();
  });

});
