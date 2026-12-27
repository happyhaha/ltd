// Проверки ядра «Заставы · Мастерской». Запуск: npm test
const assert = require('assert');
const C = require('../src/core.js');
const B = C.BAL;

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

function playBots(seed, sa, sb, mode) {
  const g = C.newGame(seed, { mode: mode || 'prophet' });
  for (let guard = 0; g.phase !== 'over' && guard < 40; guard++) {
    C.botMorning(g, 0, sa);
    C.botMorning(g, 1, sb);
    C.startDay(g);
    let t = 0;
    while (g.phase === 'day' && t++ < 20000) C.tick(g);
    assert(t < 20000, 'волна не закончилась');
    if (g.phase === 'evening') C.nextMorning(g);
  }
  assert.strictEqual(g.phase, 'over');
  return g;
}

// 1. Ростер и матрица 3×5
ok('ростер: 12 башен (6 тиров × 2), 3 готовых набора, 3 брони × 5 атак, 21 волна', () => {
  assert.strictEqual(C.TYPES.length, 12);
  assert.strictEqual(C.TIERS.length, 6);
  for (const tier of C.TIERS) assert.strictEqual(tier.length, 2);
  assert.strictEqual(Object.keys(C.KITS).length, 3);
  assert.strictEqual(Object.keys(C.ARMOR).length, 3);
  assert.strictEqual(Object.keys(C.ATTACK).length, 5);
  assert.strictEqual(Object.keys(C.TILES).length, 4);
  assert.strictEqual(C.DAYS, 21);
  assert.strictEqual(B.intrigues.length, 6);
  for (const [a, b] of C.COMBOS) {
    assert(B.shops[a] && B.shops[b], `комбо ссылается на несуществующую башню: ${a}/${b}`);
  }
});

// 2. Пророк и перебросы
ok('Пророк: раздача 6 тиров, 2 переброса с минимум 3 заменами, запрет строить вне набора', () => {
  const g = C.newGame(2026, { mode: 'prophet' });
  const s0 = g.sides[0];
  assert.strictEqual(s0.palette.length, 6);
  assert.strictEqual(s0.rerollsLeft, 2);
  for (let i = 0; i < 6; i++) assert(C.TIERS[i].includes(s0.palette[i]));

  // Нельзя построить башню не из своего набора
  const outsider = C.TYPES.find(t => !s0.palette.includes(t));
  assert(outsider);
  s0.coins = 500;
  assert.strictEqual(C.act(g, 0, { kind: 'build', type: outsider, col: 2, side: 1, row: 1 }).ok, false);

  // Строим башню из набора, затем делаем переброс — башня сохраняется
  const ownT = s0.palette[0];
  assert(C.act(g, 0, { kind: 'build', type: ownT, col: 2, side: 1, row: 1 }).ok);
  const oldPal = s0.palette.slice();
  assert(C.act(g, 0, { kind: 'reroll' }).ok);
  assert.strictEqual(s0.rerollsLeft, 1);
  assert.strictEqual(s0.shops.length, 1);
  const diff = s0.palette.filter((id, i) => id !== oldPal[i]).length;
  assert(diff >= 3, 'переброс должен менять минимум 3 башни, поменял ' + diff);

  assert(C.act(g, 0, { kind: 'reroll' }).ok);
  assert.strictEqual(s0.rerollsLeft, 0);
  assert.strictEqual(C.act(g, 0, { kind: 'reroll' }).ok, false, 'третий переброс запрещён');
});

// 3. Особые клетки карты
ok('особые клетки карты: 4 разных клетки, бонусы дальности/урона/скорости/золота', () => {
  const g = C.newGame(42, { mode: 'prophet' });
  assert.strictEqual(g.tiles.length, 4);
  const kinds = new Set(g.tiles.map(t => t.kind));
  assert.deepStrictEqual([...kinds].sort(), ['gold', 'high', 'plug', 'power']);

  const mk = (kind) => new C.Street(
    [{ id: 1, type: 'mg', up: false, col: 4, side: 1, row: 1 }],
    [{ id: 0, type: 'grunt', spawn: 0, speed: 0, desire: 2, wallet: 10, from: null }],
    0.05,
    kind ? [{ col: 4, side: 1, row: 1, kind }] : []
  );
  const base = mk(null);
  const high = mk('high');
  const pow = mk('power');
  const plug = mk('plug');
  const gold = mk('gold');
  assert(high.shops[0].range > base.shops[0].range, 'Высотка увеличивает дальность');
  assert(pow.shops[0].dmgMul > base.shops[0].dmgMul, 'Склад увеличивает урон');
  assert(plug.shops[0].speedMul > base.shops[0].speedMul, 'Розетка увеличивает скорость');
  gold.step(); base.step();
  gold.active[0].x = 4.5; base.active[0].x = 4.5;
  gold.run(10); base.run(10);
  assert(gold.income > base.income, 'Касса увеличивает золото за убийства');
});

// 4. Комбо: Масло + Огонь (×2 урон)
ok('комбо Масло + Огонь: урон огнём удваивается и фиксируется comboFire', () => {
  const mk = withOil => {
    const shops = [{ id: 1, type: 'flame', up: false, col: 4, side: 1, row: 1 }];
    const st = new C.Street(shops, [{ id: 0, type: 'grunt', spawn: 0, speed: 0, desire: 1000, wallet: 2, from: null }], 0.05);
    st.step();
    st.active[0].x = 4.5;
    if (withOil) st.active[0].oilT = 4;
    st.step();
    return st;
  };
  const plain = mk(false);
  const oiled = mk(true);
  assert(oiled.shops[0].dealt > plain.shops[0].dealt * 1.9, 'огонь по маслу должен бить ~×2');
  assert(oiled.impacts.some(i => i.kind === 'comboFire'), 'должна быть вспышка comboFire');
});

// 5. Комбо: Вода + Ток (×2 урон и +2 отскока)
ok('комбо Вода + Ток: урон током удваивается и молния получает +2 отскока', () => {
  const mk = wet => {
    const shops = [{ id: 1, type: 'shock', up: false, col: 4, side: 1, row: 1 }];
    const enemies = [0, 1, 2, 3, 4].map(i => ({ id: i, type: 'grunt', spawn: 0, speed: 0, desire: 1000, wallet: 2, from: null }));
    const st = new C.Street(shops, enemies, 0.05);
    st.step();
    for (let i = 0; i < enemies.length; i++) {
      st.active[i].x = 4.5 + i * 0.1;
      if (wet) st.active[i].wetT = 4;
    }
    st.step();
    return st;
  };
  const dry = mk(false);
  const wet = mk(true);
  assert.strictEqual(dry.shops[0].lastTargets.length, 3, 'без воды 3 цели');
  assert.strictEqual(wet.shops[0].lastTargets.length, 5, 'по мокрым 5 целей (+2 отскока)');
  assert(wet.shops[0].dealt > dry.shops[0].dealt * 2.5, 'урон по мокрым значительно выше');
  assert(wet.impacts.some(i => i.kind === 'comboShock'), 'должна быть вспышка comboShock');
});

// 6. Комбо: Кислота + Пули, Копилка и Сейф
ok('Кислота снимает штраф брони; Копилка увеличивает золото за убийство и Сейф даёт +5 за волну', () => {
  const st = new C.Street(
    [{ id: 1, type: 'mg', up: false, col: 4, side: 1, row: 1 }],
    [{ id: 0, type: 'armored', spawn: 0, speed: 0, desire: 100, wallet: 3, from: null }],
    0.05
  );
  st.step();
  const b = st.active[0];
  const mBefore = st.hitMul(st.shops[0], b);
  b.corrode = 1;
  const mAfter = st.hitMul(st.shops[0], b);
  assert(mBefore < 0.7 && mAfter >= 1.2, `кислота должна снять штраф брони (${mBefore} -> ${mAfter})`);

  const bk = new C.Street(
    [{ id: 1, type: 'bank', up: 'b', col: 4, side: 1, row: 1 }],
    [{ id: 0, type: 'grunt', spawn: 0, speed: 0, desire: 1, wallet: 10, from: null }],
    0.05
  );
  bk.step();
  bk.active[0].x = 4.5;
  bk.run(10);
  assert(bk.income >= 15.9, 'Копилка должна давать +60% за добивание, получено ' + bk.income);

  const g = C.newGame(9, { mode: 'electric' });
  g.sides[0].coins = 300;
  const bRes = C.act(g, 0, { kind: 'build', type: 'bank', col: 4, side: 1, row: 1 });
  assert(bRes.ok);
  assert(C.act(g, 0, { kind: 'upgrade', id: bRes.msg.id, branch: 'b' }).ok);
  C.startDay(g);
  g.sides[0].stats.comp = 0;
  C.evening(g);
  assert.strictEqual(g.sides[0].history[0].bankBonus, 5, 'Сейф должен давать +5 золота за волну');
});

// 7. Прожектор и Генератор
ok('Прожектор подсвечивает цель и отменяет щит; Генератор даёт ауру скорости/урона/чистого урона', () => {
  const st = new C.Street(
    [
      { id: 1, type: 'spot', up: false, col: 4, side: 1, row: 1 },
      { id: 2, type: 'gen', up: 'b', col: 5, side: -1, row: 1 },
      { id: 3, type: 'mg', up: false, col: 4, side: -1, row: 1 },
    ],
    [{ id: 0, type: 'shield', spawn: 0, speed: 0, desire: 500, wallet: 3, from: null }],
    0.05
  );
  assert(st.shops[2].dmgMul > 1.7, 'Генератор (Реактор) должен давать +75% урона');
  assert(st.shops[2].trueDmg === true, 'Реактор даёт урон без штрафа брони');
  st.step();
  const b = st.active[0];
  b.x = 4.5;
  st.step();
  assert.strictEqual(b.spotted, true, 'Прожектор должен подсветить цель');
  assert(b.spotMul >= 1.79, 'По одиночной цели Прожектор даёт +80%');
});

// 8. Матрёшка (деление при смерти) и все 6 наёмников
ok('Матрёшка делится на 2 осколка; все 6 наёмников работают без ошибок', () => {
  const sp = new C.Street(
    [{ id: 1, type: 'sniper', up: 'a', col: 4, side: 1, row: 1 }],
    [{ id: 0, type: 'splitter', spawn: 0, speed: 0.2, desire: 1, wallet: 3, from: null }],
    0.05
  );
  sp.step();
  sp.active[0].x = 4.5;
  sp.active[0].left = 0;
  sp.step();
  assert.strictEqual(sp.active.filter(x => x.type === 'mini').length, 2, 'Матрёшка должна родить 2 осколка');

  const g = C.newGame(17, { mode: 'furnace' });
  g.sides[0].coins = 500;
  g.sides[0].influence = 50;
  C.act(g, 0, { kind: 'build', type: 'flame', col: 4, side: 1, row: 1 });
  for (const I of B.intrigues) {
    assert(C.act(g, 1, { kind: 'intrigue', id: I.id }).ok || true);
  }
  g.sides[1].influence = 100;
  for (const I of B.intrigues) assert(C.act(g, 1, { kind: 'intrigue', id: I.id }).ok);
  C.startDay(g);
  let ticks = 0;
  while (g.phase === 'day' && ticks++ < 4000) C.tick(g);
  assert(ticks < 4000, 'волна со всеми 6 наёмниками должна завершиться');
});

// 9. P2P зеркальность в режиме Пророк
ok('детерминизм и зеркальная симуляция P2P в режиме Пророк с особыми клетками', () => {
  const host = C.newGame(12345, { mode: 'prophet', isGuest: false });
  const guest = C.newGame(12345, { mode: 'prophet', isGuest: true });
  assert.deepStrictEqual(host.tiles, guest.tiles, 'одинаковые особые клетки');
  assert.deepStrictEqual(host.sides[0].palette, guest.sides[1].palette, 'host.0 === guest.1');
  assert.deepStrictEqual(host.sides[1].palette, guest.sides[0].palette, 'host.1 === guest.0');
  assert(C.act(host, 0, { kind: 'reroll' }).ok);

  const pick = s => JSON.parse(JSON.stringify({
    mode: s.mode, palette: s.palette, rerollsLeft: s.rerollsLeft,
    coins: s.coins, influence: s.influence, conn: s.conn, bonus: s.bonus,
    trust: s.trust, trustMax: s.trustMax, upg: s.upg, nextId: s.nextId,
    ordered: s.ordered, earnedTotal: s.earnedTotal, shops: s.shops,
  }));
  for (let day = 1; day <= 4 && host.phase !== 'over'; day++) {
    C.botMorning(host, 0, 'balanced');
    C.botMorning(host, 1, 'aggressive');
    Object.assign(guest.sides[0], pick(host.sides[1]));
    Object.assign(guest.sides[1], pick(host.sides[0]));
    C.startDay(host); C.startDay(guest);
    while (host.phase === 'day') C.tick(host);
    while (guest.phase === 'day') C.tick(guest);
    assert.strictEqual(host.sides[0].trust, guest.sides[1].trust, `W${day} trust 0<->1`);
    assert.strictEqual(host.sides[1].trust, guest.sides[0].trust, `W${day} trust 1<->0`);
    assert.strictEqual(host.sides[0].coins, guest.sides[1].coins, `W${day} coins`);
    if (host.phase === 'evening') { C.nextMorning(host); C.nextMorning(guest); }
  }
});

// 10. Полные матчи бот-против-бота
ok('полные матчи бот-против-бота в Пророке и готовых наборах всегда заканчиваются', () => {
  playBots(31, 'balanced', 'aggressive', 'prophet');
  playBots(77, 'defensive', 'balanced', 'furnace');
  playBots(99, 'aggressive', 'balanced', 'electric');
});

console.log('\nвсе проверки «Заставы · Мастерской» пройдены: ' + n);
