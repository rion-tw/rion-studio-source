(() => {
  const version = "rion-runtime-indicators-1";
  if (globalThis.__rionStudioRuntimeIndicators?.version === version) return;

  try {
    if (globalThis.top !== globalThis) return;
  } catch {
    return;
  }

  const indicatorCss = "__RION_STUDIO_RUNTIME_INDICATOR_CSS__";
  const hostId = "rion-studio-runtime-indicators-v1";
  const hostStyleEntries = [
    ["all", "initial"],
    ["bottom", "auto"],
    ["display", "block"],
    ["left", "50%"],
    ["pointer-events", "none"],
    ["position", "fixed"],
    ["right", "auto"],
    ["top", "16px"],
    ["transform", "translateX(-50%)"],
    ["width", "max-content"],
    ["z-index", "2147483647"]
  ];
  let host;
  let root;
  let zoomIndicator;
  let zoomTimer;

  function ensureHost() {
    if (!host) {
      host = document.createElement("div");
      host.id = hostId;
      for (const [property, value] of hostStyleEntries) {
        host.style.setProperty(property, value, "important");
      }
      root = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = indicatorCss;
      root.append(style);
    }
    if (!host.isConnected) {
      (document.body || document.documentElement)?.append(host);
    }
    return root;
  }

  function ensureZoomIndicator() {
    if (zoomIndicator?.isConnected) return zoomIndicator;
    zoomIndicator = document.createElement("div");
    zoomIndicator.className = "indicator";
    zoomIndicator.dataset.kind = "zoom";
    zoomIndicator.setAttribute("role", "status");
    zoomIndicator.setAttribute("aria-live", "polite");
    ensureHost().append(zoomIndicator);
    return zoomIndicator;
  }

  function showZoomIndicator(label) {
    const element = ensureZoomIndicator();
    element.textContent = String(label || "");
    clearTimeout(zoomTimer);
    // event-topology: presentation
    zoomTimer = setTimeout(() => {
      element.remove();
      if (zoomIndicator === element) zoomIndicator = undefined;
    }, 1200);
  }

  const controller = Object.freeze({ version });
  globalThis.__rionStudioRuntimeIndicators = controller;
  globalThis.__rionStudioZoomIndicator = showZoomIndicator;
})();
