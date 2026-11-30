function closeAllDropdowns(exception) {
  document.querySelectorAll('.dropdown.open').forEach((dropdown) => {
    if (dropdown === exception) return;
    dropdown.classList.remove('open');
    const toggle = dropdown.querySelector('[data-dropdown-toggle]');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  });
}

window.TP_DEBUG_PERF = window.TP_DEBUG_PERF ?? false;

(function installTaskPointsStateRevision(global) {
  if (global.TaskPointsStateRevision) return;

  const storage = global.localStorage;
  if (!storage) return;

  const REVISION_KEY = 'taskpoints_state_revision_v1';
  const TRACKED_KEYS = new Set([
    global.TaskPointsCore?.STORAGE_KEY || 'taskpoints_v1',
    global.TaskPointsCore?.PENDING_HABIT_DELTAS_KEY || 'taskpoints_pending_habit_deltas_v1',
    'tp_projects_v1'
  ]);
  const baseSetItem = storage.setItem.bind(storage);
  let sequence = 0;

  const read = () => {
    try { return storage.getItem(REVISION_KEY) || ''; }
    catch (_) { return ''; }
  };

  const createRevision = () => {
    sequence += 1;
    return `${Date.now().toString(36)}-${sequence.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  };

  const publishRevision = (reason = 'state-write', emitEvent = true) => {
    const revision = createRevision();
    try {
      baseSetItem(REVISION_KEY, revision);
    } catch (_) {
      return read();
    }
    if (emitEvent && typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
      global.dispatchEvent(new global.CustomEvent('taskpoints:state-revision', {
        detail: { revision, reason }
      }));
    }
    return revision;
  };

  global.TaskPointsStateRevision = {
    installed: true,
    hookInstalled: false,
    key: REVISION_KEY,
    trackedKeys: Array.from(TRACKED_KEYS),
    shouldTrack: (key) => TRACKED_KEYS.has(String(key)),
    read,
    bump: publishRevision,
    ensure: () => read() || publishRevision('bootstrap', false),
    markHookInstalled() { this.hookInstalled = true; }
  };
  global.TaskPointsStateRevision.ensure();
})(window);

const scheduleRender = window.scheduleRender || (() => {
  const queue = new Set();
  let scheduled = false;

  return (fn) => {
    if (typeof fn !== 'function') return;
    queue.add(fn);
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const toRun = Array.from(queue);
      queue.clear();
      toRun.forEach((cb) => cb());
    });
  };
})();

window.scheduleRender = scheduleRender;

let toolbarHeightResizeObserver = null;
let toolbarHeightListenersAdded = false;

function updateToolbarStackHeight(nav, knownHeight) {
  if (!nav) return;
  const height = Number.isFinite(knownHeight)
    ? Math.round(knownHeight)
    : Math.round(nav.getBoundingClientRect().height);

  if (!Number.isFinite(height) || height <= 0) return;
  document.documentElement.style.setProperty('--tp-toolbar-stack-height', `${height}px`);
}


function setupToolbarStackHeightTracking(nav) {
  if (!nav) return;

  updateToolbarStackHeight(nav);
  requestAnimationFrame(() => updateToolbarStackHeight(nav));

  if (toolbarHeightResizeObserver) toolbarHeightResizeObserver.disconnect();
  if (typeof ResizeObserver !== 'undefined') {
    toolbarHeightResizeObserver = new ResizeObserver(() => {
  // During drag we already set --tp-toolbar-stack-height from currentHeight
  if (nav.classList.contains('is-dragging')) return;
  scheduleRender(() => updateToolbarStackHeight(nav));
});

    toolbarHeightResizeObserver.observe(nav);
  }

  if (!toolbarHeightListenersAdded) {
    toolbarHeightListenersAdded = true;
    window.addEventListener('resize', () => updateToolbarStackHeight(nav));
    window.addEventListener('orientationchange', () => updateToolbarStackHeight(nav));
  }
}

function auditDuplicateHabitCompletions(daysBack = 45) {
  try {
    const storageKey = (window.TaskPointsCore && TaskPointsCore.STORAGE_KEY) || STORAGE_KEY_FALLBACK || 'taskpoints_v1';
    const raw = localStorage.getItem(storageKey);
    if (!raw) return;
    const st = window.TaskPointsCore?.readTaskPointsStoredState ? TaskPointsCore.readTaskPointsStoredState(storageKey, {}) : parseTaskPointsRawFallback(raw, {});
    const comps = Array.isArray(st.completions) ? st.completions : [];
    const habits = Array.isArray(st.habits) ? st.habits : [];
    const nameById = new Map(habits.map(h => [h.id, h.name || h.id]));

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysBack);
    cutoff.setHours(0, 0, 0, 0);

    const counts = new Map();
    for (const c of comps) {
      if (!c || (c.source !== 'habit' && c.source !== 'vice') || !c.habitId || !c.dayKey) continue;
      const dt = new Date(`${c.dayKey}T00:00:00`);
      if (Number.isNaN(dt.getTime()) || dt < cutoff) continue;
      const k = `${c.source}|${c.habitId}|${c.dayKey}`;
      counts.set(k, (counts.get(k) || 0) + 1);
    }

    const dupes = [...counts.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
    if (!dupes.length) return;

    const preview = dupes.slice(0, 25).map(([k, n]) => {
      const [src, hid, day] = k.split('|');
      return { source: src, habitId: hid, habit: nameById.get(hid) || hid, dayKey: day, count: n };
    });

    console.warn(`[TaskPoints Audit] Duplicate habit/vice completions detected (last ${daysBack} days):`, preview);

    // Light-touch user-visible warning (once per day)
    alert(`TaskPoints audit: found ${dupes.length} duplicate habit/vice day entries in the last ${daysBack} days. See console for details.`);
  } catch (e) {
    console.warn('auditDuplicateHabitCompletions failed', e);
  }
}

// Always restore the Game shortcut from the shared toolbar, rather than
// depending on the late Gold economy runtime (which some pages do not load).
// The Gold runtime may also add this link; the lookup prevents duplicates.
function ensureGoldLedgerGameMenuLink(menu) {
  if (!menu || menu.querySelector('a[href="gold_ledger.html"]')) return;
  const ratings = menu.querySelector('a[href="game_ratings.html"]');
  if (!ratings) return; // This isn't the Game dropdown.
  const link = document.createElement('a');
  link.href = 'gold_ledger.html';
  link.className = 'btn btn-teal btn-toolbar nav-btn';
  link.textContent = 'Gold Ledger';
  ratings.insertAdjacentElement('afterend', link);
}

function setupDropdowns(root = document) {
  root.querySelectorAll('.dropdown').forEach((dropdown) => {
    const menu = dropdown.querySelector('.dropdown-menu');
    ensureGoldLedgerGameMenuLink(menu);
    if (dropdown.dataset.dropdownReady) return;
    dropdown.dataset.dropdownReady = 'true';
    const toggle = dropdown.querySelector('[data-dropdown-toggle]');
    if (!toggle) return;

    // Prevent taps inside menu from closing it
    if (menu) {
      menu.addEventListener('pointerdown', (e) => e.stopPropagation());
      menu.addEventListener('click', (e) => e.stopPropagation());
    }

    function setExpanded(isOpen) {
      toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }

    function doToggle(e) {
      e.preventDefault();
      e.stopPropagation();

// close other dropdowns, but DO NOT close this one before toggling
closeAllDropdowns(dropdown);

dropdown.classList.toggle('open');
setExpanded(dropdown.classList.contains('open'));

    }

    // Keep click for desktop keyboards/etc, but ignore if it followed a pointer tap
    toggle.addEventListener('click', (e) => {
      const nav = dropdown.closest('#mobileBottomNav');
      if (nav?.dataset.ignoreClick) return;
      doToggle(e);
    });
  });
}

// The draggable bottom toolbar replaces the old header navigation on phones.
// Detach those links entirely (rather than hiding them after paint), while
// keeping their nodes intact so they can be restored when entering desktop mode.
const detachedMobileHeaderNavs = [];
function syncRetiredMobileHeaderNavigation() {
  const mobile = window.matchMedia?.('(max-width: 767px)')?.matches;
  if (mobile == null) return;
  if (mobile) {
    document.querySelectorAll('header .header-nav').forEach((nav) => {
      const placeholder = document.createComment('desktop-only header navigation');
      nav.parentNode?.replaceChild(placeholder, nav);
      if (placeholder.isConnected) detachedMobileHeaderNavs.push({ placeholder, nav });
    });
  } else {
    while (detachedMobileHeaderNavs.length) {
      const { placeholder, nav } = detachedMobileHeaderNavs.pop();
      if (placeholder.isConnected) placeholder.replaceWith(nav);
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  syncRetiredMobileHeaderNavigation();
  const mobileHeaderQuery = window.matchMedia?.('(max-width: 767px)');
  if (mobileHeaderQuery?.addEventListener) {
    mobileHeaderQuery.addEventListener('change', syncRetiredMobileHeaderNavigation);
  } else {
    mobileHeaderQuery?.addListener?.(syncRetiredMobileHeaderNavigation);
  }
  setupDropdowns();

  // Close when tapping/clicking outside
  document.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.dropdown')) return;
    closeAllDropdowns();
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Escape') closeAllDropdowns();
  });
});

// ---------- Shared mobile bottom nav ----------
function buildMobileBottomNavLinks() {
  return `
    <a href="index.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
      <img src="assets/home.png" class="tp-nav-icon" alt="" aria-hidden="true">
      <span class="uppercase tracking-wide text-[10px]">Home</span>
    </a>

<a href="inbox.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
  <span class="tp-nav-emoji" aria-hidden="true">✉️</span>
  <span class="uppercase tracking-wide text-[10px]">Inbox</span>
</a>

    <div class="dropdown mobile-bottom-dropdown">
      <button
        type="button"
        class="mobile-bottom-nav-btn dropdown-toggle flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100"
        data-dropdown-toggle
        aria-expanded="false"
        aria-haspopup="true"
      >
        <img src="assets/game.png" class="tp-nav-icon" alt="" aria-hidden="true">
        <span class="uppercase tracking-wide text-[10px]">Game</span>
      </button>

<div class="dropdown-menu">
  <a href="gamehub.html" class="btn btn-teal btn-toolbar nav-btn">Game Hub</a>
  <a href="game.html" class="btn btn-teal btn-toolbar nav-btn">Players</a>
  <a href="game_ratings.html" class="btn btn-teal btn-toolbar nav-btn">Ratings</a>
  <a href="gold_ledger.html" class="btn btn-teal btn-toolbar nav-btn">Gold Ledger</a>
  <a href="matchups.html" class="btn btn-teal btn-toolbar nav-btn">Matchups</a>
  <a href="head_to_heads.html" class="btn btn-teal btn-toolbar nav-btn">Head to Heads</a>
  <a href="schedule.html" class="btn btn-teal btn-toolbar nav-btn">Schedule</a>
  <a href="standings.html" class="btn btn-teal btn-toolbar nav-btn">Standings</a>
  <a href="rankings.html" class="btn btn-teal btn-toolbar nav-btn">Rankings</a>
  <a href="records.html" class="btn btn-teal btn-toolbar nav-btn">Records</a>
  <a href="tournament.html" class="btn btn-teal btn-toolbar nav-btn">Tourney</a>
  <a href="season.html" class="btn btn-teal btn-toolbar nav-btn">Season</a>
</div>
    </div>

    <a href="settings.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
      <img src="assets/settings.png" class="tp-nav-icon" alt="" aria-hidden="true">
      <span class="uppercase tracking-wide text-[10px]">Settings</span>
    </a>
  `;
}

function ensureBottomToolbarMount() {
  const mounts = Array.from(document.querySelectorAll('#bottomToolbarMount'));
  let mount = mounts.find((item) => item.parentElement === document.body) || mounts[0];

  if (!mount) {
    mount = document.createElement('div');
    mount.id = 'bottomToolbarMount';
    document.body.appendChild(mount);
  } else if (mount.parentElement !== document.body) {
    document.body.appendChild(mount);
  }

  mounts.forEach((item) => {
    if (item !== mount) item.remove();
  });

  return mount;
}

function renderBottomToolbar() {
  const mount = ensureBottomToolbarMount();
  const existingNavs = Array.from(document.querySelectorAll('#mobileBottomNav'));
  existingNavs.forEach((nav) => {
    if (nav.parentElement !== mount) nav.remove();
  });

  mount.innerHTML = `
    <nav
      id="mobileBottomNav"
      class="mobile-bottom-nav-shell fixed inset-x-0 bottom-0 z-40 md:hidden border-t border-slate-800 text-slate-100 drop-shadow-sm"
      style="background: linear-gradient(180deg, #254C52, #1A383B);"
    >
      <div class="max-w-6xl mx-auto flex justify-center py-2 pb-2 text-[11px] mobile-bottom-nav">
        ${buildMobileBottomNavLinks()}
      </div>
      <div class="mobile-bottom-nav-expanded">
        <div class="max-w-6xl mx-auto flex justify-center pt-0 pb-2 text-[11px] mobile-bottom-nav mobile-bottom-nav-secondary" aria-label="Expanded toolbar links">
          <a href="projects.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/projects.png" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Projects</span>
          </a>

          <a href="notes.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/notes.png" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Notes</span>
          </a>

          <a href="achievements.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/trophies.png" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Trophies</span>
          </a>

          <a href="skills.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/skills.png" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Skills</span>
          </a>

          <a href="tournament.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/tourney.png" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Tourney</span>
          </a>

          <a href="season.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/trophies.png" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Season</span>
          </a>
          <a href="today.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
  <img src="assets/today.png" class="tp-nav-icon" alt="" aria-hidden="true">
  <span class="uppercase tracking-wide text-[10px]">Today</span>
</a>
        </div>
      </div>
    </nav>
  `;

  const duplicateNavs = Array.from(document.querySelectorAll('#mobileBottomNav'));
  duplicateNavs.forEach((nav) => {
    if (nav.parentElement !== mount) nav.remove();
  });

  const nav = mount.querySelector('#mobileBottomNav');
  if (nav) {
    setupDropdowns(nav);
    setupBottomNavPressAnimation(nav);
    setupBottomNavDragExpand(nav);
    setupToolbarStackHeightTracking(nav);
  }
}

function setupBottomNavPressAnimation(root = document) {
  const navRows = root.querySelectorAll('.mobile-bottom-nav');
  if (!navRows.length) return;

  navRows.forEach((nav) => {
    if (nav.dataset.navPressReady) return;
    nav.dataset.navPressReady = 'true';

    nav.addEventListener('pointerdown', (event) => {
      const target = event.target.closest('.mobile-bottom-nav-btn');
      if (!target || !nav.contains(target)) return;
      target.classList.remove('is-pressed');
      void target.offsetWidth;
      target.classList.add('is-pressed');
      window.setTimeout(() => target.classList.remove('is-pressed'), 300);
    });
  });
}

function setupPopupMenuPressAnimation() {
  if (window.__tpPopupPressReady) return;
  window.__tpPopupPressReady = true;

  // Animate the remaining Game dropdown buttons in the bottom toolbar.
  const selector = '.mobile-bottom-dropdown .dropdown-menu .btn';

  const press = (el) => {
    el.classList.remove('is-pressed');
    void el.offsetWidth; // restart animation
    el.classList.add('is-pressed');
    window.setTimeout(() => el.classList.remove('is-pressed'), 220);
  };

  const handler = (e) => {
    const el = e.target?.closest?.(selector);
    if (!el) return;
    press(el);
    // Don’t block navigation; just animate.
  };

  // CAPTURE ensures this runs even if dropdown-menu stops bubbling pointerdown
  if (window.PointerEvent) {
    document.addEventListener('pointerdown', handler, { capture: true, passive: true });
  } else {
    document.addEventListener('touchstart', handler, { capture: true, passive: true });
    document.addEventListener('mousedown', handler, { capture: true });
  }
}

function setupBottomNavDragExpand(nav) {
  if (!nav) return;
  if (nav.dataset.navDragReady) return;
  nav.dataset.navDragReady = 'true';
  
  let rafId = null;
  let pendingDragHeight = null;
  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  const collapsedHeight = nav.getBoundingClientRect().height;
  const expandedHeight = collapsedHeight * 3;
  const DRAG_START_PX = 8;   // easier to “catch” the drag
  const DRAG_ARM_PX = 2;     // small movement = stop scroll from winning
  const GRAB_STRIP_PX = 30;
  let currentHeight = collapsedHeight;
  let startY = null;
  let startHeight = collapsedHeight;
  let isDragging = false;
  let isExpanded = false;
  let pointerCaptured = false;
  let activePointerId = null;

  // --- Ensure snap always happens on release (even if release occurs off-nav) ---
let globalReleaseAttached = false;

function attachGlobalRelease() {
  if (globalReleaseAttached) return;
  window.addEventListener('pointerup', finishDrag, { capture: true, passive: false });
  window.addEventListener('pointercancel', finishDrag, { capture: true, passive: false });
  globalReleaseAttached = true;
}

function detachGlobalRelease() {
  if (!globalReleaseAttached) return;
  window.removeEventListener('pointerup', finishDrag, true);
  window.removeEventListener('pointercancel', finishDrag, true);
  globalReleaseAttached = false;
}

function finishDrag(event) {
  // Already finished or not our pointer
  if (startY === null) return;
  if (event && activePointerId != null && event.pointerId != null && event.pointerId !== activePointerId) return;

  if (isDragging && event?.preventDefault) event.preventDefault();

  startY = null;

  if (pointerCaptured) {
    try { nav.releasePointerCapture(activePointerId); } catch (_) {}
  }
  pointerCaptured = false;
  activePointerId = null;

  detachGlobalRelease();
  // Cancel any queued RAF so it can't override the snap after release
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  pendingDragHeight = null;

  // Only snap if it was actually a drag
  if (isDragging) {
    isDragging = false;
    settle();
  }
}

  const isInteractiveTarget = (eventTarget) => Boolean(
    eventTarget.closest(
      'a, button, input, select, textarea, [role="button"], [role="menu"], [role="menuitem"], .mobile-bottom-nav-btn, .dropdown-menu, .menu'
    )
  );

  const isInGrabStrip = (clientY) => {
    const rect = nav.getBoundingClientRect();
    return clientY - rect.top <= GRAB_STRIP_PX;
  };

  const applyHeight = (height, { dragging = false } = {}) => {
    currentHeight = clamp(height, collapsedHeight, expandedHeight);
    const offset = currentHeight - collapsedHeight;

    nav.style.setProperty('--mobile-bottom-nav-offset', `${offset}px`);
    nav.classList.toggle('is-expanded', offset > 0);
    document.body.classList.toggle('mobile-toolbar-expanded', offset > 0);
    nav.classList.toggle('is-dragging', dragging);

    // Key fix:
    // When "collapsed", DO NOT leave an inline height behind.
    // Let CSS own the collapsed height so iOS safe-area / bfcache restores
    // can't strand the toolbar in a half-expanded state.
    if (dragging || offset > 0) {
      nav.style.height = `${currentHeight}px`;
    } else {
      nav.style.removeProperty('height');
    }

    updateToolbarStackHeight(nav, currentHeight);
  };

  const forceCollapsed = () => {
    startY = null;
    isDragging = false;
    isExpanded = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    pendingDragHeight = null;
    
    nav.classList.remove('is-dragging');
    document.body.classList.remove('mobile-toolbar-expanded');
    delete nav.dataset.ignoreClick;

    nav.style.removeProperty('height');
    currentHeight = collapsedHeight;

    updateToolbarStackHeight(nav);
  };

  // Always start collapsed
  forceCollapsed();

  // Also collapse on iOS back/forward cache restores + navigation transitions
  window.addEventListener('pageshow', forceCollapsed);
  window.addEventListener('pagehide', forceCollapsed);


  const onPointerMove = (event) => {
    if (activePointerId !== event.pointerId) return;
    if (startY === null) return;
    const delta = startY - event.clientY;
    // If the finger is moving at all, stop the page from treating it like a scroll.
// We still won’t “start dragging” (ignore clicks, animate height, etc.) until DRAG_START_PX.
if (!isDragging && Math.abs(delta) > DRAG_ARM_PX) {
  event.preventDefault();
}

if (!isDragging && Math.abs(delta) > DRAG_START_PX) {
  isDragging = true;
  nav.dataset.ignoreClick = '1';

  if (!pointerCaptured) {
    try { nav.setPointerCapture(event.pointerId); pointerCaptured = true; } catch (_) {}
  }

  attachGlobalRelease();
}



if (!isDragging) return;
event.preventDefault();

pendingDragHeight = startHeight + delta;
if (rafId) return;

rafId = requestAnimationFrame(() => {
  rafId = null;

  // If the drag already ended, don't apply a stale height that would "unsnap" the toolbar.
  if (startY === null || !isDragging) {
    pendingDragHeight = null;
    return;
  }

  if (pendingDragHeight == null) return;
  applyHeight(pendingDragHeight, { dragging: true });
  pendingDragHeight = null;
});


  };

  const settle = () => {
    const midpoint = collapsedHeight + (expandedHeight - collapsedHeight) / 2;
    isExpanded = currentHeight >= midpoint;
    applyHeight(isExpanded ? expandedHeight : collapsedHeight, { dragging: false });
    window.setTimeout(() => delete nav.dataset.ignoreClick, 450);
  };

  nav.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0) return;

      // If user is interacting with an open popup menu, don't start a drag.
      if (event.target.closest('.dropdown-menu')) return;


      
      startY = event.clientY;
      startHeight = currentHeight;
      isDragging = false;
      pointerCaptured = false;
      activePointerId = event.pointerId;
    },
    { capture: true }
  );

  nav.addEventListener('pointermove', onPointerMove, { passive: false });

// iOS Safari fallback: prevent the page from scrolling while interacting with the toolbar
nav.addEventListener('touchmove', (e) => {
  if (startY !== null) e.preventDefault();
}, { passive: false });

  
nav.addEventListener('pointerup', (event) => {
  finishDrag(event);
});

nav.addEventListener('pointercancel', (event) => {
  finishDrag(event);
});




 
  
  nav.addEventListener('click', (event) => {
    if (!nav.dataset.ignoreClick) return;
    event.preventDefault();
    event.stopPropagation();
  });
}

// ---------- Inbox auto-population ----------
const TP_INBOX_UPSET_OVR_GAP = 20;
const TP_INBOX_ADVANCEMENT_ROUNDS = new Set(['quarterfinals', 'semifinals', 'finals']);

function tpInboxDateKey(value) {
  if (!value) return '';
  if (window.TaskPointsCore?.dateKey) return TaskPointsCore.dateKey(value);
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function tpInboxAddDays(dateKeyStr, amount) {
  if (window.TaskPointsCore?.addDaysToDateKey) {
    return TaskPointsCore.addDaysToDateKey(dateKeyStr, amount);
  }
  const [y, m, d] = String(dateKeyStr || '').split('-').map(Number);
  if (![y, m, d].every(Number.isFinite)) return '';
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + Number(amount || 0));
  return tpInboxDateKey(date);
}

function tpInboxRevealDayKey(now = new Date()) {
  const shifted = new Date(now);
  if (shifted.getHours() < 5) shifted.setDate(shifted.getDate() - 1);
  shifted.setHours(0, 0, 0, 0);
  return tpInboxDateKey(shifted);
}

function tpInboxIsResultRevealed(dateKeyStr, now = new Date()) {
  const key = String(dateKeyStr || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) && key < tpInboxRevealDayKey(now);
}

function tpInboxClamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function tpInboxNormalizedRisky(rawRisky) {
  let n = Number(rawRisky);
  if (!Number.isFinite(n)) return 0;
  if (n > 10) n /= 10;
  return tpInboxClamp(n, 0, 10);
}

function tpInboxPlayerOverall(player) {
  if (!player || player.id === 'YOU' || player.isYou) return null;
  const baseline = Number(player.baseline);
  if (!Number.isFinite(baseline)) return null;

  const variance = Math.max(0, Number(player.variance) || 0);
  const rawTilt = Number(player.varianceTilt);
  const tilt = Number.isFinite(rawTilt) ? tpInboxClamp(rawTilt, 0, 100) : 50;
  const momentum = tpInboxClamp(Number(player.momentum), 0, 100);
  const intimidation = tpInboxClamp(Number(player.intimidation ?? player.int ?? 0), 0, 100);
  const poise = tpInboxClamp(Number(player.poise), 0, 100);
  const riskChance = tpInboxClamp(tpInboxNormalizedRisky(player.risky) / 10, 0, 1);

  const rawOverall =
    baseline
    + variance * ((tilt - 50) / 100)
    + 8 * (momentum / 100) * ((tilt - 50) / 50)
    + 0.15 * variance * riskChance
    + 0.08 * intimidation
    + 0.07 * poise;

  return Math.max(0, Math.min(99, Math.round(rawOverall)));
}

function tpInboxMatchupDateKey(matchup) {
  return String(
    matchup?.dateKey
    || matchup?.date
    || (matchup?.dateISO ? tpInboxDateKey(matchup.dateISO) : '')
    || ''
  ).slice(0, 10);
}

function tpInboxMatchupId(matchup) {
  return String(
    matchup?.id
    || matchup?.matchupId
    || `${tpInboxMatchupDateKey(matchup)}:${matchup?.playerAId || ''}:${matchup?.playerBId || ''}`
  );
}

function tpInboxPlayerName(state, playerId, fallback = '') {
  if (playerId === 'YOU') return String(state?.youName || '').trim() || 'You';
  const player = (Array.isArray(state?.players) ? state.players : [])
    .find((item) => item?.id === playerId);
  return String(player?.name || fallback || playerId || 'Unknown Player');
}

function tpInboxWinnerFromMatchup(matchup) {
  const playerAId = String(matchup?.playerAId || '');
  const playerBId = String(matchup?.playerBId || '');
  const scoreA = Number(matchup?.scoreA ?? matchup?.playerAScore);
  const scoreB = Number(matchup?.scoreB ?? matchup?.playerBScore);
  if (!playerAId || !playerBId || !Number.isFinite(scoreA) || !Number.isFinite(scoreB) || scoreA === scoreB) {
    return null;
  }

  const explicitWinnerId = String(matchup?.winnerId || '');
  const winnerIsA = explicitWinnerId
    ? explicitWinnerId === playerAId
    : scoreA > scoreB;
  const winnerId = winnerIsA ? playerAId : playerBId;
  const loserId = winnerIsA ? playerBId : playerAId;

  return {
    winnerId,
    loserId,
    winnerScore: winnerIsA ? scoreA : scoreB,
    loserScore: winnerIsA ? scoreB : scoreA
  };
}

function tpInboxFormatScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function tpInboxOrdinal(value) {
  const n = Math.max(1, Math.floor(Number(value) || 1));
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function tpInboxBuildRecordRows(state, now = new Date()) {
  const rows = [];
  const activeIds = new Set(['YOU']);
  const playerMap = new Map();
  (Array.isArray(state?.players) ? state.players : []).forEach((player) => {
    if (!player?.id || player.active === false) return;
    activeIds.add(player.id);
    playerMap.set(player.id, player);
  });

  const aggregated = window.TaskPointsCore?.aggregateCompletionsByDate
    ? TaskPointsCore.aggregateCompletionsByDate(state?.completions || [], state)
    : { dailyTotals: {} };
  const youTotals = window.TaskPointsCore?.computeDailyTotalsWithInertia
    ? TaskPointsCore.computeDailyTotalsWithInertia(aggregated?.dailyTotals || {}, state)
    : (aggregated?.dailyTotals || {});

  Object.entries(youTotals).forEach(([date, score]) => {
    const numericScore = Number(score);
    if (!Number.isFinite(numericScore)) return;
    rows.push({
      date,
      playerId: 'YOU',
      playerName: tpInboxPlayerName(state, 'YOU'),
      score: Number(numericScore.toFixed(1))
    });
  });

  (Array.isArray(state?.gameHistory) ? state.gameHistory : []).forEach((entry) => {
    if (!entry?.playerId || !activeIds.has(entry.playerId)) return;
    const date = String(entry.dateKey || entry.date || '').slice(0, 10);
    if (!tpInboxIsResultRevealed(date, now)) return;
    const score = Number(entry.score ?? entry.points ?? entry.total);
    if (!Number.isFinite(score)) return;
    rows.push({
      date,
      playerId: entry.playerId,
      playerName: tpInboxPlayerName(state, entry.playerId, playerMap.get(entry.playerId)?.name),
      score: Number(score.toFixed(1))
    });
  });

  rows.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(b.date).localeCompare(String(a.date));
  });
  return rows;
}

function tpInboxSeriesWinnerId(series) {
  if (window.TaskPointsCore?.getSeasonSeriesWinner) {
    return TaskPointsCore.getSeasonSeriesWinner(series) || '';
  }
  if (series?.winnerId) return series.winnerId;
  const winsNeeded = Number(series?.winsNeeded) || Math.floor((Number(series?.bestOf) || 1) / 2) + 1;
  const winsA = Number(series?.winsA) || 0;
  const winsB = Number(series?.winsB) || 0;
  if (winsA >= winsNeeded && winsA > winsB) return series?.playerAId || '';
  if (winsB >= winsNeeded && winsB > winsA) return series?.playerBId || '';
  return '';
}

function tpInboxSeriesClinchDateKey(series) {
  const winnerId = String(tpInboxSeriesWinnerId(series) || '');
  if (!winnerId) return '';
  const playerAId = String(series?.playerAId || '');
  const playerBId = String(series?.playerBId || '');
  const winsNeeded = Number(series?.winsNeeded) || Math.floor((Number(series?.bestOf) || 1) / 2) + 1;
  const results = (Array.isArray(series?.gameResults) ? series.gameResults : []).slice();

  results.sort((a, b) => {
    const gameA = Number(a?.gameNumber ?? a?.seriesGameNumber ?? a?.game ?? 0);
    const gameB = Number(b?.gameNumber ?? b?.seriesGameNumber ?? b?.game ?? 0);
    if (gameA !== gameB) return gameA - gameB;
    const dateA = String(a?.dateKey || a?.date || '').slice(0, 10);
    const dateB = String(b?.dateKey || b?.date || '').slice(0, 10);
    return dateA.localeCompare(dateB);
  });

  let winsA = 0;
  let winsB = 0;
  for (const result of results) {
    const resultWinnerId = String(result?.winnerId || '');
    if (resultWinnerId === playerAId) winsA += 1;
    if (resultWinnerId === playerBId) winsB += 1;
    const resultDateKey = String(
      result?.dateKey
      || result?.date
      || (result?.completedAtISO ? tpInboxDateKey(result.completedAtISO) : '')
      || (result?.recordedAtISO ? tpInboxDateKey(result.recordedAtISO) : '')
      || ''
    ).slice(0, 10);
    if (winnerId === playerAId && winsA >= winsNeeded && winsA > winsB) return resultDateKey;
    if (winnerId === playerBId && winsB >= winsNeeded && winsB > winsA) return resultDateKey;
  }

  return String(
    series?.completedDateKey
    || series?.winnerDateKey
    || (series?.completedAtISO ? tpInboxDateKey(series.completedAtISO) : '')
    || ''
  ).slice(0, 10);
}

function tpInboxCollectSeries(state) {
  const seasons = [];
  if (state?.currentSeason) seasons.push(state.currentSeason);
  (Array.isArray(state?.seasonHistory) ? state.seasonHistory : []).forEach((season) => {
    if (season) seasons.push(season);
  });

  const rows = [];
  const seen = new Set();
  seasons.forEach((season) => {
    const seasonId = String(season?.id || season?.seasonId || 'season');
    const seriesRows = [
      ...Object.values(season?.series && typeof season.series === 'object' ? season.series : {}),
      ...(Array.isArray(season?.seriesResults) ? season.seriesResults : [])
    ];
    seriesRows.forEach((series) => {
      if (!series) return;
      const seriesId = String(series.id || series.seriesId || '');
      if (!seriesId) return;
      const key = `${seasonId}:${seriesId}`;
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({ season, seasonId, series, seriesId });
    });
  });
  return rows;
}

function tpInboxRoundName(series) {
  return String(
    series?.roundName
    || window.TaskPointsCore?.getSeasonDisplayName?.(series?.roundId)
    || series?.roundId
    || 'Tournament series'
  ).replaceAll('_', ' ');
}

function tpInboxAdvancementTitle(roundId) {
  if (roundId === 'quarterfinals') return 'Advancing to the Semifinals';
  if (roundId === 'semifinals') return 'Advancing to the Finals';
  if (roundId === 'finals') return 'Tournament champion';
  return 'Series clinched';
}

function tpGenerateInboxMessages(sourceState, options = {}) {
  const state = sourceState && typeof sourceState === 'object' ? sourceState : {};
  const now = options.now instanceof Date ? options.now : new Date();
  const activeRevealDayKey = tpInboxRevealDayKey(now);
  const latestRevealableDateKey = tpInboxAddDays(activeRevealDayKey, -1);
  const existingMessages = Array.isArray(state.inboxMessages) ? state.inboxMessages.slice() : [];
  const processed = state.inboxProcessedEventIds && typeof state.inboxProcessedEventIds === 'object' && !Array.isArray(state.inboxProcessedEventIds)
    ? { ...state.inboxProcessedEventIds }
    : {};
  let startedDateKey = String(state.inboxStartedDateKey || '').slice(0, 10);
  let changed = false;

  // First installation processes only the most recently revealed day, not the entire history.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startedDateKey)) {
    startedDateKey = latestRevealableDateKey;
    changed = true;
  }

  const playerById = new Map((Array.isArray(state.players) ? state.players : []).map((player) => [player?.id, player]));
  const recordRows = tpInboxBuildRecordRows(state, now);
  const addedMessages = [];
  const nowISO = now.toISOString();

  const dateIsEligible = (date) => (
    /^\d{4}-\d{2}-\d{2}$/.test(date)
    && date >= startedDateKey
    && date <= latestRevealableDateKey
  );

  const markProcessed = (eventId) => {
    if (processed[eventId]) return false;
    processed[eventId] = true;
    changed = true;
    return true;
  };

  const addMessage = (message) => {
    if (!message?.id || existingMessages.some((item) => item?.id === message.id)) return;
    const complete = {
      read: false,
      archived: false,
      createdAtISO: nowISO,
      ...message
    };
    existingMessages.push(complete);
    addedMessages.push(complete);
    changed = true;
  };

  (Array.isArray(state.matchups) ? state.matchups : []).forEach((matchup) => {
    const eventDateKey = tpInboxMatchupDateKey(matchup);
    if (!dateIsEligible(eventDateKey)) return;
    const matchupId = tpInboxMatchupId(matchup);
    const winner = tpInboxWinnerFromMatchup(matchup);

    const upsetEventId = `single-upset:${matchupId}`;
    if (markProcessed(upsetEventId) && winner) {
      const type = String(matchup?.matchupType || '').toLowerCase();
      const isSeasonExhibition = type === 'exhibition' && Boolean(matchup?.seasonId);
      const winnerPlayer = playerById.get(winner.winnerId);
      const loserPlayer = playerById.get(winner.loserId);
      const winnerOvr = tpInboxPlayerOverall(winnerPlayer);
      const loserOvr = tpInboxPlayerOverall(loserPlayer);
      const gap = Number.isFinite(winnerOvr) && Number.isFinite(loserOvr) ? loserOvr - winnerOvr : 0;

      if (!isSeasonExhibition && gap >= TP_INBOX_UPSET_OVR_GAP) {
        const winnerName = tpInboxPlayerName(state, winner.winnerId, matchup?.playerAName || matchup?.playerBName);
        const loserName = tpInboxPlayerName(state, winner.loserId, matchup?.playerAName || matchup?.playerBName);
        addMessage({
          id: upsetEventId,
          type: 'single_upset',
          eventDateKey,
          title: 'Single-game upset',
          body: `${winnerName} (${winnerOvr} OVR) defeated ${loserName} (${loserOvr} OVR), ${tpInboxFormatScore(winner.winnerScore)}–${tpInboxFormatScore(winner.loserScore)}. The winner entered ${gap} OVR lower.`,
          relatedPage: 'matchups.html'
        });
      }
    }

    const candidates = [
      { playerId: matchup?.playerAId, score: Number(matchup?.scoreA ?? matchup?.playerAScore) },
      { playerId: matchup?.playerBId, score: Number(matchup?.scoreB ?? matchup?.playerBScore) }
    ];

    candidates.forEach((candidate) => {
      if (!candidate.playerId || !Number.isFinite(candidate.score)) return;
      const recordEventId = `record:${eventDateKey}:${candidate.playerId}`;
      if (!markProcessed(recordEventId)) return;
      const normalizedScore = Number(candidate.score.toFixed(1));
      const rankIndex = recordRows.findIndex((row) => (
        row.playerId === candidate.playerId
        && row.date === eventDateKey
        && Math.abs(row.score - normalizedScore) < 0.001
      ));
      const rank = rankIndex + 1;
      if (rank < 1 || rank > 50) return;
      const playerName = tpInboxPlayerName(state, candidate.playerId);
      addMessage({
        id: recordEventId,
        type: 'record',
        eventDateKey,
        title: 'Top-50 score',
        body: `${playerName} scored ${tpInboxFormatScore(normalizedScore)}, the ${tpInboxOrdinal(rank)}-highest single-day score ever and No. ${rank} on the Records page.`,
        relatedPage: 'records.html',
        rank
      });
    });
  });

  tpInboxCollectSeries(state).forEach(({ seasonId, seriesId, series }) => {
    const eventDateKey = tpInboxSeriesClinchDateKey(series);
    if (!dateIsEligible(eventDateKey)) return;
    const winnerId = String(tpInboxSeriesWinnerId(series) || '');
    if (!winnerId) return;
    const loserId = winnerId === series?.playerAId ? series?.playerBId : series?.playerAId;
    const winnerIsA = winnerId === series?.playerAId;
    const winnerWins = Number(winnerIsA ? series?.winsA : series?.winsB) || 0;
    const loserWins = Number(winnerIsA ? series?.winsB : series?.winsA) || 0;
    const winnerName = tpInboxPlayerName(state, winnerId, winnerIsA ? series?.playerAName : series?.playerBName);
    const loserName = tpInboxPlayerName(state, loserId, winnerIsA ? series?.playerBName : series?.playerAName);
    const roundId = String(series?.roundId || '').toLowerCase();
    const roundName = tpInboxRoundName(series);

    const upsetEventId = `series-upset:${seasonId}:${seriesId}`;
    if (markProcessed(upsetEventId)) {
      const winnerOvr = tpInboxPlayerOverall(playerById.get(winnerId));
      const loserOvr = tpInboxPlayerOverall(playerById.get(loserId));
      const gap = Number.isFinite(winnerOvr) && Number.isFinite(loserOvr) ? loserOvr - winnerOvr : 0;
      if (gap >= TP_INBOX_UPSET_OVR_GAP) {
        addMessage({
          id: upsetEventId,
          type: 'series_upset',
          eventDateKey,
          title: 'Tournament-series upset',
          body: `${winnerName} (${winnerOvr} OVR) defeated ${loserName} (${loserOvr} OVR) in the ${roundName}, ${winnerWins}–${loserWins}. The winner entered ${gap} OVR lower.`,
          relatedPage: 'tournament.html'
        });
      }
    }

    if (TP_INBOX_ADVANCEMENT_ROUNDS.has(roundId)) {
      const advanceEventId = `series-advance:${seasonId}:${seriesId}`;
      if (markProcessed(advanceEventId)) {
        addMessage({
          id: advanceEventId,
          type: 'series_advance',
          eventDateKey,
          title: tpInboxAdvancementTitle(roundId),
          body: `${winnerName} defeated ${loserName}, ${winnerWins}–${loserWins}, to clinch the ${roundName}${roundId === 'finals' ? ' and win the tournament' : ''}.`,
          relatedPage: 'tournament.html'
        });
      }
    }
  });

  return {
    changed,
    addedMessages,
    state: {
      ...state,
      inboxMessages: existingMessages,
      inboxProcessedEventIds: processed,
      inboxStartedDateKey: startedDateKey
    }
  };
}


const TP_INBOX_SCAN_CHECKPOINT_KEY = 'taskpoints_inbox_scan_checkpoint_v1';
const TP_INBOX_SCAN_ALGORITHM_VERSION = '20260805-1';

function tpInboxRawFingerprint(raw) {
  const value = String(raw || '');
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${value.length}:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function tpInboxReadStorageFingerprint(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    return typeof raw === 'string' ? tpInboxRawFingerprint(raw) : '';
  } catch (_) {
    return '';
  }
}

function tpInboxReadScanCheckpoint() {
  try {
    const raw = localStorage.getItem(TP_INBOX_SCAN_CHECKPOINT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

function tpInboxScanCheckpointMatches({ revealDayKey, fingerprint }) {
  if (!revealDayKey || !fingerprint) return false;
  const checkpoint = tpInboxReadScanCheckpoint();
  return Boolean(
    checkpoint
    && checkpoint.version === TP_INBOX_SCAN_ALGORITHM_VERSION
    && checkpoint.revealDayKey === revealDayKey
    && checkpoint.fingerprint === fingerprint
  );
}

function tpInboxWriteScanCheckpoint({ revealDayKey, fingerprint }) {
  if (!revealDayKey || !fingerprint) return false;
  try {
    localStorage.setItem(TP_INBOX_SCAN_CHECKPOINT_KEY, JSON.stringify({
      version: TP_INBOX_SCAN_ALGORITHM_VERSION,
      revealDayKey,
      fingerprint,
      checkedAtISO: new Date().toISOString()
    }));
    return true;
  } catch (_) {
    return false;
  }
}

function autoPopulateTaskPointsInbox(options = {}) {
  if (!window.TaskPointsCore?.loadAppState || !window.TaskPointsCore?.mergeAndSaveState) return null;

  const storageKey = window.TaskPointsCore?.STORAGE_KEY || 'taskpoints_v1';
  const now = options.now instanceof Date ? options.now : new Date();
  const revealDayKey = tpInboxRevealDayKey(now);
  const sourceFingerprint = tpInboxReadStorageFingerprint(storageKey);

  if (!options.force && tpInboxScanCheckpointMatches({ revealDayKey, fingerprint: sourceFingerprint })) {
    return {
      changed: false,
      skipped: true,
      reason: 'unchanged-source',
      revealDayKey
    };
  }

  try {
    const loaded = TaskPointsCore.loadAppState({ syncDerived: true, persistSync: true });
    const result = tpGenerateInboxMessages(loaded?.state || {}, { now });
    if (result.changed) {
      TaskPointsCore.mergeAndSaveState({
        inboxMessages: result.state.inboxMessages,
        inboxProcessedEventIds: result.state.inboxProcessedEventIds,
        inboxStartedDateKey: result.state.inboxStartedDateKey
      }, {
        savePath: 'inbox-auto-populate',
        immediateWrite: true,
        assumeNormalized: true
      });

      const activeCount = (Array.isArray(result.state.inboxMessages) ? result.state.inboxMessages : [])
        .filter((message) => message && message.archived !== true)
        .length;
      if (typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
        window.dispatchEvent(new window.CustomEvent('taskpoints:inbox-updated', {
          detail: { count: activeCount }
        }));
      }
    } else {
      const finalFingerprint = tpInboxReadStorageFingerprint(storageKey) || sourceFingerprint;
      tpInboxWriteScanCheckpoint({ revealDayKey, fingerprint: finalFingerprint });
    }
    return { ...result, skipped: false, revealDayKey };
  } catch (error) {
    console.warn('TaskPoints Inbox auto-population failed', error);
    return null;
  }
}

window.TaskPointsInbox = {
  populate: autoPopulateTaskPointsInbox,
  generate: tpGenerateInboxMessages,
  revealDayKey: tpInboxRevealDayKey,
  isResultRevealed: tpInboxIsResultRevealed,
  upsetOverallGap: TP_INBOX_UPSET_OVR_GAP
};

let taskPointsToolbarMaintenanceScheduled = false;

function runTaskPointsToolbarMaintenance(options = {}) {
  if (options.populateInbox !== false) autoPopulateTaskPointsInbox();
  try {
    const k = 'tp_audit_dupe_habits_last_run';
    const today = new Date().toISOString().slice(0,10);
    if (localStorage.getItem(k) !== today) {
      localStorage.setItem(k, today);
      auditDuplicateHabitCompletions(45);
    }
  } catch (_) {}
}

function scheduleTaskPointsInboxAuditAfterStartup() {
  let completed = false;
  let timer = null;
  let visibilityBound = false;

  const cleanup = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (visibilityBound) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = false;
    }
  };

  const runWhenIdle = () => {
    if (completed) return;
    if (document.hidden) {
      if (!visibilityBound) {
        visibilityBound = true;
        document.addEventListener('visibilitychange', onVisibilityChange);
      }
      return;
    }

    const auditOnly = () => {
      if (completed || document.hidden) {
        if (!completed) schedule(5000);
        return;
      }
      completed = true;
      cleanup();
      runTaskPointsToolbarMaintenance({ populateInbox: false });
    };

    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(auditOnly, { timeout: 5000 });
    } else {
      window.setTimeout(auditOnly, 0);
    }
  };

  const schedule = (delayMs) => {
    if (completed) return;
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      runWhenIdle();
    }, delayMs);
  };

  function onVisibilityChange() {
    if (document.hidden || completed) return;
    if (visibilityBound) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = false;
    }
    schedule(1000);
  }

  schedule(30000);
}

function scheduleTaskPointsToolbarMaintenance() {
  if (taskPointsToolbarMaintenanceScheduled) return;
  taskPointsToolbarMaintenanceScheduled = true;

  const run = () => runTaskPointsToolbarMaintenance();
  if (isInboxPagePathname(window.location.pathname)) {
    // inbox.html owns message generation after its first interactive paint.
    scheduleTaskPointsInboxAuditAfterStartup();
    return;
  }

  if (!isMainPagePathname(window.location.pathname)) {
  const gate = window.TaskPointsCore?.whenStorageMaintenanceQuiet;
  if (typeof gate === 'function') {
    Promise.resolve(gate(run, { reason: 'toolbar_background_maintenance' }))
      .catch(() => window.setTimeout(run, 5000));
  } else {
    // Preserve eventual maintenance if the shared gate is unavailable.
    window.setTimeout(run, 5000);
  }
  return;
}

  if (window.TaskPointsHomeIdleQueue?.enqueue) {
    window.TaskPointsHomeIdleQueue.enqueue('home-toolbar-maintenance', run, { delayMs: 22000 });
  } else {
    window.setTimeout(run, 22000);
  }
}

function initToolbarNow() {
  renderBottomToolbar();
  setupPopupMenuPressAnimation();
  scheduleTaskPointsToolbarMaintenance();
}

let toolbarInitialized = false;

function initToolbarNowOnce() {
  if (toolbarInitialized) return;
  toolbarInitialized = true;
  initToolbarNow();
}

function isMainPagePathname(pathname) {
  return pathname === '/' || pathname.endsWith('/index.html');
}

function isInboxPagePathname(pathname) {
  return pathname === '/inbox.html' || pathname.endsWith('/inbox.html');
}

function shouldDelayToolbarForBoot() {
  return isMainPagePathname(window.location.pathname) &&
    document.documentElement.classList.contains('tp-boot-pending');
}

function initToolbarWithBootGate() {
  if (shouldDelayToolbarForBoot()) {
    window.addEventListener('tp:bootFinished', initToolbarNowOnce, { once: true });
    return;
  }
  initToolbarNowOnce();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initToolbarWithBootGate, { once: true });
} else {
  initToolbarWithBootGate();
}

// ---------- Modal viewport + iOS focus zoom fix ----------
// iOS Safari zooms when focusing inputs under 16px and can lose scroll when closing fixed-body modals.
(() => {
  let modalLockCount = 0;
  let savedScrollY = 0;

  function lockScrollForModal() {
    if (modalLockCount === 0) {
      savedScrollY = window.scrollY || 0;
      document.body.style.position = 'fixed';
      document.body.style.top = `-${savedScrollY}px`;
      document.body.style.width = '100%';
    }
    modalLockCount += 1;
  }

  function unlockScrollForModal() {
    if (modalLockCount === 0) return;
    modalLockCount -= 1;
    if (modalLockCount > 0) return;

    document.activeElement?.blur?.();

    const restoreY = savedScrollY;
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.width = '';

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.scrollTo(0, restoreY);
      });
    });
  }

  window.lockScrollForModal = lockScrollForModal;
  window.unlockScrollForModal = unlockScrollForModal;
})();

// ---------- Shared mobile chrome helpers ----------
const STORAGE_KEY_FALLBACK = (window.TaskPointsCore && TaskPointsCore.STORAGE_KEY) || 'taskpoints_v1';
const PROJECTS_STORAGE_KEY_FALLBACK = (window.TaskPointsCore && TaskPointsCore.PROJECTS_STORAGE_KEY) || 'tp_projects_v1';

function parseTaskPointsRawFallback(raw, fallback = {}) {
  if (!raw) return fallback;
  if (window.TaskPointsCore?.parseTaskPointsStorageJson) {
    return TaskPointsCore.parseTaskPointsStorageJson(raw, fallback);
  }
  const message = 'TaskPoints storage requires TaskPointsCore parser. Refusing to load partial state.';
  console.error(message);
  throw new Error(message);
}

function installToolbarStorageBridge() {
  if (window.__tpToolbarStorageBridgeInstalled) return;
  const StorageCtor = window.Storage;
  if (!StorageCtor || !StorageCtor.prototype) return;

  const storageProto = StorageCtor.prototype;
  const originalSetItem = storageProto.setItem;
  const originalRemoveItem = storageProto.removeItem;
  const originalClear = storageProto.clear;
  const originalGetItem = storageProto.getItem;

  if (typeof originalSetItem !== 'function' || typeof originalRemoveItem !== 'function' || typeof originalClear !== 'function') return;

  const dispatchChange = (detail) => {
    window.dispatchEvent(new CustomEvent('tp:local-storage-change', { detail }));
  };

  storageProto.setItem = function setItemPatched(key, value) {
    let oldValue = null;
    const normalizedKey = String(key);
    if (this === window.localStorage) {
      try {
        oldValue = originalGetItem.call(this, normalizedKey);
      } catch (e) {}
    }
    const result = originalSetItem.apply(this, arguments);
    if (this === window.localStorage) {
      const nextValue = String(value);
      dispatchChange({ key: normalizedKey, oldValue, newValue: nextValue });
      const revision = window.TaskPointsStateRevision;
      if (oldValue !== nextValue && revision?.shouldTrack?.(normalizedKey)) {
        revision.bump(`set:${normalizedKey}`);
      }
    }
    return result;
  };

  storageProto.removeItem = function removeItemPatched(key) {
    let oldValue = null;
    const normalizedKey = String(key);
    if (this === window.localStorage) {
      try {
        oldValue = originalGetItem.call(this, normalizedKey);
      } catch (e) {}
    }
    const result = originalRemoveItem.apply(this, arguments);
    if (this === window.localStorage) {
      dispatchChange({ key: normalizedKey, oldValue, newValue: null });
      const revision = window.TaskPointsStateRevision;
      if (oldValue !== null && revision?.shouldTrack?.(normalizedKey)) {
        revision.bump(`remove:${normalizedKey}`);
      }
    }
    return result;
  };

  storageProto.clear = function clearPatched() {
    const result = originalClear.apply(this, arguments);
    if (this === window.localStorage) {
      dispatchChange({ key: null, oldValue: null, newValue: null });
      window.TaskPointsStateRevision?.bump?.('clear');
    }
    return result;
  };

  window.TaskPointsStateRevision?.markHookInstalled?.();
  window.__tpToolbarStorageBridgeInstalled = true;
}

const TP_PERSIST_DEBOUNCE_MS = 900;

function setupDebouncedPersistence() {
  const core = window.TaskPointsCore;
  if (!core || core.__tpDebouncedPersistence) return;
  if (typeof core.mergeState !== 'function' || typeof core.saveStateSnapshot !== 'function') return;

  core.__tpDebouncedPersistence = true;
  const originalMergeAndSave = core.mergeAndSaveState.bind(core);
  const pendingByKey = new Map();
  const timers = new Map();

  // Preview-only freshness evidence. Legacy V1 remains authoritative and is
  // not globally fenced: this simply prevents a *known stale* delayed snapshot
  // from replaying after a newer save or a V2 preview generation rotation.
  const PREVIEW_DARK_KEY = 'taskpoints_state_v2_dark_mode_v1';
  const PREVIEW_GENERATION_KEY = 'taskpoints_state_v2_generation_v1';
  let retainedFailedFlushes = 0;
  let blockedStalePreviewFlushes = 0;
  let lastDeferredSaveError = '';

  const capturePreviewSource = (storageKey) => {
    const storage = window.localStorage;
    if (!storage || storage.getItem(PREVIEW_DARK_KEY) !== '1') return null;
    const generation = storage.getItem(PREVIEW_GENERATION_KEY);
    // Never claim a generation fence before the preview generation exists.
    if (!generation) return null;
    return { generation, raw: storage.getItem(storageKey) };
  };

  const deferredSaveError = (code, message) => {
    const error = new Error(message);
    error.code = code;
    return error;
  };

  core.getDeferredSaveSafetyStatus = () => ({
    pendingKeys: Array.from(pendingByKey.keys()),
    retainedFailedFlushes,
    blockedStalePreviewFlushes,
    lastError: lastDeferredSaveError,
    previewOnlyFreshnessCheck: true,
    allLegacyWritersFenced: false
  });

const scheduleFlush = (storageKey) => {
  const existingId = timers.get(storageKey);
  if (existingId) {
    clearTimeout(existingId); // trailing debounce: push the flush out
  }

  const id = window.setTimeout(() => {
    timers.delete(storageKey);

    // Try to flush when the browser is idle (helps iOS Safari feel less janky)
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => flushKey(storageKey), { timeout: 1500 });
    } else {
      flushKey(storageKey);
    }
  }, TP_PERSIST_DEBOUNCE_MS);

  timers.set(storageKey, id);
};


const flushKey = (storageKey) => {
  const timerId = timers.get(storageKey);
  if (timerId) {
    clearTimeout(timerId);
    timers.delete(storageKey);
  }

  const pending = pendingByKey.get(storageKey);
  if (!pending) return;

  try {
    // Do not commit an old full-state image if a peer wrote different source
    // bytes, or restore/reset rotated the preview epoch while it was queued.
    // This is an observable best-effort check, NOT atomic cross-tab CAS.
    if (pending.previewSource) {
      const current = capturePreviewSource(storageKey);
      if (!current
        || current.generation !== pending.previewSource.generation
        || current.raw !== pending.previewSource.raw) {
        blockedStalePreviewFlushes += 1;
        throw deferredSaveError(
          'TASKPOINTS_V2_PREVIEW_DEFERRED_SOURCE_CHANGED',
          'A newer storage snapshot or preview generation replaced the queued save source.'
        );
      }
    }

    // Keep the pending save until the canonical core writer acknowledges it.
    // Quota cooldown may return a skipped result instead of throwing; dropping
    // that queued change silently would make later user edits disappear.
    const result = core.saveStateSnapshot(pending.state, {
      ...pending.options, storageKey, immediateWrite: true
    });
    if (!result || !result.state || result.skipped === true || result.blocked === true
      || result.ok === false || result.blockedByQuotaCircuit === true) {
      throw deferredSaveError(
        'TASKPOINTS_DEFERRED_SAVE_NOT_DURABLE',
        'TaskPoints did not confirm the deferred snapshot was saved.'
      );
    }
    if (pendingByKey.get(storageKey) === pending) pendingByKey.delete(storageKey);
    lastDeferredSaveError = '';
    return true;
  } catch (error) {
    retainedFailedFlushes += 1;
    lastDeferredSaveError = String(error?.code || error?.message || error);
    console.warn('TaskPoints kept a deferred save pending after a refused flush.', error);
    // Keep the exact pending intent for a later explicit retry or recovery.
    // No background polling, hidden fallback or destructive key rewrite.
    throw error;
  }
};



  const flushAll = () => {
    Array.from(pendingByKey.keys()).forEach((storageKey) => flushKey(storageKey));
  };

  core.flushPendingSaves = flushAll;

  const debouncedMerge = (nextState, options = {}) => {
    if (window.TP_DEBUG_PERF) {
      console.count('TaskPointsCore.mergeAndSaveState');
    }
    if (options.immediateWrite) {
      flushAll();
      return originalMergeAndSave(nextState, options);
    }
    const storageKey = options.storageKey || core.STORAGE_KEY || STORAGE_KEY_FALLBACK;
    const pending = pendingByKey.get(storageKey);
    const merged = core.mergeState(nextState, {
  ...options,
  storageKey,
  existing: pending?.state,
  assumeNormalized: true
});
    pendingByKey.set(storageKey, {
      state: merged.state, options: { ...options, storageKey },
      previewSource: pending ? pending.previewSource : capturePreviewSource(storageKey)
    });
    scheduleFlush(storageKey);
    return { state: merged.state, trimmed: false };
  };

  const debouncedSave = (nextState, options = {}, maybeOptions = {}) => {
    if (window.TP_DEBUG_PERF) {
      console.count('TaskPointsCore.saveAppState');
    }
    if (typeof nextState === 'string') {
      return debouncedMerge(options || {}, { ...maybeOptions, storageKey: nextState });
    }
    return debouncedMerge(nextState || {}, options || {});
  };

  const queueStateSnapshot = (nextState, options = {}) => {
    if (window.TP_DEBUG_PERF) {
      console.count('TaskPointsCore.queueStateSnapshot');
    }
    if (options.immediateWrite) {
      flushAll();
      return core.saveStateSnapshot(nextState, options);
    }
    const storageKey = options.storageKey || core.STORAGE_KEY || STORAGE_KEY_FALLBACK;
    const pending = pendingByKey.get(storageKey);
    pendingByKey.set(storageKey, {
      state: nextState, options: { ...options, storageKey },
      previewSource: pending ? pending.previewSource : capturePreviewSource(storageKey)
    });
    scheduleFlush(storageKey);
    return { state: nextState, trimmed: false };
  };

  core.saveAppState = debouncedSave;
  core.mergeAndSaveState = debouncedMerge;
  core.queueStateSnapshot = queueStateSnapshot;

  if (!window.__tpDebouncedPersistenceListeners) {
    window.__tpDebouncedPersistenceListeners = true;
    window.addEventListener('beforeunload', flushAll);
    // iOS Safari can skip beforeunload; pagehide/freeze ensures a final flush.
    window.addEventListener('pagehide', flushAll, { capture: true });
    window.addEventListener('freeze', flushAll, { capture: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushAll();
    });
  }
}

setupDebouncedPersistence();

const normalizeHexColorFallback = (value) => {
  if (!value) return null;
  let hex = String(value).trim();
  if (!hex) return null;
  if (!hex.startsWith('#')) hex = `#${hex}`;
  if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hex)) return null;
  if (hex.length === 4) {
    hex = `#${hex.slice(1).split('').map((c) => c + c).join('')}`;
  }
  return hex.toLowerCase();
};

const normalizeHabitTagColorsFallback = (value) => {
  if (!value || typeof value !== 'object') return {};
  const next = {};
  Object.entries(value).forEach(([tag, color]) => {
    const key = String(tag ?? '').trim();
    if (!key) return;
    const normalized = normalizeHexColorFallback(color);
    if (normalized) next[key] = normalized;
  });
  return next;
};

const normalizeHabitFallback = (habit) => {
  if (!habit || typeof habit !== 'object') return habit;
  return {
    ...habit,
    tag: typeof habit.tag === 'string' ? habit.tag.trim() : ''
  };
};

const normalizeStateFallback = (s) => {
  const src = s && typeof s === 'object' ? s : {};
  return {
    ...src,
    tasks: Array.isArray(src.tasks) ? src.tasks : [],
    reminders: Array.isArray(src.reminders) ? src.reminders : [],
    completions: Array.isArray(src.completions) ? src.completions : [],
    players: Array.isArray(src.players) ? src.players : [],
    habits: Array.isArray(src.habits) ? src.habits.map(normalizeHabitFallback) : [],
    flexActions: Array.isArray(src.flexActions) ? src.flexActions : [],
    gameHistory: Array.isArray(src.gameHistory) ? src.gameHistory : [],
    matchups: Array.isArray(src.matchups) ? src.matchups : [],
    schedule: Array.isArray(src.schedule) ? src.schedule : [],
    weightHistory: Array.isArray(src.weightHistory) ? src.weightHistory : [],
    vo2MaxHistory: Array.isArray(src.vo2MaxHistory) ? src.vo2MaxHistory : [],
    opponentDripSchedules: Array.isArray(src.opponentDripSchedules) ? src.opponentDripSchedules : [],
    workHistory: Array.isArray(src.workHistory) ? src.workHistory : [],
youImageId: typeof src.youImageId === 'string' ? src.youImageId : '',
youName: typeof src.youName === 'string' ? src.youName : '',
youPrimaryColor: normalizeHexColorFallback(src.youPrimaryColor) || '#1a383b',
youSecondaryColor: normalizeHexColorFallback(src.youSecondaryColor) || '#254c52',
projects: Array.isArray(src.projects) ? src.projects : [],
notes: typeof src.notes === 'string' ? src.notes : '',
habitTagColors: normalizeHabitTagColorsFallback(src.habitTagColors),
scoringSettings: (src.scoringSettings && typeof src.scoringSettings === 'object') ? src.scoringSettings : {},
playerBadges: (src.playerBadges && typeof src.playerBadges === 'object' && !Array.isArray(src.playerBadges)) ? src.playerBadges : {},
liveDiffHistory: (src.liveDiffHistory && typeof src.liveDiffHistory === 'object' && !Array.isArray(src.liveDiffHistory)) ? src.liveDiffHistory : {},
liveDiffSnapshots: (src.liveDiffSnapshots && typeof src.liveDiffSnapshots === 'object' && !Array.isArray(src.liveDiffSnapshots)) ? src.liveDiffSnapshots : {},
currentSeason: window.TaskPointsCore?.normalizeCurrentSeason ? TaskPointsCore.normalizeCurrentSeason(src.currentSeason) : ((src.currentSeason && typeof src.currentSeason === 'object') ? src.currentSeason : null),
latestSeasonId: typeof src.latestSeasonId === 'string' ? src.latestSeasonId : '',
seasonHistory: window.TaskPointsCore?.normalizeSeasonHistory ? TaskPointsCore.normalizeSeasonHistory(src.seasonHistory) : (Array.isArray(src.seasonHistory) ? src.seasonHistory : [])
  };
};

const normalizeStateGlobal = window.TaskPointsCore?.normalizeState || normalizeStateFallback;

const IMAGE_DB_NAME_FALLBACK = window.TaskPointsCore?.IMAGE_DB_NAME || 'taskpoints';
const IMAGE_STORE_NAME_FALLBACK = window.TaskPointsCore?.IMAGE_STORE_NAME || 'images';
let imageDbPromiseFallback = null;

function openImageDbFallback() {
  if (imageDbPromiseFallback) return imageDbPromiseFallback;
  imageDbPromiseFallback = new Promise((resolve, reject) => {
    const request = indexedDB.open(IMAGE_DB_NAME_FALLBACK, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IMAGE_STORE_NAME_FALLBACK)) {
        db.createObjectStore(IMAGE_STORE_NAME_FALLBACK);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return imageDbPromiseFallback;
}

function requestToPromiseFallback(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function dataUrlToBlobFallback(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:([^;,]+)(;base64)?,(.*)$/);
  if (!match) return null;
  const mime = match[1] || 'application/octet-stream';
  const isBase64 = Boolean(match[2]);
  const data = match[3] || '';

  if (isBase64) {
    const binary = atob(data);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  return new Blob([decodeURIComponent(data)], { type: mime });
}

function generateImageIdFallback() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `img_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

async function saveImageBlobFallback(imageId, blob) {
  if (!imageId || !blob) return;
  const db = await openImageDbFallback();
  const tx = db.transaction(IMAGE_STORE_NAME_FALLBACK, 'readwrite');
  const store = tx.objectStore(IMAGE_STORE_NAME_FALLBACK);
  await requestToPromiseFallback(store.put(blob, imageId));
}

async function getImageBlobFallback(imageId) {
  if (!imageId) return null;
  const db = await openImageDbFallback();
  const tx = db.transaction(IMAGE_STORE_NAME_FALLBACK, 'readonly');
  const store = tx.objectStore(IMAGE_STORE_NAME_FALLBACK);
  const result = await requestToPromiseFallback(store.get(imageId));
  return result || null;
}

async function deleteImageBlobFallback(imageId) {
  if (!imageId) return;
  const db = await openImageDbFallback();
  const tx = db.transaction(IMAGE_STORE_NAME_FALLBACK, 'readwrite');
  const store = tx.objectStore(IMAGE_STORE_NAME_FALLBACK);
  await requestToPromiseFallback(store.delete(imageId));
}

function isImageDataUrlFallback(value) {
  return typeof value === 'string' && value.startsWith('data:image/');
}

async function migrateLegacyImagesFromStateFallback(rawState) {
  if (!rawState || typeof rawState !== 'object') return { state: normalizeStateGlobal(rawState || {}), migrated: false };

  const next = { ...rawState };
  let migrated = false;

  if (isImageDataUrlFallback(next.youImage) && !next.youImageId) {
    const blob = dataUrlToBlobFallback(next.youImage);
    if (blob) {
      const imageId = generateImageIdFallback();
      await saveImageBlobFallback(imageId, blob);
      next.youImageId = imageId;
      migrated = true;
    }
  }
  if (next.youImage) {
    delete next.youImage;
    migrated = true;
  }

  if (Array.isArray(next.players)) {
    const updatedPlayers = [];
    for (const player of next.players) {
      if (!player || typeof player !== 'object') {
        updatedPlayers.push(player);
        continue;
      }
      let updated = { ...player };
      if (isImageDataUrlFallback(updated.imageData) && !updated.imageId) {
        const blob = dataUrlToBlobFallback(updated.imageData);
        if (blob) {
          const imageId = generateImageIdFallback();
          await saveImageBlobFallback(imageId, blob);
          updated.imageId = imageId;
          migrated = true;
        }
      }
      if (updated.imageData) {
        delete updated.imageData;
        migrated = true;
      }
      updatedPlayers.push(updated);
    }
    next.players = updatedPlayers;
  }

  return { state: next, migrated };
}

async function migrateLegacyImagesInStorageFallback() {
  let parsed = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY_FALLBACK);
    parsed = raw ? (window.TaskPointsCore?.readTaskPointsStoredState ? TaskPointsCore.readTaskPointsStoredState(STORAGE_KEY_FALLBACK, {}) : parseTaskPointsRawFallback(raw, {})) : {};
  } catch (e) {
    console.error('Failed to parse stored state for image migration (toolbar.js)', e);
    parsed = {};
  }

  const { state: migratedState, migrated } = await migrateLegacyImagesFromStateFallback(parsed);
  if (!migrated) return { state: normalizeStateGlobal(parsed), migrated: false };

  saveStateSnapshotFallback(normalizeStateGlobal(migratedState));
  return { state: normalizeStateGlobal(migratedState), migrated: true };
}

function stripLegacyImageFields(snapshot) {
  const next = { ...snapshot };
  if (next.youImage) delete next.youImage;
  if (Array.isArray(next.players)) {
    next.players = next.players.map((player) => {
      if (!player || typeof player !== 'object') return player;
      const { imageData, ...rest } = player;
      return rest;
    });
  }
  return next;
}

function loadProjectsFromStorageFallback() {
  try {
    const raw = localStorage.getItem(PROJECTS_STORAGE_KEY_FALLBACK);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error('Failed to load projects from storage (toolbar.js)', e);
    return [];
  }
}

function saveProjectsToStorageFallback(list) {
  try {
    if (Array.isArray(list)) {
      localStorage.setItem(PROJECTS_STORAGE_KEY_FALLBACK, JSON.stringify(list));
    }
  } catch (e) {
    console.error('Failed to save projects to storage (toolbar.js)', e);
  }
}

function loadRawStateFallback() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_FALLBACK);
    return raw ? (window.TaskPointsCore?.readTaskPointsStoredState ? TaskPointsCore.readTaskPointsStoredState(STORAGE_KEY_FALLBACK, {}) : parseTaskPointsRawFallback(raw, {})) : {};
  } catch (e) {
    console.error('Failed to load stored state (toolbar.js)', e);
    return {};
  }
}

function loadFreshExportStateFallback() {
  window.TaskPointsCore?.flushPendingSaves?.();
  try {
    if (window.TaskPointsCore?.loadAppState) {
      return TaskPointsCore.loadAppState({ syncDerived: false, persistSync: false }).state || {};
    }
  } catch (error) {
    console.warn('toolbar export failed to read state through TaskPointsCore; falling back to raw storage', error);
  }
  return loadRawStateFallback();
}

function maybeShowStartupRecoveryPrompt() {
  const core = window.TaskPointsCore;
  if (!core || typeof core.getRecoveryCandidate !== 'function') return;
  const candidate = core.getRecoveryCandidate({ storageKey: STORAGE_KEY_FALLBACK });
  if (!candidate || !candidate.state) return;
  if (sessionStorage.getItem('tpRecoveryPromptDismissed') === '1') return;

  const existing = document.getElementById('tpRecoveryPrompt');
  if (existing) return;

  const wrap = document.createElement('div');
  wrap.id = 'tpRecoveryPrompt';
  wrap.style.position = 'fixed';
  wrap.style.left = '1rem';
  wrap.style.right = '1rem';
  wrap.style.bottom = '1rem';
  wrap.style.zIndex = '9999';
  wrap.innerHTML = `
    <div class="rounded-xl border border-yellow-300 bg-yellow-50 text-slate-900 p-3 shadow-xl">
      <div class="font-semibold text-sm">TaskPoints recovery available</div>
      <div class="text-xs mt-1">
        Current saved state looks incomplete. A richer backup from ${candidate.timestamp || 'an earlier save'} is available.
      </div>
      <div class="mt-2 flex flex-wrap gap-2">
        <button type="button" class="btn btn-teal btn-toolbar text-xs" data-recovery-restore>Restore latest backup</button>
        <button type="button" class="btn btn-ghost btn-toolbar text-xs" data-recovery-continue>Continue anyway</button>
        <button type="button" class="btn btn-ghost btn-toolbar text-xs" data-recovery-dismiss>Dismiss</button>
      </div>
    </div>
  `;

  const closePrompt = (remember = false) => {
    if (remember) {
      sessionStorage.setItem('tpRecoveryPromptDismissed', '1');
    }
    wrap.remove();
  };

  wrap.querySelector('[data-recovery-restore]')?.addEventListener('click', () => {
    const restore = typeof core.restoreBackupSlot === 'function'
      ? core.restoreBackupSlot(candidate.slotKey, { storageKey: STORAGE_KEY_FALLBACK, source: 'startup-recovery' })
      : { restored: false };
    if (restore?.restored) {
      closePrompt(true);
      window.location.reload();
      return;
    }
    alert(`Backup restore failed: ${restore?.reason || 'Unknown error'}`);
  });
  wrap.querySelector('[data-recovery-continue]')?.addEventListener('click', () => closePrompt(true));
  wrap.querySelector('[data-recovery-dismiss]')?.addEventListener('click', () => closePrompt(false));

  document.body.appendChild(wrap);
}

function dateKeyFallback(dateLike) {
  if (window.TaskPointsCore?.dateKey) return TaskPointsCore.dateKey(dateLike);
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayKeyFallback() {
  if (window.TaskPointsCore?.todayKey) return TaskPointsCore.todayKey();
  return dateKeyFallback(new Date());
}

function shuffleFallback(arr) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function isPlayerActiveFallback(player) {
  return !!player && player.active !== false;
}

function getAllParticipantIdsFallback(state) {
  const ids = ['YOU'];
  (state.players || []).forEach((p) => {
    if (p && p.id && isPlayerActiveFallback(p)) ids.push(p.id);
  });
  return ids;
}

function participantSignatureFallback(ids) {
  return ids.slice().sort().join('|');
}

function buildDailyScheduleFallback(dateKeyStr, participantIds, signature, state) {
  if (window.TaskPointsCore?.shouldUseSeasonMatchupControl && TaskPointsCore.shouldUseSeasonMatchupControl(state, dateKeyStr) && typeof TaskPointsCore.buildSeasonDailySlate === 'function') {
    const seasonSlate = TaskPointsCore.buildSeasonDailySlate(state, dateKeyStr);
    if (seasonSlate.ok) {
      if (seasonSlate.updatedSeason) state.currentSeason = seasonSlate.updatedSeason;
      return {
        date: dateKeyStr,
        dateKey: dateKeyStr,
        matchups: seasonSlate.allMatchups,
        byeIds: [],
        participantSignature: signature,
        seasonMatchupControl: true,
        seasonScheduleSignature: window.TaskPointsCore?.getSeasonScheduleSignature ? TaskPointsCore.getSeasonScheduleSignature(state, dateKeyStr) : '',
        seasonWarnings: seasonSlate.warnings || []
      };
    }
    console.warn('Season matchup control fell back to toolbar normal generator', seasonSlate.errors || seasonSlate.warnings || []);
  }

  const pool = participantIds.slice();
  shuffleFallback(pool);

  const matchups = [];
  const byeIds = [];

  for (let i = 0; i + 1 < pool.length; i += 2) {
    matchups.push({ playerAId: pool[i], playerBId: pool[i + 1] });
  }

  if (pool.length % 2 === 1) {
    byeIds.push(pool[pool.length - 1]);
  }

  return {
    date: dateKeyStr,
    matchups,
    byeIds,
    participantSignature: signature
  };
}

function buildDayFromExistingFallback(dateKeyStr, participantIds, signature, matchups) {
  const safeMatchups = (matchups || []).map((m) => ({ ...m, playerAId: m.playerAId, playerBId: m.playerBId }));
  const used = new Set();
  safeMatchups.forEach((m) => {
    if (m.playerAId) used.add(m.playerAId);
    if (m.playerBId) used.add(m.playerBId);
  });

  const byeIds = participantIds.filter((id) => !used.has(id));

  return {
    date: dateKeyStr,
    matchups: safeMatchups,
    byeIds,
    participantSignature: signature
  };
}

function matchupDateKeyFallback(matchup) {
  if (!matchup) return '';
  if (matchup.dateKey) return matchup.dateKey;
  if (matchup.date) return matchup.date;
  if (matchup.dateISO) return dateKeyFallback(matchup.dateISO);
  return '';
}

function ensureUpcomingScheduleFallback(state, days = 7) {
  const todayKey = todayKeyFallback();
  let changed = false;

  if (window.TaskPointsCore?.repairSeasonControlledScheduleFromSyncedSeason) {
    const repaired = TaskPointsCore.repairSeasonControlledScheduleFromSyncedSeason(state, { todayDateKey: todayKey, nowISO: `${todayKey}T12:00:00.000Z` });
    if (repaired?.state) Object.assign(state, repaired.state);
    if (repaired?.changed) changed = true;
  }

  const participants = getAllParticipantIdsFallback(state);
  const signature = participantSignatureFallback(participants);
  const participantSet = new Set(participants);

  let schedule = Array.isArray(state.schedule)
    ? state.schedule.filter((d) => d && d.date >= todayKey)
    : [];
  if (!schedule.every((d) => d.participantSignature === signature)) {
    schedule = [];
    changed = true;
  }

  const neededDates = [];
  const today = new Date(`${todayKey}T00:00:00`);
  for (let i = 0; i < days; i += 1) {
    const dt = new Date(today);
    dt.setDate(dt.getDate() + i);
    neededDates.push(dateKeyFallback(dt));
  }

  const byDate = new Map();
  schedule.forEach((d) => {
    if (d && d.date) byDate.set(d.date, d);
  });

  const existingMatchupsByDate = new Map();
  (state.matchups || []).forEach((m) => {
    if (!m) return;
    const aId = m.playerAId;
    const bId = m.playerBId;
    if (!participantSet.has(aId) || !participantSet.has(bId)) return;
    const key = matchupDateKeyFallback(m);
    if (!key) return;
    if (!existingMatchupsByDate.has(key)) existingMatchupsByDate.set(key, []);
    existingMatchupsByDate.get(key).push({ ...m, playerAId: aId, playerBId: bId });
  });

  const rebuilt = neededDates.map((key) => {
    const existing = byDate.get(key);
    if (existing) {
      const seasonControlApplies = window.TaskPointsCore?.shouldUseSeasonMatchupControl && TaskPointsCore.shouldUseSeasonMatchupControl(state, key);
      if (!seasonControlApplies || (window.TaskPointsCore?.isValidSeasonControlledScheduleDay && TaskPointsCore.isValidSeasonControlledScheduleDay(state, key, existing))) return existing;
    }
    const syncedFromMatchups = existingMatchupsByDate.get(key);
    if (syncedFromMatchups && syncedFromMatchups.length) {
      return buildDayFromExistingFallback(key, participants, signature, syncedFromMatchups);
    }
    changed = true;
    return buildDailyScheduleFallback(key, participants, signature, state);
  });

  if (rebuilt.length !== schedule.length) changed = true;

  state.schedule = rebuilt;
  return changed;
}

function saveStateSnapshotFallback(next, options = {}) {
  const requireCommitted = options.requireCommitted === true;
  try {
    let result = null;
    if (window.TaskPointsCore?.saveValidatedSnapshot) {
      result = TaskPointsCore.saveValidatedSnapshot(next, {
        storageKey: STORAGE_KEY_FALLBACK,
        immediateWrite: true,
        userInitiated: requireCommitted,
        source: options.source || 'toolbar-full-snapshot',
        allowDestructiveOverwrite: Boolean(options.allowDestructiveOverwrite)
      });
    } else if (window.TaskPointsCore?.saveStateSnapshot) {
      result = TaskPointsCore.saveStateSnapshot(next, {
        storageKey: STORAGE_KEY_FALLBACK,
        immediateWrite: true,
        userInitiated: requireCommitted,
        source: options.source || 'toolbar-full-snapshot',
        allowDestructiveOverwrite: Boolean(options.allowDestructiveOverwrite)
      });
    } else if (window.TaskPointsCore?.mergeAndSaveState) {
      result = TaskPointsCore.mergeAndSaveState(next, {
        storageKey: STORAGE_KEY_FALLBACK,
        immediateWrite: true,
        userInitiated: requireCommitted,
        source: options.source || 'toolbar-full-snapshot',
        allowDestructiveOverwrite: Boolean(options.allowDestructiveOverwrite)
      });
    } else {
      const error = new Error('TaskPointsCore save helper is unavailable.');
      console.warn('toolbar saveStateSnapshotFallback skipped localStorage write; TaskPointsCore missing.');
      if (requireCommitted) throw error;
      return null;
    }

    if (result?.blocked) {
      const error = new Error(result.reason || 'Snapshot write was blocked by the validation guard.');
      console.warn(`Snapshot write blocked by validation guard (toolbar.js): ${result.reason || 'unknown reason'}`);
      if (requireCommitted) throw error;
    }
    if (result?.skipped || result?.blockedByQuotaCircuit) {
      const error = new Error(result.reason || result.skipReason || 'Snapshot write was skipped.');
      console.warn('Snapshot write was skipped (toolbar.js).', result);
      if (requireCommitted) throw error;
    }
    if (requireCommitted && !result?.state) {
      throw new Error('Import save did not return a committed state.');
    }
    if (result?.trimmed) {
      console.warn('Storage nearing capacity. Older history items were trimmed to keep saves working.');
    }
    return result;
  } catch (e) {
    console.error('Failed to save imported state (toolbar.js)', e);
    if (requireCommitted) throw e;
    return null;
  }
}

async function flushImportedStatePersistenceFallback() {
  const core = window.TaskPointsCore;
  if (!core) return;

  // A full import is rare and user-initiated. Before reloading, force any
  // IndexedDB-primary/native mirrors to catch up to the newly committed
  // localStorage snapshot instead of leaving that work behind a quiet-time gate.
  if (typeof core.flushPhase4PrimaryWrites === 'function') {
    await core.flushPhase4PrimaryWrites();
  }
  if (typeof core.flushPhase5ANativeSnapshotWrites === 'function') {
    await core.flushPhase5ANativeSnapshotWrites();
  }
}

function getBestNotesTextFromStorageFallback() {
  let stateNotes = '';
  let cacheNotes = '';
  let cachePresent = false;
  let cacheDirty = false;
  let cacheAuthoritative = false;

  try {
    const raw = localStorage.getItem(STORAGE_KEY_FALLBACK);
    const state = raw ? (window.TaskPointsCore?.readTaskPointsStoredState ? TaskPointsCore.readTaskPointsStoredState(STORAGE_KEY_FALLBACK, {}) : parseTaskPointsRawFallback(raw, {})) : {};
    stateNotes = typeof state.notes === 'string' ? state.notes : '';
  } catch (_) {}

  try {
    const cachedRaw = localStorage.getItem('taskpoints_notes_v1');
    cachePresent = cachedRaw !== null;
    cacheNotes = cachedRaw || '';
    cacheDirty = localStorage.getItem('taskpoints_notes_dirty_v1') === '1';
    cacheAuthoritative = localStorage.getItem('taskpoints_notes_authoritative_v1') === '1';
  } catch (_) {}

  if (cachePresent && (cacheDirty || cacheAuthoritative)) return cacheNotes;
  if (cacheNotes.trim() && !stateNotes.trim()) return cacheNotes;
  if (stateNotes.trim() && !cacheNotes.trim()) return stateNotes;
  if (cacheNotes === stateNotes) return cacheNotes;
  return cacheNotes.length >= stateNotes.length ? cacheNotes : stateNotes;
}

function syncNotesStorageLocationsFallback(source = 'notes-storage-sync') {
  const notesText = getBestNotesTextFromStorageFallback();
  let stateSynced = false;

  try {
    localStorage.setItem('taskpoints_notes_v1', notesText);
    localStorage.setItem('taskpoints_notes_authoritative_v1', '1');
  } catch (error) {
    console.warn('Failed to sync taskpoints_notes_v1', error);
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY_FALLBACK);
    const state = raw ? (window.TaskPointsCore?.readTaskPointsStoredState ? TaskPointsCore.readTaskPointsStoredState(STORAGE_KEY_FALLBACK, {}) : parseTaskPointsRawFallback(raw, {})) : {};
    state.notes = notesText;
    TaskPointsCore.writeTaskPointsStoredState(state, { storageKey: STORAGE_KEY_FALLBACK });
    stateSynced = true;
  } catch (error) {
    console.warn('Failed to sync taskpoints_v1.notes', error);
  }

  if (stateSynced) {
    try { localStorage.removeItem('taskpoints_notes_dirty_v1'); } catch (_) {}
  }

  window.dispatchEvent(new CustomEvent('taskpoints-notes-updated', {
    detail: { source }
  }));

  return notesText;
}

if (typeof window.getBestNotesTextFromStorage !== 'function') {
  window.getBestNotesTextFromStorage = getBestNotesTextFromStorageFallback;
}
if (typeof window.syncNotesStorageLocations !== 'function') {
  window.syncNotesStorageLocations = syncNotesStorageLocationsFallback;
}

function getCurrentNotesForExportFallback(snapshot = null) {
  if (typeof window.syncNotesStorageLocations === 'function') {
    return window.syncNotesStorageLocations('notes-export-sync');
  }
  const notesText = syncNotesStorageLocationsFallback('notes-export-sync');
  return notesText || (typeof snapshot?.notes === 'string' ? snapshot.notes : '');
}

function readNotesPayloadFromBackupPayloadFallback(payload) {
  if (!payload || typeof payload !== 'object') return null;

  const hasOwn = (obj, key) => !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  const candidates = [];

  const addCandidate = (value) => {
    if (value == null) return;
    candidates.push(value);
  };

  if (hasOwn(payload.aux, 'taskpoints_notes_v1')) addCandidate(payload.aux.taskpoints_notes_v1);
  if (hasOwn(payload, 'taskpoints_notes_v1')) addCandidate(payload.taskpoints_notes_v1);
  if (hasOwn(payload.notesBackup, 'taskpoints_notes_v1')) addCandidate(payload.notesBackup.taskpoints_notes_v1);
  if (hasOwn(payload.state, 'notes')) addCandidate(payload.state.notes);
  if (hasOwn(payload, 'notes')) addCandidate(payload.notes);

  if (!candidates.length) return null;

  const toText = (value) => {
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value);
    } catch (_) {
      return String(value ?? '');
    }
  };

  const nonEmpty = candidates.find((value) => toText(value).trim().length > 0);
  return nonEmpty != null ? nonEmpty : candidates[0];
}

function normalizeNotesPayloadFallback(payload) {
  if (typeof payload === 'string') return payload;
  if (payload == null) return '';
  try {
    return JSON.stringify(payload);
  } catch (_) {
    return String(payload);
  }
}

function applyImportedNotesPayloadFallback(notesPayload, options = {}) {
  if (notesPayload == null) return false;

  const notesText = normalizeNotesPayloadFallback(notesPayload);
  const allowEmptyReplace = options.allowEmptyReplace === true;
  if (!notesText.trim() && !allowEmptyReplace) return false;

  try {
    localStorage.setItem('taskpoints_notes_v1', notesText);
    localStorage.setItem('taskpoints_notes_authoritative_v1', '1');
    localStorage.removeItem('taskpoints_notes_dirty_v1');
  } catch (error) {
    console.error('Failed to write imported notes cache', error);
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY_FALLBACK);
    const savedState = raw ? (window.TaskPointsCore?.readTaskPointsStoredState ? TaskPointsCore.readTaskPointsStoredState(STORAGE_KEY_FALLBACK, {}) : parseTaskPointsRawFallback(raw, {})) : {};
    savedState.notes = notesText;
    TaskPointsCore.writeTaskPointsStoredState(savedState, { storageKey: STORAGE_KEY_FALLBACK });
  } catch (error) {
    console.error('Failed to write imported notes into main state', error);
  }

  window.dispatchEvent(new CustomEvent('taskpoints-notes-updated', {
    detail: { source: options.source || 'notes-import' }
  }));

  return true;
}

function exportDataFallback() {
  window.TaskPointsCore?.flushPendingSaves?.();
  const snapshot = stripLegacyImageFields(normalizeStateGlobal({ ...loadFreshExportStateFallback(), projects: loadProjectsFromStorageFallback() }));
  const scheduleChanged = ensureUpcomingScheduleFallback(snapshot);
  if (scheduleChanged) {
    saveStateSnapshotFallback(snapshot);
  }
  const notesText = getCurrentNotesForExportFallback(snapshot);
  snapshot.notes = notesText;
  const projectsRaw = localStorage.getItem('tp_projects_v1');
  const exportPayload = {
    exportType: 'taskpoints_full_backup',
    version: 2,
    exportedAtISO: new Date().toISOString(),
    state: snapshot,
    aux: {
      taskpoints_notes_v1: notesText,
      ...(typeof projectsRaw === 'string' ? { tp_projects_v1: projectsRaw } : {})
    }
  };
  const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
  const now = new Date();

  const y = now.getFullYear();
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');

  const filename = `taskpoints-backup-${y}-${mo}-${d}_${hh}-${mm}-${ss}.json`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Daily Brief export (shared)
function getExportSnapshotForBrief() {
  window.TaskPointsCore?.flushPendingSaves?.();
  if (typeof window.getTaskPointsExportSnapshot === 'function') {
    return window.getTaskPointsExportSnapshot();
  }
  const snapshot = stripLegacyImageFields(normalizeStateGlobal({ ...loadFreshExportStateFallback(), projects: loadProjectsFromStorageFallback() }));
  const scheduleChanged = ensureUpcomingScheduleFallback(snapshot);
  if (scheduleChanged) {
    saveStateSnapshotFallback(snapshot);
  }
  return snapshot;
}

function dateKeyFromDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysToDate(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function parseTodayViewTaskIds(todayKey, verifiedToday) {
  const storageKey = window.TODAY_STORE_KEY || 'taskpoints_today_view_v1';
  try {
    if (verifiedToday) {
      const ids=verifiedToday.tasksByDay?.[todayKey] ?? (verifiedToday.dayKey===todayKey ? verifiedToday.taskIds : []) ?? [];
      const order=verifiedToday.orderByDay?.[todayKey] ?? (verifiedToday.dayKey===todayKey ? verifiedToday.order : []) ?? [];
      const present=new Set(ids);
      return [...new Set([...order.filter(entry=>typeof entry==='string' && entry.startsWith('task:'))
        .map(entry=>entry.slice(5)).filter(id=>present.has(id)),...ids])];
    }
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = parseTaskPointsRawFallback(raw, {});
    if (!parsed || parsed.dayKey !== todayKey) return [];

    const order = Array.isArray(parsed.order) ? parsed.order : [];
    const taskIds = Array.isArray(parsed.taskIds) ? parsed.taskIds : [];
    const orderedTaskIds = order
      .filter((key) => typeof key === 'string' && key.startsWith('task:'))
      .map((key) => key.replace('task:', ''));

    const combined = orderedTaskIds.length ? orderedTaskIds : taskIds;
    return combined.filter((id) => typeof id === 'string' && id);
  } catch (e) {
    console.warn('Failed to parse today view storage for brief export', e);
    return [];
  }
}

function formatBriefTaskLine(task) {
  if (!task || typeof task !== 'object') return 'Untitled task';
  const title = typeof task.title === 'string' && task.title.trim() ? task.title.trim() : 'Untitled task';
  const due = task.dueDateISO ? ` (due ${task.dueDateISO})` : '';
  const importance = (task.importance === 'High' || task.importance === 'Critical') ? ` [${task.importance}]` : '';
  return `${title}${importance}${due}`;
}

function getCompletionPointsForBrief(entry) {
  if (window.TaskPointsCore?.pointsForCompletion) {
    return TaskPointsCore.pointsForCompletion(entry);
  }
  return Number(entry?.points) || 0;
}

function buildDailyBriefMarkdown(snapshot, verifiedToday) {
  const today = new Date();
  const todayKey = dateKeyFromDate(today);
  const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];
  const activeTasks = tasks.filter((task) => task && !task.hidden && task.status !== 'trashed' && task.status !== 'wontdo' && !task.deletedAtISO && !task.completedAtISO);

  const hasDueDates = activeTasks.some((task) => typeof task?.dueDateISO === 'string' && task.dueDateISO);

  let topPriorityTasks = [];
  const highPriorityTasks = activeTasks.filter((task) => task && (task.importance === 'High' || task.importance === 'Critical'));

  if (highPriorityTasks.length) {
    const importanceOrder = { Critical: 0, High: 1 };
    topPriorityTasks = highPriorityTasks
      .slice()
      .sort((a, b) => {
        const impA = importanceOrder[a.importance] ?? 2;
        const impB = importanceOrder[b.importance] ?? 2;
        if (impA !== impB) return impA - impB;
        return String(a.dueDateISO || '').localeCompare(String(b.dueDateISO || ''));
      });
  } else if (hasDueDates) {
    topPriorityTasks = activeTasks
      .filter((task) => task?.dueDateISO)
      .slice()
      .sort((a, b) => String(a.dueDateISO).localeCompare(String(b.dueDateISO)));
  } else {
    const todayTaskIds = parseTodayViewTaskIds(todayKey,verifiedToday);
    const todayTaskMap = new Map(activeTasks.map((task) => [task.id, task]));
    topPriorityTasks = todayTaskIds.map((id) => todayTaskMap.get(id)).filter(Boolean);
    if (!topPriorityTasks.length) {
      topPriorityTasks = activeTasks.slice();
    }
  }

  topPriorityTasks = topPriorityTasks.slice(0, 5);

  let dueSoonTasks = [];
  let overdueTasks = [];
  if (hasDueDates) {
    const soonEndKey = dateKeyFromDate(addDaysToDate(today, 3));
    dueSoonTasks = activeTasks
      .filter((task) => task?.dueDateISO && task.dueDateISO >= todayKey && task.dueDateISO <= soonEndKey)
      .slice()
      .sort((a, b) => String(a.dueDateISO).localeCompare(String(b.dueDateISO)))
      .slice(0, 10);

    overdueTasks = activeTasks
      .filter((task) => task?.dueDateISO && task.dueDateISO < todayKey)
      .slice()
      .sort((a, b) => String(a.dueDateISO).localeCompare(String(b.dueDateISO)))
      .slice(0, 10);
  }

  const lines = [
    `# TaskPoints Daily Brief — ${todayKey}`,
    '',
    '## Top priorities (max 5)'
  ];

  if (topPriorityTasks.length) {
    topPriorityTasks.forEach((task) => {
      lines.push(`- ${formatBriefTaskLine(task)}`);
    });
  } else {
    lines.push('- None');
  }

  if (hasDueDates) {
    lines.push('');
    lines.push('## Due soon (next 3 days) (max 10)');
    if (dueSoonTasks.length) {
      dueSoonTasks.forEach((task) => lines.push(`- ${formatBriefTaskLine(task)}`));
    } else {
      lines.push('- None');
    }

    lines.push('');
    lines.push('## Overdue (max 10)');
    if (overdueTasks.length) {
      overdueTasks.forEach((task) => lines.push(`- ${formatBriefTaskLine(task)}`));
    } else {
      lines.push('- None');
    }
  }

  const habits = Array.isArray(snapshot?.habits) ? snapshot.habits : [];
  const trackableHabits = habits.filter((habit) => habit && (habit.category || 'habit') !== 'vice' && !habit.retired);
  const hasHabitTracking = trackableHabits.some((habit) => Array.isArray(habit.doneKeys) || Array.isArray(habit.failedKeys));

  if (trackableHabits.length && hasHabitTracking) {
    const completedToday = trackableHabits.filter((habit) => Array.isArray(habit.doneKeys) && habit.doneKeys.includes(todayKey)).length;
    const missedToday = trackableHabits.filter((habit) => Array.isArray(habit.failedKeys) && habit.failedKeys.includes(todayKey)).length;

    lines.push('');
    lines.push('## Habits snapshot');
    lines.push(`- Completed today: ${completedToday}`);
    lines.push(`- Missed today: ${missedToday}`);

    if (typeof window.computeHabitStreak === 'function') {
      const streaks = trackableHabits
        .map((habit) => ({
          habit,
          streak: window.computeHabitStreak(habit)
        }))
        .filter((entry) => Number(entry.streak) > 0)
        .sort((a, b) => b.streak - a.streak)
        .slice(0, 3);

      if (streaks.length) {
        const streakText = streaks
          .map((entry) => `${entry.habit.name || 'Habit'} (${entry.streak}d)`)
          .join(', ');
        lines.push(`- Streak highlights: ${streakText}`);
      }
    }
  }

  const completions = Array.isArray(snapshot?.completions) ? snapshot.completions : null;
  if (completions) {
    const todayCompletions = completions.filter((entry) => {
      if (!entry?.completedAtISO) return false;
      const entryDate = new Date(entry.completedAtISO);
      return dateKeyFromDate(entryDate) === todayKey;
    });

    const totals = {
      sleep: 0,
      tasks: 0,
      habits: 0,
      vices: 0,
      flex: 0,
      calories: 0
    };

    todayCompletions.forEach((entry) => {
      const pts = getCompletionPointsForBrief(entry);
      if (!pts) return;
      const title = typeof entry.title === 'string' ? entry.title : '';
      if (title.startsWith('Sleep Score (')) {
        totals.sleep += pts;
        return;
      }
      if (title.startsWith('Calories')) {
        totals.calories += pts;
        return;
      }
      if (entry.source === 'habit') {
        totals.habits += pts;
        return;
      }
      if (entry.source === 'vice') {
        totals.vices += pts;
        return;
      }
      if (entry.source === 'flex') {
        totals.flex += pts;
        return;
      }
      totals.tasks += pts;
    });

    const totalScore = Object.values(totals).reduce((sum, val) => sum + val, 0);

    lines.push('');
    lines.push('## Score snapshot (if scoring exists)');
    lines.push(`- Total score today: ${totalScore}`);

    const breakdownEntries = [
      { key: 'sleep', label: 'Sleep' },
      { key: 'tasks', label: 'Tasks' },
      { key: 'habits', label: 'Habits' },
      { key: 'vices', label: 'Vices' },
      { key: 'flex', label: 'Flux' },
      { key: 'calories', label: 'Calories' }
    ].filter(({ key }) => totals[key] > 0);

    const nonTaskCategories = breakdownEntries.filter((entry) => entry.key !== 'tasks');
    if (nonTaskCategories.length) {
      const breakdownText = breakdownEntries.map((entry) => `${entry.label} ${totals[entry.key]}`).join(', ');
      lines.push(`- Breakdown: ${breakdownText}`);
    }
  }

  const notes = [];
  if (overdueTasks.length) {
    notes.push('Pick one overdue task to clear first.');
  }
  if (hasDueDates && !overdueTasks.length && dueSoonTasks.length) {
    notes.push('Block time for tasks due in the next 3 days.');
  }
  if (highPriorityTasks.length) {
    notes.push('Start with a high-priority task to build momentum.');
  }

  if (notes.length) {
    lines.push('');
    lines.push('## Notes (optional)');
    notes.slice(0, 3).forEach((note) => lines.push(`- ${note}`));
  }

  return lines.join('\n');
}

const TP_GITHUB_TOKEN_KEY = 'tp_github_token';
// TODO: Fill in your GitHub repo details before publishing.
const TP_GITHUB = {
  owner: 'mkhrrs89',
  repo: 'taskpoints',
  branch: 'main'
};

function resolveGitHubConfig() {
  const config = window.TaskPointsConfig?.github
    || window.TP_GITHUB
    || TP_GITHUB;
  return {
    owner: config.owner,
    repo: config.repo,
    branch: config.branch || 'main'
  };
}

function updatePublishStatus(statusEl, message, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.classList.toggle('text-red-600', isError);
}

function base64EncodeUtf8(text) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(text);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

function getGitHubToken({ promptIfMissing = true } = {}) {
  const existing = localStorage.getItem(TP_GITHUB_TOKEN_KEY);
  if (existing) return existing;
  if (!promptIfMissing) return '';
  const input = prompt('Paste a GitHub fine-grained token with Contents: read/write for this repo');
  if (!input) return '';
  const token = input.trim();
  if (!token) return '';
  localStorage.setItem(TP_GITHUB_TOKEN_KEY, token);
  return token;
}

function clearGitHubToken() {
  localStorage.removeItem(TP_GITHUB_TOKEN_KEY);
}

async function fetchGitHubFileSha({ owner, repo, branch, path, token }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`
    }
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const error = new Error('GitHub lookup failed');
    error.status = res.status;
    throw error;
  }
  const data = await res.json();
  return data.sha || null;
}

async function putGitHubFile({ owner, repo, branch, path, token, message, content, sha }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
  const body = {
    message,
    content,
    branch
  };
  if (sha) body.sha = sha;

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const error = new Error('GitHub publish failed');
    error.status = res.status;
    throw error;
  }
  return res.json();
}

async function publishDailyBriefToGitHub({ alsoArchive = true, statusEl } = {}) {
  const config = resolveGitHubConfig();
  if (!config.owner || !config.repo) {
    updatePublishStatus(statusEl, 'Error: Configure TP_GITHUB owner/repo.', true);
    return;
  }

  const token = getGitHubToken();
  if (!token) {
    updatePublishStatus(statusEl, 'Publish canceled (no token).', true);
    return;
  }

  const todayKey = dateKeyFromDate(new Date());
  const snapshot = getExportSnapshotForBrief();
  let markdown;
  try {markdown=buildDailyBriefMarkdown(snapshot,usesDailyBriefTodayOwner() ? await readDailyBriefToday() : undefined);}
  catch (error) {updatePublishStatus(statusEl,`Today could not be verified. ${error.message}`,true);return;}
  const encoded = base64EncodeUtf8(markdown);
  const latestPath = 'briefs/latest.md';
  const archivePath = `briefs/${todayKey}.md`;
  const message = `TaskPoints: publish daily brief ${todayKey}`;

  updatePublishStatus(statusEl, 'Publishing…');

  try {
    const latestSha = await fetchGitHubFileSha({ ...config, path: latestPath, token });
    await putGitHubFile({
      ...config,
      path: latestPath,
      token,
      message,
      content: encoded,
      sha: latestSha
    });
    updatePublishStatus(statusEl, 'Published latest.md');

    if (alsoArchive) {
      let archiveSha = null;
      try {
        archiveSha = await fetchGitHubFileSha({ ...config, path: archivePath, token });
      } catch (err) {
        if (err?.status !== 404) throw err;
      }

      if (archiveSha) {
        updatePublishStatus(statusEl, 'Archive already exists, skipped.');
      } else {
        await putGitHubFile({
          ...config,
          path: archivePath,
          token,
          message,
          content: encoded
        });
        updatePublishStatus(statusEl, 'Published latest.md + archive');
      }
    }
  } catch (err) {
    if (err?.status === 401 || err?.status === 403) {
      clearGitHubToken();
      updatePublishStatus(statusEl, 'Error: Token rejected. Re-enter token.', true);
      const retry = confirm('GitHub token invalid or missing permissions. Re-enter token?');
      if (retry) {
        const refreshed = getGitHubToken({ promptIfMissing: true });
        if (refreshed) {
          await publishDailyBriefToGitHub({ alsoArchive, statusEl });
        }
      }
      return;
    }
    updatePublishStatus(statusEl, 'Error: Failed to publish.', true);
  }
}

function usesDailyBriefTodayOwner() {
  return window.TaskPointsCore?.usesIsolatedTodayCollection?.();
}

function readDailyBriefToday() {
  return window.TaskPointsStateRuntimeV2.readIsolatedTodayCollection().then(result=>result.payload);
}

async function exportDailyBriefMarkdown() {
  const snapshot = getExportSnapshotForBrief();
  let markdown;
  try {markdown=buildDailyBriefMarkdown(snapshot,usesDailyBriefTodayOwner() ? await readDailyBriefToday() : undefined);}
  catch (error) {alert(`Today could not be verified. ${error.message}`);return;}
  const todayKey = dateKeyFromDate(new Date());
  const filename = `taskpoints-brief-${todayKey}.md`;
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function ensureBriefExportButtons() {
  const exportButtons = Array.from(document.querySelectorAll('[data-export-button]'));
  exportButtons.forEach((btn) => {
    const parent = btn.parentElement;
    if (!parent) return;
    if (parent.querySelector('[data-export-brief]')) return;

    // Insert the Daily Brief export right next to existing export controls.
    const briefButton = document.createElement('button');
    briefButton.type = 'button';
    briefButton.className = btn.className;
    briefButton.classList.add('ml-1');
    briefButton.setAttribute('data-export-brief', '');
    const isMobileToolbar = Boolean(btn.closest('.md\\:hidden'));
    briefButton.textContent = isMobileToolbar ? 'EDB' : 'Export Daily Brief (MD)';
    btn.insertAdjacentElement('afterend', briefButton);

    const publishButton = document.createElement('button');
    publishButton.type = 'button';
    publishButton.className = btn.className;
    publishButton.classList.add('ml-1');
    publishButton.setAttribute('data-publish-brief', '');
    publishButton.textContent = isMobileToolbar ? 'Publish' : 'Publish Brief to GitHub';
    briefButton.insertAdjacentElement('afterend', publishButton);

    const clearTokenButton = document.createElement('button');
    clearTokenButton.type = 'button';
    clearTokenButton.className = btn.className;
    clearTokenButton.classList.add('ml-1');
    clearTokenButton.setAttribute('data-clear-github-token', '');
    clearTokenButton.textContent = isMobileToolbar ? 'Clear Token' : 'Clear GitHub Token';
    publishButton.insertAdjacentElement('afterend', clearTokenButton);

    const statusLabel = document.createElement('span');
    statusLabel.className = 'ml-2 text-xs text-slate-500';
    statusLabel.setAttribute('data-publish-status', '');
    clearTokenButton.insertAdjacentElement('afterend', statusLabel);
  });
}

const CRC32_TABLE_FALLBACK = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Fallback(data) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE_FALLBACK[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function writeUint32LE(buffer, offset, value) {
  buffer[offset] = value & 0xFF;
  buffer[offset + 1] = (value >>> 8) & 0xFF;
  buffer[offset + 2] = (value >>> 16) & 0xFF;
  buffer[offset + 3] = (value >>> 24) & 0xFF;
}

function writeUint16LE(buffer, offset, value) {
  buffer[offset] = value & 0xFF;
  buffer[offset + 1] = (value >>> 8) & 0xFF;
}

async function buildZipBlobFallback(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.path);
    const data = new Uint8Array(await file.blob.arrayBuffer());
    const crc = crc32Fallback(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    writeUint32LE(localHeader, 0, 0x04034b50);
    writeUint16LE(localHeader, 4, 20);
    writeUint16LE(localHeader, 6, 0);
    writeUint16LE(localHeader, 8, 0);
    writeUint16LE(localHeader, 10, 0);
    writeUint16LE(localHeader, 12, 0);
    writeUint32LE(localHeader, 14, crc);
    writeUint32LE(localHeader, 18, data.length);
    writeUint32LE(localHeader, 22, data.length);
    writeUint16LE(localHeader, 26, nameBytes.length);
    writeUint16LE(localHeader, 28, 0);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    writeUint32LE(centralHeader, 0, 0x02014b50);
    writeUint16LE(centralHeader, 4, 20);
    writeUint16LE(centralHeader, 6, 20);
    writeUint16LE(centralHeader, 8, 0);
    writeUint16LE(centralHeader, 10, 0);
    writeUint16LE(centralHeader, 12, 0);
    writeUint16LE(centralHeader, 14, 0);
    writeUint32LE(centralHeader, 16, crc);
    writeUint32LE(centralHeader, 20, data.length);
    writeUint32LE(centralHeader, 24, data.length);
    writeUint16LE(centralHeader, 28, nameBytes.length);
    writeUint16LE(centralHeader, 30, 0);
    writeUint16LE(centralHeader, 32, 0);
    writeUint16LE(centralHeader, 34, 0);
    writeUint16LE(centralHeader, 36, 0);
    writeUint32LE(centralHeader, 38, 0);
    writeUint32LE(centralHeader, 42, offset);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const endRecord = new Uint8Array(22);
  writeUint32LE(endRecord, 0, 0x06054b50);
  writeUint16LE(endRecord, 4, 0);
  writeUint16LE(endRecord, 6, 0);
  writeUint16LE(endRecord, 8, files.length);
  writeUint16LE(endRecord, 10, files.length);
  writeUint32LE(endRecord, 12, centralSize);
  writeUint32LE(endRecord, 16, offset);
  writeUint16LE(endRecord, 20, 0);

  return new Blob([...localParts, ...centralParts, endRecord], { type: 'application/zip' });
}

function extensionForImageBlob(blob) {
  const type = blob?.type || '';
  if (type.includes('png')) return 'png';
  if (type.includes('webp')) return 'webp';
  if (type.includes('gif')) return 'gif';
  if (type.includes('jpeg') || type.includes('jpg')) return 'jpg';
  return 'bin';
}

function isZipFileFallback(file) {
  if (!file) return false;
  const name = file.name || '';
  return file.type === 'application/zip' || name.toLowerCase().endsWith('.zip');
}

function mimeForImageExtension(ext) {
  const normalized = ext.toLowerCase();
  if (normalized === 'png') return 'image/png';
  if (normalized === 'webp') return 'image/webp';
  if (normalized === 'gif') return 'image/gif';
  if (normalized === 'jpg' || normalized === 'jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

function readZipEntriesFallback(arrayBuffer, verifyContainer=false) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const decoder = new TextDecoder();
  const entries = new Map();
  let offset = 0;

  while (offset + 30 <= bytes.length) {
    const signature = view.getUint32(offset, true);
    if (signature !== 0x04034b50) break;
    const flags = view.getUint16(offset + 6, true);
    const compression = view.getUint16(offset + 8, true);
    if (flags & 0x08) {
      throw new Error('Zip entries with data descriptors are not supported.');
    }
    if (verifyContainer && (flags & 1)) throw new Error('Encrypted zip entries are not supported.');
    if (compression !== 0) {
      throw new Error('Only stored (uncompressed) zip entries are supported.');
    }
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);

    const nameStart = offset + 30;
    const nameEnd = nameStart + nameLength;
    const extraEnd = nameEnd + extraLength;
    const dataStart = extraEnd;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.length) {
      throw new Error('Zip entry is truncated.');
    }

    const name = decoder.decode(bytes.slice(nameStart, nameEnd));
    const data = bytes.slice(dataStart, dataEnd);
    if (verifyContainer && entries.has(name)) throw new Error('Zip entry is duplicated.');
    entries.set(name, { data });
    offset = dataEnd;
  }

  // The app's stored ZIP exports have a single disk and an uncommented end
  // record. Require that record before admitting a scoped recovery package.
  if (verifyContainer) {
    const end=view.byteLength-22;
    if (end<offset || view.getUint32(end,true)!==0x06054b50 || view.getUint16(end+4,true)!==0
      || view.getUint16(end+6,true)!==0 || view.getUint16(end+8,true)!==entries.size
      || view.getUint16(end+10,true)!==entries.size || view.getUint32(end+16,true)!==offset
      || offset+view.getUint32(end+12,true)!==end || view.getUint16(end+20,true)!==0)
      throw new Error('Zip directory is incomplete or unsupported.');
  }
  return entries;
}

async function importBackupZipFallback(file) {
  if (window.TaskPointsCore?.isIsolatedCollectionRecoveryHeld?.())
    throw new Error('Use a verified detached rollback before importing into this collection.');
  const entries = readZipEntriesFallback(await file.arrayBuffer());
  let manifestEntry = entries.get('manifest.json');
  if (!manifestEntry) {
    for (const [name, entry] of entries.entries()) {
      if (name.endsWith('/manifest.json')) {
        manifestEntry = entry;
        break;
      }
    }
  }
  if (!manifestEntry) {
    throw new Error('manifest.json not found in zip.');
  }

  const manifestText = new TextDecoder().decode(manifestEntry.data);
  const manifest = JSON.parse(manifestText);

  const saveImageBlob = window.TaskPointsCore?.saveImageBlob || saveImageBlobFallback;

  for (const [name, entry] of entries.entries()) {
    if (name.endsWith('/')) continue;
    const normalized = name.replace(/\\/g, '/');
    if (!normalized.includes('/images/') && !normalized.startsWith('images/')) continue;
    const fileName = normalized.split('/').pop() || '';
    if (!fileName) continue;
    const dotIndex = fileName.lastIndexOf('.');
    const imageId = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
    const ext = dotIndex > 0 ? fileName.slice(dotIndex + 1) : '';
    if (!imageId) continue;
    const blob = new Blob([entry.data], { type: mimeForImageExtension(ext) });
    await saveImageBlob(imageId, blob);
  }

  return manifest;
}

async function exportBackupWithImagesFallback() {
  window.TaskPointsCore?.flushPendingSaves?.();
  const snapshot = stripLegacyImageFields(normalizeStateGlobal({ ...loadFreshExportStateFallback(), projects: loadProjectsFromStorageFallback() }));
  const scheduleChanged = ensureUpcomingScheduleFallback(snapshot);
  if (scheduleChanged) {
    saveStateSnapshotFallback(snapshot);
  }
  const imageIds = new Set();
  if (snapshot.youImageId) imageIds.add(snapshot.youImageId);
  if (Array.isArray(snapshot.players)) {
    snapshot.players.forEach((player) => {
      if (player?.imageId) imageIds.add(player.imageId);
    });
  }

  const notesText = getCurrentNotesForExportFallback(snapshot);
  snapshot.notes = notesText;
  const projectsRaw = localStorage.getItem('tp_projects_v1');
  const exportPayload = {
    exportType: 'taskpoints_full_backup',
    version: 2,
    exportedAtISO: new Date().toISOString(),
    state: snapshot,
    aux: {
      taskpoints_notes_v1: notesText,
      ...(typeof projectsRaw === 'string' ? { tp_projects_v1: projectsRaw } : {})
    }
  };
  const files = [
    { path: 'manifest.json', blob: new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' }) }
  ];

  const getImageBlob = window.TaskPointsCore?.getImageBlob || getImageBlobFallback;

  for (const imageId of imageIds) {
    const blob = await getImageBlob(imageId);
    if (!blob) continue;
    const ext = extensionForImageBlob(blob);
    files.push({ path: `images/${imageId}.${ext}`, blob });
  }

  const zipBlob = await buildZipBlobFallback(files);
  const now = new Date();
  const y = now.getFullYear();
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const filename = `taskpoints-backup-with-images-${y}-${mo}-${d}_${hh}-${mm}-${ss}.zip`;

  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function applyImportedStateFallback(rootOrPayload) {
  if (window.TaskPointsCore?.isIsolatedCollectionRecoveryHeld?.())
    throw new Error('Use a verified detached rollback before importing into this collection.');
  const fullPayload = rootOrPayload?.exportType === 'taskpoints_full_backup' && rootOrPayload?.state ? rootOrPayload : null;
  const root = fullPayload?.state || rootOrPayload;
  const importedNotesPayload = fullPayload ? readNotesPayloadFromBackupPayloadFallback(fullPayload) : readNotesPayloadFromBackupPayloadFallback(rootOrPayload);
  const currentState = { ...loadRawStateFallback(), projects: loadProjectsFromStorageFallback() };
  let normalized = window.TaskPointsCore?.normalizeImportedFullBackupState
    ? TaskPointsCore.normalizeImportedFullBackupState(root, currentState)
    : normalizeStateGlobal({
        ...(root && typeof root === 'object' ? root : {}),
        reminders: Array.isArray(root?.reminders) ? root.reminders : (Array.isArray(currentState?.reminders) ? currentState.reminders : []),
        projects: Array.isArray(root?.projects) ? root.projects : currentState.projects
      });
  if (importedNotesPayload != null) {
    normalized.notes = normalizeNotesPayloadFallback(importedNotesPayload);
  }


  const migrate = window.TaskPointsCore?.migrateLegacyImages || migrateLegacyImagesFromStateFallback;
  if (typeof migrate === 'function') {
    const migrated = await migrate(root);
    if (migrated?.migrated) {
      normalized = stripLegacyImageFields(normalizeStateGlobal({
        ...migrated.state,
        reminders: Array.isArray(migrated.state?.reminders) ? migrated.state.reminders : normalized.reminders,
        projects: normalized.projects
      }));
      if (importedNotesPayload != null) {
        normalized.notes = normalizeNotesPayloadFallback(importedNotesPayload);
      }
    }
  }

  saveProjectsToStorageFallback(normalized.projects || []);

  try {
    localStorage.removeItem(STORAGE_KEY_FALLBACK);
  } catch (e) {
    console.warn('Could not clear existing TaskPoints storage before import', e);
  }

  const saveResult = saveStateSnapshotFallback(normalized, {
    allowDestructiveOverwrite: true,
    source: 'toolbar-import',
    requireCommitted: true
  });
  if (!saveResult?.state) {
    throw new Error('Imported TaskPoints state was not committed.');
  }
  if (importedNotesPayload != null) {
    applyImportedNotesPayloadFallback(importedNotesPayload, {
      source: 'toolbar-full-import',
      allowEmptyReplace: true
    });
  }

  await flushImportedStatePersistenceFallback();
  window.location.reload();
}

function readsOwnedSidecarOnThisPage() {
  return (/\/projects\.html$/.test(location.pathname) && document.documentElement.dataset.tpProjectsOwner==='v2')
    || (/\/notes\.html$/.test(location.pathname) && window.TaskPointsCore?.usesIsolatedNotesCollection?.());
}

async function importFileFallback(ev) {
  if (readsOwnedSidecarOnThisPage() || (window.TaskPointsCore?.isIsolatedTaskCollectionSelected?.() && /\/(index|settings)\.html$/.test(location.pathname))) {
    return importCollectionRecoveryFile(ev);
  }
  if (window.TaskPointsCore?.isIsolatedCollectionRecoveryHeld?.()) {
    ev.target.value='';
    return alert('Use a verified detached rollback before importing into this collection.');
  }
  const f = ev.target.files?.[0];
  if (!f) return;

  if (isZipFileFallback(f)) {
    try {
      const manifest = await importBackupZipFallback(f);
      const root =
        (manifest && Array.isArray(manifest.tasks) && Array.isArray(manifest.completions)) ? manifest :
        (manifest && manifest.state && Array.isArray(manifest.state.tasks) && Array.isArray(manifest.state.completions)) ? manifest.state :
        null;

      if (!root) {
        throw new Error('Root object missing tasks/completions arrays');
      }

      await applyImportedStateFallback(manifest?.exportType === 'taskpoints_full_backup' ? manifest : root);
    } catch (err) {
      console.error('Failed to import zip backup', err);
      alert('Import failed. Make sure the zip was exported from TaskPoints.');
    } finally {
      ev.target.value = '';
    }
    return;
  }

  const r = new FileReader();
  r.onload = () => {
    let data;
    try {
      data = JSON.parse(String(r.result));
      console.log('JSON parsed OK (file import):', data);
    } catch (err) {
      console.error('ACTUAL PARSE ERROR (file import):', err);
      alert('The file is not valid JSON. Check console for details.');
      return;
    }

    try {
      const root =
        (data && Array.isArray(data.tasks) && Array.isArray(data.completions)) ? data :
        (data && data.state && Array.isArray(data.state.tasks) && Array.isArray(data.state.completions)) ? data.state :
        null;

      if (!root) {
        throw new Error('Root object missing tasks/completions arrays');
      }

      applyImportedStateFallback(data?.exportType === 'taskpoints_full_backup' ? data : root).catch((err) => {
        console.error('Failed to apply imported state (file)', err);
        alert('Failed to apply imported data. Check console for details.');
      });
    } catch (logicErr) {
      console.error('LOGIC ERROR during import (file):', logicErr);
      alert('JSON was valid, but the app crashed trying to load it. Check console.');
    }
  };

  r.readAsText(f);
  ev.target.value = '';
}

function importPasteFallback() {
  if (readsOwnedSidecarOnThisPage() || (window.TaskPointsCore?.isIsolatedTaskCollectionSelected?.() && /\/(index|settings)\.html$/.test(location.pathname))) {
    const text=prompt('Paste a verified TaskPoints collection package:');
    if (text) Promise.resolve().then(()=>runCollectionRecovery('restore-task-fields',JSON.parse(text)))
      .catch(error=>alert(`Collection recovery stopped. ${error.message}`));
    return;
  }
  if (window.TaskPointsCore?.isIsolatedCollectionRecoveryHeld?.())
    return alert('Use a verified detached rollback before importing into this collection.');
  const txt = prompt('Paste TaskPoints JSON:');
  if (!txt) return;

  let data;
  try {
    data = JSON.parse(txt);
    console.log('JSON parsed OK (paste):', data);
  } catch (err) {
    console.error('ACTUAL PARSE ERROR (paste):', err);
    alert('The text is not valid JSON. Check console for details.');
    return;
  }

  try {
    const root =
      (data && Array.isArray(data.tasks) && Array.isArray(data.completions)) ? data :
      (data && data.state && Array.isArray(data.state.tasks) && Array.isArray(data.state.completions)) ? data.state :
      null;

    if (!root) {
      throw new Error('Root object missing tasks/completions arrays');
    }

    applyImportedStateFallback(data?.exportType === 'taskpoints_full_backup' ? data : root).catch((err) => {
      console.error('Failed to apply imported state (paste)', err);
      alert('Failed to apply imported data. Check console for details.');
    });
  } catch (logicErr) {
    console.error('LOGIC ERROR during import (paste):', logicErr);
    alert('JSON was valid, but the app crashed trying to load it. Check console.');
  }
}

function getHandler(name, fallback) {
  if (typeof window[name] === 'function') return window[name];
  return fallback;
}

function exportOGDataOnly() {
  if (window.TaskPointsCore?.isIsolatedTaskCollectionSelected?.()) return downloadCollectionPackage(false);
  window.TaskPointsCore?.flushPendingSaves?.();
  if (typeof window.exportData === 'function' && window.exportData !== exportOGDataOnly) {
    return window.exportData();
  }
  return exportDataFallback();
}

function exportBackupWithImages() {
  if (window.TaskPointsCore?.isIsolatedTaskCollectionSelected?.()) return downloadCollectionPackage(false);
  window.TaskPointsCore?.flushPendingSaves?.();
  if (typeof window.exportBackupWithImages === 'function' && window.exportBackupWithImages !== exportBackupWithImages) {
    return window.exportBackupWithImages();
  }
  return exportBackupWithImagesFallback();
}

async function downloadCollectionPackage(freeze, fullProfile = false) {
  try {
    if (!readsOwnedSidecarOnThisPage() && !/\/(index|settings)\.html$/.test(location.pathname)) throw new Error('Open Home or Settings to export the collection.');
    if (freeze && !confirm('Freeze Task editing in this synthetic profile and download a checkpoint for a fresh V1 profile?')) return;
    const runtime=window.TaskPointsStateRuntimeV2;
    const checkpoint=await runtime.prepareIsolatedTaskCollectionPackage(freeze,fullProfile);
    const proof=await runtime.verifyIsolatedCollectionPackage(checkpoint);
    const url=URL.createObjectURL(new Blob([JSON.stringify(checkpoint)],{type:'application/json'}));
    const anchor=document.createElement('a');
    anchor.href=url;
    anchor.download=fullProfile ? 'taskpoints-full-profile.json'
      : proof.restorable ? 'taskpoints-collection-recovery.json' : 'taskpoints-collection-backup.json';
    try { anchor.click(); }
    finally { setTimeout(()=>URL.revokeObjectURL(url),0); }
  } catch (error) { alert(`Collection export could not be verified. ${error.message}`); }
}

function isCollectionRecoveryPackage(value) {
  return value?.taskCollectionVersion===1 && ['taskpoints-isolated-task-collection-backup-1',
    'taskpoints-isolated-task-completion-rollback-1'].includes(value.format);
}

async function importCollectionRecoveryFile(ev) {
  const file=ev.target.files?.[0];
  if (!file) return;
  try {
    let data,files;
    if (isZipFileFallback(file)) {
      const entries=readZipEntriesFallback(await file.arrayBuffer(),true);
      const name=entries.has('checkpoint.json') ? 'checkpoint.json' : 'manifest.json';
      const checkpoint=entries.get(name);
      if (!checkpoint) throw new Error('Use a verified collection package or a sealed legacy backup.');
      data=JSON.parse(new TextDecoder().decode(checkpoint.data));
      entries.delete(name);
      if (isCollectionRecoveryPackage(data) && entries.size) throw new Error('Unexpected collection package entries.');
      files=[...entries].map(([path,entry])=>{
        const match=/^images\/([^/]+)\.(png|webp|gif|jpg)$/i.exec(path);
        if (!match) throw new Error('Unverified legacy backup entry.');
        return {id:match[1],type:mimeForImageExtension(match[2]),bytes:entry.data};
      });
    } else data=JSON.parse(await file.text());
    const checkpoint=isCollectionRecoveryPackage(data) ? data
      : await window.TaskPointsStateRuntimeV2.resolveIsolatedLegacyProfileBackup(data,files);
    await runCollectionRecovery('restore-task-fields',checkpoint);
  } catch (error) { alert(`Collection recovery stopped. ${error.message}`); }
  finally { ev.target.value=''; }
}

async function runCollectionRecovery(operation, checkpoint) {
  if (operation==='reset-full-profile' || (operation==='restore-task-fields' && checkpoint?.profileRecoveryVersion===1)) {
    const reset=operation==='reset-full-profile';
    const message=reset
      ? 'Erase all active TaskPoints data in this synthetic profile, including Tasks, scores, settings and images? A verified pre-reset checkpoint is retained.'
      : 'Restore the full synthetic profile, including scores, settings, images, journals and backups? Verified Task ownership is preserved and a pre-import checkpoint is retained.';
    if (!confirm(message)) return;
    const runtime=window.TaskPointsStateRuntimeV2;
    let id;
    try {id=await runtime.startIsolatedFullProfileRecovery(reset ? operation : 'restore-full-profile',checkpoint);}
    catch (error) {
      if (reset || error.message!=='profile_recovery_backup_lineage_unverified') throw error;
      if (!confirm('Try historical recovery? This requires a locally registered ancestor and keeps the latest Task and reward records.')) throw error;
      id=await runtime.startIsolatedFullProfileRecovery('restore-historical-profile',checkpoint);
    }
    window.location.assign('rollback.html?profile='+encodeURIComponent(id));
    return;
  }
  const reset=operation==='reset-task-collection';
  if (!reset && !isCollectionRecoveryPackage(checkpoint))
    throw new Error('Use a verified detached rollback before importing this backup into the collection.');
  const runtime=window.TaskPointsStateRuntimeV2;
  const intent=await runtime.prepareIsolatedCollectionRecovery(operation,checkpoint);
  let message='Restore titles, importance, tags and point settings from this collection revision? Dates, statuses, rewards and other app data stay as they are now.';
  if (reset) message='Erase the admitted synthetic Tasks and their linked rewards? Other app data stays in this profile and recovery evidence is retained.';
  if (operation==='restore-task-reward') {
    const ids=new Set(intent.rewardIds ?? [intent.rewardId]);
    const rewards=checkpoint.completions.filter(row=>ids.has(row.id));
    const details=rewards.map(reward=>`“${reward.title}” (${reward.points} points, ${reward.completedAtISO.slice(0,10)})`);
    message=`Intentionally restore ${rewards.length} deleted Task ${rewards.length===1?'reward':'rewards'}? Task statuses stay as they are now.\n\n${details.join('\n')}`;
  }
  if (!confirm(message)) return;
  const result=await runtime.commitIsolatedCollectionRecovery(intent);
  if (result.unchanged) return alert('The collection already matches this request.');
  if (!result.confirmedDurable) throw new Error('The recovery receipt could not be verified.');
  alert(result.replayed ? 'The previous recovery receipt was verified.' : 'Collection recovery saved and verified.');
  window.location.reload();
}

if (typeof window.exportOGDataOnly !== 'function') {
  window.exportOGDataOnly = exportOGDataOnly;
}

if (typeof window.exportBackupWithImages !== 'function') {
  window.exportBackupWithImages = exportBackupWithImages;
}

document.addEventListener('DOMContentLoaded', () => {
  maybeShowStartupRecoveryPrompt();
  const fileHandler = importFileFallback;
  const pasteHandler = importPasteFallback;

  // Ensure Teko font is available on every page (used by .today-island-score)
  if (!document.querySelector('link[href*="fonts.googleapis.com"][href*="family=Teko"]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Teko:wght@500;600;700&display=swap';
    document.head.appendChild(link);
  }

  document.querySelectorAll('[data-export-button]').forEach((btn) => {
    btn.addEventListener('click', exportBackupWithImages);
  });
  document.querySelectorAll('[data-export-images]').forEach((btn) => {
    btn.addEventListener('click', exportOGDataOnly);
  });
  document.querySelectorAll('[data-collection-recovery-export]').forEach(btn=>{
    btn.hidden=!window.TaskPointsCore?.isIsolatedTaskCollectionSelected?.();
    btn.addEventListener('click',()=>downloadCollectionPackage(true));
  });
  document.querySelectorAll('[data-full-profile-export]').forEach(btn=>{
    btn.hidden=!window.TaskPointsCore?.isIsolatedTaskCollectionSelected?.();
    btn.addEventListener('click',()=>downloadCollectionPackage(false,true));
  });
  document.querySelectorAll('[data-native-profile-backup]').forEach(link=>{
    link.hidden=!window.TaskPointsCore?.isIsolatedTaskCollectionSelected?.();
  });
  document.querySelectorAll('[data-collection-forward-key]').forEach(btn=>{
    btn.hidden=!window.TaskPointsCore?.isIsolatedTaskCollectionSelected?.();
    btn.addEventListener('click',async()=>{
      try {
        const destination=prompt('Paste the code shown in the disposable V1 destination. This frozen checkpoint can authorize only one destination.');
        if (!destination) return;
        const authorization=await window.TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(destination.trim());
        prompt('Copy this authorization directly to the destination that showed the code.',authorization);
      } catch (error) { alert(`Handoff authorization unavailable. ${error.message}`); }
    });
  });
  document.querySelectorAll('[data-collection-task-reset]').forEach(btn=>{
    btn.hidden=!window.TaskPointsCore?.isIsolatedTaskCollectionSelected?.();
    btn.addEventListener('click',()=>runCollectionRecovery('reset-task-collection')
      .catch(error=>alert(`Collection recovery stopped. ${error.message}`)));
  });
  // Daily Brief export integration (shared export controls).
  
  document.querySelectorAll('[data-export-brief]').forEach((btn) => {
    btn.addEventListener('click', exportDailyBriefMarkdown);
  });
  document.querySelectorAll('[data-publish-brief]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const statusEl = btn.parentElement?.querySelector('[data-publish-status]') || null;
      publishDailyBriefToGitHub({ alsoArchive: true, statusEl });
    });
  });
  document.querySelectorAll('[data-clear-github-token]').forEach((btn) => {
    btn.addEventListener('click', () => {
      clearGitHubToken();
      const statusEl = btn.parentElement?.querySelector('[data-publish-status]') || null;
      updatePublishStatus(statusEl, 'Cleared GitHub token.');
    });
  });

  document.querySelectorAll('[data-import-input]').forEach((input) => {
    if (!(input instanceof HTMLInputElement)) return;

    input.accept = 'application/json,application/zip,.zip';
    input.addEventListener('change', fileHandler);

    // Do not rely solely on implicit <label><input type=file> activation.
    // Some desktop/browser combinations have been unreliable with a hidden
    // file input inside the shared toolbar label. Route the visible label click
    // to the picker explicitly while leaving direct input clicks alone.
    const label = input.closest('label');
    if (label && label.dataset.tpImportPickerBound !== '1') {
      label.dataset.tpImportPickerBound = '1';
      label.addEventListener('click', (event) => {
        if (event.target === input) return;
        event.preventDefault();
        try {
          if (typeof input.showPicker === 'function') {
            input.showPicker();
            return;
          }
        } catch (error) {
          console.warn('Native file picker activation failed; falling back to input.click().', error);
        }
        input.click();
      });
    }
  });

  document.querySelectorAll('[data-import-paste]').forEach((btn) => {
    btn.addEventListener('click', pasteHandler);
  });

  let todayIslandVisible = false;

  function isMobileViewport() {
    return !(window.matchMedia && window.matchMedia('(min-width: 768px)').matches);
  }

  function ensureTodayScoreIsland() {
    // Mobile only
    if (!isMobileViewport()) return;

    const key = 'tpTodayScore';

    // Create if missing
    let island = document.getElementById('todayScoreIsland');
    if (!island) {
      island = document.createElement('div');
      island.id = 'todayScoreIsland';
      island.className = 'md:hidden fixed tp-floating-island btn btn-teal rounded-full shadow-lg px-4 py-2 flex flex-col items-center';
      island.setAttribute('role', 'status');
      island.setAttribute('aria-live', 'polite');
      island.style.top = 'calc(env(safe-area-inset-top, 0px) + 0.75rem)';
      island.style.left = '0.75rem';
      island.innerHTML = `
        <span class="text-xs uppercase tracking-wide">Today</span>
        <span id="todayScoreIslandValue" class="today-island-score">—</span>
      `;
      document.body.appendChild(island);
    }

    // --- Ensure points toast container exists on every page (mobile) ---
    let toast = document.getElementById('pointsToastContainer');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'pointsToastContainer';
      toast.className = 'points-toast-container';
      document.body.appendChild(toast);
    }

    // Provide showPointsToast globally ONLY if page doesn’t define it (index.html already does)
    if (typeof window.showPointsToast !== 'function') {
      window.showPointsToast = function(points) {
        const container = document.getElementById('pointsToastContainer');
        if (!container) return;

        const pts = Number(points);
        if (!Number.isFinite(pts) || pts === 0) return;

        const div = document.createElement('div');
        div.className = 'points-toast' + (pts < 0 ? ' is-negative' : '');

        const abs = Math.abs(pts);
        const sign = pts > 0 ? '+' : (pts < 0 ? '-' : '');
        div.textContent = `${sign}${abs} pts`;

        container.appendChild(div);
        setTimeout(() => div.remove(), 3200);
      };
    }

    const valueEl = document.getElementById('todayScoreIslandValue');
    if (!valueEl) return;

    // --- Anchor the toast container under the top-left island stack (mobile) ---
    const updateToastAnchor = () => {
      const root = document.documentElement;

      const candidates = [
        document.getElementById('todayScoreIsland'),
        document.getElementById('criticalTasksIsland'),
      ].filter((el) => el && !el.classList.contains('hidden'));

      // If nothing visible, don't clobber last good values; CSS has fallbacks.
      if (!candidates.length) return;

      const rects = candidates.map((el) => el.getBoundingClientRect());

      // Left edge should match the islands; bottom should be the LOWEST visible island
      const left = Math.round(Math.min(...rects.map((r) => r.left)));
      const bottom = Math.round(Math.max(...rects.map((r) => r.bottom)));

      root.style.setProperty('--tp-toast-left', `${left}px`);
      root.style.setProperty('--tp-toast-top', `${bottom + 8}px`);
    };

    // Expose so other code (visibility toggle) can refresh it
    window.tpUpdateToastAnchor = updateToastAnchor;

    // Run once (before the island gets hidden at top of page)
    requestAnimationFrame(updateToastAnchor);

    // Keep it correct on rotate/resize
    window.addEventListener('resize', updateToastAnchor, { passive: true });
    window.addEventListener('orientationchange', updateToastAnchor);

    const sync = () => {
      let v = null;
      try { v = localStorage.getItem(key); } catch (e) {}
      valueEl.textContent = (v == null || v === '') ? '—' : v;
    };
    let syncQueued = false;
    const queueSync = () => {
      if (syncQueued) return;
      syncQueued = true;
      requestAnimationFrame(() => {
        syncQueued = false;
        sync();
      });
    };

    sync();

    // Other tabs/pages update
    window.addEventListener('storage', (e) => {
      if (e && e.key === key) queueSync();
    });

    window.addEventListener('tp:local-storage-change', (e) => {
      if (e && e.detail && e.detail.key === key) queueSync();
    });
    window.addEventListener('pageshow', queueSync);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') queueSync();
    });
  }

  function ensureCriticalTasksIsland() {
    if (window.matchMedia && window.matchMedia('(min-width: 768px)').matches) return;

    let island = document.getElementById('criticalTasksIsland');
    if (!island) {
      island = document.createElement('button');
      island.id = 'criticalTasksIsland';
      island.type = 'button';
      island.className = 'hidden md:hidden tp-critical-island';
      island.setAttribute('aria-label', 'Go to critical tasks due today or overdue');
      island.innerHTML = '<span id="criticalTasksIslandMark">!</span>';
      island.style.display = 'none';
      document.body.appendChild(island);
    } else if (!island.querySelector('#criticalTasksIslandMark')) {
      island.innerHTML = '<span id="criticalTasksIslandMark">!</span>';
    }

    island.style.display = 'none';
    island.dataset.active = '0';

    if (!island.dataset.bound) {
      island.addEventListener('click', () => {
        const matchingIds = getCriticalDueList().map((t) => String(t.id));
        if (isMainPagePathname(window.location.pathname)) {
          revealCriticalTasksOnHome(matchingIds);
          return;
        }

        persistCriticalIslandNavigationIntent(matchingIds);
        window.location.href = 'index.html';
      });
      island.dataset.bound = '1';
    }

    const updateCriticalTasksIslandFromBestState = () => {
      let liveState = null;
      try { liveState = window.TaskPointsHomeLiveState?.getState?.() || null; } catch (_) {}
      if (liveState && typeof liveState === 'object') {
        return updateCriticalTasksIsland(liveState);
      }
      return updateCriticalTasksIsland();
    };

    updateCriticalTasksIslandFromBestState();
    let criticalRefreshQueued = false;
    const queueCriticalRefresh = () => {
      if (criticalRefreshQueued) return;
      criticalRefreshQueued = true;
      requestAnimationFrame(() => {
        criticalRefreshQueued = false;
        updateCriticalTasksIslandFromBestState();
      });
    };
    window.addEventListener('load', updateCriticalTasksIsland);
    window.addEventListener('storage', (e) => {
      if (e && e.key === STORAGE_KEY_FALLBACK) queueCriticalRefresh();
    });
    window.addEventListener('tp:local-storage-change', (e) => {
      const changedKey = e && e.detail ? e.detail.key : undefined;
      if (changedKey === STORAGE_KEY_FALLBACK || changedKey === null) queueCriticalRefresh();
    });
    window.addEventListener('pageshow', queueCriticalRefresh);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') queueCriticalRefresh();
    });
  }

  function getCriticalDueList(stateInput = null) {
    const hasProvidedState = Boolean(
      stateInput && typeof stateInput === 'object' && Array.isArray(stateInput.tasks)
    );
    const resolveStartedAt = window.performance?.now?.() ?? 0;
    let state;
    let source = 'stored-state';
    if (hasProvidedState) {
      if (typeof window.TaskPointsCore?.applyPendingTaskMutations === 'function') {
        state = window.TaskPointsCore.applyPendingTaskMutations(stateInput);
        source = 'provided-state+journal';
      } else {
        state = stateInput;
        source = 'provided-state';
      }
    } else {
      state = loadRawStateFallback();
    }
    try {
      const endedAt = window.performance?.now?.() ?? resolveStartedAt;
      window.TaskPointsPerf?.mark?.('criticalTasksIsland.stateResolved', {
        source,
        durationMs: Math.round((endedAt - resolveStartedAt) * 100) / 100
      });
    } catch (_) {}
    const owner = window.TaskPointsOwnedTaskExperiment;
    if (window.__TASKPOINTS_OWNED_TASK_SYNTHETIC__ === true && owner?.displayOnly && owner.isEnabled()) {
      state = owner.taskView(state);
    } else if (window.TaskPointsCore?.usesIsolatedTaskDone?.()) {
      const tasks = Array.isArray(state.tasks) ? state.tasks : [];
      state = {...state,tasks:TaskPointsCore.projectIsolatedDoneTasks(tasks)};
    }
    const todayKey = todayKeyFallback();
    const tasks = Array.isArray(state.tasks) ? state.tasks : [];
    const list = [];
    for (const t of tasks) {
      if (!t) continue;
      if (t.importance !== 'Critical') continue;
      if (t.hidden) continue;
      if (t.status === 'trashed' || t.status === 'wontdo') continue;
      if (t.deletedAtISO) continue;
      if (t.completedAtISO) continue;
      const due = (t.dueDateISO || '').slice(0, 10);
      if (!due) continue;
      if (due <= todayKey) list.push(t);
    }
    return list;
  }

  const CRITICAL_ISLAND_NAV_INTENT_KEY = 'tp_critical_island_nav_intent_v1';

  function getCriticalTasksSectionTarget() {
    return document.getElementById('tasksAnchor')
      || document.getElementById('weekTasksSection')
      || document.getElementById('weekGrid')
      || document.getElementById('taskList');
  }

  function pulseTaskCardsByIds(taskIds) {
    if (!Array.isArray(taskIds) || !taskIds.length) return 0;
    const wantedIds = new Set(taskIds.map((id) => String(id)));
    let pulsed = 0;

    document.querySelectorAll('.tp-task-critical-pulse').forEach((el) => el.classList.remove('tp-task-critical-pulse'));
    document.querySelectorAll('[data-task-id]').forEach((node) => {
      if (!(node instanceof HTMLElement)) return;
      const nodeTaskId = node.getAttribute('data-task-id');
      if (!wantedIds.has(String(nodeTaskId || ''))) return;
      node.classList.add('tp-task-critical-pulse');
      setTimeout(() => node.classList.remove('tp-task-critical-pulse'), 2000);
      pulsed += 1;
    });

    return pulsed;
  }

  function revealCriticalTasksOnHome(taskIds = []) {
    const ids = Array.isArray(taskIds) && taskIds.length
      ? taskIds.map((id) => String(id))
      : getCriticalDueList().map((t) => String(t.id));
    const wantedIds = new Set(ids);

    const maxAttempts = 18;
    let attempts = 0;

    const run = () => {
      attempts += 1;

      // The mobile Home tabs hide inactive panels. Make Tasks visible before
      // trying to scroll to a critical task, including after a cross-page jump.
      if (typeof window.setHomeTab === 'function') {
        window.setHomeTab('tasks');
      } else {
        document.querySelector('[data-home-tab="tasks"]')?.click?.();
      }

      const sectionTarget = getCriticalTasksSectionTarget();
      const criticalCard = Array.from(document.querySelectorAll('#taskList .critical-card[data-task-id]'))
        .find((card) => wantedIds.has(String(card.getAttribute('data-task-id') || '')));
      const group = criticalCard?.closest('.task-date-group');
      const groupBody = group?.querySelector('[data-task-group-body]');

      // An overdue/today group may have been collapsed manually. Open it via
      // the existing task-group handler so the target is actually visible.
      if (groupBody && (groupBody.hidden || groupBody.classList.contains('hidden'))) {
        const toggle = group.querySelector('[data-task-group-toggle]');
        if (toggle && attempts < maxAttempts) {
          toggle.click();
          setTimeout(run, 120);
          return;
        }
      }

      const cardVisible = criticalCard && (!groupBody
        || (!groupBody.hidden && !groupBody.classList.contains('hidden')));
      const target = cardVisible ? criticalCard : sectionTarget;
      if (target) {
        target.scrollIntoView({
          behavior: 'smooth',
          block: cardVisible ? 'center' : 'start'
        });
      }

      const pulsed = pulseTaskCardsByIds(ids);
      const done = !!sectionTarget && (ids.length === 0 || (cardVisible && pulsed > 0));
      if (done || attempts >= maxAttempts) return;
      setTimeout(run, 120);
    };

    run();
  }

  function persistCriticalIslandNavigationIntent(taskIds) {
    const payload = {
      createdAt: Date.now(),
      taskIds: Array.isArray(taskIds) ? taskIds.map((id) => String(id)) : [],
    };
    try {
      sessionStorage.setItem(CRITICAL_ISLAND_NAV_INTENT_KEY, JSON.stringify(payload));
    } catch (_) {}
  }

  function consumeCriticalIslandNavigationIntent() {
    if (!isMainPagePathname(window.location.pathname)) return;
    let payload = null;
    try {
      const raw = sessionStorage.getItem(CRITICAL_ISLAND_NAV_INTENT_KEY);
      if (!raw) return;
      sessionStorage.removeItem(CRITICAL_ISLAND_NAV_INTENT_KEY);
      payload = parseTaskPointsRawFallback(raw, {});
    } catch (_) {
      return;
    }

    if (!payload || !Array.isArray(payload.taskIds)) return;
    revealCriticalTasksOnHome(payload.taskIds);
  }

function updateCritIslandStacking() {
  const island = document.getElementById('criticalTasksIsland');
  const todayIsland = document.getElementById('todayScoreIsland');
  if (!island || island.dataset.active !== '1') return;

  const visibleOrangeAlert = Array.from(document.querySelectorAll('.tp-reminder-island')).find((orange) => {
    if (!orange || orange.classList.contains('hidden')) return false;
    const style = window.getComputedStyle?.(orange);
    return (orange.offsetWidth || 0) > 0
      && (orange.offsetHeight || 0) > 0
      && style?.display !== 'none'
      && style?.visibility !== 'hidden';
  }) || null;

  const todayVisible = !!(todayIsland && !todayIsland.classList.contains('hidden'));
  const shouldStackUnderToday = todayVisible && !visibleOrangeAlert;
  const shouldNudgeForToday = todayVisible && !!visibleOrangeAlert;
  const nextMode = shouldStackUnderToday
    ? 'stack'
    : (shouldNudgeForToday ? 'nudge' : 'base');
  const previousMode = island.dataset.layoutMode || '';

  island.classList.toggle('stack-under-today', shouldStackUnderToday);
  island.classList.toggle('nudge-for-today', shouldNudgeForToday);

  if (shouldStackUnderToday) {
    const h = Math.round(todayIsland.getBoundingClientRect().height || 0);
    if (h > 0) {
      document.documentElement.style.setProperty('--tp-today-island-h', `${h}px`);
    }
    document.documentElement.style.removeProperty('--tp-critical-today-nudge');
  } else if (shouldNudgeForToday) {
    const todayRect = todayIsland.getBoundingClientRect();
    const islandStyle = window.getComputedStyle?.(island);
    const baseTop = Number.parseFloat(islandStyle?.top || '');
    const minimumGap = 8;

    // Recompute from the CURRENT fixed top each time this layout helper runs.
    // The base top can change after pageshow, orientation changes, safe-area
    // recalculation, or Home reflow. Keeping the original nudge after that
    // leaves the red marks visibly stuck too low.
    //
    // We still avoid visual jitter by only writing the CSS variable when the
    // rounded value actually changes.
    const rawNudge = Number.isFinite(baseTop)
      ? Math.ceil(todayRect.bottom + minimumGap - baseTop)
      : 64;
    const nudge = Math.min(96, Math.max(18, rawNudge));
    const rootStyle = window.getComputedStyle?.(document.documentElement);
    const currentNudge = Number.parseFloat(
      rootStyle?.getPropertyValue?.('--tp-critical-today-nudge') || ''
    );

    if (!Number.isFinite(currentNudge) || Math.abs(currentNudge - nudge) >= 1) {
      document.documentElement.style.setProperty('--tp-critical-today-nudge', `${nudge}px`);
    }
    document.documentElement.style.removeProperty('--tp-today-island-h');
  } else {
    document.documentElement.style.removeProperty('--tp-today-island-h');
    document.documentElement.style.removeProperty('--tp-critical-today-nudge');
  }

  island.dataset.layoutMode = nextMode;

  // Re-align only when the layout mode changes, not on every scroll event.
  if (previousMode !== nextMode) {
    window.TaskPointsFloatingAlertIslandAlignment?.scheduleAlign?.();
  }
}

  function updateCriticalTasksIsland(stateInput = null) {
    const island = document.getElementById('criticalTasksIsland');
    const mark = document.getElementById('criticalTasksIslandMark');
    if (!island || !mark) return;

    const list = getCriticalDueList(stateInput);
    const count = list.length;
    if (count <= 0) {
      island.style.display = 'none';
      island.classList.add('hidden');
      island.classList.remove('stack-under-today', 'nudge-for-today');
      island.dataset.layoutMode = '';
      document.documentElement.style.removeProperty('--tp-today-island-h');
      document.documentElement.style.removeProperty('--tp-critical-today-nudge');
      island.setAttribute('aria-hidden', 'true');
      island.dataset.active = '0';
      window.tpUpdateToastAnchor?.();
      return;
    }

    island.style.display = '';
    island.classList.remove('hidden');
    island.removeAttribute('aria-hidden');
    island.dataset.active = '1';

    const visibleCount = Math.min(count, 5);
    mark.textContent = '!'.repeat(visibleCount) + (count > 5 ? '+' : '');

    if (window.TP_DEBUG_PERF) {
      console.log('[crit-island] showing, counted:', list.map((t) => ({
        title: t.title,
        importance: t.importance,
        due: t.dueDateISO,
        completedAtISO: t.completedAtISO,
        hidden: t.hidden,
        deletedAtISO: t.deletedAtISO,
      })));
    }

    updateCritIslandStacking();
    window.tpUpdateToastAnchor?.();
  }

  window.tpUpdateCriticalIsland = updateCriticalTasksIsland;
  window.updateCriticalTasksIsland = updateCriticalTasksIsland;
  window.tpRefreshCriticalIslandLayout = () => updateCritIslandStacking();

  installToolbarStorageBridge();
  ensureTodayScoreIsland();
  ensureCriticalTasksIsland();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', consumeCriticalIslandNavigationIntent, { once: true });
  } else {
    consumeCriticalIslandNavigationIntent();
  }

  requestAnimationFrame(() => updateCriticalTasksIsland());
  setTimeout(updateCriticalTasksIsland, 50);

  // Hide the Today points island until user scrolls a bit (mobile)
  const todayIsland = document.getElementById('todayScoreIsland');
  if (todayIsland) {
    const updateTodayIslandVisibility = () => {
      const shouldShow = window.scrollY > 40; // same threshold as the "Top" button
      todayIslandVisible = !!shouldShow;
      if (shouldShow) {
        todayIsland.classList.remove('hidden');
      } else {
        todayIsland.classList.add('hidden');
      }
      updateCritIslandStacking();
      // Always refresh so we can anchor to critical island at top scroll
      window.tpUpdateToastAnchor?.();
    };

    // Ensure it's invisible on initial load at top of page
    todayIsland.classList.add('hidden');

    window.addEventListener('scroll', updateTodayIslandVisibility, { passive: true });
    window.addEventListener('load', updateTodayIslandVisibility);
    updateTodayIslandVisibility();
  }

  window.addEventListener('resize', updateCritIslandStacking, { passive: true });
  window.addEventListener('orientationchange', () => requestAnimationFrame(updateCritIslandStacking));
  window.addEventListener('pageshow', () => requestAnimationFrame(() => requestAnimationFrame(updateCritIslandStacking)));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    requestAnimationFrame(() => requestAnimationFrame(updateCritIslandStacking));
  });

  
  const scrollButtons = Array.from(document.querySelectorAll('[data-scroll-top]'));
  if (scrollButtons.length) {
    scrollButtons.forEach((btn) => btn.classList.add('tp-floating-island'));

    const updateVisibility = () => {
      const shouldShow = window.scrollY > 40;
      scrollButtons.forEach((btn) => {
        if (shouldShow) btn.classList.remove('hidden');
        else btn.classList.add('hidden');
      });
    };

    window.addEventListener('scroll', updateVisibility, { passive: true });
    window.addEventListener('load', updateVisibility);

    // Run once immediately so initial state is correct
    updateVisibility();

    scrollButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY_FALLBACK);
    const needsLegacyImageMigration =
      typeof raw === 'string' &&
      (raw.includes('"imageData"') || raw.includes('"youImage"'));

    if (needsLegacyImageMigration) {
      const migrate =
        window.TaskPointsCore?.migrateLegacyImagesInStorage || migrateLegacyImagesInStorageFallback;

      if (typeof migrate === 'function') {
        migrate();
      }
    }
  } catch (e) {
    console.warn('Skipped legacy image migration check', e);
  }
});
