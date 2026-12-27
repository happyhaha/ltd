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

ok('точная матрица урона Warcraft III (4×4)', () => {
  const expected = {
    pierce: { unarmored: 1.5, medium: 0.75, heavy: 0.9, fort: 0.35 },
    normal: { unarmored: 1.0, medium: 1.5,  heavy: 1.0, fort: 0.7  },
    siege:  { unarmored: 1.5, medium: 0.5,  heavy: 1.0, fort: 1.5  },
    magic:  { unarmored: 1.0, medium: 0.75, heavy: 2.0, fort: 0.35 },
  };
  const sampleByArmor = { unarmored: 'goblin', medium: 'berserk', heavy: 'knight', fort: 'golem' };
  const atks = Object.keys(expected), arms = Object.keys(sampleByArmor);
  assert.deepStrictEqual(Object.keys(C.ATTACK).sort(), atks.slice().sort());
  assert.deepStrictEqual(Object.keys(C.ARMOR).sort(), arms.slice().sort());
  for (const atk of atks) {
    for (const arm of arms) {
      const want = expected[atk][arm];
      assert.strictEqual(C.ATTACK[atk].vs[arm], want, `ATTACK.${atk}.vs.${arm}`);
      assert.strictEqual(C.vsArmor(atk, sampleByArmor[arm]), want, `vsArmor(${atk}, ${sampleByArmor[arm]})`);
    }
  }
});

ok('урон зависит от брони, знамя усиливает соседей', () => {
  const W = () => [{ id: 0, type: 'knight', spawn: 0, speed: 0.8, desire: 10, wallet: 3, from: null }];
  const mage = [{ type: 'mage', up: false, col: 4, side: 1, row: 1 }];
  const archer = [{ type: 'crossbow', up: false, col: 4, side: 1, row: 1 }];
  const m = new C.Street(mage, W(), 0.05).run();
  const a = new C.Street(archer, W(), 0.05).run();
  assert.strictEqual(m.sat, 1);
  assert(m.shops[0].dealt / m.t > a.shops[0].dealt / a.t, 'маг по тяжёлой броне сильнее стрелка');
  const withBanner = new C.Street(archer.concat([{ type: 'banner', up: false, col: 5, side: 1, row: 1 }]), W(), 0.05);
  assert(Math.abs(withBanner.shops[0].dmgMul - (1 + C.BAL.shops.banner.base.aura.dmg)) < 1e-9);
  assert(Math.abs(withBanner.shops[0].speedMul - 1) < 1e-9);

  // Ветка b / b2 знамени: ускорение стрельбы увеличивает fireSeq и общий урон, не снижая урон одного выстрела
  const dummy = () => [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 10000, wallet: 3, from: null }];
  for (const br of ['b', 'b2']) {
    const aura = C.BAL.shops.banner.ups[br].aura;
    const plainS = new C.Street([{ type: 'crossbow', up: false, col: 4, side: 1, row: 1 }], dummy(), 0.05);
    const hasteS = new C.Street([
      { type: 'crossbow', up: false, col: 4, side: 1, row: 1 },
      { type: 'banner', up: br, col: 5, side: 1, row: 1 },
    ], dummy(), 0.05);
    assert(Math.abs(hasteS.shops[0].speedMul - (1 + aura.speed)) < 1e-9, `banner.${br}: speedMul`);
    assert(Math.abs(hasteS.shops[0].dmgMul - (1 + aura.dmg)) < 1e-9, `banner.${br}: dmgMul`);
    plainS.step(); hasteS.step();
    plainS.active[0].x = hasteS.active[0].x = 4.5;
    for (let i = 0; i < 60; i++) { plainS.step(); hasteS.step(); }
    assert(hasteS.shops[0].fireSeq > plainS.shops[0].fireSeq, `banner.${br}: больше выстрелов за 3 с`);
    assert(hasteS.shops[0].dealt > plainS.shops[0].dealt, `banner.${br}: больше урона за 3 с`);
    const baseShot = C.BAL.shops.crossbow.base.rate * C.FIRE_CD.crossbow;
    const hasteShot = plainS.shops[0].st.rate * hasteS.shops[0].dmgMul * C.FIRE_CD.crossbow;
    assert(hasteS.projs.every(p => Math.abs(p.shotDmg - hasteShot) < 1e-9) || hasteS.shops[0].dealt / hasteS.shops[0].fireSeq >= baseShot * C.vsArmor('pierce', 'knight') * 0.9,
      `banner.${br}: урон одного выстрела не падает`);
  }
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

ok('burn: истечение, сброс DPS, синергия с brittle, учёт burnSource.dealt и wardMul', () => {
  const flushProjs = s => { for (let i = 0; i < 40 && s.projs.length; i++) s.step(); assert.strictEqual(s.projs.length, 0, 'снаряды должны долететь'); };
  // 1) Истечение и сброс DPS: сильный поджог (напалм) истекает, затем слабый (огненные снаряды) не наследует DPS
  const strongCat = [{ type: 'catapult', up: 'a2', col: 1, side: 1, row: 1 }];
  const weakCat = [{ type: 'catapult', up: 'a', col: 6, side: 1, row: 1 }];
  const b1 = { id: 0, type: 'knight', spawn: 0, speed: 0.0, desire: 1000, wallet: 5, from: null };
  const s = new C.Street(strongCat, [b1], 0.05);
  s.step(); // вылет снаряда напалма
  const active = s.active[0];
  assert.strictEqual(s.projs.length, 1);
  assert.strictEqual(active.burnT, 0, 'горение не должно наложиться до прилёта снаряда');
  flushProjs(s);
  assert.strictEqual(active.burnDps, C.BAL.shops.catapult.ups.a2.burn.dps);
  assert.strictEqual(active.burnSource, s.shops[0]);
  const dealtBefore = s.shops[0].dealt;
  // Отводим врага из зоны мортиры и ждём истечения поджога
  active.x = 9;
  for (let i = 0; i < 85; i++) s.step();
  assert.strictEqual(active.burnT, 0);
  assert.strictEqual(active.burnDps, 0);
  assert.strictEqual(active.burnSource, null);
  assert(s.shops[0].dealt > dealtBefore, 'урон горения должен засчитываться burnSource.dealt');

  // Подводим к слабой мортире — должен примениться её меньший DPS
  const s2 = new C.Street(weakCat, [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 5, from: null }], 0.05);
  s2.step();
  const a2 = s2.active[0];
  a2.x = 0; // вне дальности мортиры, чтобы сильный поджог успел истечь
  a2.burnT = 0.05; a2.burnDps = 10; a2.burnSource = null;
  s2.step(); // burnT истекает и сбрасывает burnDps / burnSource
  assert.strictEqual(a2.burnT, 0);
  assert.strictEqual(a2.burnDps, 0);
  assert.strictEqual(a2.burnSource, null);
  a2.x = 6.5; // теперь слабая мортира стреляет и поджигает заново по прилёту
  s2.step();
  assert.strictEqual(s2.projs.length, 1);
  assert.strictEqual(a2.burnT, 0);
  flushProjs(s2);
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

  // 3) Учёт wardMul (от осадного командира) при горении
  const withWard = new C.Street([], [
    { id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 5, from: null },
    { id: 1, type: 'commander', spawn: 0, speed: 0, desire: 1000, wallet: 22, from: null },
  ], 0.05);
  withWard.step();
  withWard.active[0].x = 4.0;
  withWard.active[1].x = 4.5;
  withWard.active[0].burnT = 1; withWard.active[0].burnDps = 4;
  withWard.step();
  const dWard = 1000 - withWard.active[0].left;
  assert(Math.abs(dWard / dNo - C.BAL.buyers.commander.ward.dmgMul) < 1e-9, 'wardMul должен снижать урон от горения');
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

ok('боевые механики: brittle, chain, crit, execute, slow и kb', () => {
  const flushProjs = s => { for (let i = 0; i < 40 && s.projs.length; i++) s.step(); assert.strictEqual(s.projs.length, 0, 'снаряды должны долететь'); };
  // brittle увеличивает входящий урон от другой башни (снаряды frost.a2 и mage летят по 0.15 с)
  const frostAndMage = new C.Street([
    { type: 'frost', up: 'a2', col: 4, side: 1, row: 1 },
    { type: 'mage', up: false, col: 4, side: -1, row: 1 },
  ], [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 5, from: null }], 0.05);
  const mageOnly = new C.Street([
    { type: 'mage', up: false, col: 4, side: -1, row: 1 },
  ], [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 5, from: null }], 0.05);
  frostAndMage.step(); mageOnly.step();
  frostAndMage.active[0].x = mageOnly.active[0].x = 4.5;
  frostAndMage.step(); mageOnly.step(); // вылет снарядов
  assert.strictEqual(frostAndMage.shops[1].dealt, 0);
  assert.strictEqual(mageOnly.shops[0].dealt, 0);
  flushProjs(frostAndMage); flushProjs(mageOnly); // frost (shops[0]) прилетает в том же тике раньше mage (shops[1]) и вешает brittle
  const dBrittle = frostAndMage.shops[1].dealt;
  const dPlain = mageOnly.shops[0].dealt;
  assert.strictEqual(frostAndMage.active[0].brittle, C.BAL.shops.frost.ups.a2.brittle);
  assert(dPlain > 0);
  assert(Math.abs(dBrittle / dPlain - (1 + C.BAL.shops.frost.ups.a2.brittle)) < 1e-9, 'brittle должен усиливать урон другой башни');

  // chain бьёт ближайших соседей мгновенно в тик выстрела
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
  assert.strictEqual(chain.projs.length, 0, 'цепная молния должна бить мгновенно без снаряда');
  assert(chain.active[0].left < 100 && chain.active[1].left < 100 && chain.active[2].left < 100, 'цепная молния должна задеть 3 врагов');
  assert.strictEqual(chain.active[3].left, 100, 'далёкий враг не должен получить урон от цепи');

  // crit у crossbow.b и crossbow.b2 (детерминированно для dt=0.05 и dt=0.1 с учётом FIRE_CD и полёта снаряда)
  for (const up of ['b', 'b2']) {
    const cr = C.BAL.shops.crossbow.ups[up].crit;
    for (const dt of [0.05, 0.1]) {
      const s = new C.Street(
        [{ type: 'crossbow', up, col: 4, side: 1, row: 1 }],
        [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 3, from: null }],
        dt,
      );
      s.step(); // спавн вне дальности, cd = 0, shotN = 0
      s.active[0].x = 4.5;
      const sh = s.shops[0];
      const fireCd = C.FIRE_CD.crossbow;
      const normalShot = sh.rate * fireCd * C.vsArmor('pierce', 'knight');
      const expectedBonus = normalShot * (cr.mult - 1);
      const cdSteps = Math.round(fireCd / dt);
      const flightSteps = Math.round(0.10 / dt); // dist=1.0 -> min dur = 0.10
      const expectedCritStep = 1 + (cr.every - 1) * cdSteps + flightSteps;
      let critStep = -1, critExtra = 0;
      const hits = [];
      for (let i = 1; i <= expectedCritStep + 2; i++) {
        const prev = sh.dealt;
        s.step();
        const delta = sh.dealt - prev;
        if (delta > 0) hits.push({ step: i, delta });
        if (sh.critAt !== null && critStep < 0) {
          critStep = i;
          critExtra = delta - normalShot;
        }
      }
      assert.strictEqual(hits.length, cr.every, `crossbow.${up} dt=${dt}: должно прилететь ровно ${cr.every} выстрела`);
      assert(Math.abs(hits[0].delta - normalShot) < 1e-9, `crossbow.${up} dt=${dt}: 1-й выстрел обычный`);
      assert(Math.abs(hits[1].delta - normalShot) < 1e-9, `crossbow.${up} dt=${dt}: 2-й выстрел обычный`);
      assert.strictEqual(critStep, expectedCritStep, `crossbow.${up} dt=${dt}: крит должен прилететь на шаге ${expectedCritStep}`);
      assert.strictEqual(sh.shotN, cr.every);
      assert(Math.abs(critExtra - expectedBonus) < 1e-9, `crossbow.${up} dt=${dt}: бонус крита должен совпадать с формулой`);
    }
  }

  // execute у crossbow.b2: +50% урона при <40% HP (проверяется на тике попадания)
  const ex = C.BAL.shops.crossbow.ups.b2.execute;
  const exHigh = new C.Street(
    [{ type: 'crossbow', up: 'b2', col: 4, side: 1, row: 1 }],
    [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 3, from: null }],
    0.05,
  );
  const exLow = new C.Street(
    [{ type: 'crossbow', up: 'b2', col: 4, side: 1, row: 1 }],
    [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 3, from: null }],
    0.05,
  );
  exHigh.step(); exLow.step(); // спавн вне дальности
  exHigh.active[0].x = exLow.active[0].x = 4.5;
  exHigh.active[0].left = 500; // 50% HP
  exLow.active[0].left = 350;  // 35% HP (<40%)
  exHigh.step(); exLow.step(); // вылет болтов
  assert.strictEqual(exHigh.shops[0].dealt, 0);
  assert.strictEqual(exLow.shops[0].dealt, 0);
  flushProjs(exHigh); flushProjs(exLow);
  const dHigh = exHigh.shops[0].dealt, dLow = exLow.shops[0].dealt;
  assert(dHigh > 0);
  assert(Math.abs(dLow / dHigh - ex.mult) < 1e-9, 'execute должен давать +50% урона при <40% HP');

  // slow у crossbow.a2 (через снаряд) и stone.a2 (мгновенный AoE)
  for (const [type, up, expectFlight] of [['crossbow', 'a2', true], ['stone', 'a2', false]]) {
    const wantSlow = C.BAL.shops[type].ups[up].slow;
    const s = new C.Street(
      [{ type, up, col: 4, side: 1, row: 1 }],
      [{ id: 0, type: 'knight', spawn: 0, speed: 1.0, desire: 1000, wallet: 3, from: null }],
      0.05,
    );
    s.step();
    const b = s.active[0];
    b.x = 4.5;
    let prevX = b.x, hitStep = 0;
    for (let i = 1; i <= 20; i++) {
      prevX = b.x;
      s.step();
      if (b.slow === wantSlow) { hitStep = i; break; }
    }
    assert.strictEqual(b.slow, wantSlow, `${type}.${up} должен замедлять цель до ${wantSlow}`);
    assert(expectFlight ? hitStep > 1 : hitStep === 1, `${type}.${up}: неожиданный тик наложения slow (${hitStep})`);
    assert(Math.abs((b.x - prevX) - 1.0 * wantSlow * 0.05) < 1e-9, `${type}.${up}: скорость движения должна снизиться в тик попадания`);
  }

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

ok('наёмники: все 6 механик (drummer, shielder, priest, smoker, raider, commander)', () => {
  const mercIds = ['drummer', 'shielder', 'priest', 'smoker', 'raider', 'commander'];
  for (const id of mercIds) {
    assert.strictEqual(C.BAL.buyers[id].mercOnly, true, `${id} должен быть mercOnly`);
    assert(C.INTR[id], `${id} должен быть в B.intrigues`);
  }

  // 1) drummer: ускоряет соседа (haste = 1.32)
  {
    const s = new C.Street([], [
      { id: 0, type: 'drummer', spawn: 0, speed: 1.0, desire: 100, wallet: 4, from: 0 },
      { id: 1, type: 'goblin', spawn: 0, speed: 1.0, desire: 100, wallet: 2, from: null },
      { id: 2, type: 'goblin', spawn: 0, speed: 1.0, desire: 100, wallet: 2, from: null },
    ], 0.05);
    s.step();
    const [drum, near, far] = s.active;
    drum.x = 4.0; near.x = 4.5; far.x = 8.0;
    s.step();
    assert.strictEqual(drum.haste, 1, 'барабанщик не ускоряет сам себя');
    assert.strictEqual(near.haste, C.BAL.buyers.drummer.haste.mul);
    assert.strictEqual(near.haste, 1.32);
    assert.strictEqual(far.haste, 1, 'далёкий враг не получает ускорение');
    assert(Math.abs((near.x - 4.5) - 1.32 * 0.05) < 1e-9);
    assert(Math.abs((far.x - 8.0) - 1.0 * 0.05) < 1e-9);
  }

  // 2) shielder: spawn offset = 0, перехватывает цель у crossbow (pierce), получает dmgMul = 0.65
  {
    const buyers = C.dayBuyers(4, ['shielder'], 0);
    const shBuyer = buyers.find(b => b.type === 'shielder');
    assert(shBuyer, 'щитоносец должен появиться в волне');
    assert.strictEqual(shBuyer.spawn, 0, 'щитоносец должен спавниться с offset = 0');
    assert.strictEqual(buyers[0].type, 'shielder', 'щитоносец должен стоять первым при равном spawn');

    const s = new C.Street(
      [{ type: 'crossbow', up: false, col: 4, side: 1, row: 1 }],
      [
        { id: 0, type: 'goblin', spawn: 0, speed: 0, desire: 100, wallet: 2, from: null },
        { id: 1, type: 'shielder', spawn: 0, speed: 0, desire: 100, wallet: 6.5, from: 0 },
      ],
      0.05,
    );
    s.step();
    const [gob, sh] = s.active;
    gob.x = 5.5; // ближе к выходу
    sh.x = 3.5;  // позади, но тоже в радиусе стрелка
    const gobLeftBefore = gob.left, shLeftBefore = sh.left;
    s.step();
    assert.strictEqual(s.shops[0].target, sh, 'стрелок должен переключиться на щитоносца');
    assert.strictEqual(s.projs.length, 1);
    assert.strictEqual(s.projs[0].tg, sh, 'снаряд должен лететь в щитоносца');
    assert.strictEqual(gob.left, gobLeftBefore, 'гоблин не должен получить урон под прикрытием щитоносца');
    assert.strictEqual(sh.left, shLeftBefore, 'урон не должен наноситься до прилёта снаряда');
    for (let i = 0; i < 20 && s.projs.length; i++) s.step();
    assert.strictEqual(s.projs.length, 0);
    assert.strictEqual(gob.left, gobLeftBefore, 'гоблин не должен получить урон под прикрытием щитоносца');
    const wantDmg = C.BAL.shops.crossbow.base.rate * C.FIRE_CD.crossbow * C.vsArmor('pierce', 'shielder') * 0.65;
    assert(Math.abs((shLeftBefore - sh.left) - wantDmg) < 1e-9, 'щитоносец должен получать 0.65× колющего урона');
  }

  // 3) priest: лечит раненого соседа (heal)
  {
    const buyers = C.dayBuyers(5, ['priest'], 0);
    const prBuyer = buyers.find(b => b.type === 'priest');
    assert(prBuyer && prBuyer.heal > 0, 'жрец должен получать поле heal от dayBuyers');

    const s = new C.Street([], [
      { id: 0, type: 'priest', spawn: 0, speed: 0, desire: 100, wallet: 5.5, from: 0, heal: 4.0 },
      { id: 1, type: 'knight', spawn: 0, speed: 0, desire: 100, wallet: 3, from: null },
      { id: 2, type: 'knight', spawn: 0, speed: 0, desire: 100, wallet: 3, from: null },
    ], 0.05);
    s.step();
    const [, near, far] = s.active;
    s.active[0].x = 4.0;
    near.x = 4.5; near.left = 50;
    far.x = 8.0;  far.left = 50;
    s.step();
    assert(Math.abs((near.left - 50) - 4.0 * 0.05) < 1e-9, 'жрец должен лечить раненого соседа');
    assert.strictEqual(far.left, 50, 'далёкий враг не должен лечиться жрецом');
  }

  // 4) smoker: выключает самую дорогую стреляющую башню на 3 с при x >= 3.0 или смерти при x >= 1.0, после 3 с башня снова стреляет
  {
    // Вариант А: срабатывание на подходе (x >= 3.0)
    const cheapRef = { id: 1, type: 'crossbow', up: false, col: 4, side: -1, row: 1, invested: 40 };
    const expRef   = { id: 2, type: 'mage',     up: 'a',   col: 4, side: 1,  row: 1, invested: 95 };
    const banRef   = { id: 3, type: 'banner',   up: 'a2',  col: 5, side: 1,  row: 1, invested: 155 };
    const s = new C.Street(
      [cheapRef, expRef, banRef],
      [
        { id: 0, type: 'smoker', spawn: 0, speed: 0, desire: 1000, wallet: 7.5, from: 0 },
        { id: 1, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 3, from: null },
      ],
      0.05,
    );
    const [cheap, exp, ban] = s.shops;
    s.step();
    const [smoker, dummy] = s.active;
    // Сначала убеждаемся, что при x = 2.5 (< atX = 3.0) дым ещё не срабатывает
    const sPre = new C.Street(
      [cheapRef, expRef, banRef],
      [
        { id: 0, type: 'smoker', spawn: 0, speed: 0, desire: 1000, wallet: 7.5, from: 0 },
        { id: 1, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 3, from: null },
      ],
      0.05,
    );
    sPre.step();
    sPre.active[0].x = 2.5; sPre.active[1].x = 4.5;
    sPre.step();
    assert.strictEqual(sPre.active[0].smoked, false, 'дым не должен срабатывать при x < 3.0');
    assert.strictEqual(sPre.shops[1].smokeT, 0);

    // Теперь чистая проверка с порога atX = 3.0 (до первого выстрела башен)
    smoker.x = 3.0; dummy.x = 4.5;
    const expDealt0 = exp.dealt, cheapDealt0 = cheap.dealt;
    s.step();
    assert.strictEqual(smoker.smoked, true);
    assert(Math.abs(exp.smokeT - (3.0 - 0.05)) < 1e-9, 'дым должен выключить самую дорогую стреляющую башню на 3 с');
    assert.strictEqual(ban.smokeT, 0, 'знамя не стреляет и не должно выключаться дымом');
    assert.strictEqual(cheap.smokeT, 0, 'дешёвая башня не должна выключаться');
    assert.strictEqual(exp.fireSeq, 0, 'выключенная башня не должна стрелять');
    assert.strictEqual(exp.dealt, expDealt0, 'выключенная башня не наносит урон');
    assert.strictEqual(cheap.fireSeq, 1, 'другие башни продолжают стрелять');

    // Ждём оставшиеся 59 шагов (итого 60 * 0.05 = 3.0 с)
    for (let i = 0; i < 59; i++) {
      s.step();
      assert.strictEqual(exp.fireSeq, 0, `башня должна молчать на шаге ${i + 2}`);
      assert.strictEqual(exp.dealt, expDealt0, `башня не должна наносить урон на шаге ${i + 2}`);
    }
    assert(cheap.dealt > cheapDealt0, 'другие башни продолжают наносить урон');
    assert.strictEqual(exp.smokeT, 0, 'через 3 с smokeT должен обнулиться');
    s.step();
    assert.strictEqual(exp.fireSeq, 1, 'после 3 с башня должна снова выстрелить');
    for (let i = 0; i < 20 && s.projs.some(p => p.shop === exp); i++) s.step();
    assert(exp.dealt > expDealt0, 'после 3 с выстрел башни должен нанести урон');

    // Вариант Б: срабатывание при смерти с x >= 1.0 (и отсутствие при x < 1.0)
    const sDie = new C.Street(
      [cheapRef, expRef],
      [{ id: 0, type: 'smoker', spawn: 0, speed: 0, desire: 100, wallet: 7.5, from: 0 }],
      0.05,
    );
    sDie.step();
    sDie.active[0].x = 1.5;
    sDie.active[0].left = 0;
    sDie.step();
    assert.strictEqual(sDie.active.length, 0);
    assert.strictEqual(sDie.shops[1].smokeT, 3.0, 'смерть дымовика при x >= 1.0 должна выключать башню на 3 с');

    const sEarly = new C.Street(
      [cheapRef, expRef],
      [{ id: 0, type: 'smoker', spawn: 0, speed: 0, desire: 100, wallet: 7.5, from: 0 }],
      0.05,
    );
    sEarly.step();
    sEarly.active[0].x = 0.5;
    sEarly.active[0].left = 0;
    sEarly.step();
    assert.strictEqual(sEarly.shops[1].smokeT, 0, 'смерть дымовика при x < 1.0 не должна бросать дым');
  }

  // 5) raider: повышенные drain и penalty (в 3+ раза больнее бьёт Короля, чем wolf/goblin)
  {
    const R = C.BAL.buyers.raider, W = C.BAL.buyers.wolf, G = C.BAL.buyers.goblin;
    assert(R.drain >= 3 * W.drain && R.drain >= 3 * G.drain, 'raider.drain должен быть в 3+ раза выше wolf/goblin');
    assert(R.penalty >= 3 * W.penalty && R.penalty >= 3 * G.penalty, 'raider.penalty должен быть в 3+ раза выше wolf/goblin');

    const runLeak = type => {
      const g = C.newGame(1);
      g.phase = 'day';
      const s = g.sides[0];
      s.street = new C.Street([], [{ id: 0, type, spawn: 0, speed: 1, desire: 10, wallet: 1, from: null }], 0.05);
      s.council = { queue: [{ id: 0, type, desire: 10, wallet: 1 }], serving: null, left: 0, total: 0, final: null, done: false };
      s.stats = { earned: 0, sat: 0, comp: 1, trustLost: 0, rewards: 0, left: 0, buyers: 1, spawnT: {}, leakT: {} };
      g.sides[1].street = new C.Street([], [], 0.05);
      g.sides[1].council = { queue: [], serving: null, left: 0, total: 0, final: null, done: true };
      g.sides[1].stats = { earned: 0, sat: 0, comp: 0, trustLost: 0, rewards: 0, left: 0, buyers: 0, spawnT: {}, leakT: {} };
      const t0 = s.trust;
      C.tick(g);
      return t0 - s.trust;
    };
    const dRaider = runLeak('raider'), dWolf = runLeak('wolf'), dGoblin = runLeak('goblin');
    assert(dRaider >= 3 * dWolf && dRaider >= 3 * dGoblin, 'урон Лазутчика по Королю в tick() должен быть в 3+ раза выше');
  }

  // 6) commander: снижает входящий урон соседям (wardMul = 0.72), в том числе от горения
  {
    const mk = withCmd => new C.Street(
      [{ type: 'mage', up: false, col: 4, side: 1, row: 1 }],
      withCmd
        ? [
            { id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 3, from: null },
            { id: 1, type: 'commander', spawn: 0, speed: 0, desire: 1000, wallet: 22, from: 0 },
          ]
        : [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 1000, wallet: 3, from: null }],
      0.05,
    );
    const plain = mk(false), warded = mk(true);
    plain.step(); warded.step();
    plain.active[0].x = 4.5;
    warded.active[0].x = 4.5;
    warded.active[1].x = 3.5; // в радиусе ward.r = 2.0
    const pBefore = 1000 - plain.active[0].left;
    const wBefore = 1000 - warded.active[0].left;
    plain.active[0].burnT = 1; plain.active[0].burnDps = 4;
    warded.active[0].burnT = 1; warded.active[0].burnDps = 4;
    plain.step(); warded.step();
    assert.strictEqual(warded.active[0].wardMul, C.BAL.buyers.commander.ward.dmgMul);
    assert.strictEqual(warded.active[0].wardMul, 0.72);
    assert.strictEqual(plain.projs.length, 1);
    assert.strictEqual(warded.projs.length, 1);
    for (let i = 0; i < 20 && (plain.projs.length || warded.projs.length); i++) {
      plain.step(); warded.step();
    }
    assert.strictEqual(plain.projs.length, 0);
    assert.strictEqual(warded.projs.length, 0);
    assert(plain.shops[0].dealt > 0, 'маг должен нанести урон снарядом');
    assert(Math.abs(warded.shops[0].dealt / plain.shops[0].dealt - 0.72) < 1e-9, 'осадный командир должен снижать урон снаряда до 0.72×');
    const dPlain = (1000 - plain.active[0].left) - pBefore;
    const dWarded = (1000 - warded.active[0].left) - wBefore;
    assert(Math.abs(dWarded / dPlain - 0.72) < 1e-9, 'осадный командир должен снижать весь входящий урон соседу (вкл. горение) до 0.72×');
  }
});

ok('21 именованная волна, боссы 10/20/21, без mercOnly, 0 кристаллов, 2 стрелка держат 1-ю волну', () => {
  assert.strictEqual(C.DAYS, 21);
  const mercSet = new Set(['drummer', 'shielder', 'priest', 'smoker', 'raider', 'commander']);
  for (let d = 1; d <= C.DAYS; d++) {
    const w = C.waveSummary(d);
    assert(typeof w.name === 'string' && w.name.trim().length > 0, 'волна ' + d + ' должна иметь имя');
    for (const gr of w.groups) {
      assert(!mercSet.has(gr.type) && !C.BAL.buyers[gr.type].mercOnly, `mercOnly враг ${gr.type} не должен быть в волне ${d}`);
    }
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

  // 0 кристаллов на старте, после 1-й волны приходят кристаллы и можно нанять drummer
  const g = C.newGame(1);
  assert.strictEqual(g.sides[0].influence, 0);
  assert.strictEqual(g.sides[1].influence, 0);
  assert.strictEqual(C.act(g, 0, { kind: 'intrigue', id: 'drummer' }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'council', id: 'reception' }).ok, false);

  g.phase = 'day';
  g.sides[0].stats = { earned: 0, sat: 16, comp: 0, trustLost: 0, rewards: 0, left: 0, buyers: 16, spawnT: {}, leakT: {} };
  g.sides[1].stats = { earned: 0, sat: 16, comp: 0, trustLost: 0, rewards: 0, left: 0, buyers: 16, spawnT: {}, leakT: {} };
  g.sides[1].conn = 1;
  C.evening(g);
  assert.strictEqual(g.sides[0].influence, C.BAL.eco.influencePerDay);
  assert.strictEqual(g.sides[1].influence, C.BAL.eco.influencePerDay + 1);
  C.nextMorning(g);
  assert.strictEqual(g.day, 2);
  assert.strictEqual(C.act(g, 0, { kind: 'intrigue', id: 'drummer' }).ok, true);

  // Каждый враг даёт не меньше 1 золота (чтобы Math.floor не показывал +0)
  for (const [k, b] of Object.entries(C.BAL.buyers)) {
    assert(b.wallet >= 1, `у ${k} награда ${b.wallet} < 1`);
  }

  // 2 базовых Стрелка чисто держат 1-ю волну (0 прорывов)
  const st = new C.Street([
    { type: 'crossbow', up: false, col: 3, side: -1, row: 1 },
    { type: 'crossbow', up: false, col: 3, side: 1, row: 1 },
  ], C.dayBuyers(1, [], 1), 0.05).run();
  assert.strictEqual(st.comp, 0, '2× стрелка должны держать 1-ю волну без прорывов');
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

ok('урон от снаряда не наносится в полёте и приходит строго в тик попадания', () => {
  // 1) crossbow: на тике вылета и всех промежуточных тиках полёта урона и hit нет; всё приходит ровно в тик прилёта
  {
    const s = new C.Street(
      [{ type: 'crossbow', up: false, col: 4, side: 1, row: 1 }],
      [{ id: 0, type: 'knight', spawn: 0, speed: 0, desire: 100, wallet: 3, from: null }],
      0.05,
    );
    s.step(); // спавн вне дальности (x = 0)
    const b = s.active[0];
    b.x = 2.0; // dist = sqrt(2.5^2 + 1^2) ≈ 2.69, dur ≈ 0.168 с -> 3 промежуточных тика при dt=0.05
    s.step(); // тик вылета
    assert.strictEqual(s.projs.length, 1);
    assert.strictEqual(s.projs[0].kind, 'bolt');
    assert.strictEqual(b.left, b.desire);
    assert.strictEqual(b.hit, false);
    assert(b.inFlight > 0, 'ожидаемый урон должен резервироваться в inFlight');
    assert.strictEqual(s.impacts.length, 0);

    let flightTicks = 0;
    for (let i = 0; i < 20 && s.projs.length > 0; i++) {
      s.step();
      if (s.projs.length > 0) {
        flightTicks++;
        assert.strictEqual(b.left, b.desire, 'в полёте урон не должен наноситься');
        assert.strictEqual(b.hit, false, 'в полёте hit должен оставаться false');
        assert.strictEqual(s.impacts.length, 0);
      }
    }
    assert(flightTicks >= 2, `ожидались промежуточные тики полёта, получено: ${flightTicks}`);
    assert.strictEqual(s.projs.length, 0);
    assert(b.left < b.desire, 'в тик прилёта урон должен быть нанесён');
    assert.strictEqual(b.hit, true, 'в тик прилёта hit должен стать true');
    assert.strictEqual(s.impacts.length, 1);
    assert.strictEqual(s.impacts[0].kind, 'bolt');
    assert.strictEqual(b.inFlight, 0, 'после прилёта inFlight должен обнулиться');
  }

  // 2) catapult (a2, burnAll + splash): в полёте нет урона/сплеша/горения; при прилёте всё в один тик
  {
    const s = new C.Street(
      [{ type: 'catapult', up: 'a2', col: 4, side: 1, row: 1 }],
      [
        { id: 0, type: 'knight', spawn: 0, speed: 0, desire: 100, wallet: 3, from: null },
        { id: 1, type: 'knight', spawn: 0, speed: 0, desire: 100, wallet: 3, from: null },
      ],
      0.05,
    );
    s.step();
    const [target, neighbor] = s.active;
    target.x = 4.5;
    neighbor.x = 3.8; // в радиусе сплеша a2 (1.15)
    s.step(); // тик вылета
    assert.strictEqual(s.projs.length, 1);
    assert.strictEqual(s.projs[0].kind, 'rock');
    assert.strictEqual(target.left, target.desire);
    assert.strictEqual(neighbor.left, neighbor.desire);
    assert.strictEqual(target.burnT, 0);
    assert.strictEqual(neighbor.burnT, 0);
    assert.strictEqual(s.impacts.length, 0);

    let flightTicks = 0;
    for (let i = 0; i < 20 && s.projs.length > 0; i++) {
      s.step();
      if (s.projs.length > 0) {
        flightTicks++;
        assert.strictEqual(target.left, target.desire, 'в полёте основная цель не получает урон');
        assert.strictEqual(neighbor.left, neighbor.desire, 'в полёте сосед не получает сплеш');
        assert.strictEqual(target.burnT, 0, 'в полёте основная цель не горит');
        assert.strictEqual(neighbor.burnT, 0, 'в полёте сосед не горит');
        assert.strictEqual(s.impacts.length, 0);
      }
    }
    assert(flightTicks >= 3, `ожидались промежуточные тики полёта камня, получено: ${flightTicks}`);
    assert.strictEqual(s.projs.length, 0);
    assert(target.left < target.desire, 'в тик прилёта основная цель получает урон');
    assert(neighbor.left < neighbor.desire, 'в тик прилёта сосед получает сплеш');
    assert(target.burnT > 0, 'в тик прилёта основная цель поджигается');
    assert(neighbor.burnT > 0, 'в тик прилёта сосед поджигается (burnAll)');
    assert.strictEqual(s.impacts.length, 1);
    assert.strictEqual(s.impacts[0].kind, 'rock');
    assert.strictEqual(target.inFlight, 0);
  }

  // 3) защита от оверкилла inFlight: 2 стрелка с 1 умирающим гоблином и 1 живым позади делят цели
  {
    const s = new C.Street(
      [
        { type: 'crossbow', up: false, col: 4, side: -1, row: 1 },
        { type: 'crossbow', up: false, col: 4, side: 1, row: 1 },
      ],
      [
        { id: 0, type: 'goblin', spawn: 0, speed: 0, desire: 0.5, wallet: 1.25, from: null },
        { id: 1, type: 'goblin', spawn: 0, speed: 0, desire: 100, wallet: 1.25, from: null },
      ],
      0.05,
    );
    s.step();
    const [front, back] = s.active;
    front.x = 4.5;
    back.x = 4.0;
    s.step();
    assert.strictEqual(s.projs.length, 2, 'оба стрелка должны выстрелить');
    assert.strictEqual(s.projs[0].tg, front, 'первый стрелок бьёт переднего гоблина');
    assert.strictEqual(s.projs[1].tg, back, 'второй стрелок не должен оверкиллить переднего гоблина');
    for (let i = 0; i < 20 && s.projs.length > 0; i++) s.step();
    assert.strictEqual(s.projs.length, 0);
    assert.strictEqual(front.state, 'satisfied');
    assert(back.left < back.desire, 'задний гоблин должен получить второй болт');
    assert.strictEqual(back.inFlight, 0);
  }

  // 4) сплеш catapult при гибели основной цели в полёте: взрыв всё равно срабатывает в hitX и задевает соседа
  {
    const s = new C.Street(
      [{ type: 'catapult', up: false, col: 4, side: 1, row: 1 }],
      [
        { id: 0, type: 'knight', spawn: 0, speed: 0, desire: 10, wallet: 3, from: null },
        { id: 1, type: 'knight', spawn: 0, speed: 0, desire: 100, wallet: 3, from: null },
      ],
      0.05,
    );
    s.step();
    const [target, neighbor] = s.active;
    target.x = 4.5;
    neighbor.x = 3.8; // |3.8 - 4.5| = 0.7 <= splash.r (0.9)
    s.step(); // вылет камня в hitX = 4.5
    assert.strictEqual(s.projs.length, 1);
    assert.strictEqual(s.projs[0].hitX, 4.5);
    target.left = 0; // имитируем гибель основной цели во время полёта камня
    s.step(); // цель уходит в satisfied, камень всё ещё летит
    assert.strictEqual(target.state, 'satisfied');
    assert.strictEqual(s.projs.length, 1);
    assert.strictEqual(neighbor.left, neighbor.desire);
    for (let i = 0; i < 20 && s.projs.length > 0; i++) s.step();
    assert.strictEqual(s.projs.length, 0);
    assert.strictEqual(s.impacts.length, 1);
    assert.strictEqual(s.impacts[0].kind, 'rock');
    assert.strictEqual(s.impacts[0].x, 4.5);
    const cat = C.BAL.shops.catapult.base;
    const wantSplash = cat.rate * C.FIRE_CD.catapult * cat.splash.k * C.vsArmor('siege', 'knight');
    assert(Math.abs((neighbor.desire - neighbor.left) - wantSplash) < 1e-9, 'сплеш должен сработать в hitX и задеть соседа');
  }
});

console.log(`\nвсе проверки пройдены: ${n}`);
