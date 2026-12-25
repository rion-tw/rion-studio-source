  function isToolButtonPosition(value) {
    return Boolean(value) &&
      Number.isInteger(value.xBasisPoints) && value.xBasisPoints >= 0 && value.xBasisPoints <= 10000 &&
      Number.isInteger(value.yBasisPoints) && value.yBasisPoints >= 0 && value.yBasisPoints <= 10000;
  }

  function normalizeMacroToolButtonPosition(value, fallback = state.macroToolButtonPosition) {
    return isToolButtonPosition(value)
      ? { xBasisPoints: value.xBasisPoints, yBasisPoints: value.yBasisPoints }
      : fallback;
  }

  // The position is a share of the free travel, not a pixel offset: every role
  // shows the same setting, and their viewports differ in size and page zoom.
  function updateToolButtonPosition() {
    if (!toolbarElement) return;
    const position = toolButtonDrag?.position ?? pendingToolButtonPosition ?? state.macroToolButtonPosition;
    toolbarElement.style.setProperty("--tool-button-x", String(position.xBasisPoints / 10000));
    toolbarElement.style.setProperty("--tool-button-y", String(position.yBasisPoints / 10000));
    toolbarElement.dataset.menuX = position.xBasisPoints < 5000 ? "start" : "end";
    toolbarElement.dataset.menuY = position.yBasisPoints > 5000 ? "above" : "below";
  }

  function toBasisPoints(offsetPx, travelPx, fallback) {
    if (travelPx <= 0) return fallback;
    return Math.round(Math.min(1, Math.max(0, offsetPx / travelPx)) * 10000);
  }

  function beginToolButtonDrag(event) {
    suppressToolButtonClick = false;
    if (event.button !== 0 || event.isPrimary === false || !isTrustedUserEvent(event)) return;
    const bounds = triggerElement.getBoundingClientRect();
    const viewport = document.documentElement;
    toolButtonDrag = {
      grabX: event.clientX - bounds.left,
      grabY: event.clientY - bounds.top,
      pointerId: event.pointerId,
      position: null,
      startX: event.clientX,
      startY: event.clientY,
      travelX: viewport.clientWidth - bounds.width - toolButtonMarginPx * 2,
      travelY: viewport.clientHeight - bounds.height - toolButtonMarginPx * 2
    };
    try {
      triggerElement.setPointerCapture(event.pointerId);
    } catch {
      // The pointer can already be gone; the drag then ends with its next event.
    }
  }

  function moveToolButtonDrag(event) {
    const drag = toolButtonDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    // A hidden page can miss the release; a buttonless move proves it happened.
    if ((event.buttons & 1) === 0) {
      cancelToolButtonDrag();
      return;
    }
    if (!drag.position) {
      const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
      if (distance < toolButtonDragThresholdPx) return;
      suppressToolButtonClick = true;
      cancelCoordinateMeasureHide();
      setActionMenuVisible(false);
      toolbarElement.classList.add("is-dragging");
    }
    const current = state.macroToolButtonPosition;
    drag.position = {
      xBasisPoints: toBasisPoints(
        event.clientX - drag.grabX - toolButtonMarginPx, drag.travelX, current.xBasisPoints
      ),
      yBasisPoints: toBasisPoints(
        event.clientY - drag.grabY - toolButtonMarginPx, drag.travelY, current.yBasisPoints
      )
    };
    updateToolButtonPosition();
  }

  function finishToolButtonDrag(event) {
    const drag = toolButtonDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    const position = drag.position;
    cancelToolButtonDrag();
    if (position) commitToolButtonPosition(position);
  }

  function cancelToolButtonDrag() {
    const drag = toolButtonDrag;
    if (!drag) return;
    toolButtonDrag = null;
    toolbarElement?.classList.remove("is-dragging");
    if (triggerElement?.hasPointerCapture?.(drag.pointerId)) {
      triggerElement.releasePointerCapture(drag.pointerId);
    }
    updateToolButtonPosition();
  }

  function commitToolButtonPosition(position) {
    const current = pendingToolButtonPosition ?? state.macroToolButtonPosition;
    if (
      position.xBasisPoints === current.xBasisPoints &&
      position.yBasisPoints === current.yBasisPoints
    ) {
      return;
    }
    // A list response read before this write lands still carries the old
    // position, so the dropped one stays on screen until Core answers.
    pendingToolButtonPosition = position;
    updateToolButtonPosition();
    toolButtonCommitTail = toolButtonCommitTail.then(async () => {
      try {
        const nextState = await binding({ type: "move-tool-button", ...position });
        if (disposeIfDetached(nextState)) return;
        // Retire any list response that was read before this write.
        state.requestVersion += 1;
        state.macroToolButtonPosition = normalizeMacroToolButtonPosition(
          nextState?.macroToolButtonPosition
        );
      } catch (error) {
        console.warn("Unable to save the Rion Studio macro button position.", error);
      }
      if (pendingToolButtonPosition !== position) return;
      pendingToolButtonPosition = null;
      if (!isDisposed) updateToolButtonPosition();
    });
  }

  function handleToolButtonClick(event) {
    event.preventDefault();
    event.stopPropagation();
    if (suppressToolButtonClick) {
      suppressToolButtonClick = false;
      return;
    }
    if (!isTrustedUserEvent(event)) return;
    setActionMenuVisible(false);
    void requestOpenMacroPage();
  }

  function installToolButtonDrag() {
    triggerElement.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      beginToolButtonDrag(event);
    });
    triggerElement.addEventListener("pointermove", moveToolButtonDrag);
    triggerElement.addEventListener("pointerup", finishToolButtonDrag);
    triggerElement.addEventListener("pointercancel", cancelToolButtonDrag);
    triggerElement.addEventListener("lostpointercapture", cancelToolButtonDrag);
    // The game reads mouse events too; the captured drag must not turn its camera.
    ["mousemove", "mouseup"].forEach((type) => {
      triggerElement.addEventListener(type, (event) => {
        if (toolButtonDrag || suppressToolButtonClick) event.stopPropagation();
      });
    });
    triggerElement.addEventListener("click", handleToolButtonClick);
  }
