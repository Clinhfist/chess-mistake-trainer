// Обгортка Stockfish (WASM, Web Worker, UCI) з послідовною чергою запитів
let worker = null, ready = null, listener = null, failCb = null, chain = Promise.resolve();
const send = c => worker.postMessage(c);
function waitFor(prefix, ms) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => { listener = null; failCb = null; rej(new Error('Таймаут відповіді рушія')); }, ms);
    failCb = e => { clearTimeout(t); rej(e); };
    listener = l => { if (l.startsWith(prefix)) { clearTimeout(t); listener = null; failCb = null; res(l); } };
  });
}
export function initEngine() {
  if (ready) return ready;
  ready = (async () => {
    const base = import.meta.env.BASE_URL;
    let man;
    try { const r = await fetch(base + 'stockfish/manifest.json'); if (!r.ok) throw 0; man = await r.json(); }
    catch { throw new Error('Файли Stockfish не знайдено у public/stockfish. Виконайте `npm install` (postinstall копіює рушій).'); }
    worker = new Worker(base + 'stockfish/' + man.js);
    worker.onmessage = e => listener && listener(String(e.data));
    worker.onerror = () => { const f = failCb; worker = null; ready = null; f && f(new Error('Не вдалося запустити воркер Stockfish (WASM).')); };
    let p = waitFor('uciok', 30000); send('uci'); await p;
    send('setoption name Threads value 1'); send('setoption name Hash value 32');
    p = waitFor('readyok', 30000); send('isready'); await p;
  })().catch(e => { ready = null; if (worker) { worker.terminate(); worker = null; } throw e; });
  return ready;
}
function run(fen, depth) {
  return new Promise((res, rej) => {
    let last = null;
    const t = setTimeout(() => send('stop'), 45000);
    failCb = e => { clearTimeout(t); rej(e); };
    listener = l => {
      if (l.startsWith('info') && l.includes(' score ') && !/bound/.test(l)) {
        const m = l.match(/score (cp|mate) (-?\d+)/);
        if (m) last = { t: m[1], v: +m[2] };
      } else if (l.startsWith('bestmove')) {
        clearTimeout(t); listener = null; failCb = null;
        const bm = l.split(' ')[1];
        let cp = 0;
        if (last) cp = last.t === 'cp' ? last.v : (last.v === 0 ? -10000 : Math.sign(last.v) * (10000 - Math.abs(last.v)));
        res({ cp, best: !bm || bm === '(none)' ? null : bm }); // cp — з боку того, чий хід
      }
    };
    send('position fen ' + fen); send('go depth ' + depth);
  });
}
export async function evaluate(fen, depth = 12) {
  await initEngine();
  const job = chain.then(() => run(fen, depth));
  chain = job.catch(() => {});
  return job;
}
