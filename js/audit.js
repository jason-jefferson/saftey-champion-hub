import {
  CLUSTERS,
  db,
  doc,
  onSnapshot,
  setDoc,
  showToast,
  copyTextToClipboard,
  openSummaryModal,
  updateMenuBadge,
} from '../app.js';

const AUDIT_STORAGE_KEY = 'safety_champion_end_of_stow_audit_v1';

let auditAisles = {};
let auditCollapsed = {};
let auditCluster = 'ALL';
let auditIssuesOnly = false;
let auditDocRef = null;
let auditCloudEnabled = false;

export function init(root) {
  const elAuditProgressText = root.querySelector('#audit-progress-text');
  const elBtnCopyAudit = root.querySelector('#btn-copy-audit');
  const elBtnResetAudit = root.querySelector('#btn-reset-audit');
  const elAuditCardOverall = root.querySelector('#audit-card-overall');
  const elAuditGradeOverall = root.querySelector('#audit-grade-overall');
  const elAuditPctOverall = root.querySelector('#audit-pct-overall');
  const elAuditCardClean = root.querySelector('#audit-card-clean');
  const elAuditGradeClean = root.querySelector('#audit-grade-clean');
  const elAuditSubClean = root.querySelector('#audit-sub-clean');
  const elAuditCardBags = root.querySelector('#audit-card-bags');
  const elAuditGradeBags = root.querySelector('#audit-grade-bags');
  const elAuditSubBags = root.querySelector('#audit-sub-bags');
  const elAuditProgressBar = root.querySelector('#audit-progress-bar');
  const elAuditStatDirty = root.querySelector('#audit-stat-dirty');
  const elAuditStatTidy = root.querySelector('#audit-stat-tidy');
  const elAuditStatAllZip = root.querySelector('#audit-stat-all-zip');
  const elAuditStatPartial = root.querySelector('#audit-stat-partial');
  const elAuditStatOpen = root.querySelector('#audit-stat-open');
  const elAuditClusterPills = root.querySelector('#audit-cluster-pills');
  const elBtnAuditIssuesOnly = root.querySelector('#btn-audit-issues-only');
  const elAuditIssuesCount = root.querySelector('#audit-issues-count');
  const elAuditClustersContainer = root.querySelector('#audit-clusters-container');
  const elAuditEmptyState = root.querySelector('#audit-empty-state');
  const elBtnAuditClearFilters = root.querySelector('#btn-audit-clear-filters');

  function loadLocalAudit() {
    try {
      const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (parsed.aisles && typeof parsed.aisles === 'object') auditAisles = parsed.aisles;
          if (parsed.collapsed && typeof parsed.collapsed === 'object') auditCollapsed = parsed.collapsed;
        }
      }
    } catch (err) {}
  }

  function saveLocalAudit() {
    try {
      localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify({ aisles: auditAisles, collapsed: auditCollapsed }));
    } catch (err) {}
  }

  /** Persists audit progress to localStorage and mirrors to Firestore when endOfStowAudit rules allow writes. */
  async function saveAuditState(syncToCloud = true) {
    saveLocalAudit();
    if (!syncToCloud || !auditDocRef || !auditCloudEnabled) return;
    try {
      await setDoc(auditDocRef, { aisles: auditAisles, updatedAt: new Date().toISOString() }, { merge: false });
    } catch (err) {
      console.warn('Could not save End-of-Stow Audit to Firestore, saved locally:', err);
      auditCloudEnabled = false;
    }
  }

  function getAuditAisleState(key) {
    return auditAisles[key] || { clean: null, bagsTidy: null, bagsZipped: null };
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

  /**
   * Scores bag condition for a single aisle (0-100). Weights zipping at 60%
   * (All=100, Partial=50, Open=0) and tidiness at 40% (Tidy=100, Messy=0),
   * or falls back to whichever single check has been completed.
   */
  function getAuditBagScore(s) {
    const hasTidy = s.bagsTidy === 'tidy' || s.bagsTidy === 'messy';
    const hasZip = s.bagsZipped === 'all' || s.bagsZipped === 'partial' || s.bagsZipped === 'open';
    if (!hasTidy && !hasZip) return null;
    const tidyScore = s.bagsTidy === 'tidy' ? 100 : 0;
    const zipScore = s.bagsZipped === 'all' ? 100 : (s.bagsZipped === 'partial' ? 50 : 0);
    if (hasTidy && hasZip) return Math.round(zipScore * 0.6 + tidyScore * 0.4);
    if (hasZip) return zipScore;
    return tidyScore;
  }

  /** Averages aisle cleanliness (Yes=100, No=0) and bag score for an aisle, returning null if unchecked. */
  function getAuditAisleScore(s) {
    const cleanScore = s.clean === 'yes' ? 100 : (s.clean === 'no' ? 0 : null);
    const bagScore = getAuditBagScore(s);
    if (cleanScore !== null && bagScore !== null) return Math.round((cleanScore + bagScore) / 2);
    if (cleanScore !== null) return cleanScore;
    if (bagScore !== null) return bagScore;
    return null;
  }

  /**
   * Aggregates cleanliness, bag zipping/tidiness, and overall A-F grades across
   * all clusters (or a single clusterId). Unchecked aisles are excluded from averages.
   */
  function calculateAuditMetrics(clusterFilter = null) {
    let totalAisles = 0, auditedAisles = 0, issueAisles = 0;
    let cleanChecked = 0, cleanYes = 0, cleanNo = 0;
    let bagChecked = 0, bagScoreSum = 0;
    let tidyCount = 0, messyCount = 0;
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

        if (s.bagsTidy === 'tidy') tidyCount++;
        else if (s.bagsTidy === 'messy') messyCount++;

        if (s.bagsZipped === 'all') allZipCount++;
        else if (s.bagsZipped === 'partial') partialZipCount++;
        else if (s.bagsZipped === 'open') openZipCount++;

        const bScore = getAuditBagScore(s);
        if (bScore !== null) {
          bagChecked++;
          bagScoreSum += bScore;
        }
      });
    });

    const cleanPct = cleanChecked > 0 ? Math.round((cleanYes / cleanChecked) * 100) : null;
    const bagPct = bagChecked > 0 ? Math.round(bagScoreSum / bagChecked) : null;
    let overallPct = null;
    if (cleanPct !== null && bagPct !== null) overallPct = Math.round((cleanPct + bagPct) / 2);
    else if (cleanPct !== null) overallPct = cleanPct;
    else if (bagPct !== null) overallPct = bagPct;

    return {
      totalAisles, auditedAisles, issueAisles,
      cleanChecked, cleanYes, cleanNo,
      bagChecked, tidyCount, messyCount,
      allZipCount, partialZipCount, openZipCount,
      cleanPct, bagPct, overallPct,
      cleanGrade: scoreToLetterGrade(cleanPct),
      bagGrade: scoreToLetterGrade(bagPct),
      overallGrade: scoreToLetterGrade(overallPct),
    };
  }

  function renderAuditDashboard() {
    const m = calculateAuditMetrics();
    const progressPct = m.totalAisles > 0 ? Math.round((m.auditedAisles / m.totalAisles) * 100) : 0;
    elAuditProgressText.textContent = `${m.auditedAisles} / ${m.totalAisles} aisles audited (${progressPct}%)`;
    elAuditProgressBar.style.width = `${progressPct}%`;

    const overallTheme = getGradeTheme(m.overallGrade);
    elAuditCardOverall.className = overallTheme.card;
    elAuditGradeOverall.className = overallTheme.letterText;
    elAuditGradeOverall.textContent = m.overallGrade;
    elAuditPctOverall.className = overallTheme.subText;
    elAuditPctOverall.textContent = m.overallPct !== null ? `${m.overallPct}%` : '--%';

    const cleanTheme = getGradeTheme(m.cleanGrade);
    elAuditCardClean.className = cleanTheme.card;
    elAuditGradeClean.className = cleanTheme.letterText;
    elAuditGradeClean.textContent = m.cleanGrade;
    elAuditSubClean.className = cleanTheme.subText;
    elAuditSubClean.textContent = m.cleanChecked > 0 ? `${m.cleanYes}/${m.cleanChecked}` : '0/0';

    const bagTheme = getGradeTheme(m.bagGrade);
    elAuditCardBags.className = bagTheme.card;
    elAuditGradeBags.className = bagTheme.letterText;
    elAuditGradeBags.textContent = m.bagGrade;
    elAuditSubBags.className = bagTheme.subText;
    elAuditSubBags.textContent = m.bagPct !== null ? `${m.bagPct}%` : '--%';

    updateMenuBadge('tab-audit', m.overallGrade, overallTheme.badge);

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
      const isActive = auditCluster === opt;
      const classes = isActive
        ? 'shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition active:scale-95 border bg-slate-900 text-white border-slate-900 shadow-sm'
        : 'shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition active:scale-95 border bg-white text-slate-700 border-slate-200 hover:bg-slate-100';
      return `<button type="button" data-audit-cluster="${opt}" class="${classes}">${opt === 'ALL' ? 'All' : opt}</button>`;
    }).join('');

    elBtnAuditIssuesOnly.setAttribute('aria-pressed', String(auditIssuesOnly));
    elBtnAuditIssuesOnly.className = auditIssuesOnly
      ? 'shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-amber-500 text-slate-950 border-amber-600 shadow-sm'
      : 'shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200';
  }

  /** Builds an aisle audit row with its live letter grade and 1-tap Clean, Tidy, and Bag Zipping controls. */
  function buildAuditAisleRowHTML(aisle) {
    const s = getAuditAisleState(aisle.key);
    const score = getAuditAisleScore(s);
    const grade = scoreToLetterGrade(score);
    const issue = hasAuditAisleIssue(s);
    const checked = isAuditAisleChecked(s);

    let borderClass = 'border-l-slate-300', rowBgClass = 'bg-white';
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
          <div class="space-y-1">
            <span class="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Clean Aisle?</span>
            <div class="grid grid-cols-2 gap-1.5">
              <button type="button" data-audit-action="clean" data-audit-val="yes" data-key="${aisle.key}" class="${btnBase} ${cleanYesCls}">Yes</button>
              <button type="button" data-audit-action="clean" data-audit-val="no" data-key="${aisle.key}" class="${btnBase} ${cleanNoCls}">No</button>
            </div>
          </div>
          <div class="space-y-1">
            <span class="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Bags Glance</span>
            <div class="grid grid-cols-2 gap-1.5">
              <button type="button" data-audit-action="bagsTidy" data-audit-val="tidy" data-key="${aisle.key}" class="${btnBase} ${tidyCls}">Tidy</button>
              <button type="button" data-audit-action="bagsTidy" data-audit-val="messy" data-key="${aisle.key}" class="${btnBase} ${messyCls}">Not Tidy</button>
            </div>
          </div>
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
    const visibleClusters = CLUSTERS.filter((c) => auditCluster === 'ALL' || auditCluster === c.id);
    let renderedSections = 0;
    const htmlParts = [];

    visibleClusters.forEach((cluster) => {
      const filteredAisles = auditIssuesOnly
        ? cluster.aisles.filter((a) => hasAuditAisleIssue(getAuditAisleState(a.key)))
        : cluster.aisles;
      if (auditIssuesOnly && filteredAisles.length === 0) return;
      renderedSections++;

      const cm = calculateAuditMetrics(cluster.id);
      const gradeTheme = getGradeTheme(cm.overallGrade);
      const isCollapsed = Boolean(auditCollapsed[cluster.id]) && !auditIssuesOnly;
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

  /** Builds a Slack-formatted end-of-stow report with overall/category/cluster grades and lists of flagged aisles. */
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
      `End-of-Stow Audit — Aisle Cleanliness & Bag Zipping (${timestamp})`,
      `Overall Grade: ${m.overallGrade}${m.overallPct !== null ? ` (${m.overallPct}%)` : ''} | Audited: ${m.auditedAisles}/${m.totalAisles} aisles`,
      `• Aisle Cleanliness: Grade ${m.cleanGrade}${m.cleanPct !== null ? ` (${m.cleanYes}/${m.cleanChecked} clean, ${m.cleanPct}%)` : ''}`,
      `• Bag Zipping & Tidiness: Grade ${m.bagGrade}${m.bagPct !== null ? ` (${m.bagPct}%)` : ''} — Tidy: ${m.tidyCount}, Messy: ${m.messyCount} | All Zipped: ${m.allZipCount}, Partial: ${m.partialZipCount}, Open: ${m.openZipCount}`,
      `Packages on Floor / Dirty Aisles (${dirtyAisles.length}): ${fmt(dirtyAisles)}`,
      `Bags Not Tidy (${messyBagAisles.length}): ${fmt(messyBagAisles)}`,
      `Partially Zipped Bags (${partialBagAisles.length}): ${fmt(partialBagAisles)}`,
      `Open Bags (${openBagAisles.length}): ${fmt(openBagAisles)}`,
    ];

    const clusterGrades = CLUSTERS.map((c) => {
      const cm = calculateAuditMetrics(c.id);
      return cm.overallGrade !== '--' ? `${c.id}: ${cm.overallGrade}` : null;
    }).filter(Boolean);
    if (clusterGrades.length > 0) lines.push(`Cluster Grades: ${clusterGrades.join(' | ')}`);
    return lines.join('\n');
  }

  // Event Listeners
  elAuditClusterPills.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-audit-cluster]');
    if (!btn) return;
    auditCluster = btn.getAttribute('data-audit-cluster');
    renderAuditAll();
  });

  elBtnAuditIssuesOnly.addEventListener('click', () => {
    auditIssuesOnly = !auditIssuesOnly;
    renderAuditAll();
  });

  elBtnAuditClearFilters.addEventListener('click', () => {
    auditCluster = 'ALL';
    auditIssuesOnly = false;
    renderAuditAll();
  });

  elAuditClustersContainer.addEventListener('click', (e) => {
    const target = e.target.closest('[data-audit-action]');
    if (!target) return;
    const action = target.getAttribute('data-audit-action');

    if (action === 'toggle-collapse') {
      const cid = target.getAttribute('data-cluster');
      auditCollapsed[cid] = !auditCollapsed[cid];
      saveAuditState(false);
      return renderAuditClusters();
    }

    if (action === 'mark-all-pass') {
      const cid = target.getAttribute('data-cluster');
      const cluster = CLUSTERS.find((c) => c.id === cid);
      if (!cluster) return;
      const snapshot = JSON.parse(JSON.stringify(auditAisles));
      cluster.aisles.forEach((a) => {
        auditAisles[a.key] = { clean: 'yes', bagsTidy: 'tidy', bagsZipped: 'all' };
      });
      saveAuditState();
      renderAuditAll();
      return showToast(`Cluster ${cid} marked Clean + Tidy + All Zipped`, true, () => {
        auditAisles = snapshot;
        saveAuditState();
        renderAuditAll();
        showToast('Audit action undone', false);
      });
    }

    const key = target.getAttribute('data-key');
    const val = target.getAttribute('data-audit-val');
    if (!key || !val) return;
    const cur = { ...getAuditAisleState(key) };
    cur[action] = cur[action] === val ? null : val;
    if (!cur.clean && !cur.bagsTidy && !cur.bagsZipped) delete auditAisles[key];
    else auditAisles[key] = cur;
    saveAuditState();
    renderAuditAll();
  });

  elBtnCopyAudit.addEventListener('click', async () => {
    const text = generateAuditSlackSummary();
    if (await copyTextToClipboard(text)) showToast('End-of-Stow audit report copied for Slack!', false);
    else openSummaryModal(text);
  });

  elBtnResetAudit.addEventListener('click', () => {
    if (Object.keys(auditAisles).length === 0) {
      showToast('Audit is already empty', false);
      return;
    }
    const snapshot = JSON.parse(JSON.stringify(auditAisles));
    auditAisles = {};
    saveAuditState();
    renderAuditAll();
    showToast('End-of-Stow audit reset', true, () => {
      auditAisles = snapshot;
      saveAuditState();
      renderAuditAll();
      showToast('Audit reset undone', false);
    });
  });

  // Boot & Firestore Sync
  loadLocalAudit();
  renderAuditAll();

  if (db) {
    auditDocRef = doc(db, 'endOfStowAudit', 'currentShift');
    onSnapshot(
      auditDocRef,
      (snapshot) => {
        auditCloudEnabled = true;
        if (snapshot.exists() && snapshot.data().aisles) {
          auditAisles = snapshot.data().aisles;
          saveLocalAudit();
        }
        renderAuditAll();
      },
      (err) => {
        console.warn('End-of-Stow Audit Firestore listener unavailable, using local storage:', err);
        auditCloudEnabled = false;
      }
    );
  }
}
