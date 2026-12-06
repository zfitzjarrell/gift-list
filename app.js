'use strict';
/* ---------- storage ---------- */
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('giftlist', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('items')) d.createObjectStore('items', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('inbox')) d.createObjectStore('inbox', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const d = await openDB();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    let out;
    if (req) req.onsuccess = () => { out = req.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
  });
}
const dbAll = (s) => tx(s, 'readonly', (st) => st.getAll());
const dbPut = (s, v) => tx(s, 'readwrite', (st) => st.put(v));
const dbDel = (s, k) => tx(s, 'readwrite', (st) => st.delete(k));
const dbClear = (s) => tx(s, 'readwrite', (st) => st.clear());

const DEFAULTS = {
  people: ['Wife', 'Daughter'],
  holidays: ['Christmas', 'Hanukkah', "Valentine's Day", 'Easter', "Mother's Day", "Father's Day", 'Anniversary', 'Other'],
};
function loadSettings() {
  try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('gl-settings') || '{}')); }
  catch { return { ...DEFAULTS }; }
}
let settings = loadSettings();
function saveSettings() { try { localStorage.setItem('gl-settings', JSON.stringify(settings)); } catch {} }

/* ---------- helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const TYPE_LABEL = { holiday: 'Holiday', birthday: 'Birthday', asked: 'Just asked' };
const TYPE_ICON = { holiday: '🎄', birthday: '🎂', asked: '🛒' };

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 1800);
}

function upcomingHoliday() {
  const d = new Date(), m = d.getMonth() + 1, day = d.getDate(), y = d.getFullYear();
  const cal = [[2, 14, "Valentine's Day"], [5, 12, "Mother's Day"], [6, 18, "Father's Day"], [12, 25, 'Christmas']];
  for (const [mm, dd, n] of cal) if (m < mm || (m === mm && day <= dd)) return { name: n, year: y };
  return { name: "Valentine's Day", year: y + 1 };
}

const URL_RE = /https?:\/\/[^\s<>"'()]+[^\s<>"'().,!?;:]/gi;
function extractUrls(text) { return [...new Set((String(text || '').match(URL_RE) || []))]; }

function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }

// Guess a readable product name from the URL path (works well for Amazon, Target, Etsy, etc.)
function titleFromUrl(u) {
  try {
    const url = new URL(u);
    const segs = url.pathname.split('/').map(decodeURIComponent).filter(Boolean);
    let best = '';
    for (const s of segs) {
      const clean = s.replace(/\.(html?|php|aspx?)$/i, '');
      const words = clean.split(/[-_+]+/).filter((w) => w && !/^\d+$/.test(w) && !/^[A-Z0-9]{8,}$/.test(w));
      if (words.length >= 2 && words.join(' ').length > best.length) best = words.join(' ');
    }
    if (best) return best.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 90);
    return hostOf(u) || 'Untitled item';
  } catch { return 'Untitled item'; }
}

async function shrinkImage(blob, max = 1100) {
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((r) => c.toBlob((b) => r(b || blob), 'image/jpeg', 0.82));
  } catch { return blob; }
}

function occLabel(it) {
  if (it.occType === 'holiday') return `${it.occName || 'Holiday'} ${it.year || ''}`.trim();
  if (it.occType === 'birthday') return `${it.person ? it.person + "'s " : ''}Birthday ${it.year || ''}`.trim();
  return 'Just asked';
}

/* ---------- state + render ---------- */
let items = [];
const filter = { type: 'all', person: 'all', bought: false, q: '' };
let objUrls = [];
function thumbUrl(blob) { const u = URL.createObjectURL(blob); objUrls.push(u); return u; }

// Older items stored a single `url` / `image`; now each gift holds lists of both.
function normalize(it) {
  const n = { ...it };
  n.links = Array.isArray(it.links) ? it.links.filter(Boolean) : (it.url ? [it.url] : []);
  n.images = Array.isArray(it.images) ? it.images.filter(Boolean) : (it.image ? [it.image] : []);
  delete n.url; delete n.image;
  return n;
}
const isPlaceholderTitle = (t) => !t || /^(screenshot|picture|untitled item)\b/i.test(t);

async function refresh() { items = (await dbAll('items')).map(normalize); render(); }

function renderChips() {
  const types = [['all', 'All'], ['holiday', '🎄 Holiday'], ['birthday', '🎂 Birthday'], ['asked', '🛒 Just asked']];
  $('#typeChips').innerHTML = types.map(([v, l]) =>
    `<button class="chip ${filter.type === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('');
  const people = ['all', ...settings.people];
  $('#personChips').innerHTML = people.map((p) =>
    `<button class="chip ${filter.person === p ? 'on' : ''}" data-v="${esc(p)}">${p === 'all' ? 'Everyone' : 'For ' + esc(p)}</button>`).join('');
  $('#btnBought').style.background = filter.bought ? 'var(--green)' : '';
  $('#btnBought').style.color = filter.bought ? '#08130d' : '';
}

function linkMeta(it) {
  if (!it.links.length) return '';
  return esc(hostOf(it.links[0])) + (it.links.length > 1 ? ` +${it.links.length - 1}` : '');
}

function render() {
  renderChips();
  objUrls.forEach((u) => URL.revokeObjectURL(u)); objUrls = [];
  const q = filter.q.toLowerCase();
  const shown = items.filter((it) =>
    (filter.type === 'all' || it.occType === filter.type) &&
    (filter.person === 'all' || it.person === filter.person) &&
    (filter.bought || it.status !== 'bought') &&
    (!q || [it.title, it.notes, it.links.join(' '), it.person, occLabel(it)].join(' ').toLowerCase().includes(q)));

  if (!shown.length) {
    $('#list').innerHTML = items.length
      ? `<div class="empty"><b>Nothing here</b>Try a different filter${filter.bought ? '' : ', or tap ✓ to show bought items'}.</div>`
      : `<div class="empty"><b>No gifts yet</b>Open a link or picture in Messages or Gmail → <b style="display:inline">Share</b> → <b style="display:inline">Gift List</b>.<br><br>Or tap ＋ Add.</div>`;
    return;
  }
  const groups = new Map();
  for (const it of shown) {
    const k = occLabel(it);
    if (!groups.has(k)) groups.set(k, { type: it.occType, items: [], latest: 0 });
    const g = groups.get(k); g.items.push(it); g.latest = Math.max(g.latest, it.created);
  }
  const ordered = [...groups.entries()].sort((a, b) => b[1].latest - a[1].latest);
  $('#list').innerHTML = ordered.map(([label, g]) => {
    g.items.sort((a, b) => (a.status === 'bought') - (b.status === 'bought') || b.created - a.created);
    const left = g.items.filter((i) => i.status !== 'bought').length;
    return `<section class="group"><h2><span class="dot" style="background:var(--${g.type})"></span>${esc(label)} · ${left} to buy</h2>
      ${g.items.map((it) => `
        <div class="card ${it.status === 'bought' ? 'bought' : ''}" data-id="${it.id}">
          <div class="thumb" style="${it.images[0] ? `background-image:url(${thumbUrl(it.images[0])})` : ''}">${it.images[0] ? (it.images.length > 1 ? `<span class="badge">${it.images.length}</span>` : '') : TYPE_ICON[it.occType] || '🎁'}</div>
          <div class="body">
            <div class="ttl">${esc(it.title)}</div>
            <div class="meta">${[it.person && 'For ' + esc(it.person), it.price && esc(it.price), linkMeta(it)].filter(Boolean).join(' · ')}</div>
            ${it.notes ? `<div class="meta">“${esc(it.notes)}”</div>` : ''}
          </div>
          <button class="check ${it.status === 'bought' ? 'on' : ''}" data-act="toggle" aria-label="Mark bought">✓</button>
        </div>`).join('')}
    </section>`;
  }).join('');
}

/* ---------- shared occasion fields ---------- */
function occasionHTML(o) {
  const year = o.year || new Date().getFullYear();
  return `
    <label class="f">For</label>
    <select class="in" name="person">${settings.people.map((p) => `<option ${p === o.person ? 'selected' : ''}>${esc(p)}</option>`).join('')}
      <option value="" ${!o.person ? 'selected' : ''}>(not set)</option></select>
    <label class="f">Occasion</label>
    <div class="seg" data-seg>
      ${['holiday', 'birthday', 'asked'].map((t) => `<button type="button" data-v="${t}" class="${o.occType === t ? 'on' : ''}">${TYPE_ICON[t]} ${TYPE_LABEL[t]}</button>`).join('')}
    </div>
    <input type="hidden" name="occType" value="${o.occType}">
    <div class="row" data-holiday style="margin-top:8px;${o.occType === 'holiday' ? '' : 'display:none'}">
      <select class="in" name="occName">${settings.holidays.map((h) => `<option ${h === o.occName ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>
    </div>
    <div class="row" data-year style="margin-top:8px;${o.occType === 'asked' ? 'display:none' : ''}">
      <input class="in" name="year" type="number" inputmode="numeric" value="${year}" aria-label="Year">
    </div>`;
}
function wireOccasion(form) {
  $('[data-seg]', form).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('[data-seg] button', form).forEach((x) => x.classList.toggle('on', x === b));
    form.occType.value = b.dataset.v;
    $('[data-holiday]', form).style.display = b.dataset.v === 'holiday' ? '' : 'none';
    $('[data-year]', form).style.display = b.dataset.v === 'asked' ? 'none' : '';
  });
}
function readOccasion(form) {
  const occType = form.occType.value;
  return {
    person: form.person.value,
    occType,
    occName: occType === 'holiday' ? form.occName.value : '',
    year: occType === 'asked' ? null : (parseInt(form.year.value, 10) || new Date().getFullYear()),
  };
}
function defaultOccasion() {
  const last = JSON.parse(localStorage.getItem('gl-last') || 'null');
  const up = upcomingHoliday();
  return last || { person: settings.people[0] || '', occType: 'holiday', occName: up.name, year: up.year };
}
function rememberOccasion(o) { try { localStorage.setItem('gl-last', JSON.stringify(o)); } catch {} }

/* ---------- add / edit item ---------- */
function openItem(it) {
  const isNew = !it;
  const o = it || { ...defaultOccasion(), title: '', links: [], images: [], price: '', notes: '', status: 'todo' };
  const images = [...o.images];
  const links = [...o.links];
  const form = $('#itemForm');
  form.innerHTML = `
    <h3>${isNew ? 'Add a gift' : 'Edit gift'}</h3>
    <label class="f" style="margin-top:0">Pictures</label>
    <div class="strip" id="imgStrip"></div>
    <input type="file" accept="image/*" id="imgFile" multiple hidden>
    <label class="f">Links</label>
    <div id="linkList"></div>
    <div class="row" style="gap:6px">
      <input class="in" name="newLink" type="url" inputmode="url" placeholder="Add a link (https://…)" style="flex:4">
      <button type="button" class="btn" id="pasteBtn" style="flex:1">Paste</button>
    </div>
    <label class="f">What is it?</label>
    <input class="in" name="title" placeholder="e.g. Black suede ankle boots, size 8" value="${esc(o.title)}">
    <div class="row">
      <div><label class="f">Price</label><input class="in" name="price" inputmode="decimal" placeholder="$" value="${esc(o.price)}"></div>
    </div>
    ${occasionHTML(o)}
    <label class="f">Notes (size, color…)</label>
    <textarea class="in" name="notes">${esc(o.notes)}</textarea>
    ${isNew ? '' : `<label class="toggle"><input type="checkbox" name="bought" ${o.status === 'bought' ? 'checked' : ''}> Bought</label>`}
    <div class="actions">
      ${isNew ? '' : '<button type="button" class="btn danger" id="delItem">Delete</button>'}
      <button type="button" class="btn" id="cancelItem">Cancel</button>
      <button type="submit" class="btn primary">Save</button>
    </div>`;

  const drawImages = () => {
    const strip = $('#imgStrip', form);
    strip.innerHTML = images.map((b, i) =>
      `<div class="tile" data-i="${i}" style="background-image:url(${thumbUrl(b)})"><button type="button" class="x" data-rm="${i}" aria-label="Remove picture">×</button></div>`).join('') +
      `<button type="button" class="tile add" id="addImg">＋<span>Picture</span></button>`;
  };
  const drawLinks = () => {
    $('#linkList', form).innerHTML = links.map((u, i) => `
      <div class="linkrow">
        <a href="${esc(u)}" target="_blank" rel="noopener">🔗 ${esc(hostOf(u) || u)} <span>↗</span></a>
        <button type="button" class="x" data-rml="${i}" aria-label="Remove link">×</button>
      </div>`).join('');
  };
  const addLink = (raw) => {
    const found = extractUrls(raw);
    const list = found.length ? found : (raw.trim() ? [raw.trim()] : []);
    for (const u of list) if (!links.includes(u)) links.push(u);
    if (list.length && isPlaceholderTitle(form.elements.title.value)) form.elements.title.value = titleFromUrl(list[0]);
    drawLinks();
  };
  drawImages(); drawLinks();
  wireOccasion(form);

  $('#imgStrip', form).addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { images.splice(+rm.dataset.rm, 1); drawImages(); return; }
    if (e.target.closest('#addImg')) $('#imgFile', form).click();
  });
  $('#imgFile', form).onchange = async (e) => {
    for (const f of e.target.files) images.push(await shrinkImage(f));
    e.target.value = ''; drawImages();
  };
  $('#linkList', form).addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rml]');
    if (rm) { links.splice(+rm.dataset.rml, 1); drawLinks(); }
  });
  form.newLink.addEventListener('change', () => { if (form.newLink.value.trim()) { addLink(form.newLink.value); form.newLink.value = ''; } });
  $('#pasteBtn', form).onclick = async () => {
    try { addLink(await navigator.clipboard.readText()); }
    catch { toast('Clipboard not available — long-press the box to paste'); }
  };
  $('#cancelItem', form).onclick = () => $('#dlgItem').close();
  if ($('#delItem', form)) $('#delItem', form).onclick = async () => {
    if (!confirm('Delete this gift?')) return;
    await dbDel('items', o.id); $('#dlgItem').close(); refresh(); toast('Deleted');
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (form.newLink.value.trim()) addLink(form.newLink.value);
    const occ = readOccasion(form);
    rememberOccasion(occ);
    const rec = {
      ...o, ...occ,
      id: o.id || uid(),
      title: form.elements.title.value.trim() || (links[0] ? titleFromUrl(links[0]) : 'Untitled item'),
      links, images,
      price: form.price.value.trim(),
      notes: form.notes.value.trim(),
      status: form.elements.bought?.checked ? 'bought' : 'todo',
      created: o.created || Date.now(),
      updated: Date.now(),
    };
    await dbPut('items', rec);
    $('#dlgItem').close(); refresh(); toast(isNew ? 'Added' : 'Saved');
  };
  $('#dlgItem').showModal();
}

/* ---------- incoming shares ---------- */
async function checkInbox() {
  const entries = await dbAll('inbox');
  if (!entries.length) return;
  const cands = [];
  let note = '';
  for (const en of entries) {
    const urls = extractUrls(`${en.url} ${en.text} ${en.title}`);
    const leftover = String(en.text || '').replace(URL_RE, '').trim();
    if (leftover && leftover.length < 300) note = note ? note + ' / ' + leftover : leftover;
    const imgs = en.images || [];
    if (urls.length === 1 && imgs.length === 1) {
      cands.push({ url: urls[0], image: imgs[0], title: titleFromUrl(urls[0]) });
    } else {
      urls.forEach((u) => cands.push({ url: u, image: null, title: titleFromUrl(u) }));
      imgs.forEach((im, i) => cands.push({ url: '', image: im, title: en.title || `Screenshot ${imgs.length > 1 ? i + 1 : ''}`.trim() }));
    }
    if (!urls.length && !imgs.length && leftover) cands.push({ url: '', image: null, title: leftover.slice(0, 90) });
  }
  history.replaceState(null, '', location.pathname);
  if (!cands.length) { await dbClear('inbox'); toast('Nothing to add from that share'); return; }
  openShare(cands, note);
}

function openShare(cands, note) {
  const o = defaultOccasion();
  const existing = items.filter((i) => i.status !== 'bought').sort((a, b) => (b.updated || b.created) - (a.updated || a.created)).slice(0, 25);
  let mode = 'new';
  const form = $('#shareForm');
  form.innerHTML = `
    <h3>Got ${cands.length} thing${cands.length > 1 ? 's' : ''}</h3>
    ${cands.map((c, i) => `
      <div class="cand">
        <input type="checkbox" name="pick" value="${i}" checked>
        <div class="thumb" data-thumb="${i}">${c.image ? '' : '🔗'}</div>
        <div style="flex:1;min-width:0">
          <input class="in" name="t${i}" value="${esc(c.title)}">
          <div class="small">${esc(c.url ? hostOf(c.url) : 'Picture')}</div>
        </div>
      </div>`).join('')}
    ${existing.length ? `
    <div class="seg" data-mode style="margin-top:6px">
      <button type="button" data-v="new" class="on">＋ New gift${cands.length > 1 ? 's' : ''}</button>
      <button type="button" data-v="existing">📎 Add to existing</button>
    </div>` : ''}
    <div data-newfields>
      ${cands.length > 1 ? `<label class="toggle"><input type="checkbox" name="combine"> Combine into one gift</label>` : ''}
      ${occasionHTML(o)}
    </div>
    <div data-existing style="display:none">
      <label class="f">Add to which gift?</label>
      ${existing.map((it, i) => `
        <label class="cand pickex">
          <input type="radio" name="target" value="${it.id}" ${i === 0 ? 'checked' : ''}>
          <div class="thumb" data-ex="${it.id}">${it.images[0] ? '' : TYPE_ICON[it.occType] || '🎁'}</div>
          <div style="flex:1;min-width:0">
            <div class="ttl" style="font-size:15px">${esc(it.title)}</div>
            <div class="small">${esc(occLabel(it))}${it.person ? ' · ' + esc(it.person) : ''}</div>
          </div>
        </label>`).join('')}
    </div>
    <label class="f">Notes</label>
    <textarea class="in" name="notes" placeholder="Size, color, anything she said…">${esc(note)}</textarea>
    <div class="actions">
      <button type="button" class="btn" id="shareCancel">Discard</button>
      <button type="submit" class="btn primary">Save</button>
    </div>`;
  cands.forEach((c, i) => { if (c.image) $(`[data-thumb="${i}"]`, form).style.backgroundImage = `url(${thumbUrl(c.image)})`; });
  existing.forEach((it) => { if (it.images[0]) $(`[data-ex="${it.id}"]`, form).style.backgroundImage = `url(${thumbUrl(it.images[0])})`; });
  wireOccasion(form);
  if ($('[data-mode]', form)) $('[data-mode]', form).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    mode = b.dataset.v;
    $$('[data-mode] button', form).forEach((x) => x.classList.toggle('on', x === b));
    $('[data-newfields]', form).style.display = mode === 'new' ? '' : 'none';
    $('[data-existing]', form).style.display = mode === 'existing' ? '' : 'none';
  });
  $('#shareCancel', form).onclick = async () => { await dbClear('inbox'); $('#dlgShare').close(); };

  form.onsubmit = async (e) => {
    e.preventDefault();
    const picks = $$('input[name=pick]:checked', form).map((x) => +x.value);
    if (!picks.length) { toast('Nothing selected'); return; }
    const chosen = picks.map((i) => ({ ...cands[i], title: form[`t${i}`].value.trim() || cands[i].title }));
    const newNote = form.notes.value.trim();
    const shrinkAll = async (list) => { const out = []; for (const c of list) if (c.image) out.push(await shrinkImage(c.image)); return out; };
    const bestTitle = (list) => (list.find((c) => c.url && !isPlaceholderTitle(c.title)) || list.find((c) => !isPlaceholderTitle(c.title)) || list[0]).title;

    if (mode === 'existing') {
      const id = (form.querySelector('input[name=target]:checked') || {}).value;
      const target = items.find((x) => x.id === id);
      if (!target) { toast('Pick a gift to add to'); return; }
      const rec = normalize(target);
      for (const c of chosen) if (c.url && !rec.links.includes(c.url)) rec.links.push(c.url);
      rec.images.push(...await shrinkAll(chosen));
      if (isPlaceholderTitle(rec.title)) rec.title = bestTitle(chosen);
      if (newNote && !(rec.notes || '').includes(newNote)) rec.notes = rec.notes ? `${rec.notes} / ${newNote}` : newNote;
      rec.updated = Date.now();
      await dbPut('items', rec);
      await dbClear('inbox');
      $('#dlgShare').close(); refresh(); toast(`Added to “${rec.title.slice(0, 30)}”`);
      return;
    }

    const occ = readOccasion(form);
    rememberOccasion(occ);
    const groupsToSave = form.elements.combine?.checked ? [chosen] : chosen.map((c) => [c]);
    let n = 0;
    for (const grp of groupsToSave) {
      await dbPut('items', {
        id: uid(), ...occ,
        title: bestTitle(grp),
        links: grp.map((c) => c.url).filter(Boolean),
        images: await shrinkAll(grp),
        price: '', notes: newNote, status: 'todo',
        created: Date.now() + n++, updated: Date.now(),
      });
    }
    await dbClear('inbox');
    $('#dlgShare').close(); refresh(); toast(`Added ${n} gift${n === 1 ? '' : 's'}`);
  };
  $('#dlgShare').showModal();
}

/* ---------- settings, export / import ---------- */
const blobToDataUrl = (b) => new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
const dataUrlToBlob = async (d) => (await fetch(d)).blob();

function openSettings() {
  const form = $('#settingsForm');
  form.innerHTML = `
    <h3>Settings</h3>
    <label class="f">People you buy for (comma separated)</label>
    <input class="in" name="people" value="${esc(settings.people.join(', '))}">
    <div class="hint">Use their names if you like, e.g. “Sarah, Emma”.</div>
    <label class="f">Holidays (comma separated)</label>
    <textarea class="in" name="holidays">${esc(settings.holidays.join(', '))}</textarea>
    <label class="f">Backup</label>
    <div class="actions" style="margin-top:0">
      <button type="button" class="btn" id="exp">⬇ Export backup</button>
      <button type="button" class="btn" id="imp">⬆ Import backup</button>
      <input type="file" id="impFile" accept="application/json,.json" hidden>
    </div>
    <div class="hint">Gifts are stored only on this phone. Export now and then to keep a copy.</div>
    <div class="actions">
      <button type="button" class="btn" id="setCancel">Close</button>
      <button type="submit" class="btn primary">Save</button>
    </div>`;
  $('#setCancel', form).onclick = () => $('#dlgSettings').close();
  $('#exp', form).onclick = async () => {
    const all = await dbAll('items');
    const out = [];
    for (const raw of all) { const it = normalize(raw); const imgs = []; for (const b of it.images) imgs.push(await blobToDataUrl(b)); out.push({ ...it, images: imgs }); }
    const blob = new Blob([JSON.stringify({ v: 2, settings, items: out })], { type: 'application/json' });
    const name = `gift-list-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Gift List backup' }); return; } catch {}
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  };
  $('#imp', form).onclick = () => $('#impFile', form).click();
  $('#impFile', form).onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      for (const raw of data.items || []) { const it = normalize(raw); const imgs = []; for (const d of it.images) imgs.push(typeof d === 'string' ? await dataUrlToBlob(d) : d); await dbPut('items', { ...it, images: imgs }); }
      if (data.settings) { settings = Object.assign({}, DEFAULTS, data.settings); saveSettings(); }
      $('#dlgSettings').close(); refresh(); toast(`Imported ${(data.items || []).length} gifts`);
    } catch { toast('That file could not be read'); }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const split = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
    settings.people = split(form.people.value);
    settings.holidays = split(form.holidays.value);
    if (!settings.holidays.length) settings.holidays = DEFAULTS.holidays;
    saveSettings();
    if (filter.person !== 'all' && !settings.people.includes(filter.person)) filter.person = 'all';
    $('#dlgSettings').close(); render();
  };
  $('#dlgSettings').showModal();
}

/* ---------- events ---------- */
$('#typeChips').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (b) { filter.type = b.dataset.v; render(); } });
$('#personChips').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (b) { filter.person = b.dataset.v; render(); } });
$('#q').addEventListener('input', (e) => { filter.q = e.target.value; render(); });
$('#btnBought').onclick = () => { filter.bought = !filter.bought; render(); toast(filter.bought ? 'Showing bought items' : 'Hiding bought items'); };
$('#btnSettings').onclick = openSettings;
$('#fab').onclick = () => openItem(null);
$('#list').addEventListener('click', async (e) => {
  const card = e.target.closest('.card'); if (!card) return;
  const it = items.find((x) => x.id === card.dataset.id); if (!it) return;
  if (e.target.closest('[data-act=toggle]')) {
    it.status = it.status === 'bought' ? 'todo' : 'bought'; it.updated = Date.now();
    await dbPut('items', it); render(); toast(it.status === 'bought' ? 'Marked bought 🎉' : 'Back on the list');
  } else openItem(it);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkInbox(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
refresh().then(checkInbox);
