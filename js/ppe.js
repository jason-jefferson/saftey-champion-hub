import {
  db,
  doc,
  collection,
  addDoc,
  updateDoc,
  onSnapshot,
  setDoc,
  setSyncStatus,
  beginCloudWrite,
  endCloudWrite,
  getShiftDateKey,
  escapeHtml,
  showToast,
  copyTextToClipboard,
  openSummaryModal,
  updateMenuBadge,
  findAssociateMatch,
  formatAssociateLabel,
  ensureAssociateInDirectory,
  setupAssociateAutocomplete,
} from '../app.js';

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

let ppeInventory = JSON.parse(JSON.stringify(DEFAULT_PPE_INVENTORY));
let ppeCheckouts = [];
let selectedPpeType = 'cold';
let selectedPpeSize = 'L';
let ppeInvDocRef = null;
let ppeCheckoutsColRef = null;
let renderPpeFn = null;

export function init(root) {
  const elPpeStatColdAvail = root.querySelector('#ppe-stat-cold-avail');
  const elPpeStatColdTotal = root.querySelector('#ppe-stat-cold-total');
  const elPpeStatRainAvail = root.querySelector('#ppe-stat-rain-avail');
  const elPpeStatRainTotal = root.querySelector('#ppe-stat-rain-total');
  const elPpeStatOut = root.querySelector('#ppe-stat-out');
  const elPpeStatFollowups = root.querySelector('#ppe-stat-followups');
  const elPpeFollowupCard = root.querySelector('#ppe-followup-card');
  const elPpeFollowupCount = root.querySelector('#ppe-followup-count');
  const elPpeFollowupList = root.querySelector('#ppe-followup-list');
  const elPpeRepeatWarning = root.querySelector('#ppe-repeat-warning');
  const elPpeAssociate = root.querySelector('#ppe-associate');
  const elPpeAssociateDropdown = root.querySelector('#ppe-associate-dropdown');
  const elPpeTag = root.querySelector('#ppe-tag');
  const elPpeSizePills = root.querySelector('#ppe-size-pills');
  const elBtnPpeCheckout = root.querySelector('#btn-ppe-checkout');
  const elPpeActiveCount = root.querySelector('#ppe-active-count');
  const elPpeReturnedCount = root.querySelector('#ppe-returned-count');
  const elPpeActiveList = root.querySelector('#ppe-active-list');
  const elPpeActiveEmpty = root.querySelector('#ppe-active-empty');
  const elBtnPpeCopy = root.querySelector('#btn-ppe-copy');
  const elBtnPpeEndShift = root.querySelector('#btn-ppe-end-shift');
  const elBtnToggleInv = root.querySelector('#btn-toggle-inv');
  const elInvChevron = root.querySelector('#inv-chevron');
  const elPpeInvPanel = root.querySelector('#ppe-inventory-panel');
  const elPpeInvGrid = root.querySelector('#ppe-inventory-grid');

  async function savePpeInventoryToCloud() {
    if (!ppeInvDocRef) return;
    beginCloudWrite('Saving PPE inventory...');
    try {
      await setDoc(ppeInvDocRef, { ...ppeInventory, updatedAt: new Date().toISOString() }, { merge: false });
      endCloudWrite(true, 'Synced with Firestore');
    } catch (err) {
      endCloudWrite(false, 'PPE inventory sync failed');
      showToast('Could not save PPE inventory — check Firestore rules', false);
    }
  }

  /** Calculates available stock for a jacket type/size by subtracting washed/damaged and currently unreturned units. */
  function getPpeCounts(type, size) {
    const slot = (ppeInventory[type] && ppeInventory[type][size]) || { total: 0, wash: 0 };
    const out = ppeCheckouts.filter(
      (c) => c.type === type && c.size === size && (c.status === 'out' || c.status === 'followup')
    ).length;
    const avail = Math.max(0, slot.total - slot.wash - out);
    return { total: slot.total, wash: slot.wash, out, avail };
  }

  /**
   * Checks whether the entered associate (matching across name, login, and formatted
   * directory aliases) has open unreturned follow-ups and displays a warning banner.
   */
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
    const openTasks = ppeCheckouts.filter(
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

  /** Rebuilds PPE summary metrics, size availability pills, open follow-up tasks, active checkouts, and inventory grid. */
  function renderPpeAll() {
    const todayKey = getShiftDateKey();
    const activeOut = ppeCheckouts.filter((c) => c.status === 'out');
    const followUps = ppeCheckouts.filter((c) => c.status === 'followup');
    const returnedToday = ppeCheckouts.filter((c) => c.status === 'returned' && c.shiftDate === todayKey);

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

    updateMenuBadge(
      'tab-ppe',
      activeOut.length + followUps.length,
      followUps.length > 0
        ? 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-500 text-white shrink-0'
        : 'px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700 shrink-0'
    );

    elPpeSizePills.innerHTML = PPE_SIZES.map((sz) => {
      const { avail } = getPpeCounts(selectedPpeType, sz);
      const isSel = selectedPpeSize === sz;
      let cls = 'min-h-[44px] px-2 py-1.5 rounded-xl border text-xs font-extrabold flex flex-col items-center justify-center transition active:scale-95 ';
      if (isSel) cls += 'bg-slate-900 text-white border-slate-900 shadow-sm';
      else if (avail === 0) cls += 'bg-rose-50 text-rose-700 border-rose-200';
      else if (avail <= 2) cls += 'bg-amber-50 text-amber-800 border-amber-300';
      else cls += 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100';
      return `<button type="button" data-ppe-size="${sz}" class="${cls}"><span>${sz}</span><span class="text-[10px] font-semibold opacity-80">${avail} left</span></button>`;
    }).join('');

    elPpeFollowupCount.textContent = followUps.length;
    elPpeFollowupCard.classList.toggle('hidden', followUps.length === 0);
    elPpeFollowupList.innerHTML = followUps.map((item) => {
      const typeLabel = item.type === 'cold' ? 'Cold Weather' : 'Rain';
      const stage = item.followUpStage || 'Pending';
      return `
        <div class="p-3.5 space-y-2.5 bg-rose-50/30">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="text-sm font-extrabold text-slate-900">${escapeHtml(item.associate)}</span>
              <span class="ml-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800">${typeLabel} &bull; ${escapeHtml(item.size)}${item.tag ? ` &bull; ${escapeHtml(item.tag)}` : ''}</span>
              <p class="text-[11px] text-slate-500 font-medium mt-0.5">Issued: ${escapeHtml(item.shiftDate)}</p>
            </div>
            <select data-followup-stage="${escapeHtml(item.id)}" class="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-xs font-bold text-slate-800">
              <option value="Pending" ${stage === 'Pending' ? 'selected' : ''}>Pending</option>
              <option value="Reminded" ${stage === 'Reminded' ? 'selected' : ''}>Reminded</option>
              <option value="Escalated to AM/WHS" ${stage === 'Escalated to AM/WHS' ? 'selected' : ''}>Escalated to AM/WHS</option>
            </select>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" data-ppe-return-good="${escapeHtml(item.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 text-white hover:bg-emerald-700 active:scale-95 transition">Returned (Good)</button>
            <button type="button" data-ppe-return-wash="${escapeHtml(item.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-500 text-white hover:bg-amber-600 active:scale-95 transition">Returned (Wash/Dmg)</button>
            <button type="button" data-ppe-writeoff="${escapeHtml(item.id)}" class="ml-auto px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-200 text-slate-700 hover:bg-slate-300 active:scale-95 transition">Write Off</button>
          </div>
        </div>
      `;
    }).join('');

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
              <span class="text-sm font-extrabold text-slate-900">${escapeHtml(item.associate)}</span>
              ${typeBadge}
              <span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700">Size ${escapeHtml(item.size)}</span>
              ${item.tag ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900">${escapeHtml(item.tag)}</span>` : ''}
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" data-ppe-return-good="${escapeHtml(item.id)}" class="flex-1 sm:flex-none px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 active:scale-95 transition">Return (Good)</button>
            <button type="button" data-ppe-return-wash="${escapeHtml(item.id)}" class="flex-1 sm:flex-none px-3 py-2 rounded-xl text-xs font-bold bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 active:scale-95 transition">Wash/Dmg</button>
          </div>
        </div>
      `;
    }).join('');

    elPpeInvGrid.innerHTML = ['cold', 'rain'].map((type) => {
      const title = type === 'cold' ? 'Cold Weather Jackets' : 'Rain Jackets';
      const rows = PPE_SIZES.map((sz) => {
        const { total, wash, avail } = getPpeCounts(type, sz);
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
  renderPpeFn = renderPpeAll;

  setupAssociateAutocomplete(elPpeAssociate, elPpeAssociateDropdown, (val) => checkRepeatOffender(val));
  elPpeAssociate.addEventListener('input', (e) => checkRepeatOffender(e.target.value));

  root.querySelectorAll('.ppe-type-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedPpeType = btn.getAttribute('data-ppe-type');
      root.querySelectorAll('.ppe-type-btn').forEach((b) => {
        const isSel = b.getAttribute('data-ppe-type') === selectedPpeType;
        const color = selectedPpeType === 'cold' ? 'bg-sky-700 border-sky-800' : 'bg-indigo-700 border-indigo-800';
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
    selectedPpeSize = btn.getAttribute('data-ppe-size');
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
      type: selectedPpeType,
      size: selectedPpeSize,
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
      ppeCheckouts.unshift({ id: String(Date.now()), ...entry });
      renderPpeAll();
      showToast(`Issued ${entry.type === 'cold' ? 'Cold' : 'Rain'} (${entry.size}) to ${associate}${addedNote}`, false);
    }
  });

  /** Marks a checked-out jacket as returned; if condition is 'wash', increments the wash/damage count in inventory. */
  async function handlePpeReturn(id, condition) {
    const item = ppeCheckouts.find((c) => c.id === id);
    if (!item) return;

    if (condition === 'wash') {
      ppeInventory[item.type][item.size].wash += 1;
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

  root.addEventListener('click', async (e) => {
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
      ppeInventory[type][sz][field] = Math.max(0, ppeInventory[type][sz][field] + delta);
      renderPpeAll();
      await savePpeInventoryToCloud();
    }
  });

  elPpeFollowupList.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-followup-stage]');
    if (!sel) return;
    const id = sel.getAttribute('data-followup-stage');
    if (db && ppeCheckoutsColRef) {
      await updateDoc(doc(db, 'ppeCheckouts', id), { followUpStage: sel.value });
      showToast(`Follow-up updated to ${sel.value}`, false);
    }
  });

  elBtnPpeEndShift.addEventListener('click', async () => {
    const activeOut = ppeCheckouts.filter((c) => c.status === 'out');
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

  elBtnPpeCopy.addEventListener('click', async () => {
    const dateStr = getShiftDateKey();
    const activeOut = ppeCheckouts.filter((c) => c.status === 'out');
    const followUps = ppeCheckouts.filter((c) => c.status === 'followup');
    const returnedToday = ppeCheckouts.filter((c) => c.status === 'returned' && c.shiftDate === dateStr);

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
    if (await copyTextToClipboard(text)) showToast('PPE summary copied for Slack!', false);
    else openSummaryModal(text);
  });

  elBtnToggleInv.addEventListener('click', () => {
    const isHidden = elPpeInvPanel.classList.toggle('hidden');
    elInvChevron.classList.toggle('-rotate-90', isHidden);
  });

  renderPpeAll();

  if (db) {
    ppeInvDocRef = doc(db, 'ppeInventory', 'jackets');
    ppeCheckoutsColRef = collection(db, 'ppeCheckouts');

    onSnapshot(
      ppeInvDocRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (data.cold && data.rain) ppeInventory = { cold: data.cold, rain: data.rain };
        }
        renderPpeAll();
      },
      (err) => {
        console.error('PPE Inventory sync error:', err);
        setSyncStatus('error', 'PPE Inventory blocked — check Firestore rules');
        showToast('PPE Inventory sync error — check Firestore rules', false);
      }
    );

    onSnapshot(
      ppeCheckoutsColRef,
      (snapshot) => {
        ppeCheckouts = snapshot.docs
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
  }
}

export function onShow() {
  if (renderPpeFn) renderPpeFn();
}
