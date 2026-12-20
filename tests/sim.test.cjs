// Быстрые проверки ядра. Запуск: npm test
const assert = require('assert');
const C = require('../src/core.js');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

function playBots(seed, sa, sb) {
  const g = C.newGame(seed);
  for (let guard = 0; g.phase !== 'over' && guard < 80; guard++) {
    C.botMorning(g, 0, sa); C.botMorning(g, 1, sb); C.startDay(g);
    let t = 0; while (g.phase === 'day' && t++ < 40000) C.tick(g);
    assert(t < 40000, 'волна не закончилась');
    if (g.phase === 'evening') C.nextMorning(g);
  }
  assert.strictEqual(g.phase, 'over'); return g;
}

ok('урон зависит от брони, знамя усиливает соседей', () => {
  const W = () => [{ id: 0, type: 'warlock', spawn: 0, speed: 0.75, desire: 10, wallet: 8, from: null }];
  const mage = [{ type: 'mage', up: false, col: 4, side: 1, row: 1 }], archer = [{ type: 'crossbow', up: false, col: 4, side: 1, row: 1 }];
  const m = new C.Street(mage, W(), 0.05, false).run(), a = new C.Street(archer, W(), 0.05, false).run();
  assert.strictEqual(m.sat, 1);
  assert(m.shops[0].dealt / m.t > a.shops[0].dealt / a.t, 'маг по магической броне сильнее арбалетчиков');
  const withBanner = new C.Street(archer.concat([{ type: 'banner', up: false, col: 5, side: 1, row: 1 }]), W(), 0.05, false);
  assert(Math.abs(withBanner.shops[0].dmgMul - (1 + C.BAL.shops.banner.base.aura.dmg)) < 1e-9);
});

ok('матч бот против бота всегда заканчивается', () => {
  for (const s of ['balanced', 'aggressive', 'defensive']) playBots(31, s, 'balanced');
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
  for (let day = 1; day <= C.DAYS && g1.phase !== 'over'; day++) {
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
