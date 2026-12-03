// Вкладка «Геніальні ходи»: список, фільтри, сортування, перегляд на дошці
import { Chessground } from 'chessground';
import { Chess } from 'chess.js';
import * as db from './store.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PH = { opening: 'Дебют', middlegame: 'Міттельшпіль', endgame: 'Ендшпіль' };
const RES = { win: 'Перемога', loss: 'Поразка', draw: 'Нічия', unknown: '—' };
const fmt = cp => Math.abs(cp) >= 1000 ? (cp > 0 ? '+10 і більше' : '−10 і менше') : (cp > 0 ? '+' : cp < 0 ? '−' : '') + Math.abs(cp / 100).toFixed(1);
// Оцінка партії: точність + бонус за геніальні ходи + бонус за перемогу
const gscore = g => (g.accuracy || 0) + 8 * (g.brilliants || 0) + (g.result === 'win' ? 5 : 0);
const day = t => t ? new Date(t).toLocaleDateString('uk-UA') : '—';
let boards = [];

export async function renderBrilliant(app) {
  boards.forEach(b => { try { b.destroy(); } catch {} }); boards = [];
  const [br, games] = await Promise.all([db.all('brilliants'), db.all('games')]);
  const gm = Object.fromEntries(games.map(g => [g.id, g]));
  if (!br.length) {
    const upd = games.some(g => !g.v);
    app.innerHTML = `<section class="card"><h2>✨ Геніальні ходи</h2><p>${games.some(g => g.v >= 2) && !upd
      ? 'У проаналізованих партіях геніальних ходів не знайдено. Імпортуйте більше партій на вкладці «Імпорт».'
      : 'Геніальні ходи шукаються під час аналізу. Партії, проаналізовані раніше, треба оновити: на вкладці «Імпорт» запустіть імпорт ще раз (бажано з більшою кількістю партій, наприклад 100). Старі партії буде перераховано, а прогрес ваших карток збережеться.'}</p></section>`;
    return;
  }
  const byId = Object.fromEntries(br.map(b => [b.id, b]));
  const ops = [...new Set(br.map(b => b.opening))].sort();
  const sel = (id, label, opts) => `<label>${label}<select id="${id}">${opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select></label>`;
  app.innerHTML = `<section class="card"><h2>✨ Геніальні ходи</h2><div class="grid">
    ${sel('bSort', 'Сортування', [['game', 'Найкращі партії'], ['sac', 'Найбільша жертва'], ['new', 'Найновіші'], ['opp', 'Найсильніший суперник']])}
    ${sel('bSrc', 'Платформа', [['all', 'Усі'], ['chesscom', 'Chess.com'], ['lichess', 'Lichess']])}
    ${sel('bTc', 'Контроль часу', [['all', 'Усі'], ['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapid']])}
    ${sel('bCol', 'Колір', [['all', 'Обидва'], ['w', 'Білі'], ['b', 'Чорні']])}
    ${sel('bRes', 'Результат партії', [['all', 'Будь-який'], ['win', 'Перемога'], ['draw', 'Нічия'], ['loss', 'Поразка']])}
    ${sel('bPh', 'Фаза', [['all', 'Усі'], ...Object.entries(PH)])}
    ${sel('bOp', 'Дебют', [['all', 'Усі'], ...ops.map(o => [o, o])])}
    ${sel('bSac', 'Мінімальна жертва', [['2', 'від 2 (якість)'], ['3', 'від 3 (фігура)'], ['5', 'від 5 (тура)'], ['9', 'від 9 (ферзь)']])}
    ${sel('bEv', 'Оцінка після ходу', [['-30', 'Будь-яка'], ['0', 'Не гірше рівної'], ['100', 'Перевага +1.0'], ['300', 'Виграшна +3.0']])}
  </div><p id="bSum" class="mu" style="margin-bottom:0"></p>
  <p class="mu" style="font-size:13px;margin:6px 0 0">Геніальний хід — найкращий (або майже найкращий) хід із жертвою матеріалу, після якого позиція не гірша за рівну. Жертва вимірюється в очках матеріалу (пішак 1, легка фігура 3, тура 5, ферзь 9).</p></section><div id="bList"></div>`;
  const $ = s => app.querySelector(s);
  const link = b => b.source === 'lichess' ? `${b.url}${b.color === 'b' ? '/black' : ''}#${b.ply + 1}` : b.url;
  const item = (b, showGame) => `<div class="card bi" data-id="${esc(b.id)}"><b>${b.moveNo}${b.color === 'w' ? '.' : '...'} ${esc(b.san)}</b>
    <span class="tag">жертва +${b.sac}</span><span class="tag">${fmt(b.evalBefore)} → ${fmt(b.evalAfter)}</span>
    <div class="mu" style="margin:4px 0">${PH[b.phase]} · ${esc(b.opening)} · ${esc(b.timeClass)}${showGame ? ` · ${esc(b.white)} — ${esc(b.black)}, ${RES[b.result]}` : ''}</div>
    <div class="row" style="margin-top:6px"><button class="show">Показати на дошці</button><a href="${esc(link(b))}" target="_blank" rel="noopener">Партія</a></div><div class="bv" hidden></div></div>`;
  const head = g => `<div class="card" style="border-color:#58a6ff"><b>${esc(g.white)} — ${esc(g.black)}</b> <span class="tag">${RES[g.result]}</span>
    <div class="mu">${day(g.date)} · ${esc(g.timeClass)} · точність ${g.accuracy}% · геніальних ходів: ${g.brilliants} · оцінка партії ${gscore(g).toFixed(0)}</div></div>`;
  function draw() {
    boards.forEach(b => { try { b.destroy(); } catch {} }); boards = [];
    const v = id => $('#' + id).value;
    const list = br.filter(b => (v('bSrc') === 'all' || b.source === v('bSrc')) && (v('bTc') === 'all' || b.timeClass === v('bTc'))
      && (v('bCol') === 'all' || b.color === v('bCol')) && (v('bRes') === 'all' || b.result === v('bRes')) && (v('bPh') === 'all' || b.phase === v('bPh'))
      && (v('bOp') === 'all' || b.opening === v('bOp')) && b.sac >= +v('bSac') && b.evalAfter >= +v('bEv'));
    const gids = new Set(list.map(b => b.gameId));
    $('#bSum').textContent = `Знайдено ходів: ${list.length} у партіях: ${gids.size}`;
    let html = '';
    if (!list.length) html = '<div class="card mu">За цими фільтрами нічого немає.</div>';
    else if (v('bSort') === 'game') {
      const groups = {}; list.forEach(b => (groups[b.gameId] ||= []).push(b));
      html = Object.entries(groups).sort((x, y) => gscore(gm[y[0]] || {}) - gscore(gm[x[0]] || {}))
        .map(([id, arr]) => head(gm[id] || { white: arr[0].white, black: arr[0].black, result: arr[0].result, timeClass: arr[0].timeClass, accuracy: 0, brilliants: arr.length })
          + arr.sort((x, y) => y.sac - x.sac).map(b => item(b, false)).join('')).join('');
    } else {
      const k = { sac: (x, y) => y.sac - x.sac || y.evalAfter - x.evalAfter, new: (x, y) => (y.date || 0) - (x.date || 0), opp: (x, y) => (y.oppElo || 0) - (x.oppElo || 0) }[v('bSort')];
      html = list.sort(k).map(b => item(b, true)).join('');
    }
    $('#bList').innerHTML = html;
  }
  app.querySelectorAll('select').forEach(s => s.onchange = draw);
  $('#bList').onclick = e => {
    const btn = e.target.closest('.show'); if (!btn) return;
    const card = btn.closest('.bi'), bv = card.querySelector('.bv'), b = byId[card.dataset.id];
    if (!bv.hidden) { const old = bv.querySelector('.bvb')?._cg; if (old) { old.destroy(); boards = boards.filter(x => x !== old); } bv.hidden = true; bv.innerHTML = ''; btn.textContent = 'Показати на дошці'; return; }
    bv.hidden = false;
    bv.innerHTML = '<div class="bvb" style="width:min(100%,360px);aspect-ratio:1/1;margin:10px 0"></div><div class="row" style="margin-top:0"><button class="play">▶ Зіграти хід</button><button class="back">↺ Назад</button></div>';
    const el = bv.querySelector('.bvb'), from = b.uci.slice(0, 2), to = b.uci.slice(2, 4);
    const cg = Chessground(el, { fen: b.fen, orientation: b.color === 'w' ? 'white' : 'black', viewOnly: true, coordinates: true, animation: { duration: 300 } });
    el._cg = cg; boards.push(cg);
    const arrow = () => cg.setAutoShapes([{ orig: from, dest: to, brush: 'green' }]);
    arrow();
    bv.querySelector('.play').onclick = () => { const c = new Chess(b.fen); try { c.move({ from, to, promotion: b.uci[4] }); } catch { return; } cg.set({ fen: c.fen(), lastMove: [from, to] }); cg.setAutoShapes([]); };
    bv.querySelector('.back').onclick = () => { cg.set({ fen: b.fen, lastMove: undefined }); arrow(); };
    btn.textContent = 'Сховати дошку';
  };
  draw();
}
