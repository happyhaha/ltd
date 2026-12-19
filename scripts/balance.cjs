const C = require('../src/core.js');
const styles = ['balanced', 'aggressive', 'defensive'];
function play(seed, sa, sb, verbose) {
  const g = C.newGame(seed);
  g.sides[0].isBot = true;
  let guard = 0;
  while (g.phase !== 'over' && guard++ < 50) {
    C.botMorning(g, 0, sa); C.botMorning(g, 1, sb);
    C.startDay(g);
    let n = 0; while (g.phase === 'day' && n++ < 40000) C.tick(g);
    if (n >= 40000) throw new Error('day did not end, day ' + g.day);
    if (verbose) {
      const line = g.sides.map(s => `${s.name}: trust ${s.trust.toFixed(0)}/${s.trustMax} coins ${s.coins.toFixed(0)} infl ${s.influence} shops ${s.shops.length} comp ${s.history.at(-1)?.comp ?? '-'} in:[${s.incoming.join(',')}]`).join(' | ');
      console.log(`d${g.day} t=${g.dayTime.toFixed(0)}s  ${line}`);
    }
    if (g.phase === 'evening') C.nextMorning(g);
  }
  return g;
}
// self-check: section 5 basics
{
  const B = [{ id: 0, type: 'warlock', spawn: 0, speed: 0.75, desire: 10, wallet: 9, from: null }];
  const shops = [{ type: 'mage', up: false, col: 4, side: 1, row: 1, stock: 150 }, { type: 'archer', up: false, col: 4, side: -1, row: 1, stock: 60 }];
  const st = new C.Street(shops, B, 0.05, false).run();
  const sold = st.shops.map(s => s.sold);
  console.log('selfcheck warlock: sat', st.sat, 'sold', sold.map(x => x.toFixed(2)), 'sum', (sold[0] + sold[1]).toFixed(3), 'ratio', (sold[0] / sold[1]).toFixed(2), '(expect 4.2/0.8=5.25)');
}
const t0 = Date.now();
play(7, 'balanced', 'balanced', true);
console.log('one match ms', Date.now() - t0);
const res = {};
for (const sa of styles) for (const sb of styles) {
  const r = { A: 0, B: 0, draw: 0, days: 0, ko: 0, trustEnd: [], coinsEnd: [] };
  for (let seed = 1; seed <= 20; seed++) {
    const g = play(seed * 97, sa, sb);
    const w = g.over.winner; if (w === 0) r.A++; else if (w === 1) r.B++; else r.draw++;
    r.days += g.day; if (g.over.why.includes('нул')) r.ko++;
    r.trustEnd.push(...g.sides.map(s => Math.round(s.trust))); r.coinsEnd.push(...g.sides.map(s => Math.round(s.coins)));
  }
  const avg = a => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(0);
  console.log(`${sa.padEnd(10)} vs ${sb.padEnd(10)} A ${r.A} B ${r.B} draw ${r.draw} | avg end day ${(r.days / 20).toFixed(1)} KO ${r.ko} | trust end avg ${avg(r.trustEnd)} min ${Math.min(...r.trustEnd)} | coins end avg ${avg(r.coinsEnd)}`);
}
console.log('total s', (Date.now() - t0) / 1000);
