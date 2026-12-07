import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
  getFirestore,
  doc,
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  setDoc,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';

export { doc, collection, getDocs, addDoc, updateDoc, deleteDoc, onSnapshot, setDoc };

// =======================================================================
// FIREBASE CONFIG (stow-cart-tracker)
// =======================================================================
const firebaseConfig = {
  apiKey: "AIzaSyArPp22reTZHMaftiXIJuZ6OAQqWnGeMpc",
  authDomain: "stow-cart-tracker.firebaseapp.com",
  projectId: "stow-cart-tracker",
  storageBucket: "stow-cart-tracker.firebasestorage.app",
  messagingSenderId: "261343958739",
  appId: "1:261343958739:web:8c4225889ac5b283942626"
};

export const isFirebaseConfigured = Boolean(firebaseConfig.apiKey) && firebaseConfig.apiKey !== 'YOUR_API_KEY';
export let db = null;

// =======================================================================
// SHARED CONSTANTS & PAGE REGISTRY
// =======================================================================
const ACTIVE_TAB_STORAGE_KEY = 'safety_champion_active_tab_v1';
const LEGACY_STORAGE_KEY = 'safety_champion_stow_cart_tracker_v1';
const ASSOCIATES_STORAGE_KEY = 'safety_champion_associates_v1';
const BADGES_STORAGE_KEY = 'safety_champion_badges_v1';
const THEME_STORAGE_KEY = 'safety_champion_theme_v1';

export const CLUSTERS = [
  { id: 'G', racks: 32, required: true },
  { id: 'E', racks: 32, required: true },
  { id: 'D', racks: 28, required: true },
  { id: 'C', racks: 28, required: true },
  { id: 'B', racks: 28, required: false },
  { id: 'A', racks: 26, required: false },
];

CLUSTERS.forEach((cluster) => {
  cluster.aisles = [];
  for (let r = 1; r <= cluster.racks; r += 2) {
    const pairLabel = `${r}/${r + 1}`;
    cluster.aisles.push({
      key: `${cluster.id}-${r}-${r + 1}`,
      clusterId: cluster.id,
      label: `${cluster.id}-${pairLabel}`,
      pairLabel,
      required: cluster.required,
    });
  }
});

const PAGES = {
  'tab-stow': {
    html: './pages/stow.html',
    js: './js/stow.js',
    badgeId: 'tab-badge-stow',
    subtitle: 'Stow Cart & Jiffy Bin Audit (Clusters G → A)',
  },
  'tab-audit': {
    html: './pages/audit.html',
    js: './js/audit.js',
    badgeId: 'tab-badge-audit',
    subtitle: 'End-of-Stow Aisle Cleanliness & Bag Zipping Audit',
  },
  'tab-shoutouts': {
    html: './pages/shoutouts.html',
    js: './js/shoutouts.js',
    badgeId: 'tab-badge-shoutouts',
    subtitle: 'Positive Safety Recognition & WHS Engagements',
  },
  'tab-ppe': {
    html: './pages/ppe.html',
    js: './js/ppe.js',
    badgeId: 'tab-badge-ppe',
    subtitle: 'Cold Weather & Rain Jacket Inventory & Follow-Ups',
  },
  'tab-associates': {
    html: './pages/associates.html',
    js: './js/associates.js',
    badgeId: 'tab-badge-associates',
    subtitle: 'Associate Names & Login IDs Directory',
  },
  'tab-warnings': {
    html: './pages/warnings.html',
    js: './js/warnings.js',
    badgeId: 'tab-badge-warnings',
    subtitle: 'Safety Infractions & 14-Day Warning Tracker',
  },
};

const VALID_HUB_TABS = Object.keys(PAGES);

// =======================================================================
// SHARED SHELL DOM REFERENCES
// =======================================================================
const elConfigBanner = document.getElementById('config-banner');
const elBtnDismissBanner = document.getElementById('btn-dismiss-banner');
const elSyncStatusPill = document.getElementById('sync-status-pill');
const elSyncStatusDot = document.getElementById('sync-status-dot');
const elSyncStatusText = document.getElementById('sync-status-text');
const elHubSubtitle = document.getElementById('hub-subtitle');
const elPageContainer = document.getElementById('page-container');

const elBtnMenuToggle = document.getElementById('btn-menu-toggle');
const elBtnMenuClose = document.getElementById('btn-menu-close');
const elHubMenuOverlay = document.getElementById('hub-menu-overlay');
const elHubMenuBackdrop = document.getElementById('hub-menu-backdrop');
const elHubMenuDrawer = document.getElementById('hub-menu-drawer');

const elBtnThemeToggle = document.getElementById('btn-theme-toggle');
const elThemeIconMoon = document.getElementById('theme-icon-moon');
const elThemeIconSun = document.getElementById('theme-icon-sun');
const elThemeStatusLabel = document.getElementById('theme-status-label');
const elThemeToggleTrack = document.getElementById('theme-toggle-track');
const elThemeToggleThumb = document.getElementById('theme-toggle-thumb');

const elSummaryModal = document.getElementById('summary-modal');
const elSummaryTextarea = document.getElementById('summary-textarea');
const elBtnSelectSummary = document.getElementById('btn-select-summary');
const elBtnCloseSummary = document.getElementById('btn-close-summary');
const elBtnCloseSummaryX = document.getElementById('btn-close-summary-x');

const elToast = document.getElementById('toast');
const elToastMessage = document.getElementById('toast-message');
const elToastUndo = document.getElementById('toast-undo');

// =======================================================================
// SHARED UTILITIES (Dates, Escaping, Clipboard, Toast, Summary Modal)
// =======================================================================
export function getShiftDateKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimeout = null;
let currentUndoHandler = null;

/**
 * Displays a temporary bottom toast notification (4s). When allowUndo is true
 * and an onUndo callback is provided, shows an Undo button bound to that callback.
 */
export function showToast(message, allowUndo = false, onUndo = null) {
  if (toastTimeout) clearTimeout(toastTimeout);
  currentUndoHandler = allowUndo && typeof onUndo === 'function' ? onUndo : null;
  elToastMessage.textContent = message;
  elToastUndo.classList.toggle('hidden', !currentUndoHandler);
  elToast.classList.remove('hidden');
  elToast.classList.add('flex');
  toastTimeout = setTimeout(() => {
    elToast.classList.add('hidden');
    elToast.classList.remove('flex');
    currentUndoHandler = null;
  }, 4000);
}

elToastUndo.addEventListener('click', () => {
  if (currentUndoHandler) {
    const fn = currentUndoHandler;
    currentUndoHandler = null;
    fn();
  }
});

/**
 * Copies text using the async Clipboard API when in a secure context,
 * falling back to a hidden textarea + execCommand for older/non-HTTPS browsers.
 */
export async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {}
  }
  try {
    const temp = document.createElement('textarea');
    temp.value = text;
    temp.setAttribute('readonly', '');
    temp.style.position = 'fixed';
    temp.style.left = '-9999px';
    document.body.appendChild(temp);
    temp.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(temp);
    return ok;
  } catch (err) {
    return false;
  }
}

export function openSummaryModal(text) {
  elSummaryTextarea.value = text;
  elSummaryModal.classList.remove('hidden');
  elSummaryModal.classList.add('flex');
  setTimeout(() => {
    elSummaryTextarea.focus();
    elSummaryTextarea.select();
  }, 40);
}

export function closeSummaryModal() {
  elSummaryModal.classList.add('hidden');
  elSummaryModal.classList.remove('flex');
}

elBtnSelectSummary.addEventListener('click', () => {
  elSummaryTextarea.focus();
  elSummaryTextarea.select();
});
elBtnCloseSummary.addEventListener('click', closeSummaryModal);
elBtnCloseSummaryX.addEventListener('click', closeSummaryModal);
elBtnDismissBanner.addEventListener('click', () => elConfigBanner.classList.add('hidden'));

// =======================================================================
// CLOUD SYNC STATUS PILL
// =======================================================================
let pendingWrites = 0;

export function setSyncStatus(mode, tooltip = '') {
  const styles = {
    saved: { pill: 'bg-emerald-50 text-emerald-800 border-emerald-200', dot: 'bg-emerald-500', text: 'Cloud Saved' },
    saving: { pill: 'bg-blue-50 text-blue-800 border-blue-200', dot: 'bg-blue-500 animate-pulse', text: 'Saving...' },
    config: { pill: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500', text: 'Config Needed' },
    error: { pill: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-500', text: 'Sync Error' },
  };
  const cfg = styles[mode] || styles.config;
  elSyncStatusPill.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${cfg.pill}`;
  elSyncStatusDot.className = `w-1.5 h-1.5 rounded-full ${cfg.dot}`;
  elSyncStatusText.textContent = cfg.text;
  if (tooltip) elSyncStatusPill.setAttribute('title', tooltip);
}

/**
 * Tracks in-flight Firestore writes via pendingWrites so the header status pill
 * only returns to "Cloud Saved" once all concurrent writes finish.
 */
export function beginCloudWrite(label = 'Saving to Firestore...') {
  pendingWrites++;
  setSyncStatus('saving', label);
}

export function endCloudWrite(ok = true, tooltip = 'Synced with Firestore') {
  pendingWrites = Math.max(0, pendingWrites - 1);
  if (!ok) {
    setSyncStatus('error', tooltip);
  } else if (pendingWrites === 0) {
    setSyncStatus('saved', tooltip);
  }
}

export function getPendingWrites() {
  return pendingWrites;
}

// =======================================================================
// MENU BADGES (Live + Cached Across Refreshes)
// =======================================================================
let cachedBadges = {};
try {
  const raw = localStorage.getItem(BADGES_STORAGE_KEY);
  if (raw) cachedBadges = JSON.parse(raw) || {};
} catch (err) {}

/**
 * Updates a hamburger menu item's badge and caches its latest value/style in
 * localStorage so badges stay populated before lazy-loaded pages are opened.
 */
export function updateMenuBadge(tabId, text, className = null) {
  const cfg = PAGES[tabId];
  if (!cfg) return;
  const el = document.getElementById(cfg.badgeId);
  if (!el) return;
  el.textContent = String(text);
  if (className) el.className = className;
  cachedBadges[tabId] = { text: String(text), className: className || el.className };
  try {
    localStorage.setItem(BADGES_STORAGE_KEY, JSON.stringify(cachedBadges));
  } catch (err) {}
}

function hydrateCachedBadges() {
  Object.entries(cachedBadges).forEach(([tabId, data]) => {
    if (!data || !PAGES[tabId]) return;
    const el = document.getElementById(PAGES[tabId].badgeId);
    if (!el) return;
    if (data.text !== undefined) el.textContent = data.text;
    if (data.className) el.className = data.className;
  });
}

// =======================================================================
// SHARED ASSOCIATE DIRECTORY STORE & QUICK-SEARCH AUTOCOMPLETE
// (Shared across Shoutouts, Jacket PPE, Safety Warnings & Associates)
// =======================================================================
let associatesList = [];
let associatesColRef = null;
let associatesCloudEnabled = false;
const associateListeners = new Set();

function sortAssociatesList(list) {
  return [...list].sort((a, b) => {
    const ka = (a.name || a.login || '').toLowerCase();
    const kb = (b.name || b.login || '').toLowerCase();
    return ka.localeCompare(kb);
  });
}

function notifyAssociateListeners() {
  updateMenuBadge(
    'tab-associates',
    associatesList.length,
    'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700 shrink-0'
  );
  associateListeners.forEach((fn) => {
    try { fn(associatesList); } catch (err) {}
  });
}

function loadLocalAssociates() {
  try {
    const raw = localStorage.getItem(ASSOCIATES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) associatesList = sortAssociatesList(parsed);
    }
  } catch (err) {}
  notifyAssociateListeners();
}

function saveLocalAssociates() {
  try {
    localStorage.setItem(ASSOCIATES_STORAGE_KEY, JSON.stringify(associatesList));
  } catch (err) {}
}

export function getAssociates() {
  return associatesList;
}

export function subscribeAssociates(fn) {
  associateListeners.add(fn);
  return () => associateListeners.delete(fn);
}

export function formatAssociateLabel(assoc) {
  const name = (assoc && assoc.name ? assoc.name : '').trim();
  const login = (assoc && assoc.login ? assoc.login : '').trim();
  if (name && login) return `${name} (${login})`;
  return name || login;
}

export function isAssociateIncomplete(assoc) {
  const hasName = Boolean(assoc && assoc.name && assoc.name.trim());
  const hasLogin = Boolean(assoc && assoc.login && assoc.login.trim());
  return !hasName || !hasLogin;
}

export function getAssociateMissingLabel(assoc) {
  const hasName = Boolean(assoc && assoc.name && assoc.name.trim());
  const hasLogin = Boolean(assoc && assoc.login && assoc.login.trim());
  if (!hasName && !hasLogin) return 'Name & ID';
  if (!hasName) return 'Name';
  if (!hasLogin) return 'ID';
  return '';
}

/**
 * Splits freeform associate input into { name, login }:
 * "Name (login)" -> both fields, multi-word text -> name, single token -> login/ID.
 */
export function parseAssociateInput(raw) {
  const clean = (raw || '').trim();
  if (!clean) return { name: '', login: '' };
  const parenMatch = clean.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (parenMatch) return { name: parenMatch[1].trim(), login: parenMatch[2].trim() };
  if (/\s/.test(clean)) return { name: clean, login: '' };
  return { name: '', login: clean };
}

/**
 * Matches raw user input against the Associate Directory case-insensitively
 * across full display label, login/ID, or name to prevent duplicate entries.
 */
export function findAssociateMatch(raw) {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return null;
  const parsed = parseAssociateInput(raw);
  const pName = parsed.name.toLowerCase();
  const pLogin = parsed.login.toLowerCase();

  return associatesList.find((a) => {
    const aName = (a.name || '').trim().toLowerCase();
    const aLogin = (a.login || '').trim().toLowerCase();
    const aLabel = formatAssociateLabel(a).toLowerCase();
    if (clean === aLabel) return true;
    if (aLogin && (clean === aLogin || (pLogin && pLogin === aLogin))) return true;
    if (aName && (clean === aName || (pName && !pLogin && pName === aName))) return true;
    return false;
  }) || null;
}

/**
 * Saves a new associate to Firestore when cloud sync is enabled; falls back to
 * a local-* ID in localStorage if offline or blocked by Firestore security rules.
 */
export async function createAssociateRecord({ name = '', login = '' }) {
  const now = new Date().toISOString();
  const entry = { name: name.trim(), login: login.trim(), createdAt: now, updatedAt: now };

  if (associatesColRef && associatesCloudEnabled) {
    try {
      const docRef = await addDoc(associatesColRef, entry);
      const created = { id: docRef.id, ...entry };
      if (!associatesList.some((a) => a.id === created.id)) {
        associatesList = sortAssociatesList([...associatesList, created]);
        saveLocalAssociates();
        notifyAssociateListeners();
      }
      return created;
    } catch (err) {
      console.warn('Could not save associate to Firestore, saving locally instead:', err);
      associatesCloudEnabled = false;
    }
  }

  const created = { id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ...entry };
  associatesList = sortAssociatesList([...associatesList, created]);
  saveLocalAssociates();
  notifyAssociateListeners();
  return created;
}

export async function updateAssociateRecord(id, { name = '', login = '' }) {
  const updatedFields = { name: name.trim(), login: login.trim(), updatedAt: new Date().toISOString() };
  if (db && associatesColRef && associatesCloudEnabled && !String(id).startsWith('local-')) {
    try {
      await updateDoc(doc(db, 'associates', id), updatedFields);
    } catch (err) {
      console.warn('Could not update associate in Firestore, updating locally:', err);
      associatesCloudEnabled = false;
    }
  }
  associatesList = sortAssociatesList(
    associatesList.map((a) => (a.id === id ? { ...a, ...updatedFields } : a))
  );
  saveLocalAssociates();
  notifyAssociateListeners();
}

export async function deleteAssociateRecord(id) {
  if (db && associatesColRef && associatesCloudEnabled && !String(id).startsWith('local-')) {
    try {
      await deleteDoc(doc(db, 'associates', id));
    } catch (err) {
      console.warn('Could not delete associate from Firestore, removing locally:', err);
      associatesCloudEnabled = false;
    }
  }
  associatesList = associatesList.filter((a) => a.id !== id);
  saveLocalAssociates();
  notifyAssociateListeners();
}

/**
 * Resolves input against the Associate Directory; if no match exists, parses
 * and inserts a new directory record automatically and returns its canonical label.
 */
export async function ensureAssociateInDirectory(rawInput) {
  const clean = (rawInput || '').trim();
  if (!clean) return { label: '', associate: null, added: false };
  const existing = findAssociateMatch(clean);
  if (existing) return { label: formatAssociateLabel(existing), associate: existing, added: false };
  const parsed = parseAssociateInput(clean);
  const created = await createAssociateRecord(parsed);
  return { label: formatAssociateLabel(created), associate: created, added: true };
}

/**
 * Attaches a live searchable dropdown to an associate input field. Filters the
 * directory by name or login, supports keyboard navigation (Arrows/Enter/Esc),
 * and previews when an unrecognized input will be auto-added on submit.
 */
export function setupAssociateAutocomplete(inputEl, dropdownEl, onSelect) {
  let highlightedIndex = -1;
  let currentMatches = [];

  function hideDropdown() {
    dropdownEl.classList.add('hidden');
    highlightedIndex = -1;
  }

  function selectValue(val) {
    inputEl.value = val;
    hideDropdown();
    if (onSelect) onSelect(val);
  }

  function renderDropdown() {
    const raw = inputEl.value.trim();
    const query = raw.toLowerCase();

    currentMatches = associatesList.filter((a) => {
      if (!query) return true;
      const name = (a.name || '').toLowerCase();
      const login = (a.login || '').toLowerCase();
      const label = formatAssociateLabel(a).toLowerCase();
      return name.includes(query) || login.includes(query) || label.includes(query);
    }).slice(0, 8);

    const exactMatch = raw ? findAssociateMatch(raw) : null;
    if (currentMatches.length === 0 && !raw) {
      hideDropdown();
      return;
    }

    highlightedIndex = -1;
    let html = currentMatches.map((a, idx) => {
      const label = formatAssociateLabel(a);
      const primary = a.name || a.login;
      const badge = a.login
        ? `<span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 font-mono shrink-0">@${escapeHtml(a.login)}</span>`
        : '';
      const missingPill = isAssociateIncomplete(a)
        ? `<span class="px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300 shrink-0">Needs ${escapeHtml(getAssociateMissingLabel(a))}</span>`
        : '';
      return `
        <button type="button" data-ac-idx="${idx}" data-ac-val="${escapeHtml(label)}" class="ac-option w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-bold text-slate-800 hover:bg-slate-100 transition">
          <span class="truncate">${escapeHtml(primary)}</span>
          <span class="flex items-center gap-1.5 shrink-0">${badge}${missingPill}</span>
        </button>
      `;
    }).join('');

    if (raw && !exactMatch) {
      html += `
        <div class="px-3.5 py-2 bg-amber-50/80 text-[11px] font-semibold text-amber-900 flex items-center gap-1.5">
          <span class="inline-block w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span>
          <span class="truncate">New entry: <strong>${escapeHtml(raw)}</strong> will be added to Associates</span>
        </div>
      `;
    }

    dropdownEl.innerHTML = html;
    dropdownEl.classList.remove('hidden');
  }

  function updateHighlight() {
    dropdownEl.querySelectorAll('.ac-option').forEach((opt, idx) => {
      opt.classList.toggle('bg-slate-100', idx === highlightedIndex);
    });
  }

  inputEl.addEventListener('focus', renderDropdown);
  inputEl.addEventListener('input', renderDropdown);

  inputEl.addEventListener('keydown', (e) => {
    if (dropdownEl.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown' && currentMatches.length > 0) {
      e.preventDefault();
      highlightedIndex = (highlightedIndex + 1) % currentMatches.length;
      updateHighlight();
    } else if (e.key === 'ArrowUp' && currentMatches.length > 0) {
      e.preventDefault();
      highlightedIndex = (highlightedIndex - 1 + currentMatches.length) % currentMatches.length;
      updateHighlight();
    } else if (e.key === 'Enter' && highlightedIndex >= 0 && currentMatches[highlightedIndex]) {
      e.preventDefault();
      selectValue(formatAssociateLabel(currentMatches[highlightedIndex]));
    } else if (e.key === 'Escape') {
      hideDropdown();
    }
  });

  dropdownEl.addEventListener('mousedown', (e) => {
    const btn = e.target.closest('.ac-option');
    if (!btn) return;
    e.preventDefault();
    selectValue(btn.getAttribute('data-ac-val'));
  });

  document.addEventListener('click', (e) => {
    if (!inputEl.contains(e.target) && !dropdownEl.contains(e.target)) {
      hideDropdown();
    }
  });
}

// =======================================================================
// HAMBURGER MENU & DARK MODE TOGGLE
// =======================================================================
let menuCloseTimeout = null;

function openMenu() {
  if (menuCloseTimeout) {
    clearTimeout(menuCloseTimeout);
    menuCloseTimeout = null;
  }
  elHubMenuOverlay.classList.remove('hidden');
  elHubMenuOverlay.setAttribute('aria-hidden', 'false');
  elBtnMenuToggle.setAttribute('aria-expanded', 'true');
  document.body.classList.add('overflow-hidden');
  void elHubMenuDrawer.offsetWidth;
  elHubMenuBackdrop.classList.remove('opacity-0');
  elHubMenuBackdrop.classList.add('opacity-100');
  elHubMenuDrawer.classList.remove('-translate-x-full');
  elHubMenuDrawer.classList.add('translate-x-0');
}

function closeMenu() {
  if (elHubMenuOverlay.classList.contains('hidden')) return;
  elBtnMenuToggle.setAttribute('aria-expanded', 'false');
  elHubMenuOverlay.setAttribute('aria-hidden', 'true');
  elHubMenuBackdrop.classList.remove('opacity-100');
  elHubMenuBackdrop.classList.add('opacity-0');
  elHubMenuDrawer.classList.remove('translate-x-0');
  elHubMenuDrawer.classList.add('-translate-x-full');
  document.body.classList.remove('overflow-hidden');
  menuCloseTimeout = setTimeout(() => {
    elHubMenuOverlay.classList.add('hidden');
    menuCloseTimeout = null;
  }, 200);
}

elBtnMenuToggle.addEventListener('click', openMenu);
elBtnMenuClose.addEventListener('click', closeMenu);
elHubMenuBackdrop.addEventListener('click', closeMenu);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeMenu();
    closeSummaryModal();
  }
});

function applyTheme(theme, persist = true) {
  const isDark = theme === 'dark';
  document.documentElement.classList.toggle('dark', isDark);
  elBtnThemeToggle.setAttribute('aria-checked', String(isDark));
  elThemeIconMoon.classList.toggle('hidden', isDark);
  elThemeIconSun.classList.toggle('hidden', !isDark);
  elThemeStatusLabel.textContent = isDark ? 'On' : 'Off';
  elThemeToggleTrack.className = isDark
    ? 'w-9 h-5 rounded-full bg-amber-400 p-0.5 flex items-center transition-colors'
    : 'w-9 h-5 rounded-full bg-slate-300 p-0.5 flex items-center transition-colors';
  elThemeToggleThumb.className = isDark
    ? 'w-4 h-4 rounded-full bg-slate-900 shadow-sm transform translate-x-4 transition-transform'
    : 'w-4 h-4 rounded-full bg-white shadow-sm transform translate-x-0 transition-transform';
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light'); } catch (err) {}
  }
}

elBtnThemeToggle.addEventListener('click', () => {
  const nextTheme = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
  applyTheme(nextTheme, true);
});

// =======================================================================
// ON-DEMAND PAGE LOADER (Loads HTML + JS only for the active menu item)
// =======================================================================
const loadedPages = new Map();
const loadingPages = new Map();
let activeTab = 'tab-stow';

/**
 * Determines which page to show on startup: checks URL hash first, then
 * saved localStorage tab (including legacy key), defaulting to Stow & Jiffy.
 */
function resolveInitialTab() {
  const hashTab = window.location.hash.replace(/^#/, '');
  if (VALID_HUB_TABS.includes(hashTab)) return hashTab;

  try {
    const saved = localStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
    if (saved && VALID_HUB_TABS.includes(saved)) return saved;
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (parsed && parsed.activeTab && VALID_HUB_TABS.includes(parsed.activeTab)) {
        return parsed.activeTab;
      }
    }
  } catch (err) {}

  return 'tab-stow';
}

/**
 * Lazily fetches a page's HTML partial and dynamically imports its JS module
 * on first visit, deduplicating concurrent loads via loadingPages.
 */
async function ensurePageLoaded(tabId) {
  if (loadedPages.has(tabId)) return loadedPages.get(tabId);
  if (loadingPages.has(tabId)) return loadingPages.get(tabId);

  const cfg = PAGES[tabId];
  const promise = (async () => {
    const res = await fetch(cfg.html);
    if (!res.ok) throw new Error(`Failed to load ${cfg.html} (${res.status})`);
    const html = await res.text();

    const section = document.createElement('section');
    section.id = tabId;
    section.className = 'hub-panel hidden space-y-3.5';
    section.innerHTML = html;
    elPageContainer.appendChild(section);

    const mod = await import(cfg.js);
    if (typeof mod.init === 'function') {
      await mod.init(section);
    }

    const record = { el: section, mod };
    loadedPages.set(tabId, record);
    return record;
  })();

  loadingPages.set(tabId, promise);
  try {
    return await promise;
  } finally {
    loadingPages.delete(tabId);
  }
}

/**
 * Navigates to a hub section: updates drawer/subtitle/URL hash, lazily loads
 * the page if needed, hides sibling panels, and runs onHide/onShow lifecycle hooks.
 */
export async function switchHubTab(tabId, { persist = true } = {}) {
  const resolvedTab = VALID_HUB_TABS.includes(tabId) ? tabId : 'tab-stow';
  const prevTab = activeTab;
  activeTab = resolvedTab;

  // Update drawer active styling & subtitle immediately
  document.querySelectorAll('.hub-tab-btn').forEach((btn) => {
    const isTarget = btn.getAttribute('data-hub-tab') === resolvedTab;
    btn.className = isTarget
      ? 'hub-tab-btn w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs font-bold transition active:scale-[0.98] bg-slate-900 text-white shadow-sm'
      : 'hub-tab-btn w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs font-bold transition active:scale-[0.98] text-slate-700 hover:bg-slate-100';
    if (isTarget) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  elHubSubtitle.textContent = PAGES[resolvedTab].subtitle;

  if (persist) {
    try { localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, resolvedTab); } catch (err) {}
    try { history.replaceState(null, '', `#${resolvedTab}`); } catch (err) {}
  }

  try {
    const page = await ensurePageLoaded(resolvedTab);
    if (activeTab !== resolvedTab) return; // User switched again while loading

    if (prevTab !== resolvedTab && loadedPages.has(prevTab)) {
      loadedPages.get(prevTab).mod.onHide?.();
    }

    loadedPages.forEach((rec, id) => {
      rec.el.classList.toggle('hidden', id !== resolvedTab);
    });

    page.mod.onShow?.();
  } catch (err) {
    console.error(`Error loading page ${resolvedTab}:`, err);
    showToast('Could not load section — refresh and try again', false);
  }
}

document.querySelectorAll('.hub-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    switchHubTab(btn.getAttribute('data-hub-tab'));
    closeMenu();
  });
});

window.addEventListener('hashchange', () => {
  const hashTab = window.location.hash.replace(/^#/, '');
  if (VALID_HUB_TABS.includes(hashTab) && hashTab !== activeTab) {
    switchHubTab(hashTab, { persist: true });
  }
});

// =======================================================================
// FIREBASE CORE BOOTSTRAP
// =======================================================================
/**
 * Initializes the shared Firebase app + Firestore instance and subscribes to
 * the global associates directory so autocomplete is live across all pages.
 */
function initFirebaseCore() {
  if (!isFirebaseConfigured) {
    setSyncStatus('config', 'Paste firebaseConfig to enable cloud persistence');
    elConfigBanner.classList.remove('hidden');
    return;
  }

  setSyncStatus('saving', 'Connecting to Firestore...');
  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    associatesColRef = collection(db, 'associates');

    onSnapshot(
      associatesColRef,
      (snapshot) => {
        associatesCloudEnabled = true;
        associatesList = sortAssociatesList(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })));
        saveLocalAssociates();
        notifyAssociateListeners();
        if (pendingWrites === 0) setSyncStatus('saved', 'Connected to Firestore');
      },
      (err) => {
        console.warn('Associates Firestore listener unavailable, using local directory:', err);
        associatesCloudEnabled = false;
      }
    );
  } catch (err) {
    setSyncStatus('error', 'Firebase init failed');
  }
}

// =======================================================================
// INITIALIZATION
// =======================================================================
hydrateCachedBadges();
loadLocalAssociates();
applyTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light', false);
initFirebaseCore();
switchHubTab(resolveInitialTab(), { persist: true });
