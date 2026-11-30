// Імпорт партій з Chess.com та Lichess
async function getJson(url, opts) {
  let r;
  try { r = await fetch(url, opts); } catch { throw new Error('Мережева помилка: перевірте інтернет-з’єднання'); }
  if (r.status === 404) throw new Error('Користувача не знайдено');
  if (r.status === 429) throw new Error('Ліміт запитів API вичерпано — зачекайте хвилину й спробуйте знову');
  if (!r.ok) throw new Error('Помилка API: HTTP ' + r.status);
  return r;
}
async function chesscom(user, { count, classes, color }, status) {
  const u = user.toLowerCase();
  const base = 'https://api.chess.com/pub/player/' + encodeURIComponent(u);
  const arch = await (await getJson(base + '/games/archives')).json();
  const out = [];
  for (const url of (arch.archives || []).slice().reverse()) {
    if (out.length >= count) break;
    status('Chess.com: ' + url.split('/').slice(-2).join('/'));
    const j = await (await getJson(url)).json();
    for (const g of (j.games || []).slice().reverse()) {
      if (!g.pgn || g.rules !== 'chess' || !classes.includes(g.time_class)) continue;
      const c = g.white.username.toLowerCase() === u ? 'w' : 'b';
      if (color !== 'both' && color !== c) continue;
      out.push({ id: 'cc:' + (g.uuid || g.url), source: 'chesscom', url: g.url, pgn: g.pgn, color: c, timeClass: g.time_class,
        date: (g.end_time || 0) * 1000, white: g.white.username, black: g.black.username });
      if (out.length >= count) break;
    }
  }
  return out;
}
async function lichess(user, { count, classes, color }, status) {
  status('Lichess: завантаження…');
  const p = new URLSearchParams({ max: String(count), pgnInJson: 'true', clocks: 'true', opening: 'true', perfType: classes.join(',') });
  if (color !== 'both') p.set('color', color === 'w' ? 'white' : 'black');
  const r = await getJson(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?${p}`, { headers: { Accept: 'application/x-ndjson' } });
  const out = [];
  for (const line of (await r.text()).split('\n')) {
    if (!line.trim()) continue;
    let g; try { g = JSON.parse(line); } catch { continue; }
    if (!g.pgn || (g.variant && g.variant !== 'standard')) continue;
    const w = g.players?.white?.user?.name || '?', b = g.players?.black?.user?.name || '?';
    out.push({ id: 'li:' + g.id, source: 'lichess', url: 'https://lichess.org/' + g.id, pgn: g.pgn,
      color: w.toLowerCase() === user.toLowerCase() ? 'w' : 'b', timeClass: g.speed, date: g.createdAt, white: w, black: b });
  }
  return out;
}
export function fetchGames(platform, user, opts, status) {
  if (!user.trim()) throw new Error('Введіть нікнейм');
  if (!opts.classes.length) throw new Error('Оберіть хоча б один контроль часу');
  return (platform === 'lichess' ? lichess : chesscom)(user.trim(), opts, status);
}
