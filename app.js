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
const AUDIT_HISTORY_STORAGE_KEY = 'safety_champion_end_of_stow_audit_history_v1';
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
  auditSubTab: 'current',
  auditHistory: [],
  ppeInventory: JSON.parse(JSON.stringify(DEFAULT_PPE_INVENTORY)),
  ppeCheckouts: [],
  selectedPpeType: 'cold',
  selectedPpeSize: 'L',
};

let previousAislesSnapshot = null;
let previousAuditSnapshot = null;
let previousAuditHistorySnapshot = null;
let currentAuditExportPayload = null;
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
let auditHistoryDocRef = null;
let auditHistoryCloudEnabled = false;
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
const elBtnSaveAuditShift = document.getElementById('btn-save-audit-shift');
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
const elAuditCardBags = document.getElementById('audit-card-bags');
const elAuditGradeBags = document.getElementById('audit-grade-bags');
const elAuditSubBags = document.getElementById('audit-sub-bags');
const elAuditProgressBar = document.getElementById('audit-progress-bar');
const elAuditStatDirty = document.getElementById('audit-stat-dirty');
const elAuditStatTidy = document.getElementById('audit-stat-tidy');
const elAuditStatMessy = document.getElementById('audit-stat-messy');
const elAuditStatAllZip = document.getElementById('audit-stat-all-zip');
const elAuditStatPartial = document.getElementById('audit-stat-partial');
const elAuditStatOpen = document.getElementById('audit-stat-open');
const elAuditVsLastPill = document.getElementById('audit-vs-last-pill');
const elBtnAuditSubtabCurrent = document.getElementById('btn-audit-subtab-current');
const elBtnAuditSubtabHistory = document.getElementById('btn-audit-subtab-history');
const elAuditHistoryCountBadge = document.getElementById('audit-history-count-badge');
const elAuditCurrentView = document.getElementById('audit-current-view');
const elAuditHistoryView = document.getElementById('audit-history-view');
const elAuditClusterPills = document.getElementById('audit-cluster-pills');
const elBtnAuditIssuesOnly = document.getElementById('btn-audit-issues-only');
const elAuditIssuesCount = document.getElementById('audit-issues-count');
const elAuditClustersContainer = document.getElementById('audit-clusters-container');
const elAuditEmptyState = document.getElementById('audit-empty-state');
const elBtnAuditClearFilters = document.getElementById('btn-audit-clear-filters');

// Audit History DOM
const elAuditHistorySubtitle = document.getElementById('audit-history-subtitle');
const elBtnExportAuditHistoryCsv = document.getElementById('btn-export-audit-history-csv');
const elAuditHistCardAvg = document.getElementById('audit-hist-card-avg');
const elAuditHistAvgGrade = document.getElementById('audit-hist-avg-grade');
const elAuditHistAvgPct = document.getElementById('audit-hist-avg-pct');
const elAuditHistCardTrend = document.getElementById('audit-hist-card-trend');
const elAuditHistTrendVal = document.getElementById('audit-hist-trend-val');
const elAuditHistTrendSub = document.getElementById('audit-hist-trend-sub');
const elAuditHistCardBest = document.getElementById('audit-hist-card-best');
const elAuditHistBestGrade = document.getElementById('audit-hist-best-grade');
const elAuditHistBestPct = document.getElementById('audit-hist-best-pct');
const elAuditTrendChartWrap = document.getElementById('audit-trend-chart-wrap');
const elAuditTrendChart = document.getElementById('audit-trend-chart');
const elAuditHistClustersWrap = document.getElementById('audit-hist-clusters-wrap');
const elAuditHistClustersGrid = document.getElementById('audit-hist-clusters-grid');
const elAuditHistoryList = document.getElementById('audit-history-list');
const elAuditHistoryEmpty = document.getElementById('audit-history-empty');

// Audit Save Shift Modal DOM
const elAuditSaveModal = document.getElementById('audit-save-modal');
const elBtnCloseAuditSaveX = document.getElementById('btn-close-audit-save-x');
const elAuditSavePreview = document.getElementById('audit-save-preview');
const elAuditSaveDate = document.getElementById('audit-save-date');
const elAuditSaveLabel = document.getElementById('audit-save-label');
const elAuditShiftChips = document.getElementById('audit-shift-chips');
const elAuditSaveNote = document.getElementById('audit-save-note');
const elAuditSaveResetAfter = document.getElementById('audit-save-reset-after');
const elBtnCancelAuditSave = document.getElementById('btn-cancel-audit-save');
const elBtnConfirmAuditSave = document.getElementById('btn-confirm-audit-save');

// Audit Share / Export Modal DOM
const elAuditExportModal = document.getElementById('audit-export-modal');
const elAuditExportModalTitle = document.getElementById('audit-export-modal-title');
const elAuditExportModalSub = document.getElementById('audit-export-modal-sub');
const elBtnCloseAuditExportX = document.getElementById('btn-close-audit-export-x');
const elAuditExportPreviewImg = document.getElementById('audit-export-preview-img');
const elAuditExportCanvas = document.getElementById('audit-export-canvas');
const elBtnAuditCopyGraphic = document.getElementById('btn-audit-copy-graphic');
const elBtnAuditDownloadPng = document.getElementById('btn-audit-download-png');
const elBtnAuditDownloadCsv = document.getElementById('btn-audit-download-csv');
const elBtnAuditCopyCompactText = document.getElementById('btn-audit-copy-compact-text');
const elAuditExportTextPreview = document.getElementById('audit-export-text-preview');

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
    auditHistoryDocRef = doc(db, 'endOfStowAudit', 'history');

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

    // 8. End-of-Stow Audit Shift History Listener
    onSnapshot(
      auditHistoryDocRef,
      (snapshot) => {
        auditHistoryCloudEnabled = true;
        if (snapshot.exists() && Array.isArray(snapshot.data().entries)) {
          state.auditHistory = sortAuditHistoryEntries(snapshot.data().entries);
          saveLocalAuditHistory();
        }
        renderAuditAll();
      },
      (err) => {
        console.warn('End-of-Stow Audit History Firestore listener unavailable, using local storage:', err);
        auditHistoryCloudEnabled = false;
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
  if (previousAuditHistorySnapshot) {
    state.auditHistory = previousAuditHistorySnapshot;
    previousAuditHistorySnapshot = null;
    saveAuditHistory();
    renderAuditAll();
    showToast('Saved shift restored', false);
  } else if (previousAuditSnapshot) {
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
  previousAuditHistorySnapshot = null;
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

function sortAuditHistoryEntries(entries) {
  return [...(Array.isArray(entries) ? entries : [])].sort((a, b) => {
    const dateCmp = String(b.shiftDate || '').localeCompare(String(a.shiftDate || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b.savedAt || '').localeCompare(String(a.savedAt || ''));
  });
}

function loadLocalAuditHistory() {
  try {
    const raw = localStorage.getItem(AUDIT_HISTORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        state.auditHistory = sortAuditHistoryEntries(parsed);
      }
    }
  } catch (err) {}
}

function saveLocalAuditHistory() {
  try {
    localStorage.setItem(AUDIT_HISTORY_STORAGE_KEY, JSON.stringify(state.auditHistory));
  } catch (err) {}
}

async function saveAuditHistory(syncToCloud = true) {
  state.auditHistory = sortAuditHistoryEntries(state.auditHistory);
  saveLocalAuditHistory();
  if (!syncToCloud || !auditHistoryDocRef || !auditHistoryCloudEnabled) return;
  try {
    await setDoc(
      auditHistoryDocRef,
      { entries: state.auditHistory, updatedAt: new Date().toISOString() },
      { merge: false }
    );
  } catch (err) {
    console.warn('Could not save End-of-Stow Audit History to Firestore, saved locally:', err);
    auditHistoryCloudEnabled = false;
  }
}

function encodeAuditAisles(aislesMap = state.auditAisles) {
  const parts = [];
  CLUSTERS.forEach((cluster) => {
    cluster.aisles.forEach((aisle) => {
      const s = (aislesMap && aislesMap[aisle.key]) || {};
      const c = s.clean === 'yes' ? 'y' : (s.clean === 'no' ? 'n' : '-');
      const t = s.bagsTidy === 'tidy' ? 't' : (s.bagsTidy === 'messy' ? 'm' : '-');
      const z = s.bagsZipped === 'all' ? 'a' : (s.bagsZipped === 'partial' ? 'p' : (s.bagsZipped === 'open' ? 'o' : '-'));
      parts.push(c + t + z);
    });
  });
  return parts.join('');
}

function decodeAuditAisles(encoded) {
  const map = {};
  if (typeof encoded !== 'string' || encoded.length < 3) return map;
  let idx = 0;
  CLUSTERS.forEach((cluster) => {
    cluster.aisles.forEach((aisle) => {
      const chunk = encoded.slice(idx, idx + 3);
      idx += 3;
      if (chunk.length < 3) return;
      const clean = chunk[0] === 'y' ? 'yes' : (chunk[0] === 'n' ? 'no' : null);
      const bagsTidy = chunk[1] === 't' ? 'tidy' : (chunk[1] === 'm' ? 'messy' : null);
      const bagsZipped = chunk[2] === 'a' ? 'all' : (chunk[2] === 'p' ? 'partial' : (chunk[2] === 'o' ? 'open' : null));
      if (clean || bagsTidy || bagsZipped) {
        map[aisle.key] = { clean, bagsTidy, bagsZipped };
      }
    });
  });
  return map;
}

function formatAuditDateLabel(dateStr, includeWeekday = false) {
  if (!dateStr) return '';
  const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const opts = includeWeekday
    ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }
    : { month: 'short', day: 'numeric' };
  return d.toLocaleDateString('en-US', opts);
}

function getAuditAisleState(key, aislesMap = state.auditAisles) {
  return (aislesMap && aislesMap[key]) || { clean: null, bagsTidy: null, bagsZipped: null };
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

function getGradeCanvasColors(letter) {
  switch (letter) {
    case 'A':
      return { bg: '#ecfdf5', border: '#a7f3d0', accent: '#10b981', text: '#047857', pillBg: '#10b981', pillText: '#ffffff' };
    case 'B':
      return { bg: '#f0f9ff', border: '#bae6fd', accent: '#0284c7', text: '#0369a1', pillBg: '#0284c7', pillText: '#ffffff' };
    case 'C':
      return { bg: '#fffbeb', border: '#fde68a', accent: '#f59e0b', text: '#b45309', pillBg: '#fbbf24', pillText: '#0f172a' };
    case 'D':
      return { bg: '#fef3c7', border: '#fcd34d', accent: '#d97706', text: '#92400e', pillBg: '#d97706', pillText: '#ffffff' };
    case 'F':
      return { bg: '#fff1f2', border: '#fecdd3', accent: '#e11d48', text: '#be123c', pillBg: '#e11d48', pillText: '#ffffff' };
    default:
      return { bg: '#f8fafc', border: '#cbd5e1', accent: '#64748b', text: '#475569', pillBg: '#64748b', pillText: '#ffffff' };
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

function calculateAuditMetrics(clusterFilter = null, aislesMap = state.auditAisles) {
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
      const s = getAuditAisleState(aisle.key, aislesMap);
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

  const availablePcts = [cleanPct, tidyPct, zipPct].filter((v) => v !== null);
  const overallPct = availablePcts.length > 0
    ? Math.round(availablePcts.reduce((sum, v) => sum + v, 0) / availablePcts.length)
    : null;

  const cleanGrade = scoreToLetterGrade(cleanPct);
  const tidyGrade = scoreToLetterGrade(tidyPct);
  const zipGrade = scoreToLetterGrade(zipPct);
  const overallGrade = scoreToLetterGrade(overallPct);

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
    bagChecked: zipChecked,
    allZipCount,
    partialZipCount,
    openZipCount,
    cleanPct,
    tidyPct,
    zipPct,
    bagPct: zipPct,
    overallPct,
    cleanGrade,
    tidyGrade,
    zipGrade,
    bagGrade: zipGrade,
    overallGrade,
  };
}

function getAuditIssueGroups(aislesMap = state.auditAisles) {
  const groups = [];
  CLUSTERS.forEach((cluster) => {
    const items = [];
    cluster.aisles.forEach((aisle) => {
      const s = getAuditAisleState(aisle.key, aislesMap);
      if (!hasAuditAisleIssue(s)) return;
      const tags = [];
      if (s.clean === 'no') tags.push('Dirty');
      if (s.bagsTidy === 'messy') tags.push('Messy');
      if (s.bagsZipped === 'partial') tags.push('Partial');
      if (s.bagsZipped === 'open') tags.push('Open');
      const score = getAuditAisleScore(s);
      items.push({
        key: aisle.key,
        label: aisle.label,
        pairLabel: aisle.pairLabel,
        clusterId: cluster.id,
        tags,
        score,
        grade: scoreToLetterGrade(score),
      });
    });
    if (items.length > 0) {
      groups.push({ clusterId: cluster.id, items });
    }
  });
  return groups;
}

function buildAuditShiftRecord({ shiftDate, shiftLabel = '', note = '' }) {
  const m = calculateAuditMetrics(null, state.auditAisles);
  const clusterGrades = {};
  CLUSTERS.forEach((c) => {
    const cm = calculateAuditMetrics(c.id, state.auditAisles);
    clusterGrades[c.id] = {
      grade: cm.overallGrade,
      pct: cm.overallPct,
      cleanPct: cm.cleanPct,
      tidyPct: cm.tidyPct,
      zipPct: cm.zipPct,
      audited: cm.auditedAisles,
      total: cm.totalAisles,
      issues: cm.issueAisles,
    };
  });

  return {
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    shiftDate: shiftDate || getShiftDateKey(),
    shiftLabel: (shiftLabel || '').trim(),
    note: (note || '').trim(),
    savedAt: new Date().toISOString(),
    totalAisles: m.totalAisles,
    auditedAisles: m.auditedAisles,
    issueAisles: m.issueAisles,
    overallPct: m.overallPct,
    overallGrade: m.overallGrade,
    cleanPct: m.cleanPct,
    cleanGrade: m.cleanGrade,
    cleanYes: m.cleanYes,
    cleanNo: m.cleanNo,
    cleanChecked: m.cleanChecked,
    tidyChecked: m.tidyChecked,
    tidyPct: m.tidyPct,
    tidyGrade: m.tidyGrade,
    tidyCount: m.tidyCount,
    messyCount: m.messyCount,
    zipChecked: m.zipChecked,
    zipPct: m.zipPct,
    zipGrade: m.zipGrade,
    bagPct: m.zipPct,
    bagGrade: m.zipGrade,
    allZipCount: m.allZipCount,
    partialZipCount: m.partialZipCount,
    openZipCount: m.openZipCount,
    clusterGrades,
    aislesEncoded: encodeAuditAisles(state.auditAisles),
  };
}

function getAuditEntrySubScores(entry) {
  const tidyChecked = entry.tidyChecked ?? ((entry.tidyCount || 0) + (entry.messyCount || 0));
  const tidyPct = entry.tidyPct !== undefined
    ? entry.tidyPct
    : (tidyChecked > 0 ? Math.round(((entry.tidyCount || 0) / tidyChecked) * 100) : null);
  const tidyGrade = entry.tidyGrade || scoreToLetterGrade(tidyPct);

  const zipChecked = entry.zipChecked ?? ((entry.allZipCount || 0) + (entry.partialZipCount || 0) + (entry.openZipCount || 0));
  const zipPct = entry.zipPct !== undefined
    ? entry.zipPct
    : (zipChecked > 0
      ? Math.round((((entry.allZipCount || 0) * 100) + ((entry.partialZipCount || 0) * 50)) / zipChecked)
      : (entry.bagPct ?? null));
  const zipGrade = entry.zipGrade || scoreToLetterGrade(zipPct);

  return { tidyChecked, tidyPct, tidyGrade, zipChecked, zipPct, zipGrade };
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
  elAuditCardBags.className = zipTheme.card;
  elAuditGradeBags.className = zipTheme.letterText;
  elAuditGradeBags.textContent = m.zipGrade;
  elAuditSubBags.className = zipTheme.subText;
  elAuditSubBags.textContent = m.zipPct !== null ? `${m.zipPct}%` : '--%';

  // Hamburger Menu Grade Badge
  elTabBadgeAudit.textContent = m.overallGrade;
  elTabBadgeAudit.className = overallTheme.badge;

  // Quick Breakdown Counts
  elAuditStatDirty.textContent = m.cleanNo;
  elAuditStatTidy.textContent = m.tidyCount;
  elAuditStatMessy.textContent = m.messyCount;
  elAuditStatAllZip.textContent = m.allZipCount;
  elAuditStatPartial.textContent = m.partialZipCount;
  elAuditStatOpen.textContent = m.openZipCount;
  elAuditIssuesCount.textContent = m.issueAisles;

  // Live Comparison vs Last Saved Shift
  const latestSaved = state.auditHistory.find((entry) => entry.overallPct !== null && entry.overallPct !== undefined);
  if (latestSaved && m.overallPct !== null) {
    const delta = m.overallPct - latestSaved.overallPct;
    const sign = delta > 0 ? '+' : '';
    const arrow = delta > 0 ? '▲' : (delta < 0 ? '▼' : '•');
    let cls = 'bg-slate-100 text-slate-700 border-slate-200';
    if (delta > 0) cls = 'bg-emerald-50 text-emerald-700 border-emerald-200';
    else if (delta < 0) cls = 'bg-rose-50 text-rose-700 border-rose-200';
    elAuditVsLastPill.className = `px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold border ${cls}`;
    elAuditVsLastPill.textContent = `${arrow} ${sign}${delta}% vs last saved (${latestSaved.overallGrade} ${latestSaved.overallPct}%)`;
  } else {
    elAuditVsLastPill.classList.add('hidden');
  }

  // History sub-tab badge count
  elAuditHistoryCountBadge.textContent = String(state.auditHistory.length);
}

function renderAuditSubTabs() {
  const isHistory = state.auditSubTab === 'history';
  elAuditCurrentView.classList.toggle('hidden', isHistory);
  elAuditHistoryView.classList.toggle('hidden', !isHistory);

  const activeCls = 'flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-extrabold transition active:scale-[0.98] bg-slate-900 text-white shadow-sm';
  const idleCls = 'flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-extrabold transition active:scale-[0.98] text-slate-700 hover:bg-slate-100';

  elBtnAuditSubtabCurrent.className = isHistory ? idleCls : activeCls;
  elBtnAuditSubtabCurrent.setAttribute('aria-selected', String(!isHistory));
  elBtnAuditSubtabHistory.className = isHistory ? activeCls : idleCls;
  elBtnAuditSubtabHistory.setAttribute('aria-selected', String(isHistory));

  elAuditHistoryCountBadge.className = isHistory
    ? 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-400 text-slate-950'
    : 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700';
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

function renderAuditTrendChart(entries) {
  const recent = [...entries]
    .filter((e) => e.overallPct !== null && e.overallPct !== undefined)
    .slice(0, 14)
    .reverse();

  if (recent.length === 0) {
    elAuditTrendChartWrap.classList.add('hidden');
    elAuditTrendChart.innerHTML = '';
    return;
  }

  elAuditTrendChartWrap.classList.remove('hidden');

  const W = Math.max(540, recent.length * 56 + 64);
  const H = 190;
  const padL = 38;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const yMin = 40;
  const yMax = 100;
  const toY = (pct) => {
    const clamped = Math.max(yMin, Math.min(yMax, pct));
    return padT + ((yMax - clamped) / (yMax - yMin)) * plotH;
  };
  const toX = (i) => {
    if (recent.length === 1) return padL + plotW / 2;
    return padL + (i / (recent.length - 1)) * plotW;
  };

  const gridLevels = [100, 90, 80, 70, 60, 40];
  const gridLines = gridLevels.map((lvl) => {
    const y = toY(lvl);
    const isGoal = lvl === 90;
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"
        class="${isGoal ? '' : 'audit-chart-grid'}"
        ${isGoal ? 'stroke="#10b981" stroke-dasharray="4 3" stroke-width="1.3" opacity="0.85"' : 'stroke-width="1" opacity="0.55"'} />
      <text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" font-weight="700"
        class="${isGoal ? '' : 'audit-chart-label'}" ${isGoal ? 'fill="#10b981"' : ''}>${lvl}%</text>
    `;
  }).join('');

  const buildPolyline = (getter) => {
    const pts = [];
    recent.forEach((entry, i) => {
      const val = getter(entry);
      if (val !== null && val !== undefined) {
        pts.push(`${toX(i).toFixed(1)},${toY(val).toFixed(1)}`);
      }
    });
    return pts;
  };

  const overallPts = buildPolyline((e) => e.overallPct);
  const cleanPts = buildPolyline((e) => e.cleanPct);
  const tidyPts = buildPolyline((e) => getAuditEntrySubScores(e).tidyPct);
  const zipPts = buildPolyline((e) => getAuditEntrySubScores(e).zipPct);

  let areaPath = '';
  if (overallPts.length >= 2) {
    const firstX = toX(0).toFixed(1);
    const lastX = toX(recent.length - 1).toFixed(1);
    const bottomY = (padT + plotH).toFixed(1);
    areaPath = `<path d="M ${firstX},${bottomY} L ${overallPts.join(' L ')} L ${lastX},${bottomY} Z" fill="url(#auditTrendGrad)" />`;
  }

  const dotsAndLabels = recent.map((entry, i) => {
    const x = toX(i);
    const y = toY(entry.overallPct);
    const c = getGradeCanvasColors(entry.overallGrade);
    const shortDate = formatAuditDateLabel(entry.shiftDate, false);
    const labelY = Math.max(12, y - 10);
    return `
      <g>
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="${c.pillBg}" stroke="#ffffff" stroke-width="2" />
        <text x="${x.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" class="audit-chart-val">${entry.overallPct}%</text>
        <text x="${x.toFixed(1)}" y="${(H - 12).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" class="audit-chart-label">${escapeHtml(shortDate)}</text>
      </g>
    `;
  }).join('');

  elAuditTrendChart.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="w-full min-w-[440px] h-auto block" role="img" aria-label="Shift grade score trend chart">
      <defs>
        <linearGradient id="auditTrendGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#6366f1" stop-opacity="0.22" />
          <stop offset="100%" stop-color="#6366f1" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${gridLines}
      ${areaPath}
      ${cleanPts.length >= 2 ? `<polyline fill="none" stroke="#10b981" stroke-width="1.6" stroke-dasharray="3 2" opacity="0.75" points="${cleanPts.join(' ')}" />` : ''}
      ${tidyPts.length >= 2 ? `<polyline fill="none" stroke="#14b8a6" stroke-width="1.6" stroke-dasharray="3 2" opacity="0.75" points="${tidyPts.join(' ')}" />` : ''}
      ${zipPts.length >= 2 ? `<polyline fill="none" stroke="#0ea5e9" stroke-width="1.6" stroke-dasharray="3 2" opacity="0.75" points="${zipPts.join(' ')}" />` : ''}
      ${overallPts.length >= 2 ? `<polyline fill="none" stroke="#6366f1" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="${overallPts.join(' ')}" />` : ''}
      ${dotsAndLabels}
    </svg>
  `;
}

function renderAuditHistory() {
  const entries = state.auditHistory;
  const count = entries.length;
  elAuditHistoryEmpty.classList.toggle('hidden', count > 0);
  elBtnExportAuditHistoryCsv.disabled = count === 0;
  elBtnExportAuditHistoryCsv.classList.toggle('opacity-50', count === 0);
  elBtnExportAuditHistoryCsv.classList.toggle('cursor-not-allowed', count === 0);

  if (count === 0) {
    elAuditHistorySubtitle.textContent = 'Save shift audits to track scores and improvement over time';
    const defTheme = getGradeTheme('--');
    elAuditHistCardAvg.className = defTheme.card;
    elAuditHistAvgGrade.className = 'text-2xl font-extrabold text-slate-700 leading-none';
    elAuditHistAvgGrade.textContent = '--';
    elAuditHistAvgPct.className = defTheme.subText;
    elAuditHistAvgPct.textContent = '--%';

    elAuditHistCardTrend.className = defTheme.card;
    elAuditHistTrendVal.className = 'text-xl sm:text-2xl font-extrabold text-slate-700 leading-none';
    elAuditHistTrendVal.textContent = '--';
    elAuditHistTrendSub.className = 'text-[10px] font-bold text-slate-500 truncate';
    elAuditHistTrendSub.textContent = 'vs prev';

    elAuditHistCardBest.className = defTheme.card;
    elAuditHistBestGrade.className = 'text-2xl font-extrabold text-slate-700 leading-none';
    elAuditHistBestGrade.textContent = '--';
    elAuditHistBestPct.className = defTheme.subText;
    elAuditHistBestPct.textContent = '--%';

    elAuditTrendChartWrap.classList.add('hidden');
    elAuditHistClustersWrap.classList.add('hidden');
    elAuditHistoryList.innerHTML = '';
    return;
  }

  elAuditHistorySubtitle.textContent = `${count} saved ${count === 1 ? 'shift' : 'shifts'} • Newest first`;

  // Average Score KPI
  const scored = entries.filter((e) => e.overallPct !== null && e.overallPct !== undefined);
  const avgPct = scored.length > 0 ? Math.round(scored.reduce((acc, e) => acc + e.overallPct, 0) / scored.length) : null;
  const avgGrade = scoreToLetterGrade(avgPct);
  const avgTheme = getGradeTheme(avgGrade);
  elAuditHistCardAvg.className = avgTheme.card;
  elAuditHistAvgGrade.className = avgTheme.letterText.replace('sm:text-3xl', '');
  elAuditHistAvgGrade.textContent = avgGrade;
  elAuditHistAvgPct.className = avgTheme.subText;
  elAuditHistAvgPct.textContent = avgPct !== null ? `${avgPct}%` : '--%';

  // Recent Trend KPI (latest vs previous)
  if (scored.length >= 2) {
    const delta = scored[0].overallPct - scored[1].overallPct;
    const sign = delta > 0 ? '+' : '';
    const trendTheme = delta > 0 ? getGradeTheme('A') : (delta < 0 ? getGradeTheme('F') : getGradeTheme('--'));
    elAuditHistCardTrend.className = trendTheme.card;
    elAuditHistTrendVal.className = trendTheme.letterText.replace('text-2xl sm:text-3xl', 'text-xl sm:text-2xl');
    elAuditHistTrendVal.textContent = delta === 0 ? '0%' : `${sign}${delta}%`;
    elAuditHistTrendSub.className = trendTheme.subText.replace('text-[11px]', 'text-[10px]');
    elAuditHistTrendSub.textContent = delta > 0 ? 'Improved' : (delta < 0 ? 'Dropped' : 'Steady');
  } else {
    const defTheme = getGradeTheme('--');
    elAuditHistCardTrend.className = defTheme.card;
    elAuditHistTrendVal.className = 'text-lg sm:text-xl font-extrabold text-slate-700 leading-none';
    elAuditHistTrendVal.textContent = 'Baseline';
    elAuditHistTrendSub.className = 'text-[10px] font-bold text-slate-500';
    elAuditHistTrendSub.textContent = '1 shift';
  }

  // Best Shift KPI
  let best = null;
  scored.forEach((e) => {
    if (!best || e.overallPct > best.overallPct) best = e;
  });
  const bestGrade = best ? best.overallGrade : '--';
  const bestTheme = getGradeTheme(bestGrade);
  elAuditHistCardBest.className = bestTheme.card;
  elAuditHistBestGrade.className = bestTheme.letterText.replace('sm:text-3xl', '');
  elAuditHistBestGrade.textContent = bestGrade;
  elAuditHistBestPct.className = bestTheme.subText;
  elAuditHistBestPct.textContent = best ? `${best.overallPct}%` : '--%';

  // Render Trend Chart
  renderAuditTrendChart(entries);

  // Render Historical Cluster Averages
  const clusterAvgs = CLUSTERS.map((c) => {
    const vals = entries
      .map((e) => e.clusterGrades && e.clusterGrades[c.id] && e.clusterGrades[c.id].pct)
      .filter((v) => v !== null && v !== undefined);
    const pct = vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
    return { id: c.id, pct, grade: scoreToLetterGrade(pct), count: vals.length };
  });

  if (clusterAvgs.some((c) => c.pct !== null)) {
    elAuditHistClustersWrap.classList.remove('hidden');
    elAuditHistClustersGrid.innerHTML = clusterAvgs.map((c) => {
      const th = getGradeTheme(c.grade);
      return `
        <div class="${th.card} !px-2.5 !py-2">
          <div class="flex items-center justify-between gap-1">
            <span class="text-[10px] font-extrabold uppercase text-slate-500">Cl. ${c.id}</span>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-extrabold ${th.pill}">${c.grade}</span>
          </div>
          <span class="mt-1 text-xs font-extrabold ${th.subText}">${c.pct !== null ? `${c.pct}%` : '--'}</span>
        </div>
      `;
    }).join('');
  } else {
    elAuditHistClustersWrap.classList.add('hidden');
  }

  // Render Shift History Cards
  elAuditHistoryList.innerHTML = entries.map((entry, idx) => {
    const prevEntry = entries[idx + 1] || null;
    let deltaBadge = '';
    if (prevEntry && entry.overallPct !== null && prevEntry.overallPct !== null) {
      const d = entry.overallPct - prevEntry.overallPct;
      const cls = d > 0
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : (d < 0 ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-slate-100 text-slate-600 border-slate-200');
      const txt = d > 0 ? `▲ +${d}%` : (d < 0 ? `▼ ${d}%` : '• 0%');
      deltaBadge = `<span class="px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${cls}">${txt}</span>`;
    }

    const sub = getAuditEntrySubScores(entry);
    const overallTheme = getGradeTheme(entry.overallGrade);
    const cleanTheme = getGradeTheme(entry.cleanGrade);
    const tidyTheme = getGradeTheme(sub.tidyGrade);
    const zipTheme = getGradeTheme(sub.zipGrade);
    const pillColor = (th) => (
      th.card.includes('emerald') ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : th.card.includes('sky') ? 'bg-sky-50 text-sky-700 border-sky-200'
        : th.card.includes('amber') ? 'bg-amber-50 text-amber-800 border-amber-200'
        : th.card.includes('rose') ? 'bg-rose-50 text-rose-700 border-rose-200'
        : 'bg-slate-50 text-slate-600 border-slate-200'
    );
    const dateLabel = formatAuditDateLabel(entry.shiftDate, true);
    const timeLabel = entry.savedAt
      ? new Date(entry.savedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : '';

    const clusterBadges = CLUSTERS.map((c) => {
      const cg = entry.clusterGrades && entry.clusterGrades[c.id];
      if (!cg || cg.grade === '--') return '';
      const th = getGradeTheme(cg.grade);
      return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold border border-slate-200 bg-slate-50 text-slate-700">${c.id}: <span class="px-1 rounded ${th.pill}">${cg.grade}</span></span>`;
    }).filter(Boolean).join('');

    return `
      <article class="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div class="p-3.5 space-y-2.5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
              <div class="w-11 h-11 rounded-xl flex flex-col items-center justify-center shrink-0 font-extrabold ${overallTheme.pill}">
                <span class="text-lg leading-none">${escapeHtml(entry.overallGrade)}</span>
                <span class="text-[9px] leading-none mt-0.5 opacity-95">${entry.overallPct !== null ? `${entry.overallPct}%` : '--'}</span>
              </div>
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <h4 class="text-sm font-extrabold text-slate-900">${escapeHtml(dateLabel)}</h4>
                  ${entry.shiftLabel ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200">${escapeHtml(entry.shiftLabel)}</span>` : ''}
                  ${deltaBadge}
                </div>
                <p class="text-[11px] text-slate-500 font-medium mt-0.5">
                  Saved ${escapeHtml(timeLabel)} &bull; ${entry.auditedAisles}/${entry.totalAisles} aisles audited &bull; ${entry.issueAisles} ${entry.issueAisles === 1 ? 'issue' : 'issues'}
                </p>
              </div>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" data-hist-action="share" data-hist-id="${escapeHtml(entry.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold bg-amber-400 text-slate-950 hover:bg-amber-300 active:scale-95 transition">Graphic / Share</button>
              <button type="button" data-hist-action="csv" data-hist-id="${escapeHtml(entry.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 active:scale-95 transition">CSV</button>
              <button type="button" data-hist-action="delete" data-hist-id="${escapeHtml(entry.id)}" aria-label="Delete saved shift" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 transition">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.1" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                </svg>
              </button>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
            <span class="px-2 py-0.5 rounded-lg border ${pillColor(cleanTheme)}">Clean: ${escapeHtml(entry.cleanGrade)} (${entry.cleanPct !== null ? `${entry.cleanPct}%` : '--'})</span>
            <span class="px-2 py-0.5 rounded-lg border ${pillColor(tidyTheme)}">Tidiness: ${escapeHtml(sub.tidyGrade)} (${sub.tidyPct !== null ? `${sub.tidyPct}%` : '--'})</span>
            <span class="px-2 py-0.5 rounded-lg border ${pillColor(zipTheme)}">Zipping: ${escapeHtml(sub.zipGrade)} (${sub.zipPct !== null ? `${sub.zipPct}%` : '--'})</span>
            <span class="px-2 py-0.5 rounded-lg bg-slate-50 text-slate-600 border border-slate-200">Dirty: ${entry.cleanNo || 0} &bull; Messy: ${entry.messyCount || 0} &bull; Partial: ${entry.partialZipCount || 0} &bull; Open: ${entry.openZipCount || 0}</span>
          </div>

          ${clusterBadges ? `<div class="flex flex-wrap items-center gap-1.5">${clusterBadges}</div>` : ''}
          ${entry.note ? `<p class="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 italic">&ldquo;${escapeHtml(entry.note)}&rdquo;</p>` : ''}
        </div>
      </article>
    `;
  }).join('');
}

function renderAuditAll() {
  renderAuditDashboard();
  renderAuditSubTabs();
  renderAuditFilterBar();
  renderAuditClusters();
  renderAuditHistory();
}

// -----------------------------------------------------------------------
// 11B. AUDIT EXPORT PAYLOADS, COMPACT SLACK TEXT, HIGH-DPI GRAPHIC & CSV
// -----------------------------------------------------------------------
function buildExportPayloadFromCurrent() {
  const m = calculateAuditMetrics(null, state.auditAisles);
  const clusterMetrics = CLUSTERS.map((c) => ({
    id: c.id,
    ...calculateAuditMetrics(c.id, state.auditAisles),
  }));
  const issueGroups = getAuditIssueGroups(state.auditAisles);
  const latestSaved = state.auditHistory.find((e) => e.overallPct !== null && e.overallPct !== undefined);
  const trendDelta = latestSaved && m.overallPct !== null ? m.overallPct - latestSaved.overallPct : null;
  const shiftDate = getShiftDateKey();
  const timestampLabel = new Date().toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return {
    source: 'current',
    shiftDate,
    shiftLabel: '',
    note: '',
    timestampLabel,
    metrics: m,
    clusterMetrics,
    issueGroups,
    aislesMap: state.auditAisles,
    trendDelta,
    prevLabel: latestSaved ? `prev (${formatAuditDateLabel(latestSaved.shiftDate, false)})` : '',
  };
}

function buildExportPayloadFromRecord(record) {
  const aislesMap = record.aislesEncoded ? decodeAuditAisles(record.aislesEncoded) : {};
  const hasDecoded = Object.keys(aislesMap).length > 0;
  const sub = getAuditEntrySubScores(record);
  const m = hasDecoded
    ? calculateAuditMetrics(null, aislesMap)
    : {
        totalAisles: record.totalAisles || 87,
        auditedAisles: record.auditedAisles || 0,
        issueAisles: record.issueAisles || 0,
        cleanChecked: record.cleanChecked || 0,
        cleanYes: record.cleanYes || 0,
        cleanNo: record.cleanNo || 0,
        tidyChecked: sub.tidyChecked,
        tidyCount: record.tidyCount || 0,
        messyCount: record.messyCount || 0,
        zipChecked: sub.zipChecked,
        bagChecked: sub.zipChecked,
        allZipCount: record.allZipCount || 0,
        partialZipCount: record.partialZipCount || 0,
        openZipCount: record.openZipCount || 0,
        cleanPct: record.cleanPct ?? null,
        tidyPct: sub.tidyPct,
        zipPct: sub.zipPct,
        bagPct: sub.zipPct,
        overallPct: record.overallPct ?? null,
        cleanGrade: record.cleanGrade || '--',
        tidyGrade: sub.tidyGrade,
        zipGrade: sub.zipGrade,
        bagGrade: sub.zipGrade,
        overallGrade: record.overallGrade || '--',
      };

  const clusterMetrics = CLUSTERS.map((c) => {
    if (hasDecoded) return { id: c.id, ...calculateAuditMetrics(c.id, aislesMap) };
    const cg = (record.clusterGrades && record.clusterGrades[c.id]) || {};
    return {
      id: c.id,
      totalAisles: cg.total ?? c.aisles.length,
      auditedAisles: cg.audited ?? 0,
      issueAisles: cg.issues ?? 0,
      overallPct: cg.pct ?? null,
      overallGrade: cg.grade || '--',
      cleanPct: cg.cleanPct ?? null,
      tidyPct: cg.tidyPct ?? null,
      zipPct: cg.zipPct ?? cg.bagPct ?? null,
    };
  });

  const idx = state.auditHistory.findIndex((e) => e.id === record.id);
  const prevEntry = idx >= 0 ? state.auditHistory[idx + 1] : null;
  const trendDelta = prevEntry && m.overallPct !== null && prevEntry.overallPct !== null
    ? m.overallPct - prevEntry.overallPct
    : null;

  const savedTime = record.savedAt
    ? new Date(record.savedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
    : '';
  const timestampLabel = `${formatAuditDateLabel(record.shiftDate, true)}${savedTime ? ` • ${savedTime}` : ''}`;

  return {
    source: 'history',
    shiftDate: record.shiftDate || getShiftDateKey(),
    shiftLabel: record.shiftLabel || '',
    note: record.note || '',
    timestampLabel,
    metrics: m,
    clusterMetrics,
    issueGroups: hasDecoded ? getAuditIssueGroups(aislesMap) : [],
    aislesMap,
    trendDelta,
    prevLabel: prevEntry ? `prev (${formatAuditDateLabel(prevEntry.shiftDate, false)})` : '',
  };
}

function generateAuditCompactSlackText(payload) {
  const m = payload.metrics;
  const gradeIcon = (g) => (g === 'A' ? '🟢' : g === 'B' ? '🔵' : g === 'C' || g === 'D' ? '🟡' : g === 'F' ? '🔴' : '⚪');
  const headerShift = payload.shiftLabel ? ` (${payload.shiftLabel})` : '';
  const trendText = payload.trendDelta !== null
    ? ` | Trend: ${payload.trendDelta > 0 ? `+${payload.trendDelta}%` : `${payload.trendDelta}%`}`
    : '';

  const lines = [
    `*End-of-Stow Audit — ${formatAuditDateLabel(payload.shiftDate, false)}${headerShift}* (${m.auditedAisles}/${m.totalAisles} aisles)`,
    `${gradeIcon(m.overallGrade)} *Overall: ${m.overallGrade}${m.overallPct !== null ? ` (${m.overallPct}%)` : ''}* | Clean: *${m.cleanGrade}* (${m.cleanPct !== null ? `${m.cleanPct}%` : '--'}) | Tidiness: *${m.tidyGrade}* (${m.tidyPct !== null ? `${m.tidyPct}%` : '--'}) | Zipping: *${m.zipGrade}* (${m.zipPct !== null ? `${m.zipPct}%` : '--'})${trendText}`,
  ];

  const clusterLine = payload.clusterMetrics
    .filter((cm) => cm.overallGrade !== '--')
    .map((cm) => `${cm.id}: *${cm.overallGrade}* (${cm.overallPct}%)`)
    .join(' • ');
  if (clusterLine) {
    lines.push(`*Clusters:* ${clusterLine}`);
  }

  if (m.issueAisles === 0) {
    lines.push('*Issues:* None ✅');
  } else {
    lines.push(`*Issues (${m.issueAisles} aisles):* Dirty: ${m.cleanNo} | Messy: ${m.messyCount} | Partial: ${m.partialZipCount} | Open: ${m.openZipCount}`);
    payload.issueGroups.forEach((grp) => {
      const shown = grp.items.slice(0, 8).map((it) => `${it.pairLabel} (${it.tags.join('/')})`).join(', ');
      const extra = grp.items.length > 8 ? ` +${grp.items.length - 8} more` : '';
      lines.push(`• *Cluster ${grp.clusterId}:* ${shown}${extra}`);
    });
  }

  if (payload.note) {
    lines.push(`_Note: ${payload.note}_`);
  }

  return lines.join('\n');
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTokens(ctx, tokens, maxWidth, separator = '   •   ') {
  const lines = [];
  let current = '';
  tokens.forEach((tok) => {
    const candidate = current ? `${current}${separator}${tok}` : tok;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = tok;
    }
  });
  if (current) lines.push(current);
  return lines;
}

function renderAuditScorecardCanvas(payload) {
  const canvas = elAuditExportCanvas;
  const ctx = canvas.getContext('2d');
  const W = 960;
  const PAD = 28;
  const INNER_W = W - PAD * 2;
  const FONT = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  const m = payload.metrics;

  // Pre-calculate wrapped issue rows so dynamic height fits snugly with zero clipping
  ctx.font = `600 13px ${FONT}`;
  const preparedIssueRows = payload.issueGroups.map((grp) => {
    const tokens = grp.items.map((it) => `${it.pairLabel} [${it.tags.join(', ')}]`);
    const wrapped = wrapTokens(ctx, tokens, INNER_W - 116, '  •  ');
    const maxLines = 3;
    const clipped = wrapped.length > maxLines;
    const displayLines = clipped
      ? [...wrapped.slice(0, maxLines - 1), `${wrapped[maxLines - 1]}  (+ more in CSV)`]
      : wrapped;
    return {
      clusterId: grp.clusterId,
      count: grp.items.length,
      lines: displayLines,
      rowH: Math.max(40, displayLines.length * 18 + 20),
    };
  });

  // Compute total height
  const headerH = 98;
  const heroRowY = headerH + 22;
  const heroH = 124;
  const clusterHeaderY = heroRowY + heroH + 24;
  const clusterRowY = clusterHeaderY + 22;
  const clusterH = 98;
  const issuesHeaderY = clusterRowY + clusterH + 24;
  const issueCountersY = issuesHeaderY + 24;
  const issueCountersH = 38;
  const issueBodyY = issueCountersY + issueCountersH + 14;

  let issueBodyH = 54;
  if (preparedIssueRows.length > 0) {
    issueBodyH = preparedIssueRows.reduce((sum, r) => sum + r.rowH + 8, 0) - 8;
  }

  let curY = issueBodyY + issueBodyH + 18;
  const noteH = payload.note ? 44 : 0;
  if (payload.note) curY += noteH + 14;
  const footerH = 44;
  const H = curY + footerH;

  const SCALE = 2;
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);

  // Outer card background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // 1. HEADER BANNER
  const headerGrad = ctx.createLinearGradient(0, 0, W, headerH);
  headerGrad.addColorStop(0, '#0f172a');
  headerGrad.addColorStop(1, '#1e293b');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, W, headerH);

  // Accent bar at bottom of header
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(0, headerH - 4, W, 4);

  // Shield icon tile
  drawRoundedRect(ctx, PAD, 22, 50, 50, 12);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Shield vector inside tile
  ctx.save();
  ctx.translate(PAD + 25, 47);
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -13);
  ctx.lineTo(11, -8);
  ctx.lineTo(10, 3);
  ctx.quadraticCurveTo(9, 11, 0, 15);
  ctx.quadraticCurveTo(-9, 11, -10, 3);
  ctx.lineTo(-11, -8);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-4.5, 0.5);
  ctx.lineTo(-1, 4);
  ctx.lineTo(5.5, -3);
  ctx.stroke();
  ctx.restore();

  // Title & Subtitle
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 22px ${FONT}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('END-OF-STOW AUDIT SCORECARD', PAD + 66, 44);

  const subParts = [
    payload.timestampLabel,
    payload.shiftLabel || null,
    `${m.auditedAisles} / ${m.totalAisles} Aisles Audited`,
  ].filter(Boolean);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `600 13px ${FONT}`;
  ctx.fillText(subParts.join('  •  '), PAD + 66, 68);

  // Right Header Badge (Trend Delta or Hub tag)
  if (payload.trendDelta !== null) {
    const isUp = payload.trendDelta > 0;
    const isDown = payload.trendDelta < 0;
    const arrow = isUp ? '▲' : (isDown ? '▼' : '•');
    const sign = isUp ? '+' : '';
    const badgeText = `${arrow} ${sign}${payload.trendDelta}% vs ${payload.prevLabel || 'last shift'}`;
    ctx.font = `700 13px ${FONT}`;
    const tw = ctx.measureText(badgeText).width + 26;
    const bx = W - PAD - tw;
    drawRoundedRect(ctx, bx, 30, tw, 34, 10);
    ctx.fillStyle = isUp ? 'rgba(16, 185, 129, 0.22)' : (isDown ? 'rgba(244, 63, 94, 0.24)' : 'rgba(148, 163, 184, 0.22)');
    ctx.fill();
    ctx.strokeStyle = isUp ? '#34d399' : (isDown ? '#fb7185' : '#94a3b8');
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = isUp ? '#6ee7b7' : (isDown ? '#fda4af' : '#e2e8f0');
    ctx.fillText(badgeText, bx + 13, 52);
  } else {
    const tagText = 'SAFETY CHAMPION HUB';
    ctx.font = `800 11px ${FONT}`;
    const tw = ctx.measureText(tagText).width + 22;
    const bx = W - PAD - tw;
    drawRoundedRect(ctx, bx, 32, tw, 30, 8);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(tagText, bx + 11, 51);
  }

  // 2. FOUR HERO GRADE CARDS
  const cardGap = 12;
  const cardW = (INNER_W - cardGap * 3) / 4;
  const heroCards = [
    {
      label: 'OVERALL GRADE',
      grade: m.overallGrade,
      pct: m.overallPct,
      sub: m.overallPct !== null ? `${m.auditedAisles}/${m.totalAisles} aisles graded` : 'No aisles audited',
    },
    {
      label: 'CLEAN AISLES',
      grade: m.cleanGrade,
      pct: m.cleanPct,
      sub: `${m.cleanYes}/${m.cleanChecked} clean • ${m.cleanNo} dirty`,
    },
    {
      label: 'BAG TIDINESS',
      grade: m.tidyGrade,
      pct: m.tidyPct,
      sub: `${m.tidyCount}/${m.tidyChecked} tidy • ${m.messyCount} messy`,
    },
    {
      label: 'BAG ZIPPING',
      grade: m.zipGrade,
      pct: m.zipPct,
      sub: `All: ${m.allZipCount} • Part: ${m.partialZipCount} • Open: ${m.openZipCount}`,
    },
  ];

  heroCards.forEach((card, i) => {
    const cx = PAD + i * (cardW + cardGap);
    const col = getGradeCanvasColors(card.grade);

    drawRoundedRect(ctx, cx, heroRowY, cardW, heroH, 14);
    ctx.fillStyle = col.bg;
    ctx.fill();
    ctx.strokeStyle = col.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Label
    ctx.fillStyle = '#475569';
    ctx.font = `800 10.5px ${FONT}`;
    ctx.fillText(card.label, cx + 14, heroRowY + 24);

    // Big Grade Letter + Pct
    ctx.fillStyle = col.text;
    ctx.font = `800 42px ${FONT}`;
    ctx.fillText(card.grade, cx + 14, heroRowY + 73);

    const pctStr = card.pct !== null ? `${card.pct}%` : '--%';
    ctx.font = `800 20px ${FONT}`;
    const pw = ctx.measureText(pctStr).width;
    ctx.fillText(pctStr, cx + cardW - 14 - pw, heroRowY + 69);

    // Progress Bar
    const barX = cx + 14;
    const barY = heroRowY + 86;
    const barW = cardW - 28;
    drawRoundedRect(ctx, barX, barY, barW, 7, 4);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.1)';
    ctx.fill();
    if (card.pct !== null && card.pct > 0) {
      drawRoundedRect(ctx, barX, barY, Math.max(8, (barW * card.pct) / 100), 7, 4);
      ctx.fillStyle = col.accent;
      ctx.fill();
    }

    // Sub-stat
    ctx.fillStyle = '#475569';
    ctx.font = `600 10.5px ${FONT}`;
    ctx.fillText(card.sub, cx + 14, heroRowY + 111);
  });

  // 3. CLUSTER SCORECARD GRID (G -> A)
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 13px ${FONT}`;
  ctx.fillText('CLUSTER SCORECARD (G → A)', PAD, clusterHeaderY + 12);

  const clGap = 12;
  const clW = (INNER_W - clGap * (payload.clusterMetrics.length - 1)) / payload.clusterMetrics.length;

  payload.clusterMetrics.forEach((cm, i) => {
    const x = PAD + i * (clW + clGap);
    const col = getGradeCanvasColors(cm.overallGrade);

    drawRoundedRect(ctx, x, clusterRowY, clW, clusterH, 12);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Cluster Header
    ctx.fillStyle = '#334155';
    ctx.font = `800 13px ${FONT}`;
    ctx.fillText(`Cluster ${cm.id}`, x + 12, clusterRowY + 24);

    // Grade Pill
    drawRoundedRect(ctx, x + clW - 38, clusterRowY + 10, 26, 22, 6);
    ctx.fillStyle = col.pillBg;
    ctx.fill();
    ctx.fillStyle = col.pillText;
    ctx.font = `800 13px ${FONT}`;
    const gw = ctx.measureText(cm.overallGrade).width;
    ctx.fillText(cm.overallGrade, x + clW - 25 - gw / 2, clusterRowY + 25.5);

    // Percentage
    ctx.fillStyle = col.text;
    ctx.font = `800 22px ${FONT}`;
    ctx.fillText(cm.overallPct !== null ? `${cm.overallPct}%` : '--', x + 12, clusterRowY + 56);

    // Mini bar
    const mbW = clW - 24;
    drawRoundedRect(ctx, x + 12, clusterRowY + 65, mbW, 5, 3);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
    if (cm.overallPct !== null && cm.overallPct > 0) {
      drawRoundedRect(ctx, x + 12, clusterRowY + 65, Math.max(6, (mbW * cm.overallPct) / 100), 5, 3);
      ctx.fillStyle = col.accent;
      ctx.fill();
    }

    // Issue count footer
    const hasIssues = (cm.issueAisles || 0) > 0;
    ctx.fillStyle = cm.auditedAisles === 0 ? '#94a3b8' : (hasIssues ? '#be123c' : '#047857');
    ctx.font = `700 11px ${FONT}`;
    const statusTxt = cm.auditedAisles === 0
      ? 'Not audited'
      : (hasIssues ? `${cm.issueAisles} ${cm.issueAisles === 1 ? 'issue' : 'issues'}` : 'All clean ✓');
    ctx.fillText(statusTxt, x + 12, clusterRowY + 88);
  });

  // 4. ISSUES BREAKDOWN SECTION
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 13px ${FONT}`;
  ctx.fillText('ISSUES REQUIRING ATTENTION', PAD, issuesHeaderY + 12);

  // 4 Summary Counter Chips
  const counters = [
    { label: 'Dirty Floor', val: m.cleanNo, bg: '#fff1f2', border: '#fecdd3', text: '#be123c' },
    { label: 'Bags Not Tidy', val: m.messyCount, bg: '#fffbeb', border: '#fde68a', text: '#b45309' },
    { label: 'Partial Zip', val: m.partialZipCount, bg: '#fffbeb', border: '#fde68a', text: '#b45309' },
    { label: 'Open Bags', val: m.openZipCount, bg: '#fff1f2', border: '#fecdd3', text: '#be123c' },
  ];
  const cntGap = 12;
  const cntW = (INNER_W - cntGap * 3) / 4;
  counters.forEach((ct, i) => {
    const x = PAD + i * (cntW + cntGap);
    const active = ct.val > 0;
    drawRoundedRect(ctx, x, issueCountersY, cntW, issueCountersH, 10);
    ctx.fillStyle = active ? ct.bg : '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = active ? ct.border : '#e2e8f0';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = active ? ct.text : '#64748b';
    ctx.font = `700 12px ${FONT}`;
    ctx.fillText(ct.label, x + 14, issueCountersY + 23);

    const valStr = String(ct.val);
    ctx.font = `800 16px ${FONT}`;
    const vw = ctx.measureText(valStr).width;
    ctx.fillText(valStr, x + cntW - 14 - vw, issueCountersY + 24);
  });

  // Issue Rows or All Clear Banner
  if (preparedIssueRows.length === 0) {
    drawRoundedRect(ctx, PAD, issueBodyY, INNER_W, 54, 12);
    ctx.fillStyle = m.auditedAisles > 0 ? '#ecfdf5' : '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = m.auditedAisles > 0 ? '#a7f3d0' : '#e2e8f0';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = m.auditedAisles > 0 ? '#047857' : '#64748b';
    ctx.font = `700 14px ${FONT}`;
    const msg = m.auditedAisles > 0
      ? '✓  All audited aisles passed — no cleanliness or bag zipping issues found!'
      : 'No aisles audited yet. Grade aisles on the floor to populate this scorecard.';
    ctx.fillText(msg, PAD + 18, issueBodyY + 32);
  } else {
    let rowY = issueBodyY;
    preparedIssueRows.forEach((row) => {
      drawRoundedRect(ctx, PAD, rowY, INNER_W, row.rowH, 10);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Cluster badge on left
      drawRoundedRect(ctx, PAD + 10, rowY + 8, 84, 24, 6);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 11.5px ${FONT}`;
      ctx.fillText(`Cluster ${row.clusterId}`, PAD + 22, rowY + 24);

      // Wrapped aisle tags
      ctx.fillStyle = '#334155';
      ctx.font = `600 12.5px ${FONT}`;
      row.lines.forEach((line, li) => {
        ctx.fillText(line, PAD + 106, rowY + 24 + li * 18);
      });

      rowY += row.rowH + 8;
    });
  }

  // 5. OPTIONAL SHIFT NOTE
  if (payload.note) {
    const ny = issueBodyY + issueBodyH + 16;
    drawRoundedRect(ctx, PAD, ny, INNER_W, noteH, 10);
    ctx.fillStyle = '#eef2ff';
    ctx.fill();
    ctx.strokeStyle = '#c7d2fe';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#3730a3';
    ctx.font = `700 12.5px ${FONT}`;
    ctx.fillText(`Shift Note: ${payload.note}`, PAD + 14, ny + 26);
  }

  // 6. FOOTER
  const footerY = H - footerH;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, footerY, W, footerH);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, footerY);
  ctx.lineTo(W, footerY);
  ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.font = `600 11px ${FONT}`;
  ctx.fillText('Safety Champion Hub  •  End-of-Stow Floor Audit', PAD, footerY + 26);

  const scaleLegend = 'Grade Scale:  A ≥90%   B ≥80%   C ≥70%   D ≥60%   F <60%';
  const lw = ctx.measureText(scaleLegend).width;
  ctx.fillText(scaleLegend, W - PAD - lw, footerY + 26);

  elAuditExportPreviewImg.src = canvas.toDataURL('image/png');
}

function csvCell(val) {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerFileDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadAuditShiftCsv(payload) {
  const m = payload.metrics;
  const rows = [
    ['End-of-Stow Audit Report'],
    ['Shift Date', payload.shiftDate, 'Shift / Cycle', payload.shiftLabel || '—', 'Audited Aisles', `${m.auditedAisles}/${m.totalAisles}`],
    [
      'Overall Grade', m.overallGrade, 'Overall %', m.overallPct !== null ? `${m.overallPct}%` : '--',
      'Clean Grade', m.cleanGrade, 'Clean %', m.cleanPct !== null ? `${m.cleanPct}%` : '--',
      'Bag Tidiness Grade', m.tidyGrade, 'Bag Tidiness %', m.tidyPct !== null ? `${m.tidyPct}%` : '--',
      'Bag Zipping Grade', m.zipGrade, 'Bag Zipping %', m.zipPct !== null ? `${m.zipPct}%` : '--',
    ],
    ['Dirty Floor', m.cleanNo, 'Bags Tidy', m.tidyCount, 'Bags Not Tidy', m.messyCount, 'All Zipped', m.allZipCount, 'Partial Zip', m.partialZipCount, 'Open Bags', m.openZipCount],
  ];

  if (payload.note) {
    rows.push(['Shift Note', payload.note]);
  }

  rows.push([]);
  rows.push(['Cluster Summary']);
  rows.push(['Cluster', 'Grade', 'Overall %', 'Clean %', 'Bag Tidiness %', 'Bag Zipping %', 'Audited', 'Total Aisles', 'Issues']);
  payload.clusterMetrics.forEach((cm) => {
    rows.push([
      `Cluster ${cm.id}`,
      cm.overallGrade,
      cm.overallPct !== null ? `${cm.overallPct}%` : '--',
      cm.cleanPct !== null ? `${cm.cleanPct}%` : '--',
      cm.tidyPct !== null ? `${cm.tidyPct}%` : '--',
      cm.zipPct !== null ? `${cm.zipPct}%` : '--',
      cm.auditedAisles,
      cm.totalAisles,
      cm.issueAisles,
    ]);
  });

  rows.push([]);
  rows.push(['Aisle-by-Aisle Breakdown']);
  rows.push(['Cluster', 'Aisle', 'Clean Aisle', 'Bags Glance', 'Bag Zipping', 'Aisle Score %', 'Aisle Grade', 'Needs Attention']);
  CLUSTERS.forEach((cluster) => {
    cluster.aisles.forEach((aisle) => {
      const s = getAuditAisleState(aisle.key, payload.aislesMap);
      const score = getAuditAisleScore(s);
      const grade = scoreToLetterGrade(score);
      const cleanTxt = s.clean === 'yes' ? 'Yes' : (s.clean === 'no' ? 'No (Dirty)' : 'Unchecked');
      const tidyTxt = s.bagsTidy === 'tidy' ? 'Tidy' : (s.bagsTidy === 'messy' ? 'Not Tidy' : 'Unchecked');
      const zipTxt = s.bagsZipped === 'all' ? 'All Zipped' : (s.bagsZipped === 'partial' ? 'Partial' : (s.bagsZipped === 'open' ? 'Open' : 'Unchecked'));
      rows.push([
        cluster.id,
        aisle.label,
        cleanTxt,
        tidyTxt,
        zipTxt,
        score !== null ? `${score}%` : '--',
        grade,
        hasAuditAisleIssue(s) ? 'Yes' : 'No',
      ]);
    });
  });

  const csvContent = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const suffix = payload.shiftLabel ? `-${payload.shiftLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : '';
  triggerFileDownload(blob, `end-of-stow-audit-${payload.shiftDate}${suffix}.csv`);
  showToast('Audit spreadsheet (.csv) downloaded!', false);
}

function downloadAuditHistoryCsv() {
  if (state.auditHistory.length === 0) {
    showToast('No saved shifts to export yet', false);
    return;
  }

  const header = [
    'Shift Date',
    'Shift / Cycle',
    'Saved At',
    'Overall Grade',
    'Overall %',
    'Clean Grade',
    'Clean %',
    'Bag Tidiness Grade',
    'Bag Tidiness %',
    'Bag Zipping Grade',
    'Bag Zipping %',
    'Audited Aisles',
    'Total Aisles',
    'Issue Aisles',
    'Dirty Floor',
    'Bags Not Tidy',
    'Partial Zip',
    'Open Bags',
    ...CLUSTERS.flatMap((c) => [`Cluster ${c.id} Grade`, `Cluster ${c.id} %`]),
    'Notes',
  ];

  const rows = [header];
  state.auditHistory.forEach((e) => {
    const sub = getAuditEntrySubScores(e);
    rows.push([
      e.shiftDate || '',
      e.shiftLabel || '',
      e.savedAt ? new Date(e.savedAt).toLocaleString('en-US') : '',
      e.overallGrade || '--',
      e.overallPct !== null && e.overallPct !== undefined ? `${e.overallPct}%` : '--',
      e.cleanGrade || '--',
      e.cleanPct !== null && e.cleanPct !== undefined ? `${e.cleanPct}%` : '--',
      sub.tidyGrade || '--',
      sub.tidyPct !== null && sub.tidyPct !== undefined ? `${sub.tidyPct}%` : '--',
      sub.zipGrade || '--',
      sub.zipPct !== null && sub.zipPct !== undefined ? `${sub.zipPct}%` : '--',
      e.auditedAisles ?? 0,
      e.totalAisles ?? 87,
      e.issueAisles ?? 0,
      e.cleanNo ?? 0,
      e.messyCount ?? 0,
      e.partialZipCount ?? 0,
      e.openZipCount ?? 0,
      ...CLUSTERS.flatMap((c) => {
        const cg = e.clusterGrades && e.clusterGrades[c.id];
        return [cg ? cg.grade : '--', cg && cg.pct !== null && cg.pct !== undefined ? `${cg.pct}%` : '--'];
      }),
      e.note || '',
    ]);
  });

  const csvContent = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerFileDownload(blob, `end-of-stow-audit-history-${getShiftDateKey()}.csv`);
  showToast(`Exported ${state.auditHistory.length} shifts to CSV!`, false);
}

function openAuditExportModal(payload) {
  currentAuditExportPayload = payload;
  elAuditExportModalTitle.textContent = payload.source === 'history'
    ? `Audit Scorecard — ${formatAuditDateLabel(payload.shiftDate, true)}`
    : 'Share / Export Audit Scorecard';
  elAuditExportModalSub.textContent = payload.shiftLabel
    ? `${payload.shiftLabel} • Copy graphic straight into Slack or export CSV`
    : 'Copy visual graphic straight into Slack or download a spreadsheet';

  renderAuditScorecardCanvas(payload);
  elAuditExportTextPreview.textContent = generateAuditCompactSlackText(payload);

  elAuditExportModal.classList.remove('hidden');
  elAuditExportModal.classList.add('flex');
}

function closeAuditExportModal() {
  elAuditExportModal.classList.add('hidden');
  elAuditExportModal.classList.remove('flex');
}

function getAuditCanvasPngBlob() {
  return new Promise((resolve) => {
    elAuditExportCanvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

async function copyAuditGraphicToClipboard() {
  if (!currentAuditExportPayload) return;
  const blob = await getAuditCanvasPngBlob();
  if (!blob) {
    showToast('Could not generate scorecard image', false);
    return;
  }

  if (navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof window.ClipboardItem === 'function') {
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
      showToast('Scorecard graphic copied — paste directly into Slack!', false);
      return;
    } catch (err) {
      console.warn('Image clipboard write unavailable, falling back:', err);
    }
  }

  const filename = `end-of-stow-audit-${currentAuditExportPayload.shiftDate}.png`;
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'End-of-Stow Audit Scorecard' });
      return;
    } catch (err) {}
  }

  triggerFileDownload(blob, filename);
  showToast('Browser blocked direct image copy — downloaded PNG instead!', false);
}

async function downloadAuditScorecardPng() {
  if (!currentAuditExportPayload) return;
  const blob = await getAuditCanvasPngBlob();
  if (!blob) return;
  const suffix = currentAuditExportPayload.shiftLabel
    ? `-${currentAuditExportPayload.shiftLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    : '';
  triggerFileDownload(blob, `end-of-stow-audit-${currentAuditExportPayload.shiftDate}${suffix}.png`);
  showToast('Scorecard PNG downloaded!', false);
}

function openAuditSaveModal() {
  const m = calculateAuditMetrics();
  if (m.auditedAisles === 0) {
    showToast('Grade at least one aisle before saving a shift', false);
    return;
  }

  const overallTheme = getGradeTheme(m.overallGrade);
  elAuditSavePreview.innerHTML = `
    <div class="flex items-center gap-2.5">
      <div class="w-11 h-11 rounded-xl flex flex-col items-center justify-center font-extrabold ${overallTheme.pill}">
        <span class="text-lg leading-none">${m.overallGrade}</span>
        <span class="text-[9px] leading-none mt-0.5">${m.overallPct !== null ? `${m.overallPct}%` : '--'}</span>
      </div>
      <div>
        <p class="text-xs font-extrabold text-slate-900">Overall Grade ${m.overallGrade} (${m.overallPct !== null ? `${m.overallPct}%` : '--'})</p>
        <p class="text-[11px] text-slate-500 font-medium">Clean: ${m.cleanGrade} (${m.cleanPct !== null ? `${m.cleanPct}%` : '--'}) &bull; Tidiness: ${m.tidyGrade} (${m.tidyPct !== null ? `${m.tidyPct}%` : '--'}) &bull; Zipping: ${m.zipGrade} (${m.zipPct !== null ? `${m.zipPct}%` : '--'})</p>
      </div>
    </div>
    <span class="px-2 py-1 rounded-lg text-[11px] font-extrabold bg-white border border-slate-200 text-slate-700 shrink-0">${m.auditedAisles}/${m.totalAisles}</span>
  `;

  elAuditSaveDate.value = getShiftDateKey();
  elAuditSaveLabel.value = '';
  elAuditSaveNote.value = '';
  elAuditSaveResetAfter.checked = false;

  elAuditSaveModal.classList.remove('hidden');
  elAuditSaveModal.classList.add('flex');
}

function closeAuditSaveModal() {
  elAuditSaveModal.classList.add('hidden');
  elAuditSaveModal.classList.remove('flex');
}

// -----------------------------------------------------------------------
// 11C. END-OF-STOW AUDIT EVENT LISTENERS
// -----------------------------------------------------------------------
elBtnAuditSubtabCurrent.addEventListener('click', () => {
  state.auditSubTab = 'current';
  renderAuditSubTabs();
});

elBtnAuditSubtabHistory.addEventListener('click', () => {
  state.auditSubTab = 'history';
  renderAuditSubTabs();
  renderAuditHistory();
});

elBtnSaveAuditShift.addEventListener('click', openAuditSaveModal);
elBtnCloseAuditSaveX.addEventListener('click', closeAuditSaveModal);
elBtnCancelAuditSave.addEventListener('click', closeAuditSaveModal);
elAuditSaveModal.addEventListener('click', (e) => {
  if (e.target === elAuditSaveModal) closeAuditSaveModal();
});

elAuditShiftChips.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-shift-chip]');
  if (!chip) return;
  elAuditSaveLabel.value = chip.getAttribute('data-shift-chip') || '';
});

elBtnConfirmAuditSave.addEventListener('click', async () => {
  const record = buildAuditShiftRecord({
    shiftDate: elAuditSaveDate.value || getShiftDateKey(),
    shiftLabel: elAuditSaveLabel.value,
    note: elAuditSaveNote.value,
  });

  state.auditHistory = sortAuditHistoryEntries([record, ...state.auditHistory]);
  await saveAuditHistory();

  const shouldReset = elAuditSaveResetAfter.checked;
  if (shouldReset) {
    previousAuditSnapshot = JSON.parse(JSON.stringify(state.auditAisles));
    previousAuditHistorySnapshot = null;
    previousAislesSnapshot = null;
    state.auditAisles = {};
    await saveAuditState();
  }

  closeAuditSaveModal();
  state.auditSubTab = 'history';
  renderAuditAll();
  showToast(
    shouldReset
      ? `Saved Grade ${record.overallGrade} (${record.overallPct}%) & cleared checklist!`
      : `Saved shift grade ${record.overallGrade} (${record.overallPct}%) to History!`,
    shouldReset
  );
});

elBtnExportAuditHistoryCsv.addEventListener('click', downloadAuditHistoryCsv);

elAuditHistoryList.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-hist-action]');
  if (!btn) return;
  const action = btn.getAttribute('data-hist-action');
  const id = btn.getAttribute('data-hist-id');
  const record = state.auditHistory.find((entry) => entry.id === id);
  if (!record) return;

  if (action === 'share') {
    openAuditExportModal(buildExportPayloadFromRecord(record));
  } else if (action === 'csv') {
    downloadAuditShiftCsv(buildExportPayloadFromRecord(record));
  } else if (action === 'delete') {
    previousAuditHistorySnapshot = JSON.parse(JSON.stringify(state.auditHistory));
    previousAuditSnapshot = null;
    previousAislesSnapshot = null;
    state.auditHistory = state.auditHistory.filter((entry) => entry.id !== id);
    await saveAuditHistory();
    renderAuditAll();
    showToast('Saved shift removed from history', true);
  }
});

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
    previousAuditHistorySnapshot = null;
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

elBtnCopyAudit.addEventListener('click', () => {
  openAuditExportModal(buildExportPayloadFromCurrent());
});

elBtnCloseAuditExportX.addEventListener('click', closeAuditExportModal);
elAuditExportModal.addEventListener('click', (e) => {
  if (e.target === elAuditExportModal) closeAuditExportModal();
});
elBtnAuditCopyGraphic.addEventListener('click', copyAuditGraphicToClipboard);
elBtnAuditDownloadPng.addEventListener('click', downloadAuditScorecardPng);
elBtnAuditDownloadCsv.addEventListener('click', () => {
  if (currentAuditExportPayload) downloadAuditShiftCsv(currentAuditExportPayload);
});
elBtnAuditCopyCompactText.addEventListener('click', async () => {
  if (!currentAuditExportPayload) return;
  const text = generateAuditCompactSlackText(currentAuditExportPayload);
  if (await copyTextToClipboard(text)) showToast('Compact Slack summary copied!', false);
  else openSummaryModal(text);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!elAuditSaveModal.classList.contains('hidden')) closeAuditSaveModal();
    if (!elAuditExportModal.classList.contains('hidden')) closeAuditExportModal();
  }
});

elBtnResetAudit.addEventListener('click', () => {
  if (Object.keys(state.auditAisles).length === 0) {
    showToast('Audit is already empty', false);
    return;
  }
  previousAuditSnapshot = JSON.parse(JSON.stringify(state.auditAisles));
  previousAuditHistorySnapshot = null;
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
loadLocalAuditHistory();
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
