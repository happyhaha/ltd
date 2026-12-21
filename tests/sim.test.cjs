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
  const m = new C.Street(mage, W(), 0.05).run(), a = new C.Street(archer, W(), 0.05).run();
  assert.strictEqual(m.sat, 1);
  assert(m.shops[0].dealt / m.t > a.shops[0].dealt / a.t, 'маг по магической броне сильнее арбалетчиков');
  const withBanner = new C.Street(archer.concat([{ type: 'banner', up: false, col: 5, side: 1, row: 1 }]), W(), 0.05);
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
  const pick = s => JSON.parse(JSON.stringify({
    coins: s.coins, influence: s.influence, conn: s.conn, bonus: s.bonus,
    trust: s.trust, trustMax: s.trustMax, upg: s.upg, nextId: s.nextId,
    ordered: s.ordered, earnedTotal: s.earnedTotal,
    shops: s.shops.map(({ id, type, up, col, side, row, builtDay, invested, spentTodayDay, spentToday }) =>
      ({ id, type, up, col, side, row, builtDay, invested, spentTodayDay, spentToday })),
  }));
  for (let day = 1; day <= C.DAYS && g1.phase !== 'over'; day++) {
    C.botMorning(g1, 0, 'balanced'); C.botMorning(g1, 1, 'aggressive');
    Object.assign(g2.sides[0], pick(g1.sides[1])); Object.assign(g2.sides[1], pick(g1.sides[0]));
    for (const sh of g2.sides[0].shops) {
      assert(typeof sh.spentTodayDay === 'number' && typeof sh.spentToday === 'number');
    }
    C.startDay(g1); C.startDay(g2);
    while (g1.phase === 'day') C.tick(g1);
    while (g2.phase === 'day') C.tick(g2);
    assert.strictEqual(g1.sides[0].trust, g2.sides[1].trust, 'день ' + day);
    assert.strictEqual(g1.sides[1].trust, g2.sides[0].trust, 'день ' + day);
    assert.strictEqual(g1.phase, g2.phase);
    if (g1.phase === 'evening') { C.nextMorning(g1); C.nextMorning(g2); }
  }
});

ok('burn: истечение, сброс DPS, синергия с brittle и учёт burnSource.dealt', () => {
  // 1) Истечение и сброс DPS: сильный поджог (напалм) истекает, затем слабый (огненные снаряды) не наследует DPS
  const strongCat = [{ type: 'catapult', up: 'a2', col: 1, side: 1, row: 1 }];
  const weakCat = [{ type: 'catapult', up: 'a', col: 6, side: 1, row: 1 }];
  const b1 = { id: 0, type: 'knight', spawn: 0, speed: 0.0, desire: 1000, wallet: 5, from: null };
  const s = new C.Street(strongCat, [b1], 0.05);
  s.step();
  const active = s.active[0];
  assert.strictEqual(active.burnDps, C.BAL.shops.catapult.ups.a2.burn.dps);
  assert.strictEqual(active.burnSource, s.shops[0]);
  const dealtBefore = s.shops[0].dealt;
  // Отводим врага из зоны катапульты и ждём истечения поджога
  active.x = 9;
  for (let i = 0; i < 85; i++) s.step();
  assert.strictEqual(active.burnT, 0);
  assert.strictEqual(active.burnDps, 0);
  assert.strictEqual(active.burnSource, null);
  assert(s.shops[0].dealt > dealtBefore, 'урон горения должен засчитываться burnSource.dealt');

  // Подводим к слабой катапульте — должен примениться её меньший DPS
  const s2 = new C.Street(weakCat, [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 5, from: null }], 0.05);
  s2.step();
  const a2 = s2.active[0];
  a2.x = 0; // вне дальности катапульты, чтобы сильный поджог успел истечь
  a2.burnT = 0.05; a2.burnDps = 10; a2.burnSource = null;
  s2.step(); // burnT истекает и сбрасывает burnDps / burnSource
  assert.strictEqual(a2.burnT, 0);
  assert.strictEqual(a2.burnDps, 0);
  assert.strictEqual(a2.burnSource, null);
  a2.x = 6.5; // теперь слабая катапульта поджигает заново
  s2.step();
  assert.strictEqual(a2.burnDps, C.BAL.shops.catapult.ups.a.burn.dps);
  assert.strictEqual(a2.burnSource, s2.shops[0]);

  // 2) Синергия с brittle: горение бьёт больнее по хрупкой цели
  const noBrittle = new C.Street([], [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 5, from: null }], 0.05);
  const withBrittle = new C.Street([], [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 5, from: null }], 0.05);
  noBrittle.step(); withBrittle.step();
  noBrittle.active[0].burnT = 1; noBrittle.active[0].burnDps = 4;
  withBrittle.active[0].burnT = 1; withBrittle.active[0].burnDps = 4; withBrittle.active[0].brittleNext = 0.5;
  noBrittle.step(); withBrittle.step();
  const dNo = 1000 - noBrittle.active[0].left, dYes = 1000 - withBrittle.active[0].left;
  assert(Math.abs(dYes / dNo - 1.5) < 1e-9, 'brittle должен усиливать урон от горения');
});

ok('refund: новая башня 100%, старая с апгрейдом сегодня, старая без апгрейда 50%', () => {
  const g = C.newGame(1);
  g.sides[0].coins = 500;
  const b = C.act(g, 0, { kind: 'build', type: 'crossbow', col: 2, side: 1, row: 1 });
  assert(b.ok);
  const sh = b.msg;
  const cost0 = C.BAL.shops.crossbow.cost;
  assert.strictEqual(C.refund(g, sh), cost0, 'новая башня — 100%');

  // Переходим на следующий день (имитируем начало следующего утра)
  g.day = 2;
  assert.strictEqual(C.refund(g, sh), Math.floor(cost0 / 2), 'старая без апгрейда — 50%');

  // Улучшаем старую башню на 2-й день
  const upCost = C.BAL.shops.crossbow.ups.a.cost;
  const u = C.act(g, 0, { kind: 'upgrade', id: sh.id, branch: 'a' });
  assert(u.ok);
  assert.strictEqual(C.refund(g, sh), upCost + Math.floor(cost0 / 2), 'старая + апгрейд сегодня — 100% апгрейда + 50% старого');

  // Улучшаем ещё раз на 2-й день — оба апгрейда сегодня на 100%
  const up2Cost = C.BAL.shops.crossbow.ups.a2.cost;
  const u2 = C.act(g, 0, { kind: 'upgrade', id: sh.id, branch: 'a' });
  assert(u2.ok);
  assert.strictEqual(C.refund(g, sh), upCost + up2Cost + Math.floor(cost0 / 2));

  // На 3-й день всё стало старым
  g.day = 3;
  assert.strictEqual(C.refund(g, sh), Math.floor((cost0 + upCost + up2Cost) / 2));
});

ok('валидации act(): границы, занятая клетка, золото, уровень 3, ветка, фаза', () => {
  const g = C.newGame(1);
  // Вне границ
  assert.strictEqual(C.act(g, 0, { kind: 'build', type: 'crossbow', col: -1, side: 1, row: 1 }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'build', type: 'crossbow', col: 10, side: 1, row: 1 }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'build', type: 'crossbow', col: 2, side: 1, row: 0 }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'build', type: 'crossbow', col: 2, side: 1, row: 3 }).ok, false);
  // Успешная постройка
  const built = C.act(g, 0, { kind: 'build', type: 'crossbow', col: 2, side: 1, row: 1 });
  assert(built.ok);
  const sh = built.msg;
  // Занятая клетка
  assert.strictEqual(C.act(g, 0, { kind: 'build', type: 'mage', col: 2, side: 1, row: 1 }).ok, false);
  // Неверная ветка
  assert.strictEqual(C.act(g, 0, { kind: 'upgrade', id: sh.id, branch: 'z' }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'upgrade', id: sh.id, branch: null }).ok, false);
  // Не хватает золота
  g.sides[0].coins = 10;
  assert.strictEqual(C.act(g, 0, { kind: 'build', type: 'mage', col: 3, side: 1, row: 1 }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'upgrade', id: sh.id, branch: 'a' }).ok, false);
  // Прокачка до 3 уровня и запрет выше
  g.sides[0].coins = 500;
  assert(C.act(g, 0, { kind: 'upgrade', id: sh.id, branch: 'a' }).ok);
  assert(C.act(g, 0, { kind: 'upgrade', id: sh.id, branch: 'a' }).ok);
  assert.strictEqual(C.act(g, 0, { kind: 'upgrade', id: sh.id, branch: 'a' }).ok, false);
  // Неверная фаза
  g.phase = 'day';
  assert.strictEqual(C.act(g, 0, { kind: 'build', type: 'crossbow', col: 4, side: 1, row: 1 }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'sell', id: sh.id }).ok, false);
});

ok('боевые механики: brittle, chain, line и kb', () => {
  // brittle увеличивает входящий урон от другой башни
  const frostAndMage = new C.Street([
    { type: 'frost', up: 'a2', col: 4, side: 1, row: 1 },
    { type: 'mage', up: false, col: 4, side: -1, row: 1 },
  ], [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 5, from: null }], 0.05);
  const mageOnly = new C.Street([
    { type: 'mage', up: false, col: 4, side: -1, row: 1 },
  ], [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 5, from: null }], 0.05);
  frostAndMage.step(); mageOnly.step();
  frostAndMage.active[0].x = mageOnly.active[0].x = 4.5;
  frostAndMage.step(); mageOnly.step(); // шаг 1 накладывает brittleNext -> становится brittle на шаге 2
  const m1Before = frostAndMage.shops[1].dealt, m0Before = mageOnly.shops[0].dealt;
  frostAndMage.step(); mageOnly.step();
  const dBrittle = frostAndMage.shops[1].dealt - m1Before;
  const dPlain = mageOnly.shops[0].dealt - m0Before;
  assert(Math.abs(dBrittle / dPlain - (1 + C.BAL.shops.frost.ups.a2.brittle)) < 1e-9, 'brittle должен усиливать урон другой башни');

  // chain бьёт ближайших соседей
  const chain = new C.Street(
    [{ type: 'mage', up: 'b', col: 4, side: 1, row: 1 }],
    [
      { id: 0, type: 'goblin', spawn: 0, speed: 0, desire: 100, wallet: 2, from: null },
      { id: 1, type: 'goblin', spawn: 0, speed: 0, desire: 100, wallet: 2, from: null },
      { id: 2, type: 'goblin', spawn: 0, speed: 0, desire: 100, wallet: 2, from: null },
      { id: 3, type: 'goblin', spawn: 0, speed: 0, desire: 100, wallet: 2, from: null },
    ],
    0.05,
  );
  chain.step();
  chain.active[0].x = 4.5;
  chain.active[1].x = 4.0;
  chain.active[2].x = 3.5;
  chain.active[3].x = 1.0; // далеко
  chain.step();
  assert(chain.active[0].left < 100 && chain.active[1].left < 100 && chain.active[2].left < 100, 'цепная молния должна задеть 3 врагов');
  assert.strictEqual(chain.active[3].left, 100, 'далёкий враг не должен получить урон от цепи');

  // line прошивает колонну позади цели
  const line = new C.Street(
    [{ type: 'crossbow', up: 'b', col: 5, side: 1, row: 1 }],
    [
      { id: 0, type: 'goblin', spawn: 0, speed: 0, desire: 100, wallet: 2, from: null },
      { id: 1, type: 'goblin', spawn: 0, speed: 0, desire: 100, wallet: 2, from: null },
      { id: 2, type: 'goblin', spawn: 0, speed: 0, desire: 100, wallet: 2, from: null },
    ],
    0.05,
  );
  line.step();
  line.active[0].x = 5.5;
  line.active[1].x = 4.0; // в пределах line.len = 2 позади цели
  line.active[2].x = 2.0; // дальше line.len
  line.step();
  assert(line.active[0].left < 100 && line.active[1].left < 100, 'пробивной болт должен задеть цель и врага позади');
  assert.strictEqual(line.active[2].left, 100, 'враг вне line.len не должен получить урон');

  // kb ограничивается 3 отбрасываниями и не действует на boss и golem
  const kb = new C.Street(
    [{ type: 'stone', up: 'b2', col: 4, side: 1, row: 1 }],
    [
      { id: 0, type: 'knight', spawn: 0, speed: 0, desire: 10000, wallet: 5, from: null },
      { id: 1, type: 'golem', spawn: 0, speed: 0, desire: 10000, wallet: 14, from: null },
      { id: 2, type: 'boss', spawn: 0, speed: 0, desire: 10000, wallet: 40, from: null },
    ],
    0.05,
  );
  kb.step();
  for (const b of kb.active) b.x = 4.5;
  for (let i = 0; i < 300; i++) kb.step();
  const [kn, go, bo] = kb.active;
  assert.strictEqual(kn.kbN, 3, 'обычный враг отбрасывается максимум 3 раза');
  assert.strictEqual(go.kbN || 0, 0, 'голем не отбрасывается');
  assert.strictEqual(bo.kbN || 0, 0, 'вожак не отбрасывается');
  assert(kn.x < 4.5, 'позиция латника должна сместиться назад');
  assert.strictEqual(go.x, 4.5);
  assert.strictEqual(bo.x, 4.5);
});

ok('21 именованная волна и волны боссов 10, 20, 21', () => {
  assert.strictEqual(C.DAYS, 21);
  for (let d = 1; d <= C.DAYS; d++) {
    const w = C.waveSummary(d);
    assert(typeof w.name === 'string' && w.name.trim().length > 0, 'волна ' + d + ' должна иметь имя');
  }
  for (const d of [10, 20, 21]) {
    assert.strictEqual(C.waveSummary(d).tag, 'boss', 'волна ' + d + ' должна быть boss');
  }
  const w10 = C.waveSummary(10), w20 = C.waveSummary(20);
  assert.strictEqual(w10.groups.length, 1, 'волна 10 должна быть без свиты');
  assert.strictEqual(w10.groups[0].type, 'boss');
  assert.strictEqual(w10.groups[0].count, 1);
  assert.strictEqual(w20.groups.length, 1, 'волна 20 должна быть без свиты');
  assert.strictEqual(w20.groups[0].type, 'boss');
  assert.strictEqual(w20.groups[0].count, 3);
});

ok('бонус за чистую защиту в evening()', () => {
  const g = C.newGame(42);
  g.day = 4;
  g.phase = 'day';
  g.sides[0].street = null;
  g.sides[1].street = null;
  g.sides[0].stats = { earned: 0, sat: 5, comp: 0, trustLost: 0, rewards: 0, left: 0, buyers: 5, spawnT: {}, leakT: {} };
  g.sides[1].stats = { earned: 0, sat: 4, comp: 1, trustLost: 2, rewards: 0, left: 0, buyers: 5, spawnT: {}, leakT: {} };
  const c0 = g.sides[0].coins, e0 = g.sides[0].earnedTotal;
  const c1 = g.sides[1].coins, e1 = g.sides[1].earnedTotal;
  C.evening(g);
  const expectedClean = C.BAL.eco.cleanBase + C.BAL.eco.cleanPerDay * 4;
  const h0 = g.sides[0].history.at(-1), h1 = g.sides[1].history.at(-1);
  assert.strictEqual(h0.cleanBonus, expectedClean);
  assert.strictEqual(g.sides[0].coins - c0, h0.income + expectedClean);
  assert.strictEqual(g.sides[0].earnedTotal - e0, h0.income + expectedClean);
  assert.strictEqual(h1.cleanBonus, 0);
  assert.strictEqual(g.sides[1].coins - c1, h1.income);
  assert.strictEqual(g.sides[1].earnedTotal - e1, h1.income);
});

ok('save-send наёмник warband: цена, доход и состав отряда', () => {
  const g = C.newGame(99);
  g.sides[0].influence = 20;
  const bonus0 = g.sides[0].bonus;
  const r = C.act(g, 0, { kind: 'intrigue', id: 'warband' });
  assert(r.ok);
  assert.strictEqual(g.sides[0].influence, 6);
  assert.strictEqual(g.sides[0].bonus, bonus0 + 14);
  const buyers = C.dayBuyers(10, ['warband'], 0);
  const sent = buyers.filter(b => b.intr === 'warband');
  const bosses = sent.filter(b => b.type === 'boss');
  const shamans = sent.filter(b => b.type === 'shaman');
  assert.strictEqual(sent.length, 3);
  assert.strictEqual(bosses.length, 1);
  assert.strictEqual(shamans.length, 2);
  const scale10 = (C.BAL.waves.hpMul || 1) * (1 + C.BAL.waves.desireGrowth * 9 + C.BAL.waves.desireQuad * 81);
  assert(Math.abs(bosses[0].desire - C.BAL.buyers.boss.desire * scale10 * 0.9) < 1e-6);
  assert(Math.abs(shamans[0].desire - C.BAL.buyers.shaman.desire * scale10 * 0.9) < 1e-6);
});

ok('0 кристаллов на старте, ройные ранние волны 1–5 и награда >= 1', () => {
  const g = C.newGame(1);
  assert.strictEqual(g.sides[0].influence, 0);
  assert.strictEqual(g.sides[1].influence, 0);
  assert.strictEqual(C.act(g, 0, { kind: 'intrigue', id: 'pack' }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'council', id: 'reception' }).ok, false);

  // После 1-й волны приходят кристаллы (base + шахты)
  g.phase = 'day';
  g.sides[0].stats = { earned: 0, sat: 20, comp: 0, trustLost: 0, rewards: 0, left: 0, buyers: 20, spawnT: {}, leakT: {} };
  g.sides[1].stats = { earned: 0, sat: 20, comp: 0, trustLost: 0, rewards: 0, left: 0, buyers: 20, spawnT: {}, leakT: {} };
  g.sides[1].conn = 1;
  C.evening(g);
  assert.strictEqual(g.sides[0].influence, C.BAL.eco.influencePerDay);
  assert.strictEqual(g.sides[1].influence, C.BAL.eco.influencePerDay + 1);
  C.nextMorning(g);
  assert.strictEqual(g.day, 2);
  assert.strictEqual(C.act(g, 0, { kind: 'intrigue', id: 'pack' }).ok, true);

  // Размеры ройных ранних волн 1–5
  const mins = [18, 16, 12, 10, 30];
  mins.forEach((minCount, idx) => {
    const total = C.waveSummary(idx + 1).groups.reduce((a, gr) => a + gr.count, 0);
    assert(total >= minCount, `волна ${idx + 1}: ожидалось >= ${minCount}, получили ${total}`);
  });

  // 2 арбалетчика чисто держат 1-ю волну (0 прорывов)
  const st = new C.Street([
    { type: 'crossbow', up: false, col: 3, side: -1, row: 1 },
    { type: 'crossbow', up: false, col: 3, side: 1, row: 1 },
  ], C.dayBuyers(1, [], 1), 0.05).run();
  assert.strictEqual(st.comp, 0, '2× арбалетчика должны держать 1-ю волну без прорывов');

  // Каждый враг даёт не меньше 1 золота (чтобы Math.floor не показывал +0)
  for (const [k, b] of Object.entries(C.BAL.buyers)) {
    assert(b.wallet >= 1, `у ${k} награда ${b.wallet} < 1`);
  }
});

console.log(`\nвсе проверки пройдены: ${n}`);
