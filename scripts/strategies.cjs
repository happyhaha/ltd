// Анализ стратегий. Запуск: npm run strategies [сидов]
// 1) Выживание против волн: игрок строит только разрешённые башни, соперник не шлёт наёмников.
// 2) Дуэль: стратегия против обычного бота, который строит что угодно.
const C = require('../src/core.js'), B = C.BAL;
const N = +process.argv[2] || 3;
const S = {
  'Все башни (адаптивно)': C.TYPES,
  'Только лучники': ['archer'],
  'Только баллисты': ['ballista'],
  'Только катапульты': ['catapult'],
  'Только молоты': ['stone'],
  'Только маги': ['mage'],
  'Только снежные': ['frost'],
  'Лучники + знамёна': ['archer', 'banner'],
  'Баллисты + знамёна': ['ballista', 'banner'],
  'Лучники + снежные': ['archer', 'frost'],
  'Молоты + катапульты': ['stone', 'catapult'],
  'Без колющих': ['catapult', 'stone', 'mage', 'frost', 'banner'],
};
function play(seed, typesA, typesB, mercs) {
  const g = C.newGame(seed);
  for (let guard = 0; g.phase !== 'over' && guard < 80; guard++) {
    C.botMorning(g, 0, 'balanced', { types: typesA, noMercs: !mercs });
    C.botMorning(g, 1, 'balanced', { types: typesB, noMercs: !mercs });
    C.startDay(g);
    let n = 0; while (g.phase === 'day' && n++ < 60000) C.tick(g);
    if (g.phase === 'evening') C.nextMorning(g);
  }
  return g;
}
const t0 = Date.now(), rows = [];
for (const [name, types] of Object.entries(S)) {
  let pveDead = 0, pveWave = 0, pveHp = 0, pvpWin = 0, pvpLoss = 0, leaks = Array(C.DAYS + 1).fill(0), worst = {};
  for (let k = 1; k <= N; k++) {
    const g = play(1000 + k * 17, types, C.TYPES, false);
    const me = g.sides[0];
    if (me.trust <= 0) pveDead++; pveWave += Math.min(g.day, C.DAYS); pveHp += Math.max(0, me.trust);
    for (const h of me.history) { leaks[h.day] += h.comp / N; }
    const d = play(2000 + k * 31, types, C.TYPES, true);
    const w = d.over ? d.over.winner : null; if (w === 0) pvpWin++; else if (w === 1) pvpLoss++;
  }
  const bad = leaks.map((v, i) => [i, v]).filter(([i, v]) => i && v >= 2).map(([i, v]) => `${i}(${v.toFixed(0)})`);
  rows.push({ name, dead: pveDead, wave: pveWave / N, hp: pveHp / N, win: pvpWin, loss: pvpLoss, bad });
  console.log(`${name.padEnd(24)} против волн: пал ${pveDead}/${N}, до волны ~${(pveWave / N).toFixed(0)}, здоровье ${(pveHp / N).toFixed(0)} | против бота: ${pvpWin}–${pvpLoss} | трудные волны: ${bad.join(' ') || '—'}`);
}
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} с`);
module.exports = rows;
