// Копіює однопотокову WASM-збірку Stockfish з node_modules у public/stockfish
import fs from 'node:fs';
import path from 'node:path';
const src = path.resolve('node_modules/stockfish');
const out = path.resolve('public/stockfish');
const walk = d => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]) : [];
const files = walk(path.join(src, 'src')).filter(f => path.dirname(f) === path.join(src, 'src') && /^stockfish.*single\.(js|wasm)$/.test(path.basename(f)));
const js = files.filter(f => f.endsWith('.js'));
const pick = js.find(f => /lite/.test(f)) || js[0];
if (!pick) { console.warn('[stockfish] single-thread збірку не знайдено в node_modules/stockfish'); process.exit(0); }
const base = path.basename(pick, '.js');
fs.mkdirSync(out, { recursive: true });
for (const f of files.filter(f => path.basename(f).startsWith(base) && /\.(js|wasm)$/.test(f)))
  fs.copyFileSync(f, path.join(out, path.basename(f)));
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ js: base + '.js' }));
console.log('[stockfish] скопійовано:', base);
