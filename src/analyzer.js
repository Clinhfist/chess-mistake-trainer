// Розбір PGN, аналіз позицій гравця, класифікація помилок
import { Chess } from 'chess.js';
import { evaluate } from './engine.js';
import * as db from './store.js';
import { newCardFields } from './srs.js';

const MV = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const matDiff = (ch, color) => { let d = 0; for (const row of ch.board()) for (const p of row) if (p) d += (p.color === color ? 1 : -1) * MV[p.type]; return d; };
// Квіт-пошук лише по взяттях: матеріальний баланс з боку того, чий хід
function qs(ch, alpha, beta, d) {
  const stand = matDiff(ch, ch.turn());
  if (d === 0 || stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  const caps = ch.moves({ verbose: true }).filter(m => m.captured).sort((x, y) => MV[y.captured] - MV[x.captured]);
  for (const m of caps) {
    ch.move(m); const sc = -qs(ch, -beta, -alpha, d - 1); ch.undo();
    if (sc >= beta) return sc;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}
// Скільки очок матеріалу гравець віддає після ходу (з урахуванням найкращих взять суперника)
export function sacrifice(fenBefore, fenAfter, color) {
  return matDiff(new Chess(fenBefore), color) + qs(new Chess(fenAfter), -1e9, 1e9, 6);
}
const winPct = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
const moveAcc = wl => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, wl)) - 3.1669));
export const clamp = v => Math.max(-1000, Math.min(1000, v));
const VAL = { n: 3, b: 3, r: 5, q: 9 };

export async function evalCached(fen, depth) {
  const key = fen.split(' ').slice(0, 4).join(' ') + '|' + depth;
  const hit = await db.get('evals', key);
  if (hit) return hit;
  const r = await evaluate(fen, depth);
  const rec = { id: key, cp: r.cp, best: r.best };
  await db.put('evals', rec);
  return rec;
}
export function phaseOf(chess, moveNo) {
  let m = 0;
  for (const row of chess.board()) for (const p of row) if (p && VAL[p.type]) m += VAL[p.type];
  if (m <= 24) return 'endgame';
  return moveNo <= 10 ? 'opening' : 'middlegame';
}
// b, a — оцінка до/після ходу з погляду гравця (сантипішаки)
export function classify(b, a) {
  if (b <= -500) return null;               // позиція вже безнадійна
  if (b >= 800 && a >= 500) return null;    // все ще переможна з запасом
  const loss = b - a;
  if (loss >= 250 || (b >= 100 && a <= -100) || (b >= -50 && a <= -150 && loss >= 130)) return 'blunder';
  if (loss >= 130) return 'mistake';
  if (loss >= 60) return 'inaccuracy';
  return null;
}
const parseClk = c => { const m = c && c.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null; };
function openingOf(h) {
  let name = h.Opening || '';
  if (!name && h.ECOUrl) name = decodeURIComponent(h.ECOUrl.split('/').pop()).replace(/-/g, ' ').split(/\s\d+\.|\s\d+\.\.\./)[0];
  return { eco: h.ECO || '', label: [h.ECO, name].filter(Boolean).join(' ').trim() || 'Невідомий дебют' };
}

export async function analyzeGame(g, { depth, lowSec }, cancelled, progress, evalFn = evalCached) {
  const chess = new Chess();
  try { chess.loadPgn(g.pgn); } catch (e) { throw Object.assign(new Error('Некоректний PGN'), { parse: true }); }
  const h = chess.getHeaders();
  const moves = chess.history({ verbose: true });
  if (!moves.length) throw Object.assign(new Error('Порожня партія'), { parse: true });
  const comments = chess.getComments();
  let clk;
  if (comments.length === moves.length) clk = comments.map(c => parseClk(c.comment));
  else { const mp = new Map(comments.map(c => [c.fen, c.comment])); clk = moves.map(m => parseClk(mp.get(m.after))); }
  const [base, inc] = (h.TimeControl || '').split('+').map(Number);
  const op = openingOf(h);
  const r = h.Result;
  const result = r === '1/2-1/2' ? 'draw' : r === '1-0' ? (g.color === 'w' ? 'win' : 'loss') : r === '0-1' ? (g.color === 'b' ? 'win' : 'loss') : 'unknown';
  const myElo = +(g.color === 'w' ? h.WhiteElo : h.BlackElo) || null, oppElo = +(g.color === 'w' ? h.BlackElo : h.WhiteElo) || null;
  const fens = [moves[0].before, ...moves.map(m => m.after)];
  const cards = [], brilliants = [], accs = [];
  for (let i = 0; i < moves.length; i++) {
    if (cancelled()) break;
    progress && progress(i, moves.length);
    const m = moves[i];
    if (m.color !== g.color) continue;
    const next = new Chess(fens[i + 1]);
    if (next.isCheckmate()) { accs.push(100); continue; }
    const before = await evalFn(fens[i], depth);
    if (!before.best) continue;
    const isBest = before.best === m.lan;
    const b = clamp(before.cp);
    const a = isBest ? b : clamp(next.isGameOver() ? 0 : -(await evalFn(fens[i + 1], depth)).cp);
    accs.push(moveAcc(winPct(b) - winPct(a)));
    const loss = b - a;
    const moveNo = +fens[i].split(' ')[5] || Math.floor(i / 2) + 1;
    const bc = new Chess(fens[i]);
    const phase = phaseOf(bc, moveNo);
    const type = isBest ? null : classify(b, a);
    if (type) {
      let bestSan;
      try { bestSan = bc.move({ from: before.best.slice(0, 2), to: before.best.slice(2, 4), promotion: before.best[4] }).san; } catch { bestSan = null; }
      if (bestSan) cards.push({
        id: `${g.id}:${i}`, gameId: g.id, ply: i, fen: fens[i], color: g.color, prev: i ? moves[i - 1].lan : null, prev2: i > 1 ? moves[i - 2].lan : null,
        playedUci: m.lan, playedSan: m.san, best: before.best, bestSan, evalBefore: b, evalAfter: a, loss, type,
        phase, moveNo, eco: op.eco, opening: op.label, source: g.source, url: g.url, timeClass: g.timeClass,
        clock: clk[i], lowTime: inc === 0 && clk[i] != null && clk[i] <= lowSec && base <= 600, createdAt: Date.now(), ...newCardFields(),
      });
    }
    // Геніальний хід: (майже) найкращий, жертвує матеріал, але позиція після нього не гірша за рівну; перед цим не була розгромно виграною
    // Позиція, що вже розгромно виграна (> +6), не рахується — крім жертви фігури чи більше, що веде до форсованого мату
    const forcedMate = before.cp >= 9000;
    if (loss <= 30 && a >= -30 && (b <= 600 || forcedMate)) {
      const sac = sacrifice(fens[i], fens[i + 1], g.color);
      if (sac >= (b <= 600 ? 2 : 3)) brilliants.push({
        id: `${g.id}:${i}`, gameId: g.id, ply: i, fen: fens[i], color: g.color, uci: m.lan, san: m.san, moveNo, sac, evalBefore: b, evalAfter: a,
        phase, eco: op.eco, opening: op.label, source: g.source, url: g.url, timeClass: g.timeClass, date: g.date,
        result, oppElo, white: g.white, black: g.black,
      });
    }
  }
  const accuracy = accs.length ? Math.round(accs.reduce((x, y) => x + y, 0) / accs.length * 10) / 10 : 0;
  const meta = { v: 2, pgn: g.pgn, id: g.id, source: g.source, url: g.url, color: g.color, timeClass: g.timeClass, date: g.date, white: g.white, black: g.black,
    result, myElo, oppElo, eco: op.eco, opening: op.label, accuracy, brilliants: brilliants.length, moves: moves.length, analyzedAt: Date.now(), mistakes: cards.length };
  return { cards, meta, brilliants };
}
