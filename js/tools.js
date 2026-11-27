// dialed — Backup/restore, menus, timer, plan next, suggestions and charts
// Plain scripts sharing one global scope, loaded in order: data, core, coffee, views, tools, app.

// ==================== UTILS ====================
function formatDate(d) { if(!d) return ''; return new Date(d+'T00:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}).toUpperCase(); }
function showToast(msg) { const t=document.getElementById('toast'); t.textContent=msg; t.classList.add('show'); setTimeout(()=>t.classList.remove('show'),2200); }

document.querySelectorAll('.modal-overlay').forEach(o => o.addEventListener('click', e => { if(e.target===o) closeModal(o.id); }));


let appSettings = { darkMode: false, suggestedStart: true, showCosts: true, textSize: 'default', overviewCategories: ['originRegion','country','process','roaster','roasterCountry'] };

function loadSettings() {
  try {
    const s = localStorage.getItem('dialin_settings');
    const parsed = s ? JSON.parse(s) : null;
    if (isObj(parsed)) appSettings = { ...appSettings, ...parsed };
  ['paletteId', 'displayFontId', 'monoFontId'].forEach(k => delete appSettings[k]);   // leftovers from early versions
  // v3.59: the Origin region chart is new; add it once (above Origin country) for anyone who already chose their charts
  if (Array.isArray(appSettings.overviewCategories) && !appSettings.originRegionAdded) {
    const c = appSettings.overviewCategories.filter(k => k !== 'originRegion'), i = c.indexOf('country');
    c.splice(i >= 0 ? i : 0, 0, 'originRegion'); appSettings.overviewCategories = c; appSettings.originRegionAdded = true;
  }
  } catch(e) {}
  if (['year', '6m', '3m', 'month', 'all'].includes(appSettings.statsPeriod)) {
    statsPeriod = appSettings.statsPeriod;
    document.querySelectorAll('#stats-period-bar .type-btn').forEach(b => b.classList.toggle('active', b.dataset.period === statsPeriod));
  }
  applySettings();
  applyDarkMode();
}

function saveSettings() {
  try { localStorage.setItem('dialin_settings', JSON.stringify(appSettings)); } catch(e) {}
}

const TEXT_SIZES = [ ['small','Small',0.9], ['default','Default',1], ['large','Large',1.15], ['xlarge','Extra large',1.3] ];
function uiZoom() { const t = TEXT_SIZES.find(x => x[0] === appSettings.textSize); return t ? t[2] : 1; }
function applyTextSize() {
  const z = uiZoom();
  document.documentElement.style.setProperty('--ui-zoom', z);
  document.body.classList.toggle('text-xl', z >= 1.3);
  document.querySelectorAll('#text-size-options button').forEach(b => { const on = b.dataset.size === (appSettings.textSize || 'default'); b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
}
function setTextSize(v) { appSettings.textSize = v; saveSettings(); applyTextSize(); }
function applySettings() {
  // Fonts are set in the stylesheet (Space Grotesk headings, Inter text)
  applyTextSize();
  applyDarkMode();
}

// ==================== BACKUP / RESTORE ====================
const TRANSIENT_KEYS = ['currentView', 'selectedExtraction', 'selectedExtGrade', 'selectedExtUnsure', 'selectedRating', 'selectedCoffeeId'];
function downloadText(text, name, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function backupData() {
  const withPhotos = appSettings.backupPhotos !== false;
  const st = JSON.parse(JSON.stringify(state, (k, v) => (TRANSIENT_KEYS.includes(k) || (!withPhotos && k === 'labelPhoto')) ? undefined : v));
  const { lastBackupAt, backupSnoozeUntil, ...settings } = appSettings;
  const data = { app: 'dialed', version: 3, exportedAt: new Date().toISOString(), photosIncluded: withPhotos, state: st, settings };
  const text = JSON.stringify(data, null, 2), name = `dialed-backup-${new Date().toISOString().slice(0,10)}.json`;
  let done = false;
  // An app added to the iPhone Home Screen can't download files; hand the file to the share sheet instead
  if (navigator.standalone === true && navigator.canShare) {
    try { const file = new File([text], name, { type: 'application/json' });
      if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'dialed backup' }); done = true; } }
    catch(e) { if (e && e.name === 'AbortError') return; }
  }
  if (!done) downloadText(text, name, 'application/json');
  showToast('Backup exported ✓');
  appSettings.lastBackupAt = Date.now(); saveSettings(); renderDashboard(); renderStorageInfo();
}

// Generic confirm sheet (shares the delete-confirm markup)
function confirmAction({ title, text, button = 'Yes', onYes, neutral = false, cancel = 'Cancel' }) {
  hideAllOverlays();
  setDeleteTitle(title);
  const sub = document.getElementById('confirm-delete-subtitle'); if (sub) sub.textContent = text;
  const btn = document.getElementById('confirm-delete-btn');
  if (btn) { btn.textContent = button; btn.style.background = neutral ? '' : '#8b1a1a'; btn.onclick = () => { closeModal('modal-confirm-delete'); onYes(); }; }
  const cb = document.getElementById('confirm-cancel-btn'); if (cb) cb.textContent = cancel;
  openModal('modal-confirm-delete');
}

let restoreUndo = null;   // in-memory snapshot (with photos) of what a restore replaced
function restoreData(input) {
  const file = input.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    let data, clean;
    try {
      data = JSON.parse(e.target.result);
      if (!isObj(data) || !isObj(data.state)) throw new Error('No "state" in file');
      clean = sanitizeState(data.state);
    } catch(err) { console.warn('Restore rejected', err); showToast("That file isn't a valid dialed backup — nothing was changed"); return; }
    const n = a => a.length;
    confirmAction({
      title: 'Replace your data?',
      text: `This backup has ${n(clean.coffees)} coffee${n(clean.coffees)!==1?'s':''} and ${n(clean.recipes)} brew${n(clean.recipes)!==1?'s':''}`
        + (data.exportedAt ? ` from ${fmtDate(data.exportedAt)}` : '') + `. It will replace the ${n(state.coffees)} coffee${n(state.coffees)!==1?'s':''} and ${n(state.recipes)} brew${n(state.recipes)!==1?'s':''} on this device.`
        + (data.photosIncluded === false ? ' The backup has no label photos.' : '') + ' You can undo this until you close the app.',
      button: 'Replace',
      onYes: () => applyRestore(clean, isObj(data.settings) ? data.settings : null)
    });
  };
  reader.onerror = () => showToast('Could not read that file');
  reader.readAsText(file);
  input.value = '';
}
const SETTING_KEYS = ['originRegionAdded', 'brewSound', 'darkMode', 'suggestedStart', 'showCosts', 'textSize', 'overviewCategories', 'coffeeLayout', 'brewHistoryOpen', 'lastCurrency', 'backupPhotos'];
function applyRestore(clean, settings) {
  restoreUndo = { state: JSON.parse(JSON.stringify(state)), settings: { ...appSettings } };
  try { localStorage.setItem('dialin_v2_prev', JSON.stringify(state, (k, v) => k === 'labelPhoto' ? undefined : v)); } catch(e) {}
  setWholeState(clean, settings);
  showToast('Backup restored ✓');
  renderStorageInfo();
}
function setWholeState(next, settings) {
  state = { coffees: [], recipes: [], selectedCoffeeId: null, selectedGrinderId: null, selectedMethod: 'Espresso', selectedExtraction: '', selectedRating: 0,
            currentView: 'dashboard', compareIds: [], favouriteGrinderId: null, selectedRecipeId: null, customRecipes: [], plannedBrews: [], ...next, currentView: 'dashboard' };
  if (settings) { SETTING_KEYS.forEach(k => { if (settings[k] !== undefined) appSettings[k] = settings[k]; }); saveSettings(); applySettings(); }
  detailShownId = null;
  save();
  if (document.getElementById('view-coffees')) restoreCoffeeList();
  showView('dashboard', false);
  try { updateCompareBar(); } catch(e) {}
}
function undoRestore() {
  if (restoreUndo) { const u = restoreUndo; restoreUndo = null; setWholeState(sanitizeState(u.state), u.settings); }
  else {
    let prev = null; try { prev = JSON.parse(localStorage.getItem('dialin_v2_prev') || 'null'); } catch(e) {}
    if (!prev) { showToast('Nothing to undo'); return; }
    try { setWholeState(sanitizeState(prev), null); } catch(e) { showToast('The previous data could not be read'); return; }
  }
  try { localStorage.removeItem('dialin_v2_prev'); } catch(e) {}
  showToast('Restore undone'); renderStorageInfo();
}
function toggleBackupPhotos() {
  appSettings.backupPhotos = appSettings.backupPhotos === false;
  saveSettings(); syncSuggestedStartSwitch();
}

function toggleSuggestedStart() {
  appSettings.suggestedStart = appSettings.suggestedStart === false;
  saveSettings(); syncSuggestedStartSwitch(); renderBrewSuggestion();
}
function syncSuggestedStartSwitch() {
  const b = document.getElementById('settings-suggest-switch');
  if (b) b.setAttribute('aria-checked', appSettings.suggestedStart === false ? 'false' : 'true');
  const c = document.getElementById('settings-costs-switch');
  if (c) c.setAttribute('aria-checked', showCosts() ? 'true' : 'false');
  const sl = document.getElementById('settings-scorelater-switch');
  if (sl) sl.setAttribute('aria-checked', scoreLaterOn() ? 'true' : 'false');
  const bp = document.getElementById('settings-backupphotos-switch');
  if (bp) bp.setAttribute('aria-checked', appSettings.backupPhotos === false ? 'false' : 'true');
  const bs = document.getElementById('settings-brewsound-switch');
  if (bs) bs.setAttribute('aria-checked', appSettings.brewSound === true ? 'true' : 'false');
}
function toggleShowCosts() {
  appSettings.showCosts = !showCosts();
  saveSettings(); syncSuggestedStartSwitch();
  // Redraw everything that can show a price, cost per brew or total spent
  renderDashboard(); renderCoffeesView();
  if (typeof detailShownId !== 'undefined' && detailShownId) showCoffeeDetail(detailShownId);
}

function toggleDarkMode() {
  appSettings.darkMode = !appSettings.darkMode;
  applyDarkMode();
  saveSettings();
  try { renderStatsDashboard(); } catch(e) {}   // chart colours have separate dark-mode steps
}

function applyDarkMode() {
  const isDark = appSettings.darkMode;
  document.body.classList.toggle('dark-mode', isDark);
  // Sync all dark mode toggle buttons
  const syncDarkBtns = () => {
    const btn = document.getElementById('dark-toggle-btn');
    const sBtn = document.getElementById('settings-dark-btn');
  if (sBtn) sBtn.innerHTML = isDark ? `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="-0.5 -0.5 16 16" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor" width="18" height="18"><path d="M5 7.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0 -5 0" stroke-width="1"></path><path d="M7.5 1.875v1.25m0 8.7525v1.25M3.125 7.5H1.875m11.25 0h-1.25m0 -4.375 -1.25 1.25M3.125 3.125l1.25 1.25m0 6.25 -1.25 1.25m8.75 0 -1.25 -1.25" stroke-width="1"></path></svg>` : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-0.5 -0.5 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M13.125 7.9937499999999995A5.625 5.625 0 1 1 7.0062500000000005 1.875 4.375 4.375 0 0 0 13.125 7.9937499999999995z" stroke-width="1"></path></svg>`;
  if (btn) btn.innerHTML = isDark ? `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="-0.5 -0.5 16 16" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor" width="18" height="18"><path d="M5 7.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0 -5 0" stroke-width="1"></path><path d="M7.5 1.875v1.25m0 8.7525v1.25M3.125 7.5H1.875m11.25 0h-1.25m0 -4.375 -1.25 1.25M3.125 3.125l1.25 1.25m0 6.25 -1.25 1.25m8.75 0 -1.25 -1.25" stroke-width="1"></path></svg>` : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-0.5 -0.5 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M13.125 7.9937499999999995A5.625 5.625 0 1 1 7.0062500000000005 1.875 4.375 4.375 0 0 0 13.125 7.9937499999999995z" stroke-width="1"></path></svg>`;
  };
  syncDarkBtns();
  // Also sync after a tick in case buttons aren't in DOM yet (page load)
  setTimeout(syncDarkBtns, 100);
}




// One short blob: URL per label photo, reused everywhere it's shown. Embedding the full photo data in every
// card made a 60-brew list tens of megabytes.
const photoBlobUrls = {};   // coffeeId -> { src: dataURL, url: blobURL }
function photoUrl(c) {
  if (!c || !c.labelPhoto) return '';
  const hit = photoBlobUrls[c.id];
  if (hit && hit.src === c.labelPhoto) return hit.url;
  if (hit) { try { URL.revokeObjectURL(hit.url); } catch(e) {} delete photoBlobUrls[c.id]; }
  try {
    const comma = c.labelPhoto.indexOf(','), mime = (c.labelPhoto.slice(0, comma).match(/^data:([^;]+);base64$/) || [])[1];
    if (!mime || !/^image\//.test(mime)) return '';
    const bin = atob(c.labelPhoto.slice(comma + 1)), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    photoBlobUrls[c.id] = { src: c.labelPhoto, url };
    return url;
  } catch(e) { return ''; }
}
function openLightboxFor(coffeeId) {
  const c = state.coffees.find(x => x.id === coffeeId); const url = photoUrl(c);
  if (url) openLightbox(url);
}
function openLightbox(src) {
  const img = document.getElementById('lightbox-img');
  if (img) img.src = src;
  openModal('modal-lightbox');
}
function resetConfirmBtn() { const cb = document.getElementById('confirm-cancel-btn'); if (cb) cb.textContent = 'Cancel'; const b = document.getElementById('confirm-delete-btn'); if (b) { b.textContent = 'Yes, Delete'; b.style.background = '#8b1a1a'; } }
function setDeleteTitle(t) { const el = document.getElementById('confirm-delete-title'); if (el) el.textContent = t; }
function confirmDeleteCustomRecipe(id) {
  setDeleteTitle('Delete Recipe?'); resetConfirmBtn();
  const r = (state.customRecipes||[]).find(x=>x.id===id);
  const sub = document.getElementById('confirm-delete-subtitle');
  if (sub) sub.textContent = r ? 'Delete recipe "' + r.name + '"?' : 'This cannot be undone.';
  const btn = document.getElementById('confirm-delete-btn');
  if (btn) btn.onclick = () => { deleteCustomRecipe(id); closeModal('modal-confirm-delete'); };
  openModal('modal-confirm-delete');
}

function confirmDeleteCoffee(id) {
  hideAllOverlays(); setDeleteTitle('Delete Coffee?'); resetConfirmBtn();
  const c = state.coffees.find(x=>x.id===id); if (!c) return;
  const n = brewsFor(id).length;
  const sub = document.getElementById('confirm-delete-subtitle');
  if (sub) sub.textContent = 'Delete "' + c.name + '"' + (n ? ' and its ' + n + ' brew' + (n!==1?'s':'') : '') + '? This cannot be undone.';
  const btn = document.getElementById('confirm-delete-btn');
  if (btn) btn.onclick = () => { deleteCoffee(id); closeModal('modal-confirm-delete'); };
  openModal('modal-confirm-delete');
}
function deleteCoffee(id) {
  state.coffees = state.coffees.filter(c=>c.id!==id);
  state.recipes = state.recipes.filter(r=>r.coffeeId!==id);
  state.plannedBrews = (state.plannedBrews||[]).filter(p=>p.coffeeId!==id);
  if (state.selectedCoffeeId === id) state.selectedCoffeeId = null;
  save();  // also removes the label photo from storage
  showToast('Coffee deleted');
  if (typeof detailShownId !== 'undefined' && detailShownId === id) restoreCoffeeList(); else renderCoffeesView();
  renderDashboard();
}

function confirmDeleteBrew(id) {
  hideAllOverlays(); setDeleteTitle('Delete Brew?'); resetConfirmBtn();
  const r = state.recipes.find(x=>x.id===id);
  const coffee = r ? state.coffees.find(c=>c.id===r.coffeeId) : null;
  const sub = document.getElementById('confirm-delete-subtitle');
  if (sub) sub.textContent = coffee ? 'Delete brew for ' + coffee.name + '?' : 'This cannot be undone.';
  const btn = document.getElementById('confirm-delete-btn');
  if (btn) btn.onclick = () => { deleteRecipe(id); closeModal('modal-confirm-delete'); };
  openModal('modal-confirm-delete');
}

function hideAllOverlays() {
  document.querySelectorAll('.card-edit-overlay').forEach(el => el.classList.remove('visible'));
  closeModal('modal-actions');
}
// ==================== LONG PRESS ====================
let longPressTimer = null, lpStartX = 0, lpStartY = 0, suppressNextClick = false;
function startLongPress(id, type) {
  if (event && event.touches && event.touches[0]) { lpStartX = event.touches[0].clientX; lpStartY = event.touches[0].clientY; }
  if (event) event.stopPropagation();
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => { longPressTimer = null; suppressNextClick = true; showEditOverlay(type+'-'+id); if (navigator.vibrate) navigator.vibrate(15); }, 500);
}
function endLongPress() { clearTimeout(longPressTimer); longPressTimer = null; }
document.addEventListener('touchmove', e => {
  if (!longPressTimer || !e.touches[0]) return;
  if (Math.abs(e.touches[0].clientX-lpStartX) > 10 || Math.abs(e.touches[0].clientY-lpStartY) > 10) endLongPress();
}, {passive:true});
document.addEventListener('scroll', endLongPress, {passive:true, capture:true});
document.addEventListener('touchend', () => { if (suppressNextClick) setTimeout(() => { suppressNextClick = false; }, 400); }, {passive:true, capture:true});
// Swallow the click fired when a long-press is released, so it doesn't open the card underneath
document.addEventListener('click', e => {
  if (suppressNextClick) { suppressNextClick = false; e.stopPropagation(); e.preventDefault(); }
}, true);
// The same brew can be on screen twice (Overview "Recent brews" and a coffee's Brew Log, one of them hidden),
// so open the menu on the copy that's actually visible
function overlaysFor(key) { return [...document.querySelectorAll('[data-overlay]')].filter(o => o.dataset.overlay === key); }
// The ⋯ menu and long press open a sheet from the bottom, built from the card's own list of actions
// (the hidden overlay keeps deciding which actions apply, e.g. Freeze or Thaw).
const AS_ICONS = {
  plan: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  freeze: '<path d="M12 2v20M4.9 7l14.2 10M4.9 17L19.1 7"/>',
  thaw: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  split: '<rect x="3" y="4" width="7" height="16" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/>',
  finish: '<path d="M5 12l5 5L20 7"/>',
  reopen: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  del: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  dot: '<circle cx="12" cy="12" r="1.5"/>'
};
function asIconFor(label) {
  const l = label.toLowerCase();
  return l.startsWith('plan') ? 'plan' : l.startsWith('edit') ? 'edit' : l.startsWith('trend') ? 'trend' : l.startsWith('split') ? 'split'
    : l.includes('thaw') ? 'thaw' : l.includes('freeze') ? 'freeze' : l.startsWith('finish') ? 'finish' : l.startsWith('reopen') ? 'reopen'
    : l.startsWith('repeat') || l.startsWith('brew again') || l.startsWith('use') ? 'repeat' : l.startsWith('delete') ? 'del' : 'dot';
}
let actionSheetKey = null, sheetActions = [];
// Run the card's own action for a sheet row: same checked list of calls as a tap on the card would run
function runSheetAction(i) {
  const a = sheetActions[i]; closeModal('modal-actions'); if (!a) return;
  const steps = parseAction(a.code) || [];
  for (const st of steps) { if (st.prevent || st.stop) continue;
    st.fn.apply(a.el, st.args.map(x => 'v' in x ? x.v : x.ref === 'this' ? a.el : x.ref === 'event' ? { stopPropagation() {}, preventDefault() {} } : a.el[x.prop])); }
}
function showEditOverlay(key) {
  document.querySelectorAll('.card-edit-overlay').forEach(el => el.classList.remove('visible'));
  const all = overlaysFor(key);
  const el = all.find(o => o.closest('.card-wrap')?.getClientRects().length) || all[0];
  if (!el) return;
  const [type, ...rest] = key.split('-'), id = rest.join('-');
  const isCoffee = type === 'coffee' || type === 'coffeefz';
  const c = isCoffee ? state.coffees.find(x => x.id === id) : null;
  const r = !isCoffee ? state.recipes.find(x => x.id === id) : null;
  const rc = r ? state.coffees.find(x => x.id === r.coffeeId) : null;
  // Header: who this menu is for
  let head = '';
  if (c) {
    const age = roastAgeAt(c, Date.now());
    const sub = [c.roaster, originView(c).country, age !== null ? `${age} day${age === 1 ? '' : 's'} off roast` : ''].filter(Boolean).map(escHtml).join(' · ');
    head = `${c.labelPhoto ? `<img class="as-thumb" src="${photoUrl(c)}" alt="">` : `<div class="as-thumb as-thumb-blank" aria-hidden="true"></div>`}
      <div class="as-titles"><div class="as-name" id="as-name">${escHtml(c.name)}</div><div class="as-sub">${sub}</div></div>`;
  } else if (r) {
    const when = r.createdAt ? new Date(r.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
    head = `<div class="as-titles"><div class="as-name" id="as-name">${escHtml(rc ? rc.name : 'Brew')}</div><div class="as-sub">${[brewRecipeLabel(r), r.grind ? 'grind ' + escHtml(r.grind) : '', when].filter(Boolean).join(' · ')}</div></div>`;
  }
  // Rows: the card's own actions, in order, without Cancel; Delete last, in red, on its own
  const noun = isCoffee ? 'coffee' : 'brew';
  const last = c ? brewsFor(c.id).sort((a, b) => tsOf(b) - tsOf(a))[0] : null;
  let rows = '', del = '';
  sheetActions = [];
  el.querySelectorAll('.edit-overlay-btn').forEach(b => {
    let label = b.textContent.replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}]+/u, '').replace(/…$|\.\.\.$/, '');
    const act = b.getAttribute('data-on-click') || '';
    if (!label || /^cancel$/i.test(label)) return;
    let sub = '';
    if (/^plan next/i.test(label)) { label = 'Plan next brew'; sub = r ? 'From this brew' : last ? `From your last ${escHtml(last.method)}` : ''; }
    else if (/^finish$/i.test(label)) label = 'Finish bag';
    else if (/^split/i.test(label)) sub = 'Freeze part of the bag in portions';
    else if (/^edit$/i.test(label)) label = `Edit ${noun}`;
    else if (/^delete$/i.test(label)) label = `Delete ${noun}`;
    const k = asIconFor(label);
    sheetActions.push({ code: act, el: b }); const ix = sheetActions.length - 1;
    const html = `<button type="button" class="as-row${k === 'del' ? ' danger' : ''}${k === 'plan' ? ' primary' : ''}" data-on-click="runSheetAction(${ix})">
      <svg class="ico" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${AS_ICONS[k]}</svg>
      <span class="as-label">${escHtml(label)}${sub ? `<small>${sub}</small>` : ''}</span></button>`;
    if (k === 'del') del = html; else if (k === 'plan') rows = html + rows; else rows += html;   // Plan next first, Delete last
  });
  document.getElementById('as-head').innerHTML = head;
  document.getElementById('as-head').hidden = !head;
  document.getElementById('as-list').innerHTML = rows + (del ? `<div class="as-sep" role="separator"></div>${del}` : '');
  actionSheetKey = key;
  openModal('modal-actions');
}
function hideEditOverlay(key) { overlaysFor(key).forEach(el => el.classList.remove('visible')); if (!key || key === actionSheetKey) closeModal('modal-actions'); }
document.addEventListener('touchstart', e=>{
  if(!e.target.closest('.card-edit-overlay')&&!e.target.closest('.recipe-entry')&&!e.target.closest('.coffee-card'))
    document.querySelectorAll('.card-edit-overlay').forEach(el=>el.classList.remove('visible'));
},{passive:true});

// ==================== TIME HELPERS ====================
function getBrewTimeSecs() {
  if(isEspressoMethod(state.selectedMethod||'Espresso')) return document.getElementById('r-time')?.value||'';
  const mins=parseInt(document.getElementById('r-time-mins')?.value||'0')||0;
  const secs=parseInt(document.getElementById('r-time-secs')?.value||'0')||0;
  return (mins>0||secs>0)?String(mins*60+secs):'';
}
function setTimeFields(totalSecs) {
  const s=parseInt(totalSecs)||0; if(!s) return;
  if(isEspressoMethod(state.selectedMethod||'Espresso')){const f=document.getElementById('r-time');if(f)f.value=s;}
  else{const mf=document.getElementById('r-time-mins');if(mf)mf.value=Math.floor(s/60);const sf=document.getElementById('r-time-secs');if(sf)sf.value=s%60;}
}
function formatBrewTime(secs,method) {
  if(!secs) return '—';
  const s=parseInt(secs)||0;
  if(isEspressoMethod(method||'Espresso')) return s+'s';
  const m=Math.floor(s/60),rem=s%60;
  return m>0?m+':'+(String(rem).padStart(2,'0')):s+'s';
}

// ==================== EDIT BREW ====================
function editBrew(id) {
  const r=state.recipes.find(x=>x.id===id); if(!r) return;
  fillBrewModal(r, { editId:id, title:'Edit Brew', keepResult:true });
}

// Opens Log Brew pre-filled. Selections are set in state first so the pickers render highlighted.
function fillBrewModal(r, opts={}) {
  const coffee = state.coffees.find(x=>x.id===r.coffeeId);
  if (coffee && coffee.finishedBag && !opts.editId) { showToast('That bag is marked finished'); return; }
  state.selectedCoffeeId = r.coffeeId;
  state.selectedGrinderId = r.grinderId || null;
  state.selectedMethod = r.method || 'Espresso';
  state.selectedRecipeId = r.recipeId || null;
  if (!opts.keepResult && !opts.keepTimer) resetBrewTimer();
  editKeepCoffeeId = opts.editId ? r.coffeeId : null;
  openRecipeModal();
  if (r.water) { selectedWaterId = r.water.id; brewWaterSnapshot = r.water; waterPickedByHand = true; }   // Repeat, Up next and Edit keep the brew's water
  else if (opts.editId) { selectedWaterId = 'w-none'; waterPickedByHand = true; }
  try { renderWaterPicker(); } catch(e) {}
  suggestionSuppressed = true; renderBrewSuggestion();
  if (opts.editId) { document.getElementById('r-edit-id').value = opts.editId; renderStartBtn(); const lb = document.getElementById('r-later-btn'); if (lb) lb.style.display = 'none'; }
  if (opts.planId) document.getElementById('r-plan-id').value = opts.planId;
  document.getElementById('r-modal-title').textContent = opts.title || 'Log Brew';
  const sel = document.getElementById('r-recipe-select');
  if (sel && r.recipeId) { sel.value = r.recipeId; renderRecipeCard(state.selectedMethod, r.recipeId); }
  ['grind','dose','yield','temp'].forEach(f => { const el=document.getElementById('r-'+f); if (el) el.value = (r[f]!==undefined && r[f]!==null) ? r[f] : ''; });
  document.getElementById('r-notes').value = opts.keepResult ? (r.notes||'') : (r.note ? 'Plan: '+r.note : '');
  ['r-time','r-time-mins','r-time-secs'].forEach(i => { const el=document.getElementById(i); if (el) el.value=''; });
  if (opts.keepResult) {
    setTimeFields(r.time);
    selectExtraction(r.extraction || '');
    state.selectedExtGrade = r.extGrade || ''; state.selectedExtUnsure = !!r.extUnsure;
    setRating(r.rating || 0);
    TASTE_KEYS.forEach(([k]) => setTasteSlider(k, r.taste && r.taste[k] !== undefined ? r.taste[k] : null));
    syncExtRows();
  } else {
    selectExtraction('');
    setRating(0);
  }
  updateBrewLive(); updateGrindMicrons(); renderBrewHistory();
  if (!opts.editId) setBrewPage('dial');      // Repeat, Use or Brew now: coffee and recipe are already chosen
}


// ==================== DIALLING-IN HELPERS ====================
const DAY_MS = 86400000;
// ---- Freezer: a frozen bag's days-off-roast clock is paused ----
// c.freezes = [{ from:'YYYY-MM-DD', to:'YYYY-MM-DD' | null }]; an open period (to:null) means it's in the freezer now
// Calendar day numbers, so a clock change never adds or loses a day
const dayNumStr = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY_MS);
const dayNumAt = t => { const d = new Date(t); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS); };
function isFrozen(c) { return !!(c && Array.isArray(c.freezes) && c.freezes.some(f => f && !f.to)); }
function frozenSince(c) { const f = isFrozen(c) ? c.freezes.find(x => !x.to) : null; return f ? f.from : null; }
// Whole days spent frozen between the roast and time t
function frozenDaysBefore(c, t, fz) {
  if (fz === undefined) fz = c && c.freezes;
  if (!c || !Array.isArray(fz) || !c.roastDate) return 0;
  const r0 = dayNumStr(c.roastDate), now = dayNumAt(t); let days = 0;
  fz.forEach(f => {
    if (!f || !f.from) return;
    const a = Math.max(r0, dayNumStr(f.from)), b = Math.min(now, f.to ? dayNumStr(f.to) : now);
    if (b > a) days += b - a;
  });
  return days;
}
function roastAgeAt(cf, t, fz) {
  if (!cf || !cf.roastDate) return null;
  const d = dayNumAt(t) - dayNumStr(cf.roastDate);
  if (d < 0) return null;
  return Math.max(0, d - frozenDaysBefore(cf, t, fz));
}
function daysOffRoast(r, cf) {
  if (!cf || !cf.roastDate || !r || !r.createdAt) return null;
  return roastAgeAt(cf, new Date(r.createdAt).getTime(), freezesForBag(cf, r.bag));
}
function roastAgeToday(cf) { return roastAgeAt(cf, Date.now()); }
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
// ---- Split bags: one coffee divided into equal bags; some kept out, the rest frozen and thawed one at a time ----
// c.split = { size: g per bag | null, count, bag: number of the first bag in the open portion, open: bags in that portion,
//             at: when it was split, base: freezes from before the split, frozen: [{from}] bags still in the freezer,
//             past: { bagNo: freezes } for earlier portions, empty: the open portion is used up and the next isn't thawed yet }
// c.freezes always describes the bag(s) open now, so the plain freezer code keeps working for them; brews record r.bag
function splitStock(c) { return c && c.split && Array.isArray(c.split.frozen) ? c.split.frozen.length : 0; }
function hasOpenBag(c) { return !!c && !c.finishedBag && !isFrozen(c) && !(c.split && c.split.empty); }
function inFreezer(c) { return !!c && !c.finishedBag && (isFrozen(c) || splitStock(c) > 0); }
function freezerCount(c) { return splitStock(c) + (isFrozen(c) ? (c.split ? c.split.open : 1) : 0); }
function bagLabel(c) {
  const s = c && c.split; if (!s) return '';
  return s.open > 1 ? `Bags ${s.bag}–${s.bag + s.open - 1} of ${s.count}` : `Bag ${s.bag} of ${s.count}`;
}
// The freezer history of the beans a brew came from (brews from before a split belong to bag 1)
function freezesForBag(c, n) {
  const s = c && c.split; if (!s) return c ? c.freezes : undefined;
  const b = n > 0 ? n : 1;
  if (b >= s.bag) return c.freezes;
  return (s.past && s.past[b]) || s.base || [];
}
function stockFreezes(c) { const s = c.split, f = s && s.frozen[0]; return f ? [...(s.base || []), { from: f.from, to: null }] : []; }
// Days off roast of the next bag waiting in the freezer (paused where it went in)
function stockAge(c) { return splitStock(c) ? roastAgeAt(c, Date.now(), stockFreezes(c)) : null; }
function freezerAge(c) { return isFrozen(c) ? roastAgeToday(c) : stockAge(c); }

let splitDraft = null;
function splitTotal(c) { const l = gramsLeft(c); return l != null && l > 0 ? l : null; }
function openSplitBag(id) {
  const c = state.coffees.find(x => x.id === id); if (!c || c.finishedBag || c.split) return;
  if (isFrozen(c)) { showToast('Thaw it first, then split it'); return; }
  hideAllOverlays();
  splitDraft = { id, count: 4, keep: 1 };
  const age = roastAgeToday(c), tot = splitTotal(c);
  document.getElementById('split-sub').textContent = [c.name, c.roaster, tot ? Math.round(tot) + 'g' + (gramsUsed(c) > 0 ? ' left' : ' bag') : '', age != null ? 'day ' + age : ''].filter(Boolean).join(' · ');
  renderSplit(); openModal('modal-split');
}
function splitStep(k, d) {
  if (!splitDraft) return;
  if (k === 'count') { splitDraft.count = Math.max(2, Math.min(10, splitDraft.count + d)); splitDraft.keep = Math.min(splitDraft.keep, splitDraft.count - 1); }
  else splitDraft.keep = Math.max(1, Math.min(splitDraft.count - 1, splitDraft.keep + d));
  renderSplit();
}
function renderSplit() {
  const d = splitDraft; if (!d) return;
  const c = state.coffees.find(x => x.id === d.id); const tot = c ? splitTotal(c) : null;
  const g = tot ? Math.round(tot / d.count) + 'g' : '';
  const fz = d.count - d.keep, age = c ? roastAgeToday(c) : null;
  document.getElementById('split-count').textContent = d.count;
  document.getElementById('split-keep').textContent = d.keep;
  document.getElementById('split-count-sub').textContent = g ? `Equal bags of ${g}` : 'Equal bags (add the bag weight to see grams)';
  document.getElementById('split-keep-sub').textContent = `The other ${fz} go${fz === 1 ? 'es' : ''} in the freezer today`;
  const grid = document.getElementById('split-bags');
  grid.style.gridTemplateColumns = `repeat(${Math.min(d.count, 5)}, 1fr)`;
  grid.innerHTML = Array.from({ length: d.count }, (_, i) => i < d.keep
    ? `<div class="sp-bag"><div class="ic">${CUP_ICO.replace('width="13" height="13"', 'width="20" height="20"')}</div><div class="g">${g || 'Bag ' + (i + 1)}</div><div class="s">Open</div></div>`
    : `<div class="sp-bag fz"><div class="ic">❄</div><div class="g">${g || 'Bag ' + (i + 1)}</div><div class="s">Freeze</div></div>`).join('');
  document.getElementById('split-note').textContent = `It stays one coffee: brews, trends and the best recipe carry on across every bag. Each frozen bag keeps its own paused roast clock${age != null ? `, so a bag you thaw in a month is still day ${age}` : ''}.`;
  document.getElementById('split-go').textContent = `Split · freeze ${fz} bag${fz === 1 ? '' : 's'}`;
}
function saveSplit() {
  const d = splitDraft; if (!d) return;
  const c = state.coffees.find(x => x.id === d.id); if (!c || c.split) { closeModal('modal-split'); return; }
  const tot = splitTotal(c), today = todayISO();
  c.split = { size: tot ? Math.round(tot / d.count * 10) / 10 : null, count: d.count, bag: 1, open: d.keep, at: new Date().toISOString(),
    base: (c.freezes || []).map(f => ({ from: f.from, to: f.to || today })), frozen: Array.from({ length: d.count - d.keep }, () => ({ from: today })), past: {} };
  save(); closeModal('modal-split'); splitDraft = null;
  showToast(`Split into ${d.count}: ${d.count - d.keep} in the freezer`);
  refreshAfterFinish(c.id);
}
// Thaw the next frozen bag: it becomes the open bag, and its clock carries on from where it paused
function thawNextBag(id, sure) {
  const c = state.coffees.find(x => x.id === id); if (!c || !splitStock(c)) return;
  const s = c.split, left = gramsLeft(c);
  if (!sure && hasOpenBag(c) && left !== 0) {
    confirmAction({ title: 'Thaw another bag?', text: `${left != null ? `About ${Math.round(left)}g is still left in ${bagLabel(c).toLowerCase()}. ` : `${bagLabel(c)} is still open. `}New brews will count against bag ${s.bag + s.open}.`,
      button: 'Thaw it', neutral: true, onYes: () => thawNextBag(id, true) });
    return;
  }
  const today = todayISO();
  const cur = (c.freezes || []).map(f => ({ from: f.from, to: f.to || today }));
  s.past = s.past || {}; s.past[s.bag] = cur;
  const f = s.frozen.shift();
  const fz = [...(s.base || []).map(x => ({ ...x })), ...(f.from < today ? [{ from: f.from, to: today }] : [])];
  if (fz.length) c.freezes = fz; else delete c.freezes;
  s.bag += s.open; s.open = 1; s.empty = false; c.finishedBag = false;
  save(); hideAllOverlays(); closeModal('modal-next-bag');
  const age = roastAgeToday(c);
  showToast(`${bagLabel(c)} thawed${age != null ? ' · day ' + age : ''}`);
  refreshAfterFinish(c.id);
}
// Finishing a split bag with more in the freezer: thaw the next one, wait, or finish the whole coffee
function openNextBag(id) {
  const c = state.coffees.find(x => x.id === id); if (!c) return;
  hideAllOverlays();
  const n = splitStock(c);
  document.getElementById('nb-title').textContent = `${bagLabel(c)} ${c.split.open > 1 ? 'are' : 'is'} finished`;
  document.getElementById('nb-sub').textContent = `${c.name} · ${n} bag${n === 1 ? '' : 's'} left in the freezer`;
  nextBagId = id; openModal('modal-next-bag');
}
let nextBagId = null;
function nextBagThaw() { if (nextBagId) thawNextBag(nextBagId, true); }
function nextBagLater() {
  const c = state.coffees.find(x => x.id === nextBagId); closeModal('modal-next-bag'); if (!c || !c.split) return;
  if (isFrozen(c)) c.freezes.find(x => !x.to).to = todayISO();
  c.split.empty = true;
  if (state.selectedCoffeeId === c.id) state.selectedCoffeeId = null;
  save(); showToast('Bag finished · the rest stay in the freezer'); refreshAfterFinish(c.id);
}
function nextBagFinishAll() { const id = nextBagId; closeModal('modal-next-bag'); if (id) setTimeout(() => openFinishBag(id), 250); }
function toggleFreeze(id) {
  const c = state.coffees.find(x => x.id === id); if (!c || c.finishedBag) return;
  const today = todayISO();
  if (!Array.isArray(c.freezes)) c.freezes = [];
  if (isFrozen(c)) {
    const f = c.freezes.find(x => !x.to); f.to = today;
    if (f.to <= f.from) c.freezes = c.freezes.filter(x => x !== f);   // frozen and thawed the same day: no pause
    showToast('Thawed: the roast clock is running again');
  } else {
    c.freezes.push({ from: today, to: null });
    const age = roastAgeToday(c);
    showToast(age != null ? `Frozen: paused at ${age} day${age === 1 ? '' : 's'} off roast` : 'Frozen');
  }
  save();
  hideAllOverlays();
  refreshAfterFinish(id);
}
// Frozen coffees can't be brewed: offer to thaw first, then carry on
function brewGuard(coffeeId, go) {
  const c = state.coffees.find(x => x.id === coffeeId);
  if (c && !isFrozen(c) && c.split && c.split.empty && splitStock(c)) {
    confirmAction({ title: 'Thaw the next bag?', text: `${bagLabel(c)} is used up. Thaw the next bag of ${c.name} to brew it? Its roast clock carries on from ${stockAge(c) ?? 'where it paused'}${stockAge(c) != null ? ' days' : ''}.`,
      button: 'Thaw and brew', neutral: true, onYes: () => { thawNextBag(c.id, true); go(); } });
    return;
  }
  if (!c || !isFrozen(c)) { go(); return; }
  confirmAction({ title: 'In the freezer', text: `${c.name} is frozen. Thaw it to brew it? Its roast clock starts again from ${roastAgeToday(c) ?? 'where it paused'}${roastAgeToday(c) != null ? ' days' : ''}.`,
    button: 'Thaw and brew', neutral: true, onYes: () => { toggleFreeze(c.id); go(); } });
}
function logBrewFor(id) {
  brewGuard(id, () => { state.selectedCoffeeId = id; openRecipeModal(); });
}
function ratioStr(r) {
  const d = parseFloat(r.dose), y = parseFloat(r.yield);
  if (!(d > 0) || !(y > 0)) return '';
  const x = y / d; return '1:' + (x >= 10 ? x.toFixed(1) : x.toFixed(1).replace(/\.0$/, '.0'));
}
function costPerCup(r, cf) {
  const p = per100g(cf), d = parseFloat(r.dose);
  return (p != null && d > 0) ? p * d / 100 : null;
}
// Brews grouped by coffee, built once per task: a screen with many coffees no longer re-scans every brew for each one.
// The index is dropped as soon as the current task ends, so it can never go stale after an edit.
let brewIndex = null, brewIndexOf = null, brewIndexLen = -1;
function brewsFor(cfId) {
  if (!brewIndex || brewIndexOf !== state.recipes || brewIndexLen !== state.recipes.length) {
    const fresh = !brewIndex;
    brewIndex = new Map(); brewIndexOf = state.recipes; brewIndexLen = state.recipes.length;
    for (const r of state.recipes) { const a = brewIndex.get(r.coffeeId); if (a) a.push(r); else brewIndex.set(r.coffeeId, [r]); }
    if (fresh) queueMicrotask(() => { brewIndex = null; });
  }
  return (brewIndex.get(cfId) || []).slice();
}
function gramsUsed(cf) { return brewsFor(cf.id).reduce((s, r) => s + (parseFloat(r.dose) || 0), 0); }
function gramsLeft(cf) {
  if (cf && cf.split) {
    const s = cf.split; if (s.empty) return 0; if (!(s.size > 0)) return null;
    const used = brewsFor(cf.id).filter(r => r.bag === s.bag).reduce((a, r) => a + (parseFloat(r.dose) || 0), 0);
    return Math.max(0, s.size * s.open - used);
  }
  return cf && cf.weight > 0 ? Math.max(0, cf.weight - gramsUsed(cf)) : null;
}
function bagWeight(cf) { return cf && cf.split ? (cf.split.size > 0 ? Math.round(cf.split.size * cf.split.open) : null) : (cf && cf.weight > 0 ? cf.weight : null); }
function avgDose(cf) { const ds = brewsFor(cf.id).map(r => parseFloat(r.dose)).filter(d => d > 0); return ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : null; }
function bestBrew(cfId) {
  const rated = brewsFor(cfId).filter(r => r.rating > 0);
  if (!rated.length) return null;
  return rated.sort((a, b) => (b.rating - a.rating) || ((b.extraction === 'good') - (a.extraction === 'good')) || (tsOf(b) - tsOf(a)))[0];
}
function bagPanelHtml(cf) {
  const left = gramsLeft(cf), used = gramsUsed(cf), ad = avgDose(cf);
  const costs = brewsFor(cf.id).map(r => costPerCup(r, cf)).filter(x => x != null);
  const age = roastAgeToday(cf);
  const rows = [];
  if (left != null && !cf.finishedBag) {
    const bw = bagWeight(cf) || 1, pct = Math.min(100, Math.round(left / bw * 100));
    const brewsLeft = ad ? Math.floor(left / ad) : null;
    const low = left <= 0 ? 'Empty' : (brewsLeft !== null && brewsLeft <= 1) ? 'Nearly empty' : '';
    rows.push(`<div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px">
        <span style="font-size:13px;font-weight:600;color:var(--text)">${Math.round(left)}g left <span style="font-weight:400;color:var(--text-muted);font-size:11px">of ${bw}g${cf.split ? ' · ' + bagLabel(cf).toLowerCase() : ''}${brewsLeft !== null && left > 0 ? ' · ~' + brewsLeft + ' brew' + (brewsLeft !== 1 ? 's' : '') : ''}</span></span>
        ${low ? `<span class="extraction-tag tag-over">${low}</span>` : ''}
      </div>
      <div class="stats-bar-track" style="height:8px;margin-bottom:10px"><div class="stats-bar-fill" style="width:${pct}%;background:${pct <= 15 ? '#c0564b' : 'var(--crema)'}"></div></div>
      ${left <= 0 && !cf.finishedBag ? (cf.split && cf.split.empty && splitStock(cf)
        ? `<button class="btn-secondary" style="width:100%;margin-bottom:10px;color:var(--text)" data-on-click="thawNextBag('${cf.id}',true)">❄ Thaw the next bag</button>`
        : `<button class="btn-secondary" style="width:100%;margin-bottom:10px;color:var(--text)" data-on-click="toggleFinishedBag('${cf.id}')">Bag's empty — mark finished</button>`) : ''}`);
  }
  const facts = [];
  const iced = cf.roastDate ? frozenDaysBefore(cf, Date.now()) : 0;
  if (age !== null) facts.push(iced > 0
    ? `<b>${age}</b> day${age !== 1 ? 's' : ''} off roast${isFrozen(cf) ? ' (paused in the freezer)' : ''} · ${iced} day${iced !== 1 ? 's' : ''} in the freezer not counted`
    : `Roasted <b>${age}</b> day${age !== 1 ? 's' : ''} ago`);
  if ((left == null || cf.finishedBag) && used > 0) facts.push(`<b>${Math.round(used)}g</b> used${cf.finishedBag ? ` over <b>${brewsFor(cf.id).length}</b> brew${brewsFor(cf.id).length !== 1 ? 's' : ''}` : ''}`);
  if (costs.length) facts.push(`<b>£${(costs.reduce((a, b) => a + b, 0) / costs.length).toFixed(2)}</b> avg per cup`);
  if (!rows.length && !facts.length) return '';
  return `<div class="card" style="padding:14px 16px">${rows.join('')}${facts.length ? `<div style="font-size:12px;color:var(--text-muted);display:flex;flex-wrap:wrap;gap:4px 14px">${facts.map(f => `<span>${f}</span>`).join('')}</div>` : ''}
    ${left == null && !cf.finishedBag ? `<div style="font-size:11px;color:var(--text-muted);margin-top:6px">Add the bag weight (Edit) to track grams left.</div>` : ''}</div>`;
}
// Best rated brew for each method, the overall best first
function bestBrewsByMethod(cfId) {
  const order = (a, b) => (b.rating - a.rating) || ((b.extraction === 'good') - (a.extraction === 'good')) || (tsOf(b) - tsOf(a));
  const seen = new Set(), out = [];
  brewsFor(cfId).filter(r => r.rating > 0).sort(order).forEach(r => { const m = r.method || ''; if (!seen.has(m)) { seen.add(m); out.push(r); } });
  return out;
}
function bestBrewSlide(b, first) {
  const parts = [b.grind ? 'Grind ' + b.grind : '', b.dose ? b.dose + 'g' : '', ratioStr(b), b.temp ? b.temp + '°C' : '', b.time ? formatBrewTime(b.time, b.method) : ''].filter(Boolean);
  return `<div class="card bb-slide">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <span style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--text-muted)"><svg class="ico" width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z"/></svg> ${first ? 'Best brew so far' : 'Best ' + escHtml(b.method || 'brew')}</span>
      <span style="font-size:12px;color:var(--text);font-weight:600">${b.rating}/10</span>
    </div>
    <div style="font-size:14px;color:var(--text);font-weight:600;margin-bottom:2px">${escHtml(b.method)}</div>
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px">${parts.join(' · ')}</div>
    <button class="btn-primary" style="margin-top:auto;padding:11px" data-on-click="repeatBrew('${b.id}')">↻ Repeat this brew</button>
  </div>`;
}
function bestBrewHtml(cf) {
  const list = bestBrewsByMethod(cf.id); if (!list.length) return '';
  if (list.length === 1) return `<div class="bb-wrap">${bestBrewSlide(list[0], true)}</div>`;
  return `<div class="bb-wrap multi"><div class="bb-track" role="group" aria-label="Best brew for each method — swipe for more">${list.map((b, i) => bestBrewSlide(b, i === 0)).join('')}</div>
    <div class="bb-dots">${list.map((b, i) => `<button type="button" class="bb-dot${i ? '' : ' on'}" aria-label="Best ${escHtml(b.method || 'brew')}" data-on-click="bestBrewGo(this,${i})"></button>`).join('')}</div></div>`;
}
function bestBrewGo(el, i) {
  const t = el.closest('.bb-wrap').querySelector('.bb-track'), s = t.children[i];
  if (s) t.scrollTo({ left: s.offsetLeft - t.firstElementChild.offsetLeft, behavior: 'smooth' });
}
// Light up the dot for whichever slide is in view (scroll doesn't bubble, so listen in the capture phase)
document.addEventListener('scroll', e => {
  const t = e.target; if (!t.classList || !t.classList.contains('bb-track')) return;
  const w = t.firstElementChild ? t.firstElementChild.offsetWidth + 10 : 1, i = Math.round(t.scrollLeft / w);
  t.parentElement.querySelectorAll('.bb-dot').forEach((d, k) => d.classList.toggle('on', k === i));
}, true);
// ---- Log Brew: last and best brew for the selected coffee ----
// "James Hoffmann — Ultimate AeroPress" -> "Hoffmann · Ultimate AeroPress"; method added only when the title doesn't say it
function brewRecipeLabel(r) {
  const method = r.method || '';
  const rec = r.recipeId ? getAllRecipesForMethod(method).find(x => x.id === r.recipeId) : null;
  if (!rec) return escHtml(method ? method + ' · Custom' : 'Custom');
  const [who, title] = rec.name.includes('—') ? rec.name.split(/\s*—\s*/) : ['', rec.name];
  const surname = who ? who.trim().split(/\s+/).pop() : '';
  const label = [surname, title].filter(Boolean).join(' · ');
  return escHtml(method && !label.toLowerCase().includes(method.toLowerCase()) ? method + ' · ' + label : label);
}
function brewHistCol(r, label, cls) {
  const g = r.grinderId ? GRINDERS.find(x => x.id === r.grinderId) : null;
  const isEsp = isEspressoMethod(r.method || 'Espresso');
  const d = fmtDate(r.createdAt, { day:'numeric', month:'short' });
  const tag = r.extraction ? `<span class="extraction-tag tag-${r.extraction}">${extLabel(r)}</span>` : '';
  const line2 = [r.dose ? `${escHtml(r.dose)}<span class="u">g</span>` : '', r.yield ? `${escHtml(r.yield)}<span class="u">${isEsp ? 'g' : 'ml'}</span>` : ''].filter(Boolean).join(' → ');
  const line3 = [r.temp ? `${escHtml(r.temp)}<span class="u">°C</span>` : '', r.time ? formatBrewTime(r.time, r.method) : ''].filter(Boolean).join(' · ');
  return `<div class="bh-col ${cls}">
    <div class="bh-k"><span>${label} · ${d}</span>${tag}</div>
    <div class="bh-recipe">${brewRecipeLabel(r)}</div>
    <div>Grind <b>${escHtml(r.grind || '—')}</b>${g ? ` <span class="u">${escHtml(g.model)}</span>` : ''}</div>
    ${line2 ? `<div>${line2}</div>` : ''}${line3 ? `<div>${line3}</div>` : ''}
    <div class="bh-foot">${r.rating > 0 ? `<span><b>${r.rating}</b><span class="u">/10</span></span>` : '<span class="u">Not rated</span>'}
      <button type="button" class="bh-use" data-on-click="useBrewSettings('${r.id}')">Use</button></div>
  </div>`;
}
function renderBrewHistory() {
  const el = document.getElementById('brew-history'); if (!el) return;
  const editing = !!document.getElementById('r-edit-id')?.value;
  const brews = state.selectedCoffeeId ? brewsFor(state.selectedCoffeeId).slice().sort((a, b) => tsOf(b) - tsOf(a)) : [];
  if (editing || !brews.length) { el.innerHTML = ''; return; }
  const last = brews[0], best = bestBrew(state.selectedCoffeeId);
  const same = !best || best.id === last.id;
  const open = appSettings.brewHistoryOpen === true;   // folded by default: the strip already shows the key numbers
  const sumBits = [last.rating > 0 ? `${last.rating}/10` : '', last.extraction ? (last.extraction === 'good' ? 'Good' : last.extraction[0].toUpperCase() + last.extraction.slice(1)) : '', last.grind ? `Grind ${escHtml(last.grind)}` : '', last.temp ? `${escHtml(last.temp)}°C` : ''].filter(Boolean).join(' · ');
  el.innerHTML = `<div class="bh">
    <button type="button" class="bh-strip" aria-expanded="${open}" data-on-click="toggleBrewHistory()">
      <span class="bh-sk">${same ? (best ? 'Last & best' : 'Last') : 'Last'}</span><span class="bh-sum">${sumBits || brewRecipeLabel(last)}</span><span class="bh-chev">${open ? '▴' : '▾'}</span>
    </button>
    ${open ? `<div class="bh-cols${same ? ' one' : ''}">${brewHistCol(last, same && best ? 'Last & best' : 'Last', same && best ? 'best' : '')}${same ? '' : brewHistCol(best, 'Best', 'best')}</div>` : ''}
  </div>`;
}
function toggleBrewHistory() { appSettings.brewHistoryOpen = appSettings.brewHistoryOpen !== true; saveSettings(); renderBrewHistory(); }
function useBrewSettings(id) {
  const r = state.recipes.find(x => x.id === id); if (!r) return;
  const notes = document.getElementById('r-notes').value;
  fillBrewModal({ coffeeId: r.coffeeId, grinderId: r.grinderId, method: r.method, recipeId: r.recipeId, grind: r.grind, dose: r.dose, yield: r.yield, temp: r.temp }, { title: 'Log Brew', keepTimer: true });
  document.getElementById('r-notes').value = notes;
  showToast('Settings filled in from that brew');
}

function repeatBrew(id) {
  const r = state.recipes.find(x => x.id === id); if (!r) return;
  brewGuard(r.coffeeId, () => fillBrewModal(r, { title: 'Log Brew · Repeat' }));
}

// ---- Live ratio + cost in Log Brew ----
// ---- Ratio lock: with it on, changing the dose changes the water to match (and the other way round) ----
let ratioLockValue = null;      // water ÷ dose, kept unrounded so repeated edits don't drift
const ratioLocked = () => appSettings.ratioLocked === true;
const LOCK_ICON = '<svg class="ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>', UNLOCK_ICON = '<svg class="ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>';
function doseWater() { return [parseFloat(document.getElementById('r-dose')?.value), parseFloat(document.getElementById('r-yield')?.value)]; }
function captureRatio() { const [d, w] = doseWater(); ratioLockValue = d > 0 && w > 0 ? w / d : null; renderRatioLock(); }
function renderRatioLock() {
  const b = document.getElementById('r-ratio-lock'); if (!b) return;
  const on = ratioLocked();
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  b.querySelector('.rl-ico').innerHTML = on ? LOCK_ICON : UNLOCK_ICON;
  b.querySelector('.rl-txt').textContent = on ? (ratioLockValue ? 'Locked 1:' + (Math.round(ratioLockValue * 10) / 10) : 'Ratio locked') : 'Lock ratio';
  b.setAttribute('aria-label', on ? 'Ratio locked. Changing the dose changes the water. Tap to unlock' : 'Lock the ratio, so changing the dose changes the water');
}
function toggleRatioLock() {
  if (ratioLocked()) { appSettings.ratioLocked = false; }
  else {
    captureRatio();
    if (!ratioLockValue) { showToast('Enter a dose and water first'); return; }
    appSettings.ratioLocked = true;
  }
  saveSettings(); renderRatioLock();
}
function doseInput() {
  const [d] = doseWater();
  if (ratioLocked() && ratioLockValue && d > 0) {
    const esp = isEspressoMethod(state.selectedMethod || 'Espresso');
    document.getElementById('r-yield').value = esp ? Math.round(d * ratioLockValue * 10) / 10 : Math.round(d * ratioLockValue);
  } else if (ratioLocked() && !ratioLockValue) captureRatio();
  updateBrewLive();
}
function waterInput() {
  const [, w] = doseWater();
  if (ratioLocked() && ratioLockValue && w > 0) document.getElementById('r-dose').value = Math.round(w / ratioLockValue * 10) / 10;
  else if (ratioLocked() && !ratioLockValue) captureRatio();
  updateBrewLive();
}

// ---- Recipes scale with your dose and water: gram and ml amounts in the steps follow the numbers you've entered ----
function recipeScale(recipe) {
  const [d, w] = doseWater();
  const fd = recipe && recipe.dose > 0 && d > 0 ? d / recipe.dose : null, fw = recipe && recipe.water > 0 && w > 0 ? w / recipe.water : null;
  const f = { dose: fd || fw || 1, water: fw || fd || 1 };
  return (Math.abs(f.dose - 1) < 0.005 && Math.abs(f.water - 1) < 0.005) ? null : f;
}
// "Pour 60g water … to 300g total" → scaled amounts. The coffee dose itself scales with the dose; everything else with the water.
function scaleStepText(text, recipe, f, mark) {
  if (!f) return mark ? escHtml(text) : text;
  const out = [], re = /(\d+(?:\.\d+)?)(\s?)(g|ml)\b/gi;
  let last = 0, m;
  while ((m = re.exec(text))) {
    const n = parseFloat(m[1]), isDose = recipe.dose && Math.abs(n - recipe.dose) < 0.01;
    const v = n * (isDose ? f.dose : f.water), shown = isDose ? String(Math.round(v * 10) / 10) : String(Math.round(v));
    out.push(mark ? escHtml(text.slice(last, m.index)) + `<span class="recipe-scaled">${shown}${m[2]}${escHtml(m[3])}</span>` : text.slice(last, m.index) + shown + m[2] + m[3]);
    last = m.index + m[0].length;
  }
  out.push(mark ? escHtml(text.slice(last)) : text.slice(last));
  return out.join('');
}

function updateBrewLive() {
  const el = document.getElementById('r-ratio-live'); if (!el) return;
  try { if (state.selectedRecipeId) { renderRecipeCard(state.selectedMethod, state.selectedRecipeId); renderStepGuide(); } } catch(e) {}
  const r = { dose: document.getElementById('r-dose').value, yield: document.getElementById('r-yield').value };
  const cf = state.coffees.find(c => c.id === state.selectedCoffeeId);
  const parts = [];
  const ratio = ratioStr(r); if (ratio) parts.push('Ratio <b>' + ratio + '</b>');
  const cost = costPerCup(r, cf); if (cost != null) parts.push('<b>£' + cost.toFixed(2) + '</b> per cup');
  const left = cf ? gramsLeft(cf) : null; const d = parseFloat(r.dose);
  if (left != null && d > 0 && !document.getElementById('r-edit-id').value) parts.push(`${Math.max(0, Math.round(left - d))}g left after this`);
  el.innerHTML = parts.join(' · ');
}

// ---- Tasting sliders ----
// Sliders in the brew sheet. Acidity was replaced by Sourness in v3.65: bright acidity is good, sourness is the fault
// that points to under-extraction. Old brews keep their acidity score; it is shown on the brew but not used to judge extraction.
const TASTE_KEYS = [['sweetness', 'Sweetness'], ['sourness', 'Sourness'], ['bitterness', 'Bitterness'], ['body', 'Body']];
const TASTE_SHOW = [['sweetness', 'Sweetness'], ['sourness', 'Sourness'], ['acidity', 'Acidity'], ['bitterness', 'Bitterness'], ['body', 'Body']];
let tasteCheckKept = false;
// What the taste scores point to: sour without bitterness → under, bitter without sourness → over, neither → balanced
function tasteLean(t) {
  if (!t || (t.sourness == null && t.bitterness == null)) return null;
  const s = t.sourness || 0, b = t.bitterness || 0;
  if (s >= 3 && s - b >= 2) return { dir: 'under', grade: (s >= 5 || s - b >= 4) ? 'very' : 'slight', s, b };
  if (b >= 3 && b - s >= 2) return { dir: 'over', grade: (b >= 5 || b - s >= 4) ? 'very' : 'slight', s, b };
  if (s <= 1 && b <= 1) return { dir: 'good', s, b };
  return null;   // mixed: no clear lean
}
const extWords = (dir, grade) => dir === 'good' ? 'balanced' : (grade === 'very' ? 'very ' : grade === 'slight' ? 'slightly ' : '') + dir;
function renderTasteCheck() {
  renderSameCheck();
  const el = document.getElementById('r-taste-check'); if (!el) return;
  const lean = tasteLean(readTaste()), ex = state.selectedExtraction;
  if (!lean || !ex) { el.hidden = true; return; }
  const scores = `sour ${lean.s}, bitter ${lean.b}`;
  if (lean.dir === ex) {
    el.className = 'xg-hint'; el.hidden = false;
    el.innerHTML = `Taste agrees: <b>${scores}</b> points to ${ex === 'good' ? 'a balanced cup' : extWords(lean.dir, lean.grade)}.`;
    return;
  }
  if (tasteCheckKept) { el.hidden = true; return; }
  const name = { under: 'Under', good: 'Good', over: 'Over' };
  el.className = 'xg-hint warn'; el.hidden = false;
  el.innerHTML = `Your taste scores point to <b>${lean.dir === 'good' ? 'a balanced cup' : extWords(lean.dir, lean.grade)}</b> (${scores}), but you picked ${name[ex]}.`
    + `<div class="xg-acts"><button type="button" class="xg-act main" data-on-click="applyTasteLean()">Change to ${name[lean.dir]}</button><button type="button" class="xg-act" data-on-click="keepExtraction()">Keep ${name[ex]}</button></div>`;
}
function applyTasteLean() {
  const lean = tasteLean(readTaste()); if (!lean) return;
  selectExtraction(lean.dir);
  if (lean.grade) { state.selectedExtGrade = lean.grade; syncExtRows(); }
}
function keepExtraction() { tasteCheckKept = true; renderTasteCheck(); }
// Extraction result as words: "slightly under", "very over", "✓ Good"; a "?" when you weren't sure
function extLabel(r) {
  if (!r || !r.extraction) return '';
  return (r.extraction === 'good' ? '✓ Good' : extWords(r.extraction, r.extGrade)) + (r.extUnsure ? ' ?' : '');
}
function setTasteSlider(key, val) {
  const inp = document.getElementById('taste-' + key), out = document.getElementById('taste-' + key + '-val');
  if (!inp) return;
  if (val === null || val === undefined) { inp.value = 0; inp.dataset.set = ''; out.textContent = '–'; out.disabled = true; out.classList.remove('set'); inp.classList.add('unset'); }
  else { inp.value = val; inp.dataset.set = '1'; out.innerHTML = `${val}<span class="tv-x" aria-hidden="true">×</span>`; out.disabled = false; out.classList.add('set'); inp.classList.remove('unset'); }
  const any = TASTE_KEYS.some(([k]) => document.getElementById('taste-' + k)?.dataset.set);
  const all = document.getElementById('taste-clear-all'); if (all) all.hidden = !any;
  tasteCheckKept = false; renderTasteCheck();
}
function onTasteInput(key) { const inp = document.getElementById('taste-' + key); setTasteSlider(key, parseInt(inp.value)); }
function resetTaste() { TASTE_KEYS.forEach(([k]) => setTasteSlider(k, null)); }
function readTaste() {
  const t = {}; TASTE_KEYS.forEach(([k]) => { const inp = document.getElementById('taste-' + k); if (inp && inp.dataset.set) t[k] = parseInt(inp.value); });
  return Object.keys(t).length ? t : null;
}

// ---- Guided recipe steps on the timer ----
let lastGuideIdx = -1;
function timedSteps() {
  const rec = state.selectedRecipeId ? getAllRecipesForMethod(state.selectedMethod).find(x => x.id === state.selectedRecipeId) : null;
  if (!rec) return [];
  const f = recipeScale(rec);
  return rec.steps.map(s => scaleStepText(s, rec, f, false)).map(s => { const m = s.match(/^~?\s*(\d{1,2}):(\d{2})\s*[—–-]\s*(.*)$/); return m ? { at: +m[1] * 60 + +m[2], text: m[3] } : null; }).filter(Boolean).sort((a, b) => a.at - b.at);
}
function renderStepGuide() {
  const el = document.getElementById('brew-step-guide'); if (!el) return;
  const steps = timedSteps();
  const s = brewTimerSecs(), running = !!brewTimer.startedAt;
  if (steps.length < 2 || (!running && s === 0)) { el.style.display = 'none'; lastGuideIdx = -1; return; }   // shown once a brew is under way
  let idx = -1; steps.forEach((st, i) => { if (s >= st.at) idx = i; });
  if ((running || s > 0) && idx !== lastGuideIdx && idx >= 0) {
    if (lastGuideIdx !== -1 || idx > 0) {
      if (navigator.vibrate) navigator.vibrate(120);
      if (running && !reduceMotion()) { el.classList.remove('guide-pulse'); void el.offsetWidth; el.classList.add('guide-pulse'); el.addEventListener('animationend', () => el.classList.remove('guide-pulse'), { once: true }); }
    }
    lastGuideIdx = idx;
  }
  const fmt = n => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
  const next = steps[idx + 1];
  el.style.display = 'block';
  if (!running && s === 0) {
    el.innerHTML = `<div class="guide-label">First step at ${fmt(steps[0].at)}</div><div class="guide-now">${escHtml(steps[0].text)}</div>`;
    return;
  }
  el.innerHTML = `<div class="guide-label">Now</div><div class="guide-now">${idx >= 0 ? escHtml(steps[idx].text) : 'Get ready…'}</div>` +
    (next ? `<div class="guide-next">Next in <b>${fmt(Math.max(0, next.at - s))}</b> · ${escHtml(next.text)}</div>` : `<div class="guide-next">Last step — stop the timer when it's finished draining.</div>`);
}

// ---- Taste vs days off roast (Trends) ----
function renderAgeChart(coffeeId) {
  const cf = state.coffees.find(c => c.id === coffeeId);
  if (!cf || !cf.roastDate) return '';
  const pts = brewsFor(coffeeId).map(r => ({ d: daysOffRoast(r, cf), v: parseFloat(r.rating) })).filter(p => p.d !== null && p.v > 0).sort((a, b) => a.d - b.d);
  if (pts.length < 2) return '';
  const W = 320, H = 120, PL = 26, PR = 10, PT = 14, PB = 24, CW = W - PL - PR, CH = H - PT - PB;
  const dmin = pts[0].d, dmax = pts[pts.length - 1].d, dr = (dmax - dmin) || 1;
  const xs = d => PL + (d - dmin) / dr * CW, ys = v => PT + CH - v / 10 * CH;
  const path = pts.map((p, i) => (i ? 'L' : 'M') + xs(p.d).toFixed(1) + ',' + ys(p.v).toFixed(1)).join(' ');
  const best = pts.reduce((a, b) => b.v > a.v ? b : a);
  const grid = [0, 5, 10].map(v => `<line x1="${PL}" x2="${W - PR}" y1="${ys(v)}" y2="${ys(v)}" stroke="var(--border)"/><text x="${PL - 4}" y="${ys(v) + 3}" font-size="8" fill="var(--text-muted)" text-anchor="end">${v}</text>`).join('');
  const dots = pts.map(p => `<circle cx="${xs(p.d).toFixed(1)}" cy="${ys(p.v).toFixed(1)}" r="${p === best ? 5 : 3.5}" fill="${p === best ? '#123C27' : '#52796F'}" stroke="white" stroke-width="1.5"/>`).join('');
  const xl = [...new Set(pts.map(p => p.d))].map(d => `<text x="${xs(d).toFixed(1)}" y="${H - 6}" font-size="8" fill="var(--text-muted)" text-anchor="middle">D${d}</text>`).join('');
  return `<div class="trend-chart-wrap" style="padding:14px 10px 8px;margin-top:12px">
    <div style="font-size:12px;font-weight:600;color:var(--text);margin:0 0 2px 6px">Taste by days off roast</div>
    <div style="font-size:11px;color:var(--text-muted);margin:0 0 6px 6px">Best so far: ${best.v}/10 on day ${best.d}</div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;overflow:visible">${grid}<path class="chart-draw" pathLength="1" d="${path}" stroke="#52796F" stroke-width="2" fill="none" stroke-linejoin="round"/><g class="chart-fade">${dots}</g>${xl}</svg>
  </div>`;
}

document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#coffee-selector, #grinder-selector')) setTimeout(() => { updateBrewLive(); updateGrindMicrons(); renderBrewSuggestion(); }, 0); });


// ==================== GRIND ↔ MICRONS ====================
// Converts a grinder setting to approximate particle size (µm) and back, so grind sizes
// can be compared across grinders. Uses per-click data where known, otherwise spreads the
// grinder's settings linearly across its published range. Approximate: units vary.
function grinderScale(g) {
  if (!g) return null;
  if (!(g.max > g.min)) return null;
  if (g.umPerClick) {
    const s0 = g.clickMin || 0;
    const s1 = g.clickMax != null ? g.clickMax : s0 + Math.round((g.max - g.min) / g.umPerClick);
    return { s0, s1, um0: g.min, per: g.umPerClick, step: g.step, stepless: !!g.stepless };
  }
  if (g.clickMax != null) { const s0 = g.clickMin || 0; return { s0, s1: g.clickMax, um0: g.min, per: (g.max - g.min) / (g.clickMax - s0), step: g.step, stepless: !!g.stepless }; }
  if (!(g.settings > 0)) return null;
  return { s0: 0, s1: g.settings, um0: g.min, per: (g.max - g.min) / g.settings, step: g.step, stepless: !!g.stepless };
}
function settingInRange(g, setting) {
  const s = parseFloat(setting), sc = grinderScale(g);
  if (!sc || isNaN(s)) return true;
  const tol = (sc.step || 1) * 0.5;
  return s >= sc.s0 - tol && s <= sc.s1 + tol;
}
function settingToMicrons(g, setting) {
  const s = parseFloat(setting), sc = grinderScale(g);
  if (!sc || isNaN(s) || !settingInRange(g, setting)) return null;
  return Math.round(sc.um0 + (s - sc.s0) * sc.per);
}
function micronsToSetting(g, um) {
  const sc = grinderScale(g); if (!sc || um == null) return null;
  let s = sc.s0 + (um - sc.um0) / sc.per;
  s = Math.max(sc.s0, Math.min(sc.s1, s));
  const span = sc.s1 - sc.s0;
  const step = sc.step || (sc.stepless ? (span > 100 ? 1 : span >= 40 ? 0.5 : 0.1) : (span >= 15 ? 1 : 0.5));
  const dp = step < 1 ? (String(step).split('.')[1] || '').length : 0;
  return parseFloat((Math.round(s / step) * step).toFixed(dp));
}
function grindWord(um) {
  if (um == null) return '';
  return um < 250 ? 'extra fine' : um < 400 ? 'fine' : um < 550 ? 'medium-fine' : um < 750 ? 'medium' : um < 950 ? 'medium-coarse' : 'coarse';
}
function methodRange(method) {
  const name = method === 'Steep & Release' ? 'Pour Over' : method;
  return BREW_METHODS.find(m => m.name === name) || null;
}
function brewMicrons(r) {
  if (r.grindUm) return r.grindUm;
  const g = r.grinderId ? GRINDERS.find(x => x.id === r.grinderId) : null;
  return settingToMicrons(g, r.grind);
}
function selectedGrinder() { return state.selectedGrinderId ? GRINDERS.find(g => g.id === state.selectedGrinderId) : null; }

// Live readout under the grind field in Log Brew
// ---- Grind and temperature sliders (the number boxes beside them stay the source of truth) ----
function brewGrindSlider() {
  // The whole of the grinder's range; the usual range for the brew method is shown as a band on top
  const g = selectedGrinder(), sc = grinderScale(g); if (!sc) return null;
  const step = planGrindStep(g, state.selectedMethod, '');
  const lo = roundTo(Math.floor(sc.s0 / step) * step, step), hi = roundTo(Math.ceil(sc.s1 / step) * step, step);
  let band = null;
  const mr = methodRange(state.selectedMethod);
  if (mr) {
    const a = micronsToSetting(g, mr.min), b = micronsToSetting(g, mr.max);
    if (a != null && b != null && b > a) band = { lo: roundTo(Math.max(lo, a), step), hi: roundTo(Math.min(hi, b), step) };
  }
  return { lo, hi, step, band, stepless: !!sc.stepless, usual: false };
}
function syncBrewSliders() {
  const gr = document.getElementById('r-grind-range'), gi = document.getElementById('r-grind'); if (!gr || !gi) return;
  const cfg = brewGrindSlider(), set = (id, t) => { const e = document.getElementById(id); if (e && e.textContent !== t) e.textContent = t; };
  if (!cfg) { gr.disabled = true; gr.classList.add('unset'); set('r-grind-hint', 'Pick a grinder to use the slider'); set('r-grind-lo', ''); set('r-grind-hi', ''); }
  else {
    gr.disabled = false; gr.min = cfg.lo; gr.max = cfg.hi; gr.step = cfg.step;
    const v = parseFloat(gi.value);
    gr.value = isNaN(v) ? roundTo((cfg.lo + cfg.hi) / 2, cfg.step) : v;
    gr.classList.toggle('unset', isNaN(v));
    const sn = grinderSnap(selectedGrinder());
    set('r-grind-hint', sn ? `Full grinder range · steps of ${sn.map(([a, b, st], i) => st + (i < sn.length - 1 ? ' to ' + b : '')).join(', then ')}` : `Full grinder range · steps of ${cfg.step}`);
    set('r-grind-lo', String(cfg.lo)); set('r-grind-hi', String(cfg.hi));
  }
  // Suggested range band: positioned along the track, allowing for the thumb's travel stopping short of the ends
  const band = document.getElementById('r-grind-band'), sug = document.getElementById('r-grind-sug');
  if (band && sug) {
    const bnd = cfg && cfg.band, span = cfg ? (cfg.hi - cfg.lo) || 1 : 1;
    band.hidden = sug.hidden = !bnd;
    if (bnd) {
      const p0 = (bnd.lo - cfg.lo) / span, p1 = (bnd.hi - cfg.lo) / span, T = 11;
      band.style.left = `calc(${T}px + (100% - ${2 * T}px) * ${p0.toFixed(4)} - 7px)`;
      band.style.width = `calc((100% - ${2 * T}px) * ${(p1 - p0).toFixed(4)} + 14px)`;
      const unit = cfg.stepless ? '' : ' clicks';
      sug.querySelector('span').textContent = `Suggested ${bnd.lo}–${bnd.hi}`;
      sug.title = `Suggested for ${state.selectedMethod} · ${bnd.lo}–${bnd.hi}${unit}`;
      band.title = sug.title;
    }
  }
  const tr = document.getElementById('r-temp-range'), ti = document.getElementById('r-temp');
  if (tr && ti) { const t = parseFloat(ti.value), inRange = t >= 80 && t <= 100; tr.value = inRange ? t : 93; tr.classList.toggle('unset', !inRange); }
}
// Stepless sliders snap finely at the fine end and more coarsely above it. The Sculptor 078S sets the rule:
// 0.1 up to 5, then 0.5. Other stepless grinders get the same rule in particle size: steps of about 6µm up to
// about 513µm, then about 28µm, rounded to steps that read well on their own dial (e.g. 2 then 10 on a Niche Zero).
// Only the slider snaps: a typed value such as 10.2 is kept as it is.
const SNAP_REF = (() => { const g = GRINDERS.find(x => x.id === 'e29'), per = (g.max - g.min) / (g.clickMax - g.clickMin);
  return { fine: 0.1 * per, coarse: 0.5 * per, split: g.min + 5 * per }; })();
function niceDialStep(x) {
  const opts = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];
  return opts.reduce((best, o) => Math.abs(Math.log(o / x)) < Math.abs(Math.log(best / x)) ? o : best, opts[0]);
}
const snapCache = new Map();
function grinderSnap(g) {
  if (!g) return null;
  if (Array.isArray(g.snap)) return g.snap;
  if (!g.stepless) return null;
  if (snapCache.has(g.id)) return snapCache.get(g.id);
  let out = null; const sc = grinderScale(g);
  if (sc && sc.per > 0) {
    const f = niceDialStep(SNAP_REF.fine / sc.per);
    let c = niceDialStep(SNAP_REF.coarse / sc.per);
    if (c > 5 * f) c = [0.2, 0.5, 1, 2, 5, 10, 20, 50].filter(o => o <= 5 * f).pop();   // never more than 5× the fine step
    if (c > f) {
      const split = roundTo(Math.round((sc.s0 + (SNAP_REF.split - sc.um0) / sc.per) / c) * c, f);
      out = split <= sc.s0 ? [[sc.s0, sc.s1, c]] : split >= sc.s1 ? [[sc.s0, sc.s1, f]] : [[sc.s0, split, f], [split, sc.s1, c]];
    } else out = [[sc.s0, sc.s1, f]];
  }
  snapCache.set(g.id, out); return out;
}
function snapGrind(g, v, step) {
  const sn = grinderSnap(g);
  const band = sn ? sn.find(([a, b]) => v >= a && v < b) || (v >= sn[sn.length - 1][1] ? sn[sn.length - 1] : null) : null;
  const st = band ? band[2] : step;
  return roundTo(Math.round(v / st) * st, Math.min(st, step || st));
}
function slideBrew(kind, val) {
  if (kind === 'grind') {
    const cfg = brewGrindSlider(), v = cfg ? snapGrind(selectedGrinder(), +val, cfg.step) : val;
    document.getElementById('r-grind').value = v;
    const r = document.getElementById('r-grind-range'); if (r && cfg) r.value = v;   // the thumb jumps to the snapped value
    updateGrindMicrons();
  }
  else { document.getElementById('r-temp').value = Math.round(+val); syncBrewSliders(); }
  updateBrewLive();
}
// Anything in Log Brew that fills or changes these fields (picking a grinder or recipe, Use, Apply) keeps the sliders in step
['click', 'change', 'input'].forEach(t => document.addEventListener(t, e => {
  if (!(e.target.closest && e.target.closest('#modal-recipe'))) return;
  if (!/^r-(grind|temp)-range$/.test(e.target.id)) setTimeout(syncBrewSliders, 0);
  // Dose and water filled in some other way (recipe, Use, Apply): the locked ratio becomes the new one
  if (!/^r-(dose|yield)$/.test(e.target.id) && !(e.target.closest('#r-ratio-lock'))) setTimeout(() => { if (ratioLocked()) captureRatio(); }, 0);
}));

function updateGrindMicrons() {
  if (typeof syncSweetUse === 'function') syncSweetUse();
  syncBrewSliders();
  const el = document.getElementById('r-grind-um'); if (!el) return;
  const g = selectedGrinder(), val = document.getElementById('r-grind').value;
  if (!g) { el.innerHTML = ''; return; }   // the slider hint already says to pick a grinder
  if (val !== '' && !settingInRange(g, val)) { const sc = grinderScale(g); el.innerHTML = `<span style="color:#c0564b">${val} is outside the ${g.model}'s ${sc.s0}–${sc.s1} range</span>`; return; }
  const um = settingToMicrons(g, val);
  if (um == null) { el.innerHTML = ''; return; }
  const mr = methodRange(state.selectedMethod);
  let fit = '';
  if (mr) fit = um < mr.min ? ` · <span style="color:#c0564b">finer than usual</span>`
               : um > mr.max ? ` · <span style="color:#c0564b">coarser than usual</span>`
               : ` · in range`;
  el.innerHTML = `≈ <b>${um}µm</b> (${grindWord(um)})${fit}`;
}

// ==================== STARTING-POINT SUGGESTIONS ====================
// Phase 0: rules from general brewing guidance (method, roast, process, altitude, decaf).
// Personal model: the user's own good brews shift the rules, weighted by how similar the
// coffees are. Runs entirely on the phone; nothing leaves the device.
const METHOD_BASE = {
  'Espresso':        { um: 280,  temp: 93, ratio: 2,  dose: 18 },
  'Pourover':        { um: 560,  temp: 94, ratio: 16, dose: 15 },
  'AeroPress':       { um: 520,  temp: 90, ratio: 15, dose: 15 },
  'Chemex':          { um: 720,  temp: 94, ratio: 16, dose: 30 },
  'French Press':    { um: 1000, temp: 95, ratio: 16, dose: 30 },
  'Moka Pot':        { um: 480,  temp: 90, ratio: 10, dose: 18 },
  'Cold Brew':       { um: 1100, temp: 20, ratio: 8,  dose: 100 },
  'Steep & Release': { um: 620,  temp: 96, ratio: 16, dose: 15 },
  'Other':           { um: 600,  temp: 93, ratio: 16, dose: 15 },
};
const ROAST_ADJ = { 'Light':[-40,2], 'Light-Medium':[-20,1], 'Medium':[0,0], 'Medium-Dark':[30,-2], 'Dark':[50,-4] };
const FERMENTY = ['Natural','Anaerobic','Carbonic Maceration','Extended Fermentation'];

function ruleSuggestion(cf, method) {
  const base = METHOD_BASE[method] || METHOD_BASE.Other;
  const scale = base.um / 600;                         // espresso adjusts in smaller µm steps
  let um = base.um, temp = base.temp; const reasons = [`${method}: typical start ≈${base.um}µm, ${base.temp}°C, 1:${base.ratio}`];
  const hotMethod = method !== 'Cold Brew';
  const add = (dum, dt, why) => { um += dum * scale; if (hotMethod) temp += dt; reasons.push(why); };
  if (cf) {
    const ra = ROAST_ADJ[cf.roastLevel];
    if (ra && (ra[0] || ra[1])) add(ra[0], ra[1], ra[0] < 0 ? `${escHtml(cf.roastLevel)} roast: finer and hotter (denser, less soluble)` : `${escHtml(cf.roastLevel)} roast: coarser and cooler (extracts easily, bitterness)`);
    const alt = parseFloat(cf.masl);
    if (alt >= 1800) add(-20, 1, `Grown at ${alt}m: dense bean, a little finer and hotter`);
    else if (alt > 0 && alt < 1200) add(20, -1, `Grown at ${alt}m: softer bean, a little coarser and cooler`);
    if (FERMENTY.includes(cf.process)) add(20, -1, `${escHtml(cf.process)} process: extracts readily, slightly coarser and cooler`);
    else if (cf.process === 'Honey') add(10, 0, 'Honey process: slightly coarser');
    else if (cf.process === 'Wet Hulled') add(10, -1, 'Wet hulled: slightly coarser and cooler');
    if (cf.decaf) add(20, -2, 'Decaf: extracts faster, coarser and cooler');
    const age = roastAgeToday(cf);
    if (age !== null && age < 7) reasons.push(`Only ${age} day${age !== 1 ? 's' : ''} off roast: expect a lively bloom${method === 'Espresso' ? '; shots may run fast' : ''}`);
  }
  if (hotMethod) temp = Math.min(100, Math.round(temp));
  return { um: Math.round(um), temp, ratio: base.ratio, reasons };
}

function coffeeSimilarity(a, b) {
  if (!a || !b) return 0;
  const order = ['Light','Light-Medium','Medium','Medium-Dark','Dark'];
  let s = 0;
  if (a.process && a.process === b.process) s += 0.3;
  if (a.roastLevel && b.roastLevel) { const d = Math.abs(order.indexOf(a.roastLevel) - order.indexOf(b.roastLevel)); s += d === 0 ? 0.25 : d === 1 ? 0.1 : 0; }
  if (a.country && a.country === b.country) s += 0.15;
  if (a.varietal && b.varietal && a.varietal.toLowerCase() === b.varietal.toLowerCase()) s += 0.15;
  const ma = parseFloat(a.masl), mb = parseFloat(b.masl);
  if (ma > 0 && mb > 0 && Math.abs(ma - mb) <= 200) s += 0.15;
  return s;
}
function describeMatch(a, b) {
  const bits = [];
  if (a.process && a.process === b.process) bits.push(a.process.toLowerCase());
  if (a.roastLevel && a.roastLevel === b.roastLevel) bits.push(a.roastLevel.toLowerCase() + ' roast');
  if (a.country && a.country === b.country) bits.push(a.country);
  return bits.join(', ');
}

function computeSuggestion(cfId, method) {
  const cf = state.coffees.find(c => c.id === cfId);
  const isGood = r => r.extraction === 'good' || (r.rating >= 7 && r.extraction !== 'under' && r.extraction !== 'over');
  // 1. This coffee already dialled in with this method -> use its best
  const own = brewsFor(cfId).filter(r => r.method === method && isGood(r)).sort((a, b) => (b.rating || 0) - (a.rating || 0) || (tsOf(b) - tsOf(a)))[0];
  if (own) {
    const d = parseFloat(own.dose), y = parseFloat(own.yield);
    return { source: 'coffee', um: brewMicrons(own), grindRaw: own.grind, grinderId: own.grinderId, temp: parseFloat(own.temp) || null,
      ratio: d > 0 && y > 0 ? y / d : null, recipeId: own.recipeId || null,
      reasons: [`Your ${own.rating ? own.rating + '/10 ' : ''}brew of this coffee on ${fmtDate(own.createdAt, {day:'numeric', month:'short'})}`] };
  }
  // 2. Rules, shifted by the user's own good brews on other coffees (similarity-weighted)
  const rule = ruleSuggestion(cf, method);
  const others = state.recipes.filter(r => r.coffeeId !== cfId && r.method === method && isGood(r));
  let dUm = 0, wUm = 0, dT = 0, wT = 0, dR = 0, wR = 0, best = null, bestSim = -1; const recipeVotes = {};
  others.forEach(r => {
    const oc = state.coffees.find(c => c.id === r.coffeeId); if (!oc) return;
    const sim = coffeeSimilarity(cf, oc), w = 0.3 + sim;       // every good brew counts a little; similar ones count more
    const ref = ruleSuggestion(oc, method);
    const um = brewMicrons(r); if (um != null) { dUm += w * (um - ref.um); wUm += w; }
    const t = parseFloat(r.temp); if (t > 0 && method !== 'Cold Brew') { dT += w * (t - ref.temp); wT += w; }
    const d = parseFloat(r.dose), y = parseFloat(r.yield); if (d > 0 && y > 0) { dR += w * (y / d - ref.ratio); wR += w; }
    if (r.recipeId) recipeVotes[r.recipeId] = (recipeVotes[r.recipeId] || 0) + w;
    if (sim > bestSim) { bestSim = sim; best = oc; }
  });
  const K = 2;                                                  // shrink towards the rules when there's little data
  const res = { source: others.length ? 'personal' : 'rules', um: rule.um, temp: rule.temp, ratio: rule.ratio, reasons: rule.reasons.slice(), recipeId: null };
  if (wUm) { const off = dUm / (wUm + K); res.um = Math.round(rule.um + off); if (Math.abs(off) >= 10) res.reasons.push(`Your good ${method} brews run ${off < 0 ? 'finer' : 'coarser'} than typical: ${off > 0 ? '+' : ''}${Math.round(off)}µm`); }
  if (wT) { const off = dT / (wT + K); res.temp = Math.min(100, Math.round(rule.temp + off)); if (Math.abs(off) >= 0.5) res.reasons.push(`You tend to brew ${off > 0 ? 'hotter' : 'cooler'}: ${off > 0 ? '+' : ''}${off.toFixed(1)}°C`); }
  if (wR) { res.ratio = Math.round((rule.ratio + dR / (wR + K)) * 10) / 10; }
  if (others.length) res.reasons.push(`Based on ${others.length} of your good ${method} brew${others.length !== 1 ? 's' : ''}${best && bestSim >= 0.25 && describeMatch(cf || {}, best) ? `, closest match ${escHtml(best.name)} (${describeMatch(cf || {}, best)})` : ''}`);
  const topRecipe = Object.entries(recipeVotes).sort((a, b) => b[1] - a[1])[0];
  if (topRecipe) res.recipeId = topRecipe[0];
  else if (RECIPES[method] && RECIPES[method].length) res.recipeId = RECIPES[method][0].id;
  return res;
}

// Log Brew for a coffee you've brewed before: the sweet spot and the setting to try, from your last brew of it
let brewSweetTry = null, brewSweetCoffee = null;
// The setting to try next for one coffee + method + recipe, from the last brew of it on grinder g.
// Shared by Log Brew and the coffee page. Returns null when there's nothing solid to say.
function sweetSpotSuggestion(coffeeId, method, rid, gTarget) {
  const mine = brewsFor(coffeeId).filter(r => r.method === method).sort((a, b) => tsOf(b) - tsOf(a));
  const last = mine.find(r => (r.recipeId || null) === rid) || mine[0];
  const g = last && last.grinderId ? GRINDERS.find(x => x.id === last.grinderId) : null;
  if (!last || !g || !gTarget || !grinderScale(g) || !grinderScale(gTarget) || numOrNull(last.grind) === null) return null;
  const s = sweetSpotSuggestionOn(mine, last, coffeeId, method, rid, g);
  if (!s || gTarget.id === g.id) return s;
  // Another grinder: carry the setting across by particle size. New ground, so always "still learning".
  const gt = planGrindStep(gTarget, method, ''), sc = grinderScale(gTarget);
  const conv = v => { const um = settingToMicrons(g, String(v)); return um === null ? null : Math.min(sc.s1, Math.max(sc.s0, roundTo(Math.round(umToSettingRaw(gTarget, um) / gt) * gt, gt))); };
  const v = conv(s.v); if (v === null) return null;
  const side = s.side.replace(/(\d+(?:\.\d+)?)/g, m => String(conv(m) ?? m));
  const from = escHtml([g.brand, g.model].filter(Boolean).join(' ') || 'other grinder');
  return { ...s, v, side, cross: from, repeat: false, side: s.repeat ? 'your last brew was good' : side, conf: `<span class="ss-conf learning">Still learning · from your ${from} brews</span>` };
}
function sweetSpotSuggestionOn(mine, last, coffeeId, method, rid, g) {
  const temp = numOrNull(last.temp), timeRef = (last.recipeId || null) === rid ? last.time : recipeTypicalSecs(method, rid);
  const ss = sweetSpot(coffeeId, method, temp, rid, timeRef); if (!ss) return null;
  const gs = planGrindStep(g, method, last.grind), base = +last.grind;
  let v;
  if (ss.bracket && last.extraction !== 'good') v = bracketAim(ss, g, gs);
  else if (last.extraction === 'good' || !last.extraction) v = base;
  else { const n = gradedNudge(planGrindNudge(g, method, last.grind), last.extGrade, gs) || gs; v = roundTo(last.extraction === 'under' ? base - n : base + n, gs); }
  const sc = grinderScale(g); v = Math.min(sc.s1, Math.max(sc.s0, v));
  if ((last.recipeId || null) !== rid && !ss.bracket) return null;   // a different recipe with no bracket: nothing solid to say yet
  if (ss.pooled && !ss.bracket && (last.recipeId || null) === rid && mine.filter(r => (r.recipeId || null) === rid && r.extraction).length < 1) return null;
  const repeat = last.extraction === 'good' && !ss.bracket;
  const eq = p => ss.pooled ? String(roundTo(umToSettingRaw(g, p.x), gs)) : escHtml(p.r.grind);   // pooled: in this recipe's terms
  const side = ss.bracket ? `between ${eq(ss.coarsestOver)} and ${eq(ss.finestUnder)}`
    : ss.finestUnder && !ss.goods.length && !ss.coarsestOver ? `finer than ${eq(ss.finestUnder)}`
    : ss.coarsestOver && !ss.goods.length && !ss.finestUnder ? `coarser than ${eq(ss.coarsestOver)}` : '';
  const conf = `<span class="ss-conf ${ss.sure ? 'sure' : 'learning'}">${ss.sure ? 'Fairly sure' : 'Still learning'}</span>`;
  return { v, last, ss, repeat, side, conf };
}
function brewSweetSpotHtml() {
  brewSweetTry = null; brewSweetCoffee = null;
  const s = sweetSpotSuggestion(state.selectedCoffeeId, state.selectedMethod, state.selectedRecipeId || null, selectedGrinder());
  if (!s) return '';
  const v = s.v; brewSweetTry = String(v); brewSweetCoffee = state.selectedCoffeeId;
  const cur = (document.getElementById('r-grind')?.value || '').trim();
  const txt = s.repeat ? `<span class="bss-k">Last brew good</span> at <b>${v}</b> · repeat it`
    : `<span class="bss-k">Sweet spot</span> <b>${v}</b>${s.side ? ' · ' + s.side : ''} · ${s.conf}`;
  return `<div class="bss">
    <div class="bss-txt">${txt}</div>
    ${cur !== '' && +cur === v ? '<span class="bss-done">✓ Set</span>' : `<button type="button" class="bss-use" data-on-click="useSweetSpot()">Use ${v}</button>`}
  </div>`;
}
// Coffee page: one row per recipe you've used on this coffee, most recent first, each with Plan next
function coffeeSweetSpotHtml(cf) {
  if (!cf) return '';
  const groups = new Map();
  brewsFor(cf.id).filter(r => r.extraction).sort((a, b) => tsOf(b) - tsOf(a)).forEach(r => {
    const k = r.method + '|' + (r.recipeId || ''); if (!groups.has(k)) groups.set(k, r);
  });
  const rows = [];
  for (const last of groups.values()) {
    if (rows.length >= 4) break;
    const g = last.grinderId ? GRINDERS.find(x => x.id === last.grinderId) : null;
    const s = sweetSpotSuggestion(cf.id, last.method, last.recipeId || null, g); if (!s) continue;
    // Plan from the newest brew of this recipe (scored or not), so the plan starts where you are
    const newest = brewsFor(cf.id).filter(r => r.method === last.method && (r.recipeId || null) === (last.recipeId || null)).sort((a, b) => tsOf(b) - tsOf(a))[0] || last;
    rows.push(`<div class="css-row">
      <div class="css-main">
        <div class="css-title">${brewRecipeLabel(last)}</div>
        <div class="css-val"><b>${s.v}</b>${s.repeat ? ' <span>· last brew good, repeat it</span>' : s.side ? ` <span>· ${s.side}</span>` : ''}</div>
        ${s.repeat ? '' : s.conf}
      </div>
      <button type="button" class="btn-secondary css-plan" data-on-click="openPlanNext('${newest.id}')" aria-label="Plan next ${escHtml(last.method)} brew">⇢ Plan next</button>
    </div>`);
  }
  return rows.length ? `<div class="divider">Sweet spot</div><div class="ss-card css-card">${rows.join('')}</div>` : '';
}
function syncSweetUse() {   // the Use button turns into ✓ Set when the grind matches, and back if it's moved
  const box = document.querySelector('#brew-suggestion .bss'); if (!box || brewSweetTry === null) return;
  const cur = (document.getElementById('r-grind')?.value || '').trim(), set = cur !== '' && +cur === +brewSweetTry;
  const btn = box.querySelector('.bss-use'), done = box.querySelector('.bss-done');
  if (set && btn) btn.outerHTML = '<span class="bss-done">✓ Set</span>';
  else if (!set && done) done.outerHTML = `<button type="button" class="bss-use" data-on-click="useSweetSpot()">Use ${brewSweetTry}</button>`;
}
function useSweetSpot() {
  if (brewSweetTry === null) return;
  const el = document.getElementById('r-grind'); el.value = brewSweetTry;
  updateGrindMicrons(); try { syncBrewSliders(); } catch(e) {}
  showToast('Grind set to the sweet spot: ' + brewSweetTry);
}

let suggestionSuppressed = false, lastSuggestion = null;
function renderBrewSuggestion() {
  const el = document.getElementById('brew-suggestion'); brewSweetTry = null; brewSweetCoffee = null; if (!el) return;
  const editing = !!document.getElementById('r-edit-id')?.value;
  if (appSettings.suggestedStart !== false && !suggestionSuppressed && !editing && state.selectedCoffeeId && brewsFor(state.selectedCoffeeId).length) { el.innerHTML = brewSweetSpotHtml(); lastSuggestion = null; return; }
  if (appSettings.suggestedStart === false || suggestionSuppressed || editing || !state.selectedCoffeeId || brewsFor(state.selectedCoffeeId).length) { el.innerHTML = ''; lastSuggestion = null; return; }
  const method = state.selectedMethod;
  const cf = state.coffees.find(c => c.id === state.selectedCoffeeId);
  const s = computeSuggestion(state.selectedCoffeeId, method);
  const g = selectedGrinder();
  // Grind in the user's current grinder: same grinder as the source brew -> reuse the raw setting
  let grindText, setting = null;
  if (s.source === 'coffee' && s.grindRaw && (!g || s.grinderId === (g && g.id))) { setting = s.grindRaw; grindText = `Grind <b>${escHtml(s.grindRaw)}</b>${s.um ? ` (≈${s.um}µm)` : ''}`; }
  else if (g && s.um != null) { setting = micronsToSetting(g, s.um); grindText = `Grind <b>${setting}</b> on ${g.model} (≈${s.um}µm)`; }
  else if (s.um != null) grindText = `Grind ≈<b>${s.um}µm</b> (${grindWord(s.um)}) — pick a grinder for a setting`;
  else grindText = s.grindRaw ? `Grind <b>${escHtml(s.grindRaw)}</b>` : '';

  // Recipes are fixed. A recipe the user picked is always kept; otherwise we may propose one.
  // Only grind and water temperature are tuned to the coffee — never dose, water, ratio or step timings.
  const recipes = getAllRecipesForMethod(method);
  const chosen = state.selectedRecipeId ? recipes.find(x => x.id === state.selectedRecipeId) : null;
  const rec = chosen || (s.recipeId ? recipes.find(x => x.id === s.recipeId) : null);
  let temp = s.temp, reasons = s.reasons.slice();
  const base = METHOD_BASE[method] || METHOD_BASE.Other;
  if (rec && s.source !== 'coffee') {
    reasons[0] = `${method}: typical grind ≈${base.um}µm`;
    if (rec.temp && method !== 'Cold Brew') {
      const delta = ruleSuggestion(cf, method).temp - base.temp;
      temp = Math.min(100, Math.round(rec.temp + delta));
      reasons.push(`Temperature starts from the recipe's ${rec.temp}°C${delta ? `, ${delta > 0 ? '+' : ''}${delta}°C for this coffee` : ''}${rec.temp + delta > 100 ? ' (capped at 100°C)' : ''}`);
    }
  }
  const recRatio = rec ? (rec.ratio || (rec.dose && rec.water ? '1:' + (rec.water / rec.dose).toFixed(1) : '')) : '';
  const ratioText = rec ? recRatio : (s.ratio ? '1:' + (Math.round(s.ratio * 10) / 10) : '');
  lastSuggestion = { ...s, temp, setting, recipe: rec, recipeChosen: !!chosen };
  const label = s.source === 'coffee' ? 'Your best for this coffee' : 'Suggested start';
  const basis = s.source === 'coffee' ? 'Your best-rated brew of this coffee' : s.source === 'personal' ? 'Learned from your brews' : 'Based on general brewing guidance';
  const parts = [grindText, temp && method !== 'Cold Brew' ? `<b>${temp}°C</b>` : ''].filter(Boolean);
  el.innerHTML = `<div class="suggest-card">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
      <span class="suggest-label"><svg class="ico" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/></svg> ${label}</span>
      <button type="button" class="suggest-apply" data-on-click="applyBrewSuggestion()">Apply</button>
    </div>
    <div class="suggest-main">${parts.join(' · ')}${!rec && ratioText ? ` · <b>${ratioText}</b>` : ''}</div>
    ${rec ? `<div class="suggest-sub suggest-one">${chosen ? 'Your recipe' : 'Recipe'}: ${escHtml(rec.name)}${recRatio ? ' · ' + recRatio : ''}</div>` : ''}
    <details class="suggest-why"><summary>Why?</summary><div class="suggest-sub" style="margin:6px 0 2px">${basis}${rec ? ` · ${recipeScale(rec) ? 'recipe steps adjusted to your dose and water' : 'recipe dose, water and steps as written'}` : ''}</div><ul>${reasons.map(r => `<li>${r}</li>`).join('')}</ul>
      <div class="suggest-sub" style="margin-top:6px">A starting point, not a rule. Taste, then use Plan next to fine-tune.</div></details>
  </div>`;
}
function applyBrewSuggestion() {
  const s = lastSuggestion; if (!s) return;
  const method = state.selectedMethod;
  const sel = document.getElementById('r-recipe-select');
  // Fill in a proposed recipe only when none is chosen; never replace the user's recipe
  if (s.recipe && !s.recipeChosen && sel && !isEspressoMethod(method)) { sel.value = s.recipe.id; onRecipeChange(sel); }
  if (!s.recipe) {
    // No recipe: fill dose and water/yield from the suggested ratio
    const base = METHOD_BASE[method] || METHOD_BASE.Other;
    const doseEl = document.getElementById('r-dose'), yEl = document.getElementById('r-yield');
    if (!doseEl.value) doseEl.value = base.dose;
    if (s.ratio) yEl.value = Math.round(parseFloat(doseEl.value) * s.ratio);
  }
  if (s.setting != null && s.setting !== '') document.getElementById('r-grind').value = s.setting;
  if (s.temp && method !== 'Cold Brew') document.getElementById('r-temp').value = s.temp;
  updateGrindMicrons(); updateBrewLive();
  showToast(s.recipe ? 'Grind and temperature set' : 'Starting point applied');
}

// Grinder converter (grinder detail)
function updateGrinderConverter(gid) {
  const g = GRINDERS.find(x => x.id === gid); if (!g) return;
  const v = document.getElementById('conv-setting').value, out = document.getElementById('conv-out');
  const um = settingToMicrons(g, v);
  if (um == null) { out.innerHTML = ''; return; }
  const fav = state.favouriteGrinderId && state.favouriteGrinderId !== gid ? GRINDERS.find(x => x.id === state.favouriteGrinderId) : null;
  const fits = BREW_METHODS.filter(m => um >= m.min && um <= m.max && ['Espresso','Moka Pot','AeroPress','Pourover','French Press','Cold Brew'].includes(m.name)).map(m => m.name);
  out.innerHTML = `≈ <b>${um}µm</b> (${grindWord(um)})${fits.length ? ' · suits ' + fits.join(', ') : ''}` +
    (fav ? `<br>Same grind on your ${fav.model}: <b>${micronsToSetting(fav, um)}</b>` : '');
}

function planUmLine(d) {
  const g = d.from.grinderId ? GRINDERS.find(x => x.id === d.from.grinderId) : null;
  const a = settingToMicrons(g, d.grindBase), b = settingToMicrons(g, d.grind);
  return a != null ? `<div style="font-size:11px;color:var(--text-muted)">≈${a}${a !== b ? ' → ' + b : ''}µm</div>` : '';
}
function methodSettingsGuide(g) {
  const names = ['Espresso','Moka Pot','AeroPress','Pourover','French Press','Cold Brew'];
  const rows = BREW_METHODS.filter(m => names.includes(m.name) && g.min <= m.max && g.max >= m.min).map(m => {
    const a = micronsToSetting(g, Math.max(m.min, g.min)), b = micronsToSetting(g, Math.min(m.max, g.max));
    return `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--border)"><span>${m.name}</span><b>${a === b ? a : a + '–' + b}</b></div>`;
  });
  return rows.length ? `<div style="font-size:12px;color:var(--text);margin-top:12px"><div style="font-size:11px;letter-spacing:0.6px;text-transform:uppercase;color:var(--text-muted);margin-bottom:4px">Where to start on this grinder</div>${rows.join('')}</div>` : '';
}


function grinderRangeLabel(g) {
  if (g.stepless) return g.clickMin !== undefined ? `stepless dial ${g.clickMin}–${g.clickMax}` : 'stepless';
  return g.clickMin !== undefined ? `${g.clickMin}–${g.clickMax} clicks` : `${g.settings} settings`;
}
// Slider resolution: 0.1 on stepless grinders, the grinder's own click size on stepped ones
function planGrindStep(g, method, rawGrind) {
  const sc = grinderScale(g);
  if (!sc) return grindStep(rawGrind);
  if (sc.stepless) return 0.1;
  return sc.step || 1;
}
// One Finer/Coarser nudge in Plan next: the same change in particle size on every grinder, set against the
// Timemore Sculptor 078S: half a number for filter (≈28µm), a fifth of a number for espresso (≈11µm), where small
// changes matter more. Rounded to what the grinder can do, and never less than one step.
const NUDGE_REF_GRINDER = 'e29', NUDGE_REF_SETTINGS = 0.5, NUDGE_REF_SETTINGS_ESPRESSO = 0.2;
function nudgeMicrons(method) {
  const sc = grinderScale(GRINDERS.find(g => g.id === NUDGE_REF_GRINDER));
  const n = isEspressoMethod(method || '') ? NUDGE_REF_SETTINGS_ESPRESSO : NUDGE_REF_SETTINGS;
  return sc ? n * sc.per : n * 55.6;
}
function planGrindNudge(g, method, rawGrind) {
  const step = planGrindStep(g, method, rawGrind), sc = grinderScale(g);
  if (!sc || !(sc.per > 0)) return step;
  const n = Math.max(1, Math.round(nudgeMicrons(method) / sc.per / step));
  return roundTo(n * step, step);
}
// Slider range: roughly ±150µm around the last setting (at least ±10 steps), kept inside the grinder's range
function planGrindRange(d) {
  const g = d.from.grinderId ? GRINDERS.find(x => x.id === d.from.grinderId) : null;
  const sc = grinderScale(g), st = d.grindStepSize, base = d.grindBase;
  let w = Math.max(10 * st, sc ? 150 / sc.per : 10 * st);
  w = Math.ceil(w / st) * st;
  let lo = base - w, hi = base + w;
  if (sc) { lo = Math.max(lo, sc.s0); hi = Math.min(hi, sc.s1); }
  lo = Math.max(0, lo);
  return { lo: roundTo(Math.floor(lo / st) * st, st), hi: roundTo(Math.ceil(hi / st) * st, st) };
}
function planStepHint(d) {
  const g = d.from.grinderId ? GRINDERS.find(x => x.id === d.from.grinderId) : null;
  const sc = grinderScale(g); if (!sc || d.grindBase === null) return '';
  const um = Math.round(d.grindStepSize * sc.per);
  const n = d.grindNudge || d.grindStepSize, unit = v => sc.stepless ? '' : v === 1 ? ' click' : ' clicks';
  return `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">Finer / Coarser moves ${n}${unit(n)} (≈${Math.round(n * sc.per)}µm) · slider fine-tunes in ${g && g.snap ? g.snap.map(([x, y, st], i) => st + (i < g.snap.length - 1 ? ' to ' + y : '')).join(', then ') : d.grindStepSize + unit(d.grindStepSize) + ' (≈' + um + 'µm)'}</div>`;
}

function playEnter(el, cls) {
  if (!el || reduceMotion()) return;
  el.classList.remove('view-enter','slide-in-right','slide-in-left');
  void el.offsetWidth;                // restart the animation if it was already applied
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once:true });
}
let detailShownId = null;

// ==================== BREW TIMER ====================
// Uses wall-clock timestamps, so it stays accurate if the phone sleeps or the app is backgrounded.
let brewTimer = { startedAt:null, elapsed:0, tick:null, wakeLock:null };
function brewTimerSecs() { return Math.floor((brewTimer.elapsed + (brewTimer.startedAt ? Date.now()-brewTimer.startedAt : 0)) / 1000); }
function renderBrewTimer() {
  const d = document.getElementById('brew-timer-display'), t = document.getElementById('brew-timer-toggle'), rs = document.getElementById('brew-timer-reset');
  if (!d) return;
  const s = brewTimerSecs(); d.textContent = Math.floor(s/60) + ':' + String(s%60).padStart(2,'0');
  const running = !!brewTimer.startedAt;
  d.classList.toggle('running', running);
  t.textContent = running ? '■ Stop' : (s ? '▶ Resume' : '▶ Start brew');
  t.className = 'brew-timer-btn ' + (running ? 'stop' : 'start');
  rs.style.display = (!running && s) ? '' : 'none';
  const ex = document.getElementById('brew-timer-expand'); if (ex) ex.style.display = running ? '' : 'none';
  const card = document.querySelector('#modal-recipe .brew-timer'); if (card) card.hidden = !(running || s > 0);   // Start brew lives in the footer until a brew has begun
  renderStartBtn();
  try { brewSoundTick(); } catch(e) {}
  renderStepGuide();
  renderBrewMode();
  // Keeping the screen awake is only useful for a normal brew: let it sleep again after 20 minutes
  if (running && s >= WAKE_LOCK_MAX_SECS && brewTimer.wakeLock) { try { brewTimer.wakeLock.release(); } catch(e) {} brewTimer.wakeLock = null; }
  renderTimerPill();
}
const WAKE_LOCK_MAX_SECS = 20 * 60;
// A running timer stays visible on every screen while Log Brew is closed
function renderTimerPill() {
  const pill = document.getElementById('timer-pill'); if (!pill) return;
  const running = !!brewTimer.startedAt, sheetOpen = document.getElementById('modal-recipe')?.classList.contains('open');
  const show = running && !sheetOpen;
  pill.hidden = !show;
  if (show) { const s = brewTimerSecs(); pill.querySelector('.tp-time').textContent = Math.floor(s/60) + ':' + String(s%60).padStart(2,'0'); }
}
function reopenBrewSheet() { openModal('modal-recipe'); renderTimerPill(); if (brewTimer.startedAt) openBrewMode(); }
// ---- Brew sounds (optional): a rising "go" when the timer starts, beeps at 3, 2, 1 seconds before each step and a chime as it starts ----
// Made with Web Audio (no sound files). Phones only allow audio after a tap, so it's unlocked when you press Start brew.
let brewAudio = null, brewSoundState = { idx: null, beeped: -1 };
const brewSoundOn = () => appSettings.brewSound === true;
function unlockBrewAudio() {
  if (!brewSoundOn()) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    if (!brewAudio) brewAudio = new AC();
    if (brewAudio.state === 'suspended') brewAudio.resume();
  } catch(e) {}
}
function brewTone(freq, start, dur, vol) {
  const ctx = brewAudio, o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + start;
  o.type = 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur + 0.03);
}
function playBrewSound(kind) {
  if (!brewSoundOn() || !brewAudio) return;
  const play = () => { try {
    if (kind === 'beep') brewTone(880, 0, 0.12, 0.25);
    else if (kind === 'start') { brewTone(523, 0, 0.16, 0.28); brewTone(659, 0.11, 0.16, 0.28); brewTone(1047, 0.22, 0.55, 0.3); }   // rising three-note "go": the brew has started
    else if (kind === 'resume') brewTone(988, 0, 0.18, 0.25);   // one short note: timer running again
    else { brewTone(784, 0, 0.35, 0.3); brewTone(1175, 0.14, 0.5, 0.28); }   // two-note chime: a new step
  } catch(e) {} };
  if (brewAudio.state === 'running') play();
  else if (kind === 'start' || kind === 'resume') brewAudio.resume().then(() => { if (brewAudio.state === 'running') play(); }).catch(() => {});   // the tap on Start has only just unlocked audio
}
// Called on every timer tick while brewing, whether brew mode is open or minimised
function brewSoundTick() {
  if (!brewSoundOn() || !brewTimer.startedAt) { brewSoundState = { idx: null, beeped: -1 }; return; }
  const steps = timedSteps(); if (steps.length < 2) return;
  const rec = state.selectedRecipeId ? getAllRecipesForMethod(state.selectedMethod).find(x => x.id === state.selectedRecipeId) : null;
  const fin = recipeFinishSecs(rec, steps); if (fin) steps.push({ at: fin, text: 'Finish' });   // the finish gets the same countdown and chime
  const s = brewTimerSecs(); let idx = -1; steps.forEach((st, i) => { if (s >= st.at) idx = i; });
  if (brewSoundState.idx === null) { brewSoundState = { idx, beeped: -1 }; return; }        // no sound for the step you start on
  if (idx !== brewSoundState.idx) { brewSoundState = { idx, beeped: -1 }; if (idx > 0) playBrewSound('chime'); return; }
  const next = steps[idx + 1]; if (!next) return;
  const left = next.at - s;
  if (left >= 1 && left <= 3 && brewSoundState.beeped !== left) { brewSoundState.beeped = left; playBrewSound('beep'); }
}
function toggleBrewSound() {
  appSettings.brewSound = !brewSoundOn(); saveSettings(); syncSuggestedStartSwitch();
  if (brewSoundOn()) { unlockBrewAudio(); setTimeout(() => playBrewSound('chime'), 60); showToast('Brew sounds on: a "go" as the timer starts, beeps at 3, 2, 1 before each step, then a chime'); }
}
async function toggleBrewTimer() {
  if (brewTimer.startedAt) { stopBrewTimer(); return; }
  unlockBrewAudio(); brewSoundState = { idx: null, beeped: -1 };
  playBrewSound(brewTimer.elapsed > 0 ? 'resume' : 'start');
  brewTimer.startedAt = Date.now();
  clearInterval(brewTimer.tick);
  brewTimer.tick = setInterval(renderBrewTimer, 250);
  if (navigator.vibrate) navigator.vibrate(20);
  openBrewMode();
  renderBrewTimer();
  try { if (navigator.wakeLock) brewTimer.wakeLock = await navigator.wakeLock.request('screen'); } catch(e) {}
  if (!brewTimer.startedAt && brewTimer.wakeLock) { try { brewTimer.wakeLock.release(); } catch(e) {} brewTimer.wakeLock = null; }   // stopped while the lock was being granted
}
function stopBrewTimer() {
  if (brewTimer.startedAt) { brewTimer.elapsed += Date.now() - brewTimer.startedAt; brewTimer.startedAt = null; }
  clearInterval(brewTimer.tick); brewTimer.tick = null;
  try { brewTimer.wakeLock && brewTimer.wakeLock.release(); } catch(e) {} brewTimer.wakeLock = null;
  const s = brewTimerSecs();
  if (s > 0) { ['r-time','r-time-mins','r-time-secs'].forEach(i => { const el=document.getElementById(i); if (el) el.value=''; }); setTimeFields(s); }
  if (navigator.vibrate) navigator.vibrate([20,60,20]);
  renderBrewTimer();
}
function resetBrewTimer() {
  clearInterval(brewTimer.tick);
  try { brewTimer.wakeLock && brewTimer.wakeLock.release(); } catch(e) {}
  brewTimer = { startedAt:null, elapsed:0, tick:null, wakeLock:null };
  lastGuideIdx = -1;
  closeBrewMode();
  renderBrewTimer();
}

// ---- Full-screen brew mode: big clock, current step, whole recipe as a timeline ----
let brewModeIdx = null;
const brewModeEl = () => document.getElementById('brew-mode');
const brewModeOpen = () => !!brewModeEl()?.classList.contains('open');
function openBrewMode() {
  const el = brewModeEl(); if (!el || brewModeOpen()) return;
  el.hidden = false; el.classList.add('open'); brewModeIdx = null;
  try { a11yOpened('brew-mode'); } catch(e) {}
  renderBrewMode();
}
function closeBrewMode() {
  const el = brewModeEl(); if (!el || !brewModeOpen()) return;
  el.classList.remove('open');
  try { a11yClosed('brew-mode'); } catch(e) {}
  el.hidden = true;
}
function minimiseBrewMode() { closeBrewMode(); }
function brewModeReady() { return !brewTimer.startedAt && brewTimerSecs() === 0; }
// The brew window's two buttons: Back / Start brew before the timer starts, Cancel / Stop while it runs
function bmPrimary() { if (brewModeReady()) toggleBrewTimer(); else stopBrewFromMode(); }
function bmSecondary() { if (brewModeReady()) closeBrewMode(); else confirmCancelBrew(); }
function stopBrewFromMode() {  // → How was it?
  stopBrewTimer(); closeBrewMode();
  if (scoreLaterOn() && !document.getElementById('r-edit-id')?.value) openBrewDone();
  else setBrewPage('taste');
}
function confirmCancelBrew() {
  confirmAction({ title:'Cancel this brew?', text:"The timer will reset to 0:00. Everything else you've entered stays as it is.",
    button:'Yes, cancel brew', cancel:'Keep brewing', onYes() { resetBrewTimer(); showToast('Brew cancelled'); } });
}
// "James Hoffmann — Ultimate AeroPress" → title "Ultimate AeroPress", by "James Hoffmann"
function recipeTitleParts(rec) {
  if (!rec) return { title: state.selectedMethod || '', by: '' };
  const name = String(rec.name || ''), m = name.match(/^(.+?)\s+[—–-]\s+(.+)$/);
  if (m) return { title: m[2], by: rec.author || m[1] };
  return { title: name, by: rec.author && !name.includes(rec.author) ? rec.author : '' };
}
// When a recipe should be finished (seconds): its total time, or the last step's own duration ("press over 30 seconds")
function recipeFinishSecs(rec, steps) {
  const last = steps[steps.length - 1]; if (!last) return null;
  const tt = rec && /^(\d{1,2}):(\d{2})$/.exec(String(rec.totalTime || ''));
  if (tt) { const t = +tt[1] * 60 + +tt[2]; if (t > last.at) return t; }
  const txt = last.text.toLowerCase();
  let m = txt.match(/(\d+)\s*[–-]\s*(\d+)\s*(?:s|sec|secs|seconds)\b/); if (m) return last.at + +m[2];
  m = txt.match(/over\s+(?:about\s+|~)?(\d+)\s*(?:s|sec|secs|seconds)\b/); if (m) return last.at + +m[1];
  m = txt.match(/over\s+(?:about\s+|~)?(\d+)\s*(?:min|mins|minutes)\b/); if (m) return last.at + 60 * +m[1];
  return null;
}
// Fit the step list: spread evenly if everything fits, otherwise scroll so the step just finished is at the top
// (then the current one), with faded edges to show there's more
function layoutBrewSteps(smooth) {
  const list = document.getElementById('bm-steps'); if (!list || !list.classList.contains('bm-steps')) return;
  const lis = [...list.children]; if (!lis.length) return;
  const content = lis.reduce((s, x) => s + x.offsetHeight, 0) + 16 * (lis.length - 1);
  const fits = content <= list.clientHeight - 6;
  list.classList.toggle('even', fits); list.classList.toggle('over', !fits);
  if (fits) { list.scrollTop = 0; return; }
  const cur = list.querySelector('li.now') || list.querySelector('li.next') || lis[0];
  // Start the list at the step just done if the current and next steps still fit below it; else at the current step;
  // on very small screens at the next step (the current one is already shown in large text above the list)
  const prev = cur.classList.contains('now') ? cur.previousElementSibling : null, nxt = cur.classList.contains('now') ? cur.nextElementSibling : null;
  const end = (nxt || cur).offsetTop + (nxt || cur).offsetHeight, fit = e => end - e.offsetTop + 16 <= list.clientHeight;
  const anchor = prev && fit(prev) ? prev : fit(cur) ? cur : (nxt || cur);
  const top = Math.max(0, anchor.offsetTop - 8);
  try { list.scrollTo({ top, behavior: smooth && !reduceMotion() ? 'smooth' : 'auto' }); } catch(e) { list.scrollTop = top; }
}
window.addEventListener('resize', () => { try { if (brewModeOpen()) layoutBrewSteps(false); } catch(e) {} });
function renderBrewMode() {
  if (!brewModeOpen()) return;
  const $ = id => document.getElementById(id), fmt = n => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
  const set = (id, t) => { const e = $(id); if (e && e.textContent !== t) e.textContent = t; };
  const s = brewTimerSecs();
  set('bm-clock', fmt(s)); $('bm-clock').classList.toggle('long', s >= 600);
  const cf = state.coffees.find(c => c.id === state.selectedCoffeeId);
  const rec = state.selectedRecipeId ? getAllRecipesForMethod(state.selectedMethod).find(x => x.id === state.selectedRecipeId) : null;
  set('bm-coffee', cf ? cf.name : 'Brewing');
  // Recipe name first (not cut off), author underneath in smaller text
  const rn = recipeTitleParts(rec), key = rn.title + '|' + rn.by;
  const re = $('bm-recipe'); if (re && re.dataset.k !== key) { re.dataset.k = key; re.innerHTML = `<span class="rn">${escHtml(rn.title)}</span>${rn.by ? `<span class="ra">${escHtml(rn.by)}</span>` : ''}`; }
  const v = id => ($(id)?.value || '').trim(), isEsp = isEspressoMethod(state.selectedMethod || 'Espresso');
  set('bm-meta', [v('r-dose') && v('r-dose') + 'g', v('r-yield') && v('r-yield') + (isEsp ? 'g out' : 'ml'), v('r-temp') && v('r-temp') + '°C', v('r-grind') && 'grind ' + v('r-grind')].filter(Boolean).join(' · '));
  const steps = timedSteps(), guide = $('bm-guide'), list = $('bm-steps'), stop = $('bm-stop');
  // Ready: opened from Dial in with Next ›, the recipe is on screen and the timer waits for Start brew
  const ready = brewModeReady();
  $('brew-mode').classList.toggle('ready', ready);
  stop.classList.toggle('start', ready);
  set('bm-cancel', ready ? '‹ Back' : 'Cancel');
  const mn = document.querySelector('#brew-mode .bm-min'); if (mn) mn.hidden = ready;
  if (steps.length < 2) {            // no timed recipe: just the clock
    guide.style.display = 'none'; list.innerHTML = ''; list.className = 'bm-spacer'; brewModeIdx = null;
    stop.classList.remove('final'); set('bm-stop', ready ? '▶ Start brew' : '■ Stop'); return;
  }
  guide.style.display = ''; if (!list.classList.contains('bm-steps')) list.className = 'bm-steps';   // keep the layout classes between ticks
  if (ready) {
    const fmtT = recipeFinishSecs(rec, steps);
    if (brewModeIdx !== 'ready') {
      const first = brewModeIdx === null; brewModeIdx = 'ready';
      set('bm-now', steps[0].text);
      list.innerHTML = steps.map((st, i) => `<li class="${i === 0 ? 'next' : ''}"><b>${fmt(st.at)}</b><span>${escHtml(st.text)}</span></li>`).join('');
      layoutBrewSteps(!first);
    }
    set('bm-now-label', `First · step 1 of ${steps.length}`);
    $('bm-bar').style.width = '0%';
    set('bm-next-at', 'Ready when you are');
    set('bm-next-in', fmtT ? fmt(fmtT) + ' total' : steps.length + ' steps');
    $('bm-next-at').classList.remove('fin'); guide.classList.remove('soon'); document.querySelector('.bm-next')?.classList.remove('soon');
    stop.classList.remove('final'); set('bm-stop', '▶ Start brew');
    return;
  }
  let idx = -1; steps.forEach((st, i) => { if (s >= st.at) idx = i; });
  const cur = steps[idx], next = steps[idx + 1];
  if (idx !== brewModeIdx) {
    const first = brewModeIdx === null;
    brewModeIdx = idx;
    set('bm-now', cur ? cur.text : 'Get ready…');
    list.innerHTML = steps.map((st, i) => `<li class="${i < idx ? 'done' : i === idx ? 'now' : i === idx + 1 ? 'next' : ''}"><b>${fmt(st.at)}</b><span>${i < idx ? '✓ ' : i === idx ? '● ' : ''}${escHtml(st.text)}</span></li>`).join('');
    layoutBrewSteps(!first);      // when the list has to scroll, start it at the next step: the current one is already shown large above
    if (!first && !reduceMotion()) { guide.classList.remove('bm-pulse'); void guide.offsetWidth; guide.classList.add('bm-pulse'); }
  }
  set('bm-now-label', cur ? `Now · step ${idx + 1} of ${steps.length}` : 'Starting');
  const from = cur ? cur.at : 0;
  // On the last step, count down to when the recipe should finish (if it says), instead of counting up
  const fin = !next ? recipeFinishSecs(rec, steps) : null;
  const target = next ? next.at : fin;
  $('bm-bar').style.width = (target ? Math.min(100, Math.max(0, (s - from) / Math.max(1, target - from) * 100)) : 100) + '%';
  set('bm-next-at', next ? 'Next at ' + fmt(next.at) : fin ? 'Finish by about ' + fmt(fin) : 'Last step');
  set('bm-next-in', next ? 'in ' + fmt(Math.max(0, next.at - s)) : fin ? (s < fin ? 'in ' + fmt(fin - s) : '+' + fmt(s - fin) + ' over') : '+' + fmt(Math.max(0, s - from)));
  $('bm-next-at').classList.toggle('fin', !next && !!fin);
  // Get ready: the last 5 seconds before the next step (or the finish) glow sage
  const soon = !!target && target - s > 0 && target - s <= 5 && !!brewTimer.startedAt;
  guide.classList.toggle('soon', soon); document.querySelector('.bm-next')?.classList.toggle('soon', soon);
  stop.classList.toggle('final', !next); set('bm-stop', next ? '■ Stop' : '■ Stop & save time');
}
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  renderBrewTimer();
  // Wake locks are released when the app is hidden; re-acquire if still brewing
  if (brewTimer.startedAt && navigator.wakeLock && brewTimerSecs() < WAKE_LOCK_MAX_SECS) { try { brewTimer.wakeLock = await navigator.wakeLock.request('screen'); } catch(e) {} }
});

// ==================== LOG BREW: THREE SCREENS ====================
// 1 · Choose (coffee, grinder, method, recipe) → 2 · Dial in (numbers; Start brew) → brew mode → 3 · How was it? (scores; Save)
let brewPage = 'choose';
const BREW_PAGES = ['choose', 'dial', 'taste'];
const BREW_PAGE_LABELS = { choose: 'Step 1 of 3 · Choose', dial: 'Step 2 of 3 · Dial in', taste: 'Step 3 of 3 · How was it?' };
function setBrewPage(p) {
  if (p === 'setup') p = 'dial';          // older name for the numbers screen
  brewPage = BREW_PAGES.includes(p) ? p : 'choose';
  const $ = id => document.getElementById(id); if (!$('r-setup')) return;
  const i = BREW_PAGES.indexOf(brewPage);
  $('r-setup').hidden = brewPage === 'taste';
  $('r-choose').hidden = brewPage !== 'choose'; $('r-dial').hidden = brewPage !== 'dial'; $('r-taste-page').hidden = brewPage !== 'taste';
  $('r-foot-choose').hidden = brewPage !== 'choose'; $('r-foot-setup').hidden = brewPage !== 'dial'; $('r-foot-taste').hidden = brewPage !== 'taste';
  $('r-back-setup').hidden = brewPage === 'choose' || isScoreOnly();
  $('r-step-label').textContent = BREW_PAGE_LABELS[brewPage];
  document.getElementById('modal-recipe').dataset.page = brewPage;
  [...$('r-prog').children].forEach((b, k) => b.classList.toggle('on', k <= i));
  $('r-summary').hidden = brewPage !== 'taste';
  if (brewPage === 'taste') { renderBrewSummary(); try { renderDropsReminder(); } catch(e) {} }
  if (brewPage === 'choose') { try { renderWaterPicker(); } catch(e) {} }
  if (brewPage === 'dial') { renderDialSummary(); setTimeout(() => { try { syncBrewSliders(); } catch(e) {} }, 0); }
  renderStartBtn();
  const ae = document.activeElement, pg = ae && ae.closest && ae.closest('[data-brew-page]');
  if (pg && pg.hidden) ae.blur();       // don't leave focus in a screen that's just been put away
  const m = document.querySelector('#modal-recipe .modal'); if (m) m.scrollTop = 0;
}
function brewPageBack() { setBrewPage(brewPage === 'taste' ? 'dial' : 'choose'); }
function renderDialSummary() {
  const el = document.getElementById('r-dial-summary'); if (!el) return;
  const cf = state.coffees.find(c => c.id === state.selectedCoffeeId), g = selectedGrinder();
  const rec = state.selectedRecipeId ? getAllRecipesForMethod(state.selectedMethod).find(x => x.id === state.selectedRecipeId) : null;
  el.innerHTML = [cf && cf.name, g ? g.model : '', rec ? rec.name.split('—').pop().trim() : state.selectedMethod].filter(Boolean).map(b => `<span title="${escHtml(b)}">${escHtml(b)}</span>`).join('');
}
function renderBrewSummary() {
  const v = id => (document.getElementById(id)?.value || '').trim();
  const cf = state.coffees.find(c => c.id === state.selectedCoffeeId), isEsp = isEspressoMethod(state.selectedMethod || 'Espresso');
  const rec = state.selectedRecipeId ? getAllRecipesForMethod(state.selectedMethod).find(x => x.id === state.selectedRecipeId) : null;
  const t = getBrewTimeSecs();
  const bits = [cf && cf.name, rec ? rec.name.split('—').pop().trim() : state.selectedMethod, v('r-grind') && 'Grind ' + v('r-grind'),
    v('r-dose') && (v('r-dose') + 'g' + (v('r-yield') ? ' → ' + v('r-yield') + (isEsp ? 'g' : 'ml') : '')), v('r-temp') && v('r-temp') + '°C', t && formatBrewTime(t, state.selectedMethod)].filter(x => x && x !== '—');
  document.getElementById('r-summary').innerHTML = bits.map(b => `<span>${escHtml(b)}</span>`).join('');
}
function renderStartBtn() {
  const b = document.getElementById('r-start-btn'), skip = document.getElementById('r-skip-btn'); if (!b) return;
  const editing = !!document.getElementById('r-edit-id')?.value, running = !!brewTimer.startedAt, s = brewTimerSecs();
  const label = editing || (s > 0 && !running) || !running ? 'Next ›' : 'Back to the timer';
  if (b.textContent !== label) b.textContent = label;
  if (skip) { skip.hidden = editing || (s > 0 && !running); skip.textContent = running ? 'Next ›' : 'Skip timer'; }
}
function startOrNext() {
  const editing = !!document.getElementById('r-edit-id')?.value, running = !!brewTimer.startedAt, s = brewTimerSecs();
  if (editing || (s > 0 && !running)) setBrewPage('taste');
  else openBrewMode();      // running: back to the timer; not started: the brew window opens ready, with Start brew
}
// Coffee and grinder lists show only the current choice; tapping it opens the full list, picking one closes it again
function compactSelector(el) {
  el.classList.add('compact');
  el.onclick = e => {
    if (!e.target.closest('.coffee-selector-item')) return;
    if (el.classList.contains('compact')) el.classList.remove('compact');
    else { el.classList.add('compact'); el.scrollTop = 0; }
  };
}

// ==================== SCORE LATER ====================
// A brew can be saved straight after brewing and scored once it has cooled. The Overview card is the dependable
// prompt; the notification is best-effort (there is no server, so it only fires while the app is still alive).
const scoreLaterOn = () => appSettings.scoreLaterPrompt !== false;
const remindMins = () => [5, 10, 15].includes(appSettings.scoreRemindMins) ? appSettings.scoreRemindMins : 10;
const awaitingBrews = () => state.recipes.filter(r => r.awaitingScore);
const isScoreOnly = () => !!document.getElementById('modal-recipe')?.classList.contains('score-only');
function toggleScoreLater() { appSettings.scoreLaterPrompt = !scoreLaterOn(); saveSettings(); syncSuggestedStartSwitch(); }
function setScoreOnly(on) {
  const m = document.getElementById('modal-recipe'); if (!m) return;
  m.classList.toggle('score-only', !!on);
  const sb = document.getElementById('r-save-btn'); if (sb) sb.textContent = on ? 'Save score' : 'Save brew';
  const lb = document.getElementById('r-later-btn'); if (lb) lb.style.display = (!on && scoreLaterOn()) ? '' : 'none';
  if (on) setBrewPage('taste');
  if (!on) { const sub = document.getElementById('r-modal-sub'); if (sub) sub.textContent = 'Dialling in a recipe'; }
}
function brewLine(r) {
  const isEsp = isEspressoMethod(r.method || 'Espresso');
  return [r.grind && 'Grind ' + r.grind, r.dose && r.yield ? `${r.dose}g → ${r.yield}${isEsp ? 'g' : 'ml'}` : r.dose ? r.dose + 'g' : '', r.temp && r.temp + '°C', r.time && formatBrewTime(r.time, r.method)].filter(x => x && x !== '—').join(' · ');
}
function agoText(iso) {
  const t = Date.parse(iso); if (isNaN(t)) return '';
  const m = Math.floor((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.floor(m / 60) + ' h ago' : fmtDate(iso);
}
function setRemindMins(n) {
  appSettings.scoreRemindMins = n; saveSettings();
  document.querySelectorAll('#bd-chips button').forEach(b => { const on = +b.dataset.mins === remindMins(); b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
}
function openBrewDone() {
  const v = id => (document.getElementById(id)?.value || '').trim();
  const cf = state.coffees.find(c => c.id === state.selectedCoffeeId), g = selectedGrinder();
  const draft = { method: state.selectedMethod, grind: v('r-grind'), dose: v('r-dose'), yield: v('r-yield'), temp: v('r-temp'), time: getBrewTimeSecs() };
  const isEsp = isEspressoMethod(draft.method || 'Espresso');
  document.getElementById('bd-sub').textContent = [cf && cf.name, draft.method].filter(Boolean).join(' · ');
  const rows = [
    draft.grind && `Grind <b>${escHtml(draft.grind)}</b>${g ? ` <span>${escHtml(g.brand + ' ' + g.model)}</span>` : ''}`,
    draft.dose && `${escHtml(draft.dose)}g${draft.yield ? ' → ' + escHtml(draft.yield) + (isEsp ? 'g' : 'ml') : ''}`,
    [draft.temp && escHtml(draft.temp) + '°C', draft.time && `<b>${escHtml(formatBrewTime(draft.time, draft.method))}</b>`].filter(Boolean).join(' · '),
  ].filter(Boolean);
  document.getElementById('bd-summary').innerHTML = rows.map(x => `<div>${x}</div>`).join('') || '<div><span>No recipe details entered yet</span></div>';
  setRemindMins(remindMins());
  try { renderDropsReminder(); } catch(e) {}
  openModal('modal-brew-done');
}
function brewDoneNow() { closeModal('modal-brew-done'); setBrewPage('taste'); }
function brewDoneLater() { closeModal('modal-brew-done'); saveBrewForLater(); }
function saveBrewForLater() {
  // Asked on the tap itself, which is the only moment a phone allows the question
  try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); } catch(e) {}
  saveRecipe({ later: remindMins() });
}
function scoreBrew(id) {
  const r = state.recipes.find(x => x.id === id); if (!r) return;
  document.querySelectorAll('.modal-overlay.open').forEach(m => { if (m.id !== 'modal-recipe') closeModal(m.id); });
  fillBrewModal(r, { editId: id, title: 'Score brew', keepResult: true });
  if (document.getElementById('r-edit-id')?.value !== id) return;      // the sheet didn't open
  setScoreOnly(true);
  const cf = state.coffees.find(c => c.id === r.coffeeId), t = new Date(r.createdAt);
  const when = isNaN(t) ? '' : t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  document.getElementById('r-modal-sub').textContent = [cf && cf.name, when, brewLine(r)].filter(Boolean).join(' · ');
  document.querySelector('#modal-recipe .modal').scrollTop = 0;
}
function leaveUnscored(id) {
  const r = state.recipes.find(x => x.id === id); if (!r) return;
  delete r.awaitingScore; delete r.scoreRemindAt; delete r.scoreNotified;
  save(); scheduleScoreReminders(); rerenderCurrentView(); showToast('Left unscored — you can still edit it later');
}
function renderScorePending() {
  const el = document.getElementById('score-pending'); if (!el) return;
  const list = awaitingBrews();
  el.innerHTML = list.slice(0, 3).map(r => {
    const cf = state.coffees.find(c => c.id === r.coffeeId);
    return `<div class="score-card"><div class="score-card-top"><div class="score-card-label">Awaiting score${agoText(r.createdAt) ? ' · ' + agoText(r.createdAt) : ''}</div><button type="button" class="score-card-x" aria-label="Leave this brew unscored" data-on-click="leaveUnscored('${r.id}')">✕</button></div>
      <div class="score-card-name">${escHtml(cf ? cf.name : 'Unknown coffee')}</div>
      <div class="score-card-sub">${escHtml([r.method, brewLine(r)].filter(Boolean).join(' · '))}</div>
      <button type="button" class="btn-primary" data-on-click="scoreBrew('${r.id}')">Score this brew</button></div>`;
  }).join('') + (list.length > 3 ? `<div class="score-card-sub" style="margin:-6px 0 14px">+${list.length - 3} more awaiting a score in your brew log</div>` : '');
  try { if (list.length) navigator.setAppBadge && navigator.setAppBadge(list.length); else navigator.clearAppBadge && navigator.clearAppBadge(); } catch(e) {}
}
let scoreTimers = [];
function scheduleScoreReminders() {
  scoreTimers.forEach(clearTimeout); scoreTimers = [];
  awaitingBrews().forEach(r => {
    if (r.scoreNotified) return;
    const due = Date.parse(r.scoreRemindAt); if (isNaN(due)) return;
    scoreTimers.push(setTimeout(() => fireScoreReminder(r.id), Math.min(Math.max(0, due - Date.now()), 6 * 3600 * 1000)));
  });
}
function fireScoreReminder(id) {
  const r = state.recipes.find(x => x.id === id); if (!r || !r.awaitingScore || r.scoreNotified) return;
  if (Date.parse(r.scoreRemindAt) > Date.now() + 1000) { scheduleScoreReminders(); return; }
  r.scoreNotified = true; save();
  const cf = state.coffees.find(c => c.id === r.coffeeId), name = cf ? cf.name : 'your brew';
  try { renderScorePending(); } catch(e) {}
  if (document.visibilityState === 'visible') {
    if (navigator.vibrate) navigator.vibrate([30, 80, 30]);
    if (!isScoreOnly()) showToast(`How was the ${name}? Score it from Overview`);
  } else notifyScore(r, name);
}
async function notifyScore(r, name) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const t = new Date(r.createdAt), when = isNaN(t) ? '' : t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' ';
    const title = `How was the ${name}?`, o = { body: `Tap to score your ${when}brew.`, tag: 'score-' + r.id, data: { id: r.id }, icon: 'icon-any-192.png', badge: 'icon-any-192.png' };
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg && reg.showNotification) await reg.showNotification(title, o);
    else { const n = new Notification(title, o); n.onclick = () => { window.focus(); scoreBrew(r.id); n.close(); }; }
  } catch(e) {}
}
// Tapping the notification opens the score sheet
function scoreFromLink() {
  try {
    const id = new URLSearchParams(location.search).get('score'); if (!id) return;
    history.replaceState(history.state, '', location.pathname);
    if (SAFE_ID.test(id) && state.recipes.some(x => x.id === id && x.awaitingScore)) scoreBrew(id);
  } catch(e) {}
}
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', e => {
  const d = e.data; if (d && d.type === 'score' && typeof d.id === 'string' && SAFE_ID.test(d.id)) scoreBrew(d.id);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) { scheduleScoreReminders(); try { renderScorePending(); } catch(e) {} } });

// ==================== PLAN NEXT BREW ====================
let planDraft = null;
function numOrNull(v) { const n = parseFloat(v); return (v===''||v===null||v===undefined||isNaN(n)) ? null : n; }
function grindStep(v) { const s = String(v||''); return s.includes('.') ? (s.split('.')[1].length >= 2 ? 0.05 : 0.1) : 1; }
function roundTo(v, step) { const d = step < 1 ? String(step).split('.')[1].length : 0; return parseFloat(v.toFixed(d)); }
// ==================== SWEET SPOT ====================
// Where this coffee's sweet spot probably is, for one method, from every brew of it with a result.
// Each result is an uncertain clue about the sweet spot's position: under means the grind was coarser than it,
// over means finer, good means close. "Slightly" and "very" say how far, "Not sure" makes a clue count half.
// Hotter water extracts more, so 1°C counts as about 15µm finer (fitted to real brews; a rough figure).
// Longer contact time extracts more too. Contact time belongs to the recipe, not the brew: it is the recipe's planned
// steep (the time its steps say to press or release), never the timer reading, which follows the grind (finer presses
// slower). So it only matters when recipes are compared: each recipe gets its own sweet spot once it has two brews with
// a result; until then its brews are pooled with the method's other recipes, allowing for each recipe's contact time.
// Each doubling of contact time counts as about 50µm finer, until your own brews say otherwise (contactK).
// Ratio belongs to the recipe too: more water per gram extracts more, so each doubling of the ratio counts as about
// 60µm finer (a starting estimate; it barely matters between recipes with similar ratios).
// Runs on the phone; tested against a real brew history in v3.65.
const SS = { K: 15, KC: 50, KR: 60, W: 50, SIG: 40, PRIOR_SD: 150, VERY: 3 };   // K, W, SIG: best fit on a real 80-brew history
function ssPhi(z) {   // standard normal CDF
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}
function brewUm(r) {
  if (numOrNull(r.grindUm) !== null) return +r.grindUm;
  const g = r.grinderId ? GRINDERS.find(x => x.id === r.grinderId) : null;
  return g ? settingToMicrons(g, r.grind) : null;
}
function ssLik(label, grade, d) {   // d = how much coarser than the sweet spot (µm, temperature-adjusted)
  const { W, SIG, VERY } = SS;
  const pu = ssPhi((d - W) / SIG), po = ssPhi((-d - W) / SIG);
  if (label === 'good') return Math.max(1e-6, 1 - pu - po);
  if (label === 'under') return Math.max(1e-6, grade === 'slight' ? pu - ssPhi((d - VERY * W) / SIG) : grade === 'very' ? ssPhi((d - VERY * W) / SIG) : pu);
  return Math.max(1e-6, grade === 'slight' ? po - ssPhi((-d - VERY * W) / SIG) : grade === 'very' ? ssPhi((-d - VERY * W) / SIG) : po);
}
// tRef: the temperature the answer is given for (the last brew's). Returns null with fewer than 2 brews with a result.
// recipeId: the recipe planned (own sweet spot once it has 2 brews); timeRef: its contact time in seconds
function sweetSpot(coffeeId, method, tRef, recipeId, timeRef) {
  const all = brewsFor(coffeeId).filter(r => r.method === method && r.extraction && brewUm(r) !== null);
  const mine = all.filter(r => (r.recipeId || null) === (recipeId === undefined ? (r.recipeId || null) : (recipeId || null)));
  const pooled = mine.length < 2;
  const use = pooled ? all : mine;
  const conflicts = conflictGroups(coffeeId, method), conflicted = new Set(conflicts.flat().map(r => r.id));
  const tc = plannedContactSecs(method, recipeId) || numOrNull(timeRef), rr = plannedRatio(method, recipeId);
  const kc = pooled ? contactK().k : 0;
  const pts = use.map(r => { const um = brewUm(r);
    const t = numOrNull(r.temp), c = pooled ? plannedContactSecs(method, r.recipeId || null) : null, q = pooled ? plannedRatio(method, r.recipeId || null) : null;
    const x = um - (t !== null && tRef !== null ? SS.K * (t - tRef) : 0) - (pooled && c > 0 && tc > 0 ? kc * Math.log2(c / tc) : 0)
      - (pooled && q > 0 && rr > 0 ? SS.KR * Math.log2(q / rr) : 0);
    return { r, um, x, ex: r.extraction, grade: r.extGrade, w: (r.extUnsure ? 0.5 : 1) * (conflicted.has(r.id) ? 0.5 : 1) }; });
  if (pts.length < 2) return null;
  const otherRecipes = pooled && new Set(use.map(r => r.recipeId || null)).size > 1;
  // Starting guess: this method's good brews of other coffees, else the general rule for this coffee
  const others = state.recipes.filter(r => r.method === method && r.coffeeId !== coffeeId && r.extraction === 'good').map(brewUm).filter(v => v !== null);
  const cf = state.coffees.find(c => c.id === coffeeId);
  const mu0 = others.length ? others.reduce((a, b) => a + b, 0) / others.length : ruleSuggestion(cf, method).um;
  const xs = pts.map(p => p.x), lo = Math.min(mu0, ...xs) - 300, hi = Math.max(mu0, ...xs) + 300;
  const grid = [], lp = [];
  for (let s = lo; s <= hi; s += 2) {
    let l = -0.5 * ((s - mu0) / SS.PRIOR_SD) ** 2;
    for (const p of pts) l += p.w * Math.log(ssLik(p.ex, p.grade, p.x - s));
    grid.push(s); lp.push(l);
  }
  const mx = Math.max(...lp), w = lp.map(v => Math.exp(v - mx)), tot = w.reduce((a, b) => a + b, 0);
  let mean = 0; grid.forEach((s, i) => mean += s * w[i] / tot);
  const q = f => { let c = 0; for (let i = 0; i < grid.length; i++) { c += w[i] / tot; if (c >= f) return grid[i]; } return grid[grid.length - 1]; };
  const unders = pts.filter(p => p.ex === 'under'), overs = pts.filter(p => p.ex === 'over'), goods = pts.filter(p => p.ex === 'good');
  const finestUnder = unders.length ? unders.reduce((a, b) => b.x < a.x ? b : a) : null;
  const coarsestOver = overs.length ? overs.reduce((a, b) => b.x > a.x ? b : a) : null;
  const bracket = !!(finestUnder && coarsestOver && finestUnder.x > coarsestOver.x);
  const overlap = !!(finestUnder && coarsestOver && finestUnder.x <= coarsestOver.x);
  // Between a brew that was under and one that was over: aim between them, nearer the one that was only "slightly" off
  let aim = null;
  if (bracket) {
    const wt = p => (p.grade === 'slight' ? 2 : p.grade === 'very' ? 0.5 : 1);
    aim = coarsestOver.x + (finestUnder.x - coarsestOver.x) * wt(finestUnder) / (wt(finestUnder) + wt(coarsestOver));
  }
  const sure = (bracket && finestUnder.w === 1 && coarsestOver.w === 1 && finestUnder.x - coarsestOver.x <= 2.5 * nudgeMicrons(method))   // a "Not sure" call can't make it sure || (goods.length >= 2 && Math.max(...goods.map(p => p.x)) - Math.min(...goods.map(p => p.x)) <= 2 * nudgeMicrons(method));
  return { pts, mean, aim, lo50: bracket ? coarsestOver.x : q(0.25), hi50: bracket ? finestUnder.x : q(0.75), bracket, overlap, finestUnder, coarsestOver, goods, sure, mixedTemps: new Set(pts.map(p => numOrNull(p.r.temp))).size > 1, pooled: otherRecipes, recipeId: recipeId || null, contact: pooled ? contactK() : null, conflicts: conflicts.filter(g => g.some(r => use.includes(r))) };
}
// A recipe's planned contact time in seconds: when its steps say to press, release or plunge.
// Recipes without such a step (pour-overs) use the typical length of your brews of it: one figure per recipe either way.
const PRESS_RE = /\b(press(?!ure)|plunge(?!r)|release|place\b.*\bon\b)/i;   // "Press slowly", "Place on your mug"; not "Insert plunger"
const IMMERSION = ['AeroPress', 'Steep & Release', 'French Press', 'Cold Brew'];
let contactSecsMemo = null;   // per task, like the brew index: one look-up per recipe, never stale
function plannedContactSecs(method, recipeId) {
  const key = method + '|' + (recipeId || '');
  if (!contactSecsMemo) { contactSecsMemo = new Map(); queueMicrotask(() => { contactSecsMemo = null; }); }
  if (!contactSecsMemo.has(key)) contactSecsMemo.set(key, plannedContactSecsNow(method, recipeId));
  return contactSecsMemo.get(key);
}
function plannedContactSecsNow(method, recipeId) {
  const rec = recipeId ? getAllRecipesForMethod(method).find(x => x.id === recipeId) : null;
  if (rec && Array.isArray(rec.steps) && IMMERSION.includes(method)) {
    for (const st of rec.steps) {
      const m = String(st).match(/^~?\s*(\d{1,2}):(\d{2})\s*[—–-]\s*(.*)$/);
      if (m && PRESS_RE.test(m[3]) && (+m[1] * 60 + +m[2]) > 0) return +m[1] * 60 + +m[2];
    }
  }
  return recipeTypicalSecs(method, recipeId);
}
// A recipe's ratio (water ÷ coffee): from the recipe, else the usual ratio of your brews of it. One figure per recipe.
let ratioMemo = null;
function plannedRatio(method, recipeId) {
  const key = method + '|' + (recipeId || '');
  if (!ratioMemo) { ratioMemo = new Map(); queueMicrotask(() => { ratioMemo = null; }); }
  if (ratioMemo.has(key)) return ratioMemo.get(key);
  const rec = recipeId ? getAllRecipesForMethod(method).find(x => x.id === recipeId) : null;
  let v = rec && +rec.dose > 0 && +rec.water > 0 ? +rec.water / +rec.dose : null;
  if (!v) {
    const rs = state.recipes.filter(r => r.method === method && (r.recipeId || null) === (recipeId || null)).map(r => numOrNull(r.yield) / numOrNull(r.dose)).filter(x => isFinite(x) && x > 0).sort((a, b) => a - b);
    v = rs.length ? rs[Math.floor(rs.length / 2)] : null;
  }
  ratioMemo.set(key, v); return v;
}
// How much contact time matters, learned from coffees you've brewed with two recipes of different contact times.
// Each such pair compares the two recipes' own sweet spots; with 4 or more, your figure replaces the 50µm starting estimate
// (pulled gently towards it while there are few).
let contactCache = null;
function contactK() {
  if (contactCache && contactCache.of === state.recipes && contactCache.len === state.recipes.length) return contactCache.res;
  const res = { k: SS.KC, n: 0, learned: false };
  contactCache = { of: state.recipes, len: state.recipes.length, res };   // set first: sweetSpot below never pools, but be safe
  let sxy = 0, sxx = 0;
  state.coffees.forEach(c => {
    const byMethod = {};
    brewsFor(c.id).forEach(r => { if (r.extraction && brewUm(r) !== null) ((byMethod[r.method] ||= {})[r.recipeId || ''] ||= []).push(r); });
    Object.entries(byMethod).forEach(([method, recs]) => {
      const ids = Object.keys(recs).filter(id => recs[id].length >= 2);
      const spots = ids.map(id => { const rid = id || null, ss = sweetSpot(c.id, method, 93, rid, null), ct = plannedContactSecs(method, rid);
        return ss && !ss.pooled && ct > 0 && (ss.bracket || ss.goods.length) ? { mean: ss.mean, ct, q: plannedRatio(method, rid) } : null; }).filter(Boolean);
      for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
        const dl = Math.log2(spots[i].ct / spots[j].ct); if (Math.abs(dl) < 0.1) continue;
        const dq = spots[i].q > 0 && spots[j].q > 0 ? SS.KR * Math.log2(spots[i].q / spots[j].q) : 0;   // take out the ratio's share first
        sxy += (spots[i].mean - spots[j].mean - dq) * dl; sxx += dl * dl; res.n++;
      }
    });
  });
  if (res.n >= 4) { const lam = 0.5; res.k = Math.max(0, Math.min(200, (sxy + lam * SS.KC) / (sxx + lam))); res.learned = true; }
  return res;
}
// ---- Same settings, different result ----
// Brews of one coffee with the same method, recipe, grinder, grind and temperature that were scored differently.
// Something else changed (pour, water, how it tasted that day), so the sweet spot counts them for less.
const sameKey = r => [r.coffeeId, r.method, r.recipeId || '', r.grinderId || '', numOrNull(r.grind), numOrNull(r.temp)].join('|');
function conflictGroups(coffeeId, method) {
  const by = new Map();
  brewsFor(coffeeId).filter(r => r.method === method && r.extraction && numOrNull(r.grind) !== null).forEach(r => {
    const k = sameKey(r); if (!by.has(k)) by.set(k, []); by.get(k).push(r); });
  return [...by.values()].filter(g => new Set(g.map(r => r.extraction)).size > 1).map(g => g.sort((a, b) => tsOf(a) - tsOf(b)));
}
function dayWord(ts) {
  const d = new Date(ts), now = new Date(), dn = n => Math.round(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / 864e5);
  const diff = dn(now) - dn(d);
  if (diff <= 0) return 'today';
  if (diff === 1) return 'yesterday';
  if (diff < 7) return 'on ' + d.toLocaleDateString('en-GB', { weekday: 'long' });
  return 'on ' + d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
const resultWord = r => r.extraction === 'good' ? 'good' : extWords(r.extraction, r.extGrade);
function conflictNoteHtml(groups) {
  if (!groups.length) return '';
  const g = groups.reduce((a, b) => tsOf(b[b.length - 1]) > tsOf(a[a.length - 1]) ? b : a);
  const two = g.slice(-2), changed = two[0].extraction !== two[1].extraction ? two : [g.find(r => r.extraction !== two[1].extraction), two[1]];
  return `<div class="xg-hint warn ss-conflict">${escHtml(g[0].grind)} gave different results: <b>${resultWord(changed[0])}</b> ${dayWord(tsOf(changed[0]))}, <b>${resultWord(changed[1])}</b> ${dayWord(tsOf(changed[1]))}. Something else may have changed (pour, water, how it tasted on the day), so ${g.length === 2 ? 'those two brews count' : `those ${g.length} brews count`} for less.</div>`;
}
// While scoring: the same settings were scored differently before
function renderSameCheck() {
  const el = document.getElementById('r-same-check'); if (!el) return;
  const ex = state.selectedExtraction, editId = document.getElementById('r-edit-id')?.value || '';
  const editing = editId ? state.recipes.find(r => r.id === editId) : null;
  const probe = editing ? { ...editing, grind: document.getElementById('r-grind')?.value, temp: document.getElementById('r-temp')?.value }
    : { coffeeId: state.selectedCoffeeId, method: state.selectedMethod, recipeId: state.selectedRecipeId, grinderId: state.selectedGrinderId,
        grind: document.getElementById('r-grind')?.value, temp: document.getElementById('r-temp')?.value };
  if (!ex || !probe.coffeeId || numOrNull(probe.grind) === null) { el.hidden = true; return; }
  const k = sameKey(probe);
  const prev = brewsFor(probe.coffeeId).filter(r => r.id !== editId && r.extraction && sameKey(r) === k).sort((a, b) => tsOf(b) - tsOf(a))[0];
  if (!prev || prev.extraction === ex) { el.hidden = true; return; }
  const rec = probe.recipeId ? getAllRecipesForMethod(probe.method).find(x => x.id === probe.recipeId) : null;
  const what = [escHtml(String(probe.grind).trim()), numOrNull(probe.temp) !== null ? numOrNull(probe.temp) + '°C' : '', rec ? escHtml(rec.custom ? rec.name : String(rec.author || rec.name).split(/[ —-]/).pop()) : ''].filter(Boolean).join(', ');
  const day = dayWord(tsOf(prev));
  el.hidden = false;
  el.innerHTML = `Same settings as ${day === 'today' ? 'earlier today' : day.replace(/^on /, '')} (${what}), which you scored <b>${resultWord(prev)}</b>. Different result this time: worth a note on what changed?`;
}

// ---- Track record of suggestions ----
// Brews that recorded a suggestion (a plan in Up next, or the Log Brew sweet spot) and have been scored
function trackRecord(coffeeId) {
  const out = { fol: { n: 0, good: 0 }, own: { n: 0, good: 0 }, plan: { n: 0, good: 0 }, sweet: { n: 0, good: 0 }, since: null };
  (coffeeId ? brewsFor(coffeeId) : state.recipes).forEach(r => {
    const sg = r.suggested; if (!sg || !r.extraction) return;
    const good = r.extraction === 'good' ? 1 : 0, b = sg.followed ? out.fol : out.own;
    b.n++; b.good += good;
    if (sg.followed) { out[sg.src].n++; out[sg.src].good += good; }
    const t = tsOf(r); if (!out.since || t < out.since) out.since = t;
  });
  return out;
}
const pct = (g, n) => n ? Math.round(g / n * 100) : 0;
function renderSuggestInsights() {
  const el = document.getElementById('suggest-insights'); if (!el) return;
  const t = trackRecord(null);
  if (t.fol.n + t.own.n < 3) { el.innerHTML = ''; return; }
  const bar = (label, b, cls) => `<div class="tr-row"><div class="tr-top"><span>${label}</span><b>${b.n ? `${b.good} of ${b.n} · ${pct(b.good, b.n)}%` : 'none yet'}</b></div><div class="tr-bar"><div class="tr-fill ${cls}" style="width:${pct(b.good, b.n)}%"></div></div></div>`;
  const parts = [t.plan.n ? `Plans ${t.plan.good} of ${t.plan.n}` : '', t.sweet.n ? `Log Brew sweet spot ${t.sweet.good} of ${t.sweet.n}` : ''].filter(Boolean).join(' · ');
  el.innerHTML = `<div class="divider">Suggestions</div><div class="ss-card tr-card">
    <div class="tr-head">How often brews came out <b>good</b>:</div>
    ${bar('Following a suggestion', t.fol, 'fol')}${bar('Your own change', t.own, 'own')}
    <div class="tr-foot">Counts brews since ${new Date(t.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} that had a sweet spot or plan to follow.${parts ? ' ' + parts + '.' : ''}</div></div>`;
}

// Setting on grinder g for a µm figure, unrounded (for drawing) or snapped to the slider's steps
function umToSettingRaw(g, um) { const sc = grinderScale(g); return sc ? sc.s0 + (um - sc.um0) / sc.per : null; }
function trackLineHtml(coffeeId) {
  if (!coffeeId) return '';
  const t = trackRecord(coffeeId);
  return t.fol.n >= 2 ? `<div class="ss-track"><b>Track record</b> for this coffee: following the suggestion came out good <b>${t.fol.good} of ${t.fol.n}</b> times.</div>` : '';
}
function sweetSpotHtml(ss, g, tryVal, tRef, cfName, method, last) {
  const set = um => umToSettingRaw(g, um);
  const vals = [...ss.pts.map(p => set(p.x)), set(ss.lo50), set(ss.hi50), tryVal];
  const sc = grinderScale(g), span = Math.max(...vals) - Math.min(...vals);
  const pad = Math.max(span * 0.25, sc ? 60 / sc.per : 1);
  let a = Math.min(...vals) - pad, b = Math.max(...vals) + pad;
  if (sc) { a = Math.max(sc.s0, a); b = Math.min(sc.s1, b); }
  const pos = v => (Math.max(0, Math.min(1, (v - a) / (b - a))) * 100).toFixed(1) + '%';
  const fmt = v => String(roundTo(v, planGrindStep(g, method, String(v)) || 0.1));
  const zl = set(ss.lo50), zh = set(ss.hi50);
  // Stack dots that land on the same spot
  const seen = {};
  const dots = ss.pts.map(p => { const v = set(p.x), k = Math.round(v * 20); const n = seen[k] = (seen[k] || 0) + 1;
    return `<div class="ss-dot ${p.ex[0]}${p.r.extUnsure ? ' unsure' : ''}" style="left:${pos(v)};top:${11 - (n - 1) * 9}px" title="${escHtml(p.r.grind || '')} ${extLabel(p.r)}"></div>`; }).join('');
  const lowSet = fmt(Math.min(zl, zh)), highSet = fmt(Math.max(zl, zh));
  // With results on one side only, say which side rather than quote the model's rough range
  const oneSide = !ss.bracket && !ss.overlap && !ss.goods.length;
  const range = oneSide && ss.finestUnder ? `likely finer than ${escHtml(ss.finestUnder.r.grind)}` : oneSide && ss.coarsestOver ? `likely coarser than ${escHtml(ss.coarsestOver.r.grind)}`
    : lowSet === highSet ? `around ${lowSet}` : `likely between ${lowSet} and ${highSet}`;
  const t = tRef !== null ? ` at ${tRef}°C` : '';
  let why;
  const lastGood = last && last.extraction === 'good';
  const gU = ss.finestUnder && escHtml(ss.finestUnder.r.grind), gO = ss.coarsestOver && escHtml(ss.coarsestOver.r.grind);
  if (lastGood) {
    const est = (+lowSet <= tryVal && tryVal <= +highSet) ? '' : ` Your other brews suggest the sweet spot may be a little ${tryVal < +lowSet ? 'coarser' : 'finer'}, ${range.replace('likely ', '')}.`;
    why = `Your last brew was good at <b>${tryVal}</b>${last.rating > 0 ? ` (rated ${last.rating})` : ''}. Repeat it to confirm.` + est;
  } else if (ss.bracket) {
    const U = ss.finestUnder, O = ss.coarsestOver, sameG = U.r.grinderId === g?.id && O.r.grinderId === g?.id && !ss.mixedTemps;
    const wU = U.grade === 'slight' ? 2 : U.grade === 'very' ? 0.5 : 1, wO = O.grade === 'slight' ? 2 : O.grade === 'very' ? 0.5 : 1;
    const mid = (+U.r.grind + +O.r.grind) / 2;
    const nearer = wU > wO ? `, nearer ${gU}` : wO > wU ? `, nearer ${gO}` : '';
    why = `${gU} was ${extLabel(U.r).replace(' ?', '')} and ${gO} was ${extLabel(O.r).replace(' ?', '')}, so the sweet spot is between them${nearer}.`
      + (!nearer && sameG && !ss.pooled && isFinite(mid) && Math.abs(mid - tryVal) > 1e-6 ? ` Halfway is ${roundTo(mid, 0.01)}, so try <b>${tryVal}</b>.` : ` Try <b>${tryVal}</b>.`);
  } else if (ss.overlap) {
    why = `Your results overlap (under at ${gU}, over at ${gO}), so it isn't clear yet. Try <b>${tryVal}</b> and see. Changing one thing at a time helps.`;
  } else if (ss.finestUnder && !ss.goods.length) {
    why = `Every brew so far has been under; the finest was ${gU}. Go finer: try <b>${tryVal}</b>.`;
  } else if (ss.coarsestOver && !ss.goods.length) {
    why = `Every brew so far has been over; the coarsest was ${gO}. Go coarser: try <b>${tryVal}</b>.`;
  } else {
    const gs = ss.goods.map(p => +p.r.grind).filter(isFinite);
    why = gs.length ? `Your good brews were at ${[...new Set(gs)].sort((x, y) => x - y).join(', ')}. Try <b>${tryVal}</b>.` : `Try <b>${tryVal}</b>.`;
  }
  if (ss.pooled) why += ` Includes your other ${escHtml(method)} recipes, allowing for their contact time, ratio and temperature`
    + (ss.contact && ss.contact.learned ? ` (contact time: about ${Math.round(ss.contact.k)}µm per doubling, learned from ${ss.contact.n} of your recipe comparisons).` : '.');
  else if (ss.mixedTemps) why += ` Brews at other temperatures are allowed for (1°C ≈ 15µm).`;
  return `<div class="ss-card" id="plan-sweetspot">
    <div class="ss-top"><span class="ss-title">Sweet spot · ${escHtml(cfName)}, ${ss.recipeId && !ss.pooled ? brewRecipeLabel({ method, recipeId: ss.recipeId }) : escHtml(method)}</span><span class="ss-conf ${ss.sure ? 'sure' : 'learning'}">${ss.sure ? 'Fairly sure' : 'Still learning'}</span></div>
    <div class="ss-big">${tryVal} <span>${lastGood ? 'repeat · estimate ' + range.replace('likely ', '') : range}${t}</span></div>
    <div class="ss-bar" aria-hidden="true"><div class="ss-line"></div><div class="ss-zone" style="left:${pos(Math.min(zl, zh))};width:calc(${pos(Math.max(zl, zh))} - ${pos(Math.min(zl, zh))})"></div>${dots}<div class="ss-pin" style="left:${pos(tryVal)}"></div></div>
    <div class="ss-ends"><span>${fmt(a)} · finer</span><span>coarser · ${fmt(b)}</span></div>
    <div class="ss-key"><span><i style="background:#4a7ad0"></i>under</span><span><i style="background:#3D9468"></i>good</span><span><i style="background:#C0503C"></i>over</span><span><i style="background:rgba(61,148,104,.4)"></i>likely sweet spot</span></div>
    <div class="ss-why">${why}</div>${conflictNoteHtml(ss.conflicts || [])}${trackLineHtml(last ? last.coffeeId : null)}</div>`;
}

// Step size after a graded result: "slightly" half a step (at least one), "very" twice
function gradedNudge(nudge, grade, gs) {
  if (!nudge) return nudge;
  if (grade === 'slight') return roundTo(Math.max(gs, Math.round(nudge / 2 / gs) * gs), gs);
  if (grade === 'very') return roundTo(nudge * 2, gs);
  return nudge;
}
// Between a brew that was under and one that was over: the setting to try, never one that was off
function bracketAim(ss, g, gs) {
  const lo = umToSettingRaw(g, ss.coarsestOver.x), hi = umToSettingRaw(g, ss.finestUnder.x);
  let v = roundTo(Math.round(umToSettingRaw(g, ss.aim) / gs) * gs, gs);   // finer than the slider's snap: a considered aim
  if (hi - lo > 2 * gs - 1e-9) v = Math.min(roundTo(hi - gs, gs), Math.max(roundTo(lo + gs, gs), v));
  return v;
}
// Typical contact time for a recipe: your own brews of it, else the recipe's stated total time
function recipeTypicalSecs(method, recipeId) {
  const ts = state.recipes.filter(r => r.method === method && (r.recipeId || null) === (recipeId || null)).map(r => numOrNull(r.time)).filter(t => t > 0).sort((a, b) => a - b);
  if (ts.length) return ts[Math.floor(ts.length / 2)];
  const rec = recipeId ? getAllRecipesForMethod(method).find(x => x.id === recipeId) : null;
  const tt = rec && /^(\d{1,2}):(\d{2})$/.exec(String(rec.totalTime || ''));
  return tt ? +tt[1] * 60 + +tt[2] : null;
}

// From the coffee library: plan the next brew from your most recent brew of that coffee
function planFromCoffee(id) {
  const last = brewsFor(id).sort((a, b) => tsOf(b) - tsOf(a))[0];
  if (last) openPlanNext(last.id); else showToast('Log a brew of this coffee first');
}
function openPlanNext(brewId, brewObj) {
  const r = brewObj || state.recipes.find(x=>x.id===brewId); if (!r) return;
  const coffee = state.coffees.find(x=>x.id===r.coffeeId);
  const grinder = r.grinderId ? GRINDERS.find(g=>g.id===r.grinderId) : null;
  const grind = numOrNull(r.grind), temp = numOrNull(r.temp), gs = planGrindStep(grinder, r.method, r.grind);
  planDraft = { from:r, grindBase:grind, tempBase:temp, grindStepSize:gs, grindNudge:planGrindNudge(grinder, r.method, r.grind), grind, temp, grindDir:'same', tempDir:'same' };
  document.getElementById('plan-subtitle').textContent = (coffee?coffee.name:'Coffee') + ' · ' + (r.method||'');
  const res = r.extraction ? `<span class="extraction-tag tag-${r.extraction}">${extLabel(r)}</span>` : 'no result logged';
  document.getElementById('plan-last').innerHTML = `Last brew: grind <strong>${r.grind||'—'}</strong>${grinder?' ('+grinder.model+')':''} · <strong>${r.temp?r.temp+'°C':'—'}</strong> · <strong>${formatBrewTime(r.time,r.method)}</strong> · ${res}`;
  const tips = {
    under: "Under-extracted (sour, thin, finished fast): grind finer first. If you're already fine, raise the temperature by 1–2°C.",
    over:  "Over-extracted (bitter, harsh, drying, ran slow): grind coarser first. If it's still harsh, drop the temperature by 1–2°C.",
    good:  "Dialled in. Repeat it to confirm, or try a small tweak to see if it gets even better."
  };
  document.getElementById('plan-tip').textContent = (tips[r.extraction] || 'Pick what to change for the next brew.') + ' Changing one thing at a time shows what made the difference.';
  document.getElementById('plan-note').value = '';
  // Set up the sliders around last time's values
  const gr = document.getElementById('plan-grind-range');
  if (grind !== null) { const rg = planGrindRange(planDraft); gr.min = rg.lo; gr.max = rg.hi; gr.step = gs; gr.disabled = false;
    document.getElementById('plan-grind-min').textContent = rg.lo; document.getElementById('plan-grind-max').textContent = rg.hi;
    document.getElementById('plan-grind-step').textContent = gs + ' steps'; }
  else { gr.disabled = true; ['min','max','step'].forEach(k => document.getElementById('plan-grind-'+k).textContent = ''); }
  const tr = document.getElementById('plan-temp-range'); tr.disabled = false;
  document.getElementById('plan-temp-block').style.display = r.method === 'Cold Brew' ? 'none' : '';
  if (temp !== null) planDraft.temp = Math.min(100, Math.max(80, temp));
  // A graded result sizes the step: "slightly" half a step, "very" twice
  planDraft.grindNudge = gradedNudge(planDraft.grindNudge, r.extGrade, gs);
  setPlanDir('grind', r.extraction==='under' ? 'finer' : r.extraction==='over' ? 'coarser' : 'same');
  setPlanDir('temp', 'same');
  // Sweet spot: with brews either side of it, start the slider there instead
  const ssEl = document.getElementById('plan-sweetspot'); if (ssEl) ssEl.remove();
  document.getElementById('plan-tip').hidden = false;
  if (grind !== null && grinder && grinderScale(grinder)) {
    const ss = sweetSpot(r.coffeeId, r.method, temp, r.recipeId || null, r.time);
    if (ss) {
      if (ss.bracket && r.extraction !== 'good') {
        const rg = planGrindRange(planDraft);
        planDraft.grind = Math.min(rg.hi, Math.max(rg.lo, bracketAim(ss, grinder, gs)));
        planDraft.grindDir = planDraft.grind < grind ? 'finer' : planDraft.grind > grind ? 'coarser' : 'same';
        syncPlanChips('grind'); renderPlanValues();
      }
      document.getElementById('plan-last').insertAdjacentHTML('afterend', sweetSpotHtml(ss, grinder, planDraft.grind, temp, coffee ? coffee.name : 'Coffee', r.method, r));
      document.getElementById('plan-tip').hidden = true;
    }
  }
  document.getElementById('plan-title').textContent = 'Plan next brew';
  document.getElementById('plan-save').textContent = 'Add to Up next';
  document.getElementById('plan-cancel').textContent = 'Not now';
  openModal('modal-plan');
}
// Edit a plan in Up next: the same sheet, opened at the plan's values, saved back in its place
function editPlan(planId) {
  const p = (state.plannedBrews||[]).find(x=>x.id===planId); if (!p) return;
  // Plan against the brew it came from; if that brew has since been deleted, rebuild what the plan remembers of it
  const r = (p.basedOn && state.recipes.find(x=>x.id===p.basedOn)) || {
    id: p.basedOn || null, coffeeId: p.coffeeId, grinderId: p.grinderId, method: p.method, recipeId: p.recipeId,
    dose: p.dose, yield: p.yield, water: p.water, grind: p.grindFrom, temp: p.tempFrom, extraction: p.fromExtraction };
  openPlanNext(null, r);
  const d = planDraft; if (!d) return;
  d.editId = p.id;
  if (d.grindBase !== null && numOrNull(p.grind) !== null) { const rg = planGrindRange(d); d.grind = Math.min(rg.hi, Math.max(rg.lo, numOrNull(p.grind))); }
  d.grindDir = d.grindBase !== null ? (d.grind < d.grindBase ? 'finer' : d.grind > d.grindBase ? 'coarser' : 'same') : (p.grindDir || 'same');
  const pt = numOrNull(p.temp);
  if (pt !== null && (d.tempBase === null || pt !== d.tempBase || p.tempDir !== 'same')) d.temp = Math.min(100, Math.max(80, pt));
  d.tempDir = d.tempBase === null ? (d.temp != null ? 'set' : 'same') : d.temp > d.tempBase ? 'hotter' : d.temp < d.tempBase ? 'cooler' : 'same';
  syncPlanChips('grind'); syncPlanChips('temp'); renderPlanValues();
  document.getElementById('plan-note').value = p.note || '';
  document.getElementById('plan-title').textContent = 'Edit plan';
  document.getElementById('plan-save').textContent = 'Save changes';
  document.getElementById('plan-cancel').textContent = 'Cancel';
}
function syncPlanChips(kind) {
  const dir = kind==='grind' ? planDraft.grindDir : planDraft.tempDir;
  document.querySelectorAll(`#plan-${kind}-chips .plan-chip`).forEach(ch => ch.classList.toggle('selected', ch.dataset.dir === dir));
}
function setPlanDir(kind, dir) {
  const d = planDraft; if (!d) return;
  if (kind === 'grind') {
    d.grindDir = dir;
    if (d.grindBase !== null) { const rg = planGrindRange(d); d.grind = roundTo(Math.min(rg.hi, Math.max(rg.lo, d.grindBase + (dir==='finer' ? -(d.grindNudge || d.grindStepSize) : dir==='coarser' ? (d.grindNudge || d.grindStepSize) : 0))), d.grindStepSize); }
  } else {
    d.tempDir = dir;
    if (d.tempBase !== null) d.temp = Math.min(100, Math.max(80, d.tempBase + (dir==='hotter' ? 1 : dir==='cooler' ? -1 : 0)));
    else if (dir === 'same') d.temp = null;
  }
  syncPlanChips(kind); renderPlanValues();
}
function slidePlan(kind, val) {
  const d = planDraft; if (!d) return;
  const v = parseFloat(val);
  if (kind === 'grind') {
    if (d.grindBase === null) return;
    const g = d.from.grinderId ? GRINDERS.find(x => x.id === d.from.grinderId) : null;
    d.grind = snapGrind(g, v, d.grindStepSize);
    const pr = document.getElementById('plan-grind-range'); if (pr) pr.value = d.grind;
    d.grindDir = d.grind < d.grindBase ? 'finer' : d.grind > d.grindBase ? 'coarser' : 'same';
  } else {
    d.temp = v;
    d.tempDir = d.tempBase === null ? 'set' : d.temp > d.tempBase ? 'hotter' : d.temp < d.tempBase ? 'cooler' : 'same';
  }
  syncPlanChips(kind); renderPlanValues(true);
}
function renderPlanValues(fromSlider) {
  const d = planDraft;
  const arrow = (a,b,u='') => a===b ? `<b>${b}${u}</b> (no change)` : `${a}${u} → <b>${b}${u}</b>`;
  document.getElementById('plan-grind-val').innerHTML = d.grindBase === null
    ? (d.from.grind ? `${d.grindDir==='same' ? 'Keep' : 'Go '+d.grindDir+' than'} <b>${d.from.grind}</b>` : 'No grind logged last time')
    : arrow(d.grindBase, d.grind) + planUmLine(d) + planStepHint(d);
  document.getElementById('plan-temp-val').innerHTML = d.tempBase === null
    ? (d.temp != null ? `No temperature last time · plan <b>${d.temp}°C</b>` : `No temperature logged — slide to set one`)
    : arrow(d.tempBase, d.temp, '°C') + (d.tempBase < 80 || d.tempBase > 100 ? `<div style="font-size:11px;color:var(--text-muted)">Last brew was ${d.tempBase}°C; the planner covers 80–100°C</div>` : '');
  if (!fromSlider) {
    const gr = document.getElementById('plan-grind-range'), tr = document.getElementById('plan-temp-range');
    if (d.grindBase !== null && d.grind !== null) gr.value = d.grind;
    tr.value = d.temp != null ? d.temp : 93;
    tr.classList.toggle('unset', d.temp == null);
  }
}
function savePlan() {
  const d = planDraft; if (!d) return;
  if (!tapOnce('savePlan')) return;
  const r = d.from;
  if (!state.plannedBrews) state.plannedBrews = [];
  if (d.editId) {   // editing: change this plan where it sits in the queue
    const i = state.plannedBrews.findIndex(p => p.id === d.editId);
    if (i >= 0) {
      const p = state.plannedBrews[i];
      state.plannedBrews[i] = { ...p,
        grind: d.grindBase !== null ? String(d.grind) : p.grind, grindDir: d.grindDir,
        temp: d.temp != null ? String(d.temp) : p.temp, tempDir: d.tempDir,
        note: document.getElementById('plan-note').value.trim() };
    }
    save(); closeModal('modal-plan'); planDraft = null;
    showToast('Plan updated'); renderDashboard();
    return;
  }
  // One plan per coffee + method: a newer plan replaces the older one in the same place; otherwise it joins the end of the queue
  const oldIdx = state.plannedBrews.findIndex(p => p.coffeeId===r.coffeeId && p.method===r.method);
  state.plannedBrews = state.plannedBrews.filter(p => !(p.coffeeId===r.coffeeId && p.method===r.method));
  state.plannedBrews.splice(oldIdx >= 0 ? oldIdx : state.plannedBrews.length, 0, {
    id: 'plan-' + Date.now(), createdAt: new Date().toISOString(), basedOn: r.id, fromExtraction: r.extraction || '',
    coffeeId: r.coffeeId, grinderId: r.grinderId || null, method: r.method, recipeId: r.recipeId || null,
    dose: r.dose, yield: r.yield, ...(r.water ? { water: r.water } : {}),
    grind: d.grindBase !== null ? String(d.grind) : r.grind, grindFrom: r.grind, grindDir: d.grindDir,
    temp: d.temp != null ? String(d.temp) : r.temp, tempFrom: r.temp, tempDir: d.tempDir,
    note: document.getElementById('plan-note').value.trim()
  });
  save(); closeModal('modal-plan'); planDraft = null;
  showToast('Added to Up next'); renderDashboard();
}
// ---- Drag to reorder Up next ----
let planDrag = null;
function startPlanDrag(e, handle) {
  const card = handle.closest('.upnext-card'), list = document.getElementById('upnext-list');
  if (!card || !list) return;
  e.preventDefault();
  try { handle.setPointerCapture(e.pointerId); } catch(_) {}
  const cards = [...list.querySelectorAll('.upnext-card')];
  planDrag = { card, list, startY: e.clientY, from: cards.indexOf(card), to: cards.indexOf(card), rects: cards.map(c => c.getBoundingClientRect()), cards };
  card.classList.add('dragging');
  cards.forEach(c => { if (c !== card) c.classList.add('drag-shift'); });
  if (navigator.vibrate) navigator.vibrate(15);
  handle.onpointermove = movePlanDrag;
  handle.onpointerup = handle.onpointercancel = endPlanDrag;
}
function movePlanDrag(e) {
  const d = planDrag; if (!d) return;
  const dy = (e.clientY - d.startY) / uiZoom();
  d.card.style.transform = `translateY(${dy}px) scale(1.02)`;
  const r = d.rects[d.from], mid = r.top + r.height / 2 + dy * uiZoom();
  let to = 0; d.rects.forEach((rc, i) => { if (i !== d.from && mid > rc.top + rc.height / 2) to++; });
  if (to === d.to) return;
  d.to = to;
  const h = r.height / uiZoom() + 10;  // card height + gap, in zoomed px
  d.cards.forEach((c, i) => {
    if (c === d.card) return;
    let shift = 0;
    if (d.from < to && i > d.from && i <= to) shift = -h;
    if (d.from > to && i >= to && i < d.from) shift = h;
    c.style.transform = shift ? `translateY(${shift}px)` : '';
  });
}
function endPlanDrag() {
  const d = planDrag; if (!d) return; planDrag = null;
  d.cards.forEach(c => { c.style.transform = ''; c.classList.remove('dragging', 'drag-shift'); });
  if (d.to !== d.from) reorderPlans(d.cards.map(c => c.dataset.planId), d.from, d.to);
}
function reorderPlans(ids, from, to) {
  const [moved] = ids.splice(from, 1); ids.splice(to, 0, moved);
  const all = state.plannedBrews || [];
  const shown = ids.map(id => all.find(p => p.id === id)).filter(Boolean);
  state.plannedBrews = shown.concat(all.filter(p => !ids.includes(p.id)));  // hidden plans (finished bags) keep their order after
  save(); renderUpNext();
}
// Keyboard: arrow up/down on a focused handle moves the plan
function keyMovePlan(e, id) {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  e.preventDefault();
  const ids = [...document.querySelectorAll('#upnext-list .upnext-card')].map(c => c.dataset.planId);
  const from = ids.indexOf(id), to = from + (e.key === 'ArrowUp' ? -1 : 1);
  if (from < 0 || to < 0 || to >= ids.length) return;
  reorderPlans(ids, from, to);
  document.querySelector(`#upnext-list [data-plan-id="${id}"] .upnext-handle`)?.focus();
}
function brewPlan(planId) {
  const p = (state.plannedBrews||[]).find(x=>x.id===planId); if (!p) return;
  brewGuard(p.coffeeId, () => fillBrewModal(p, { planId, title:'Log Brew · Up next' }));
}
function dismissPlan(planId) {
  state.plannedBrews = (state.plannedBrews||[]).filter(x=>x.id!==planId);
  save(); renderDashboard();
}
function renderUpNext() {
  const el = document.getElementById('upnext-section'); if (!el) return;
  const plans = (state.plannedBrews||[]).filter(p => { const cf = state.coffees.find(c=>c.id===p.coffeeId); return cf && !cf.finishedBag; });
  if (!plans.length) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="divider">Up next</div>' + (plans.length > 1 ? '<div class="upnext-hint">Drag ⠿ to reorder</div>' : '') + '<div class="upnext-list" id="upnext-list">' + plans.map(p => {
    const cf = state.coffees.find(c=>c.id===p.coffeeId);
    const rec = p.recipeId ? getAllRecipesForMethod(p.method).find(x=>x.id===p.recipeId) : null;
    const chg = [];
    const numericGrind = numOrNull(p.grind) !== null;
    if (p.grind) chg.push(`<span class="meta-pill">Grind ${p.grindFrom && p.grindFrom!==p.grind ? p.grindFrom+' → ' : ''}${p.grind}${!numericGrind && p.grindDir!=='same' ? ' ('+p.grindDir+')' : ''}</span>`);
    if (p.temp) chg.push(`<span class="meta-pill">${p.tempFrom && p.tempFrom!==p.temp ? p.tempFrom+' → ' : ''}${p.temp}°C</span>`);
    if (!hasOpenBag(cf) && inFreezer(cf)) chg.push('<span class="meta-pill frozen-pill">❄ Frozen · thaw to brew</span>');
    if (p.fromExtraction) chg.push(`<span class="extraction-tag tag-${p.fromExtraction}">after ${p.fromExtraction}</span>`);
    return `<div class="upnext-card" data-plan-id="${p.id}">
      <div class="upnext-head"><div style="flex:1;min-width:0">
      <div class="upnext-title">${escHtml(cf.name)}</div>
      <div class="upnext-sub">${escHtml(p.method)}${rec ? ' · '+escHtml(rec.name) : ''}</div>
      </div>${plans.length > 1 ? `<button type="button" class="upnext-handle" aria-label="Drag to reorder ${escHtml(cf.name)}" data-on-pointerdown="startPlanDrag(event, this)" data-on-keydown="keyMovePlan(event, '${p.id}')"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="3.5" r="1.3"/><circle cx="10.5" cy="3.5" r="1.3"/><circle cx="5.5" cy="8" r="1.3"/><circle cx="10.5" cy="8" r="1.3"/><circle cx="5.5" cy="12.5" r="1.3"/><circle cx="10.5" cy="12.5" r="1.3"/></svg></button>` : ''}</div>
      <div class="upnext-changes">${chg.join('')}</div>
      ${p.note ? `<div class="upnext-sub" style="margin:-4px 0 10px"><svg class="ico" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 4h14v12l-4 4H5z"/><path d="M15 20v-4h4M8 9h8M8 13h5"/></svg> ${escHtml(p.note)}</div>` : ''}
      <div class="upnext-actions">
        <button class="btn-primary" style="flex:1" data-on-click="brewPlan('${p.id}')">Brew now</button>
        <button class="btn-secondary" data-on-click="editPlan('${p.id}')" aria-label="Edit plan for ${escHtml(cf.name)}">Edit</button>
        <button class="btn-secondary" data-on-click="dismissPlan('${p.id}')" aria-label="Dismiss">✕</button>
      </div>
    </div>`;
  }).join('') + '</div>';
}

// ==================== TREND CHARTS ====================
// ==================== BREW TRENDS (per coffee) ====================
// Tap or hold a point to see that brew; slide to move between brews. No labels crowd the chart:
// the details card underneath shows the selected brew (the latest to begin with).
let trendState = null;   // { coffeeId, brews, sel, holding, drawn }
function renderTrendCharts(coffeeId) {
  const container = document.getElementById('trend-charts-wrap');
  if (!container) return;
  const brews = brewsFor(coffeeId).filter(r => r.createdAt).sort((a, b) => tsOf(a) - tsOf(b));
  if (brews.length < 2 || brews.filter(r => parseFloat(r.rating) > 0).length < 2) {
    trendState = null;
    container.innerHTML = `<div style="font-size:12px;color:var(--text-muted);padding:8px 0">${brews.length < 2 ? 'Log at least 2 brews to see trends.' : 'Log at least 2 brews with a taste score to see trends.'}</div>` + renderAgeChart(coffeeId);
    return;
  }
  trendState = { coffeeId, brews, sel: brews.length - 1, holding: false, drawn: false };
  drawTrend();
  wireTrendPointer(container);
}
function trendPalette() {
  const dark = document.body.classList.contains('dark-mode');
  return dark
    ? { txt:'#E8EFE9', mut:'#9DB5AA', grid:'rgba(232,239,233,.10)', line:'#9FCCBF', area:'rgba(159,204,191,.14)', card:'#15342A', ring:'#FAFAF7', good:'#5FA08F', under:'#5B8BE0', over:'#D0574B', none:'#8A938F', tip:'#FAFAF7', tipT:'#0F2A1C' }
    : { txt:'#123C27', mut:'#52796F', grid:'rgba(18,60,39,.10)', line:'#52796F', area:'rgba(82,121,111,.12)', card:'#FFFFFF', ring:'#FFFFFF', good:'#52796F', under:'#3D6FD0', over:'#A32A1F', none:'#A6ADA9', tip:'#123C27', tipT:'#FAFAF7' };
}
const TREND_W = 340, TREND_PL = 26, TREND_PR = 12;
const trendX = (i, n) => TREND_PL + (n === 1 ? 0 : i * (TREND_W - TREND_PL - TREND_PR) / (n - 1));
function drawTrend() {
  const t = trendState, container = document.getElementById('trend-charts-wrap'); if (!t || !container) return;
  const C = trendPalette(), B = t.brews, N = B.length, sel = t.sel, X = i => trendX(i, N);
  const col = e => e === 'good' ? C.good : e === 'under' ? C.under : e === 'over' ? C.over : C.none;
  const anim = !t.drawn;   // the line draws itself in once, not on every tap
  const day = r => fmtDate(r.createdAt, { day: 'numeric', month: 'short' });
  const scoreOf = r => { const v = parseFloat(r.rating); return v > 0 ? v : null; };
  const timeOf = r => { const v = parseFloat(r.time); return v > 0 ? v : null; };
  // Taste score, zoomed to the range used (5–10, lower if any score is below 5)
  const H1 = 150, T1 = 14, B1 = 120;
  const sp = B.map((r, i) => ({ i, v: scoreOf(r), e: r.extraction || '' })).filter(p => p.v != null);
  const lo = Math.min(5, Math.floor(Math.min(...sp.map(p => p.v))));
  const Y = v => B1 - (v - lo) / (10 - lo) * (B1 - T1);
  const path = sp.map((p, k) => (k ? 'L' : 'M') + X(p.i).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ');
  const area = path + ` L${X(sp[sp.length - 1].i).toFixed(1)},${B1} L${X(sp[0].i).toFixed(1)},${B1} Z`;
  const grid = [lo, (lo + 10) / 2, 10].map((v, k) => `<line x1="${TREND_PL}" x2="${TREND_W - TREND_PR}" y1="${Y(v)}" y2="${Y(v)}" stroke="${C.grid}"/>${k === 1 ? '' : `<text x="${TREND_PL - 6}" y="${Y(v) + 4}" font-size="11" fill="${C.mut}" text-anchor="end">${v}</text>`}`).join('');
  const s = B[sel], sv = scoreOf(s);
  const dots = sp.map(p => p.i === sel ? '' : `<circle cx="${X(p.i)}" cy="${Y(p.v)}" r="5" fill="${col(p.e)}" stroke="${C.ring}" stroke-width="1.5"/>`).join('')
    + (sv != null ? `<circle cx="${X(sel)}" cy="${Y(sv)}" r="11" fill="${col(s.extraction)}" opacity=".25"/><circle cx="${X(sel)}" cy="${Y(sv)}" r="7" fill="${col(s.extraction)}" stroke="${C.ring}" stroke-width="2.5"/>`
                  : `<circle cx="${X(sel)}" cy="${B1 - 4}" r="5" fill="none" stroke="${C.mut}" stroke-dasharray="2 2"/>`);
  let tip = '';
  if (t.holding) {
    const tw = 168, tx = Math.min(TREND_W - TREND_PR - tw, Math.max(TREND_PL, X(sel) - tw / 2)), ty = Math.max(-22, (sv != null ? Y(sv) : B1) - 52);
    const bits = [s.grind && 'Grind ' + s.grind, s.temp && s.temp + '°C', timeOf(s) && formatBrewTime(timeOf(s), s.method)].filter(Boolean).join(' · ');
    tip = `<g class="tr-tip"><rect x="${tx}" y="${ty}" width="${tw}" height="36" rx="9" fill="${C.tip}"/><text x="${tx + tw / 2}" y="${ty + 15}" font-size="12" fill="${C.tipT}" text-anchor="middle" font-weight="700">${escHtml(day(s))} · ${sv != null ? sv + '/10' : 'not scored'}</text>
      <text x="${tx + tw / 2}" y="${ty + 29}" font-size="10.5" fill="${C.tipT}" text-anchor="middle" opacity=".85">${escHtml(bits || s.method || '')}</text></g>`;
  }
  // Dates: first, last and up to three between, each under its own brew
  const di = [...new Set([0, Math.round((N - 1) / 4), Math.round((N - 1) / 2), Math.round(3 * (N - 1) / 4), N - 1])].filter((i, k, a) => k === 0 || X(i) - X(a[k - 1]) > 44 || i === N - 1);
  const dates = di.filter((i, k, a) => !(k === a.length - 2 && X(a[a.length - 1]) - X(i) < 44)).map(i => `<text x="${X(i)}" y="${H1 - 8}" font-size="11" fill="${C.mut}" text-anchor="${i === 0 ? 'start' : i === N - 1 ? 'end' : 'middle'}">${escHtml(day(B[i]))}</text>`).join('');
  const svg1 = `<svg class="tr-plot" viewBox="0 0 ${TREND_W} ${H1}" width="100%" role="img" aria-label="Taste score for each brew">${grid}<path ${anim ? 'class="chart-fade"' : ''} d="${area}" fill="${C.area}"/>
    <path ${anim ? 'class="chart-draw" pathLength="1"' : ''} d="${path}" fill="none" stroke="${C.line}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <line x1="${X(sel)}" x2="${X(sel)}" y1="${T1 - 6}" y2="${B1}" stroke="${C.line}" stroke-width="1.5" stroke-dasharray="3 3"/>${dots}${dates}${tip}</svg>`;
  // Brew time: only the longest, shortest and selected brews are labelled
  const tp = B.map((r, i) => ({ i, v: timeOf(r), m: r.method })).filter(p => p.v != null);
  let svg2 = '';
  if (tp.length >= 2) {
    const H2 = 84, T2 = 18, B2 = 66, tlo = Math.min(...tp.map(p => p.v)), thi = Math.max(...tp.map(p => p.v));
    const Y2 = v => B2 - (v - tlo) / (thi - tlo || 1) * (B2 - T2);
    const p2 = tp.map((p, k) => (k ? 'L' : 'M') + X(p.i).toFixed(1) + ',' + Y2(p.v).toFixed(1)).join(' ');
    const pMax = tp.find(p => p.v === thi), pMin = tp.find(p => p.v === tlo), pSel = tp.find(p => p.i === sel);
    const lab = (p, txt, up, bold) => `<text x="${Math.min(TREND_W - 30, Math.max(TREND_PL + 20, X(p.i)))}" y="${Y2(p.v) + (up ? -10 : 19)}" font-size="${bold ? 12 : 11}" ${bold ? 'font-weight="700"' : ''} fill="${bold ? C.txt : C.mut}" text-anchor="middle">${txt}</text>`;
    const fmtT = p => formatBrewTime(p.v, p.m);
    svg2 = `<div class="tr-label">Brew time</div><svg class="tr-plot" viewBox="0 0 ${TREND_W} ${H2}" width="100%" role="img" aria-label="Brew time for each brew">
      <line x1="${X(sel)}" x2="${X(sel)}" y1="${T2 - 10}" y2="${B2 + 4}" stroke="${C.line}" stroke-width="1.5" stroke-dasharray="3 3"/>
      <path d="${p2}" fill="none" stroke="${C.line}" stroke-width="1.6" stroke-dasharray="4 3"/>
      ${tp.map(p => `<circle cx="${X(p.i)}" cy="${Y2(p.v)}" r="${p.i === sel ? 6 : 3.5}" fill="${p.i === sel ? C.line : C.card}" stroke="${C.line}" stroke-width="1.5"/>`).join('')}
      ${pSel !== pMax ? lab(pMax, 'longest ' + fmtT(pMax), true) : ''}${pSel !== pMin && pMin !== pMax ? lab(pMin, 'shortest ' + fmtT(pMin), false) : ''}${pSel ? lab(pSel, (pSel === pMax ? 'longest ' : pSel === pMin ? 'shortest ' : '') + fmtT(pSel), pSel === pMax, true) : ''}</svg>`;
  }
  const legend = `<div class="tr-legend">${[['Good', C.good], ['Under', C.under], ['Over', C.over], ['Not chosen', C.none]].map(([l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>`;
  container.innerHTML = legend + `<div class="trend-chart-wrap tr-box" tabindex="0" aria-label="Brew trends. Use the left and right arrow keys to move between brews.">
      <div class="tr-label">Taste score</div>${svg1}${svg2}
      <div class="tr-hint">${t.holding ? 'Slide along to see each brew' : 'Tap or hold a point to see that brew'}</div></div>` + trendCardHtml(B, sel) + renderAgeChart(t.coffeeId);
  t.drawn = true;
}
// The selected brew, in full, with what changed from the brew before
function trendCardHtml(B, sel) {
  const r = B[sel], prev = B[sel - 1], C = trendPalette();
  const isEsp = isEspressoMethod(r.method || 'Espresso'), sv = parseFloat(r.rating) > 0 ? parseFloat(r.rating) : null;
  const ex = { good: '✓ Good', under: 'Under', over: 'Over' }[r.extraction] || 'No result chosen';
  const exCol = { good: C.good, under: C.under, over: C.over }[r.extraction] || C.mut;
  const t = parseFloat(r.time) > 0 ? formatBrewTime(parseFloat(r.time), r.method) : '';
  const main = [r.grind && `Grind <b>${escHtml(r.grind)}</b>`, r.temp && `<b>${escHtml(r.temp)}°C</b>`, t && `<b>${t}</b>`].filter(Boolean).join(' · ');
  const sub = [r.dose && (escHtml(r.dose) + 'g' + (r.yield ? ' → ' + escHtml(r.yield) + (isEsp ? 'g' : 'ml') : '')), r.method, r.water && escHtml(r.water.name)].filter(Boolean).join(' · ');
  const ch = [];
  if (prev) {
    const d = (k, f) => { if ((prev[k] || '') !== (r[k] || '') && (prev[k] || r[k])) ch.push(f(prev[k] || '—', r[k] || '—')); };
    d('grind', (a, b) => `grind ${escHtml(a)} → ${escHtml(b)}`);
    d('temp', (a, b) => `${escHtml(a)} → ${escHtml(b)}°C`);
    d('dose', (a, b) => `dose ${escHtml(a)} → ${escHtml(b)}g`);
    if ((prev.method || '') !== (r.method || '')) ch.push(`${escHtml(prev.method || '—')} → ${escHtml(r.method || '—')}`);
  }
  return `<div class="tr-card">
    <div class="tr-card-top"><span>${escHtml(fmtDate(r.createdAt, { day: 'numeric', month: 'short' }))} · brew ${sel + 1} of ${B.length}${sel === B.length - 1 ? ' · latest' : ''}</span><b style="color:${exCol}">${ex}</b></div>
    <div class="tr-card-main"><div class="tr-score">${sv != null ? sv + '<span>/10</span>' : '—'}</div><div class="tr-specs"><div class="tr-l1">${main || '<span class="tr-mut">No numbers logged</span>'}</div><div class="tr-l2 tr-mut">${sub || '&nbsp;'}</div></div></div>
    <div class="tr-note">${r.notes ? '"' + escHtml(r.notes) + '"' : ''}</div>
    <div class="tr-change">${ch.length ? `Changed from the brew before: <b>${ch.join(', ')}</b>` : prev ? 'Same settings as the brew before' : 'First brew of this coffee'}</div></div>`;
}
// Tap, hold and slide on either chart; arrow keys too. Listeners live on the container, which is never replaced.
function wireTrendPointer(container) {
  if (container.dataset.wired) return;
  container.dataset.wired = '1';
  const pick = e => {
    const t = trendState, svg = e.target.closest && e.target.closest('.tr-plot'); if (!t || !svg) return null;
    const r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) / r.width * TREND_W, N = t.brews.length;
    let best = 0, bd = Infinity; for (let i = 0; i < N; i++) { const d = Math.abs(trendX(i, N) - vx); if (d < bd) { bd = d; best = i; } }
    return best;
  };
  let active = false;
  container.addEventListener('pointerdown', e => {
    const i = pick(e); if (i == null) return;
    active = true; trendState.holding = true; trendState.sel = i;
    try { container.setPointerCapture(e.pointerId); } catch(err) {}
    drawTrend();
  });
  container.addEventListener('pointermove', e => {
    if (!active || !trendState) return;
    const svg = container.querySelector('.tr-plot'); if (!svg) return;
    const r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) / r.width * TREND_W, N = trendState.brews.length;
    let best = 0, bd = Infinity; for (let i = 0; i < N; i++) { const d = Math.abs(trendX(i, N) - vx); if (d < bd) { bd = d; best = i; } }
    if (best !== trendState.sel) { trendState.sel = best; if (navigator.vibrate) navigator.vibrate(5); drawTrend(); }
  });
  const end = () => { if (!active) return; active = false; if (trendState) { trendState.holding = false; drawTrend(); } };
  container.addEventListener('pointerup', end); container.addEventListener('pointercancel', end);
  container.addEventListener('keydown', e => {
    if (!trendState || !e.target.closest('.tr-box') || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault(); trendState.sel = Math.max(0, Math.min(trendState.brews.length - 1, trendState.sel + (e.key === 'ArrowRight' ? 1 : -1)));
    drawTrend(); container.querySelector('.tr-box')?.focus();
  });
}
