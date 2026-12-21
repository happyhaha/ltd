// Анализ стратегий. Запуск: npm run strategies [сидов]
// 1) Выживание против волн: игрок строит только разрешённые башни, соперник не шлёт наёмников.
// 2) Дуэль: стратегия против обычного бота, который строит что угодно.
// 3) Человеческий тест «Раш стрелков + шахты».
const C = require('../src/core.js'), B = C.BAL;
const N = +process.argv[2] || 3;
const S = {
  'Все башни (адаптивно)': C.TYPES,
  'Только стрелки': ['crossbow'],
  'Только мортиры': ['catapult'],
  'Только казармы': ['stone'],
  'Только маги': ['mage'],
  'Только снежные': ['frost'],
  'Стрелки + знамёна': ['crossbow', 'banner'],
  'Стрелки + снежные': ['crossbow', 'frost'],
  'Казармы + мортиры': ['stone', 'catapult'],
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
// Человеческая стратегия «Раш стрелков + шахты»:
// строит 1–2 стрелков, копит на шахты, шлёт drummer по 2 кристалла, качает стрелков в ветки a/b до Т3.
function crossbowRushMorning(g, si, sendMercs) {
  const s = g.sides[si];
  const freeCell = () => {
    const cells = C.allCells().filter(c => !C.shopAt(s, c.col, c.side, c.row));
    cells.sort((a, b) => (a.row - b.row) * 3 + Math.abs(a.col - 4) - Math.abs(b.col - 4) || a.side - b.side);
    return cells[0] || null;
  };
  const crossbows = () => s.shops.filter(x => x.type === 'crossbow');

  // 1. Старт: 1–2 базовых стрелка
  while (crossbows().length < 2 && s.coins >= B.shops.crossbow.cost) {
    const c = freeCell(); if (!c) break;
    if (!C.act(g, si, { kind: 'build', type: 'crossbow', col: c.col, side: c.side, row: c.row }).ok) break;
  }
  // 2. Копим и покупаем шахты (если у нас уже есть стрелки)
  const targetMines = 5;
  if (g.day >= 2 && s.conn < targetMines && s.coins >= B.eco.connCost(s.conn)) {
    C.act(g, si, { kind: 'conn' });
  }
  // 3. Шлём барабанщиков по 2 кристалла (пока играем против бота с наёмниками)
  const drumCost = C.INTR.drummer.cost;
  while (sendMercs && g.day >= 2 && s.influence >= drumCost) {
    if (!C.act(g, si, { kind: 'intrigue', id: 'drummer' }).ok) break;
  }
  // 4. Не тратим последние деньги, пока копим на следующую шахту в ранней игре
  const saveForMine = g.day <= 8 && s.conn < targetMines && s.coins < B.eco.connCost(s.conn);
  if (!saveForMine) {
    // Сначала доводим существующих стрелков в ветки a/b до Т3
    for (let guard = 0; guard < 20; guard++) {
      const sh = crossbows().find(x => C.level(x.up) < 3);
      if (!sh) break;
      const br = sh.up ? null : (sh.id % 2 ? 'a' : 'b');
      const nx = C.nextUp(sh.up, br);
      const cost = B.shops.crossbow.ups[nx].cost;
      if (s.coins < cost) break;
      if (!C.act(g, si, { kind: 'upgrade', id: sh.id, branch: br }).ok) break;
    }
    // Если первые стрелки уже Т3 — достраиваем новых и тоже качаем до Т3
    while (s.coins >= B.shops.crossbow.cost) {
      const c = freeCell(); if (!c) break;
      const r = C.act(g, si, { kind: 'build', type: 'crossbow', col: c.col, side: c.side, row: c.row });
      if (!r.ok) break;
      const sh = r.msg;
      for (const br of [sh.id % 2 ? 'a' : 'b', null]) {
        const nx = C.nextUp(sh.up, br);
        if (nx && s.coins >= B.shops.crossbow.ups[nx].cost) {
          C.act(g, si, { kind: 'upgrade', id: sh.id, branch: br });
        }
      }
    }
  }
}
function playCrossbowRush(seed, mercs) {
  const g = C.newGame(seed);
  for (let guard = 0; g.phase !== 'over' && guard < 80; guard++) {
    crossbowRushMorning(g, 0, mercs);
    C.botMorning(g, 1, 'balanced', { noMercs: !mercs });
    C.startDay(g);
    let n = 0; while (g.phase === 'day' && n++ < 60000) C.tick(g);
    if (g.phase === 'evening') C.nextMorning(g);
  }
  return g;
}

const t0 = Date.now(), rows = [];
for (const [name, types] of Object.entries(S)) {
  let pveDead = 0, pveWave = 0, pveHp = 0, pvpWin = 0, pvpLoss = 0, leaks = Array(C.DAYS + 1).fill(0);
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

console.log('\n--- Человеческий тест: Раш стрелков + шахты ---');
for (const [label, mercs] of [['Против чистых волн', false], ['Против бота (balanced + drummer)', true]]) {
  let dead = 0, waveSum = 0, hpSum = 0, win = 0, loss = 0;
  const leaks = Array(C.DAYS + 1).fill(0), seen = Array(C.DAYS + 1).fill(0);
  for (let k = 1; k <= N; k++) {
    const g = playCrossbowRush((mercs ? 4000 : 3000) + k * 23, mercs);
    const me = g.sides[0];
    if (me.trust <= 0) dead++;
    waveSum += Math.min(g.day, C.DAYS);
    hpSum += Math.max(0, me.trust);
    const w = g.over ? g.over.winner : null;
    if (w === 0) win++; else if (w === 1) loss++;
    for (const h of me.history) { leaks[h.day] += h.comp; seen[h.day]++; }
  }
  const leakedWaves = [];
  for (let d = 1; d <= C.DAYS; d++) {
    if (seen[d] && leaks[d] > 0) leakedWaves.push(`${d}(${(leaks[d] / seen[d]).toFixed(1)})`);
  }
  const res = mercs ? `счёт ${win}–${loss}` : `здоровье ${(hpSum / N).toFixed(0)}`;
  console.log(`${label.padEnd(34)} пал ${dead}/${N}, до волны ~${(waveSum / N).toFixed(1)}, ${res} | пропуски по волнам: ${leakedWaves.join(' ') || '—'}`);
}

console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} с`);
module.exports = rows;
