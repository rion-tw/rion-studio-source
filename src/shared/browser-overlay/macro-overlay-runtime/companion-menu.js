  // Screenshot and countdown controls. Core owns every timer and its end; this
  // fragment only draws the remaining time and forwards a trusted click.
  const screenshotIconMarkup = [
    '<svg class="coordinate-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">',
    '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/>',
    '<circle cx="12" cy="13" r="3.5"/>',
    "</svg>"
  ].join("");
  const timerIconMarkup = [
    '<svg class="coordinate-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">',
    '<circle cx="12" cy="13" r="8"/>',
    '<path d="M12 9v4l2 2"/>',
    '<path d="M9 2h6"/>',
    "</svg>"
  ].join("");
  const cellIconMarkup = [
    '<svg class="coordinate-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">',
    '<path d="M9 4H4v5"/>',
    '<path d="M15 20h5v-5"/>',
    '<path d="M4 4l6 6"/>',
    '<path d="M20 20l-6-6"/>',
    "</svg>"
  ].join("");
  const extensionIconMarkup = [
    '<svg class="coordinate-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">',
    '<path d="M9 5a2 2 0 0 1 4 0v1h5v5h1a2 2 0 0 1 0 4h-1v5H5v-5h1a2 2 0 0 0 0-4H5V6h4z"/>',
    "</svg>"
  ].join("");
  const timerMinuteSteps = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240];
  let roleTimersElement = null;
  let roleTimerTick = undefined;
  let renderedRoleTimersMarkup = null;
  let selectedTimerMinuteIndex = timerMinuteSteps.indexOf(5);

  function normalizeRoleTimers(value) {
    if (!Array.isArray(value)) return [];
    return value.filter((timer) =>
      typeof timer?.id === "string" && Number.isFinite(Date.parse(timer.endsAt)));
  }

  function formatTimerSeconds(totalSeconds) {
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = String(totalSeconds % 60).padStart(2, "0");
    return hours > 0
      ? String(hours) + ":" + String(minutes).padStart(2, "0") + ":" + seconds
      : String(minutes) + ":" + seconds;
  }

  function companionMenuMarkup() {
    return [
      '<button class="action-menu-item screenshot-item" type="button" role="menuitem" tabindex="-1">',
      screenshotIconMarkup,
      '<span class="action-menu-label"></span>',
      "</button>",
      '<button class="action-menu-item cell-item" type="button" role="menuitem" tabindex="-1" hidden>',
      cellIconMarkup,
      '<span class="action-menu-label"></span>',
      "</button>",
      '<button class="action-menu-item extension-item" type="button" role="menuitem" tabindex="-1" hidden>',
      extensionIconMarkup,
      '<span class="action-menu-label"></span>',
      "</button>",
      '<div class="timer-menu-row" role="none">',
      timerIconMarkup,
      '<span class="timer-menu-label"></span>',
      '<button class="timer-step" type="button" data-timer-step="-1" tabindex="-1">−</button>',
      '<span class="timer-menu-value"></span>',
      '<button class="timer-step" type="button" data-timer-step="1" tabindex="-1">+</button>',
      '<button class="timer-start" type="button" tabindex="-1"></button>',
      "</div>"
    ].join("");
  }

  async function requestCompanionChange(request) {
    const requestVersion = ++state.requestVersion;
    try {
      const nextState = await binding(request);
      if (requestVersion !== state.requestVersion || disposeIfDetached(nextState)) return;
      applyState(nextState);
      updatePresentation();
    } catch (error) {
      console.warn("Unable to update the Rion Studio game menu.", error);
    }
  }

  function bindTrustedClick(element, action) {
    element?.addEventListener("pointerdown", (event) => event.stopPropagation());
    element?.addEventListener("mousedown", (event) => {
      // The game keeps keyboard focus while a timer is adjusted.
      event.preventDefault();
      event.stopPropagation();
    });
    element?.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (isTrustedUserEvent(event)) action(event);
    });
  }

  function bindCompanionMenu() {
    bindTrustedClick(root.querySelector(".screenshot-item"), () => {
      setActionMenuVisible(false);
      // The page repaints without the menu before main captures it.
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        void Promise.resolve(binding({ type: "screenshot" })).catch((error) => {
          console.warn("Unable to save a Rion Studio screenshot.", error);
        });
      }));
    });
    bindTrustedClick(root.querySelector(".cell-item"), () => {
      setActionMenuVisible(false);
      void requestCompanionChange({ type: "toggle-cell" });
    });
    bindTrustedClick(root.querySelector(".extension-item"), () => {
      setActionMenuVisible(false);
      void Promise.resolve(binding({ type: "extension-menu" })).catch((error) => {
        console.warn("Unable to open the Rion Studio extension menu.", error);
      });
    });
    roleTimersElement = root.querySelector(".role-timers");
    bindTrustedClick(roleTimersElement, (event) => {
      const timerId = event.target?.closest?.("[data-timer-id]")?.dataset.timerId;
      if (timerId) void requestCompanionChange({ type: "timer-clear", timerId });
    });
    bindTrustedClick(root.querySelector(".timer-menu-row"), (event) => {
      const step = Number(event.target?.closest?.("[data-timer-step]")?.dataset.timerStep);
      if (step === 1 || step === -1) {
        selectedTimerMinuteIndex = Math.max(
          0,
          Math.min(timerMinuteSteps.length - 1, selectedTimerMinuteIndex + step)
        );
        updateCompanionMenu();
        return;
      }
      if (!event.target?.closest?.(".timer-start")) return;
      setActionMenuVisible(false);
      void requestCompanionChange({
        type: "timer-start",
        seconds: timerMinuteSteps[selectedTimerMinuteIndex] * 60
      });
    });
  }

  function updateCompanionMenu() {
    const row = root?.querySelector(".timer-menu-row");
    if (!row) return;
    const text = getText();
    root.querySelector(".screenshot-item .action-menu-label").textContent = text.screenshot;
    // Only a role that shares its window with other cells can change size.
    const cellItem = root.querySelector(".cell-item");
    cellItem.hidden = state.cellEnlarged === null;
    cellItem.querySelector(".action-menu-label").textContent =
      state.cellEnlarged ? text.cellRestore : text.cellEnlarge;
    const extensionItem = root.querySelector(".extension-item");
    extensionItem.hidden = !state.hasExtensionPages;
    extensionItem.querySelector(".action-menu-label").textContent = text.extensions;
    row.querySelector(".timer-menu-label").textContent = text.timer;
    row.querySelector(".timer-menu-value").textContent =
      text.timerMinutes.replace("{count}", String(timerMinuteSteps[selectedTimerMinuteIndex]));
    row.querySelector(".timer-start").textContent = text.timerStart;
    row.querySelectorAll(".timer-step").forEach((button) => {
      const isShorter = button.dataset.timerStep === "-1";
      button.setAttribute("aria-label", isShorter ? text.timerShorter : text.timerLonger);
      button.disabled = selectedTimerMinuteIndex === (isShorter ? 0 : timerMinuteSteps.length - 1);
    });
  }

  function stopRoleTimerTick() {
    if (roleTimerTick === undefined) return;
    clearTimeout(roleTimerTick);
    roleTimerTick = undefined;
  }

  function renderRoleTimers() {
    stopRoleTimerTick();
    if (!roleTimersElement) return;
    const text = getText();
    const now = Date.now();
    let nextTickMs = Infinity;
    const markup = state.timers.map((timer) => {
      const remainingMs = Date.parse(timer.endsAt) - now;
      const isElapsed = timer.elapsed === true;
      const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
      if (!isElapsed && remainingMs > 0) {
        nextTickMs = Math.min(nextTickMs, remainingMs - (seconds - 1) * 1000);
      }
      const label = isElapsed ? text.timerElapsed : formatTimerSeconds(seconds);
      return [
        '<button class="role-timer',
        isElapsed ? " is-elapsed" : "",
        '" type="button" tabindex="-1" data-timer-id="',
        escapeHtml(timer.id),
        '" title="',
        escapeHtml(isElapsed ? text.timerDismiss : text.timerCancel),
        '">',
        timerIconMarkup,
        "<span>",
        escapeHtml(label),
        "</span></button>"
      ].join("");
    }).join("");
    if (markup !== renderedRoleTimersMarkup) {
      roleTimersElement.innerHTML = markup;
      renderedRoleTimersMarkup = markup;
    }
    roleTimersElement.hidden = markup.length === 0;
    if (Number.isFinite(nextTickMs) && document.visibilityState !== "hidden") {
      // event-topology: presentation
      roleTimerTick = setTimeout(() => {
        roleTimerTick = undefined;
        if (!isDisposed) renderRoleTimers();
      }, Math.max(20, nextTickMs));
    }
  }
