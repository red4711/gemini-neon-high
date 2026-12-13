/**
 * discover.js — Standalone DevTools console snippet for https://gemini.google.com
 *
 * Purpose:
 *   Dumps the live Gemini model & thinking-level picker's DOM structure,
 *   accessible labels/roles, and client-readable storage keys that look like
 *   persisted model or thinking state. Use this to re-tune CONFIG.SELECTORS or
 *   label aliases in gemini-neon-high.user.js after a Google UI change.
 *
 * Safety:
 *   - Runs completely standalone (no dependency on the userscript).
 *   - Never dumps auth/cookie/account values; redacts sensitive patterns.
 *
 * Usage:
 *   1. Open https://gemini.google.com/app in Chrome/Edge/Firefox.
 *   2. Open DevTools Console (F12 -> Console).
 *   3. Paste this entire file and press Enter.
 *   4. Inspect the printed JSON (also copied to clipboard if DevTools copy() exists).
 */

(async function discoverGeminiPicker(options) {
  'use strict';

  const opts = options || {};
  const OPEN_MENU_IF_CLOSED = opts.openMenuIfClosed !== false;
  const RESTORE_CLOSED_STATE = opts.restoreClosedState !== false;
  const WAIT_MS = Number(opts.waitMs || 700);

  const STATE_KEY_RE = /(mode|model|think|thought|effort|neon|hydrogen|carbon|bard|gem|brd_|pref|routing|variant)/i;
  const SENSITIVE_RE = /(secret|credential|auth|cookie|session|email|passwd|password|jwt|bearer|hsid|ssid|apisid|sapisid|compass|oauth|refresh)/i;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function cleanText(str, maxLen = 160) {
    return String(str || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0 || el.getClientRects().length > 0;
  }

  function suggestSelector(el) {
    if (!el) return null;
    const tag = el.tagName.toLowerCase();
    const testId = el.getAttribute('data-test-id') || el.getAttribute('data-testid');
    if (testId) return `${tag}[data-test-id="${testId}"]`;
    const val = el.getAttribute('value');
    if (val) return `${tag}[value="${val}"]`;
    const role = el.getAttribute('role');
    const aria = el.getAttribute('aria-label');
    if (role && aria) return `${tag}[role="${role}"][aria-label="${aria}"]`;
    if (aria) return `${tag}[aria-label="${aria}"]`;
    if (role) return `${tag}[role="${role}"]`;
    return tag;
  }

  function summarizeElement(el) {
    if (!el) return null;
    const labelEl = el.querySelector('.label, [data-test-id="thinking-level-option-title"], [data-test-id="logo-pill-label-container"]');
    const subEl = el.querySelector('.sublabel, .thinking-level-option-description, [data-test-id="thinking-level-current"]');
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      role: el.getAttribute('role'),
      ariaLabel: el.getAttribute('aria-label'),
      ariaExpanded: el.getAttribute('aria-expanded'),
      ariaHaspopup: el.getAttribute('aria-haspopup'),
      ariaControls: el.getAttribute('aria-controls'),
      ariaChecked: el.getAttribute('aria-checked'),
      ariaSelected: el.getAttribute('aria-selected'),
      ariaCurrent: el.getAttribute('aria-current'),
      ariaDisabled: el.getAttribute('aria-disabled'),
      dataTestId: el.getAttribute('data-test-id') || el.getAttribute('data-testid'),
      dataModeId: el.getAttribute('data-mode-id'),
      value: el.getAttribute('value'),
      classes: typeof el.className === 'string' ? cleanText(el.className, 160) : '',
      visible: isVisible(el),
      label: labelEl ? cleanText(labelEl.textContent, 100) : null,
      sublabel: subEl ? cleanText(subEl.textContent, 100) : null,
      text: cleanText(el.innerText || el.textContent, 140),
      suggestedSelector: suggestSelector(el),
    };
  }

  function sanitizePreview(key, rawValue) {
    if (SENSITIVE_RE.test(String(key))) {
      return '<redacted: sensitive key name>';
    }
    const str = String(rawValue == null ? '' : rawValue);
    if (SENSITIVE_RE.test(str) || /@/.test(str)) {
      return `<redacted: value matched sensitive pattern (len=${str.length})>`;
    }
    return cleanText(str, 180);
  }

  function scanWebStorage(store, name) {
    const matched = [];
    let totalKeys = 0;
    try {
      totalKeys = store.length;
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        const val = store.getItem(key);
        if (STATE_KEY_RE.test(key) || STATE_KEY_RE.test(String(val || '').slice(0, 200))) {
          matched.push({
            key,
            preview: sanitizePreview(key, val),
            length: val ? val.length : 0,
          });
        }
      }
    } catch (err) {
      return { name, error: String(err) };
    }
    return { name, totalKeys, matchedCount: matched.length, matched };
  }

  async function scanIndexedDB() {
    if (!window.indexedDB || typeof window.indexedDB.databases !== 'function') {
      return { supported: false, databases: [] };
    }
    try {
      const dbs = await window.indexedDB.databases();
      const results = [];
      for (const info of dbs) {
        if (!info || !info.name) continue;
        const entry = {
          name: info.name,
          version: info.version,
          matchesFilter: STATE_KEY_RE.test(info.name),
          objectStores: [],
        };
        try {
          const storeNames = await new Promise((resolve) => {
            const req = window.indexedDB.open(info.name);
            req.onsuccess = () => {
              const db = req.result;
              const names = [...db.objectStoreNames];
              db.close();
              resolve(names);
            };
            req.onerror = () => resolve([]);
            req.onblocked = () => resolve([]);
          });
          entry.objectStores = storeNames;
          if (storeNames.some((s) => STATE_KEY_RE.test(s))) {
            entry.matchesFilter = true;
          }
        } catch (_) {
          // ignore per-DB open errors
        }
        results.push(entry);
      }
      return { supported: true, databases: results };
    } catch (err) {
      return { supported: true, error: String(err), databases: [] };
    }
  }

  function scanCookieNames() {
    // Names ONLY — never read or print cookie values.
    try {
      const names = document.cookie
        .split(';')
        .map((part) => part.trim().split('=')[0])
        .filter(Boolean);
      return {
        totalClientReadable: names.length,
        matchingNames: names.filter((n) => STATE_KEY_RE.test(n) && !SENSITIVE_RE.test(n)),
      };
    } catch (err) {
      return { error: String(err) };
    }
  }

  function collectDomSnapshot() {
    const modeSwitchers = [
      ...document.querySelectorAll(
        'bard-mode-switcher, [data-test-id="bard-mode-menu-button"], button[aria-label*="mode picker" i]'
      ),
    ].map(summarizeElement);

    const openMenus = [
      ...document.querySelectorAll(
        'gem-menu[data-test-id="gem-mode-menu"], [data-test-id="bard-mode-desktop-gem-menu"], .cdk-overlay-pane [role="menu"], .cdk-overlay-pane [role="listbox"], [data-test-id="mobile-nested-mode-menu"]'
      ),
    ]
      .filter(isVisible)
      .map(summarizeElement);

    const menuItems = [
      ...document.querySelectorAll(
        '.cdk-overlay-pane gem-menu-item, .cdk-overlay-pane [role="menuitemradio"], .cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane [role="option"], [data-test-id^="bard-mode-option-"]'
      ),
    ]
      .filter(isVisible)
      .map(summarizeElement);

    const thinkingNodes = [
      ...document.querySelectorAll(
        'thinking-level-picker, [data-test-id*="thinking" i], [value="thinking_level"], [class*="thinking-level" i], [aria-label*="thinking" i]'
      ),
    ].map(summarizeElement);

    const customElements = [
      ...new Set(
        [...document.querySelectorAll('*')]
          .map((e) => e.tagName.toLowerCase())
          .filter((t) => t.includes('-') && /(mode|model|think|gem-menu|bard-mode|popover)/i.test(t))
      ),
    ].sort();

    return { modeSwitchers, openMenus, menuItems, thinkingNodes, customElements };
  }

  const triggerBtn =
    document.querySelector('button[data-test-id="bard-mode-menu-button"]') ||
    document.querySelector('bard-mode-switcher button[aria-haspopup]') ||
    document.querySelector('button[aria-label*="mode picker" i]');

  const beforeOpen = collectDomSnapshot();
  let openedDuringProbe = false;
  let afterOpen = null;
  let afterThinkingExpand = null;

  if (OPEN_MENU_IF_CLOSED && triggerBtn && triggerBtn.getAttribute('aria-expanded') !== 'true') {
    triggerBtn.click();
    openedDuringProbe = true;
    await sleep(WAIT_MS);
    afterOpen = collectDomSnapshot();

    // If a thinking-level submenu/expander is visible, expand it too so its options are captured.
    const thinkingTrigger =
      document.querySelector('[value="thinking_level"]') ||
      document.querySelector('.thinking-level-header[role="menuitem"]');
    if (thinkingTrigger && isVisible(thinkingTrigger)) {
      thinkingTrigger.click();
      thinkingTrigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await sleep(WAIT_MS);
      afterThinkingExpand = collectDomSnapshot();
    }

    if (RESTORE_CLOSED_STATE) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      await sleep(150);
      if (triggerBtn.getAttribute('aria-expanded') === 'true') {
        triggerBtn.click();
      }
    }
  }

  const activeSnap = afterThinkingExpand || afterOpen || beforeOpen;
  const suggestedConfigSelectors = {
    modeButton: triggerBtn ? suggestSelector(triggerBtn) : null,
    modeMenu: activeSnap.openMenus[0]?.suggestedSelector || null,
    thinkingTrigger:
      activeSnap.thinkingNodes.find((n) => n.value === 'thinking_level' || /header/i.test(n.classes))
        ?.suggestedSelector || null,
  };

  const report = {
    meta: {
      url: window.location.origin + window.location.pathname,
      title: document.title,
      capturedAt: new Date().toISOString(),
    },
    dom: {
      beforeOpen,
      afterOpen,
      afterThinkingExpand,
    },
    storage: {
      localStorage: scanWebStorage(window.localStorage, 'localStorage'),
      sessionStorage: scanWebStorage(window.sessionStorage, 'sessionStorage'),
      indexedDB: await scanIndexedDB(),
      cookies: scanCookieNames(),
    },
    suggestedConfigSelectors,
  };

  const json = JSON.stringify(report, null, 2);
  console.log('[gemini-neon-high discover.js] Report:\n', json);
  if (typeof window.copy === 'function') {
    try {
      window.copy(json);
      console.log('[gemini-neon-high discover.js] Report copied to clipboard via DevTools copy().');
    } catch (_) {
      // ignore
    }
  }

  return report;
})();
