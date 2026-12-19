// Баланс: матчи бот против бота. Запуск: npm run balance [сидов на пару стилей]
const C = require('../src/core.js');
const styles = ['balanced', 'aggressive', 'defensive'];
const N = +process.argv[2] || 6;
function play(seed, sa, sb) {
  const g = C.newGame(seed);
  for (let guard = 0; g.phase !== 'over' && guard < 80; guard++) {
    C.botMorning(g, 0, sa); C.botMorning(g, 1, sb); C.startDay(g);
    let n = 0; while (g.phase === 'day' && n++ < 40000) C.tick(g);
    if (g.phase === 'evening') C.nextMorning(g);
  }
  return g;
}
const spawnT = {}, leakT = {};
const t0 = Date.now(), towers = {}, ups = {}, leaksByDay = Array(C.DAYS + 1).fill(0), ends = [];
for (const sa of styles) for (const sb of styles) {
  const r = { A: 0, B: 0, d: 0, ko: 0, day: 0, trust: [], coins: [] };
  for (let k = 1; k <= N; k++) {
    const g = play(k * 97 + sa.length * 7 + sb.length, sa, sb);
    const w = g.over.winner; if (w === 0) r.A++; else if (w === 1) r.B++; else r.d++;
    if (g.over.why.includes('пал')) r.ko++;
    r.day += g.day; ends.push(g.day);
    for (const s of g.sides) {
      r.trust.push(Math.round(s.trust)); r.coins.push(Math.round(s.coins));
      for (const sh of s.shops) { towers[sh.type] = (towers[sh.type] || 0) + 1; if (sh.up) ups[sh.type + '.' + sh.up] = (ups[sh.type + '.' + sh.up] || 0) + 1; }
      for (const h of s.history) { leaksByDay[h.day] += h.comp; for (const k in h.spawnT) { spawnT[k] = (spawnT[k] || 0) + h.spawnT[k]; leakT[k] = (leakT[k] || 0) + (h.leakT[k] || 0); } }
    }
  }
  const avg = a => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(0);
  console.log(`${sa.padEnd(10)} vs ${sb.padEnd(10)} A ${r.A} B ${r.B} ничьих ${r.d} | конец ~${(r.day / N).toFixed(1)} волна, нокаутов ${r.ko} | здоровье ${avg(r.trust)} | золото ${avg(r.coins)}`);
}
const tot = Object.values(towers).reduce((a, b) => a + b, 0);
console.log('\nБашни в конце матчей:', Object.entries(towers).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${C.BAL.shops[k].name} ${(100 * v / tot).toFixed(0)}%`).join(', '));
console.log('Улучшения:', Object.entries(ups).sort((a, b) => b[1] - a[1]).map(([k, v]) => { const [t, br] = k.split('.'); return `${C.BAL.shops[t].ups[br].name} ${v}`; }).join(', '));
console.log('Прорывов по волнам (на сторону):', leaksByDay.slice(1).map(v => (v / (styles.length ** 2 * N * 2)).toFixed(1)).join(' '));
console.log('Прорывается по видам врагов:', Object.keys(spawnT).map(k => `${C.BAL.buyers[k].name} ${Math.round(100 * (leakT[k] || 0) / spawnT[k])}%`).join(', '));
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} с`);
