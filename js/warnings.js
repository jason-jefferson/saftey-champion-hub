import {
  db,
  doc,
  collection,
  addDoc,
  deleteDoc,
  onSnapshot,
  getShiftDateKey,
  escapeHtml,
  showToast,
  copyTextToClipboard,
  openSummaryModal,
  updateMenuBadge,
  subscribeAssociates,
  findAssociateMatch,
  formatAssociateLabel,
  ensureAssociateInDirectory,
  setupAssociateAutocomplete,
} from '../app.js';

const WARNINGS_STORAGE_KEY = 'safety_champion_warnings_v1';
const WARNING_WINDOW_DAYS = 14;
const WARNING_WINDOW_MS = WARNING_WINDOW_DAYS * 24 * 60 * 60 * 1000;
const WARNING_ESCALATION_THRESHOLD = 3;

let warnings = [];
let selectedWarningInfraction = '';
let warningFilter = 'active';
let warningsColRef = null;
let warningsCloudEnabled = false;
let currentAlertReportText = '';
let renderWarningsFn = null;

export function init(root) {
  const elWarnStatActive = root.querySelector('#warn-stat-active');
  const elWarnStatAlerts = root.querySelector('#warn-stat-alerts');
  const elWarnStatExpired = root.querySelector('#warn-stat-expired');
  const elWarnEscalationCard = root.querySelector('#warn-escalation-card');
  const elWarnEscalationCount = root.querySelector('#warn-escalation-count');
  const elWarnEscalationList = root.querySelector('#warn-escalation-list');
  const elWarnAssociateAlert = root.querySelector('#warn-associate-alert');
  const elWarnAssociate = root.querySelector('#warn-associate');
  const elWarnAssociateDropdown = root.querySelector('#warn-associate-dropdown');
  const elWarnInfractionChips = root.querySelector('#warn-infraction-chips');
  const elWarnNote = root.querySelector('#warn-note');
  const elBtnSaveWarning = root.querySelector('#btn-save-warning');
  const elWarnLogSubtitle = root.querySelector('#warn-log-subtitle');
  const elBtnCopyWarnings = root.querySelector('#btn-copy-warnings');
  const elWarnSearch = root.querySelector('#warn-search');
  const elBtnClearWarnSearch = root.querySelector('#btn-clear-warn-search');
  const elWarnLogList = root.querySelector('#warn-log-list');
  const elWarnEmptyState = root.querySelector('#warn-empty-state');
  const elWarnEmptyTitle = root.querySelector('#warn-empty-title');
  const elWarnEmptySub = root.querySelector('#warn-empty-sub');
  const elWarnAlertModal = root.querySelector('#warn-alert-modal');
  const elWarnAlertAssociate = root.querySelector('#warn-alert-associate');
  const elWarnAlertCount = root.querySelector('#warn-alert-count');
  const elWarnAlertDetails = root.querySelector('#warn-alert-details');
  const elBtnCopyWarnAlert = root.querySelector('#btn-copy-warn-alert');
  const elBtnCloseWarnAlert = root.querySelector('#btn-close-warn-alert');

  function loadLocalWarnings() {
    try {
      const raw = localStorage.getItem(WARNINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          warnings = parsed.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
        }
      }
    } catch (err) {}
  }

  function saveLocalWarnings() {
    try {
      localStorage.setItem(WARNINGS_STORAGE_KEY, JSON.stringify(warnings));
    } catch (err) {}
  }

  /** Returns true if a warning's timestamp falls within the active 14-day rolling window. */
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

  /**
   * Resolves a warning's associate string through the Associate Directory so
   * entries logged under different aliases (e.g. login vs full name) tally together.
   */
  function getAssociateCanonicalInfo(rawName) {
    const clean = (rawName || '').trim();
    const match = findAssociateMatch(clean);
    if (match) return { key: `assoc:${match.id}`, label: formatAssociateLabel(match) };
    return { key: `raw:${clean.toLowerCase()}`, label: clean };
  }

  /** Groups all active (<=14d) warnings into a Map keyed by canonical associate ID to compute live tallies. */
  function getActiveWarningsByAssociate(nowMs = Date.now()) {
    const map = new Map();
    warnings.forEach((w) => {
      if (!isWarningActive(w, nowMs)) return;
      const { key, label } = getAssociateCanonicalInfo(w.associate);
      if (!map.has(key)) map.set(key, { key, label, warnings: [] });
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
    return { label: entry ? entry.label : target.label, warnings: entry ? entry.warnings : [] };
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

  /** Opens the Manager Attention modal populated with an associate's active infractions and preps a Slack escalation report. */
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
    if (elWarnAlertModal.classList.contains('hidden')) return;
    elWarnAlertModal.classList.add('hidden');
    elWarnAlertModal.classList.remove('flex');
  }

  /** Displays an inline caution/alert banner on the form showing the typed associate's current 14-day warning count. */
  function updateWarnAssociateAlert(rawInput) {
    const { label, warnings: activeList } = getActiveWarningsForAssociateInput(rawInput);
    if (!label || activeList.length === 0) {
      elWarnAssociateAlert.classList.add('hidden');
      return;
    }

    const count = activeList.length;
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

  /** Saves a new warning to Firestore when available, falling back to a local-warn-* record in localStorage otherwise. */
  async function createWarningRecord(entry) {
    if (warningsColRef && warningsCloudEnabled) {
      try {
        const docRef = await addDoc(warningsColRef, entry);
        const created = { id: docRef.id, ...entry };
        if (!warnings.some((w) => w.id === created.id)) {
          warnings = [created, ...warnings];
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
    warnings = [created, ...warnings];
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
    warnings = warnings.filter((w) => w.id !== id);
    saveLocalWarnings();
    renderWarnings();
  }

  /**
   * Re-renders warning metrics, the rose Manager Escalation card (for 3+ active
   * warnings), menu alert badge, and the searchable Active/Expired/All log list.
   */
  function renderWarnings() {
    const nowMs = Date.now();
    const activeWarnings = warnings.filter((w) => isWarningActive(w, nowMs));
    const expiredWarnings = warnings.filter((w) => !isWarningActive(w, nowMs));
    const byAssoc = getActiveWarningsByAssociate(nowMs);

    const escalations = [...byAssoc.values()]
      .filter((g) => g.warnings.length >= WARNING_ESCALATION_THRESHOLD)
      .sort((a, b) => b.warnings.length - a.warnings.length || a.label.localeCompare(b.label));

    elWarnStatActive.textContent = activeWarnings.length;
    elWarnStatAlerts.textContent = escalations.length;
    elWarnStatExpired.textContent = expiredWarnings.length;

    updateMenuBadge(
      'tab-warnings',
      activeWarnings.length,
      escalations.length > 0
        ? 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-500 text-white shrink-0'
        : 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700 shrink-0'
    );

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

    root.querySelectorAll('.warn-filter-btn').forEach((btn) => {
      const isSel = btn.getAttribute('data-warn-filter') === warningFilter;
      btn.className = isSel
        ? 'warn-filter-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-900 text-white shadow-sm transition'
        : 'warn-filter-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-white/70 transition';
    });

    const query = elWarnSearch.value.trim().toLowerCase();
    elBtnClearWarnSearch.classList.toggle('hidden', !query);

    const baseList = warningFilter === 'active'
      ? activeWarnings
      : (warningFilter === 'expired' ? expiredWarnings : warnings);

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
      } else if (warningFilter === 'expired') {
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
  renderWarningsFn = renderWarnings;

  function resetWarningInfractionChips() {
    selectedWarningInfraction = '';
    elWarnInfractionChips.querySelectorAll('.warn-chip').forEach((chip) => {
      chip.className = 'warn-chip min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 active:scale-[0.98] transition text-left flex items-center gap-2';
      const dot = chip.querySelector('.warn-chip-dot');
      if (dot) dot.className = 'w-2 h-2 rounded-full bg-slate-300 shrink-0 warn-chip-dot';
    });
  }

  setupAssociateAutocomplete(elWarnAssociate, elWarnAssociateDropdown, (val) => updateWarnAssociateAlert(val));
  elWarnAssociate.addEventListener('input', (e) => updateWarnAssociateAlert(e.target.value));

  elWarnInfractionChips.addEventListener('click', (e) => {
    const chip = e.target.closest('.warn-chip');
    if (!chip) return;
    const val = chip.getAttribute('data-infraction');
    resetWarningInfractionChips();
    selectedWarningInfraction = val;
    chip.className = 'warn-chip selected min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border border-rose-700 bg-rose-600 text-white shadow-sm active:scale-[0.98] transition text-left flex items-center gap-2';
    const dot = chip.querySelector('.warn-chip-dot');
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-amber-300 shrink-0 warn-chip-dot';
  });

  elBtnSaveWarning.addEventListener('click', async () => {
    const rawAssociate = elWarnAssociate.value.trim();
    const infraction = selectedWarningInfraction;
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

  root.querySelectorAll('.warn-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      warningFilter = btn.getAttribute('data-warn-filter');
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
    const activeWarnings = warnings.filter((w) => isWarningActive(w, nowMs));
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
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeWarnAlertModal();
  });

  subscribeAssociates(renderWarnings);
  loadLocalWarnings();
  renderWarnings();

  if (db) {
    warningsColRef = collection(db, 'safetyWarnings');
    onSnapshot(
      warningsColRef,
      (snapshot) => {
        warningsCloudEnabled = true;
        warnings = snapshot.docs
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
  }
}

export function onShow() {
  if (renderWarningsFn) renderWarningsFn();
}
