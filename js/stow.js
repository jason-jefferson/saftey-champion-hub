import {
  CLUSTERS,
  db,
  isFirebaseConfigured,
  doc,
  onSnapshot,
  setDoc,
  setSyncStatus,
  beginCloudWrite,
  endCloudWrite,
  getPendingWrites,
  showToast,
  copyTextToClipboard,
  openSummaryModal,
  updateMenuBadge,
} from '../app.js';

const STORAGE_KEY = 'safety_champion_stow_cart_tracker_v1';

let aisles = {};
let collapsed = {};
let activeCluster = 'ALL';
let missingOnly = false;
let shiftDocRef = null;

export function init(root) {
  const elStatCompliant = root.querySelector('#stat-compliant');
  const elStatRequiredTotal = root.querySelector('#stat-required-total');
  const elStatCompliantPct = root.querySelector('#stat-compliant-pct');
  const elStatMissingCarts = root.querySelector('#stat-missing-carts');
  const elStatMissingBins = root.querySelector('#stat-missing-bins');
  const elStatP2bCarts = root.querySelector('#stat-p2b-carts');
  const elComplianceBar = root.querySelector('#compliance-bar');
  const elClusterPills = root.querySelector('#cluster-pills');
  const elBtnMissingOnly = root.querySelector('#btn-missing-only');
  const elClustersContainer = root.querySelector('#clusters-container');
  const elEmptyState = root.querySelector('#empty-state');
  const elBtnClearFilters = root.querySelector('#btn-clear-filters');
  const elBtnCopySummary = root.querySelector('#btn-copy-summary');
  const elBtnResetShift = root.querySelector('#btn-reset-shift');
  const elResetModal = root.querySelector('#reset-modal');
  const elBtnCancelReset = root.querySelector('#btn-cancel-reset');
  const elBtnConfirmReset = root.querySelector('#btn-confirm-reset');

  function loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (!isFirebaseConfigured && parsed.aisles) aisles = parsed.aisles;
          if (parsed.collapsed) collapsed = parsed.collapsed;
        }
      }
    } catch (err) {}
  }

  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ aisles, collapsed }));
    } catch (err) {}
  }

  /** Persists aisle state locally and pushes the full aisle map to Firestore when syncToCloud is true. */
  async function saveState(syncToCloud = true) {
    saveLocal();
    if (!syncToCloud || !shiftDocRef) return;
    beginCloudWrite('Saving to Firestore...');
    try {
      await setDoc(shiftDocRef, { aisles, updatedAt: new Date().toISOString() }, { merge: false });
      endCloudWrite(true, 'Synced with Firestore');
    } catch (err) {
      endCloudWrite(false, 'Firestore write failed');
      showToast('Cloud sync error — check Firestore rules', false);
    }
  }

  function getAisleState(key) {
    return aisles[key] || { cart: false, bin: false, declined: false };
  }

  function isAisleMissing(aisle) {
    const s = getAisleState(aisle.key);
    return (aisle.required && !s.cart && !s.declined) || (s.cart && !s.bin);
  }

  /**
   * Computes required compliance across Clusters G-C (1 compliant item per aisle
   * once both Cart + Jiffy Bin are marked, or Declined) plus optional P2B extra carts.
   */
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

  /** Builds a plain-text Slack audit summary listing compliance %, missing carts/bins, declines, and P2B extras. */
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
    updateMenuBadge(
      'tab-stow',
      `${pct}%`,
      'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-400 text-slate-950 shrink-0'
    );
    elStatMissingCarts.textContent = m.missingCarts;
    elStatMissingBins.textContent = m.missingBins;
    elStatP2bCarts.textContent = m.extraP2bCarts;
    elComplianceBar.style.width = `${pct}%`;
  }

  function renderFilterBar() {
    const pillOptions = ['ALL', ...CLUSTERS.map((c) => c.id)];
    elClusterPills.innerHTML = pillOptions.map((opt) => {
      const isActive = activeCluster === opt;
      const clusterObj = CLUSTERS.find((c) => c.id === opt);
      const isOptional = clusterObj && !clusterObj.required;
      let classes = 'shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition active:scale-95 border ';
      classes += isActive
        ? (isOptional ? 'bg-sky-600 text-white border-sky-600 shadow-sm' : 'bg-slate-900 text-white border-slate-900 shadow-sm')
        : (isOptional ? 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100');
      return `<button type="button" data-filter-cluster="${opt}" class="${classes}">${opt === 'ALL' ? 'All' : opt}</button>`;
    }).join('');

    elBtnMissingOnly.setAttribute('aria-pressed', String(missingOnly));
    elBtnMissingOnly.className = missingOnly
      ? 'shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-amber-500 text-white border-amber-600 shadow-sm'
      : 'shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200';
  }

  /** Renders one aisle row with color-coded status indicator and Cart / Jiffy Bin / Declined toggle buttons. */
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

  /** Renders visible cluster cards with per-cluster readiness badges, Missing Only filtering, and collapse state. */
  function renderClusters() {
    const visibleClusters = CLUSTERS.filter((c) => activeCluster === 'ALL' || activeCluster === c.id);
    let renderedSections = 0;
    const htmlParts = [];

    visibleClusters.forEach((cluster) => {
      const filteredAisles = missingOnly ? cluster.aisles.filter((a) => isAisleMissing(a)) : cluster.aisles;
      if (missingOnly && filteredAisles.length === 0) return;
      renderedSections++;

      const totalAisles = cluster.aisles.length;
      let readyCount = 0, extraCartsCount = 0, clusterMissingBins = 0;
      cluster.aisles.forEach((a) => {
        const s = getAisleState(a.key);
        if (cluster.required) { if ((s.cart && s.bin) || s.declined) readyCount++; }
        else if (s.cart) extraCartsCount++;
        if (s.cart && !s.bin) clusterMissingBins++;
      });

      const isCollapsed = Boolean(collapsed[cluster.id]) && !missingOnly;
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

  function renderAll() {
    renderDashboard();
    renderFilterBar();
    renderClusters();
  }

  // Event Listeners
  elClusterPills.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter-cluster]');
    if (!btn) return;
    activeCluster = btn.getAttribute('data-filter-cluster');
    renderAll();
  });

  elBtnMissingOnly.addEventListener('click', () => {
    missingOnly = !missingOnly;
    renderAll();
  });

  elBtnClearFilters.addEventListener('click', () => {
    activeCluster = 'ALL';
    missingOnly = false;
    renderAll();
  });

  elClustersContainer.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.getAttribute('data-action');
    if (action === 'toggle-collapse') {
      const cid = target.getAttribute('data-cluster');
      collapsed[cid] = !collapsed[cid];
      saveState(false);
      return renderClusters();
    }
    if (action === 'mark-all-cluster') {
      const cid = target.getAttribute('data-cluster');
      const cluster = CLUSTERS.find((c) => c.id === cid);
      if (!cluster) return;
      const snapshot = JSON.parse(JSON.stringify(aisles));
      cluster.aisles.forEach((a) => {
        if (!getAisleState(a.key).declined) aisles[a.key] = { cart: true, bin: true, declined: false };
      });
      saveState();
      renderAll();
      return showToast(`Cluster ${cid} marked Cart + Bin`, true, () => {
        aisles = snapshot;
        saveState();
        renderAll();
        showToast('Action undone', false);
      });
    }
    const key = target.getAttribute('data-key');
    if (!key) return;
    const cur = { ...getAisleState(key) };
    if (action === 'toggle-cart') { cur.cart = !cur.cart; if (cur.cart) cur.declined = false; }
    else if (action === 'toggle-bin') { cur.bin = !cur.bin; if (cur.bin) cur.declined = false; }
    else if (action === 'toggle-declined') { cur.declined = !cur.declined; if (cur.declined) { cur.cart = false; cur.bin = false; } }
    aisles[key] = cur;
    saveState();
    renderAll();
  });

  elBtnResetShift.addEventListener('click', () => {
    elResetModal.classList.remove('hidden');
    elResetModal.classList.add('flex');
  });

  elBtnCancelReset.addEventListener('click', () => {
    elResetModal.classList.add('hidden');
    elResetModal.classList.remove('flex');
  });

  elBtnConfirmReset.addEventListener('click', () => {
    const snapshot = JSON.parse(JSON.stringify(aisles));
    aisles = {};
    saveState();
    elResetModal.classList.add('hidden');
    elResetModal.classList.remove('flex');
    renderAll();
    showToast('Shift checklist reset', true, () => {
      aisles = snapshot;
      saveState();
      renderAll();
      showToast('Shift reset undone', false);
    });
  });

  elBtnCopySummary.addEventListener('click', async () => {
    const text = generateShiftSummary();
    if (await copyTextToClipboard(text)) showToast('Shift summary copied for Slack!', false);
    else openSummaryModal(text);
  });

  // Boot & Firestore Sync
  loadLocal();
  renderAll();

  if (db) {
    shiftDocRef = doc(db, 'stowTracker', 'currentShift');
    onSnapshot(shiftDocRef, (snapshot) => {
      aisles = snapshot.exists() && snapshot.data().aisles ? snapshot.data().aisles : {};
      if (getPendingWrites() === 0) setSyncStatus('saved', 'Connected to Firestore');
      renderAll();
    }, () => setSyncStatus('error', 'Stow sync error'));
  }
}
