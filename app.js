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

// -----------------------------------------------------------------------
// 1. CONSTANTS & DEFAULT CONFIGS
// -----------------------------------------------------------------------
const CLUSTERS = [
  { id: 'G', racks: 32, required: true },
  { id: 'E', racks: 32, required: true },
  { id: 'D', racks: 28, required: true },
  { id: 'C', racks: 28, required: true },
  { id: 'B', racks: 28, required: false },
  { id: 'A', racks: 26, required: false },
];

const PPE_SIZES = ['S', 'M', 'L', 'XL', '2XL', '3XL'];
const DEFAULT_PPE_INVENTORY = {
  cold: {
    S: { total: 2, wash: 0 }, M: { total: 5, wash: 0 }, L: { total: 8, wash: 0 },
    XL: { total: 8, wash: 0 }, '2XL': { total: 5, wash: 0 }, '3XL': { total: 2, wash: 0 },
  },
  rain: {
    S: { total: 2, wash: 0 }, M: { total: 5, wash: 0 }, L: { total: 8, wash: 0 },
    XL: { total: 8, wash: 0 }, '2XL': { total: 5, wash: 0 }, '3XL': { total: 2, wash: 0 },
  },
};

const STORAGE_KEY = 'safety_champion_stow_cart_tracker_v1';
const ASSOCIATES_STORAGE_KEY = 'safety_champion_associates_v1';
const WARNINGS_STORAGE_KEY = 'safety_champion_warnings_v1';
const AUDIT_STORAGE_KEY = 'safety_champion_end_of_stow_audit_v1';
const THEME_STORAGE_KEY = 'safety_champion_theme_v1';
const WARNING_WINDOW_DAYS = 14;
const WARNING_WINDOW_MS = WARNING_WINDOW_DAYS * 24 * 60 * 60 * 1000;
const WARNING_ESCALATION_THRESHOLD = 3;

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

// -----------------------------------------------------------------------
// 2. APPLICATION STATE
// -----------------------------------------------------------------------
let state = {
  activeTab: 'tab-stow',
  aisles: {},
  collapsed: {},
  activeCluster: 'ALL',
  missingOnly: false,
  recognitions: [],
  associates: [],
  editingAssociateId: null,
  assocIncompleteOnly: false,
  warnings: [],
  selectedWarningInfraction: '',
  warningFilter: 'active',
  auditAisles: {},
  auditCollapsed: {},
  auditCluster: 'ALL',
  auditIssuesOnly: false,
  ppeInventory: JSON.parse(JSON.stringify(DEFAULT_PPE_INVENTORY)),
  ppeCheckouts: [],
  selectedPpeType: 'cold',
  selectedPpeSize: 'L',
};

let previousAislesSnapshot = null;
let previousAuditSnapshot = null;
let toastTimeout = null;
let currentAlertReportText = '';

const isFirebaseConfigured = Boolean(firebaseConfig.apiKey) && firebaseConfig.apiKey !== 'YOUR_API_KEY';
let db = null;
let shiftDocRef = null;
let recognitionsColRef = null;
let ppeInvDocRef = null;
let ppeCheckoutsColRef = null;
let associatesColRef = null;
let associatesCloudEnabled = false;
let warningsColRef = null;
let warningsCloudEnabled = false;
let auditDocRef = null;
let auditCloudEnabled = false;
let pendingWrites = 0;

// -----------------------------------------------------------------------
// 3. DOM REFERENCES
// -----------------------------------------------------------------------
const elConfigBanner = document.getElementById('config-banner');
const elBtnDismissBanner = document.getElementById('btn-dismiss-banner');
const elSyncStatusPill = document.getElementById('sync-status-pill');
const elSyncStatusDot = document.getElementById('sync-status-dot');
const elSyncStatusText = document.getElementById('sync-status-text');
const elHubSubtitle = document.getElementById('hub-subtitle');
const elStowHeaderActions = document.getElementById('stow-header-actions');
const elStowHeaderControls = document.getElementById('stow-header-controls');
const elTabBadgeStow = document.getElementById('tab-badge-stow');
const elTabBadgeAudit = document.getElementById('tab-badge-audit');
const elTabBadgeShoutouts = document.getElementById('tab-badge-shoutouts');
const elTabBadgePpe = document.getElementById('tab-badge-ppe');
const elTabBadgeAssociates = document.getElementById('tab-badge-associates');
const elTabBadgeWarnings = document.getElementById('tab-badge-warnings');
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

// Stow DOM
const elStatCompliant = document.getElementById('stat-compliant');
const elStatRequiredTotal = document.getElementById('stat-required-total');
const elStatCompliantPct = document.getElementById('stat-compliant-pct');
const elStatMissingCarts = document.getElementById('stat-missing-carts');
const elStatMissingBins = document.getElementById('stat-missing-bins');
const elStatP2bCarts = document.getElementById('stat-p2b-carts');
const elComplianceBar = document.getElementById('compliance-bar');
const elClusterPills = document.getElementById('cluster-pills');
const elBtnMissingOnly = document.getElementById('btn-missing-only');
const elClustersContainer = document.getElementById('clusters-container');
const elEmptyState = document.getElementById('empty-state');
const elBtnClearFilters = document.getElementById('btn-clear-filters');
const elBtnCopySummary = document.getElementById('btn-copy-summary');
const elCopyIconDefault = document.getElementById('copy-icon-default');
const elCopyIconCheck = document.getElementById('copy-icon-check');
const elCopyBtnLabel = document.getElementById('copy-btn-label');
const elCopyBtnLabelSm = document.getElementById('copy-btn-label-sm');
const elBtnResetShift = document.getElementById('btn-reset-shift');

// Shoutouts DOM
const elSoAssociate = document.getElementById('so-associate');
const elSoAssociateDropdown = document.getElementById('so-associate-dropdown');
const elSoBehaviorChips = document.getElementById('so-behavior-chips');
const elSoZone = document.getElementById('so-zone');
const elSoPhase = document.getElementById('so-phase');
const elSoPhaseBadge = document.getElementById('so-phase-badge');
const elSoNote = document.getElementById('so-note');
const elBtnSaveShoutout = document.getElementById('btn-save-shoutout');
const elSoTotalCount = document.getElementById('so-total-count');
const elSoLogList = document.getElementById('so-log-list');
const elSoEmptyState = document.getElementById('so-empty-state');
const elBtnCopySoSlack = document.getElementById('btn-copy-so-slack');
const elBtnCopySoWhs = document.getElementById('btn-copy-so-whs');

// PPE DOM
const elPpeStatColdAvail = document.getElementById('ppe-stat-cold-avail');
const elPpeStatColdTotal = document.getElementById('ppe-stat-cold-total');
const elPpeStatRainAvail = document.getElementById('ppe-stat-rain-avail');
const elPpeStatRainTotal = document.getElementById('ppe-stat-rain-total');
const elPpeStatOut = document.getElementById('ppe-stat-out');
const elPpeStatFollowups = document.getElementById('ppe-stat-followups');
const elPpeFollowupCard = document.getElementById('ppe-followup-card');
const elPpeFollowupCount = document.getElementById('ppe-followup-count');
const elPpeFollowupList = document.getElementById('ppe-followup-list');
const elPpeRepeatWarning = document.getElementById('ppe-repeat-warning');
const elPpeAssociate = document.getElementById('ppe-associate');
const elPpeAssociateDropdown = document.getElementById('ppe-associate-dropdown');
const elPpeTag = document.getElementById('ppe-tag');
const elPpeSizePills = document.getElementById('ppe-size-pills');
const elBtnPpeCheckout = document.getElementById('btn-ppe-checkout');
const elPpeActiveCount = document.getElementById('ppe-active-count');
const elPpeReturnedCount = document.getElementById('ppe-returned-count');
const elPpeActiveList = document.getElementById('ppe-active-list');
const elPpeActiveEmpty = document.getElementById('ppe-active-empty');
const elBtnPpeCopy = document.getElementById('btn-ppe-copy');
const elBtnPpeEndShift = document.getElementById('btn-ppe-end-shift');
const elBtnToggleInv = document.getElementById('btn-toggle-inv');
const elInvChevron = document.getElementById('inv-chevron');
const elPpeInvPanel = document.getElementById('ppe-inventory-panel');
const elPpeInvGrid = document.getElementById('ppe-inventory-grid');

// Associates Directory DOM
const elAssocFormTitle = document.getElementById('assoc-form-title');
const elAssocName = document.getElementById('assoc-name');
const elAssocLogin = document.getElementById('assoc-login');
const elBtnSaveAssociate = document.getElementById('btn-save-associate');
const elBtnCancelEditAssociate = document.getElementById('btn-cancel-edit-associate');
const elAssocTotalCount = document.getElementById('assoc-total-count');
const elAssocIncompleteSummary = document.getElementById('assoc-incomplete-summary');
const elAssocIncompleteCount = document.getElementById('assoc-incomplete-count');
const elBtnImportAssociates = document.getElementById('btn-import-associates');
const elBtnImportAssociatesLabel = document.getElementById('btn-import-associates-label');
const elAssocSearch = document.getElementById('assoc-search');
const elBtnClearAssocSearch = document.getElementById('btn-clear-assoc-search');
const elBtnAssocIncompleteOnly = document.getElementById('btn-assoc-incomplete-only');
const elAssocIncompleteFilterCount = document.getElementById('assoc-incomplete-filter-count');
const elAssocList = document.getElementById('assoc-list');
const elAssocEmptyState = document.getElementById('assoc-empty-state');
const elAssocEmptyTitle = document.getElementById('assoc-empty-title');
const elAssocEmptySub = document.getElementById('assoc-empty-sub');

// Safety Warnings DOM
const elWarnStatActive = document.getElementById('warn-stat-active');
const elWarnStatAlerts = document.getElementById('warn-stat-alerts');
const elWarnStatExpired = document.getElementById('warn-stat-expired');
const elWarnEscalationCard = document.getElementById('warn-escalation-card');
const elWarnEscalationCount = document.getElementById('warn-escalation-count');
const elWarnEscalationList = document.getElementById('warn-escalation-list');
const elWarnAssociateAlert = document.getElementById('warn-associate-alert');
const elWarnAssociate = document.getElementById('warn-associate');
const elWarnAssociateDropdown = document.getElementById('warn-associate-dropdown');
const elWarnInfractionChips = document.getElementById('warn-infraction-chips');
const elWarnNote = document.getElementById('warn-note');
const elBtnSaveWarning = document.getElementById('btn-save-warning');
const elWarnLogSubtitle = document.getElementById('warn-log-subtitle');
const elBtnCopyWarnings = document.getElementById('btn-copy-warnings');
const elWarnSearch = document.getElementById('warn-search');
const elBtnClearWarnSearch = document.getElementById('btn-clear-warn-search');
const elWarnLogList = document.getElementById('warn-log-list');
const elWarnEmptyState = document.getElementById('warn-empty-state');
const elWarnEmptyTitle = document.getElementById('warn-empty-title');
const elWarnEmptySub = document.getElementById('warn-empty-sub');
const elWarnAlertModal = document.getElementById('warn-alert-modal');
const elWarnAlertAssociate = document.getElementById('warn-alert-associate');
const elWarnAlertCount = document.getElementById('warn-alert-count');
const elWarnAlertDetails = document.getElementById('warn-alert-details');
const elBtnCopyWarnAlert = document.getElementById('btn-copy-warn-alert');
const elBtnCloseWarnAlert = document.getElementById('btn-close-warn-alert');

// End-of-Stow Audit DOM
const elAuditProgressText = document.getElementById('audit-progress-text');
const elBtnCopyAudit = document.getElementById('btn-copy-audit');
const elBtnResetAudit = document.getElementById('btn-reset-audit');
const elAuditCardOverall = document.getElementById('audit-card-overall');
const elAuditGradeOverall = document.getElementById('audit-grade-overall');
const elAuditPctOverall = document.getElementById('audit-pct-overall');
const elAuditCardClean = document.getElementById('audit-card-clean');
const elAuditGradeClean = document.getElementById('audit-grade-clean');
const elAuditSubClean = document.getElementById('audit-sub-clean');
const elAuditCardTidy = document.getElementById('audit-card-tidy');
const elAuditGradeTidy = document.getElementById('audit-grade-tidy');
const elAuditSubTidy = document.getElementById('audit-sub-tidy');
const elAuditCardZip = document.getElementById('audit-card-zip');
const elAuditGradeZip = document.getElementById('audit-grade-zip');
const elAuditSubZip = document.getElementById('audit-sub-zip');
const elAuditProgressBar = document.getElementById('audit-progress-bar');
const elAuditStatDirty = document.getElementById('audit-stat-dirty');
const elAuditStatTidy = document.getElementById('audit-stat-tidy');
const elAuditStatAllZip = document.getElementById('audit-stat-all-zip');
const elAuditStatPartial = document.getElementById('audit-stat-partial');
const elAuditStatOpen = document.getElementById('audit-stat-open');
const elAuditClusterPills = document.getElementById('audit-cluster-pills');
const elBtnAuditIssuesOnly = document.getElementById('btn-audit-issues-only');
const elAuditIssuesCount = document.getElementById('audit-issues-count');
const elAuditClustersContainer = document.getElementById('audit-clusters-container');
const elAuditEmptyState = document.getElementById('audit-empty-state');
const elBtnAuditClearFilters = document.getElementById('btn-audit-clear-filters');

// Modals & Toast DOM
const elResetModal = document.getElementById('reset-modal');
const elBtnCancelReset = document.getElementById('btn-cancel-reset');
const elBtnConfirmReset = document.getElementById('btn-confirm-reset');
const elSummaryModal = document.getElementById('summary-modal');
const elSummaryTextarea = document.getElementById('summary-textarea');
const elBtnSelectSummary = document.getElementById('btn-select-summary');
const elBtnCloseSummary = document.getElementById('btn-close-summary');
const elBtnCloseSummaryX = document.getElementById('btn-close-summary-x');
const elToast = document.getElementById('toast');
const elToastMessage = document.getElementById('toast-message');
const elToastUndo = document.getElementById('toast-undo');

// -----------------------------------------------------------------------
// 4. SHARED HELPERS & TAB SWITCHING
// -----------------------------------------------------------------------
function getShiftDateKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function detectCurrentPhase() {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins < 240) return 'Stow P1';
  if (mins < 390) return 'Stow P2';
  if (mins < 540) return 'Stow P3';
  return 'Pick & Stage';
}

function syncAutoPhaseUI() {
  const phase = detectCurrentPhase();
  elSoPhase.value = phase;
  elSoPhaseBadge.textContent = phase;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatAssociateLabel(assoc) {
  const name = (assoc && assoc.name ? assoc.name : '').trim();
  const login = (assoc && assoc.login ? assoc.login : '').trim();
  if (name && login) return `${name} (${login})`;
  return name || login;
}

function sortAssociatesList(list) {
  return [...list].sort((a, b) => {
    const ka = (a.name || a.login || '').toLowerCase();
    const kb = (b.name || b.login || '').toLowerCase();
    return ka.localeCompare(kb);
  });
}

function parseAssociateInput(raw) {
  const clean = (raw || '').trim();
  if (!clean) return { name: '', login: '' };
  const parenMatch = clean.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (parenMatch) {
    return { name: parenMatch[1].trim(), login: parenMatch[2].trim() };
  }
  if (/\s/.test(clean)) {
    return { name: clean, login: '' };
  }
  return { name: '', login: clean };
}

function findAssociateMatch(raw) {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return null;
  const parsed = parseAssociateInput(raw);
  const pName = parsed.name.toLowerCase();
  const pLogin = parsed.login.toLowerCase();

  return state.associates.find((a) => {
    const aName = (a.name || '').trim().toLowerCase();
    const aLogin = (a.login || '').trim().toLowerCase();
    const aLabel = formatAssociateLabel(a).toLowerCase();
    if (clean === aLabel) return true;
    if (aLogin && (clean === aLogin || (pLogin && pLogin === aLogin))) return true;
    if (aName && (clean === aName || (pName && !pLogin && pName === aName))) return true;
    return false;
  }) || null;
}

function loadLocalAssociates() {
  try {
    const raw = localStorage.getItem(ASSOCIATES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        state.associates = sortAssociatesList(parsed);
      }
    }
  } catch (err) {}
}

function saveLocalAssociates() {
  try {
    localStorage.setItem(ASSOCIATES_STORAGE_KEY, JSON.stringify(state.associates));
  } catch (err) {}
}

async function createAssociateRecord({ name = '', login = '' }) {
  const now = new Date().toISOString();
  const entry = { name: name.trim(), login: login.trim(), createdAt: now, updatedAt: now };

  if (associatesColRef && associatesCloudEnabled) {
    try {
      const docRef = await addDoc(associatesColRef, entry);
      const created = { id: docRef.id, ...entry };
      if (!state.associates.some((a) => a.id === created.id)) {
        state.associates = sortAssociatesList([...state.associates, created]);
        saveLocalAssociates();
        renderAssociates();
      }
      return created;
    } catch (err) {
      console.warn('Could not save associate to Firestore, saving locally instead:', err);
      associatesCloudEnabled = false;
    }
  }

  const created = { id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ...entry };
  state.associates = sortAssociatesList([...state.associates, created]);
  saveLocalAssociates();
  renderAssociates();
  return created;
}

async function updateAssociateRecord(id, { name = '', login = '' }) {
  const updatedFields = { name: name.trim(), login: login.trim(), updatedAt: new Date().toISOString() };
  if (db && associatesColRef && associatesCloudEnabled && !String(id).startsWith('local-')) {
    try {
      await updateDoc(doc(db, 'associates', id), updatedFields);
    } catch (err) {
      console.warn('Could not update associate in Firestore, updating locally:', err);
      associatesCloudEnabled = false;
    }
  }
  state.associates = sortAssociatesList(
    state.associates.map((a) => (a.id === id ? { ...a, ...updatedFields } : a))
  );
  saveLocalAssociates();
  renderAssociates();
}

async function deleteAssociateRecord(id) {
  if (db && associatesColRef && associatesCloudEnabled && !String(id).startsWith('local-')) {
    try {
      await deleteDoc(doc(db, 'associates', id));
    } catch (err) {
      console.warn('Could not delete associate from Firestore, removing locally:', err);
      associatesCloudEnabled = false;
    }
  }
  state.associates = state.associates.filter((a) => a.id !== id);
  saveLocalAssociates();
  renderAssociates();
}

async function ensureAssociateInDirectory(rawInput) {
  const clean = (rawInput || '').trim();
  if (!clean) return { label: '', associate: null, added: false };
  const existing = findAssociateMatch(clean);
  if (existing) {
    return { label: formatAssociateLabel(existing), associate: existing, added: false };
  }
  const parsed = parseAssociateInput(clean);
  const created = await createAssociateRecord(parsed);
  return { label: formatAssociateLabel(created), associate: created, added: true };
}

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

const VALID_HUB_TABS = ['tab-stow', 'tab-audit', 'tab-shoutouts', 'tab-ppe', 'tab-associates', 'tab-warnings'];

function switchHubTab(tabId, { persist = true } = {}) {
  const resolvedTab = VALID_HUB_TABS.includes(tabId) ? tabId : 'tab-stow';
  state.activeTab = resolvedTab;
  document.querySelectorAll('.hub-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== resolvedTab);
  });

  document.querySelectorAll('.hub-tab-btn').forEach((btn) => {
    const isTarget = btn.getAttribute('data-hub-tab') === resolvedTab;
    btn.className = isTarget
      ? 'hub-tab-btn w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs font-bold transition active:scale-[0.98] bg-slate-900 text-white shadow-sm'
      : 'hub-tab-btn w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs font-bold transition active:scale-[0.98] text-slate-700 hover:bg-slate-100';
    if (isTarget) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  const isStow = resolvedTab === 'tab-stow';
  elStowHeaderActions.classList.toggle('hidden', !isStow);
  elStowHeaderControls.classList.toggle('hidden', !isStow);

  if (resolvedTab === 'tab-stow') {
    elHubSubtitle.textContent = 'Stow Cart & Jiffy Bin Audit (Clusters G → A)';
  } else if (resolvedTab === 'tab-audit') {
    elHubSubtitle.textContent = 'End-of-Stow Aisle Cleanliness & Bag Zipping Audit';
    renderAuditAll();
  } else if (resolvedTab === 'tab-shoutouts') {
    elHubSubtitle.textContent = 'Positive Safety Recognition & WHS Engagements';
    syncAutoPhaseUI();
  } else if (resolvedTab === 'tab-ppe') {
    elHubSubtitle.textContent = 'Cold Weather & Rain Jacket Inventory & Follow-Ups';
    renderPpeAll();
  } else if (resolvedTab === 'tab-associates') {
    elHubSubtitle.textContent = 'Associate Names & Login IDs Directory';
    renderAssociates();
  } else if (resolvedTab === 'tab-warnings') {
    elHubSubtitle.textContent = 'Safety Infractions & 14-Day Warning Tracker';
    renderWarnings();
  }

  if (persist) {
    saveLocalState();
    try {
      history.replaceState(null, '', `#${resolvedTab}`);
    } catch (err) {}
  }
}

elBtnMenuToggle.addEventListener('click', openMenu);
elBtnMenuClose.addEventListener('click', closeMenu);
elHubMenuBackdrop.addEventListener('click', closeMenu);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeMenu();
    closeWarnAlertModal();
  }
});

document.querySelectorAll('.hub-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    switchHubTab(btn.getAttribute('data-hub-tab'));
    closeMenu();
  });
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
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch (err) {}
  }
}

elBtnThemeToggle.addEventListener('click', () => {
  const nextTheme = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
  applyTheme(nextTheme, true);
});

function showToast(message, allowUndo = false) {
  if (toastTimeout) clearTimeout(toastTimeout);
  elToastMessage.textContent = message;
  elToastUndo.classList.toggle('hidden', !allowUndo);
  elToast.classList.remove('hidden');
  elToast.classList.add('flex');
  toastTimeout = setTimeout(() => {
    elToast.classList.add('hidden');
    elToast.classList.remove('flex');
  }, 4000);
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try { await navigator.clipboard.writeText(text); return true; } catch (err) {}
  }
  try {
    const tempArea = document.createElement('textarea');
    tempArea.value = text;
    tempArea.setAttribute('readonly', '');
    tempArea.style.position = 'fixed';
    tempArea.style.top = '-9999px';
    document.body.appendChild(tempArea);
    tempArea.focus();
    tempArea.select();
    const succeeded = document.execCommand('copy');
    document.body.removeChild(tempArea);
    return Boolean(succeeded);
  } catch (err) { return false; }
}

function openSummaryModal(text) {
  elSummaryTextarea.value = text;
  elSummaryModal.classList.remove('hidden');
  elSummaryModal.classList.add('flex');
  setTimeout(() => { elSummaryTextarea.focus(); elSummaryTextarea.select(); }, 50);
}

function closeSummaryModal() {
  elSummaryModal.classList.add('hidden');
  elSummaryModal.classList.remove('flex');
}

// -----------------------------------------------------------------------
// 5. FIREBASE SYNC & STORAGE
// -----------------------------------------------------------------------
function setSyncStatus(mode, tooltip = '') {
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

function loadLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (!isFirebaseConfigured && parsed.aisles) state.aisles = parsed.aisles;
        if (parsed.collapsed) state.collapsed = parsed.collapsed;
        if (parsed.activeTab && VALID_HUB_TABS.includes(parsed.activeTab)) {
          state.activeTab = parsed.activeTab;
        }
      }
    }
  } catch (err) {}

  const hashTab = window.location.hash.replace(/^#/, '');
  if (VALID_HUB_TABS.includes(hashTab)) {
    state.activeTab = hashTab;
  }
}

function saveLocalState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        aisles: state.aisles,
        collapsed: state.collapsed,
        activeTab: state.activeTab,
      })
    );
  } catch (err) {}
}

async function saveState(syncAislesToCloud = true) {
  saveLocalState();
  if (!syncAislesToCloud || !shiftDocRef) return;
  pendingWrites++;
  setSyncStatus('saving', 'Saving to Firestore...');
  try {
    await setDoc(shiftDocRef, { aisles: state.aisles, updatedAt: new Date().toISOString() }, { merge: false });
    pendingWrites = Math.max(0, pendingWrites - 1);
    if (pendingWrites === 0) setSyncStatus('saved', 'Synced with Firestore');
  } catch (err) {
    pendingWrites = Math.max(0, pendingWrites - 1);
    setSyncStatus('error', 'Firestore write failed');
    showToast('Cloud sync error — check Firestore rules', false);
  }
}

async function savePpeInventoryToCloud() {
  if (!ppeInvDocRef) return;
  pendingWrites++;
  setSyncStatus('saving', 'Saving PPE inventory...');
  try {
    await setDoc(ppeInvDocRef, { ...state.ppeInventory, updatedAt: new Date().toISOString() }, { merge: false });
    pendingWrites = Math.max(0, pendingWrites - 1);
    if (pendingWrites === 0) setSyncStatus('saved', 'Synced with Firestore');
  } catch (err) {
    pendingWrites = Math.max(0, pendingWrites - 1);
    setSyncStatus('error', 'PPE inventory sync failed');
    showToast('Could not save PPE inventory — check Firestore rules', false);
  }
}

function initFirebaseSync() {
  if (!isFirebaseConfigured) {
    setSyncStatus('config', 'Paste firebaseConfig to enable cloud persistence');
    elConfigBanner.classList.remove('hidden');
    return;
  }

  setSyncStatus('saving', 'Connecting to Firestore...');
  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    shiftDocRef = doc(db, 'stowTracker', 'currentShift');
    recognitionsColRef = collection(db, 'recognitions');
    ppeInvDocRef = doc(db, 'ppeInventory', 'jackets');
    ppeCheckoutsColRef = collection(db, 'ppeCheckouts');
    associatesColRef = collection(db, 'associates');
    warningsColRef = collection(db, 'safetyWarnings');
    auditDocRef = doc(db, 'endOfStowAudit', 'currentShift');

    // 1. Stow Tracker Listener
    onSnapshot(shiftDocRef, (snapshot) => {
      state.aisles = snapshot.exists() && snapshot.data().aisles ? snapshot.data().aisles : {};
      if (pendingWrites === 0) setSyncStatus('saved', 'Connected to Firestore');
      renderAll();
    }, () => setSyncStatus('error', 'Stow sync error'));

    // 2. Recognitions Listener
    onSnapshot(recognitionsColRef, (snapshot) => {
      const todayKey = getShiftDateKey();
      const allDocs = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      state.recognitions = allDocs.filter((d) => d.shiftDate === todayKey).sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
      renderShoutouts();
    });

    // 3. PPE Inventory Listener
    onSnapshot(
      ppeInvDocRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (data.cold && data.rain) {
            state.ppeInventory = { cold: data.cold, rain: data.rain };
          }
        }
        renderPpeAll();
      },
      (err) => {
        console.error('PPE Inventory sync error:', err);
        setSyncStatus('error', 'PPE Inventory blocked — check Firestore rules');
        showToast('PPE Inventory sync error — check Firestore rules', false);
      }
    );

    // 4. PPE Checkouts Listener
    onSnapshot(
      ppeCheckoutsColRef,
      (snapshot) => {
        state.ppeCheckouts = snapshot.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.checkedOutAt || '').localeCompare(a.checkedOutAt || ''));
        renderPpeAll();
      },
      (err) => {
        console.error('PPE Checkouts sync error:', err);
        setSyncStatus('error', 'PPE Checkouts blocked — check Firestore rules');
        showToast('PPE Checkouts sync error — check Firestore rules', false);
      }
    );

    // 5. Associates Directory Listener
    onSnapshot(
      associatesColRef,
      (snapshot) => {
        associatesCloudEnabled = true;
        const cloudDocs = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        state.associates = sortAssociatesList(cloudDocs);
        saveLocalAssociates();
        renderAssociates();
        renderWarnings();
      },
      (err) => {
        console.warn('Associates Firestore listener unavailable, using local directory:', err);
        associatesCloudEnabled = false;
      }
    );

    // 6. Safety Warnings Listener
    onSnapshot(
      warningsColRef,
      (snapshot) => {
        warningsCloudEnabled = true;
        state.warnings = snapshot.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
        saveLocalWarnings();
        renderWarnings();
      },
      (err) => {
        console.warn('Safety Warnings Firestore listener unavailable, using local storage:', err);
        warningsCloudEnabled = false;
      }
    );

    // 7. End-of-Stow Audit Listener
    onSnapshot(
      auditDocRef,
      (snapshot) => {
        auditCloudEnabled = true;
        if (snapshot.exists() && snapshot.data().aisles) {
          state.auditAisles = snapshot.data().aisles;
          saveLocalAudit();
        }
        renderAuditAll();
      },
      (err) => {
        console.warn('End-of-Stow Audit Firestore listener unavailable, using local storage:', err);
        auditCloudEnabled = false;
      }
    );
  } catch (err) {
    setSyncStatus('error', 'Firebase init failed');
  }
}

// -----------------------------------------------------------------------
// 6. TAB 3: JACKET PPE LOGIC & RENDERING
// -----------------------------------------------------------------------
function getPpeCounts(type, size) {
  const slot = (state.ppeInventory[type] && state.ppeInventory[type][size]) || { total: 0, wash: 0 };
  const out = state.ppeCheckouts.filter(
    (c) => c.type === type && c.size === size && (c.status === 'out' || c.status === 'followup')
  ).length;
  const avail = Math.max(0, slot.total - slot.wash - out);
  return { total: slot.total, wash: slot.wash, out, avail };
}

function checkRepeatOffender(nameInput) {
  const clean = nameInput.trim().toLowerCase();
  if (!clean) {
    elPpeRepeatWarning.classList.add('hidden');
    return;
  }
  const aliases = new Set([clean]);
  const match = findAssociateMatch(nameInput);
  if (match) {
    if (match.name) aliases.add(match.name.trim().toLowerCase());
    if (match.login) aliases.add(match.login.trim().toLowerCase());
    aliases.add(formatAssociateLabel(match).toLowerCase());
  }
  const openTasks = state.ppeCheckouts.filter(
    (c) => c.status === 'followup' && aliases.has((c.associate || '').trim().toLowerCase())
  );
  if (openTasks.length > 0) {
    const items = openTasks.map((t) => `${t.type === 'cold' ? 'Cold' : 'Rain'} (${t.size}) from ${t.shiftDate}`).join(', ');
    elPpeRepeatWarning.textContent = `Heads up: ${match ? formatAssociateLabel(match) : nameInput.trim()} still has ${openTasks.length} unreturned jacket(s): ${items}`;
    elPpeRepeatWarning.classList.remove('hidden');
  } else {
    elPpeRepeatWarning.classList.add('hidden');
  }
}

function renderPpeAll() {
  const todayKey = getShiftDateKey();
  const activeOut = state.ppeCheckouts.filter((c) => c.status === 'out');
  const followUps = state.ppeCheckouts.filter((c) => c.status === 'followup');
  const returnedToday = state.ppeCheckouts.filter((c) => c.status === 'returned' && c.shiftDate === todayKey);

  // Summary totals
  let coldAvail = 0, coldTotal = 0, rainAvail = 0, rainTotal = 0;
  PPE_SIZES.forEach((sz) => {
    const c = getPpeCounts('cold', sz);
    const r = getPpeCounts('rain', sz);
    coldAvail += c.avail; coldTotal += c.total;
    rainAvail += r.avail; rainTotal += r.total;
  });

  elPpeStatColdAvail.textContent = coldAvail;
  elPpeStatColdTotal.textContent = `/ ${coldTotal}`;
  elPpeStatRainAvail.textContent = rainAvail;
  elPpeStatRainTotal.textContent = `/ ${rainTotal}`;
  elPpeStatOut.textContent = activeOut.length;
  elPpeStatFollowups.textContent = followUps.length;
  elTabBadgePpe.textContent = activeOut.length + followUps.length;

  // Highlight tab badge in rose if there are open follow-ups
  elTabBadgePpe.className = followUps.length > 0
    ? 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-500 text-white shrink-0'
    : 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700 shrink-0';

  // Render Size Pills for selected jacket type
  elPpeSizePills.innerHTML = PPE_SIZES.map((sz) => {
    const { avail } = getPpeCounts(state.selectedPpeType, sz);
    const isSel = state.selectedPpeSize === sz;
    let cls = 'min-h-[44px] px-2 py-1.5 rounded-xl border text-xs font-extrabold flex flex-col items-center justify-center transition active:scale-95 ';
    if (isSel) {
      cls += 'bg-slate-900 text-white border-slate-900 shadow-sm';
    } else if (avail === 0) {
      cls += 'bg-rose-50 text-rose-700 border-rose-200';
    } else if (avail <= 2) {
      cls += 'bg-amber-50 text-amber-800 border-amber-300';
    } else {
      cls += 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100';
    }
    return `<button type="button" data-ppe-size="${sz}" class="${cls}"><span>${sz}</span><span class="text-[10px] font-semibold opacity-80">${avail} left</span></button>`;
  }).join('');

  // Render Persistent Follow-Up Tasks
  elPpeFollowupCount.textContent = followUps.length;
  elPpeFollowupCard.classList.toggle('hidden', followUps.length === 0);
  elPpeFollowupList.innerHTML = followUps.map((item) => {
    const typeLabel = item.type === 'cold' ? 'Cold Weather' : 'Rain';
    const stage = item.followUpStage || 'Pending';
    return `
      <div class="p-3.5 space-y-2.5 bg-rose-50/30">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span class="text-sm font-extrabold text-slate-900">${item.associate}</span>
            <span class="ml-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800">${typeLabel} &bull; ${item.size}${item.tag ? ` &bull; ${item.tag}` : ''}</span>
            <p class="text-[11px] text-slate-500 font-medium mt-0.5">Issued: ${item.shiftDate}</p>
          </div>
          <select data-followup-stage="${item.id}" class="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-xs font-bold text-slate-800">
            <option value="Pending" ${stage === 'Pending' ? 'selected' : ''}>Pending</option>
            <option value="Reminded" ${stage === 'Reminded' ? 'selected' : ''}>Reminded</option>
            <option value="Escalated to AM/WHS" ${stage === 'Escalated to AM/WHS' ? 'selected' : ''}>Escalated to AM/WHS</option>
          </select>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <button type="button" data-ppe-return-good="${item.id}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 text-white hover:bg-emerald-700 active:scale-95 transition">Returned (Good)</button>
          <button type="button" data-ppe-return-wash="${item.id}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-500 text-white hover:bg-amber-600 active:scale-95 transition">Returned (Wash/Dmg)</button>
          <button type="button" data-ppe-writeoff="${item.id}" class="ml-auto px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-200 text-slate-700 hover:bg-slate-300 active:scale-95 transition">Write Off</button>
        </div>
      </div>
    `;
  }).join('');

  // Render Active Shift Checkouts
  elPpeActiveCount.textContent = activeOut.length;
  elPpeReturnedCount.textContent = returnedToday.length;
  elPpeActiveEmpty.classList.toggle('hidden', activeOut.length > 0);
  elPpeActiveList.innerHTML = activeOut.map((item) => {
    const typeBadge = item.type === 'cold'
      ? '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-100 text-sky-800">Cold</span>'
      : '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-100 text-indigo-800">Rain</span>';
    return `
      <div class="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-sm font-extrabold text-slate-900">${item.associate}</span>
            ${typeBadge}
            <span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700">Size ${item.size}</span>
            ${item.tag ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900">${item.tag}</span>` : ''}
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button type="button" data-ppe-return-good="${item.id}" class="flex-1 sm:flex-none px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 active:scale-95 transition">Return (Good)</button>
          <button type="button" data-ppe-return-wash="${item.id}" class="flex-1 sm:flex-none px-3 py-2 rounded-xl text-xs font-bold bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 active:scale-95 transition">Wash/Dmg</button>
        </div>
      </div>
    `;
  }).join('');

  // Render Inventory Manager Grid
  elPpeInvGrid.innerHTML = ['cold', 'rain'].map((type) => {
    const title = type === 'cold' ? 'Cold Weather Jackets' : 'Rain Jackets';
    const rows = PPE_SIZES.map((sz) => {
      const { total, wash, out, avail } = getPpeCounts(type, sz);
      return `
        <div class="flex items-center justify-between gap-2 py-2 border-b border-slate-100 last:border-b-0 text-xs">
          <div class="font-extrabold text-slate-800 w-10">${sz}</div>
          <div class="flex items-center gap-1.5">
            <span class="text-slate-500">Total:</span>
            <button type="button" data-inv-adj="${type}:${sz}:total:-1" class="w-7 h-7 rounded-lg bg-slate-100 font-bold hover:bg-slate-200">-</button>
            <span class="w-6 text-center font-extrabold">${total}</span>
            <button type="button" data-inv-adj="${type}:${sz}:total:1" class="w-7 h-7 rounded-lg bg-slate-100 font-bold hover:bg-slate-200">+</button>
          </div>
          <div class="flex items-center gap-1.5">
            <span class="text-amber-700">Wash:</span>
            <button type="button" data-inv-adj="${type}:${sz}:wash:-1" class="w-7 h-7 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-bold hover:bg-amber-100">-</button>
            <span class="w-5 text-center font-extrabold text-amber-800">${wash}</span>
            <button type="button" data-inv-adj="${type}:${sz}:wash:1" class="w-7 h-7 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-bold hover:bg-amber-100">+</button>
          </div>
          <div class="text-right font-bold ${avail === 0 ? 'text-rose-600' : 'text-emerald-700'} w-14">${avail} avail</div>
        </div>
      `;
    }).join('');
    return `<div><h4 class="text-xs font-extrabold uppercase tracking-wider text-slate-600 mb-1.5">${title}</h4><div class="bg-slate-50/70 rounded-xl border border-slate-200 px-3">${rows}</div></div>`;
  }).join('');

  checkRepeatOffender(elPpeAssociate.value);
}

// PPE Event Handlers
elPpeAssociate.addEventListener('input', (e) => checkRepeatOffender(e.target.value));

document.querySelectorAll('.ppe-type-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.selectedPpeType = btn.getAttribute('data-ppe-type');
    document.querySelectorAll('.ppe-type-btn').forEach((b) => {
      const isSel = b.getAttribute('data-ppe-type') === state.selectedPpeType;
      const color = state.selectedPpeType === 'cold' ? 'bg-sky-700 border-sky-800' : 'bg-indigo-700 border-indigo-800';
      b.className = isSel
        ? `ppe-type-btn min-h-[42px] px-3 py-2 rounded-xl text-xs font-extrabold border transition active:scale-95 text-white shadow-sm ${color}`
        : 'ppe-type-btn min-h-[42px] px-3 py-2 rounded-xl text-xs font-extrabold border transition active:scale-95 bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100';
    });
    renderPpeAll();
  });
});

elPpeSizePills.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-ppe-size]');
  if (!btn) return;
  state.selectedPpeSize = btn.getAttribute('data-ppe-size');
  renderPpeAll();
});

elBtnPpeCheckout.addEventListener('click', async () => {
  const rawAssociate = elPpeAssociate.value.trim();
  const tag = elPpeTag.value.trim();
  if (!rawAssociate) {
    showToast('Enter an associate login or name', false);
    elPpeAssociate.focus();
    return;
  }

  const { label: associate, added } = await ensureAssociateInDirectory(rawAssociate);

  const entry = {
    associate,
    type: state.selectedPpeType,
    size: state.selectedPpeSize,
    tag,
    shiftDate: getShiftDateKey(),
    status: 'out',
    followUpStage: 'Pending',
    returnCondition: null,
    checkedOutAt: new Date().toISOString(),
    returnedAt: null,
  };

  elPpeAssociate.value = '';
  elPpeTag.value = '';
  elPpeAssociateDropdown.classList.add('hidden');
  elPpeRepeatWarning.classList.add('hidden');

  const addedNote = added ? ' (added to Associates)' : '';
  if (ppeCheckoutsColRef) {
    try {
      await addDoc(ppeCheckoutsColRef, entry);
      showToast(`Issued ${entry.type === 'cold' ? 'Cold' : 'Rain'} (${entry.size}) to ${associate}${addedNote}`, false);
    } catch (err) {
      showToast('Error saving checkout — check Firestore rules', false);
    }
  } else {
    state.ppeCheckouts.unshift({ id: String(Date.now()), ...entry });
    renderPpeAll();
    showToast(`Issued ${entry.type === 'cold' ? 'Cold' : 'Rain'} (${entry.size}) to ${associate}${addedNote}`, false);
  }
});

async function handlePpeReturn(id, condition) {
  const item = state.ppeCheckouts.find((c) => c.id === id);
  if (!item) return;

  if (condition === 'wash') {
    state.ppeInventory[item.type][item.size].wash += 1;
    await savePpeInventoryToCloud();
  }

  if (db && ppeCheckoutsColRef) {
    try {
      await updateDoc(doc(db, 'ppeCheckouts', id), {
        status: 'returned',
        returnCondition: condition,
        returnedAt: new Date().toISOString(),
      });
      showToast(condition === 'wash' ? 'Returned & flagged for Wash/Damage' : 'Jacket returned (Good)', false);
    } catch (err) {
      showToast('Could not update return status', false);
    }
  } else {
    item.status = 'returned';
    item.returnCondition = condition;
    renderPpeAll();
  }
}

// Delegated clicks for Active & Follow-Up PPE lists
document.getElementById('tab-ppe').addEventListener('click', async (e) => {
  const btnGood = e.target.closest('[data-ppe-return-good]');
  if (btnGood) return handlePpeReturn(btnGood.getAttribute('data-ppe-return-good'), 'good');

  const btnWash = e.target.closest('[data-ppe-return-wash]');
  if (btnWash) return handlePpeReturn(btnWash.getAttribute('data-ppe-return-wash'), 'wash');

  const btnWriteOff = e.target.closest('[data-ppe-writeoff]');
  if (btnWriteOff) {
    const id = btnWriteOff.getAttribute('data-ppe-writeoff');
    if (db && ppeCheckoutsColRef) {
      await updateDoc(doc(db, 'ppeCheckouts', id), { status: 'written_off', returnedAt: new Date().toISOString() });
      showToast('Marked as written off', false);
    }
    return;
  }

  const btnInv = e.target.closest('[data-inv-adj]');
  if (btnInv) {
    const [type, sz, field, deltaStr] = btnInv.getAttribute('data-inv-adj').split(':');
    const delta = parseInt(deltaStr, 10);
    const cur = state.ppeInventory[type][sz][field];
    state.ppeInventory[type][sz][field] = Math.max(0, cur + delta);
    renderPpeAll();
    await savePpeInventoryToCloud();
  }
});

// Follow-up stage dropdown change
elPpeFollowupList.addEventListener('change', async (e) => {
  const sel = e.target.closest('[data-followup-stage]');
  if (!sel) return;
  const id = sel.getAttribute('data-followup-stage');
  if (db && ppeCheckoutsColRef) {
    await updateDoc(doc(db, 'ppeCheckouts', id), { followUpStage: sel.value });
    showToast(`Follow-up updated to ${sel.value}`, false);
  }
});

// End Shift & Flag Unreturned
elBtnPpeEndShift.addEventListener('click', async () => {
  const activeOut = state.ppeCheckouts.filter((c) => c.status === 'out');
  if (activeOut.length === 0) {
    showToast('All jackets are already returned!', false);
    return;
  }
  if (!confirm(`Move ${activeOut.length} unreturned jacket(s) to Open Follow-Up Tasks?`)) return;

  for (const item of activeOut) {
    if (db && ppeCheckoutsColRef) {
      await updateDoc(doc(db, 'ppeCheckouts', item.id), { status: 'followup', followUpStage: 'Pending' });
    } else {
      item.status = 'followup';
    }
  }
  renderPpeAll();
  showToast(`Flagged ${activeOut.length} unreturned jacket(s) for follow-up`, false);
});

// Copy PPE Summary
elBtnPpeCopy.addEventListener('click', async () => {
  const dateStr = getShiftDateKey();
  const activeOut = state.ppeCheckouts.filter((c) => c.status === 'out');
  const followUps = state.ppeCheckouts.filter((c) => c.status === 'followup');
  const returnedToday = state.ppeCheckouts.filter((c) => c.status === 'returned' && c.shiftDate === dateStr);

  let washCount = 0;
  const lowStock = [];
  ['cold', 'rain'].forEach((t) => {
    PPE_SIZES.forEach((sz) => {
      const { avail, wash } = getPpeCounts(t, sz);
      washCount += wash;
      if (avail <= 2) lowStock.push(`${t === 'cold' ? 'Cold' : 'Rain'} ${sz} (${avail} left)`);
    });
  });

  const lines = [
    `Cold Weather & Rain Jacket PPE Summary — ${dateStr}`,
    `Returned Today: ${returnedToday.length} | Still Out: ${activeOut.length} | Open Follow-Ups: ${followUps.length}`,
    `Needs Wash / Damaged: ${washCount}`,
    `Low Stock Alerts: ${lowStock.length ? lowStock.join(', ') : 'None'}`,
  ];

  if (followUps.length > 0) {
    lines.push('\nOpen Follow-Up Tasks:');
    followUps.forEach((f) => {
      lines.push(`• @${f.associate} — ${f.type === 'cold' ? 'Cold' : 'Rain'} (${f.size})${f.tag ? ` [${f.tag}]` : ''} from ${f.shiftDate} [${f.followUpStage || 'Pending'}]`);
    });
  }

  const text = lines.join('\n');
  const copied = await copyTextToClipboard(text);
  if (copied) showToast('PPE summary copied for Slack!', false);
  else openSummaryModal(text);
});

// Toggle Inventory Manager
elBtnToggleInv.addEventListener('click', () => {
  const isHidden = elPpeInvPanel.classList.toggle('hidden');
  elInvChevron.classList.toggle('-rotate-90', isHidden);
});

// -----------------------------------------------------------------------
// 7. TAB 2: SHOUTOUTS LOGIC & RENDERING
// -----------------------------------------------------------------------
function renderShoutouts() {
  const logs = state.recognitions;
  elSoTotalCount.textContent = logs.length;
  elTabBadgeShoutouts.textContent = logs.length;

  if (logs.length === 0) {
    elSoLogList.innerHTML = '';
    elSoEmptyState.classList.remove('hidden');
    return;
  }

  elSoEmptyState.classList.add('hidden');
  elSoLogList.innerHTML = logs.map((log) => {
    const behaviorBadges = (log.behaviors || []).map((b) => `<span class="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">${b}</span>`).join(' ');
    return `
      <div class="px-4 py-3 flex items-start justify-between gap-3">
        <div class="min-w-0 space-y-1">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-sm font-extrabold text-slate-900">${log.associate}</span>
            <span class="text-[11px] font-semibold text-slate-500">${log.zone} &bull; ${log.phase}</span>
          </div>
          <div class="flex flex-wrap gap-1">${behaviorBadges}</div>
          ${log.note ? `<p class="text-xs text-slate-600 italic">"${log.note}"</p>` : ''}
        </div>
        <button type="button" data-delete-so="${log.id}" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 transition shrink-0">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
        </button>
      </div>
    `;
  }).join('');
}

elSoBehaviorChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.so-chip');
  if (!chip) return;
  const isSelected = chip.classList.toggle('selected');
  chip.className = isSelected
    ? 'so-chip selected min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border bg-slate-900 text-white border-slate-900 shadow-sm active:scale-95 transition'
    : 'so-chip min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 active:scale-95 transition';
});

elBtnSaveShoutout.addEventListener('click', async () => {
  const rawAssociate = elSoAssociate.value.trim();
  const behaviors = Array.from(elSoBehaviorChips.querySelectorAll('.so-chip.selected')).map((c) => c.getAttribute('data-behavior'));
  if (!rawAssociate) { showToast('Enter an associate login or name first', false); return elSoAssociate.focus(); }
  if (behaviors.length === 0) return showToast('Tap at least one safe behavior', false);

  const { label: associate, added } = await ensureAssociateInDirectory(rawAssociate);

  const entry = {
    associate, behaviors, zone: elSoZone.value, phase: elSoPhase.value,
    note: elSoNote.value.trim(), shiftDate: getShiftDateKey(), timestamp: new Date().toISOString(),
  };

  elSoAssociate.value = '';
  elSoNote.value = '';
  elSoAssociateDropdown.classList.add('hidden');
  elSoBehaviorChips.querySelectorAll('.so-chip.selected').forEach((chip) => {
    chip.className = 'so-chip min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 active:scale-95 transition';
  });

  const addedNote = added ? ' (added to Associates)' : '';
  if (recognitionsColRef) {
    try {
      await addDoc(recognitionsColRef, entry);
      showToast(`Saved shoutout for ${associate}${addedNote}`, false);
    } catch (err) { showToast('Error saving recognition to cloud', false); }
  } else {
    state.recognitions.unshift({ id: String(Date.now()), ...entry });
    renderShoutouts();
    showToast(`Saved shoutout for ${associate}${addedNote}`, false);
  }
});

elSoLogList.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-delete-so]');
  if (!btn) return;
  const id = btn.getAttribute('data-delete-so');
  if (db && recognitionsColRef) {
    await deleteDoc(doc(db, 'recognitions', id));
    showToast('Recognition removed', false);
  } else {
    state.recognitions = state.recognitions.filter((r) => r.id !== id);
    renderShoutouts();
  }
});

async function handleShoutoutCopy(mode) {
  if (state.recognitions.length === 0) return showToast('No recognitions logged yet tonight', false);
  const dateStr = getShiftDateKey();
  let text = '';
  if (mode === 'slack') {
    text = `Safety Shoutouts — Shift ${dateStr}\nHuge thanks to these associates keeping the floor safe tonight:\n` +
      state.recognitions.map((l) => `• @${l.associate} (${l.zone}, ${l.phase}) — ${(l.behaviors || []).join(' & ')}${l.note ? ` (${l.note})` : ''}`).join('\n');
  } else {
    const counts = {};
    state.recognitions.forEach((l) => (l.behaviors || []).forEach((b) => { counts[b] = (counts[b] || 0) + 1; }));
    const breakdown = Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(' | ');
    const names = [...new Set(state.recognitions.map((l) => l.associate))].join(', ');
    text = `WHS Positive Safety Engagements — ${dateStr} (Total: ${state.recognitions.length})\n• ${breakdown}\n• Associates Recognized: ${names}`;
  }
  const copied = await copyTextToClipboard(text);
  if (copied) showToast(`Copied ${mode === 'slack' ? 'Slack' : 'WHS'} shoutouts!`, false);
  else openSummaryModal(text);
}

elBtnCopySoSlack.addEventListener('click', () => handleShoutoutCopy('slack'));
elBtnCopySoWhs.addEventListener('click', () => handleShoutoutCopy('whs'));

// -----------------------------------------------------------------------
// 8. TAB 1: STOW TRACKER LOGIC & RENDERING
// -----------------------------------------------------------------------
function getAisleState(key) {
  return state.aisles[key] || { cart: false, bin: false, declined: false };
}

function isAisleMissing(aisle) {
  const s = getAisleState(aisle.key);
  return (aisle.required && !s.cart && !s.declined) || (s.cart && !s.bin);
}

function calculateMetrics() {
  let totalRequired = 0, requiredCompliant = 0, missingCarts = 0, missingBins = 0, extraP2bCarts = 0;
  CLUSTERS.forEach((cluster) => {
    cluster.aisles.forEach((aisle) => {
      const s = getAisleState(aisle.key);
      if (cluster.required) {
        totalRequired++;
        if ((s.cart && s.bin) || s.declined) requiredCompliant++;
        if (!s.cart && !s.declined) missingCarts++;
      } else if (s.cart) extraP2bCarts++;
      if (s.cart && !s.bin) missingBins++;
    });
  });
  return { totalRequired, requiredCompliant, missingCarts, missingBins, extraP2bCarts };
}

function generateShiftSummary() {
  const m = calculateMetrics();
  const pct = m.totalRequired > 0 ? Math.round((m.requiredCompliant / m.totalRequired) * 100) : 0;
  const missingCartList = [], missingBinList = [], declinedList = [], p2bExtraList = [];
  CLUSTERS.forEach((cluster) => {
    cluster.aisles.forEach((aisle) => {
      const s = getAisleState(aisle.key);
      if (cluster.required) {
        if (s.declined) declinedList.push(aisle.label);
        else if (!s.cart) missingCartList.push(aisle.label);
      } else if (s.cart) p2bExtraList.push(aisle.label);
      if (s.cart && !s.bin) missingBinList.push(aisle.label);
    });
  });
  const timestamp = new Date().toLocaleString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  const fmt = (arr) => (arr.length > 0 ? arr.join(', ') : 'None');
  return [
    `Safety Champion — Stow Cart & Jiffy Bin Audit (${timestamp})`,
    `Required Compliance: ${m.requiredCompliant}/${m.totalRequired} (${pct}%)`,
    `Missing Carts (${missingCartList.length}): ${fmt(missingCartList)}`,
    `Missing Jiffy Bins (${missingBinList.length}): ${fmt(missingBinList)}`,
    `Declined by Associate (${declinedList.length}): ${fmt(declinedList)}`,
    `P2B Extra Carts (B & A) (${p2bExtraList.length}): ${fmt(p2bExtraList)}`,
  ].join('\n');
}

function renderDashboard() {
  const m = calculateMetrics();
  const pct = m.totalRequired > 0 ? Math.round((m.requiredCompliant / m.totalRequired) * 100) : 0;
  elStatCompliant.textContent = m.requiredCompliant;
  elStatRequiredTotal.textContent = `/ ${m.totalRequired}`;
  elStatCompliantPct.textContent = `${pct}%`;
  elTabBadgeStow.textContent = `${pct}%`;
  elStatMissingCarts.textContent = m.missingCarts;
  elStatMissingBins.textContent = m.missingBins;
  elStatP2bCarts.textContent = m.extraP2bCarts;
  elComplianceBar.style.width = `${pct}%`;
}

function renderFilterBar() {
  const pillOptions = ['ALL', ...CLUSTERS.map((c) => c.id)];
  elClusterPills.innerHTML = pillOptions.map((opt) => {
    const isActive = state.activeCluster === opt;
    const clusterObj = CLUSTERS.find((c) => c.id === opt);
    const isOptional = clusterObj && !clusterObj.required;
    let classes = 'shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition active:scale-95 border ';
    classes += isActive
      ? (isOptional ? 'bg-sky-600 text-white border-sky-600 shadow-sm' : 'bg-slate-900 text-white border-slate-900 shadow-sm')
      : (isOptional ? 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100');
    return `<button type="button" data-filter-cluster="${opt}" class="${classes}">${opt === 'ALL' ? 'All' : opt}</button>`;
  }).join('');

  elBtnMissingOnly.setAttribute('aria-pressed', String(state.missingOnly));
  elBtnMissingOnly.className = state.missingOnly
    ? 'shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-amber-500 text-white border-amber-600 shadow-sm'
    : 'shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200';
}

function buildAisleRowHTML(aisle) {
  const s = getAisleState(aisle.key);
  const needsBin = s.cart && !s.bin;
  let borderClass = 'border-l-slate-300', rowBgClass = 'bg-white', statusSubtext = '';

  if (aisle.required) {
    if (s.declined) { borderClass = 'border-l-emerald-500'; rowBgClass = 'bg-slate-50/90'; statusSubtext = '<span class="text-[11px] font-semibold text-purple-700 bg-purple-100/80 px-1.5 py-0.5 rounded-md">Opt-Out</span>'; }
    else if (s.cart && s.bin) { borderClass = 'border-l-emerald-500'; rowBgClass = 'bg-emerald-50/25'; statusSubtext = '<span class="text-[11px] font-semibold text-emerald-700">Ready</span>'; }
    else if (needsBin) { borderClass = 'border-l-amber-500'; rowBgClass = 'bg-amber-50/40'; statusSubtext = '<span class="text-[11px] font-bold text-amber-700">Needs Bin</span>'; }
    else { borderClass = 'border-l-rose-500'; statusSubtext = '<span class="text-[11px] font-semibold text-rose-600">Needs Cart</span>'; }
  } else {
    if (needsBin) { borderClass = 'border-l-amber-500'; rowBgClass = 'bg-amber-50/40'; statusSubtext = '<span class="text-[11px] font-bold text-amber-700">Needs Bin</span>'; }
    else if (s.cart && s.bin) { borderClass = 'border-l-emerald-500'; rowBgClass = 'bg-sky-50/30'; statusSubtext = '<span class="text-[11px] font-semibold text-emerald-700">Extra Ready</span>'; }
    else { borderClass = 'border-l-sky-400'; statusSubtext = '<span class="text-[11px] font-medium text-sky-600">Optional</span>'; }
  }

  const cartBtnClass = s.cart ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm' : 'bg-slate-50 text-slate-600 border-slate-300 hover:bg-slate-100';
  const binBtnClass = s.bin ? 'bg-teal-600 text-white border-teal-700 shadow-sm' : (needsBin ? 'bg-amber-50 text-amber-900 border-2 border-amber-500 shadow-xs ring-2 ring-amber-200/70' : 'bg-slate-50 text-slate-600 border-slate-300 hover:bg-slate-100');
  const declinedBtnHTML = aisle.required ? `<button type="button" data-action="toggle-declined" data-key="${aisle.key}" class="min-h-[44px] px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 transition active:scale-95 ${s.declined ? 'bg-purple-600 text-white border-purple-700 shadow-sm' : 'bg-slate-50 text-slate-500 border-slate-300 hover:bg-slate-100'}"><span>Declined</span></button>` : '';

  return `
    <div class="border-l-[6px] ${borderClass} ${rowBgClass} px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-100 last:border-b-0 transition-colors">
      <div class="flex items-center justify-between sm:justify-start gap-2.5 min-w-[115px]">
        <span class="text-sm sm:text-base font-extrabold tracking-tight ${s.declined ? 'text-slate-500' : 'text-slate-900'}">${aisle.label}</span>
        ${statusSubtext}
      </div>
      <div class="grid ${aisle.required ? 'grid-cols-3' : 'grid-cols-2'} sm:flex items-center gap-2 w-full sm:w-auto">
        <button type="button" data-action="toggle-cart" data-key="${aisle.key}" class="min-h-[44px] px-2.5 sm:px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition active:scale-95 ${cartBtnClass}"><span>Cart</span></button>
        <button type="button" data-action="toggle-bin" data-key="${aisle.key}" class="min-h-[44px] px-2.5 sm:px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition active:scale-95 ${binBtnClass}"><span>Jiffy Bin</span></button>
        ${declinedBtnHTML}
      </div>
    </div>
  `;
}

function renderClusters() {
  const visibleClusters = CLUSTERS.filter((c) => state.activeCluster === 'ALL' || state.activeCluster === c.id);
  let renderedSections = 0;
  const htmlParts = [];

  visibleClusters.forEach((cluster) => {
    const filteredAisles = state.missingOnly ? cluster.aisles.filter((a) => isAisleMissing(a)) : cluster.aisles;
    if (state.missingOnly && filteredAisles.length === 0) return;
    renderedSections++;

    const totalAisles = cluster.aisles.length;
    let readyCount = 0, extraCartsCount = 0, clusterMissingBins = 0;
    cluster.aisles.forEach((a) => {
      const s = getAisleState(a.key);
      if (cluster.required) { if ((s.cart && s.bin) || s.declined) readyCount++; }
      else if (s.cart) extraCartsCount++;
      if (s.cart && !s.bin) clusterMissingBins++;
    });

    const isCollapsed = Boolean(state.collapsed[cluster.id]) && !state.missingOnly;
    const headerBg = cluster.required ? 'bg-slate-800 text-white' : 'bg-sky-900 text-white';
    const badgeHTML = cluster.required
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-400/20 text-amber-300 border border-amber-400/30">Required</span>'
      : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-sky-400/20 text-sky-200 border border-sky-300/30">P2B Optional</span>';
    const progressBadgeHTML = cluster.required
      ? `<span class="px-2.5 py-1 rounded-lg text-xs font-bold ${readyCount === totalAisles ? 'bg-emerald-500 text-white' : 'bg-white/15 text-white'}">${readyCount}/${totalAisles} Ready</span>`
      : `<span class="px-2.5 py-1 rounded-lg text-xs font-bold bg-white/15 text-sky-100">${extraCartsCount} Extra</span>`;
    const missingBinAlertHTML = clusterMissingBins > 0 ? `<span class="px-2 py-1 rounded-lg text-[11px] font-bold bg-amber-400 text-slate-950">${clusterMissingBins} No Bin</span>` : '';
    const quickActionBarHTML = cluster.required && !isCollapsed
      ? `<div class="bg-slate-50 border-b border-slate-200 px-3 py-2 flex items-center justify-between gap-2"><span class="text-[11px] font-medium text-slate-500">Quick action for Cluster ${cluster.id}:</span><button type="button" data-action="mark-all-cluster" data-cluster="${cluster.id}" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 active:scale-95 transition">Mark All Cart + Bin</button></div>`
      : '';

    htmlParts.push(`
      <section class="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div data-action="toggle-collapse" data-cluster="${cluster.id}" role="button" tabindex="0" class="${headerBg} px-3.5 py-3 flex items-center justify-between gap-2 cursor-pointer select-none">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-xl ${cluster.required ? 'bg-white/15' : 'bg-sky-500/30'} flex items-center justify-center text-lg font-extrabold shrink-0">${cluster.id}</div>
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap"><h2 class="text-sm sm:text-base font-extrabold tracking-tight">Cluster ${cluster.id}</h2>${badgeHTML}</div>
              <p class="text-[11px] text-slate-300 font-medium">Racks 1&ndash;${cluster.racks} &bull; ${totalAisles} Aisles</p>
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">${missingBinAlertHTML}${progressBadgeHTML}</div>
        </div>
        ${isCollapsed ? '' : `${quickActionBarHTML}<div class="divide-y divide-slate-100">${filteredAisles.map((a) => buildAisleRowHTML(a)).join('')}</div>`}
      </section>
    `);
  });

  elClustersContainer.innerHTML = htmlParts.join('');
  elEmptyState.classList.toggle('hidden', renderedSections !== 0);
}

function renderAll() { renderDashboard(); renderFilterBar(); renderClusters(); }

// Stow & Modal Event Listeners
elClusterPills.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-filter-cluster]');
  if (!btn) return;
  state.activeCluster = btn.getAttribute('data-filter-cluster');
  renderAll();
});
elBtnMissingOnly.addEventListener('click', () => { state.missingOnly = !state.missingOnly; renderAll(); });
elBtnClearFilters.addEventListener('click', () => { state.activeCluster = 'ALL'; state.missingOnly = false; renderAll(); });
elClustersContainer.addEventListener('click', (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const action = target.getAttribute('data-action');
  if (action === 'toggle-collapse') {
    const cid = target.getAttribute('data-cluster');
    state.collapsed[cid] = !state.collapsed[cid];
    saveState(false);
    return renderClusters();
  }
  if (action === 'mark-all-cluster') {
    const cid = target.getAttribute('data-cluster');
    const cluster = CLUSTERS.find((c) => c.id === cid);
    if (!cluster) return;
    previousAislesSnapshot = JSON.parse(JSON.stringify(state.aisles));
    previousAuditSnapshot = null;
    cluster.aisles.forEach((a) => { if (!getAisleState(a.key).declined) state.aisles[a.key] = { cart: true, bin: true, declined: false }; });
    saveState(); renderAll();
    return showToast(`Cluster ${cid} marked Cart + Bin`, true);
  }
  const key = target.getAttribute('data-key');
  if (!key) return;
  const cur = { ...getAisleState(key) };
  if (action === 'toggle-cart') { cur.cart = !cur.cart; if (cur.cart) cur.declined = false; }
  else if (action === 'toggle-bin') { cur.bin = !cur.bin; if (cur.bin) cur.declined = false; }
  else if (action === 'toggle-declined') { cur.declined = !cur.declined; if (cur.declined) { cur.cart = false; cur.bin = false; } }
  state.aisles[key] = cur;
  saveState(); renderAll();
});

elToastUndo.addEventListener('click', () => {
  if (previousAuditSnapshot) {
    state.auditAisles = previousAuditSnapshot;
    previousAuditSnapshot = null;
    saveAuditState();
    renderAuditAll();
    showToast('Audit action undone', false);
  } else if (previousAislesSnapshot) {
    state.aisles = previousAislesSnapshot; previousAislesSnapshot = null;
    saveState(); renderAll(); showToast('Action undone', false);
  }
});
elBtnDismissBanner.addEventListener('click', () => elConfigBanner.classList.add('hidden'));
elBtnResetShift.addEventListener('click', () => { elResetModal.classList.remove('hidden'); elResetModal.classList.add('flex'); });
elBtnCancelReset.addEventListener('click', () => { elResetModal.classList.add('hidden'); elResetModal.classList.remove('flex'); });
elBtnConfirmReset.addEventListener('click', () => {
  previousAislesSnapshot = JSON.parse(JSON.stringify(state.aisles));
  previousAuditSnapshot = null;
  state.aisles = {}; saveState();
  elResetModal.classList.add('hidden'); elResetModal.classList.remove('flex');
  renderAll(); showToast('Shift checklist reset', true);
});
elBtnCopySummary.addEventListener('click', async () => {
  const text = generateShiftSummary();
  if (await copyTextToClipboard(text)) showToast('Shift summary copied for Slack!', false);
  else openSummaryModal(text);
});
elBtnSelectSummary.addEventListener('click', () => { elSummaryTextarea.focus(); elSummaryTextarea.select(); });
elBtnCloseSummary.addEventListener('click', closeSummaryModal);
elBtnCloseSummaryX.addEventListener('click', closeSummaryModal);

// -----------------------------------------------------------------------
// 9. TAB 4: ASSOCIATES DIRECTORY & QUICK-SEARCH AUTOCOMPLETE
// -----------------------------------------------------------------------
function isAssociateIncomplete(assoc) {
  const hasName = Boolean(assoc && assoc.name && assoc.name.trim());
  const hasLogin = Boolean(assoc && assoc.login && assoc.login.trim());
  return !hasName || !hasLogin;
}

function getAssociateMissingLabel(assoc) {
  const hasName = Boolean(assoc && assoc.name && assoc.name.trim());
  const hasLogin = Boolean(assoc && assoc.login && assoc.login.trim());
  if (!hasName && !hasLogin) return 'Name & ID';
  if (!hasName) return 'Name';
  if (!hasLogin) return 'ID';
  return '';
}

function resetAssociateForm() {
  state.editingAssociateId = null;
  elAssocName.value = '';
  elAssocLogin.value = '';
  elAssocFormTitle.textContent = 'Add Associate';
  elBtnSaveAssociate.textContent = '+ Add to Directory';
  elBtnCancelEditAssociate.classList.add('hidden');
}

function renderAssociates() {
  const total = state.associates.length;
  const incompleteTotal = state.associates.filter(isAssociateIncomplete).length;

  elTabBadgeAssociates.textContent = total;
  elAssocTotalCount.textContent = total;
  elAssocIncompleteCount.textContent = incompleteTotal;
  elAssocIncompleteSummary.classList.toggle('hidden', incompleteTotal === 0);
  elAssocIncompleteFilterCount.textContent = incompleteTotal;

  elBtnAssocIncompleteOnly.setAttribute('aria-pressed', String(state.assocIncompleteOnly));
  elBtnAssocIncompleteOnly.className = state.assocIncompleteOnly
    ? 'shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-amber-500 text-slate-950 border-amber-600 shadow-sm'
    : 'shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-white text-slate-700 border-slate-300 hover:bg-slate-100';
  elAssocIncompleteFilterCount.className = state.assocIncompleteOnly
    ? 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-900/15 text-slate-950'
    : 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-900';

  const query = elAssocSearch.value.trim().toLowerCase();
  elBtnClearAssocSearch.classList.toggle('hidden', !query);

  const filtered = state.associates.filter((a) => {
    if (state.assocIncompleteOnly && !isAssociateIncomplete(a)) return false;
    if (!query) return true;
    const name = (a.name || '').toLowerCase();
    const login = (a.login || '').toLowerCase();
    const label = formatAssociateLabel(a).toLowerCase();
    return name.includes(query) || login.includes(query) || label.includes(query);
  });

  if (filtered.length === 0) {
    elAssocList.innerHTML = '';
    elAssocEmptyState.classList.remove('hidden');
    if (state.assocIncompleteOnly && !query && total > 0) {
      elAssocEmptyTitle.textContent = 'All Associates Complete!';
      elAssocEmptySub.textContent = 'Every associate in your directory has both a name and a login/ID.';
    } else if (state.assocIncompleteOnly && query) {
      elAssocEmptyTitle.textContent = 'No matching incomplete associates.';
      elAssocEmptySub.textContent = `No incomplete entries match "${elAssocSearch.value.trim()}".`;
    } else if (query) {
      elAssocEmptyTitle.textContent = 'No matching associates found.';
      elAssocEmptySub.textContent = `No entries match "${elAssocSearch.value.trim()}". Try another search or add them above.`;
    } else {
      elAssocEmptyTitle.textContent = 'No associates logged yet.';
      elAssocEmptySub.textContent = 'Add associates above, or log a Shoutout / PPE checkout to build your directory automatically.';
    }
    return;
  }

  elAssocEmptyState.classList.add('hidden');
  elAssocList.innerHTML = filtered.map((a) => {
    const primary = a.name || a.login || 'Unnamed';
    const initial = primary.trim().charAt(0).toUpperCase() || '?';
    const isEditing = state.editingAssociateId === a.id;
    const incomplete = isAssociateIncomplete(a);
    const missingLabel = getAssociateMissingLabel(a);

    const idPill = a.login
      ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 font-mono">@${escapeHtml(a.login)}</span>`
      : '';

    const incompleteBadge = incomplete
      ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300"><svg class="w-3 h-3 text-amber-600 shrink-0" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>Incomplete &bull; Needs ${escapeHtml(missingLabel)}</span>`
      : '';

    const subHint = incomplete
      ? `<p class="text-[11px] text-amber-800/90 font-medium mt-0.5">More info needed — tap Edit to add ${escapeHtml(missingLabel.toLowerCase())}</p>`
      : '';

    const rowBg = isEditing
      ? 'bg-amber-50/90'
      : (incomplete ? 'bg-amber-50/35 hover:bg-amber-50/70' : 'hover:bg-slate-50/70');
    const rowBorder = incomplete ? 'border-l-4 border-l-amber-400' : '';
    const avatarStyle = incomplete
      ? 'bg-amber-100 text-amber-900 border border-amber-300'
      : 'bg-slate-900 text-amber-400';

    return `
      <div class="px-4 py-3 flex items-center justify-between gap-3 ${rowBg} ${rowBorder} transition">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-9 h-9 rounded-xl ${avatarStyle} font-extrabold text-xs flex items-center justify-center shrink-0">
            ${escapeHtml(initial)}
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-sm font-extrabold text-slate-900 truncate">${escapeHtml(primary)}</span>
              ${idPill}
              ${incompleteBadge}
            </div>
            ${subHint}
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" data-edit-assoc="${escapeHtml(a.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold ${incomplete ? 'bg-amber-400 text-slate-950 border border-amber-500/50 hover:bg-amber-300' : 'bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200'} active:scale-95 transition">Edit</button>
          <button type="button" data-delete-assoc="${escapeHtml(a.id)}" aria-label="Remove associate" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 transition">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
      </div>
    `;
  }).join('');
}

async function handleSaveAssociate() {
  const name = elAssocName.value.trim();
  const login = elAssocLogin.value.trim();
  if (!name && !login) {
    showToast('Enter an associate name, login/ID, or both', false);
    elAssocName.focus();
    return;
  }

  const dup = state.associates.find((a) => {
    if (state.editingAssociateId && a.id === state.editingAssociateId) return false;
    const sameLogin = login && a.login && a.login.trim().toLowerCase() === login.toLowerCase();
    const sameNameOnly = !login && !a.login && name && a.name && a.name.trim().toLowerCase() === name.toLowerCase();
    return sameLogin || sameNameOnly;
  });

  if (dup) {
    showToast(`Already in directory: ${formatAssociateLabel(dup)}`, false);
    return;
  }

  if (state.editingAssociateId) {
    await updateAssociateRecord(state.editingAssociateId, { name, login });
    showToast(`Updated ${formatAssociateLabel({ name, login })}`, false);
    resetAssociateForm();
  } else {
    const created = await createAssociateRecord({ name, login });
    showToast(`Added ${formatAssociateLabel(created)} to Associates`, false);
    resetAssociateForm();
  }
}

elBtnSaveAssociate.addEventListener('click', handleSaveAssociate);
elBtnCancelEditAssociate.addEventListener('click', resetAssociateForm);

elBtnImportAssociates.addEventListener('click', async () => {
  elBtnImportAssociates.disabled = true;
  elBtnImportAssociatesLabel.textContent = 'Importing...';

  try {
    const rawValues = [];

    if (recognitionsColRef) {
      try {
        const recSnap = await getDocs(recognitionsColRef);
        recSnap.forEach((d) => {
          const val = (d.data().associate || '').trim();
          if (val) rawValues.push(val);
        });
      } catch (err) {
        console.warn('Could not read recognitions for import:', err);
      }
    } else {
      state.recognitions.forEach((r) => {
        const val = (r.associate || '').trim();
        if (val) rawValues.push(val);
      });
    }

    if (ppeCheckoutsColRef) {
      try {
        const ppeSnap = await getDocs(ppeCheckoutsColRef);
        ppeSnap.forEach((d) => {
          const val = (d.data().associate || '').trim();
          if (val) rawValues.push(val);
        });
      } catch (err) {
        console.warn('Could not read PPE checkouts for import:', err);
      }
    } else {
      state.ppeCheckouts.forEach((c) => {
        const val = (c.associate || '').trim();
        if (val) rawValues.push(val);
      });
    }

    const seen = new Set();
    const uniqueValues = [];
    rawValues.forEach((val) => {
      const key = val.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueValues.push(val);
      }
    });

    if (uniqueValues.length === 0) {
      showToast('No associates found in saved logs', false);
      return;
    }

    let addedCount = 0;
    for (const raw of uniqueValues) {
      if (!findAssociateMatch(raw)) {
        const parsed = parseAssociateInput(raw);
        if (parsed.name || parsed.login) {
          await createAssociateRecord(parsed);
          addedCount++;
        }
      }
    }

    if (addedCount > 0) {
      showToast(`Imported ${addedCount} associate${addedCount === 1 ? '' : 's'} from saved logs!`, false);
    } else {
      showToast('All associates from saved logs are already in the directory', false);
    }
  } finally {
    elBtnImportAssociates.disabled = false;
    elBtnImportAssociatesLabel.textContent = 'Import from Logs';
  }
});
[elAssocName, elAssocLogin].forEach((input) => {
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveAssociate();
    }
  });
});

elAssocSearch.addEventListener('input', renderAssociates);
elBtnClearAssocSearch.addEventListener('click', () => {
  elAssocSearch.value = '';
  renderAssociates();
  elAssocSearch.focus();
});
elBtnAssocIncompleteOnly.addEventListener('click', () => {
  state.assocIncompleteOnly = !state.assocIncompleteOnly;
  renderAssociates();
});

elAssocList.addEventListener('click', async (e) => {
  const editBtn = e.target.closest('[data-edit-assoc]');
  if (editBtn) {
    const id = editBtn.getAttribute('data-edit-assoc');
    const assoc = state.associates.find((a) => a.id === id);
    if (!assoc) return;
    state.editingAssociateId = id;
    elAssocName.value = assoc.name || '';
    elAssocLogin.value = assoc.login || '';
    elAssocFormTitle.textContent = 'Edit Associate';
    elBtnSaveAssociate.textContent = 'Save Changes';
    elBtnCancelEditAssociate.classList.remove('hidden');
    renderAssociates();
    if (!assoc.name) elAssocName.focus();
    else if (!assoc.login) elAssocLogin.focus();
    else elAssocName.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  const delBtn = e.target.closest('[data-delete-assoc]');
  if (delBtn) {
    const id = delBtn.getAttribute('data-delete-assoc');
    const assoc = state.associates.find((a) => a.id === id);
    if (state.editingAssociateId === id) resetAssociateForm();
    await deleteAssociateRecord(id);
    if (assoc) showToast(`Removed ${formatAssociateLabel(assoc)}`, false);
  }
});

function setupAssociateAutocomplete(inputEl, dropdownEl, onSelect) {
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

    currentMatches = state.associates.filter((a) => {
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

setupAssociateAutocomplete(elSoAssociate, elSoAssociateDropdown);
setupAssociateAutocomplete(elPpeAssociate, elPpeAssociateDropdown, (val) => checkRepeatOffender(val));
setupAssociateAutocomplete(elWarnAssociate, elWarnAssociateDropdown, (val) => updateWarnAssociateAlert(val));

// -----------------------------------------------------------------------
// 10. TAB 5: SAFETY WARNINGS (14-DAY ROLLING TRACKER & MANAGER ALERTS)
// -----------------------------------------------------------------------
function loadLocalWarnings() {
  try {
    const raw = localStorage.getItem(WARNINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        state.warnings = parsed.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
      }
    }
  } catch (err) {}
}

function saveLocalWarnings() {
  try {
    localStorage.setItem(WARNINGS_STORAGE_KEY, JSON.stringify(state.warnings));
  } catch (err) {}
}

function isWarningActive(warning, nowMs = Date.now()) {
  if (!warning || !warning.timestamp) return false;
  const ts = new Date(warning.timestamp).getTime();
  if (Number.isNaN(ts)) return false;
  return nowMs - ts < WARNING_WINDOW_MS;
}

function getWarningDaysRemaining(warning, nowMs = Date.now()) {
  const ts = new Date(warning.timestamp).getTime();
  if (Number.isNaN(ts)) return 0;
  const remainingMs = ts + WARNING_WINDOW_MS - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
}

function formatWarningDate(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' +
      d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch (err) {
    return '';
  }
}

function getAssociateCanonicalInfo(rawName) {
  const clean = (rawName || '').trim();
  const match = findAssociateMatch(clean);
  if (match) {
    return { key: `assoc:${match.id}`, label: formatAssociateLabel(match) };
  }
  return { key: `raw:${clean.toLowerCase()}`, label: clean };
}

function getActiveWarningsByAssociate(nowMs = Date.now()) {
  const map = new Map();
  state.warnings.forEach((w) => {
    if (!isWarningActive(w, nowMs)) return;
    const { key, label } = getAssociateCanonicalInfo(w.associate);
    if (!map.has(key)) {
      map.set(key, { key, label, warnings: [] });
    }
    map.get(key).warnings.push(w);
  });
  return map;
}

function getActiveWarningsForAssociateInput(rawInput, nowMs = Date.now()) {
  const clean = (rawInput || '').trim();
  if (!clean) return { label: '', warnings: [] };
  const target = getAssociateCanonicalInfo(clean);
  const byAssoc = getActiveWarningsByAssociate(nowMs);
  const entry = byAssoc.get(target.key);
  return {
    label: entry ? entry.label : target.label,
    warnings: entry ? entry.warnings : [],
  };
}

function formatManagerEscalationReport(label, activeList) {
  const lines = [
    `⚠️ Safety Manager Escalation — ${label}`,
    `Active Warnings (Past ${WARNING_WINDOW_DAYS} Days): ${activeList.length}`,
  ];
  activeList.forEach((w, idx) => {
    const daysLeft = getWarningDaysRemaining(w);
    const notePart = w.note ? ` — "${w.note}"` : '';
    lines.push(`${idx + 1}. ${w.infraction} (${formatWarningDate(w.timestamp)}, ${daysLeft}d left)${notePart}`);
  });
  return lines.join('\n');
}

function openWarnAlertModal(label, activeList) {
  elWarnAlertAssociate.textContent = label;
  elWarnAlertCount.textContent = activeList.length;
  currentAlertReportText = formatManagerEscalationReport(label, activeList);

  elWarnAlertDetails.innerHTML = activeList.map((w) => {
    const daysLeft = getWarningDaysRemaining(w);
    return `
      <div class="flex items-start justify-between gap-2 border-b border-rose-200/70 last:border-b-0 pb-1.5 last:pb-0">
        <div class="min-w-0">
          <span class="font-extrabold text-rose-900">${escapeHtml(w.infraction)}</span>
          ${w.note ? `<p class="text-[11px] text-rose-800/80 italic">"${escapeHtml(w.note)}"</p>` : ''}
        </div>
        <span class="text-[10px] font-bold text-rose-700 shrink-0">${escapeHtml(formatWarningDate(w.timestamp))} (${daysLeft}d left)</span>
      </div>
    `;
  }).join('');

  elWarnAlertModal.classList.remove('hidden');
  elWarnAlertModal.classList.add('flex');
}

function closeWarnAlertModal() {
  if (!elWarnAlertModal || elWarnAlertModal.classList.contains('hidden')) return;
  elWarnAlertModal.classList.add('hidden');
  elWarnAlertModal.classList.remove('flex');
}

function updateWarnAssociateAlert(rawInput) {
  const { label, warnings } = getActiveWarningsForAssociateInput(rawInput);
  if (!label || warnings.length === 0) {
    elWarnAssociateAlert.classList.add('hidden');
    return;
  }

  const count = warnings.length;
  if (count >= WARNING_ESCALATION_THRESHOLD) {
    elWarnAssociateAlert.className = 'rounded-xl px-3 py-2 text-xs font-semibold border bg-rose-50 border-rose-300 text-rose-900';
    elWarnAssociateAlert.textContent = `Manager Alert: ${label} already has ${count} active warning(s) in the last ${WARNING_WINDOW_DAYS} days. Bring infractions to a manager's attention!`;
  } else if (count === WARNING_ESCALATION_THRESHOLD - 1) {
    elWarnAssociateAlert.className = 'rounded-xl px-3 py-2 text-xs font-semibold border bg-amber-50 border-amber-300 text-amber-950';
    elWarnAssociateAlert.textContent = `Heads up: ${label} has ${count} active warnings in the last ${WARNING_WINDOW_DAYS} days. Logging another will reach ${WARNING_ESCALATION_THRESHOLD} and trigger a Manager Alert.`;
  } else {
    elWarnAssociateAlert.className = 'rounded-xl px-3 py-2 text-xs font-semibold border bg-slate-100 border-slate-200 text-slate-700';
    elWarnAssociateAlert.textContent = `${label} currently has ${count} active warning in the last ${WARNING_WINDOW_DAYS} days.`;
  }
  elWarnAssociateAlert.classList.remove('hidden');
}

async function createWarningRecord(entry) {
  if (warningsColRef && warningsCloudEnabled) {
    try {
      const docRef = await addDoc(warningsColRef, entry);
      const created = { id: docRef.id, ...entry };
      if (!state.warnings.some((w) => w.id === created.id)) {
        state.warnings = [created, ...state.warnings];
        saveLocalWarnings();
        renderWarnings();
      }
      return created;
    } catch (err) {
      console.warn('Could not save warning to Firestore, saving locally instead:', err);
      warningsCloudEnabled = false;
    }
  }

  const created = { id: `local-warn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ...entry };
  state.warnings = [created, ...state.warnings];
  saveLocalWarnings();
  renderWarnings();
  return created;
}

async function deleteWarningRecord(id) {
  if (db && warningsColRef && warningsCloudEnabled && !String(id).startsWith('local-warn-')) {
    try {
      await deleteDoc(doc(db, 'safetyWarnings', id));
    } catch (err) {
      console.warn('Could not delete warning from Firestore, removing locally:', err);
      warningsCloudEnabled = false;
    }
  }
  state.warnings = state.warnings.filter((w) => w.id !== id);
  saveLocalWarnings();
  renderWarnings();
}

function renderWarnings() {
  const nowMs = Date.now();
  const activeWarnings = state.warnings.filter((w) => isWarningActive(w, nowMs));
  const expiredWarnings = state.warnings.filter((w) => !isWarningActive(w, nowMs));
  const byAssoc = getActiveWarningsByAssociate(nowMs);

  const escalations = [...byAssoc.values()]
    .filter((g) => g.warnings.length >= WARNING_ESCALATION_THRESHOLD)
    .sort((a, b) => b.warnings.length - a.warnings.length || a.label.localeCompare(b.label));

  // Metrics & Menu Badge
  elWarnStatActive.textContent = activeWarnings.length;
  elWarnStatAlerts.textContent = escalations.length;
  elWarnStatExpired.textContent = expiredWarnings.length;
  elTabBadgeWarnings.textContent = activeWarnings.length;
  elTabBadgeWarnings.className = escalations.length > 0
    ? 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-500 text-white shrink-0'
    : 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700 shrink-0';

  // Manager Escalation Card
  elWarnEscalationCount.textContent = escalations.length;
  if (escalations.length > 0) {
    elWarnEscalationCard.classList.remove('hidden');
    elWarnEscalationList.innerHTML = escalations.map((group) => {
      const breakdown = group.warnings
        .map((w) => `${escapeHtml(w.infraction)} <span class="text-rose-500 font-normal">(${escapeHtml(formatWarningDate(w.timestamp))})</span>`)
        .join(' &bull; ');
      return `
        <div class="p-3.5 bg-rose-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="min-w-0 space-y-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-sm font-extrabold text-slate-900">${escapeHtml(group.label)}</span>
              <span class="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-600 text-white">${group.warnings.length} Active Warnings</span>
            </div>
            <p class="text-[11px] font-semibold text-rose-900 leading-snug">Bring infractions to a manager's attention.</p>
            <p class="text-[11px] font-semibold text-slate-600 leading-snug">${breakdown}</p>
          </div>
          <button type="button" data-copy-escalation="${escapeHtml(group.key)}" class="shrink-0 self-start sm:self-center px-3 py-1.5 rounded-lg text-[11px] font-extrabold bg-amber-400 text-slate-950 hover:bg-amber-300 active:scale-95 transition">Copy for Manager</button>
        </div>
      `;
    }).join('');
  } else {
    elWarnEscalationCard.classList.add('hidden');
  }

  // Filter Pills State
  document.querySelectorAll('.warn-filter-btn').forEach((btn) => {
    const isSel = btn.getAttribute('data-warn-filter') === state.warningFilter;
    btn.className = isSel
      ? 'warn-filter-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-900 text-white shadow-sm transition'
      : 'warn-filter-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-white/70 transition';
  });

  // Search & Filter Log
  const query = elWarnSearch.value.trim().toLowerCase();
  elBtnClearWarnSearch.classList.toggle('hidden', !query);

  const baseList = state.warningFilter === 'active'
    ? activeWarnings
    : (state.warningFilter === 'expired' ? expiredWarnings : state.warnings);

  const filtered = query
    ? baseList.filter((w) => {
        const canonical = getAssociateCanonicalInfo(w.associate).label.toLowerCase();
        return (
          (w.associate || '').toLowerCase().includes(query) ||
          canonical.includes(query) ||
          (w.infraction || '').toLowerCase().includes(query) ||
          (w.note || '').toLowerCase().includes(query)
        );
      })
    : baseList;

  elWarnLogSubtitle.textContent = `${activeWarnings.length} active warning${activeWarnings.length === 1 ? '' : 's'} in the past ${WARNING_WINDOW_DAYS} days`;

  if (filtered.length === 0) {
    elWarnLogList.innerHTML = '';
    elWarnEmptyState.classList.remove('hidden');
    if (query) {
      elWarnEmptyTitle.textContent = 'No matching warnings found.';
      elWarnEmptySub.textContent = `No warning entries match "${elWarnSearch.value.trim()}".`;
    } else if (state.warningFilter === 'expired') {
      elWarnEmptyTitle.textContent = 'No expired warnings yet.';
      elWarnEmptySub.textContent = 'Warnings older than 14 days appear here and no longer count toward tallies.';
    } else {
      elWarnEmptyTitle.textContent = 'No active warnings in the past 14 days.';
      elWarnEmptySub.textContent = 'Warnings logged above automatically expire from the tally after 14 days.';
    }
  } else {
    elWarnEmptyState.classList.add('hidden');
    elWarnLogList.innerHTML = filtered.map((w) => {
      const active = isWarningActive(w, nowMs);
      const canonical = getAssociateCanonicalInfo(w.associate);
      const activeCount = byAssoc.has(canonical.key) ? byAssoc.get(canonical.key).warnings.length : 0;
      const daysLeft = active ? getWarningDaysRemaining(w, nowMs) : 0;

      let tallyBadge = '';
      if (active) {
        if (activeCount >= WARNING_ESCALATION_THRESHOLD) {
          tallyBadge = `<span class="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-600 text-white">${activeCount} active &bull; Mgr. Alert</span>`;
        } else if (activeCount === WARNING_ESCALATION_THRESHOLD - 1) {
          tallyBadge = `<span class="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300">${activeCount}/${WARNING_ESCALATION_THRESHOLD} active</span>`;
        } else {
          tallyBadge = `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">${activeCount}/${WARNING_ESCALATION_THRESHOLD} active</span>`;
        }
      }

      const statusPill = active
        ? `<span class="text-[11px] font-semibold text-amber-700">${daysLeft === 1 ? '1 day left' : `${daysLeft} days left`}</span>`
        : `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-200 text-slate-600">Expired (&gt;14d)</span>`;

      return `
        <div class="p-3.5 flex items-start justify-between gap-3 ${active ? (activeCount >= WARNING_ESCALATION_THRESHOLD ? 'bg-rose-50/35 border-l-4 border-l-rose-500' : 'hover:bg-slate-50/60') : 'bg-slate-50/70 opacity-70'} transition">
          <div class="min-w-0 space-y-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-sm font-extrabold text-slate-900">${escapeHtml(canonical.label)}</span>
              ${tallyBadge}
              <span class="text-[11px] text-slate-400 font-medium">${escapeHtml(formatWarningDate(w.timestamp))}</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <span class="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${active ? 'bg-rose-100 text-rose-900 border border-rose-200' : 'bg-slate-200 text-slate-700'}">${escapeHtml(w.infraction)}</span>
              ${statusPill}
            </div>
            ${w.note ? `<p class="text-xs text-slate-600 italic">"${escapeHtml(w.note)}"</p>` : ''}
          </div>
          <button type="button" data-delete-warn="${escapeHtml(w.id)}" aria-label="Delete warning" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 transition shrink-0">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
      `;
    }).join('');
  }

  updateWarnAssociateAlert(elWarnAssociate.value);
}

function resetWarningInfractionChips() {
  state.selectedWarningInfraction = '';
  elWarnInfractionChips.querySelectorAll('.warn-chip').forEach((chip) => {
    chip.className = 'warn-chip min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 active:scale-[0.98] transition text-left flex items-center gap-2';
    const dot = chip.querySelector('.warn-chip-dot');
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-slate-300 shrink-0 warn-chip-dot';
  });
}

elWarnInfractionChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.warn-chip');
  if (!chip) return;
  const val = chip.getAttribute('data-infraction');
  resetWarningInfractionChips();
  state.selectedWarningInfraction = val;
  chip.className = 'warn-chip selected min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border border-rose-700 bg-rose-600 text-white shadow-sm active:scale-[0.98] transition text-left flex items-center gap-2';
  const dot = chip.querySelector('.warn-chip-dot');
  if (dot) dot.className = 'w-2 h-2 rounded-full bg-amber-300 shrink-0 warn-chip-dot';
});

elWarnAssociate.addEventListener('input', (e) => updateWarnAssociateAlert(e.target.value));

elBtnSaveWarning.addEventListener('click', async () => {
  const rawAssociate = elWarnAssociate.value.trim();
  const infraction = state.selectedWarningInfraction;
  const note = elWarnNote.value.trim();

  if (!rawAssociate) {
    showToast('Enter an associate login or name first', false);
    elWarnAssociate.focus();
    return;
  }
  if (!infraction) {
    showToast('Select an infraction type first', false);
    return;
  }

  const { label: associate, added } = await ensureAssociateInDirectory(rawAssociate);
  const entry = {
    associate,
    infraction,
    note,
    shiftDate: getShiftDateKey(),
    timestamp: new Date().toISOString(),
  };

  elWarnAssociate.value = '';
  elWarnNote.value = '';
  elWarnAssociateDropdown.classList.add('hidden');
  elWarnAssociateAlert.classList.add('hidden');
  resetWarningInfractionChips();

  await createWarningRecord(entry);

  const { label: canonicalLabel, warnings: activeList } = getActiveWarningsForAssociateInput(associate);
  const addedNote = added ? ' (added to Associates)' : '';

  if (activeList.length >= WARNING_ESCALATION_THRESHOLD) {
    openWarnAlertModal(canonicalLabel || associate, activeList);
    showToast(`Manager Alert: ${canonicalLabel || associate} has ${activeList.length} active warnings!`, false);
  } else {
    showToast(`Logged warning (${activeList.length}/${WARNING_ESCALATION_THRESHOLD} active) for ${associate}${addedNote}`, false);
  }
});

document.querySelectorAll('.warn-filter-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.warningFilter = btn.getAttribute('data-warn-filter');
    renderWarnings();
  });
});

elWarnSearch.addEventListener('input', renderWarnings);
elBtnClearWarnSearch.addEventListener('click', () => {
  elWarnSearch.value = '';
  renderWarnings();
  elWarnSearch.focus();
});

elWarnEscalationList.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copy-escalation]');
  if (!btn) return;
  const key = btn.getAttribute('data-copy-escalation');
  const group = getActiveWarningsByAssociate().get(key);
  if (!group) return;
  const text = formatManagerEscalationReport(group.label, group.warnings);
  if (await copyTextToClipboard(text)) showToast(`Copied manager escalation for ${group.label}!`, false);
  else openSummaryModal(text);
});

elWarnLogList.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-delete-warn]');
  if (!btn) return;
  const id = btn.getAttribute('data-delete-warn');
  await deleteWarningRecord(id);
  showToast('Warning removed', false);
});

elBtnCopyWarnings.addEventListener('click', async () => {
  const nowMs = Date.now();
  const activeWarnings = state.warnings.filter((w) => isWarningActive(w, nowMs));
  if (activeWarnings.length === 0) {
    showToast('No active warnings to copy', false);
    return;
  }
  const byAssoc = getActiveWarningsByAssociate(nowMs);
  const escalations = [...byAssoc.values()].filter((g) => g.warnings.length >= WARNING_ESCALATION_THRESHOLD);
  const dateStr = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });
  const lines = [
    `Safety Warnings Summary (14-Day Window) — ${dateStr}`,
    `Active Warnings: ${activeWarnings.length} | Manager Escalations (3+): ${escalations.length}`,
  ];
  if (escalations.length > 0) {
    lines.push('\n⚠️ Manager Attention Needed (3+ Active Warnings):');
    escalations.forEach((g) => {
      const list = g.warnings.map((w) => `${w.infraction} (${formatWarningDate(w.timestamp)})`).join(', ');
      lines.push(`• ${g.label} (${g.warnings.length} warnings) — ${list}`);
    });
  }
  lines.push('\nRecent Active Warnings:');
  activeWarnings.slice(0, 20).forEach((w) => {
    const label = getAssociateCanonicalInfo(w.associate).label;
    lines.push(`• ${label} — ${w.infraction} (${formatWarningDate(w.timestamp)}, ${getWarningDaysRemaining(w, nowMs)}d left)${w.note ? ` [${w.note}]` : ''}`);
  });
  const text = lines.join('\n');
  if (await copyTextToClipboard(text)) showToast('Safety warnings summary copied for Slack!', false);
  else openSummaryModal(text);
});

elBtnCopyWarnAlert.addEventListener('click', async () => {
  if (!currentAlertReportText) return;
  if (await copyTextToClipboard(currentAlertReportText)) showToast('Manager escalation copied for Slack!', false);
  else openSummaryModal(currentAlertReportText);
});
elBtnCloseWarnAlert.addEventListener('click', closeWarnAlertModal);
elWarnAlertModal.addEventListener('click', (e) => {
  if (e.target === elWarnAlertModal) closeWarnAlertModal();
});

window.addEventListener('hashchange', () => {
  const hashTab = window.location.hash.replace(/^#/, '');
  if (VALID_HUB_TABS.includes(hashTab) && hashTab !== state.activeTab) {
    switchHubTab(hashTab, { persist: true });
  }
});

// -----------------------------------------------------------------------
// 11. TAB 6: END-OF-STOW AUDIT (CLEANLINESS & BAG ZIPPING GRADING)
// -----------------------------------------------------------------------
function loadLocalAudit() {
  try {
    const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.aisles && typeof parsed.aisles === 'object') state.auditAisles = parsed.aisles;
        if (parsed.collapsed && typeof parsed.collapsed === 'object') state.auditCollapsed = parsed.collapsed;
      }
    }
  } catch (err) {}
}

function saveLocalAudit() {
  try {
    localStorage.setItem(
      AUDIT_STORAGE_KEY,
      JSON.stringify({ aisles: state.auditAisles, collapsed: state.auditCollapsed })
    );
  } catch (err) {}
}

async function saveAuditState(syncToCloud = true) {
  saveLocalAudit();
  if (!syncToCloud || !auditDocRef || !auditCloudEnabled) return;
  try {
    await setDoc(auditDocRef, { aisles: state.auditAisles, updatedAt: new Date().toISOString() }, { merge: false });
  } catch (err) {
    console.warn('Could not save End-of-Stow Audit to Firestore, saved locally:', err);
    auditCloudEnabled = false;
  }
}

function getAuditAisleState(key) {
  return state.auditAisles[key] || { clean: null, bagsTidy: null, bagsZipped: null };
}

function isAuditAisleChecked(s) {
  return Boolean(s.clean || s.bagsTidy || s.bagsZipped);
}

function hasAuditAisleIssue(s) {
  return s.clean === 'no' || s.bagsTidy === 'messy' || s.bagsZipped === 'partial' || s.bagsZipped === 'open';
}

function scoreToLetterGrade(pct) {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return '--';
  if (pct >= 90) return 'A';
  if (pct >= 80) return 'B';
  if (pct >= 70) return 'C';
  if (pct >= 60) return 'D';
  return 'F';
}

function getGradeTheme(letter) {
  switch (letter) {
    case 'A':
      return {
        card: 'rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 flex flex-col justify-between',
        letterText: 'text-2xl sm:text-3xl font-extrabold text-emerald-700 leading-none',
        subText: 'text-[11px] font-bold text-emerald-700',
        pill: 'bg-emerald-500 text-white',
        badge: 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-emerald-500 text-white shrink-0',
      };
    case 'B':
      return {
        card: 'rounded-xl bg-sky-50 border border-sky-200 px-3 py-2.5 flex flex-col justify-between',
        letterText: 'text-2xl sm:text-3xl font-extrabold text-sky-700 leading-none',
        subText: 'text-[11px] font-bold text-sky-700',
        pill: 'bg-sky-600 text-white',
        badge: 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-sky-600 text-white shrink-0',
      };
    case 'C':
      return {
        card: 'rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 flex flex-col justify-between',
        letterText: 'text-2xl sm:text-3xl font-extrabold text-amber-700 leading-none',
        subText: 'text-[11px] font-bold text-amber-800',
        pill: 'bg-amber-400 text-slate-950',
        badge: 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-400 text-slate-950 shrink-0',
      };
    case 'D':
      return {
        card: 'rounded-xl bg-amber-100 border border-amber-300 px-3 py-2.5 flex flex-col justify-between',
        letterText: 'text-2xl sm:text-3xl font-extrabold text-amber-900 leading-none',
        subText: 'text-[11px] font-bold text-amber-900',
        pill: 'bg-amber-600 text-white',
        badge: 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-600 text-white shrink-0',
      };
    case 'F':
      return {
        card: 'rounded-xl bg-rose-50 border border-rose-200 px-3 py-2.5 flex flex-col justify-between',
        letterText: 'text-2xl sm:text-3xl font-extrabold text-rose-700 leading-none',
        subText: 'text-[11px] font-bold text-rose-700',
        pill: 'bg-rose-600 text-white',
        badge: 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-600 text-white shrink-0',
      };
    default:
      return {
        card: 'rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 flex flex-col justify-between',
        letterText: 'text-2xl sm:text-3xl font-extrabold text-slate-700 leading-none',
        subText: 'text-[11px] font-bold text-slate-500',
        pill: 'bg-white/15 text-white',
        badge: 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700 shrink-0',
      };
  }
}

function getAuditZipScore(s) {
  if (s.bagsZipped === 'all') return 100;
  if (s.bagsZipped === 'partial') return 50;
  if (s.bagsZipped === 'open') return 0;
  return null;
}

function getAuditAisleScore(s) {
  const scores = [];
  if (s.clean === 'yes') scores.push(100);
  else if (s.clean === 'no') scores.push(0);

  if (s.bagsTidy === 'tidy') scores.push(100);
  else if (s.bagsTidy === 'messy') scores.push(0);

  const zipScore = getAuditZipScore(s);
  if (zipScore !== null) scores.push(zipScore);

  if (scores.length === 0) return null;
  return Math.round(scores.reduce((sum, val) => sum + val, 0) / scores.length);
}

function calculateAuditMetrics(clusterFilter = null) {
  let totalAisles = 0;
  let auditedAisles = 0;
  let issueAisles = 0;

  let cleanChecked = 0, cleanYes = 0, cleanNo = 0;
  let tidyChecked = 0, tidyCount = 0, messyCount = 0;
  let zipChecked = 0, zipScoreSum = 0;
  let allZipCount = 0, partialZipCount = 0, openZipCount = 0;

  const clusters = clusterFilter ? CLUSTERS.filter((c) => c.id === clusterFilter) : CLUSTERS;
  clusters.forEach((cluster) => {
    cluster.aisles.forEach((aisle) => {
      totalAisles++;
      const s = getAuditAisleState(aisle.key);
      if (isAuditAisleChecked(s)) auditedAisles++;
      if (hasAuditAisleIssue(s)) issueAisles++;

      if (s.clean === 'yes') { cleanChecked++; cleanYes++; }
      else if (s.clean === 'no') { cleanChecked++; cleanNo++; }

      if (s.bagsTidy === 'tidy') { tidyChecked++; tidyCount++; }
      else if (s.bagsTidy === 'messy') { tidyChecked++; messyCount++; }

      if (s.bagsZipped === 'all') allZipCount++;
      else if (s.bagsZipped === 'partial') partialZipCount++;
      else if (s.bagsZipped === 'open') openZipCount++;

      const zScore = getAuditZipScore(s);
      if (zScore !== null) {
        zipChecked++;
        zipScoreSum += zScore;
      }
    });
  });

  const cleanPct = cleanChecked > 0 ? Math.round((cleanYes / cleanChecked) * 100) : null;
  const tidyPct = tidyChecked > 0 ? Math.round((tidyCount / tidyChecked) * 100) : null;
  const zipPct = zipChecked > 0 ? Math.round(zipScoreSum / zipChecked) : null;

  const categoryScores = [cleanPct, tidyPct, zipPct].filter((v) => v !== null);
  const overallPct = categoryScores.length > 0
    ? Math.round(categoryScores.reduce((sum, val) => sum + val, 0) / categoryScores.length)
    : null;

  return {
    totalAisles,
    auditedAisles,
    issueAisles,
    cleanChecked,
    cleanYes,
    cleanNo,
    tidyChecked,
    tidyCount,
    messyCount,
    zipChecked,
    allZipCount,
    partialZipCount,
    openZipCount,
    cleanPct,
    tidyPct,
    zipPct,
    overallPct,
    cleanGrade: scoreToLetterGrade(cleanPct),
    tidyGrade: scoreToLetterGrade(tidyPct),
    zipGrade: scoreToLetterGrade(zipPct),
    overallGrade: scoreToLetterGrade(overallPct),
  };
}

function renderAuditDashboard() {
  const m = calculateAuditMetrics();
  const progressPct = m.totalAisles > 0 ? Math.round((m.auditedAisles / m.totalAisles) * 100) : 0;

  elAuditProgressText.textContent = `${m.auditedAisles} / ${m.totalAisles} aisles audited (${progressPct}%)`;
  elAuditProgressBar.style.width = `${progressPct}%`;

  // Overall Grade Tile
  const overallTheme = getGradeTheme(m.overallGrade);
  elAuditCardOverall.className = overallTheme.card;
  elAuditGradeOverall.className = overallTheme.letterText;
  elAuditGradeOverall.textContent = m.overallGrade;
  elAuditPctOverall.className = overallTheme.subText;
  elAuditPctOverall.textContent = m.overallPct !== null ? `${m.overallPct}%` : '--%';

  // Cleanliness Grade Tile
  const cleanTheme = getGradeTheme(m.cleanGrade);
  elAuditCardClean.className = cleanTheme.card;
  elAuditGradeClean.className = cleanTheme.letterText;
  elAuditGradeClean.textContent = m.cleanGrade;
  elAuditSubClean.className = cleanTheme.subText;
  elAuditSubClean.textContent = m.cleanChecked > 0 ? `${m.cleanYes}/${m.cleanChecked}` : '0/0';

  // Bag Tidiness Grade Tile
  const tidyTheme = getGradeTheme(m.tidyGrade);
  elAuditCardTidy.className = tidyTheme.card;
  elAuditGradeTidy.className = tidyTheme.letterText;
  elAuditGradeTidy.textContent = m.tidyGrade;
  elAuditSubTidy.className = tidyTheme.subText;
  elAuditSubTidy.textContent = m.tidyChecked > 0 ? `${m.tidyCount}/${m.tidyChecked}` : '0/0';

  // Bag Zipping Grade Tile
  const zipTheme = getGradeTheme(m.zipGrade);
  elAuditCardZip.className = zipTheme.card;
  elAuditGradeZip.className = zipTheme.letterText;
  elAuditGradeZip.textContent = m.zipGrade;
  elAuditSubZip.className = zipTheme.subText;
  elAuditSubZip.textContent = m.zipPct !== null ? `${m.zipPct}%` : '--%';

  // Hamburger Menu Grade Badge
  elTabBadgeAudit.textContent = m.overallGrade;
  elTabBadgeAudit.className = overallTheme.badge;

  // Quick Breakdown Counts
  elAuditStatDirty.textContent = m.cleanNo;
  elAuditStatTidy.textContent = m.tidyCount;
  elAuditStatAllZip.textContent = m.allZipCount;
  elAuditStatPartial.textContent = m.partialZipCount;
  elAuditStatOpen.textContent = m.openZipCount;
  elAuditIssuesCount.textContent = m.issueAisles;
}

function renderAuditFilterBar() {
  const pillOptions = ['ALL', ...CLUSTERS.map((c) => c.id)];
  elAuditClusterPills.innerHTML = pillOptions.map((opt) => {
    const isActive = state.auditCluster === opt;
    const classes = isActive
      ? 'shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition active:scale-95 border bg-slate-900 text-white border-slate-900 shadow-sm'
      : 'shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition active:scale-95 border bg-white text-slate-700 border-slate-200 hover:bg-slate-100';
    return `<button type="button" data-audit-cluster="${opt}" class="${classes}">${opt === 'ALL' ? 'All' : opt}</button>`;
  }).join('');

  elBtnAuditIssuesOnly.setAttribute('aria-pressed', String(state.auditIssuesOnly));
  elBtnAuditIssuesOnly.className = state.auditIssuesOnly
    ? 'shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-amber-500 text-slate-950 border-amber-600 shadow-sm'
    : 'shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200';
}

function buildAuditAisleRowHTML(aisle) {
  const s = getAuditAisleState(aisle.key);
  const score = getAuditAisleScore(s);
  const grade = scoreToLetterGrade(score);
  const issue = hasAuditAisleIssue(s);
  const checked = isAuditAisleChecked(s);

  let borderClass = 'border-l-slate-300';
  let rowBgClass = 'bg-white';
  if (checked) {
    if (grade === 'A') { borderClass = 'border-l-emerald-500'; rowBgClass = 'bg-emerald-50/25'; }
    else if (grade === 'B') { borderClass = 'border-l-sky-500'; rowBgClass = 'bg-sky-50/30'; }
    else if (grade === 'C' || grade === 'D') { borderClass = 'border-l-amber-500'; rowBgClass = 'bg-amber-50/35'; }
    else { borderClass = 'border-l-rose-500'; rowBgClass = 'bg-rose-50/35'; }
  }

  const gradeTheme = getGradeTheme(grade);
  const gradeBadge = checked
    ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-extrabold ${gradeTheme.pill}">Grade ${grade}</span>`
    : `<span class="text-[10px] font-semibold text-slate-400">Unchecked</span>`;

  const btnBase = 'min-h-[36px] px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition active:scale-95';
  const btnIdle = 'bg-slate-50 text-slate-600 border-slate-300 hover:bg-slate-100';

  const cleanYesCls = s.clean === 'yes' ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm' : btnIdle;
  const cleanNoCls = s.clean === 'no' ? 'bg-rose-600 text-white border-rose-700 shadow-sm' : btnIdle;

  const tidyCls = s.bagsTidy === 'tidy' ? 'bg-teal-600 text-white border-teal-700 shadow-sm' : btnIdle;
  const messyCls = s.bagsTidy === 'messy' ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-sm' : btnIdle;

  const zipAllCls = s.bagsZipped === 'all' ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm' : btnIdle;
  const zipPartialCls = s.bagsZipped === 'partial' ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-sm' : btnIdle;
  const zipOpenCls = s.bagsZipped === 'open' ? 'bg-rose-600 text-white border-rose-700 shadow-sm' : btnIdle;

  return `
    <div class="border-l-[6px] ${borderClass} ${rowBgClass} px-3 py-3 space-y-2.5 border-b border-slate-100 last:border-b-0 transition-colors">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="text-sm sm:text-base font-extrabold tracking-tight text-slate-900">${aisle.label}</span>
          ${gradeBadge}
        </div>
        ${issue ? '<span class="text-[10px] font-bold text-rose-600 uppercase tracking-wider">Needs Attention</span>' : ''}
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <!-- 1. Aisle Cleanliness (Yes / No) -->
        <div class="space-y-1">
          <span class="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Clean Aisle?</span>
          <div class="grid grid-cols-2 gap-1.5">
            <button type="button" data-audit-action="clean" data-audit-val="yes" data-key="${aisle.key}" class="${btnBase} ${cleanYesCls}">Yes</button>
            <button type="button" data-audit-action="clean" data-audit-val="no" data-key="${aisle.key}" class="${btnBase} ${cleanNoCls}">No</button>
          </div>
        </div>

        <!-- 2. Bags Tidy at a Glance -->
        <div class="space-y-1">
          <span class="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Bags Glance</span>
          <div class="grid grid-cols-2 gap-1.5">
            <button type="button" data-audit-action="bagsTidy" data-audit-val="tidy" data-key="${aisle.key}" class="${btnBase} ${tidyCls}">Tidy</button>
            <button type="button" data-audit-action="bagsTidy" data-audit-val="messy" data-key="${aisle.key}" class="${btnBase} ${messyCls}">Not Tidy</button>
          </div>
        </div>

        <!-- 3. Bag Zipping Status -->
        <div class="space-y-1">
          <span class="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Bag Zipping</span>
          <div class="grid grid-cols-3 gap-1">
            <button type="button" data-audit-action="bagsZipped" data-audit-val="all" data-key="${aisle.key}" class="${btnBase} px-1.5 ${zipAllCls}">All</button>
            <button type="button" data-audit-action="bagsZipped" data-audit-val="partial" data-key="${aisle.key}" class="${btnBase} px-1.5 ${zipPartialCls}">Partial</button>
            <button type="button" data-audit-action="bagsZipped" data-audit-val="open" data-key="${aisle.key}" class="${btnBase} px-1.5 ${zipOpenCls}">Open</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderAuditClusters() {
  const visibleClusters = CLUSTERS.filter((c) => state.auditCluster === 'ALL' || state.auditCluster === c.id);
  let renderedSections = 0;
  const htmlParts = [];

  visibleClusters.forEach((cluster) => {
    const filteredAisles = state.auditIssuesOnly
      ? cluster.aisles.filter((a) => hasAuditAisleIssue(getAuditAisleState(a.key)))
      : cluster.aisles;
    if (state.auditIssuesOnly && filteredAisles.length === 0) return;
    renderedSections++;

    const cm = calculateAuditMetrics(cluster.id);
    const gradeTheme = getGradeTheme(cm.overallGrade);
    const isCollapsed = Boolean(state.auditCollapsed[cluster.id]) && !state.auditIssuesOnly;

    const gradePill = cm.overallGrade !== '--'
      ? `<span class="px-2.5 py-1 rounded-lg text-xs font-extrabold ${gradeTheme.pill}">Grade ${cm.overallGrade}</span>`
      : '';
    const progressPill = `<span class="px-2.5 py-1 rounded-lg text-xs font-bold bg-white/15 text-white">${cm.auditedAisles}/${cm.totalAisles}</span>`;
    const quickBar = !isCollapsed
      ? `<div class="bg-slate-50 border-b border-slate-200 px-3 py-2 flex items-center justify-between gap-2"><span class="text-[11px] font-medium text-slate-500">Quick fill Cluster ${cluster.id}:</span><button type="button" data-audit-action="mark-all-pass" data-cluster="${cluster.id}" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 active:scale-95 transition">Mark All Clean + Zipped</button></div>`
      : '';

    htmlParts.push(`
      <section class="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div data-audit-action="toggle-collapse" data-cluster="${cluster.id}" role="button" tabindex="0" class="bg-slate-800 text-white px-3.5 py-3 flex items-center justify-between gap-2 cursor-pointer select-none">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center text-lg font-extrabold shrink-0">${cluster.id}</div>
            <div class="min-w-0">
              <h2 class="text-sm sm:text-base font-extrabold tracking-tight">Cluster ${cluster.id}</h2>
              <p class="text-[11px] text-slate-300 font-medium">Racks 1&ndash;${cluster.racks} &bull; ${cluster.aisles.length} Aisles</p>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">${gradePill}${progressPill}</div>
        </div>
        ${isCollapsed ? '' : `${quickBar}<div class="divide-y divide-slate-100">${filteredAisles.map((a) => buildAuditAisleRowHTML(a)).join('')}</div>`}
      </section>
    `);
  });

  elAuditClustersContainer.innerHTML = htmlParts.join('');
  elAuditEmptyState.classList.toggle('hidden', renderedSections !== 0);
}

function renderAuditAll() {
  renderAuditDashboard();
  renderAuditFilterBar();
  renderAuditClusters();
}

function generateAuditSlackSummary() {
  const m = calculateAuditMetrics();
  const timestamp = new Date().toLocaleString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  const dirtyAisles = [], messyBagAisles = [], partialBagAisles = [], openBagAisles = [];

  CLUSTERS.forEach((cluster) => {
    cluster.aisles.forEach((aisle) => {
      const s = getAuditAisleState(aisle.key);
      if (s.clean === 'no') dirtyAisles.push(aisle.label);
      if (s.bagsTidy === 'messy') messyBagAisles.push(aisle.label);
      if (s.bagsZipped === 'partial') partialBagAisles.push(aisle.label);
      if (s.bagsZipped === 'open') openBagAisles.push(aisle.label);
    });
  });

  const fmt = (arr) => (arr.length > 0 ? arr.join(', ') : 'None');
  const lines = [
    `End-of-Stow Audit — Aisle Cleanliness, Bag Tidiness & Bag Zipping (${timestamp})`,
    `Overall Grade: ${m.overallGrade}${m.overallPct !== null ? ` (${m.overallPct}%)` : ''} | Audited: ${m.auditedAisles}/${m.totalAisles} aisles`,
    `• Aisle Cleanliness: Grade ${m.cleanGrade}${m.cleanPct !== null ? ` (${m.cleanYes}/${m.cleanChecked} clean, ${m.cleanPct}%)` : ''}`,
    `• Bag Tidiness: Grade ${m.tidyGrade}${m.tidyPct !== null ? ` (${m.tidyCount}/${m.tidyChecked} tidy, ${m.tidyPct}%)` : ''}`,
    `• Bag Zipping: Grade ${m.zipGrade}${m.zipPct !== null ? ` (${m.zipPct}%)` : ''} — All Zipped: ${m.allZipCount}, Partial: ${m.partialZipCount}, Open: ${m.openZipCount}`,
    `Packages on Floor / Dirty Aisles (${dirtyAisles.length}): ${fmt(dirtyAisles)}`,
    `Bags Not Tidy (${messyBagAisles.length}): ${fmt(messyBagAisles)}`,
    `Partially Zipped Bags (${partialBagAisles.length}): ${fmt(partialBagAisles)}`,
    `Open Bags (${openBagAisles.length}): ${fmt(openBagAisles)}`,
  ];

  const clusterGrades = CLUSTERS.map((c) => {
    const cm = calculateAuditMetrics(c.id);
    return cm.overallGrade !== '--' ? `${c.id}: ${cm.overallGrade}` : null;
  }).filter(Boolean);
  if (clusterGrades.length > 0) {
    lines.push(`Cluster Grades: ${clusterGrades.join(' | ')}`);
  }

  return lines.join('\n');
}

elAuditClusterPills.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-audit-cluster]');
  if (!btn) return;
  state.auditCluster = btn.getAttribute('data-audit-cluster');
  renderAuditAll();
});

elBtnAuditIssuesOnly.addEventListener('click', () => {
  state.auditIssuesOnly = !state.auditIssuesOnly;
  renderAuditAll();
});

elBtnAuditClearFilters.addEventListener('click', () => {
  state.auditCluster = 'ALL';
  state.auditIssuesOnly = false;
  renderAuditAll();
});

elAuditClustersContainer.addEventListener('click', (e) => {
  const target = e.target.closest('[data-audit-action]');
  if (!target) return;
  const action = target.getAttribute('data-audit-action');

  if (action === 'toggle-collapse') {
    const cid = target.getAttribute('data-cluster');
    state.auditCollapsed[cid] = !state.auditCollapsed[cid];
    saveAuditState(false);
    return renderAuditClusters();
  }

  if (action === 'mark-all-pass') {
    const cid = target.getAttribute('data-cluster');
    const cluster = CLUSTERS.find((c) => c.id === cid);
    if (!cluster) return;
    previousAuditSnapshot = JSON.parse(JSON.stringify(state.auditAisles));
    previousAislesSnapshot = null;
    cluster.aisles.forEach((a) => {
      state.auditAisles[a.key] = { clean: 'yes', bagsTidy: 'tidy', bagsZipped: 'all' };
    });
    saveAuditState();
    renderAuditAll();
    return showToast(`Cluster ${cid} marked Clean + Tidy + All Zipped`, true);
  }

  const key = target.getAttribute('data-key');
  const val = target.getAttribute('data-audit-val');
  if (!key || !val) return;
  const cur = { ...getAuditAisleState(key) };
  cur[action] = cur[action] === val ? null : val;
  if (!cur.clean && !cur.bagsTidy && !cur.bagsZipped) {
    delete state.auditAisles[key];
  } else {
    state.auditAisles[key] = cur;
  }
  saveAuditState();
  renderAuditAll();
});

elBtnCopyAudit.addEventListener('click', async () => {
  const text = generateAuditSlackSummary();
  if (await copyTextToClipboard(text)) showToast('End-of-Stow audit report copied for Slack!', false);
  else openSummaryModal(text);
});

elBtnResetAudit.addEventListener('click', () => {
  if (Object.keys(state.auditAisles).length === 0) {
    showToast('Audit is already empty', false);
    return;
  }
  previousAuditSnapshot = JSON.parse(JSON.stringify(state.auditAisles));
  previousAislesSnapshot = null;
  state.auditAisles = {};
  saveAuditState();
  renderAuditAll();
  showToast('End-of-Stow audit reset', true);
});

// -----------------------------------------------------------------------
// 12. INITIALIZATION
// -----------------------------------------------------------------------
loadLocalState();
loadLocalAssociates();
loadLocalWarnings();
loadLocalAudit();
applyTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light', false);
syncAutoPhaseUI();
renderAll();
renderShoutouts();
renderPpeAll();
renderAssociates();
renderWarnings();
renderAuditAll();
switchHubTab(state.activeTab, { persist: true });
initFirebaseSync();
