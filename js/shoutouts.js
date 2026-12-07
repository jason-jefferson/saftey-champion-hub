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
  ensureAssociateInDirectory,
  setupAssociateAutocomplete,
} from '../app.js';

let recognitions = [];
let recognitionsColRef = null;
let syncPhaseFn = null;

/** Maps current local time-of-day to the active Delivery Station shift phase (Stow P1-P3 or Pick & Stage). */
function detectCurrentPhase() {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins < 240) return 'Stow P1';
  if (mins < 390) return 'Stow P2';
  if (mins < 540) return 'Stow P3';
  return 'Pick & Stage';
}

export function init(root) {
  const elSoAssociate = root.querySelector('#so-associate');
  const elSoAssociateDropdown = root.querySelector('#so-associate-dropdown');
  const elSoBehaviorChips = root.querySelector('#so-behavior-chips');
  const elSoZone = root.querySelector('#so-zone');
  const elSoPhase = root.querySelector('#so-phase');
  const elSoPhaseBadge = root.querySelector('#so-phase-badge');
  const elSoNote = root.querySelector('#so-note');
  const elBtnSaveShoutout = root.querySelector('#btn-save-shoutout');
  const elSoTotalCount = root.querySelector('#so-total-count');
  const elSoLogList = root.querySelector('#so-log-list');
  const elSoEmptyState = root.querySelector('#so-empty-state');
  const elBtnCopySoSlack = root.querySelector('#btn-copy-so-slack');
  const elBtnCopySoWhs = root.querySelector('#btn-copy-so-whs');

  function syncAutoPhaseUI() {
    const phase = detectCurrentPhase();
    elSoPhase.value = phase;
    elSoPhaseBadge.textContent = phase;
  }
  syncPhaseFn = syncAutoPhaseUI;

  function renderShoutouts() {
    elSoTotalCount.textContent = recognitions.length;
    updateMenuBadge(
      'tab-shoutouts',
      recognitions.length,
      'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700 shrink-0'
    );

    if (recognitions.length === 0) {
      elSoLogList.innerHTML = '';
      elSoEmptyState.classList.remove('hidden');
      return;
    }

    elSoEmptyState.classList.add('hidden');
    elSoLogList.innerHTML = recognitions.map((log) => {
      const behaviorBadges = (log.behaviors || [])
        .map((b) => `<span class="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">${escapeHtml(b)}</span>`)
        .join(' ');
      return `
        <div class="px-4 py-3 flex items-start justify-between gap-3">
          <div class="min-w-0 space-y-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-sm font-extrabold text-slate-900">${escapeHtml(log.associate)}</span>
              <span class="text-[11px] font-semibold text-slate-500">${escapeHtml(log.zone)} &bull; ${escapeHtml(log.phase)}</span>
            </div>
            <div class="flex flex-wrap gap-1">${behaviorBadges}</div>
            ${log.note ? `<p class="text-xs text-slate-600 italic">"${escapeHtml(log.note)}"</p>` : ''}
          </div>
          <button type="button" data-delete-so="${escapeHtml(log.id)}" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 transition shrink-0">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
      `;
    }).join('');
  }

  setupAssociateAutocomplete(elSoAssociate, elSoAssociateDropdown);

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
      associate,
      behaviors,
      zone: elSoZone.value,
      phase: elSoPhase.value,
      note: elSoNote.value.trim(),
      shiftDate: getShiftDateKey(),
      timestamp: new Date().toISOString(),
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
      } catch (err) {
        showToast('Error saving recognition to cloud', false);
      }
    } else {
      recognitions.unshift({ id: String(Date.now()), ...entry });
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
      recognitions = recognitions.filter((r) => r.id !== id);
      renderShoutouts();
    }
  });

  /** Formats tonight's recognitions as either a Slack shoutout list or a grouped WHS engagement breakdown. */
  async function handleShoutoutCopy(mode) {
    if (recognitions.length === 0) return showToast('No recognitions logged yet tonight', false);
    const dateStr = getShiftDateKey();
    let text = '';
    if (mode === 'slack') {
      text = `Safety Shoutouts — Shift ${dateStr}\nHuge thanks to these associates keeping the floor safe tonight:\n` +
        recognitions.map((l) => `• @${l.associate} (${l.zone}, ${l.phase}) — ${(l.behaviors || []).join(' & ')}${l.note ? ` (${l.note})` : ''}`).join('\n');
    } else {
      const counts = {};
      recognitions.forEach((l) => (l.behaviors || []).forEach((b) => { counts[b] = (counts[b] || 0) + 1; }));
      const breakdown = Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(' | ');
      const names = [...new Set(recognitions.map((l) => l.associate))].join(', ');
      text = `WHS Positive Safety Engagements — ${dateStr} (Total: ${recognitions.length})\n• ${breakdown}\n• Associates Recognized: ${names}`;
    }
    const copied = await copyTextToClipboard(text);
    if (copied) showToast(`Copied ${mode === 'slack' ? 'Slack' : 'WHS'} shoutouts!`, false);
    else openSummaryModal(text);
  }

  elBtnCopySoSlack.addEventListener('click', () => handleShoutoutCopy('slack'));
  elBtnCopySoWhs.addEventListener('click', () => handleShoutoutCopy('whs'));

  syncAutoPhaseUI();
  renderShoutouts();

  if (db) {
    recognitionsColRef = collection(db, 'recognitions');
    onSnapshot(recognitionsColRef, (snapshot) => {
      const todayKey = getShiftDateKey();
      const allDocs = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      recognitions = allDocs
        .filter((d) => d.shiftDate === todayKey)
        .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
      renderShoutouts();
    });
  }
}

export function onShow() {
  if (syncPhaseFn) syncPhaseFn();
}
