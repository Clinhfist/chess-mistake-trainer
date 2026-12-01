// Розбір PGN, аналіз позицій гравця, класифікація помилок
import { Chess } from 'chess.js';
import { evaluate } from './engine.js';
import * as db from './store.js';
import { newCardFields } from './srs.js';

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

export async function analyzeGame(g, { depth, lowSec }, cancelled, progress) {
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
  const fens = [moves[0].before, ...moves.map(m => m.after)];
  const cards = [];
  for (let i = 0; i < moves.length; i++) {
    if (cancelled()) break;
    progress && progress(i, moves.length);
    const m = moves[i];
    if (m.color !== g.color) continue;
    const next = new Chess(fens[i + 1]);
    if (next.isCheckmate()) continue;
    const before = await evalCached(fens[i], depth);
    if (!before.best || before.best === m.lan) continue;
    const afterCp = next.isGameOver() ? 0 : -(await evalCached(fens[i + 1], depth)).cp;
    const b = clamp(before.cp), a = clamp(afterCp);
    const type = classify(b, a);
    if (!type) continue;
    const bc = new Chess(fens[i]);
    let bestSan;
    try { bestSan = bc.move({ from: before.best.slice(0, 2), to: before.best.slice(2, 4), promotion: before.best[4] }).san; } catch { continue; }
    const moveNo = +fens[i].split(' ')[5] || Math.floor(i / 2) + 1;
    cards.push({
      id: `${g.id}:${i}`, gameId: g.id, ply: i, fen: fens[i], color: g.color, prev: i ? moves[i - 1].lan : null, prev2: i > 1 ? moves[i - 2].lan : null,
      playedUci: m.lan, playedSan: m.san, best: before.best, bestSan, evalBefore: b, evalAfter: a, loss: b - a, type,
      phase: phaseOf(new Chess(fens[i]), moveNo), moveNo, eco: op.eco, opening: op.label, source: g.source, url: g.url, timeClass: g.timeClass,
      clock: clk[i], lowTime: inc === 0 && clk[i] != null && clk[i] <= lowSec && base <= 600, createdAt: Date.now(), ...newCardFields(),
    });
  }
  const meta = { id: g.id, source: g.source, url: g.url, color: g.color, timeClass: g.timeClass, date: g.date, white: g.white, black: g.black,
    result: h.Result || '', eco: op.eco, opening: op.label, analyzedAt: Date.now(), mistakes: cards.length };
  return { cards, meta };
}
