import './styles.css';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import { Chessground } from 'chessground';
import { Chess } from 'chess.js';
import * as db from './store.js';
import { fetchGames } from './importer.js';
import { analyzeGame, evalCached, clamp } from './analyzer.js';
import { initEngine } from './engine.js';
import { review, statusOf, isDue } from './srs.js';
import { renderGuide } from './guide.js';
import { renderBrilliant } from './brilliant.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DEF = { platform: 'chesscom', user: 'Oshrmt', count: 25, color: 'both', tc: ['blitz', 'rapid'], depth: 12, lowSec: 15, tol: 30, showMistake: true };
const cfg = () => ({ ...DEF, ...JSON.parse(localStorage.getItem('cfg') || '{}') });
const saveCfg = o => localStorage.setItem('cfg', JSON.stringify({ ...cfg(), ...o }));
const PH = { opening: 'Дебют', middlegame: 'Міттельшпіль', endgame: 'Ендшпіль' };
const TY = { inaccuracy: 'Неточність', mistake: 'Помилка', blunder: 'Груба помилка' };
const fmt = cp => Math.abs(cp) >= 1000 ? (cp > 0 ? '+10 і більше' : '−10 і менше') : (cp > 0 ? '+' : cp < 0 ? '−' : '') + Math.abs(cp / 100).toFixed(1);
const app = $('#app');
let S = null; // активна сесія тренування

// Не даємо екрану згаснути під час аналізу (працює, поки вкладка відкрита; на HTTPS/localhost)
async function keepAwake() {
  if (!('wakeLock' in navigator)) return null;
  const h = { sentinel: null, on: true, re: null, async release() { this.on = false; document.removeEventListener('visibilitychange', this.re); try { await this.sentinel?.release(); } catch {} } };
  const acq = async () => { try { h.sentinel = await navigator.wakeLock.request('screen'); } catch {} };
  h.re = () => { if (h.on && document.visibilityState === 'visible') acq(); };
  document.addEventListener('visibilitychange', h.re);
  await acq();
  return h;
}

function go(tab) {
  if (S?.cg) S.cg.destroy();
  S = null;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  ({ import: viewImport, train: viewTrain, stats: viewStats, guide: () => renderGuide(app), brill: () => renderBrilliant(app) })[tab]().catch(e => { app.innerHTML = `<div class="card bad">Помилка: ${esc(e.message)}</div>`; });
}
document.querySelector('nav').onclick = e => e.target.dataset.tab && go(e.target.dataset.tab);

/* ---------------- ІМПОРТ ---------------- */
async function viewImport() {
  const c = cfg();
  const opt = (v, t, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${t}</option>`;
  app.innerHTML = `
  <section class="card"><h2>Імпорт партій</h2>
    <div class="grid">
      <label>Платформа<select id="platform">${opt('chesscom', 'Chess.com', c.platform)}${opt('lichess', 'Lichess', c.platform)}</select></label>
      <label>Нікнейм<input id="user" value="${esc(c.user)}" autocomplete="off"></label>
      <label>Кількість останніх партій<select id="count">${[10, 25, 50, 100].map(n => opt(n, n, c.count)).join('')}</select></label>
      <label>Колір<select id="color">${opt('both', 'Обидва', c.color)}${opt('w', 'Білі', c.color)}${opt('b', 'Чорні', c.color)}</select></label>
    </div>
    <div class="row">Контроль часу:
      ${['bullet', 'blitz', 'rapid'].map(t => `<label class="inl"><input type="checkbox" class="tc" value="${t}" ${c.tc.includes(t) ? 'checked' : ''}>${{ bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid' }[t]}</label>`).join('')}
    </div>
    <h3>Параметри аналізу</h3>
    <div class="grid">
      <label>Глибина Stockfish<select id="depth">${[10, 12, 14, 16].map(n => opt(n, n, c.depth)).join('')}</select></label>
      <label>Цейтнот: ≤ секунд (без додавання)<input id="lowSec" type="number" min="0" max="120" value="${c.lowSec}"></label>
      <label>Допуск «майже найкращого» (сантипішаки)<input id="tol" type="number" min="0" max="100" value="${c.tol}"></label>
    </div>
    <div class="row"><button id="go" class="primary">Імпортувати й проаналізувати</button><button id="stop" disabled>Зупинити</button><button id="resume" hidden>Продовжити аналіз</button></div>
    <p class="mu" style="margin:8px 0 0;font-size:13px">Тримайте вкладку відкритою: браузер на телефоні призупиняє сторінку у фоні. Прогрес зберігається після кожної партії — незавершене можна продовжити кнопкою.</p>
    <progress id="prog" value="0" max="1" hidden></progress><pre id="log" hidden></pre>
  </section>
  <section class="card"><h2>База даних</h2><p id="dbinfo" class="mu"></p>
    <div class="row"><button id="exp">Експорт JSON</button><label class="inl"><span>Імпорт JSON:</span><input id="imp" type="file" accept="application/json"></label><button id="clr" class="danger">Очистити все</button></div>
  </section>`;
  const info = async () => {
    const [g, k, p] = await Promise.all([db.all('games'), db.all('cards'), db.all('pending')]);
    $('#dbinfo').textContent = `Проаналізовано партій: ${g.length}. Карток (помилок): ${k.length}.`;
    $('#resume').hidden = !p.length; $('#resume').textContent = `Продовжити аналіз (залишилось партій: ${p.length})`;
  };
  await info();
  const readCfg = () => ({ platform: $('#platform').value, user: $('#user').value.trim(), count: +$('#count').value, color: $('#color').value,
    tc: [...document.querySelectorAll('.tc:checked')].map(i => i.value), depth: +$('#depth').value, lowSec: +$('#lowSec').value || 0, tol: +$('#tol').value || 0 });
  let cancel = false;
  const log = t => { const l = $('#log'); l.hidden = false; l.textContent += t + '\n'; l.scrollTop = l.scrollHeight; };
  $('#stop').onclick = () => { cancel = true; };
  const run = async (o, fetchNew) => {
    cancel = false;
    $('#go').disabled = $('#resume').disabled = true; $('#stop').disabled = false;
    $('#log').textContent = ''; $('#prog').hidden = false; $('#prog').value = 0;
    const lock = await keepAwake();
    try {
      if (fetchNew) {
        const games = await fetchGames(o.platform, o.user, { count: o.count, classes: o.tc, color: o.color }, log);
        const have = new Set((await db.all('games')).filter(g => g.v >= 2).map(g => g.id)); // старі партії (без пошуку геніальних ходів) оновлюються
        const fresh = games.filter(g => !have.has(g.id));
        log(`Знайдено партій: ${games.length}, нових: ${fresh.length}.`);
        await db.putMany('pending', fresh); // черга зберігається — аналіз можна відновити
      }
      const list = (await db.all('pending')).sort((x, y) => y.date - x.date);
      if (list.length) { log('Завантаження Stockfish…'); await initEngine(); }
      let total = 0, skipped = 0;
      for (let i = 0; i < list.length && !cancel; i++) {
        const g = list[i];
        try {
          const { cards, meta, brilliants } = await analyzeGame(g, o, () => cancel, (p, n) => { $('#prog').value = (i + p / n) / list.length; });
          if (cancel) break;
          const merged = [];
          for (const c of cards) { const o = await db.get('cards', c.id); merged.push(o ? { ...c, ...o, prev2: o.prev2 ?? c.prev2 } : c); } // прогрес SM-2 не втрачається
          await db.putMany('cards', merged); await db.putMany('brilliants', brilliants); await db.put('games', meta); await db.del('pending', g.id);
          total += cards.length; log(`[${i + 1}/${list.length}] ${g.white} — ${g.black}: помилок ${cards.length}, геніальних ходів ${brilliants.length}`);
        } catch (e) {
          if (!e.parse) throw e;
          await db.del('pending', g.id); skipped++; log(`[${i + 1}/${list.length}] пропущено: ${e.message}`);
        }
      }
      $('#prog').value = 1;
      log(cancel ? 'Зупинено. Незавершені партії можна продовжити кнопкою «Продовжити аналіз».' : `Готово. Нових карток: ${total}${skipped ? `, пропущено партій: ${skipped}` : ''}.`);
    } catch (e) { log('ПОМИЛКА: ' + e.message + '. Прогрес збережено — можна продовжити.'); }
    if (lock) lock.release();
    $('#go').disabled = $('#resume').disabled = false; $('#stop').disabled = true; info();
  };
  $('#go').onclick = () => { const o = readCfg(); saveCfg(o); run(o, true); };
  $('#resume').onclick = () => run(readCfg(), false);
  $('#exp').onclick = async () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(await db.exportAll())], { type: 'application/json' }));
    a.download = `chess-trainer-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(a.href);
  };
  $('#imp').onchange = async e => {
    try { const n = await db.importAll(JSON.parse(await e.target.files[0].text())); log(`Імпортовано карток: ${n}`); info(); }
    catch (err) { log('Помилка імпорту: ' + err.message); }
  };
  $('#clr').onclick = async () => {
    if (!confirm('Видалити всі партії, картки й статистику?')) return;
    for (const s of ['games', 'cards', 'evals', 'sessions', 'pending', 'brilliants']) await db.clear(s);
    info();
  };
}

/* ---------------- ТРЕНУВАННЯ ---------------- */
async function viewTrain() {
  const cards = await db.all('cards');
  if (!cards.length) { app.innerHTML = '<div class="card">Карток ще немає. Спершу імпортуйте й проаналізуйте партії на вкладці «Імпорт».</div>'; return; }
  const ops = [...new Set(cards.map(c => c.opening))].sort();
  app.innerHTML = `<section class="card"><h2>Нова сесія</h2><div class="grid">
    <label>Тип помилки<select id="fType"><option value="all">Усі (з неточностями)</option><option value="mb">Помилки + грубі</option><option value="b">Тільки грубі</option></select></label>
    <label>Фаза<select id="fPhase"><option value="all">Усі</option>${Object.entries(PH).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <label>Дебют<select id="fOp"><option value="all">Усі</option>${ops.map(o => `<option>${esc(o)}</option>`).join('')}</select></label>
    <label>Статус<select id="fSt"><option value="due">До повторення (нові + прострочені)</option><option value="new">Нові</option><option value="learning">На повторенні</option><option value="learned">Вивчені</option></select></label>
  </div><div class="row"><label class="inl"><input type="checkbox" id="fLow"> Ховати ходи з цейтноту</label>
  <label class="inl"><input type="checkbox" id="fShow" ${cfg().showMistake ? 'checked' : ''}> Показувати мій помилковий хід (червона стрілка)</label>
  <button id="start" class="primary">Почати</button><span id="cnt" class="mu"></span></div><div id="msg" class="bad"></div></section><div id="sess"></div>`;
  const filt = () => {
    const t = $('#fType').value, p = $('#fPhase').value, o = $('#fOp').value, s = $('#fSt').value, low = $('#fLow').checked;
    return cards.filter(c => (t === 'all' || (t === 'mb' ? c.type !== 'inaccuracy' : c.type === 'blunder')) && (p === 'all' || c.phase === p)
      && (o === 'all' || c.opening === o) && (s === 'due' ? isDue(c) : statusOf(c) === s) && !(low && c.lowTime));
  };
  const upd = () => { $('#cnt').textContent = `Карток за фільтрами: ${filt().length}`; };
  document.querySelectorAll('select,#fLow').forEach(e => e.onchange = upd); upd();
  $('#start').onclick = () => {
    const q = filt();
    if (!q.length) { $('#msg').textContent = 'За цими фільтрами карток немає.'; return; }
    $('#msg').textContent = '';
    saveCfg({ showMistake: $('#fShow').checked });
    startSession(q);
  };
}

function startSession(list) {
  const q = list.slice();
  for (let i = q.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [q[i], q[j]] = [q[j], q[i]]; }
  S = { cards: Object.fromEntries(q.map(c => [c.id, c])), queue: q.map(c => c.id), total: q.length, solved: 0, ok1: 0, bad1: 0, streak: 0, best: 0,
    times: [], tries: {}, hinted: {}, weak: [], started: Date.now(), cfg: cfg() };
  $('#sess').innerHTML = `<div class="train"><div id="board"></div><aside>
    <div class="statgrid">
      <div class="stat"><b id="sSolved"></b><span>Вирішено / залишилось</span></div>
      <div class="stat"><b id="sAcc"></b><span>Точність (з першої спроби)</span></div>
      <div class="stat"><b id="sStreak"></b><span>Серія / найкраща</span></div>
      <div class="stat"><b id="sTime"></b><span>Середній час на задачу</span></div></div>
    <div class="card" id="info"></div>
    <div class="row" style="margin-top:0"><button id="hint">Підказка</button><button id="sol">Показати рішення</button><a id="link" target="_blank" rel="noopener">Перейти до партії</a></div>
    <div id="res"></div><div class="row"><button id="end">Завершити сесію</button></div></aside></div>`;
  S.cg = mkBoard();
  $('#hint').onclick = hint; $('#sol').onclick = () => S.cur && !S.cur.done && fail(null);
  $('#end').onclick = finish;
  showCard();
}
function mkBoard() {
  const el = $('#board');
  if (S.cg) S.cg.destroy();
  el.innerHTML = ''; el.className = '';
  return Chessground(el, { coordinates: true, highlight: { lastMove: true, check: true }, animation: { duration: 200 }, draggable: { showGhost: true } });
}
function live() {
  const n = S.ok1 + S.bad1;
  $('#sSolved').textContent = `${S.solved} / ${S.queue.length - (S.cur?.ok ? 1 : 0)}`;
  $('#sAcc').textContent = n ? Math.round(S.ok1 / n * 100) + '%' : '—';
  $('#sStreak').textContent = `${S.streak} / ${S.best}`;
  $('#sTime').textContent = S.times.length ? (S.times.reduce((a, b) => a + b, 0) / S.times.length / 1000).toFixed(1) + ' с' : '—';
}
function showCard() {
  if (!S.queue.length) return finish();
  const card = S.cards[S.queue[0]];
  S.cur = { card, t0: Date.now(), done: false, locked: false };
  S.cg = mkBoard(); // свіжа дошка для кожної картки — без залишкового стану
  const chess = new Chess(card.fen); S.chess = chess;
  const color = card.color === 'w' ? 'white' : 'black';
  const dests = new Map();
  for (const m of chess.moves({ verbose: true })) { if (!dests.has(m.from)) dests.set(m.from, []); dests.get(m.from).push(m.to); }
  S.cg.set({ fen: card.fen, orientation: color, turnColor: color, check: chess.isCheck(), viewOnly: false,
    lastMove: card.prev ? [card.prev.slice(0, 2), card.prev.slice(2, 4)] : undefined,
    movable: { free: false, color, dests, showDests: true, events: { after: onMove } } });
  S.cg.setAutoShapes(baseShapes(card));
  $('#res').innerHTML = '';
  $('#info').innerHTML = `Ваш хід (${color === 'white' ? 'білі' : 'чорні'}). ${S.cfg.showMistake ? 'Червона стрілка — ваш хід у партії, він був помилкою. ' : ''}Знайдіть найкращий.<br><span class="tag ${card.type}">${TY[card.type]}</span><span class="tag">${PH[card.phase]}</span><span class="tag">${esc(card.opening)}</span>`;
  const l = $('#link'); l.href = card.source === 'lichess' ? `${card.url}${card.color === 'b' ? '/black' : ''}#${card.ply}` : card.url;
  l.textContent = `Перейти до партії (хід ${card.moveNo}${card.color === 'b' ? '...' : ''})`;
  $('#hint').disabled = $('#sol').disabled = false;
  live();
}
// Базові стрілки: ваш попередній хід (блакитна), останній хід суперника (сіра), ваш помилковий хід у партії (червона)
function baseShapes(card) {
  const a = u => ({ orig: u.slice(0, 2), dest: u.slice(2, 4) });
  const sh = [];
  if (card.prev2) sh.push({ ...a(card.prev2), brush: 'paleBlue' });
  if (card.prev) sh.push({ ...a(card.prev), brush: 'paleGrey' });
  if (S.cfg.showMistake) sh.push({ ...a(card.playedUci), brush: 'red' });
  return sh;
}
function hint() {
  if (!S.cur || S.cur.done) return;
  S.hinted[S.cur.card.id] = true;
  S.cg.setAutoShapes([...baseShapes(S.cur.card), { orig: S.cur.card.best.slice(0, 2), brush: 'yellow' }]);
}
async function onMove(orig, dest) {
  const cur = S.cur; if (!cur || cur.locked || cur.done) return;
  cur.locked = true;
  const card = cur.card, chess = S.chess;
  let mv;
  try { mv = chess.move({ from: orig, to: dest, promotion: 'q' }); } catch { cur.locked = false; return; }
  const uci = mv.lan;
  S.cg.set({ viewOnly: true });
  try {
    if (uci === card.best || chess.isCheckmate()) return success(card, mv.san, 0);
    if (uci === card.playedUci) return fail(mv.san, 'Це той самий хід, що й у партії.');
    $('#res').innerHTML = '<div class="banner">Перевіряю хід рушієм…</div>';
    const ev = await evalCached(chess.fen(), S.cfg.depth);
    const mine = chess.isGameOver() ? 0 : clamp(-ev.cp);
    const loss = card.evalBefore - mine;
    if (loss <= S.cfg.tol) success(card, mv.san, loss, true); else fail(mv.san, `Ваш хід ${mv.san} дає оцінку ${fmt(mine)}.`);
  } catch (e) {
    chess.undo(); cur.locked = false;
    S.cg.set({ fen: card.fen, viewOnly: false, movable: { color: card.color === 'w' ? 'white' : 'black' } });
    $('#res').innerHTML = `<div class="banner bad">Помилка рушія: ${esc(e.message)}. Спробуйте ще раз.</div>`;
  }
}
function persist(card, q) { const n = review(card, q); S.cards[card.id] = n; return db.put('cards', n); }
function nextBtn() { const b = $('#res button'); b.onclick = () => { S.queue.shift(); showCard(); }; b.focus(); }
function success(card, san, loss, near) {
  const cur = S.cur; cur.done = true; cur.ok = true; cur.ok = true;
  const first = !S.tries[card.id];
  if (first) { S.ok1++; S.streak++; S.best = Math.max(S.best, S.streak); S.times.push(Date.now() - cur.t0); persist(card, S.hinted[card.id] ? 4 : 5); }
  S.solved++; S.queue[0] = card.id; S.tries[card.id] = (S.tries[card.id] || 0) + 1;
  $('#hint').disabled = $('#sol').disabled = true;
  $('#res').innerHTML = `<div class="banner ok"><b class="ok">✓ Правильно!</b> ${near ? `${esc(san)} майже не поступається найкращому (${esc(card.bestSan)}), втрата ${(loss / 100).toFixed(2)}.` : `${esc(san)} — найкращий хід.`}
    ${first ? '' : '<br><span class="mu">Повторна спроба в сесії — інтервал не змінюється.</span>'}<div class="row"><button class="primary">Далі →</button></div></div>`;
  nextBtn(); live();
}
// san === null — перегляд рішення
function fail(san, extra = '') {
  const cur = S.cur; cur.done = true;
  const card = cur.card, first = !S.tries[card.id];
  S.tries[card.id] = (S.tries[card.id] || 0) + 1;
  if (first) { S.bad1++; S.streak = 0; S.times.push(Date.now() - cur.t0); S.weak.push(card.id); persist(card, 1); }
  S.cg.set({ fen: card.fen, viewOnly: true, lastMove: card.prev ? [card.prev.slice(0, 2), card.prev.slice(2, 4)] : undefined });
  S.cg.setAutoShapes([
    { orig: card.best.slice(0, 2), dest: card.best.slice(2, 4), brush: 'green' },
    { orig: card.playedUci.slice(0, 2), dest: card.playedUci.slice(2, 4), brush: 'red' }]);
  $('#hint').disabled = $('#sol').disabled = true;
  $('#res').innerHTML = `<div class="banner bad"><b class="bad">✗ ${san ? 'Не той хід' : 'Рішення'}</b> ${extra}<br>
    Найкращий (зелена стрілка): <b>${esc(card.bestSan)}</b>. У партії (червона): <b>${esc(card.playedSan)}</b> — ${TY[card.type].toLowerCase()}:
    оцінка змінилась з ${fmt(card.evalBefore)} на ${fmt(card.evalAfter)} (втрата ${(card.loss / 100).toFixed(1)}).
    <div class="row"><button class="primary">Далі → (картку повернено в чергу)</button></div></div>`;
  const b = $('#res button');
  b.onclick = () => { const id = S.queue.shift(); S.queue.push(id); showCard(); };
  b.focus(); live();
}
async function finish() {
  if (!S) return;
  const n = S.ok1 + S.bad1, acc = n ? Math.round(S.ok1 / n * 100) : 0;
  const avg = S.times.length ? S.times.reduce((a, b) => a + b, 0) / S.times.length : 0;
  if (n) await db.put('sessions', { id: 's' + Date.now(), date: Date.now(), solved: n, ok: S.ok1, bad: S.bad1, acc, best: S.best, avg, weak: S.weak.length });
  const weak = S.weak.map(id => S.cards[id]);
  const by = {}; weak.forEach(c => { by[c.phase] = (by[c.phase] || 0) + 1; });
  const sess = $('#sess');
  S.cg.destroy(); S = null;
  sess.innerHTML = `<section class="card"><h2>Підсумок сесії</h2>
    <div class="statgrid"><div class="stat"><b>${n}</b><span>карток</span></div><div class="stat"><b>${acc}%</b><span>точність</span></div>
    <div class="stat"><b>${weak.length}</b><span>з помилкою з першої спроби</span></div><div class="stat"><b>${(avg / 1000).toFixed(1)} с</b><span>середній час</span></div></div>
    ${weak.length ? `<h3>Слабкі місця</h3><p>${Object.entries(by).map(([k, v]) => `${PH[k]}: ${v}`).join(' · ')}</p>
    <table><tr><th>Позиція</th><th>Дебют</th><th>Фаза</th></tr>${weak.slice(0, 10).map(c => `<tr><td>хід ${c.moveNo}: ${esc(c.playedSan)} → ${esc(c.bestSan)}</td><td>${esc(c.opening)}</td><td>${PH[c.phase]}</td></tr>`).join('')}</table>` : '<p class="ok">Усе з першої спроби — чудово!</p>'}
    </section>`;
}

/* ---------------- СТАТИСТИКА ---------------- */
async function viewStats() {
  const [games, cards, sessions] = await Promise.all([db.all('games'), db.all('cards'), db.all('sessions')]);
  if (!games.length && !sessions.length) { app.innerHTML = '<div class="card">Даних ще немає.</div>'; return; }
  const st = { new: 0, learning: 0, learned: 0 }; cards.forEach(c => st[statusOf(c)]++);
  const tot = cards.length || 1, pc = k => st[k] / tot * 100;
  const byPhase = {}, byOp = {};
  cards.forEach(c => {
    (byPhase[c.phase] ||= { inaccuracy: 0, mistake: 0, blunder: 0 })[c.type]++;
    (byOp[c.opening] ||= { n: 0, b: 0 }).n++; if (c.type === 'blunder') byOp[c.opening].b++;
  });
  const days = {};
  sessions.forEach(s => { const d = new Date(s.date).toISOString().slice(0, 10); const x = days[d] ||= { ok: 0, n: 0 }; x.ok += s.ok; x.n += s.solved; });
  const dl = Object.entries(days).sort().slice(-30);
  const W = 600, bw = Math.min(40, W / Math.max(dl.length, 1) - 6);
  const chart = dl.length ? `<svg viewBox="0 0 ${W} 150" width="100%">${dl.map(([d, x], i) => {
    const a = Math.round(x.ok / x.n * 100), h = a * 1.1, X = 10 + i * (bw + 6);
    return `<rect x="${X}" y="${120 - h}" width="${bw}" height="${h}" rx="3" fill="${a >= 70 ? '#3fb950' : a >= 40 ? '#d29922' : '#f85149'}"/><text x="${X + bw / 2}" y="${116 - h}" text-anchor="middle">${a}%</text><text x="${X + bw / 2}" y="138" text-anchor="middle">${d.slice(8)}.${d.slice(5, 7)}</text>`;
  }).join('')}</svg>` : '<p class="mu">Тренувань ще не було.</p>';
  const tops = Object.entries(byOp).sort((a, b) => b[1].n - a[1].n).slice(0, 10);
  app.innerHTML = `<section class="card"><h2>Загальне</h2><div class="statgrid">
    <div class="stat"><b>${games.length}</b><span>проаналізованих партій</span></div><div class="stat"><b>${cards.length}</b><span>знайдених помилок</span></div>
    <div class="stat"><b>${sessions.length}</b><span>сесій тренування</span></div><div class="stat"><b>${cards.filter(c => c.type === 'blunder').length}</b><span>грубих помилок</span></div></div></section>
  <section class="card"><h2>Статус вивчення</h2><div class="bar"><i style="width:${pc('new')}%;background:#58a6ff"></i><i style="width:${pc('learning')}%;background:#d29922"></i><i style="width:${pc('learned')}%;background:#3fb950"></i></div>
    <p class="mu"><span style="color:#58a6ff">■</span> Нові ${st.new} · <span style="color:#d29922">■</span> В процесі ${st.learning} · <span style="color:#3fb950">■</span> Вивчені ${st.learned}</p></section>
  <section class="card"><h2>Помилки за фазами</h2><table><tr><th>Фаза</th><th>Неточності</th><th>Помилки</th><th>Грубі</th><th>Разом</th></tr>
    ${Object.entries(PH).map(([k, v]) => { const x = byPhase[k] || { inaccuracy: 0, mistake: 0, blunder: 0 }; return `<tr><td>${v}</td><td>${x.inaccuracy}</td><td>${x.mistake}</td><td>${x.blunder}</td><td>${x.inaccuracy + x.mistake + x.blunder}</td></tr>`; }).join('')}</table></section>
  <section class="card"><h2>Дебюти з найбільшою кількістю помилок</h2><table><tr><th>Дебют</th><th>Помилок</th><th>З них грубих</th></tr>${tops.map(([o, x]) => `<tr><td>${esc(o)}</td><td>${x.n}</td><td>${x.b}</td></tr>`).join('')}</table></section>
  <section class="card"><h2>Точність тренувань по днях</h2>${chart}</section>`;
}

go('import');
