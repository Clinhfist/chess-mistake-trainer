// IndexedDB: games, cards, evals (кеш рушія), sessions
let dbp;
const open = () => dbp ||= new Promise((res, rej) => {
  const r = indexedDB.open('chess-mistake-trainer', 3);
  r.onupgradeneeded = () => ['games', 'cards', 'evals', 'sessions', 'pending', 'brilliants'].forEach(n => { if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n, { keyPath: 'id' }); });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function tx(store, mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const q = fn(t.objectStore(store));
    t.oncomplete = () => res(q && q.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
export const get = (s, k) => tx(s, 'readonly', o => o.get(k));
export const put = (s, v) => tx(s, 'readwrite', o => o.put(v));
export const all = s => tx(s, 'readonly', o => o.getAll());
export const del = (s, k) => tx(s, 'readwrite', o => o.delete(k));
export const clear = s => tx(s, 'readwrite', o => o.clear());
export async function putMany(s, arr) {
  if (!arr.length) return;
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(s, 'readwrite');
    const o = t.objectStore(s);
    arr.forEach(v => o.put(v));
    t.oncomplete = () => res();
    t.onerror = t.onabort = () => rej(t.error);
  });
}
export async function exportAll() {
  return { version: 1, exportedAt: Date.now(), games: await all('games'), cards: await all('cards'), sessions: await all('sessions'), brilliants: await all('brilliants') };
}
export async function importAll(j) {
  if (!j || !Array.isArray(j.cards)) throw new Error('Невірний формат файлу бази');
  await putMany('games', j.games || []);
  await putMany('cards', j.cards);
  await putMany('sessions', j.sessions || []);
  await putMany('brilliants', j.brilliants || []);
  return j.cards.length;
}
