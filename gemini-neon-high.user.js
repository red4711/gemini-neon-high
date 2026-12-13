// ==UserScript==
// @name         Gemini 4 Neon — Always High Thinking
// @namespace    https://github.com/gemini-neon-thinking
// @version      0.1.0
// @description  Defaults Gemini web app (gemini.google.com) to Gemini 4 Neon with Thinking Level set to High on load, SPA route changes, and switches to Neon.
// @match        https://gemini.google.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /**
   * User-tunable configuration.
   * Labels are matched case-insensitively. If Google changes UI copy or locale,
   * update MODEL_LABEL / LEVEL_LABEL (and aliases) or supply explicit CSS
   * selectors gathered with discover.js.
   */
  const CONFIG = {
    // Target model display name and locale/UI aliases.
    // Live measurement on gemini.google.com/app showed the menu item renders
    // label "Deeper analysis" with sublabel "4 Neon".
    MODEL_LABEL: 'Gemini 4 Neon',
    MODEL_ALIASES: ['Gemini 4 Neon', '4 Neon', 'Deeper analysis'],

    // Target thinking level display name.
    // Valid Neon levels: low | medium | high | xhigh.
    // Word-boundary matching ensures "High" will NOT match "XHigh" or "Extra High".
    LEVEL_LABEL: 'High',
    LEVEL_ALIASES: ['High'],
    LEVEL_CANONICAL: 'high',

    // When true, on initial load and SPA route changes the script switches to
    // MODEL_LABEL if another model is active, then ensures LEVEL_LABEL is set.
    // Set to false to only enforce LEVEL_LABEL whenever Neon is already active
    // or manually selected.
    ENFORCE_MODEL: true,

    // Optional explicit CSS selector overrides (leave null to use built-in
    // selectors measured from gemini.google.com/app).
    SELECTORS: {
      modeSwitcher: null,     // e.g. 'bard-mode-switcher'
      modeButton: null,       // e.g. 'button[data-test-id="bard-mode-menu-button"]'
      modeLabel: null,        // e.g. '[data-test-id="logo-pill-label-container"]'
      modeMenu: null,         // e.g. 'gem-menu[data-test-id="gem-mode-menu"]'
      modeOption: null,       // e.g. 'gem-menu-item[role="menuitemradio"]'
      thinkingTrigger: null,  // e.g. '[value="thinking_level"], .thinking-level-header'
      thinkingCurrent: null,  // e.g. '[data-test-id="thinking-level-current"]'
      thinkingList: null,     // e.g. '[data-test-id="thinking-level-list"]'
      thinkingOption: null,   // e.g. '[data-test-id="thinking-level-option"]'
    },

    // Optional client-storage fast-path hooks.
    // Live inspection of gemini.google.com/app confirmed that mode and thinking
    // level persist server-side per account (BardFrontendService user prefs),
    // not in localStorage/IndexedDB/cookies. Keep empty unless Google adds
    // client-side persistence later.
    // Entry shape: { storage: 'localStorage' | 'sessionStorage', key: '...', value: '...' }
    STORAGE_OVERRIDES: [],

    // Debounce, wait, and anti-loop controls.
    DEBOUNCE_MS: 350,
    MENU_WAIT_MS: 1200,
    STEP_DELAY_MS: 60,
    MAX_ATTEMPTS_PER_STATE: 3,
    COOLDOWN_MS: 1500,

    // Pause toggle persistence and keyboard shortcut (Alt+Shift+N).
    PAUSE_STORAGE_KEY: 'gemini_neon_high_paused',
    TOGGLE_HOTKEY: { altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyN' },

    // Set true for verbose console logging.
    DEBUG: false,
  };

  // Measured selectors from live gemini.google.com/app DOM and TRJwtb templates.
  const DEFAULT_SELECTORS = {
    modeSwitcher: 'bard-mode-switcher',
    modeButton: [
      'button[data-test-id="bard-mode-menu-button"]',
      'bard-mode-switcher button[aria-haspopup]',
      'button[aria-label*="mode picker" i]',
    ].join(', '),
    modeLabel: [
      '[data-test-id="logo-pill-label-container"]',
      '.logo-pill-label-container',
      '.input-area-switch-label',
    ].join(', '),
    modeMenu: [
      'gem-menu[data-test-id="gem-mode-menu"]',
      '[data-test-id="bard-mode-desktop-gem-menu"] [role="menu"]',
      '.cdk-overlay-pane [role="menu"]',
      '.cdk-overlay-pane [role="listbox"]',
      '[data-test-id="mobile-nested-mode-menu"]',
    ].join(', '),
    modeOption: [
      'gem-menu-item[role="menuitemradio"]',
      '[data-test-id^="bard-mode-option-"]',
      'button.bard-mode-list-button[role="menuitem"]',
      '[role="menuitemradio"]',
      '[role="option"]',
    ].join(', '),
    thinkingContainer: [
      'thinking-level-picker',
      '[data-test-id="thinking-level-container"]',
    ].join(', '),
    thinkingTrigger: [
      '[value="thinking_level"]',
      'gem-menu-item[value="thinking_level"]',
      '[data-test-id="thinking-level-container"] .thinking-level-header',
      'thinking-level-picker .thinking-level-header',
      '[role="menuitem"].thinking-level-header',
      'button[aria-label*="thinking" i]',
      '[role="menuitem"][aria-label*="thinking" i]',
    ].join(', '),
    thinkingCurrent: [
      '[data-test-id="thinking-level-current"]',
      '.thinking-level-current',
    ].join(', '),
    thinkingList: [
      '[data-test-id="thinking-level-list"]',
      'gem-menu[data-test-id="thinking-level-menu"]',
      '.cdk-overlay-pane [role="menu"]',
      '[role="listbox"]',
      '[role="radiogroup"]',
    ].join(', '),
    thinkingOption: [
      '[data-test-id="thinking-level-option"]',
      '[data-test-id="thinking-level-list"] [role="menuitem"]',
      '[data-test-id="thinking-level-list"] [role="menuitemradio"]',
      'gem-menu-item[role="menuitemradio"]',
      '[role="menuitemradio"]',
      '[role="menuitem"]',
      '[role="option"]',
      '[role="radio"]',
    ].join(', '),
  };

  const LOG_PREFIX = '[gemini-neon-high]';

  function log(...args) {
    if (CONFIG.DEBUG) console.log(LOG_PREFIX, ...args);
  }

  function warn(...args) {
    console.warn(LOG_PREFIX, ...args);
  }

  function sel(key) {
    return CONFIG.SELECTORS[key] || DEFAULT_SELECTORS[key];
  }

  function normalizeText(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function uniqueNonEmpty(list) {
    const out = [];
    const seen = new Set();
    for (const item of list) {
      const cleaned = normalizeText(item);
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        out.push(cleaned);
      }
    }
    return out;
  }

  const MODEL_TARGETS = uniqueNonEmpty([CONFIG.MODEL_LABEL, ...(CONFIG.MODEL_ALIASES || [])]);
  const LEVEL_TARGETS = uniqueNonEmpty([CONFIG.LEVEL_LABEL, ...(CONFIG.LEVEL_ALIASES || [])]);

  function matchesModelLabel(text) {
    const haystack = normalizeText(text).toLowerCase();
    if (!haystack) return false;
    return MODEL_TARGETS.some((target) => {
      const t = target.toLowerCase();
      if (haystack === t) return true;
      const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(t)}(?:$|[^a-z0-9])`, 'i');
      return re.test(haystack);
    });
  }

  function matchesLevelLabel(text) {
    const haystack = normalizeText(text).toLowerCase();
    if (!haystack) return false;
    return LEVEL_TARGETS.some((target) => {
      const t = target.toLowerCase();
      if (haystack === t) return true;
      // Avoid confusing "high" with "xhigh" or "extra high" unless explicitly requested.
      if (t === 'high' && /(?:^|[^a-z0-9])(xhigh|x-high|extra[\s-]+high)(?:$|[^a-z0-9])/i.test(haystack)) {
        return false;
      }
      const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(t)}(?:$|[^a-z0-9])`, 'i');
      return re.test(haystack);
    });
  }

  function extractPrimaryText(el) {
    if (!el) return '';
    const titleEl = el.querySelector(
      '[data-test-id="thinking-level-option-title"], .thinking-level-option-title, .label, .menu-text'
    );
    if (titleEl) {
      const t = normalizeText(titleEl.textContent);
      if (t) return t;
    }
    return normalizeText(el.innerText || el.textContent || el.getAttribute('aria-label') || '');
  }

  function extractFullText(el) {
    if (!el) return '';
    return normalizeText(
      [
        el.innerText || el.textContent || '',
        el.getAttribute('aria-label') || '',
        el.getAttribute('title') || '',
      ].join(' ')
    );
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0 || el.getClientRects().length > 0;
  }

  function isDisabled(el) {
    if (!el) return true;
    if (el.disabled === true) return true;
    if (el.getAttribute('aria-disabled') === 'true') return true;
    if (el.classList.contains('disabled') || el.classList.contains('mat-mdc-button-disabled')) return true;
    const inner = el.querySelector('gem-menu-item-content');
    if (inner && inner.classList.contains('disabled')) return true;
    return false;
  }

  function isSelected(el) {
    if (!el) return false;
    if (el.getAttribute('aria-checked') === 'true') return true;
    if (el.getAttribute('aria-selected') === 'true') return true;
    if (el.getAttribute('aria-current') === 'true') return true;
    if (el.classList.contains('selected') || el.classList.contains('is-selected')) return true;
    if (el.querySelector('[data-test-id="thinking-level-check"]')) return true;
    const checkIcon = el.querySelector('mat-icon[fonticon="check"], mat-icon[data-mat-icon-name="check"]');
    if (checkIcon) return true;
    return false;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitFor(predicate, timeoutMs = CONFIG.MENU_WAIT_MS, intervalMs = 40) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = predicate();
      if (value) return value;
      await sleep(intervalMs);
    }
    return predicate() || null;
  }

  function safeClick(el) {
    if (!el) return false;
    try {
      el.focus?.({ preventScroll: true });
    } catch (_) {
      // ignore focus errors
    }
    el.click();
    return true;
  }

  // --- Pause state storage (Tampermonkey GM_* with localStorage fallback) ---

  function readPaused() {
    try {
      if (typeof GM_getValue === 'function') {
        return Boolean(GM_getValue(CONFIG.PAUSE_STORAGE_KEY, false));
      }
    } catch (_) {
      // fall back to localStorage
    }
    try {
      return window.localStorage.getItem(CONFIG.PAUSE_STORAGE_KEY) === 'true';
    } catch (_) {
      return false;
    }
  }

  function writePaused(paused) {
    const boolVal = Boolean(paused);
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(CONFIG.PAUSE_STORAGE_KEY, boolVal);
      }
    } catch (_) {
      // ignore
    }
    try {
      window.localStorage.setItem(CONFIG.PAUSE_STORAGE_KEY, String(boolVal));
    } catch (_) {
      // ignore
    }
  }

  function showToast(message) {
    try {
      const existing = document.getElementById('gemini-neon-high-toast');
      if (existing) existing.remove();
      const toast = document.createElement('div');
      toast.id = 'gemini-neon-high-toast';
      toast.setAttribute('role', 'status');
      toast.textContent = message;
      Object.assign(toast.style, {
        position: 'fixed',
        bottom: '20px',
        right: '20px',
        zIndex: '2147483647',
        padding: '8px 14px',
        borderRadius: '8px',
        background: 'rgba(24, 24, 28, 0.92)',
        color: '#f5f5f7',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '13px',
        boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
        pointerEvents: 'none',
      });
      document.body?.appendChild(toast);
      setTimeout(() => toast.remove(), 2200);
    } catch (_) {
      // ignore toast errors
    }
  }

  // --- Optional client-storage fast-path ---

  function applyStorageOverrides() {
    if (!Array.isArray(CONFIG.STORAGE_OVERRIDES) || CONFIG.STORAGE_OVERRIDES.length === 0) {
      return false;
    }
    let changed = false;
    for (const entry of CONFIG.STORAGE_OVERRIDES) {
      if (!entry || !entry.key) continue;
      const store = entry.storage === 'sessionStorage' ? window.sessionStorage : window.localStorage;
      try {
        if (store.getItem(entry.key) !== String(entry.value)) {
          store.setItem(entry.key, String(entry.value));
          changed = true;
        }
      } catch (err) {
        warn('Failed to write storage override', entry.key, err);
      }
    }
    return changed;
  }

  // --- DOM readers and picker drivers ---

  function getModeButton() {
    const candidates = [...document.querySelectorAll(sel('modeButton'))];
    return candidates.find(isVisible) || candidates[0] || null;
  }

  function getActiveModelText() {
    const btn = getModeButton();
    if (!btn) return '';
    const labelEl = btn.querySelector(sel('modeLabel'));
    const labelText = normalizeText(labelEl ? labelEl.textContent : '');
    if (labelText) return labelText;
    const aria = normalizeText(btn.getAttribute('aria-label') || '');
    const m = aria.match(/currently\s+(.+)$/i);
    if (m) return normalizeText(m[1]);
    return normalizeText(btn.textContent || '');
  }

  function getOpenModeMenu(triggerBtn) {
    if (triggerBtn) {
      const controlsId = triggerBtn.getAttribute('aria-controls');
      if (controlsId) {
        const controlled = document.getElementById(controlsId);
        if (controlled && isVisible(controlled)) return controlled;
      }
    }
    const menus = [...document.querySelectorAll(sel('modeMenu'))];
    return menus.find(isVisible) || null;
  }

  async function ensureModeMenuOpen(triggerBtn) {
    let menu = getOpenModeMenu(triggerBtn);
    if (menu) return { menu, openedByUs: false };

    if (!triggerBtn || isDisabled(triggerBtn)) {
      return { menu: null, openedByUs: false };
    }
    safeClick(triggerBtn);
    menu = await waitFor(() => getOpenModeMenu(triggerBtn), CONFIG.MENU_WAIT_MS);
    return { menu, openedByUs: Boolean(menu) };
  }

  async function closeModeMenu(triggerBtn) {
    const menu = getOpenModeMenu(triggerBtn);
    if (!menu && triggerBtn?.getAttribute('aria-expanded') !== 'true') {
      return;
    }
    const shield = document.querySelector('.popover-click-shield, .cdk-overlay-backdrop');
    if (shield && isVisible(shield)) {
      safeClick(shield);
      await sleep(CONFIG.STEP_DELAY_MS);
    }
    if (getOpenModeMenu(triggerBtn) || triggerBtn?.getAttribute('aria-expanded') === 'true') {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      await sleep(CONFIG.STEP_DELAY_MS);
    }
    if (getOpenModeMenu(triggerBtn) && triggerBtn && triggerBtn.getAttribute('aria-expanded') === 'true') {
      safeClick(triggerBtn);
      await sleep(CONFIG.STEP_DELAY_MS);
    }
  }

  function findModeOption(menu) {
    if (!menu) return null;
    const options = [...menu.querySelectorAll(sel('modeOption'))];
    return options.find((opt) => matchesModelLabel(extractFullText(opt))) || null;
  }

  function findThinkingTrigger(root) {
    const searchRoots = [root, document].filter(Boolean);
    for (const scope of searchRoots) {
      const candidates = [...scope.querySelectorAll(sel('thinkingTrigger'))].filter(isVisible);
      const exact = candidates.find((el) => {
        if (el.getAttribute('value') === 'thinking_level') return true;
        if (el.classList.contains('thinking-level-header')) return true;
        return /thinking|thought|reasoning/i.test(extractFullText(el));
      });
      if (exact) return exact;
    }
    return null;
  }

  function findThinkingOptions(root, excludeTrigger) {
    const containers = [];
    // Prefer explicit thinking-level list or submenu menus over the outer mode menu.
    const explicitLists = [...document.querySelectorAll(sel('thinkingList'))].filter(isVisible);
    for (const list of explicitLists) {
      // Avoid mistaking the primary gem-mode-menu itself for the thinking submenu
      // unless it directly contains thinking-level-option items.
      if (
        list.getAttribute('data-test-id') === 'gem-mode-menu' &&
        !list.querySelector('[data-test-id="thinking-level-option"]')
      ) {
        continue;
      }
      containers.push(list);
    }
    if (root && !containers.includes(root)) {
      containers.push(root);
    }

    const seen = new Set();
    const options = [];
    for (const container of containers) {
      for (const el of container.querySelectorAll(sel('thinkingOption'))) {
        if (seen.has(el) || el === excludeTrigger || !isVisible(el)) continue;
        // Skip mode items (which have data-mode-id or bard-mode-option-*)
        if (el.hasAttribute('data-mode-id') || (el.getAttribute('data-test-id') || '').startsWith('bard-mode-option-')) {
          continue;
        }
        seen.add(el);
        options.push(el);
      }
    }
    return options;
  }

  function readCurrentThinkingLevel(scope) {
    const root = scope || document;
    // 1. Check <thinking-level-picker> current label
    const currentEl = root.querySelector(sel('thinkingCurrent')) || document.querySelector(sel('thinkingCurrent'));
    if (currentEl) {
      const text = normalizeText(currentEl.textContent);
      if (text) return text;
    }
    // 2. Check gem-menu thinking_level item sublabel
    const trigger = findThinkingTrigger(root);
    if (trigger) {
      const sub = trigger.querySelector('.sublabel, [data-test-id="thinking-level-current"]');
      if (sub) {
        const text = normalizeText(sub.textContent);
        if (text) return text;
      }
    }
    // 3. Check selected option inside visible thinking list
    const opts = findThinkingOptions(root, trigger);
    const activeOpt = opts.find(isSelected);
    if (activeOpt) {
      return extractPrimaryText(activeOpt);
    }
    return '';
  }

  async function ensureThinkingLevelHigh(modeBtn, openedMenu) {
    // Check if thinking picker is already rendered inside the open menu or document
    let menu = openedMenu || getOpenModeMenu(modeBtn);
    let openedByUs = false;

    if (!menu && !document.querySelector(sel('thinkingContainer')) && !findThinkingTrigger(document)) {
      const opened = await ensureModeMenuOpen(modeBtn);
      menu = opened.menu;
      openedByUs = opened.openedByUs;
    }

    const scope = menu || document;

    // Fast check: if current thinking level indicator already matches High, we're done.
    const currentBefore = readCurrentThinkingLevel(scope);
    if (currentBefore && matchesLevelLabel(currentBefore)) {
      log('Thinking level already matches target:', currentBefore);
      return { ok: true, changed: false, thoughtLevel: CONFIG.LEVEL_CANONICAL, openedByUs };
    }

    // Locate thinking trigger (submenu item in gem-menu OR header in thinking-level-picker)
    const trigger = findThinkingTrigger(scope);
    let options = findThinkingOptions(scope, trigger);
    let targetOpt = options.find((opt) => matchesLevelLabel(extractPrimaryText(opt)) || matchesLevelLabel(extractFullText(opt)));

    if (!targetOpt && trigger) {
      if (isDisabled(trigger)) {
        return { ok: false, blocked: true, reason: 'thinking-trigger-disabled', openedByUs };
      }
      log('Opening/expanding thinking level picker...');
      safeClick(trigger);
      // Some desktop submenus also respond to mouseenter/pointerenter
      trigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      targetOpt = await waitFor(() => {
        const currentOpts = findThinkingOptions(scope, trigger);
        return (
          currentOpts.find((opt) => matchesLevelLabel(extractPrimaryText(opt))) ||
          currentOpts.find((opt) => matchesLevelLabel(extractFullText(opt))) ||
          null
        );
      }, CONFIG.MENU_WAIT_MS);
    }

    if (!targetOpt) {
      return { ok: false, blocked: false, reason: 'thinking-option-not-found', openedByUs };
    }

    if (isSelected(targetOpt)) {
      log('Target thinking level option is already selected.');
      return { ok: true, changed: false, thoughtLevel: CONFIG.LEVEL_CANONICAL, openedByUs };
    }

    if (isDisabled(targetOpt)) {
      return { ok: false, blocked: true, reason: 'thinking-option-disabled', openedByUs };
    }

    log('Clicking thinking level option:', extractPrimaryText(targetOpt));
    safeClick(targetOpt);
    await sleep(CONFIG.STEP_DELAY_MS);

    return { ok: true, changed: true, thoughtLevel: CONFIG.LEVEL_CANONICAL, openedByUs };
  }

  // --- Main state machine ---

  const state = {
    paused: readPaused(),
    inFlight: false,
    generation: 0,
    route: window.location.pathname + window.location.search,
    activeModel: '',
    resolvedModel: null,
    resolvedThoughtLevel: null,
    settledKey: null,
    attemptsForKey: 0,
    lastAttemptKey: null,
    lastAttemptAt: 0,
    status: 'idle',
    lastError: null,
    lastRunAt: 0,
  };

  let debounceTimer = null;
  let rootObserver = null;
  let switcherObserver = null;
  let observedSwitcher = null;
  let menuCmdId = null;

  function currentTransitionKey() {
    return `${state.route}|${normalizeText(getActiveModelText()).toLowerCase()}`;
  }

  function resetAttempts(reason) {
    log('Resetting attempt budget:', reason);
    state.generation += 1;
    state.settledKey = null;
    state.attemptsForKey = 0;
    state.lastAttemptKey = null;
  }

  async function enforce({ force = false } = {}) {
    if (state.paused) {
      state.status = 'paused';
      return getStatus();
    }
    if (state.inFlight) {
      log('Enforce already in flight; skipping.');
      return getStatus();
    }

    const modeBtn = getModeButton();
    if (!modeBtn) {
      state.status = 'waiting-for-picker';
      return getStatus();
    }

    const key = currentTransitionKey();
    if (!force && state.settledKey === key) {
      return getStatus();
    }

    const now = Date.now();
    if (!force && state.lastAttemptKey === key) {
      if (state.attemptsForKey >= CONFIG.MAX_ATTEMPTS_PER_STATE) {
        log('Max attempts reached for state; holding until route/model change:', key);
        return getStatus();
      }
      if (now - state.lastAttemptAt < CONFIG.COOLDOWN_MS) {
        scheduleEnforce(CONFIG.COOLDOWN_MS - (now - state.lastAttemptAt));
        return getStatus();
      }
    } else {
      state.lastAttemptKey = key;
      state.attemptsForKey = 0;
    }

    const runGeneration = state.generation;
    state.inFlight = true;
    state.attemptsForKey += 1;
    state.lastAttemptAt = now;
    state.lastRunAt = now;
    state.lastError = null;
    state.status = 'running';

    let menuOpenedByUs = false;
    let openMenu = null;

    try {
      applyStorageOverrides();

      let activeText = getActiveModelText();
      state.activeModel = activeText;
      let onNeon = matchesModelLabel(activeText);

      // Step 1: Ensure Neon model if configured and not already active
      if (!onNeon) {
        if (!CONFIG.ENFORCE_MODEL) {
          log('Active model is not Neon and ENFORCE_MODEL=false; leaving alone:', activeText);
          state.resolvedModel = activeText || null;
          state.settledKey = key;
          state.status = 'skipped-non-neon';
          return getStatus();
        }

        const opened = await ensureModeMenuOpen(modeBtn);
        openMenu = opened.menu;
        menuOpenedByUs = menuOpenedByUs || opened.openedByUs;

        if (!openMenu) {
          state.status = 'menu-unavailable';
          state.lastError = 'mode-menu-did-not-open';
          return getStatus();
        }

        const neonOption = findModeOption(openMenu);
        if (!neonOption) {
          state.status = 'model-option-not-found';
          state.lastError = `Could not find mode option matching "${CONFIG.MODEL_LABEL}"`;
          warn(state.lastError);
          return getStatus();
        }

        if (isDisabled(neonOption)) {
          if (state.generation === runGeneration) {
            state.status = 'blocked-model-disabled';
            state.lastError = `Mode option "${CONFIG.MODEL_LABEL}" is disabled (signed out or quota-locked)`;
            state.settledKey = key; // Stop retrying until route/state changes
          }
          warn(`Mode option "${CONFIG.MODEL_LABEL}" is disabled (signed out or quota-locked)`);
          return getStatus();
        }

        if (!isSelected(neonOption)) {
          log('Selecting target model:', CONFIG.MODEL_LABEL);
          safeClick(neonOption);
          await sleep(CONFIG.STEP_DELAY_MS);
          // Wait briefly for button label or option state to reflect Neon
          await waitFor(
            () => matchesModelLabel(getActiveModelText()) || isSelected(neonOption),
            CONFIG.MENU_WAIT_MS
          );
        }

        activeText = getActiveModelText();
        state.activeModel = activeText;
        onNeon = matchesModelLabel(activeText) || isSelected(neonOption);
        if (!onNeon) {
          state.status = 'model-switch-unconfirmed';
          state.lastError = 'Clicked Neon option but active label did not update';
          return getStatus();
        }
      }

      state.resolvedModel = CONFIG.MODEL_LABEL;

      // Step 2: Ensure thinking level is High whenever Neon is active
      // Re-check whether menu stayed open or closed after selecting model
      openMenu = getOpenModeMenu(modeBtn);
      const thinkResult = await ensureThinkingLevelHigh(modeBtn, openMenu);
      menuOpenedByUs = menuOpenedByUs || Boolean(thinkResult.openedByUs);

      if (thinkResult.ok) {
        if (state.generation === runGeneration) {
          state.resolvedThoughtLevel = thinkResult.thoughtLevel;
          state.status = 'resolved';
          state.settledKey = currentTransitionKey();
          state.attemptsForKey = 0;
          log(`Resolved: model=${state.resolvedModel}, thought_level=${state.resolvedThoughtLevel}`);
        } else {
          log('State generation advanced mid-flight; leaving new transition unsettled.');
        }
      } else if (thinkResult.blocked) {
        if (state.generation === runGeneration) {
          state.status = `blocked-${thinkResult.reason}`;
          state.lastError = thinkResult.reason;
          state.settledKey = currentTransitionKey();
        }
        warn('Thinking level selection blocked:', thinkResult.reason);
      } else {
        state.status = thinkResult.reason || 'thinking-level-unresolved';
        state.lastError = thinkResult.reason || 'thinking-level-unresolved';
        warn('Thinking level selection did not resolve:', state.lastError);
      }
    } catch (err) {
      state.status = 'error';
      state.lastError = err && err.message ? err.message : String(err);
      warn('Unexpected error:', err);
    } finally {
      if (menuOpenedByUs) {
        await closeModeMenu(modeBtn);
      }
      state.inFlight = false;
    }

    return getStatus();
  }

  function scheduleEnforce(delayMs = CONFIG.DEBOUNCE_MS) {
    if (state.paused) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      enforce();
    }, delayMs);
  }

  // --- Scoped observers & SPA navigation hooks ---

  function attachSwitcherObserver() {
    const switcher = document.querySelector(sel('modeSwitcher')) || getModeButton()?.parentElement || null;
    if (!switcher || switcher === observedSwitcher) return;

    if (switcherObserver) {
      switcherObserver.disconnect();
    }
    observedSwitcher = switcher;
    let lastObservedModel = normalizeText(getActiveModelText()).toLowerCase();

    switcherObserver = new MutationObserver(() => {
      if (state.paused || state.inFlight) return;
      const nowModel = normalizeText(getActiveModelText()).toLowerCase();
      if (nowModel && nowModel !== lastObservedModel) {
        lastObservedModel = nowModel;
        log('Detected model switcher change:', nowModel);
        // When user switches into Neon, always allow enforcing High.
        if (matchesModelLabel(nowModel)) {
          resetAttempts('model-switched-to-neon');
          scheduleEnforce(CONFIG.DEBOUNCE_MS);
        }
      }
    });

    switcherObserver.observe(switcher, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-label', 'data-mode-id'],
    });
  }

  function startBootstrapObserver() {
    if (rootObserver) rootObserver.disconnect();
    rootObserver = new MutationObserver(() => {
      const btn = getModeButton();
      if (btn) {
        attachSwitcherObserver();
        if (!state.settledKey && !state.paused) {
          scheduleEnforce(CONFIG.DEBOUNCE_MS);
        }
        // Once the switcher is mounted, stop observing the whole document body
        // so chat keystrokes and streaming tokens never wake our observer.
        if (observedSwitcher && rootObserver) {
          rootObserver.disconnect();
          rootObserver = null;
        }
      }
    });

    if (document.body) {
      rootObserver.observe(document.body, { childList: true, subtree: true });
    }
  }

  function onRouteChange() {
    const nextRoute = window.location.pathname + window.location.search;
    if (nextRoute === state.route) return;
    log('SPA route change:', state.route, '->', nextRoute);
    state.route = nextRoute;
    resetAttempts('spa-route-change');
    // Re-check switcher mount in case Angular recreated the input area on navigation
    if (!observedSwitcher || !observedSwitcher.isConnected) {
      observedSwitcher = null;
      startBootstrapObserver();
    }
    scheduleEnforce(CONFIG.DEBOUNCE_MS);
  }

  function installNavigationHooks() {
    const origPushState = window.history.pushState;
    const origReplaceState = window.history.replaceState;

    if (typeof origPushState === 'function') {
      window.history.pushState = function (...args) {
        const result = origPushState.apply(this, args);
        onRouteChange();
        return result;
      };
    }
    if (typeof origReplaceState === 'function') {
      window.history.replaceState = function (...args) {
        const result = origReplaceState.apply(this, args);
        onRouteChange();
        return result;
      };
    }
    window.addEventListener('popstate', onRouteChange);
    window.addEventListener('hashchange', onRouteChange);
  }

  // --- Pause toggle & Tampermonkey menu commands ---

  function refreshMenuCommand() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    try {
      if (menuCmdId !== null && typeof GM_unregisterMenuCommand === 'function') {
        GM_unregisterMenuCommand(menuCmdId);
      }
      const label = state.paused
        ? 'Resume Gemini 4 Neon High'
        : 'Pause Gemini 4 Neon High';
      menuCmdId = GM_registerMenuCommand(label, () => togglePaused());
    } catch (_) {
      // ignore menu command errors
    }
  }

  function setPaused(paused, { notify = true } = {}) {
    state.paused = Boolean(paused);
    writePaused(state.paused);
    refreshMenuCommand();
    if (state.paused) {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      state.status = 'paused';
      if (notify) showToast('Gemini 4 Neon High: Paused');
    } else {
      resetAttempts('resumed');
      if (notify) showToast('Gemini 4 Neon High: Active');
      scheduleEnforce(100);
    }
    return state.paused;
  }

  function togglePaused() {
    return setPaused(!state.paused);
  }

  function onKeydown(ev) {
    const hk = CONFIG.TOGGLE_HOTKEY;
    if (!hk) return;
    if (
      ev.code === hk.code &&
      Boolean(ev.altKey) === Boolean(hk.altKey) &&
      Boolean(ev.shiftKey) === Boolean(hk.shiftKey) &&
      Boolean(ev.ctrlKey) === Boolean(hk.ctrlKey) &&
      Boolean(ev.metaKey) === Boolean(hk.metaKey)
    ) {
      ev.preventDefault();
      togglePaused();
    }
  }

  function getStatus() {
    return {
      model: state.resolvedModel,
      thought_level: state.resolvedThoughtLevel,
      activeModelText: getActiveModelText(),
      paused: state.paused,
      status: state.status,
      attempts: state.attemptsForKey,
      lastError: state.lastError,
      lastRunAt: state.lastRunAt,
      route: state.route,
    };
  }

  function init() {
    installNavigationHooks();
    window.addEventListener('keydown', onKeydown);
    refreshMenuCommand();

    if (typeof GM_registerMenuCommand === 'function') {
      try {
        GM_registerMenuCommand('Run Gemini 4 Neon High now', () => {
          resetAttempts('manual-menu-run');
          enforce({ force: true });
        });
      } catch (_) {
        // ignore
      }
    }

    attachSwitcherObserver();
    if (!observedSwitcher) {
      startBootstrapObserver();
    }
    if (!state.paused) {
      scheduleEnforce(150);
    }
  }

  // Public control & test handle on window (no secrets, safe for console or harness).
  const api = {
    version: '0.1.0',
    config: CONFIG,
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    toggle: () => togglePaused(),
    isPaused: () => state.paused,
    runNow: () => {
      resetAttempts('manual-run');
      return enforce({ force: true });
    },
    getState: () => getStatus(),
    destroy: () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (rootObserver) rootObserver.disconnect();
      if (switcherObserver) switcherObserver.disconnect();
      window.removeEventListener('keydown', onKeydown);
      window.removeEventListener('popstate', onRouteChange);
      window.removeEventListener('hashchange', onRouteChange);
    },
  };

  if (typeof window !== 'undefined') {
    window.__geminiNeonHigh = api;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
      init();
    }
  }
})();
