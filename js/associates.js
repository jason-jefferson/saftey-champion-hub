import {
  db,
  collection,
  getDocs,
  escapeHtml,
  showToast,
  getAssociates,
  subscribeAssociates,
  formatAssociateLabel,
  parseAssociateInput,
  findAssociateMatch,
  isAssociateIncomplete,
  getAssociateMissingLabel,
  createAssociateRecord,
  updateAssociateRecord,
  deleteAssociateRecord,
} from '../app.js';

let editingAssociateId = null;
let assocIncompleteOnly = false;
let renderAssociatesFn = null;

export function init(root) {
  const elAssocFormTitle = root.querySelector('#assoc-form-title');
  const elAssocName = root.querySelector('#assoc-name');
  const elAssocLogin = root.querySelector('#assoc-login');
  const elBtnSaveAssociate = root.querySelector('#btn-save-associate');
  const elBtnCancelEditAssociate = root.querySelector('#btn-cancel-edit-associate');
  const elAssocTotalCount = root.querySelector('#assoc-total-count');
  const elAssocIncompleteSummary = root.querySelector('#assoc-incomplete-summary');
  const elAssocIncompleteCount = root.querySelector('#assoc-incomplete-count');
  const elBtnImportAssociates = root.querySelector('#btn-import-associates');
  const elBtnImportAssociatesLabel = root.querySelector('#btn-import-associates-label');
  const elAssocSearch = root.querySelector('#assoc-search');
  const elBtnClearAssocSearch = root.querySelector('#btn-clear-assoc-search');
  const elBtnAssocIncompleteOnly = root.querySelector('#btn-assoc-incomplete-only');
  const elAssocIncompleteFilterCount = root.querySelector('#assoc-incomplete-filter-count');
  const elAssocList = root.querySelector('#assoc-list');
  const elAssocEmptyState = root.querySelector('#assoc-empty-state');
  const elAssocEmptyTitle = root.querySelector('#assoc-empty-title');
  const elAssocEmptySub = root.querySelector('#assoc-empty-sub');

  function resetAssociateForm() {
    editingAssociateId = null;
    elAssocName.value = '';
    elAssocLogin.value = '';
    elAssocFormTitle.textContent = 'Add Associate';
    elBtnSaveAssociate.textContent = '+ Add to Directory';
    elBtnCancelEditAssociate.classList.add('hidden');
  }

  /**
   * Renders the Associate Directory applying live search and the Incomplete Only
   * filter, highlighting entries missing either a name or login/ID for follow-up.
   */
  function renderAssociates() {
    const associates = getAssociates();
    const total = associates.length;
    const incompleteTotal = associates.filter(isAssociateIncomplete).length;

    elAssocTotalCount.textContent = total;
    elAssocIncompleteCount.textContent = incompleteTotal;
    elAssocIncompleteSummary.classList.toggle('hidden', incompleteTotal === 0);
    elAssocIncompleteFilterCount.textContent = incompleteTotal;

    elBtnAssocIncompleteOnly.setAttribute('aria-pressed', String(assocIncompleteOnly));
    elBtnAssocIncompleteOnly.className = assocIncompleteOnly
      ? 'shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-amber-500 text-slate-950 border-amber-600 shadow-sm'
      : 'shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition active:scale-95 bg-white text-slate-700 border-slate-300 hover:bg-slate-100';
    elAssocIncompleteFilterCount.className = assocIncompleteOnly
      ? 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-900/15 text-slate-950'
      : 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-900';

    const query = elAssocSearch.value.trim().toLowerCase();
    elBtnClearAssocSearch.classList.toggle('hidden', !query);

    const filtered = associates.filter((a) => {
      if (assocIncompleteOnly && !isAssociateIncomplete(a)) return false;
      if (!query) return true;
      const name = (a.name || '').toLowerCase();
      const login = (a.login || '').toLowerCase();
      const label = formatAssociateLabel(a).toLowerCase();
      return name.includes(query) || login.includes(query) || label.includes(query);
    });

    if (filtered.length === 0) {
      elAssocList.innerHTML = '';
      elAssocEmptyState.classList.remove('hidden');
      if (assocIncompleteOnly && !query && total > 0) {
        elAssocEmptyTitle.textContent = 'All Associates Complete!';
        elAssocEmptySub.textContent = 'Every associate in your directory has both a name and a login/ID.';
      } else if (assocIncompleteOnly && query) {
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
      const isEditing = editingAssociateId === a.id;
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
  renderAssociatesFn = renderAssociates;

  /** Validates form input, blocks duplicate logins/names, and either updates the edited associate or creates a new one. */
  async function handleSaveAssociate() {
    const name = elAssocName.value.trim();
    const login = elAssocLogin.value.trim();
    if (!name && !login) {
      showToast('Enter an associate name, login/ID, or both', false);
      elAssocName.focus();
      return;
    }

    const dup = getAssociates().find((a) => {
      if (editingAssociateId && a.id === editingAssociateId) return false;
      const sameLogin = login && a.login && a.login.trim().toLowerCase() === login.toLowerCase();
      const sameNameOnly = !login && !a.login && name && a.name && a.name.trim().toLowerCase() === name.toLowerCase();
      return sameLogin || sameNameOnly;
    });

    if (dup) {
      showToast(`Already in directory: ${formatAssociateLabel(dup)}`, false);
      return;
    }

    if (editingAssociateId) {
      await updateAssociateRecord(editingAssociateId, { name, login });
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

  [elAssocName, elAssocLogin].forEach((input) => {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSaveAssociate();
      }
    });
  });

  elBtnImportAssociates.addEventListener('click', async () => {
    elBtnImportAssociates.disabled = true;
    elBtnImportAssociatesLabel.textContent = 'Importing...';

    try {
      const rawValues = [];
      if (db) {
        for (const colName of ['recognitions', 'ppeCheckouts', 'safetyWarnings']) {
          try {
            const snap = await getDocs(collection(db, colName));
            snap.forEach((d) => {
              const val = (d.data().associate || '').trim();
              if (val) rawValues.push(val);
            });
          } catch (err) {
            console.warn(`Could not read ${colName} for import:`, err);
          }
        }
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

  elAssocSearch.addEventListener('input', renderAssociates);
  elBtnClearAssocSearch.addEventListener('click', () => {
    elAssocSearch.value = '';
    renderAssociates();
    elAssocSearch.focus();
  });
  elBtnAssocIncompleteOnly.addEventListener('click', () => {
    assocIncompleteOnly = !assocIncompleteOnly;
    renderAssociates();
  });

  elAssocList.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-assoc]');
    if (editBtn) {
      const id = editBtn.getAttribute('data-edit-assoc');
      const assoc = getAssociates().find((a) => a.id === id);
      if (!assoc) return;
      editingAssociateId = id;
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
      const assoc = getAssociates().find((a) => a.id === id);
      if (editingAssociateId === id) resetAssociateForm();
      await deleteAssociateRecord(id);
      if (assoc) showToast(`Removed ${formatAssociateLabel(assoc)}`, false);
    }
  });

  subscribeAssociates(renderAssociates);
  renderAssociates();
}

export function onShow() {
  if (renderAssociatesFn) renderAssociatesFn();
}
