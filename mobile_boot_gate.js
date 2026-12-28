const DEFERRED_SCRIPT_TYPE = 'application/x-taskpoints-boot-deferred';

// A plain sibling link works even if the runtime loader never starts.
// The high specificity overrides Home's pending-state sibling hiding rule.
const BOOT_RECOVERY_LINK = `<style>
#tp-verified-copy-link{display:none}
html.tp-boot-pending body > #bootSplash ~ #tp-verified-copy-link{
  display:block;position:fixed;z-index:2147483647;top:calc(env(safe-area-inset-top,0px) + 18px);
  left:16px;right:16px;margin:auto;max-width:360px;padding:15px 8px;
  visibility:visible!important;opacity:1!important;pointer-events:auto!important;
  border:1px solid #438c83;border-radius:14px;background:#143a3e;color:#e2fff9;
  text-align:center;font:600 15px/1.4 system-ui,sans-serif;text-decoration:underline;
  animation:tp-show-recovery-link 3s step-end both;
}
@keyframes tp-show-recovery-link{from{transform:translateY(-200vh)}to{transform:none}}
</style><a id="tp-verified-copy-link" href="/verified_secondary_recovery.html">Preview verified recovery copy</a>`;

const COORDINATOR_SCRIPT = `<script id="tp-mobile-boot-runtime-coordinator">
(function coordinateTaskPointsMobileBoot(){
  if (window.__tpMobileBootCoordinator) return;

  const WORD = "TASKPOINTS";
  // Keep the finished TASKPOINTS animation visible briefly, but avoid an
  // extra full second of blank-app waiting once runtime initialization is ready.
  const FINAL_HOLD_MS = 160;
  const shouldGate = document.documentElement.classList.contains("tp-boot-pending");
  const originalCompleteBootView = window.__tpCompleteBootView;
  const titleEl = document.getElementById("matrixTitle");
  const splash = document.getElementById("bootSplash");

  let runtimeStarter = null;
  let resolveRuntimeStarter;
  const runtimeStarterReady = new Promise(resolve => { resolveRuntimeStarter = resolve; });
  let runtimePromise = null;
  let runtimeReady = false;
  let revealOptions = null;
  let finalAt = 0;
  let skipRequested = false;
  let revealed = false;
  let revealTimer = null;
  let titleObserver = null;

  const lateReadyListeners = [];
  const nativeDocumentAdd = document.addEventListener.bind(document);
  const nativeDocumentRemove = document.removeEventListener.bind(document);
  const nativeWindowAdd = window.addEventListener.bind(window);
  const nativeWindowRemove = window.removeEventListener.bind(window);
  let captureLateReady = true;

  // Tiny, content-free boot timeline survives a killed/suspended iPhone tab.
  // Separate from TaskPoints' authoritative game data and safety vault.
  function bootTraceStage(name) {
    try {
      // Settings is also transformed by the mobile boot gate, but opening
      // Settings to inspect the Home trace must NOT overwrite the evidence.
      if (/(^|\\/)settings(?:\\.html)?$/.test(window.location?.pathname || '')) return;
      const storage = window.localStorage;
      const key = 'tp_home_boot_timing_v1';
      const now = new Date();
      const dateKey = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0')
      ].join('-');
      const raw = storage.getItem(key);
      let report = raw ? JSON.parse(raw) : null;
      if (!report || report.dateKey !== dateKey || !Array.isArray(report.phases)) {
        report = { version: 1, dateKey, phases: [], priorAttempts: [] };
      }
      if (name === 'coordinator-start' && report.phases.length) {
        // Keep the previous attempts so two force-closes followed by a
        // successful third try still leave useful troubleshooting evidence.
        report.priorAttempts = Array.isArray(report.priorAttempts) ? report.priorAttempts : [];
        report.priorAttempts.push(report.phases);
        report.priorAttempts = report.priorAttempts.slice(-3);
        report.phases = [];
      }
      report.phases.push({ name, atMs: Math.round(performance.now()) });
      report.phases = report.phases.slice(-16);
      storage.setItem(key, JSON.stringify(report));
    } catch (_) {}
  }
  window.__tpBootTraceStage = bootTraceStage;
  bootTraceStage('coordinator-start');

  function passedReadyEvent(type) {
    if (type === "DOMContentLoaded") return document.readyState !== "loading";
    if (type === "load") return document.readyState === "complete";
    return false;
  }

  function captureListener(target, type, listener, options) {
    if (!captureLateReady || !listener || !passedReadyEvent(type)) return false;
    lateReadyListeners.push({ target, type, listener, options });
    return true;
  }

  document.addEventListener = function(type, listener, options) {
    if (captureListener(document, type, listener, options)) return;
    return nativeDocumentAdd(type, listener, options);
  };
  document.removeEventListener = function(type, listener, options) {
    for (let index = lateReadyListeners.length - 1; index >= 0; index -= 1) {
      const row = lateReadyListeners[index];
      if (row.target === document && row.type === type && row.listener === listener) {
        lateReadyListeners.splice(index, 1);
      }
    }
    return nativeDocumentRemove(type, listener, options);
  };
  window.addEventListener = function(type, listener, options) {
    if (captureListener(window, type, listener, options)) return;
    return nativeWindowAdd(type, listener, options);
  };
  window.removeEventListener = function(type, listener, options) {
    for (let index = lateReadyListeners.length - 1; index >= 0; index -= 1) {
      const row = lateReadyListeners[index];
      if (row.target === window && row.type === type && row.listener === listener) {
        lateReadyListeners.splice(index, 1);
      }
    }
    return nativeWindowRemove(type, listener, options);
  };

  function flushLateReadyListeners() {
    bootTraceStage('ready-listeners-start');
    captureLateReady = false;
    document.addEventListener = nativeDocumentAdd;
    document.removeEventListener = nativeDocumentRemove;
    window.addEventListener = nativeWindowAdd;
    window.removeEventListener = nativeWindowRemove;

    while (lateReadyListeners.length) {
      const row = lateReadyListeners.shift();
      const event = new Event(row.type);
      try {
        if (typeof row.listener === "function") row.listener.call(row.target, event);
        else row.listener?.handleEvent?.(event);
      } catch (error) {
        setTimeout(() => { throw error; });
      }
    }
    bootTraceStage('ready-listeners-finished');
  }

  function titleIsFinal() {
    return Boolean(titleEl && titleEl.textContent.trim() === WORD);
  }

  // A failed or stalled deferred runtime must not trap the user on the splash.
  // This notice lives OUTSIDE the splash so the splash's skip-event handlers
  // cannot intercept taps on the recovery link.
  function showStartupRecovery(reason = "slow") {
    if (revealed || document.getElementById("tp-boot-recovery-notice")) return;
    const parent = document.body || document.documentElement;
    if (!parent) return;
    const notice = document.createElement("div");
    notice.id = "tp-boot-recovery-notice";
    notice.setAttribute("role", "alert");
    notice.style.cssText = "position:fixed;z-index:2147483647;left:14px;right:14px;bottom:max(28px,env(safe-area-inset-bottom));margin:0 auto;max-width:460px;padding:16px;border:1px solid #b86b45;border-radius:14px;background:#241817;color:#ffe3d6;font:14px/1.5 system-ui,sans-serif;box-shadow:0 8px 35px #000a;pointer-events:auto";
    const title = document.createElement("strong");
    title.textContent = reason === "storage" ? "Storage protection activated" : "TaskPoints could not finish opening.";
    const explanation = document.createElement("div");
    explanation.textContent = reason === "storage"
      ? "TaskPoints detected an unexpectedly missing or protected save. Automatic state replacement is locked. Do not reset or clear website data; inspect your recovery copies."
      : reason === "failed"
        ? "The app encountered a startup error. Do not reset, import, or clear website data."
        : "Loading is taking longer than expected. Do not reset, import, or clear website data.";
    const link = document.createElement("a");
    link.href = "/emergency_recovery.html";
    link.textContent = "Open Recovery to inspect saved copies";
    link.style.cssText = "display:block;color:#ffca9f;text-decoration:underline;margin-top:10px;padding:6px 0";
    notice.append(title, explanation, link);
    parent.appendChild(notice);
  }

  function cleanup() {
    titleObserver?.disconnect();
    titleObserver = null;
    if (!splash) return;
    ["pointerdown", "touchstart", "click", "keydown"].forEach(type => {
      splash.removeEventListener(type, captureSkip, true);
    });
  }

  function performReveal() {
    if (revealed || !revealOptions || !runtimeReady) return;
    if (shouldGate && !skipRequested && !finalAt) return;

    const remainingHold = shouldGate && !skipRequested
      ? Math.max(0, FINAL_HOLD_MS - (performance.now() - finalAt))
      : 0;

    if (remainingHold > 0) {
      if (revealTimer !== null) clearTimeout(revealTimer);
      revealTimer = setTimeout(() => {
        revealTimer = null;
        performReveal();
      }, remainingHold);
      return;
    }

    revealed = true;
    bootTraceStage('home-revealed');
    cleanup();
    document.getElementById("tp-verified-copy-link")?.remove();
    document.getElementById("tp-boot-recovery-notice")?.remove();
    if (typeof originalCompleteBootView === "function") {
      originalCompleteBootView(revealOptions);
    }
  }

  function startRuntime() {
    if (runtimePromise) return runtimePromise;
    bootTraceStage('runtime-start');
    runtimePromise = (runtimeStarter ? Promise.resolve(runtimeStarter) : runtimeStarterReady)
      .then(starter => starter())
      .then(() => {
        // Only reveal Home after the complete runtime successfully starts.
        // A failed script must leave the existing read-only Recovery route visible.
        runtimeReady = true;
        bootTraceStage('runtime-ready');
        performReveal();
      })
      .catch(error => {
        console.error("TaskPoints deferred Home startup failed", error);
        bootTraceStage('runtime-error');
        showStartupRecovery(error?.code === "TASKPOINTS_STORAGE_RECOVERY_REQUIRED" || window.TaskPointsCore?.isTaskPointsStorageRecoveryRequired?.() === true ? "storage" : "failed");
      });
    return runtimePromise;
  }

  function markFinalTitle() {
    if (!finalAt) finalAt = performance.now();
    startRuntime();
    performReveal();
  }

  function requestReveal(options = {}) {
    revealOptions = { skipped: Boolean(options.skipped) };
    if (revealOptions.skipped) {
      skipRequested = true;
      if (!finalAt) finalAt = performance.now();
      startRuntime();
    }
    performReveal();
    return true;
  }

  window.__tpCompleteBootView = requestReveal;

  function captureSkip(event) {
    if (event.type === "keydown" && !["Enter", " ", "Escape"].includes(event.key)) return;
    if (event.cancelable) event.preventDefault();
    // Do not swallow this event: the installed sequential-animation handler
    // must also receive it, otherwise it keeps animating after the tap.
    if (skipRequested || revealed) return;

    skipRequested = true;
    revealOptions = { skipped: true };
    finalAt = performance.now();
    if (typeof window.__tpSkipSequentialMatrix === 'function') {
      window.__tpSkipSequentialMatrix();
    } else {
      window.__tpForceMatrixCompletion?.();
    }
    // Skip the title immediately, even if the saved data is still loading.
    // Do not expose empty Home placeholders until the runtime is ready.
    if (titleEl) titleEl.style.display = 'none';
    const hint = splash?.querySelector('.bootSkipHint');
    if (hint) {
      hint.textContent = 'Loading your saved data…';
      hint.setAttribute('aria-hidden', 'false');
    }
    startRuntime();
    performReveal();
  }

  if (shouldGate && splash) {
    ["pointerdown", "touchstart", "click", "keydown"].forEach(type => {
      splash.addEventListener(type, captureSkip, { capture: true, passive: false });
    });
  }

  if (titleEl) {
    titleObserver = new MutationObserver(() => {
      if (titleIsFinal()) markFinalTitle();
    });
    titleObserver.observe(titleEl, { childList: true, subtree: true, characterData: true });
    if (titleIsFinal()) markFinalTitle();
  }

  window.addEventListener("tp:matrixFinished", () => {
    if (!titleIsFinal()) window.__tpForceMatrixFinal?.();
    markFinalTitle();
  }, { once: true });

  window.__tpMobileBootCoordinator = {
    installRuntimeStarter(starter) {
      if (runtimeStarter) return;
      runtimeStarter = starter;
      resolveRuntimeStarter(starter);
      if (!shouldGate || finalAt || skipRequested) startRuntime();
      else if (window.__tpMatrixCompositor && typeof window.requestAnimationFrame === 'function') {
        // Give the title its first painted frame before starting heavy work.
        // Skip and normal completion can still start the same promise sooner.
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
          setTimeout(startRuntime, 0);
        }));
      }
    },
    requestReveal,
    isSkipRequested() { return skipRequested; },
    isRevealed() { return revealed; },
    flushLateReadyListeners
  };

  if (!shouldGate) {
    finalAt = performance.now();
    startRuntime();
  }

  setTimeout(() => {
    if (!shouldGate || finalAt || revealed) return;
    window.__tpForceMatrixCompletion?.();
    if (!titleIsFinal()) window.__tpForceMatrixFinal?.();
    markFinalTitle();
  }, 4200);

  // Independent of matrix animation flags and the main Home code. The old
  // watchdog could think the animation had finished even when data had not.
  setTimeout(() => {
    if (!revealed) showStartupRecovery("slow");
  }, 11000);
})();
</script>`;

const SETTINGS_COLLAPSE_HEAD = `<style id="tp-settings-collapse-prepaint">html.tp-settings-collapsing body{visibility:hidden}</style>
<script id="tp-settings-collapse-prepaint-script">
(function prepareSettingsCollapse(){
  if (/(^|\\/)settings(?:\\.html)?$/.test(location.pathname)) {
    document.documentElement.classList.add("tp-settings-collapsing");
  }
})();
</script>`;

const SETTINGS_COLLAPSE_SCRIPT = `<script id="tp-settings-collapse-all">
(function collapseAllTaskPointsSettingsSections(){
  if (!/(^|\\/)settings(?:\\.html)?$/.test(location.pathname)) return;

  function finish() {
    document.documentElement.classList.remove("tp-settings-collapsing");
  }

  try {
    const stacks = Array.from(document.querySelectorAll("body .space-y-4"));
    const page = stacks.find(container => Array.from(container.children).some(child => {
      const heading = child.querySelector?.(".text-lg.font-semibold");
      return heading && heading.textContent.trim() === "Navigation Shortcuts";
    }));

    if (!page) return;

    const idsByTitle = {
      "Shadow IndexedDB Migration": "shadowMigrationSection",
      "Daily Brief + GitHub": "briefToolsSection",
      "Points Category Report": "categoryReportSection",
      "SCWM 2-Week Trend Lines": "scwmTrendSection",
      "Skills Data": "skillsDataSection",
      "Reset All Data": "resetAllDataSection"
    };

    const cards = Array.from(page.children);
    const navigationCard = cards.find(child => {
      const heading = child.querySelector?.(".text-lg.font-semibold");
      return heading && heading.textContent.trim() === "Navigation Shortcuts";
    });

    for (const card of cards) {
      if (card === navigationCard) continue;

      if (card.tagName === "DETAILS") {
        card.removeAttribute("open");
        card.classList.add("tp-settings-section");
        continue;
      }

      const title = card.querySelector(".text-lg.font-semibold");
      if (!title) continue;
      const titleText = title.textContent.trim();
      const titleBlock = title.parentElement;
      const description = titleBlock?.querySelector(".muted.text-sm") || null;

      const details = document.createElement("details");
      for (const attribute of Array.from(card.attributes)) {
        if (attribute.name === "aria-labelledby") continue;
        details.setAttribute(attribute.name, attribute.value);
      }
      details.removeAttribute("open");
      details.classList.add("tp-settings-section");
      if (!details.id) {
        details.id = idsByTitle[titleText]
          || titleText.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "Section";
      }

      const summary = document.createElement("summary");
      summary.className = "flex items-center justify-between gap-3 flex-wrap cursor-pointer";
      const summaryBlock = document.createElement("div");
      summaryBlock.appendChild(title.cloneNode(true));
      if (description) summaryBlock.appendChild(description.cloneNode(true));
      summary.appendChild(summaryBlock);

      const body = document.createElement("div");
      body.className = "space-y-3 pt-4";

      const headerParent = titleBlock?.parentElement || null;
      if (titleBlock === card) {
        // A direct-child heading has no separate header wrapper. Removing
        // titleBlock here would detach the entire card before replaceWith.
        title.remove();
        description?.remove();
      } else {
        titleBlock?.remove();
        if (headerParent && headerParent !== card && !headerParent.children.length && !headerParent.textContent.trim()) {
          headerParent.remove();
        }
      }

      while (card.firstChild) body.appendChild(card.firstChild);
      details.append(summary, body);
      card.replaceWith(details);
    }

    Array.from(page.children).forEach(child => {
      if (child !== navigationCard && child.tagName === "DETAILS") child.removeAttribute("open");
    });
    window.__tpSettingsSectionsCollapsed = true;
  } catch (error) {
    console.error("TaskPoints Settings collapse setup failed", error);
  } finally {
    finish();
  }
})();
</script>`;

const RUNTIME_LOADER_SCRIPT = `<script id="tp-mobile-boot-runtime-loader">
(function installTaskPointsDeferredRuntime(){
  const coordinator = window.__tpMobileBootCoordinator;
  const isSettingsPage = /(^|\\/)settings(?:\\.html)?$/.test(location.pathname);

  const localLateReadyListeners = [];
  const nativeDocumentAdd = document.addEventListener.bind(document);
  const nativeDocumentRemove = document.removeEventListener.bind(document);
  const nativeWindowAdd = window.addEventListener.bind(window);
  const nativeWindowRemove = window.removeEventListener.bind(window);
  let localReadyCaptureActive = !coordinator;

  function passedReadyEvent(type) {
    if (type === "DOMContentLoaded") return document.readyState !== "loading";
    if (type === "load") return document.readyState === "complete";
    return false;
  }

  function captureLocalReadyListener(target, type, listener, options) {
    if (!localReadyCaptureActive || !listener || !passedReadyEvent(type)) return false;
    localLateReadyListeners.push({ target, type, listener, options });
    return true;
  }

  if (localReadyCaptureActive) {
    document.addEventListener = function(type, listener, options) {
      if (captureLocalReadyListener(document, type, listener, options)) return;
      return nativeDocumentAdd(type, listener, options);
    };
    document.removeEventListener = function(type, listener, options) {
      for (let index = localLateReadyListeners.length - 1; index >= 0; index -= 1) {
        const row = localLateReadyListeners[index];
        if (row.target === document && row.type === type && row.listener === listener) {
          localLateReadyListeners.splice(index, 1);
        }
      }
      return nativeDocumentRemove(type, listener, options);
    };
    window.addEventListener = function(type, listener, options) {
      if (captureLocalReadyListener(window, type, listener, options)) return;
      return nativeWindowAdd(type, listener, options);
    };
    window.removeEventListener = function(type, listener, options) {
      for (let index = localLateReadyListeners.length - 1; index >= 0; index -= 1) {
        const row = localLateReadyListeners[index];
        if (row.target === window && row.type === type && row.listener === listener) {
          localLateReadyListeners.splice(index, 1);
        }
      }
      return nativeWindowRemove(type, listener, options);
    };
  }

  function flushLocalReadyListeners() {
    if (!localReadyCaptureActive) return;
    localReadyCaptureActive = false;
    document.addEventListener = nativeDocumentAdd;
    document.removeEventListener = nativeDocumentRemove;
    window.addEventListener = nativeWindowAdd;
    window.removeEventListener = nativeWindowRemove;

    while (localLateReadyListeners.length) {
      const row = localLateReadyListeners.shift();
      const event = new Event(row.type);
      try {
        if (typeof row.listener === "function") row.listener.call(row.target, event);
        else row.listener?.handleEvent?.(event);
      } catch (error) {
        setTimeout(() => { throw error; });
      }
    }
  }

  function replayScript(node) {
    return new Promise((resolve, reject) => {
      const live = document.createElement("script");
      const originalType = node.getAttribute("data-tp-boot-original-type");

      for (const attribute of Array.from(node.attributes)) {
        if (["type", "data-tp-boot-deferred", "data-tp-boot-original-type", "async", "defer"].includes(attribute.name)) continue;
        live.setAttribute(attribute.name, attribute.value);
      }
      if (originalType) live.setAttribute("type", originalType);

      const source = node.getAttribute("src");
      if (source) {
        live.async = false;
        const isRequiredCore = source.split('?')[0].split('/').pop() === 'scoring_core.js';
        live.addEventListener("load", () => {
          if (isRequiredCore && typeof window.TaskPointsCore?.loadAppState !== "function") {
            reject(new Error("TaskPoints core script loaded but did not initialize"));
            return;
          }
          resolve();
        }, { once: true });
        live.addEventListener("error", () => {
          console.error("TaskPoints startup script failed to load", source);
          if (isRequiredCore) reject(new Error("Required TaskPoints core script could not load"));
          else resolve();
        }, { once: true });
        node.replaceWith(live);
        return;
      }

      live.textContent = node.textContent;
      node.replaceWith(live);
      resolve();
    });
  }

  // Keep read-only, content-free measurements of the deferred scripts.
  // If Safari stalls on a network script or a slow inline initializer, the
  // currently running filename survives a force-close. Never skip a required
  // script, reorder dependency execution, or touch TaskPoints saved data.
  const scriptReplayKey = 'tp_home_boot_script_timing_v1';
  let scriptReplayReport = null;
  function replayScriptLabel(node, index) {
    const source = String(node?.getAttribute?.('src') || '').split('?')[0];
    const basename = source ? source.split('/').pop() : '';
    const id = String(node?.getAttribute?.('id') || '');
    return (basename || id || 'inline-' + index)
      .replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 72);
  }
  function recordScriptReplay(event, label = '', index = 0, total = 0) {
    if (isSettingsPage) return;
    try {
      const store = window.localStorage;
      const now = new Date();
      const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0')].join('-');
      if (!scriptReplayReport) {
        const raw = store.getItem(scriptReplayKey);
        const parsed = raw ? JSON.parse(raw) : null;
        scriptReplayReport = parsed?.dateKey === day && Array.isArray(parsed?.priorAttempts)
          ? parsed : { version: 1, dateKey: day, priorAttempts: [], current: null };
      }
      const atMs = Math.round(performance.now());
      if (event === 'begin') {
        if (scriptReplayReport.current) {
          scriptReplayReport.priorAttempts.push(scriptReplayReport.current);
          scriptReplayReport.priorAttempts = scriptReplayReport.priorAttempts.slice(-3);
        }
        scriptReplayReport.current = {
          completed: 0, total, active: null, slowest: [], finished: false
        };
      } else {
        const current = scriptReplayReport.current;
        if (!current) return;
        if (event === 'start') {
          current.active = { name: label, index, startedAtMs: atMs };
        } else if (event === 'end') {
          const started = current.active?.startedAtMs ?? atMs;
          current.completed++;
          current.active = null;
          current.slowest.push({ name: label, index, durationMs: Math.max(0, atMs - started) });
          current.slowest.sort((a, b) => b.durationMs - a.durationMs);
          current.slowest = current.slowest.slice(0, 10);
        } else if (event === 'finished') {
          current.active = null;
          current.finished = true;
        }
      }
      store.setItem(scriptReplayKey, JSON.stringify(scriptReplayReport));
    } catch (_) { /* diagnostics must never affect boot or recovery */ }
  }

  async function replayDeferredRuntime() {
    window.__tpBootTraceStage?.('scripts-replay-start');
    const runtime = Array.from(document.querySelectorAll('script[data-tp-boot-deferred="runtime"]'));
    const afterRuntime = Array.from(document.querySelectorAll('script[data-tp-boot-deferred="after-runtime"]'));
    const ordered = runtime.concat(afterRuntime);
    recordScriptReplay('begin', '', 0, ordered.length);
    for (let index = 0; index < ordered.length; index++) {
      const node = ordered[index];
      const label = replayScriptLabel(node, index + 1);
      recordScriptReplay('start', label, index + 1);
      try {
        await replayScript(node); // preserve original sequential script ordering
      } finally {
        recordScriptReplay('end', label, index + 1);
      }
    }
    recordScriptReplay('finished');
    window.__tpBootTraceStage?.('scripts-replay-finished');
  }

  function installSettingsLazyInitializers() {
    if (!isSettingsPage || window.__tpSettingsLazyInitializersInstalled) return;
    window.__tpSettingsLazyInitializersInstalled = true;

    function lazySection(sectionId, functionName) {
      const section = document.getElementById(sectionId);
      const original = window[functionName];
      if (!section || typeof original !== "function") return;

      let initialized = false;
      const run = (...args) => {
        initialized = true;
        return original.apply(window, args);
      };

      window[functionName] = function(...args) {
        if (!section.open) return;
        return run(...args);
      };

      section.addEventListener("toggle", () => {
        if (!section.open || initialized) return;
        requestAnimationFrame(() => run());
      });
    }

    lazySection("shadowMigrationSection", "refreshShadowMigrationStatus");
    lazySection("storageHealthSection", "renderStorageHealthPanel");
    lazySection("healthDataManagerSection", "renderHealthDataManager");
    lazySection("habitCalendarReportSection", "renderHabitCalendarSelector");
    lazySection("missingScoresSection", "populateMissingFlexOptions");
    lazySection("scoringSettingsSection", "renderScoringSettings");
    lazySection("habitTagColorsSection", "renderHabitTagColors");
  }

  // An origin may lose localStorage while retaining its independent IndexedDB
  // backups. Probe only when no local lifecycle/backup evidence and no primary
  // survive. A normal startup never opens these databases here.
  function probeIndependentBackup(name, ids) {
    return new Promise(resolve => {
      let db = null, settled = false, timer;
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { db?.close(); } catch (_) {}
        resolve(value);
      };
      timer = setTimeout(() => finish(null), 3000);
      try {
        const request = window.indexedDB.open(name);
        request.onupgradeneeded = () => {
          // Never create or upgrade a database just to inspect it.
          try { request.transaction.abort(); } catch (_) {}
          finish(null);
        };
        request.onerror = request.onblocked = () => finish(null);
        request.onsuccess = () => {
          if (settled) { try { request.result.close(); } catch (_) {} return; }
          db = request.result;
          try {
            if (!db.objectStoreNames.contains('snapshots')) return finish(null);
            const tx = db.transaction('snapshots', 'readonly');
            const store = tx.objectStore('snapshots');
            tx.onerror = tx.onabort = () => finish(null);
            let index = 0;
            const scan = () => {
              if (settled || index >= ids.length) return finish(null);
              const id = ids[index++];
              const read = store.get(id);
              read.onerror = () => finish(null);
              read.onsuccess = () => {
                const row = read.result;
                if (Number(row?.counts?.majorTotal || 0) > 0) {
                  return finish({ counts: row.counts, source: name + ':' + id });
                }
                scan();
              };
            };
            scan();
          } catch (_) { finish(null); }
        };
      } catch (_) { finish(null); }
    });
  }

  async function preflightIndependentRecovery() {
    const read = key => {
      try { return window.localStorage?.getItem(key) ?? null; } catch (_) { return null; }
    };
    // Stop before Home scripts can initialize an empty state. Local evidence
    // works even when the browser cannot open its independent databases.
    const lifecycle = read('taskpoints_primary_lifecycle_v1');
    if (lifecycle === 'confirmed_reset' || read('taskpoints_storage_guard_incident_v1')
      || read('taskpoints_v1') !== null) return false;
    let diag = {}, vault = {};
    try { diag = JSON.parse(read('taskpoints_storage_data_loss_guard_v1') || '{}') || {}; } catch (_) {}
    try { vault = JSON.parse(read('taskpoints_safety_vault_meta_v1') || '{}') || {}; } catch (_) {}
    const counts = [diag.phase5cLastVerifiedCounts, diag.lastVaultCounts]
      .filter(value => Number(value?.majorTotal) > 0)
      .sort((a,b) => Number(b.majorTotal) - Number(a.majorTotal))[0];
    let evidence = null;
    if (lifecycle === 'present' || counts || (vault.schemaVersion === 1 && typeof vault.latestRawHash === 'string')) {
      evidence = {counts: counts || null, source: 'local'};
    } else if (window.indexedDB) {
      evidence = await probeIndependentBackup('taskpoints_safety_vault_v1', ['latest','prev1','prev2','prev3'])
        || await probeIndependentBackup('taskpoints_verified_secondary_v1', ['latest','home_native_latest']);
    }
    if (!evidence || read('taskpoints_v1') !== null
      || read('taskpoints_primary_lifecycle_v1') === 'confirmed_reset') return false;
    // Evidence is only a reason to STOP, not authorization to restore a copy.
    window.__taskPointsIndependentRecoveryEvidence = evidence;
    const incident = {
      schemaVersion: 1, active: true, reason: 'established_primary_missing',
      blockedAtISO: new Date().toISOString(), previousRawHash: null,
      previousCounts: evidence.counts, candidateCounts: null
    };
    try { window.localStorage.setItem('taskpoints_storage_guard_incident_v1', JSON.stringify(incident)); } catch (_) {}
    try { window.localStorage.setItem('taskpoints_phase4_storage_mode_v1', 'off'); } catch (_) {}
    return true;
  }

  const starter = async () => {
    // A blank shell can appear after the key went missing. Only a verified
    // recovery clears this incident. Key presence alone proves nothing.
    if (!isSettingsPage) {
      let missing = false;
      try {
        const incident = JSON.parse(window.localStorage.getItem('taskpoints_storage_guard_incident_v1') || 'null');
        missing = incident?.active === true && incident.reason === 'established_primary_missing';
      } catch (_) { /* existing preflight and core guards still run */ }
      if (missing) {
        const error = new Error('TaskPoints primary save is missing');
        error.code = 'TASKPOINTS_STORAGE_RECOVERY_REQUIRED';
        throw error;
      }
    }
    const independentRecoveryRequired = await preflightIndependentRecovery();
    if (!isSettingsPage && independentRecoveryRequired) {
      const error = new Error('TaskPoints found surviving recovery copies without a primary save');
      error.code = 'TASKPOINTS_STORAGE_RECOVERY_REQUIRED';
      throw error;
    }
    await replayDeferredRuntime();
    if (!isSettingsPage && window.TaskPointsCore?.isTaskPointsStorageRecoveryRequired?.() === true) {
      const error = new Error('TaskPoints storage recovery is required before Home can open');
      error.code = 'TASKPOINTS_STORAGE_RECOVERY_REQUIRED';
      throw error;
    }
    installSettingsLazyInitializers();
    if (coordinator) coordinator.flushLateReadyListeners();
    else flushLocalReadyListeners();
    await Promise.resolve();
    await Promise.resolve();
    // A missing Home state means initialization failed, not that the user's
    // records are empty. Keep the fallback recovery screen instead.
    if (!isSettingsPage && window.TaskPointsCore?.isTaskPointsStorageRecoveryRequired?.() === true) {
      const error = new Error('TaskPoints storage recovery is required before Home can open');
      error.code = 'TASKPOINTS_STORAGE_RECOVERY_REQUIRED';
      throw error;
    }
    if (!isSettingsPage && (
      typeof window.TaskPointsCore?.loadAppState !== 'function'
      || typeof window.TaskPointsHomeLiveState?.getState !== 'function'
    )) {
      throw new Error('TaskPoints Home data runtime did not initialize');
    }
    coordinator?.requestReveal({ skipped: coordinator.isSkipRequested() });
  };

  if (coordinator) {
    coordinator.installRuntimeStarter(starter);
  } else {
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    nextFrame().then(nextFrame).then(starter);
  }
})();
</script>`;

function isHomePagePath(pathname) {
  const clean = String(pathname || '').replace(/\/+$/, '');
  return clean === '' || clean === '/index.html' || clean === '/settings.html' || clean === '/settings';
}

function transformHomeBoot(response) {
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('etag');
  headers.delete('last-modified');
  // Home/Settings contain substantial inline runtime code. Never let Safari,
  // an installed iPhone web app, or an intermediary reuse an older transformed
  // HTML shell after a production deploy; stale inline code can otherwise make
  // a successfully deployed UI fix appear to revert later.
  headers.set('cache-control', 'no-cache, no-store, must-revalidate');
  headers.set('pragma', 'no-cache');
  headers.set('expires', '0');
  headers.set('content-type', 'text/html; charset=utf-8');

  const freshResponse = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });

  let deferRuntime = false;

  return new HTMLRewriter()
    .on('head', {
      element(element) {
        element.append(
          '<link rel="preload" href="/scoring_core.js" as="script">'
          + '<link rel="prefetch" href="/settings.html">'
          + SETTINGS_COLLAPSE_HEAD,
          { html: true }
        );
      }
    })
    .on('script#tp-early-matrix-bootstrap', {
      element(element) {
        // Fetch alongside the animation. The loader still executes each
        // script in dependency order and only after storage preflight.
        element.after(BOOT_RECOVERY_LINK + COORDINATOR_SCRIPT
          + '<link rel="preload" as="script" href="home_rank_percentile_line.js?v=20261104-season4-opponent-record-1">'
          + '<link rel="preload" as="script" href="gold_season_interest.js?v=20261111-season-interest-1">',
          { html: true });
      }
    })
    .on('script', {
      element(element) {
        const src = String(element.getAttribute('src') || '').split('?')[0];
        const isToolbar = /(^|\/)toolbar\.js$/.test(src);
        if (/(^|\/)scoring_core\.js$/.test(src)) deferRuntime = true;
        if (!isToolbar && !deferRuntime) return;

        const originalType = element.getAttribute('type');
        if (originalType) element.setAttribute('data-tp-boot-original-type', originalType);
        element.setAttribute('data-tp-boot-deferred', isToolbar ? 'after-runtime' : 'runtime');
        element.setAttribute('type', DEFERRED_SCRIPT_TYPE);
      }
    })
    .on('body', {
      element(element) {
        element.append(SETTINGS_COLLAPSE_SCRIPT + RUNTIME_LOADER_SCRIPT, { html: true });
      }
    })
    .transform(freshResponse);
}

export { isHomePagePath, transformHomeBoot };
