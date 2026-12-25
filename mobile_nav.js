// Navigation must work even while Home is waiting for its runtime or the
// current page is loading a large save. Keep this script independent of both.
(function installTaskPointsNavigation() {
'use strict';
if (window.TaskPointsMobileNav) return;

function closeAllDropdowns(exception) {
  document.querySelectorAll('.dropdown.open').forEach((dropdown) => {
    if (dropdown === exception) return;
    dropdown.classList.remove('open');
    const toggle = dropdown.querySelector('[data-dropdown-toggle]');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  });
}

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
  requestAnimationFrame(() => updateToolbarStackHeight(nav));
});

    toolbarHeightResizeObserver.observe(nav);
  }

  if (!toolbarHeightListenersAdded) {
    toolbarHeightListenersAdded = true;
    window.addEventListener('resize', () => updateToolbarStackHeight(nav));
    window.addEventListener('orientationchange', () => updateToolbarStackHeight(nav));
  }
}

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

function setupHeaders() {
  syncRetiredMobileHeaderNavigation();
  const mobileHeaderQuery = window.matchMedia?.('(max-width: 767px)');
  if (mobileHeaderQuery?.addEventListener) {
    mobileHeaderQuery.addEventListener('change', syncRetiredMobileHeaderNavigation);
  } else {
    mobileHeaderQuery?.addListener?.(syncRetiredMobileHeaderNavigation);
  }
  setupDropdowns();
}

function setupDismissal() {
  // Close when tapping/clicking outside
  document.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.dropdown')) return;
    closeAllDropdowns();
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Escape') closeAllDropdowns();
  });
}

// ---------- Shared mobile bottom nav ----------
function buildMobileBottomNavLinks() {
  return `
    <a href="index.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
      <img src="assets/nav/home.webp" width="28" height="28" class="tp-nav-icon" alt="" aria-hidden="true">
      <span class="uppercase tracking-wide text-[10px]">Home</span>
    </a>

<a href="inbox.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
  <span class="tp-nav-emoji" aria-hidden="true">✉️</span>
  <span class="uppercase tracking-wide text-[10px]">Inbox</span>
</a>

    <a href="streaks.html" data-taskpoints-streaks-nav="true" aria-label="Streaks" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
      <span class="tp-nav-emoji" aria-hidden="true">🔥</span>
      <span class="uppercase tracking-wide text-[10px]">Streaks</span>
    </a>

    <div class="dropdown mobile-bottom-dropdown">
      <button
        type="button"
        class="mobile-bottom-nav-btn dropdown-toggle flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100"
        data-dropdown-toggle
        aria-expanded="false"
        aria-haspopup="true"
      >
        <img src="assets/nav/game.webp" width="28" height="28" class="tp-nav-icon" alt="" aria-hidden="true">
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
      <img src="assets/nav/settings.webp" width="28" height="28" class="tp-nav-icon" alt="" aria-hidden="true">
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
  if (mount.querySelector('#mobileBottomNav')?.dataset.navDragReady) return;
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
            <img src="assets/nav/projects.webp" width="28" height="28" fetchpriority="low" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Projects</span>
          </a>

          <a href="notes.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/nav/notes.webp" width="28" height="28" fetchpriority="low" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Notes</span>
          </a>

          <a href="achievements.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/nav/trophies.webp" width="28" height="28" fetchpriority="low" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Trophies</span>
          </a>

          <a href="skills.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/nav/skills.webp" width="28" height="28" fetchpriority="low" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Skills</span>
          </a>

          <a href="tournament.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/nav/tourney.webp" width="28" height="28" fetchpriority="low" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Tourney</span>
          </a>

          <a href="season.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <img src="assets/nav/trophies.webp" width="28" height="28" fetchpriority="low" class="tp-nav-icon" alt="" aria-hidden="true">
            <span class="uppercase tracking-wide text-[10px]">Season</span>
          </a>
          <a href="today.html" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
  <img src="assets/nav/today.webp" width="28" height="28" fetchpriority="low" class="tp-nav-icon" alt="" aria-hidden="true">
  <span class="uppercase tracking-wide text-[10px]">Today</span>
</a>
          <a href="daily_sources.html" data-taskpoints-expanded-shortcut="sources" aria-label="Sources" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <span class="tp-nav-emoji" aria-hidden="true">📚</span>
            <span class="uppercase tracking-wide text-[10px]">Sources</span>
          </a>
          <a href="log.html" data-taskpoints-expanded-shortcut="log" aria-label="Log" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <span class="tp-nav-emoji" aria-hidden="true">📜</span>
            <span class="uppercase tracking-wide text-[10px]">Log</span>
          </a>
          <a href="week.html" data-taskpoints-expanded-shortcut="week" aria-label="Week" class="mobile-bottom-nav-btn flex flex-col items-center gap-0.5 opacity-80 hover:opacity-100">
            <span class="tp-nav-emoji" aria-hidden="true">🗓️</span>
            <span class="uppercase tracking-wide text-[10px]">Week</span>
          </a>
        </div>
      </div>
    </nav>
  `;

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
  let collapsedHeight = nav.getBoundingClientRect().height;
  let expandedHeight = collapsedHeight * 3;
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

      // Layout may have been hidden by the splash or desktop breakpoint
      // when this fast path ran. Measure the visible bar before a new drag.
      if (!isExpanded) {
        collapsedHeight = nav.getBoundingClientRect().height;
        expandedHeight = collapsedHeight * 3;
        currentHeight = collapsedHeight;
      }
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

if (window.navigator?.standalone || window.matchMedia?.('(display-mode: standalone)')?.matches) {
  document.documentElement.classList.add('tp-standalone-app');
}
renderBottomToolbar();
setupDismissal();
setupPopupMenuPressAnimation();
window.TaskPointsMobileNav = { render: renderBottomToolbar };
window.performance?.mark?.('tp-mobile-nav-ready');
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setupHeaders, { once: true });
} else {
  setupHeaders();
}
})();
