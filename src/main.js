import './style.css';
import data from './menu.json';
import extra from './new-items.json';
import { api, imageUrl, whenSignedOut } from './api.js';

// Talabat items first, then the items from the shop price list that are not on Talabat.
const items = [...data.items, ...extra.items];
const byId = new Map(items.map((it) => [it.id, it]));
// Two image boxes per item: 1 = "New image", 2 = "New image 2" (the newer round).
const SLOTS = [1, 2];
const SLOT_LABEL = { 1: 'New image', 2: 'New image 2' };
const store = { 1: new Map(), 2: new Map() }; // slot -> (id -> { path, thumb, type, by, at })
const busy = new Set(); // "slot:id" keys uploading right now
const key = (slot, id) => `${slot}:${id}`;
const parseKey = (k) => {
  const [slot, id] = String(k).split(':').map(Number);
  return { slot, id };
};
const rowsById = new Map();
let me = null;
const canEdit = () => me && (me.role === 'editor' || me.role === 'developer');

const $ = (s, el = document) => el.querySelector(s);
const rowsEl = $('#rows');
const NAME_LANG_KEY = 'bis:nameLang';

// ---------- helpers ----------
const money = (n) => (n == null ? '—' : `EGP ${Number(n).toFixed(2)}`);
const talabatThumb = (src, w) => `${src}${src.includes('?') ? '&' : '?'}width=${w}`;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function extOf(type, name = '') {
  if (EXT[type]) return EXT[type];
  const m = /\.([a-z0-9]{2,5})$/i.exec(name);
  return m ? m[1].toLowerCase() : 'jpg';
}

function safeName(s) {
  return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
}

const WHEN = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const when = (t) => (t ? WHEN.format(new Date(t)) : '');

function fileName(it, type) {
  return `${safeName($('#nameLang').value === 'en' ? it.nameEn : it.nameAr) || it.id}.${extOf(type)}`;
}

// Loose match so "ساندوتش" = "ساندويتش", "أ/إ/ا", "ة/ه", "ى/ي", case and punctuation.
function norm(s) {
  return s
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ساندويتش|سندويتش|سندوتش/g, 'ساندوتش')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function saveFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function fetchImage(slot, id) {
  const e = store[slot].get(id);
  const r = await fetch(imageUrl(e.path), { credentials: 'same-origin' });
  if (!r.ok) throw new Error('Could not load the image.');
  return r.blob();
}

let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

function formError(form, msg) {
  const p = $('.form-error', form);
  p.textContent = msg || '';
  p.hidden = !msg;
}

// ---------- table ----------
function rowHTML(raw, i) {
  const it = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === 'string' ? esc(v) : v]));
  const edit = canEdit();
  return `
    <td class="c-num">${i + 1}</td>
    <td class="c-img">
      ${
        raw.image
          ? `<button type="button" class="imgbtn" data-view="${it.image}" aria-label="View Talabat image">
              <img src="${talabatThumb(raw.image, 192)}" alt="" width="96" height="64" loading="lazy" decoding="async" />
            </button>`
          : '<span class="no-talabat">Not on Talabat</span>'
      }
    </td>
    <td class="c-title">
      <span class="cat">${it.catEn} · <bdi>${it.catAr}</bdi></span>
      <strong dir="rtl" lang="ar">${it.nameAr}</strong>
      <span class="en">${it.nameEn}</span>
    </td>
    <td class="c-desc">
      <p dir="rtl" lang="ar">${it.descAr || '—'}</p>
      <p class="en">${it.descEn || ''}</p>
    </td>
    <td class="c-price"><s>${money(it.regular)}</s></td>
    <td class="c-price sale">${money(it.sale)}</td>
    ${SLOTS.map((slot) => boxHTML(it.id, slot, edit)).join('')}`;
}

function boxHTML(id, slot, edit) {
  const k = key(slot, id);
  return `
    <td class="c-new slot-${slot}">
      ${
        edit
          ? `<label class="drop" data-drop="${k}" tabindex="0">
              <input type="file" accept="image/*" data-file="${k}" hidden />
              <span class="ph">Click, drop, or hover + Ctrl+V</span>
              <img class="preview" alt="" loading="lazy" decoding="async" hidden />
              <span class="spin" hidden>Uploading…</span>
            </label>`
          : `<button type="button" class="drop" data-open="${k}">
              <span class="ph">No image yet</span>
              <img class="preview" alt="" loading="lazy" decoding="async" hidden />
            </button>`
      }
      <div class="row-links">
        ${edit ? `<button type="button" class="link" data-paste="${k}">Paste</button>` : ''}
        <button type="button" class="link" data-open="${k}" hidden>View</button>
        <button type="button" class="link" data-dl="${k}" hidden>Download</button>
        ${
          edit
            ? `<button type="button" class="link" data-replace="${k}" hidden>Replace</button>
        <button type="button" class="link danger" data-remove="${k}" hidden>Remove</button>`
            : ''
        }
      </div>
      <span class="by"></span>
    </td>`;
}

function render() {
  rowsEl.textContent = '';
  rowsById.clear();
  const frag = document.createDocumentFragment();
  items.forEach((it, i) => {
    const tr = document.createElement('tr');
    tr.dataset.id = it.id;
    tr.innerHTML = rowHTML(it, i);
    rowsById.set(it.id, tr);
    frag.append(tr);
  });
  rowsEl.append(frag);
  items.forEach((it) => paintRow(it.id));
}

function paintRow(id) {
  const tr = rowsById.get(id);
  if (!tr) return;
  for (const slot of SLOTS) paintBox(tr, slot, id);
  tr.classList.toggle('done', store[2].has(id));
}

function paintBox(tr, slot, id) {
  const td = $(`.slot-${slot}`, tr);
  const e = store[slot].get(id);
  const isBusy = busy.has(key(slot, id));
  const img = $('.preview', td);
  if (e) {
    const src = imageUrl(e.thumb);
    if (img.getAttribute('src') !== src) img.src = src;
  } else {
    img.removeAttribute('src');
  }
  img.hidden = !e;
  $('.ph', td).hidden = !!e || isBusy;
  const spin = $('.spin', td);
  if (spin) spin.hidden = !isBusy;
  td.classList.toggle('has', !!e);
  td.classList.toggle('busy', isBusy);
  const box = $('label[data-drop]', td);
  if (box) box.title = e ? 'Click to view · drop or paste a new file to replace it' : 'Click to upload · drop a file · hover and press Ctrl+V';
  for (const sel of ['[data-remove]', '[data-replace]', '[data-dl]', '.row-links [data-open]']) {
    const b = $(sel, td);
    if (b) b.hidden = !e || isBusy;
  }
  $('.by', td).textContent = e ? [e.by && `by ${e.by}`, when(e.at)].filter(Boolean).join(' · ') : '';
}

function paintProgress() {
  for (const slot of SLOTS) {
    const done = store[slot].size;
    $(`#doneCount${slot}`).textContent = done;
    $(`#progressBar${slot}`).style.width = `${(done / items.length) * 100}%`;
  }
  $('#downloadAll').disabled = store[Number($('#dlSlot').value)].size === 0;
}

function applyFilters() {
  const q = norm($('#search').value);
  const cat = $('#category').value;
  const st = $('#status').value;
  let shown = 0;
  for (const it of items) {
    const [want, slot] = st ? st.split(':') : [];
    const has = !!st && store[slot].has(it.id);
    const ok =
      (!cat || it.catEn === cat) &&
      (!st || (want === 'done' ? has : !has)) &&
      (!q || norm(`${it.nameAr} ${it.nameEn} ${it.descAr} ${it.descEn}`).includes(q));
    rowsById.get(it.id).hidden = !ok;
    if (ok) shown++;
  }
  $('#empty').hidden = shown > 0;
}

const refresh = () => {
  paintProgress();
  applyFilters();
};

// ---------- image actions ----------
// Table previews use a small WebP made in the browser; downloads always use the original.
async function makeThumb(file) {
  try {
    const bmp = await createImageBitmap(file);
    const w = Math.min(480, bmp.width);
    const h = Math.round((bmp.height / bmp.width) * w);
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close();
    return await c.convertToBlob({ type: 'image/webp', quality: 0.82 });
  } catch {
    return null;
  }
}

async function setImage(slot, id, file) {
  if (!canEdit()) return;
  if (!file || !file.type.startsWith('image/')) return toast('That file is not an image.');
  const k = key(slot, id);
  if (busy.has(k)) return;
  busy.add(k);
  paintRow(id);
  try {
    const { upload } = await import('@vercel/blob/client');
    const opts = { access: 'private', handleUploadUrl: '/api/upload' };
    const ext = extOf(file.type, file.name);
    const thumbBlob = await makeThumb(file);
    const [full, thumb] = await Promise.all([
      upload(`images/${id}/original.${ext}`, file, { ...opts, contentType: file.type }),
      thumbBlob ? upload(`images/${id}/thumb.webp`, thumbBlob, { ...opts, contentType: 'image/webp' }) : null,
    ]);
    const { image } = await api('images', {
      method: 'POST',
      body: { id, slot, path: full.pathname, thumb: thumb ? thumb.pathname : full.pathname, type: file.type },
    });
    store[slot].set(id, image);
    flash(slot, id);
  } catch (e) {
    toast(e.message?.includes('role') ? e.message : `Upload failed: ${e.message || 'try again.'}`, 6000);
  } finally {
    busy.delete(k);
    paintRow(id);
    refresh();
  }
}

async function removeImage(slot, id) {
  const it = byId.get(id);
  if (!confirm(`Remove the ${SLOT_LABEL[slot]} for "${it.nameAr}"?`)) return;
  const k = key(slot, id);
  busy.add(k);
  paintRow(id);
  try {
    await api('images', { method: 'DELETE', body: { id, slot } });
    store[slot].delete(id);
  } catch (e) {
    toast(e.message, 6000);
  } finally {
    busy.delete(k);
    paintRow(id);
    refresh();
  }
}

async function downloadOne(slot, id, btn) {
  btn.disabled = true;
  try {
    const e = store[slot].get(id);
    saveFile(await fetchImage(slot, id), fileName(byId.get(id), e.type));
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
}

async function downloadAll() {
  const slot = Number($('#dlSlot').value);
  const images = store[slot];
  if (!images.size) return;
  const btn = $('#downloadAll');
  const label = btn.textContent;
  btn.disabled = true;
  try {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    const ids = items.filter((it) => images.has(it.id)).map((it) => it.id);
    let done = 0;
    const queue = [...ids];
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (queue.length) {
          const id = queue.shift();
          const blob = await fetchImage(slot, id);
          zip.file(fileName(byId.get(id), images.get(id).type), blob, { binary: true });
          btn.textContent = `Fetching ${++done}/${ids.length}…`;
        }
      }),
    );
    btn.textContent = 'Zipping…';
    // Images are already compressed, so STORE is much faster with the same size.
    const out = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    saveFile(out, `${safeName(data.store.name)} - ${SLOT_LABEL[slot]} (${ids.length}).zip`);
  } catch (e) {
    toast(`Download failed: ${e.message}`, 6000);
  } finally {
    btn.textContent = label;
    paintProgress();
  }
}

function openViewer(src) {
  const v = $('#viewer');
  $('img', v).src = src;
  v.showModal();
}

// ---------- table events ----------
rowsEl.addEventListener('change', (e) => {
  const k = e.target.dataset.file;
  if (!k) return;
  const { slot, id } = parseKey(k);
  setImage(slot, id, e.target.files[0]).finally(() => (e.target.value = ''));
});

function openImage(slot, id) {
  if (store[slot].has(id)) openViewer(imageUrl(store[slot].get(id).path));
}

rowsEl.addEventListener('click', (e) => {
  // Once a box has an image, clicking it opens the image; Replace picks a new file.
  const box = e.target.closest('label[data-drop]');
  if (box && !e.target.matches('input')) {
    const { slot, id } = parseKey(box.dataset.drop);
    if (store[slot].has(id)) {
      e.preventDefault();
      openImage(slot, id);
      return;
    }
  }
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.view) return openViewer(t.dataset.view);
  const k = t.dataset.open || t.dataset.paste || t.dataset.remove || t.dataset.replace || t.dataset.dl;
  if (!k) return;
  const { slot, id } = parseKey(k);
  if (t.dataset.open) openImage(slot, id);
  else if (t.dataset.paste) pasteFromClipboard(slot, id);
  else if (t.dataset.remove) removeImage(slot, id);
  else if (t.dataset.replace) $(`input[data-file="${k}"]`, rowsById.get(id))?.click();
  else if (t.dataset.dl) downloadOne(slot, id, t);
});

// A file dropped on a box goes to that box; dropped anywhere else on the row it goes to New image 2.
// Dragging an image that is already on this page carries our own marker, so the drop can use the
// full-size original instead of the small preview the browser would hand over.
const INPAGE = 'application/x-bis-image';
const TALABAT = 'application/x-bis-talabat';
rowsEl.addEventListener('dragstart', (e) => {
  const box = e.target.closest?.('td.c-new');
  if (box && e.target.matches('img.preview')) {
    const k = box.querySelector('[data-drop], [data-open]')?.dataset.drop || box.querySelector('[data-open]')?.dataset.open;
    if (k) e.dataTransfer.setData(INPAGE, k);
  } else if (e.target.closest?.('.imgbtn')) {
    e.dataTransfer.setData(TALABAT, '1');
  }
});
const dropRow = (e) => {
  const types = e.dataTransfer?.types || [];
  const usable = types.includes('Files') || types.includes(INPAGE) || types.includes(TALABAT) || types.includes('text/uri-list');
  return canEdit() && usable ? e.target.closest('tr[data-id]') : null;
};
const dropBox = (e, tr) => e.target.closest('td.c-new') || $('.slot-2', tr);
let overRow = null;
let overBox = null;
function markRow(tr, td = null) {
  if (overBox !== td) {
    overBox?.classList.remove('drag-target');
    overBox = td;
    td?.classList.add('drag-target');
  }
  if (overRow === tr) return;
  overRow?.classList.remove('drag-over');
  overRow = tr;
  tr?.classList.add('drag-over');
}
rowsEl.addEventListener('dragover', (e) => {
  const tr = dropRow(e);
  if (!tr) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  markRow(tr, dropBox(e, tr));
});
rowsEl.addEventListener('dragleave', (e) => {
  if (overRow && !overRow.contains(e.relatedTarget)) markRow(null);
});
rowsEl.addEventListener('drop', (e) => {
  const tr = dropRow(e);
  markRow(null);
  if (!tr) return;
  e.preventDefault();
  const slot = dropBox(e, tr).classList.contains('slot-1') ? 1 : 2;
  const id = Number(tr.dataset.id);
  const dt = e.dataTransfer;
  const from = dt.getData(INPAGE);
  if (from) return copyImage(parseKey(from), slot, id);
  if (dt.getData(TALABAT)) return toast('Talabat photos can’t be copied by dragging. Save it to your computer first, then drop the file.', 6000);
  const file = [...dt.files].find((f) => f.type.startsWith('image/')) || dt.files[0];
  if (file) return setImage(slot, id, file);
  toast('That drop had no image file. Save the image to your computer first, then drop or paste it.', 6000);
});

// Copies the full-size original from one box to another (never the small preview).
async function copyImage(src, slot, id) {
  if (src.slot === slot && src.id === id) return;
  const e = store[src.slot].get(src.id);
  if (!e) return;
  try {
    const blob = await fetchImage(src.slot, src.id);
    const type = blob.type && blob.type.startsWith('image/') ? blob.type : e.type;
    await setImage(slot, id, new File([blob], `copy.${extOf(type)}`, { type }));
  } catch (err) {
    toast(`Copy failed: ${err.message}`, 6000);
  }
}
// A file dropped outside a row is ignored instead of opening in the tab.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  markRow(null);
  if (!e.target.closest('tr[data-id]')) e.preventDefault();
});

// ---------- paste ----------
// Ctrl+V goes to the box under the mouse, or else the focused box.
let hoverKey = null;
rowsEl.addEventListener('pointerover', (e) => {
  const z = e.target.closest('td.c-new')?.querySelector('label[data-drop]');
  hoverKey = z ? z.dataset.drop : null;
});
rowsEl.addEventListener('pointerleave', () => (hoverKey = null));

function flash(slot, id) {
  const z = $(`.slot-${slot} .drop`, rowsById.get(id));
  z?.classList.add('pasted');
  setTimeout(() => z?.classList.remove('pasted'), 700);
}

window.addEventListener('paste', (e) => {
  if (!canEdit() || document.querySelector('dialog[open]')) return;
  const focused = document.activeElement?.closest?.('label[data-drop]');
  const k = hoverKey ?? focused?.dataset.drop;
  if (!k) {
    if (!e.target.closest?.('input, textarea')) toast('Hover over an image box, then press Ctrl+V.');
    return;
  }
  const file = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'))?.getAsFile();
  if (!file) return toast('The clipboard has no image. Copy the image itself, not its file or link.');
  e.preventDefault();
  const { slot, id } = parseKey(k);
  setImage(slot, id, file);
});

async function pasteFromClipboard(slot, id) {
  if (!navigator.clipboard?.read) return toast('This browser blocks the Paste button. Hover the box and press Ctrl+V instead.');
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const blob = await item.getType(type);
      return setImage(slot, id, new File([blob], `pasted.${EXT[type] || 'png'}`, { type }));
    }
    toast('The clipboard has no image. Copy the image itself, not its file or link.');
  } catch {
    toast('Clipboard access was blocked. Allow it, or hover the box and press Ctrl+V.');
  }
}

// ---------- toolbar ----------
$('#downloadAll').addEventListener('click', downloadAll);
let searchTimer;
$('#search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(applyFilters, 120);
});
$('#category').addEventListener('change', applyFilters);
$('#status').addEventListener('change', applyFilters);
$('#dlSlot').addEventListener('change', paintProgress);
$('#nameLang').addEventListener('change', (e) => {
  try { localStorage.setItem(NAME_LANG_KEY, e.target.value); } catch {}
});

// ---------- dialogs ----------
document.addEventListener('click', (e) => {
  const d = e.target.closest('dialog');
  if (d && (e.target.matches('[data-close]') || e.target === d)) d.close();
});

// Login
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const btn = $('button[type=submit]', f);
  formError(f);
  btn.disabled = true;
  try {
    const { user } = await api('session', { method: 'POST', body: { email: f.elements.email.value, password: f.elements.password.value } });
    f.reset();
    await enter(user);
  } catch (err) {
    formError(f, err.message);
  } finally {
    btn.disabled = false;
  }
});

$('#logout').addEventListener('click', async () => {
  await api('session', { method: 'DELETE' }).catch(() => {});
  showLogin();
});

// Change password
$('#openPassword').addEventListener('click', () => {
  formError($('#passwordForm'));
  $('#passwordForm').reset();
  $('#password').showModal();
});
$('#passwordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  if (f.elements.next.value !== f.elements.again.value) return formError(f, 'The new passwords don’t match.');
  if (f.elements.next.value.length < 8) return formError(f, 'Use at least 8 characters.');
  try {
    await api('password', { method: 'POST', body: { current: f.elements.current.value, next: f.elements.next.value } });
    $('#password').close();
    toast('Password changed.');
  } catch (err) {
    formError(f, err.message);
  }
});

// People
const ROLE_LABEL = { developer: 'Developer', editor: 'Editor', viewer: 'Viewer' };

function issued(title, note, url) {
  $('#issuedTitle').textContent = title;
  $('#issuedNote').textContent = note;
  $('#issuedText').textContent = url;
  $('#issued').hidden = false;
  $('#issued').scrollIntoView({ block: 'nearest' });
}
$('#copyIssued').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#issuedText').textContent);
    toast('Link copied.');
  } catch {
    toast('Copy failed. Select the link and copy it.');
  }
});

const until = (ts) => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function renderLinks(links, users) {
  const name = (email) => users.find((u) => u.email === email)?.name || email;
  $('#linkRows').innerHTML = links.length
    ? links
        .map(
          (l) => `<tr data-link="${esc(l.id)}">
            <td>${l.kind === 'join' ? `Invite · ${ROLE_LABEL[l.role]}` : 'Password reset'}</td>
            <td>${esc(l.kind === 'join' ? `${l.name} · ${l.email}` : `${name(l.email)} · ${l.email}`)}</td>
            <td>${until(l.expiresAt)}</td>
            <td class="actions"><button type="button" class="link danger" data-cancel>Cancel link</button></td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="4" class="muted">No open links.</td></tr>';
}

async function loadPeople() {
  const tb = $('#peopleRows');
  tb.innerHTML = '<tr><td colspan="4" class="muted">Loading…</td></tr>';
  $('#linkRows').innerHTML = '';
  try {
    const { users, links } = await api('users');
    renderLinks(links, users);
    tb.innerHTML = users
      .map((u) =>
        u.role === 'developer'
          ? `<tr><td><span class="person"><span class="avatar sm">${avatarHTML(u)}</span>${esc(u.name)}</span></td><td>${esc(u.email)}</td><td><span class="role">Developer</span></td><td class="muted">You</td></tr>`
          : `<tr data-email="${esc(u.email)}">
              <td><span class="person"><span class="avatar sm">${avatarHTML(u)}</span><span data-name>${esc(u.name)}</span></span></td>
              <td>${esc(u.email)}</td>
              <td><select data-role aria-label="Role for ${esc(u.name)}">
                ${['editor', 'viewer'].map((r) => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}
              </select></td>
              <td class="actions">
                <button type="button" class="link" data-reset>Reset password link</button>
                <button type="button" class="link danger" data-del>Remove</button>
              </td>
            </tr>`,
      )
      .join('');
  } catch (err) {
    tb.innerHTML = `<tr><td colspan="4" class="form-error">${esc(err.message)}</td></tr>`;
  }
}

$('#openPeople').addEventListener('click', () => {
  $('#issued').hidden = true;
  formError($('#addForm'));
  $('#people').showModal();
  loadPeople();
});

$('#peopleRows').addEventListener('change', async (e) => {
  if (!e.target.matches('[data-role]')) return;
  const email = e.target.closest('tr').dataset.email;
  try {
    await api('users', { method: 'PATCH', body: { email, role: e.target.value } });
    toast(`Role changed to ${ROLE_LABEL[e.target.value]}.`);
  } catch (err) {
    toast(err.message, 6000);
    loadPeople();
  }
});

$('#peopleRows').addEventListener('click', async (e) => {
  const tr = e.target.closest('tr[data-email]');
  if (!tr) return;
  const email = tr.dataset.email;
  const name = $('[data-name]', tr).textContent;
  try {
    if (e.target.matches('[data-reset]')) {
      const { url } = await api('users', { method: 'POST', body: { kind: 'reset', email } });
      issued(`Password reset link for ${name}`, 'Send it to them. They open it and choose a new password. It works once and expires in 7 days.', url);
      loadPeople();
    } else if (e.target.matches('[data-del]')) {
      if (!confirm(`Remove ${name}? They lose access right away.`)) return;
      await api('users', { method: 'DELETE', body: { email } });
      toast(`${name} removed.`);
      loadPeople();
    }
  } catch (err) {
    toast(err.message, 6000);
  }
});

$('#linkRows').addEventListener('click', async (e) => {
  const tr = e.target.closest('tr[data-link]');
  if (!tr || !e.target.matches('[data-cancel]')) return;
  try {
    await api('users', { method: 'DELETE', body: { linkId: tr.dataset.link } });
    toast('Link cancelled. It no longer works.');
    loadPeople();
  } catch (err) {
    toast(err.message, 6000);
  }
});

$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  formError(f);
  try {
    const role = f.elements.role.value;
    const name = f.elements.name.value.trim();
    const email = f.elements.email.value.trim();
    const { url } = await api('users', { method: 'POST', body: { kind: 'join', role, name, email } });
    f.reset();
    issued(
      `${ROLE_LABEL[role]} invite link for ${name} (${email})`,
      'Send it to them however you like. They open it, choose a password, and they’re in. It works once and expires in 7 days.',
      url,
    );
    loadPeople();
  } catch (err) {
    formError(f, err.message);
  }
});

// ---------- profile picture ----------
const initial = (name) => esc((name || '?').trim().charAt(0).toUpperCase());
const avatarHTML = (u) => (u.avatar ? `<img src="${imageUrl(u.avatar)}" alt="" decoding="async" />` : initial(u.name));

function paintAvatars() {
  if (!me) return;
  $('#meAvatar').innerHTML = avatarHTML(me);
  $('#profileAvatar').innerHTML = avatarHTML(me);
  $('#profileRemove').hidden = !me.avatar;
  $('#profileUploadLabel').textContent = me.avatar ? 'Change picture' : 'Upload picture';
}

// Center-crop to a square and shrink to 256px WebP before upload.
async function squareAvatar(file) {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const c = new OffscreenCanvas(256, 256);
  c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
  bmp.close();
  return c.convertToBlob({ type: 'image/webp', quality: 0.86 });
}

async function avatarRequest(method, blob) {
  const res = await fetch('/api/avatar', {
    method,
    credentials: 'same-origin',
    headers: blob ? { 'content-type': blob.type } : undefined,
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not save the picture.');
  return data.user;
}

const openProfile = () => {
  paintAvatars();
  $('#profile').showModal();
};
$('#openProfile').addEventListener('click', openProfile);
$('#meAvatar').addEventListener('click', openProfile);

$('#profileFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (!file.type.startsWith('image/')) return toast('That file is not an image.');
  const label = $('#profileUploadLabel');
  label.textContent = 'Saving…';
  try {
    me = { ...me, ...(await avatarRequest('POST', await squareAvatar(file))) };
    toast('Profile picture saved.');
  } catch (err) {
    toast(err.message, 6000);
  } finally {
    paintAvatars();
  }
});

$('#profileRemove').addEventListener('click', async () => {
  try {
    me = { ...me, ...(await avatarRequest('DELETE')) };
    toast('Profile picture removed.');
  } catch (err) {
    toast(err.message, 6000);
  } finally {
    paintAvatars();
  }
});

// ---------- sidebar collapse ----------
const SIDE_KEY = 'bis:sideCollapsed';
function setSide(collapsed) {
  $('#app').classList.toggle('collapsed', collapsed);
  const t = $('#toggleSide');
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  t.title = label;
  t.setAttribute('aria-label', label);
  t.setAttribute('aria-expanded', String(!collapsed));
  try { localStorage.setItem(SIDE_KEY, collapsed ? '1' : '0'); } catch {}
}
$('#toggleSide').addEventListener('click', () => setSide(!$('#app').classList.contains('collapsed')));
try { setSide(localStorage.getItem(SIDE_KEY) === '1'); } catch { setSide(false); }

// ---------- join / reset links ----------
const linkToken = new URLSearchParams(location.search).get('link');
let linkKind = null;

async function showLinkForm() {
  const f = $('#joinForm');
  $('#loginForm').hidden = true;
  f.hidden = false;
  $('#login').hidden = false;
  $('#app').hidden = true;
  document.body.classList.remove('booting');
  try {
    const l = await api(`join?t=${encodeURIComponent(linkToken)}`);
    linkKind = l.kind;
    $('#joinName').textContent = l.name;
    $('#joinEmail').textContent = l.email;
    $('#joinRole').textContent = ROLE_LABEL[l.role] || '';
    f.elements.username.value = l.email;
    $('#joinWho').hidden = false;
    const join = l.kind === 'join';
    $('#joinIntro').textContent = join ? 'You’re invited. Choose a password to finish your account.' : 'Choose a new password for your account.';
    $('#pwLabel').textContent = join ? 'Choose a password' : 'New password';
    $('#joinBtn').textContent = join ? 'Create my account' : 'Save password';
    f.elements.password.focus();
  } catch (err) {
    $('#joinIntro').textContent = err.message;
    for (const el of f.querySelectorAll('label, #joinBtn')) el.hidden = true;
  }
}

$('#joinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  formError(f);
  const pw = f.elements.password.value;
  if (pw.length < 8) return formError(f, 'Use at least 8 characters.');
  if (pw !== f.elements.again.value) return formError(f, 'The passwords don’t match.');
  const btn = $('#joinBtn');
  btn.disabled = true;
  try {
    const { user } = await api('join', { method: 'POST', body: { t: linkToken, password: pw } });
    history.replaceState(null, '', location.pathname);
    f.reset();
    f.hidden = true;
    $('#loginForm').hidden = false;
    await enter(user);
    toast(linkKind === 'join' ? `Welcome, ${user.name}!` : 'Password saved.');
  } catch (err) {
    formError(f, err.message);
  } finally {
    btn.disabled = false;
  }
});

// ---------- session ----------
function showLogin() {
  me = null;
  store[1].clear();
  store[2].clear();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  $('#app').hidden = true;
  $('#login').hidden = false;
  document.body.classList.remove('booting');
  $("#loginForm").elements.email.focus();
}
whenSignedOut(showLogin);

async function enter(user) {
  me = user;
  document.body.dataset.role = user.role;
  $('#meName').textContent = user.name;
  paintAvatars();
  $('#meRole').textContent = ROLE_LABEL[user.role];
  $('#login').hidden = true;
  $('#app').hidden = false;
  document.body.classList.remove('booting');
  render();
  refresh();
  try {
    const res = await api('images');
    for (const [slot, map] of [[1, res.images], [2, res.images2 || {}]]) {
      store[slot].clear();
      for (const [id, e] of Object.entries(map)) if (byId.has(Number(id))) store[slot].set(Number(id), e);
    }
    items.forEach((it) => paintRow(it.id));
    refresh();
  } catch (err) {
    if (err.status !== 401) toast(`Could not load images: ${err.message}`, 8000);
  }
}

// ---------- boot ----------
$('#storeName').textContent = data.store.name;
$('#storeLink').href = data.store.url;
document.querySelectorAll('.totalCount').forEach((el) => (el.textContent = items.length));
try { $('#nameLang').value = localStorage.getItem(NAME_LANG_KEY) || 'ar'; } catch {}
const cats = [...new Map(items.map((it) => [it.catEn, it.catAr])).entries()];
$('#category').insertAdjacentHTML(
  'beforeend',
  cats.map(([en, ar]) => `<option value="${esc(en)}">${esc(en)} · ${esc(ar)} (${items.filter((i) => i.catEn === en).length})</option>`).join(''),
);

if (linkToken) {
  showLinkForm();
} else {
  api('session')
    .then(({ user }) => enter(user))
    .catch(showLogin);
}
