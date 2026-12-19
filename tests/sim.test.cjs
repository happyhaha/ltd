// Быстрые проверки ядра. Запуск: npm test
const assert = require('assert');
const C = require('../src/core.js');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

function playBots(seed, sa, sb) {
  const g = C.newGame(seed);
  for (let guard = 0; g.phase !== 'over' && guard < 40; guard++) {
    C.botMorning(g, 0, sa); C.botMorning(g, 1, sb); C.startDay(g);
    let t = 0; while (g.phase === 'day' && t++ < 40000) C.tick(g);
    assert(t < 40000, 'волна не закончилась');
    if (g.phase === 'evening') C.nextMorning(g);
  }
  assert.strictEqual(g.phase, 'over'); return g;
}

ok('башня бьёт цель ближе к выходу, урон делится без потерь', () => {
  const B = [{ id: 0, type: 'warlock', spawn: 0, speed: 0.75, desire: 10, wallet: 9, from: null }];
  const shops = [{ type: 'mage', up: false, col: 4, side: 1, row: 1, stock: 1e9 }, { type: 'archer', up: false, col: 4, side: -1, row: 1, stock: 1e9 }];
  const st = new C.Street(shops, B, 0.05, false).run();
  assert.strictEqual(st.sat, 1);
  assert(Math.abs(st.shops[0].sold + st.shops[1].sold - 10) < 1e-9);
});

ok('матч бот против бота всегда заканчивается', () => {
  for (const s of ['balanced', 'aggressive', 'defensive']) for (let seed = 1; seed <= 3; seed++) playBots(seed * 31, s, 'balanced');
});

ok('одинаковый сид даёт одинаковый матч', () => {
  const a = playBots(777, 'balanced', 'aggressive'), b = playBots(777, 'balanced', 'aggressive');
  assert.deepStrictEqual(a.sides.map(s => s.trust), b.sides.map(s => s.trust));
});

// Мультиплеер держится на том, что у двух игроков бой считается одинаково,
// хотя у каждого «Вы» — это сторона 0. Проверяем: два зеркальных мира дают зеркальный результат.
ok('зеркальная симуляция для мультиплеера', () => {
  const g1 = C.newGame(5), g2 = C.newGame(5);
  const pick = s => JSON.parse(JSON.stringify((({ coins, influence, conn, bonus, trust, trustMax, upg, shops, nextId, ordered, earnedTotal }) =>
    ({ coins, influence, conn, bonus, trust, trustMax, upg, shops, nextId, ordered, earnedTotal }))(s)));
  for (let day = 1; day <= 10 && g1.phase !== 'over'; day++) {
    C.botMorning(g1, 0, 'balanced'); C.botMorning(g1, 1, 'aggressive');
    Object.assign(g2.sides[0], pick(g1.sides[1])); Object.assign(g2.sides[1], pick(g1.sides[0]));
    C.startDay(g1); C.startDay(g2);
    while (g1.phase === 'day') C.tick(g1);
    while (g2.phase === 'day') C.tick(g2);
    assert.strictEqual(g1.sides[0].trust, g2.sides[1].trust, 'день ' + day);
    assert.strictEqual(g1.sides[1].trust, g2.sides[0].trust, 'день ' + day);
    assert.strictEqual(g1.phase, g2.phase);
    if (g1.phase === 'evening') { C.nextMorning(g1); C.nextMorning(g2); }
  }
});
console.log(`\nвсе проверки пройдены: ${n}`);
