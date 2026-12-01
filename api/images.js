import { del } from '@vercel/blob';
import { route, json, body, HttpError } from './_lib/http.js';
import { requireRole } from './_lib/auth.js';
import { readJSON, updateJSON } from './_lib/store.js';
import menu from '../src/menu.json' with { type: 'json' };
import extra from '../src/new-items.json' with { type: 'json' };

export const IMAGES_PATH = 'data/images.json';
// Each item has two boxes: 1 = "New image" (first round), 2 = "New image 2" (the newer round).
const SLOT_PATHS = { 1: IMAGES_PATH, 2: 'data/images-2.json' };
const slotPath = (v) => SLOT_PATHS[Number(v ?? 1)] || (() => { throw new HttpError(400, 'Unknown image box.'); })();
const ITEM_IDS = new Set([...menu.items, ...extra.items].map((i) => String(i.id)));

// Paths are only usable through /api/image, which checks the session.
const view = (e) => ({ path: e.path, thumb: e.thumb || e.path, type: e.type, by: e.by, at: e.at });

function checkItem(id) {
  const s = String(id ?? '');
  if (!ITEM_IDS.has(s)) throw new HttpError(400, 'Unknown item.');
  return s;
}

// Map of item id -> { path, thumb, type, size, by, at }.
export const GET = route(async (req) => {
  await requireRole(req, 'viewer');
  const [one, two] = await Promise.all([readJSON(SLOT_PATHS[1], {}), readJSON(SLOT_PATHS[2], {})]);
  const map = (d) => Object.fromEntries(Object.entries(d).map(([id, e]) => [id, view(e)]));
  return json({ images: map(one.data), images2: map(two.data) });
});

// Called after the browser uploaded the files to Blob: point the item at them.
export const POST = route(async (req) => {
  const me = await requireRole(req, 'editor');
  const b = await body(req);
  const id = checkItem(b.id);
  const path = slotPath(b.slot);
  for (const p of [b.path, b.thumb]) {
    if (typeof p !== 'string' || !p.startsWith(`images/${id}/`)) throw new HttpError(400, 'Invalid upload path.');
  }
  const entry = { path: b.path, thumb: b.thumb, type: String(b.type || 'image/jpeg'), by: me.name, at: Date.now() };
  // A retried write can see its own entry; never treat that as the old image.
  let old;
  await updateJSON(path, {}, (d) => {
    if (d[id] && d[id].path !== entry.path) old = d[id];
    d[id] = entry;
  });
  if (old) await del([old.path, old.thumb].filter(Boolean)).catch(() => {});
  return json({ image: view(entry) });
});

export const DELETE = route(async (req) => {
  await requireRole(req, 'editor');
  const b = await body(req);
  const id = checkItem(b.id);
  const { result: old } = await updateJSON(slotPath(b.slot), {}, (d) => {
    const prev = d[id];
    delete d[id];
    return prev;
  });
  if (old) await del([old.path, old.thumb].filter(Boolean)).catch(() => {});
  return json({ ok: true });
});
