import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
  getFirestore,
  doc,
  collection,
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
  knownAssociates: [],
  ppeInventory: JSON.parse(JSON.stringify(DEFAULT_PPE_INVENTORY)),
  ppeCheckouts: [],
  selectedPpeType: 'cold',
  selectedPpeSize: 'L',
};

let previousAislesSnapshot = null;
let toastTimeout = null;

const isFirebaseConfigured = Boolean(firebaseConfig.apiKey) && firebaseConfig.apiKey !== 'YOUR_API_KEY';
let db = null;
let shiftDocRef = null;
let recognitionsColRef = null;
let ppeInvDocRef = null;
let ppeCheckoutsColRef = null;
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
const elTabBadgeShoutouts = document.getElementById('tab-badge-shoutouts');
const elTabBadgePpe = document.getElementById('tab-badge-ppe');
const elAssociateSuggestions = document.getElementById('associate-suggestions');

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

function refreshAssociateAutocomplete() {
  const names = new Set(state.knownAssociates);
  state.ppeCheckouts.forEach((c) => { if (c.associate) names.add(c.associate); });
  elAssociateSuggestions.innerHTML = [...names].sort().map((n) => `<option value="${n}"></option>`).join('');
}

function switchHubTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll('.hub-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== tabId);
  });

  document.querySelectorAll('.hub-tab-btn').forEach((btn) => {
    const isTarget = btn.getAttribute('data-hub-tab') === tabId;
    btn.className = isTarget
      ? 'hub-tab-btn flex-1 min-w-[115px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition active:scale-95 bg-slate-900 text-white shadow-sm'
      : 'hub-tab-btn flex-1 min-w-[115px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition active:scale-95 text-slate-600 hover:bg-slate-200/70';
  });

  const isStow = tabId === 'tab-stow';
  elStowHeaderActions.classList.toggle('hidden', !isStow);
  elStowHeaderControls.classList.toggle('hidden', !isStow);

  if (tabId === 'tab-stow') {
    elHubSubtitle.textContent = 'Stow Cart & Jiffy Bin Audit (Clusters G → A)';
  } else if (tabId === 'tab-shoutouts') {
    elHubSubtitle.textContent = 'Positive Safety Recognition & WHS Engagements';
    syncAutoPhaseUI();
  } else {
    elHubSubtitle.textContent = 'Cold Weather & Rain Jacket Inventory & Follow-Ups';
    renderPpeAll();
  }
}

document.querySelectorAll('.hub-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchHubTab(btn.getAttribute('data-hub-tab')));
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
      }
    }
  } catch (err) {}
}

function saveLocalState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ aisles: state.aisles, collapsed: state.collapsed }));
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
      state.knownAssociates = [...new Set(allDocs.map((d) => d.associate).filter(Boolean))].sort();
      state.recognitions = allDocs.filter((d) => d.shiftDate === todayKey).sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
      refreshAssociateAutocomplete();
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
        refreshAssociateAutocomplete();
        renderPpeAll();
      },
      (err) => {
        console.error('PPE Checkouts sync error:', err);
        setSyncStatus('error', 'PPE Checkouts blocked — check Firestore rules');
        showToast('PPE Checkouts sync error — check Firestore rules', false);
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
  const openTasks = state.ppeCheckouts.filter(
    (c) => c.status === 'followup' && (c.associate || '').toLowerCase() === clean
  );
  if (openTasks.length > 0) {
    const items = openTasks.map((t) => `${t.type === 'cold' ? 'Cold' : 'Rain'} (${t.size}) from ${t.shiftDate}`).join(', ');
    elPpeRepeatWarning.textContent = `Heads up: ${nameInput.trim()} still has ${openTasks.length} unreturned jacket(s): ${items}`;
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
    ? 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-500 text-white'
    : 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700';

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
  const associate = elPpeAssociate.value.trim();
  const tag = elPpeTag.value.trim();
  if (!associate) {
    showToast('Enter an associate login or name', false);
    elPpeAssociate.focus();
    return;
  }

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
  elPpeRepeatWarning.classList.add('hidden');

  if (ppeCheckoutsColRef) {
    try {
      await addDoc(ppeCheckoutsColRef, entry);
      showToast(`Issued ${entry.type === 'cold' ? 'Cold' : 'Rain'} (${entry.size}) to ${associate}`, false);
    } catch (err) {
      showToast('Error saving checkout — check Firestore rules', false);
    }
  } else {
    state.ppeCheckouts.unshift({ id: String(Date.now()), ...entry });
    renderPpeAll();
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
  if (copied) showToast('PPE summary copied for Slack/Chime!', false);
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
  const associate = elSoAssociate.value.trim();
  const behaviors = Array.from(elSoBehaviorChips.querySelectorAll('.so-chip.selected')).map((c) => c.getAttribute('data-behavior'));
  if (!associate) { showToast('Enter an associate login or name first', false); return elSoAssociate.focus(); }
  if (behaviors.length === 0) return showToast('Tap at least one safe behavior', false);

  const entry = {
    associate, behaviors, zone: elSoZone.value, phase: elSoPhase.value,
    note: elSoNote.value.trim(), shiftDate: getShiftDateKey(), timestamp: new Date().toISOString(),
  };

  elSoAssociate.value = '';
  elSoNote.value = '';
  elSoBehaviorChips.querySelectorAll('.so-chip.selected').forEach((chip) => {
    chip.className = 'so-chip min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 active:scale-95 transition';
  });

  if (recognitionsColRef) {
    try {
      await addDoc(recognitionsColRef, entry);
      showToast(`Saved shoutout for ${associate}!`, false);
    } catch (err) { showToast('Error saving recognition to cloud', false); }
  } else {
    state.recognitions.unshift({ id: String(Date.now()), ...entry });
    renderShoutouts();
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
  if (copied) showToast(`Copied ${mode === 'slack' ? 'Slack/Chime' : 'WHS'} shoutouts!`, false);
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
  if (previousAislesSnapshot) {
    state.aisles = previousAislesSnapshot; previousAislesSnapshot = null;
    saveState(); renderAll(); showToast('Action undone', false);
  }
});
elBtnDismissBanner.addEventListener('click', () => elConfigBanner.classList.add('hidden'));
elBtnResetShift.addEventListener('click', () => { elResetModal.classList.remove('hidden'); elResetModal.classList.add('flex'); });
elBtnCancelReset.addEventListener('click', () => { elResetModal.classList.add('hidden'); elResetModal.classList.remove('flex'); });
elBtnConfirmReset.addEventListener('click', () => {
  previousAislesSnapshot = JSON.parse(JSON.stringify(state.aisles));
  state.aisles = {}; saveState();
  elResetModal.classList.add('hidden'); elResetModal.classList.remove('flex');
  renderAll(); showToast('Shift checklist reset', true);
});
elBtnCopySummary.addEventListener('click', async () => {
  const text = generateShiftSummary();
  if (await copyTextToClipboard(text)) showToast('Shift summary copied for Slack/Chime!', false);
  else openSummaryModal(text);
});
elBtnSelectSummary.addEventListener('click', () => { elSummaryTextarea.focus(); elSummaryTextarea.select(); });
elBtnCloseSummary.addEventListener('click', closeSummaryModal);
elBtnCloseSummaryX.addEventListener('click', closeSummaryModal);

// -----------------------------------------------------------------------
// 9. INITIALIZATION
// -----------------------------------------------------------------------
loadLocalState();
syncAutoPhaseUI();
renderAll();
renderShoutouts();
renderPpeAll();
initFirebaseSync();
