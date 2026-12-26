'use strict';
// Автотесты движка WC3 Legion TD («Застава»). Запуск: npm test
const assert = require('assert');
const C = require('../src/core.js');
const rawLtd = require('../src/data/ltd-raw.json');

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('ok ' + name);
}

const mkKing = (hp = 2500) => ({
  hp, maxHp: hp, regen: 3, dmgMin: 65, dmgMax: 75, cd: 0.7, range: 715, armor: 5, healsLeft: 2, healPct: 0.35,
});

function playBots(seed, scale, sa, sb, maxWaves = 31) {
  const g = C.newGame(seed, { scale, race: 'mech' });
  for (let guard = 0; g.phase !== 'over' && g.wave <= maxWaves && guard < 40; guard++) {
    C.botMorning(g, 0, sa);
    C.botMorning(g, 1, sb);
    C.startDay(g);
    let ticks = 0;
    while (g.phase === 'day' && ticks++ < 5000) C.tick(g);
    assert(ticks < 5000, `волна ${g.wave} (scale ${scale}) не закончилась`);
    assert(Number.isFinite(g.sides[0].gold) && Number.isFinite(g.sides[0].lumber), 'NaN в ресурсах');
    assert(Number.isFinite(g.sides[0].kingHp) && Number.isFinite(g.sides[1].kingHp), 'NaN в ХП Короля');
    if (g.phase === 'evening') C.nextMorning(g);
  }
  return g;
}

// ---------------------------------------------------------------- 1. Матрица и броня
ok('точная матрица урона 6×7 и формула снижения брони WC3 (0.06)', () => {
  for (const atk of rawLtd.combat.attackTypes) {
    for (const arm of rawLtd.combat.armorTypes) {
      assert.strictEqual(
        C.typeMultiplier(atk, arm),
        rawLtd.combat.damageMatrix[atk][arm],
        `mismatch ${atk} vs ${arm}`,
      );
    }
  }
  assert.strictEqual(C.typeMultiplier('pierce', 'light'), 1.3);
  assert.strictEqual(C.typeMultiplier('normal', 'medium'), 1.2);
  assert.strictEqual(C.typeMultiplier('magic', 'heavy'), 1.2);
  assert.strictEqual(C.typeMultiplier('siege', 'fortified'), 1.25);
  assert.strictEqual(C.typeMultiplier('magic', 'enchanted'), 1.25);
  assert.strictEqual(C.typeMultiplier('chaos', 'fortified'), 1.0);

  // Положительная, нулевая и отрицательная броня
  assert.strictEqual(C.armorReduction(0), 1);
  assert(Math.abs(C.armorReduction(10) - (1 - 0.6 / 1.6)) < 1e-12);
  assert(C.armorReduction(3) < 1 && C.armorReduction(3) > 0.8);
  assert(C.armorReduction(-5) > 1);
  assert(Math.abs(C.calcDamage(100, 'siege', 0, 'fortified') - 125) < 1e-9);
});

// ---------------------------------------------------------------- 2. ОБЯЗАТЕЛЬНЫЕ тесты позиционирования
ok('позиционирование (танк спереди / стрелки сзади): одна и та же армия держит волну или проигрывает', () => {
  const goodUnits = [
    { id: 1, typeId: 'h00Q', col: 3, row: 1 }, // Киборг спереди
    { id: 2, typeId: 'h00O', col: 2, row: 5 }, // Стрелки за спиной
    { id: 3, typeId: 'h00O', col: 4, row: 5 },
  ];
  const badUnits = [
    { id: 1, typeId: 'h00Q', col: 3, row: 6 }, // Киборг сзади
    { id: 2, typeId: 'h00O', col: 2, row: 0 }, // Стрелки подставлены под удар
    { id: 3, typeId: 'h00O', col: 4, row: 0 },
  ];
  const good = new C.Arena(goodUnits, 4, [], mkKing(), C.SCALES[1], 101).run();
  const bad = new C.Arena(badUnits, 4, [], mkKing(), C.SCALES[1], 101).run();
  assert.strictEqual(good.leaks, 0, 'правильная расстановка должна чисто держать 4-ю волну');
  assert.strictEqual(good.defendersAlive, 3, 'все бойцы должны выжить за спиной танка');
  assert(bad.leaks > 0, 'перевёрнутая расстановка должна пропускать врагов');
  assert.strictEqual(bad.defendersAlive, 0, 'плохая расстановка должна терять всех бойцов');

  // Вторая пара на 2-й волне: Капитан + 3 Стрелка
  const good2 = new C.Arena([
    { id: 1, typeId: 'h00P', col: 3, row: 1 },
    { id: 2, typeId: 'h00O', col: 1, row: 5 },
    { id: 3, typeId: 'h00O', col: 3, row: 5 },
    { id: 4, typeId: 'h00O', col: 5, row: 5 },
  ], 2, [], mkKing(), C.SCALES[1], 101).run();
  const bad2 = new C.Arena([
    { id: 1, typeId: 'h00P', col: 3, row: 6 },
    { id: 2, typeId: 'h00O', col: 1, row: 0 },
    { id: 3, typeId: 'h00O', col: 3, row: 0 },
    { id: 4, typeId: 'h00O', col: 5, row: 0 },
  ], 2, [], mkKing(), C.SCALES[1], 101).run();
  assert.strictEqual(good2.leaks, 0);
  assert(bad2.leaks > 0);
});

ok('позиционирование (прижим к стене vs открытый центр): стена реально снижает окружение', () => {
  const hpOf = ar => ar.units.filter(u => u.team === 0 && u.kind === 'fighter').reduce((s, u) => s + u.hp, 0);

  // 1 Киборг против 3-й волны (скорпионы): у стены сохраняет кратно больше ХП
  const wall = new C.Arena([{ id: 1, typeId: 'h00Q', col: 0, row: 1 }], 3, [], mkKing(), C.SCALES[1], 101).run();
  const mid = new C.Arena([{ id: 1, typeId: 'h00Q', col: 3, row: 2 }], 3, [], mkKing(), C.SCALES[1], 101).run();
  assert.strictEqual(wall.leaks, 0, 'прижатый к стене Киборг должен держать 3-ю волну');
  assert(hpOf(wall) > hpOf(mid) * 3, `у стены должно остаться сильно больше ХП (${Math.round(hpOf(wall))} vs ${Math.round(hpOf(mid))})`);

  // 1 Ветеран против 2-й волны: у стены сохраняет кратно больше ХП
  const vw = new C.Arena([{ id: 1, typeId: 'h00T', col: 0, row: 1 }], 2, [], mkKing(), C.SCALES[1], 101).run();
  const vm = new C.Arena([{ id: 1, typeId: 'h00T', col: 3, row: 2 }], 2, [], mkKing(), C.SCALES[1], 101).run();
  assert(hpOf(vw) > hpOf(vm) * 4, `у стены у Ветерана должно остаться сильно больше ХП (${Math.round(hpOf(vw))} vs ${Math.round(hpOf(vm))})`);

  // 1 Капитан + 1 Новобранец + 2 Стрелка против 2-й волны: у стены выживают защитники, в центре все гибнут
  const sw = new C.Arena([
    { id: 1, typeId: 'h00P', col: 0, row: 1 }, { id: 2, typeId: 'h00M', col: 1, row: 1 },
    { id: 3, typeId: 'h00O', col: 0, row: 5 }, { id: 4, typeId: 'h00O', col: 1, row: 5 },
  ], 2, [], mkKing(), C.SCALES[1], 101).run();
  const sm = new C.Arena([
    { id: 1, typeId: 'h00P', col: 3, row: 1 }, { id: 2, typeId: 'h00M', col: 4, row: 1 },
    { id: 3, typeId: 'h00O', col: 2, row: 5 }, { id: 4, typeId: 'h00O', col: 4, row: 5 },
  ], 2, [], mkKing(), C.SCALES[1], 101).run();
  assert(sw.defendersAlive > 0 && sm.defendersAlive === 0, 'прижим к стене должен спасти защитников');
});

// ---------------------------------------------------------------- 3. Физика коллизий, стены и воздух
ok('честные 2D-коллизии: наземные не слипаются и не выходят за стены, летающие проходят сверху', () => {
  const ar = new C.Arena([
    { id: 1, typeId: 'h00Q', col: 0, row: 1 },
    { id: 2, typeId: 'h00P', col: 1, row: 1 },
    { id: 3, typeId: 'h00N', col: 1, row: 2 }, // Шторм (воздух)
  ], 1, [], mkKing(), C.SCALES[3], 42);

  for (let step = 0; step < 260 && !ar.finished(); step++) {
    ar.step();
    const ground = ar.units.filter(u => u.alive && !u.isFlying);
    for (const u of ar.units) {
      if (!u.alive) continue;
      assert(u.x >= u.r - 1e-3 && u.x <= ar.W - u.r + 1e-3, `выход за X-стену: ${u.name} x=${u.x}`);
      assert(u.y >= u.r - 1e-3 && u.y <= ar.H - u.r + 1e-3, `выход за Y-стену: ${u.name} y=${u.y}`);
    }
    for (let i = 0; i < ground.length; i++) {
      for (let j = i + 1; j < ground.length; j++) {
        const a = ground[i], b = ground[j];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        assert(d >= a.r + b.r - 3.5, `пересечение коллизий: ${a.name} и ${b.name} d=${d.toFixed(2)} < ${a.r + b.r}`);
      }
    }
  }
  // Проверяем, что воздух (Шторм) способен делить координаты с наземным бойцом без выталкивания
  const airTest = new C.Arena([
    { id: 1, typeId: 'h00Q', col: 3, row: 2 },
    { id: 2, typeId: 'h00N', col: 3, row: 2 }, // на той же клетке, но в воздухе (прямое создание арены)
  ], 1, [], mkKing(), C.SCALES[1], 7);
  airTest.step();
  const [gU, aU] = airTest.units;
  assert(Math.hypot(gU.x - aU.x, gU.y - aU.y) < 5, 'воздушный юнит не должен сталкиваться с наземным');
});

// ---------------------------------------------------------------- 4. Снаряды
ok('дальнобойные снаряды не наносят урон в полёте и бьют строго в тик попадания', () => {
  const ar = new C.Arena([{ id: 1, typeId: 'h00O', col: 3, row: 4 }], 1, [], mkKing(), C.SCALES[1], 5);
  ar.pending = []; // очищаем волну, ставим одного стоячего манекена
  ar.spawnAttacker({ spawn: 0, kind: 'creep', typeId: 'h002', name: 'Манекен', stats: { hp: 500, armor: 0, armorType: 'unarmored', damageMin: 0, damageMax: 0, attackType: 'normal', attackCooldown: 10, range: 90, moveSpeed: 0, isFlying: false }, radius: 30, bounty: 3, isBoss: false, x: 448, y: 400 });
  const target = ar.units[ar.units.length - 1];
  ar.step(); // выстрел Стрелка (расстояние ~500 -> полёт > 3 тиков)
  assert.strictEqual(ar.projs.length, 1, 'должен вылететь 1 снаряд');
  assert.strictEqual(target.hp, 500, 'в тик выстрела урона быть не должно');

  let flightTicks = 0;
  for (let i = 0; i < 20 && ar.projs.length > 0; i++) {
    ar.step();
    if (ar.projs.length > 0) {
      flightTicks++;
      assert.strictEqual(target.hp, 500, 'во время полёта урон не должен наноситься');
    }
  }
  assert(flightTicks >= 2, `ожидались промежуточные тики полёта, получено ${flightTicks}`);
  assert(target.hp < 500, 'в тик попадания урон обязан пройти');
});

// ---------------------------------------------------------------- 5. Способности расы Mech
ok('способности Mech: аура Капитана/Адмирала, молния Зевса, крит Крогота, Withdraw, всплеск Разрушителя', () => {
  const dummyStats = { hp: 50000, armor: 0, armorType: 'unarmored', damageMin: 0, damageMax: 0, attackType: 'normal', attackCooldown: 99, range: 90, moveSpeed: 0, isFlying: false };

  // 1) Аура Капитана (+7%) и Адмирала (+12%) не складываются — берётся максимум 1.12
  const auraAr = new C.Arena([
    { id: 1, typeId: 'h00P', col: 2, row: 2 },
    { id: 2, typeId: 'h00Z', col: 3, row: 2 },
    { id: 3, typeId: 'h00O', col: 4, row: 2 },
  ], 1, [], mkKing(), C.SCALES[1], 1);
  auraAr.pending = [];
  auraAr.step();
  const inf = auraAr.units.find(u => u.typeId === 'h00O');
  assert(Math.abs(inf.auraDmgMul - 1.12) < 1e-9, `ожидалось 1.12, получено ${inf.auraDmgMul}`);

  // 2) Молния Зевса (Power Surge: 80 маг. урона на 9-ю атаку)
  const zeusAr = new C.Arena([{ id: 1, typeId: 'h00X', col: 3, row: 2 }], 1, [], mkKing(), C.SCALES[1], 1);
  zeusAr.pending = [];
  zeusAr.spawnAttacker({ spawn: 0, kind: 'creep', typeId: 'dummy', name: 'Манекен', stats: dummyStats, radius: 30, bounty: 1, x: 448, y: 400 });
  let sawLightning = false;
  for (let i = 0; i < 80; i++) {
    zeusAr.step();
    if (zeusAr.fx.some(f => f.kind === 'lightning')) { sawLightning = true; break; }
  }
  assert(sawLightning, 'Зевс должен выпустить молнию Power Surge на 9-й атаке');

  // 3) Крогот (27% шанс на ×4 крит)
  const krogAr = new C.Arena([{ id: 1, typeId: 'h00W', col: 3, row: 2 }], 1, [], mkKing(), C.SCALES[1], 99);
  krogAr.pending = [];
  krogAr.spawnAttacker({ spawn: 0, kind: 'creep', typeId: 'dummy', name: 'Манекен', stats: dummyStats, radius: 30, bounty: 1, x: 448, y: 580 });
  let sawCrit = false;
  for (let i = 0; i < 400; i++) {
    krogAr.step();
    if (krogAr.fx.some(f => f.kind === 'crit')) { sawCrit = true; break; }
  }
  assert(sawCrit, 'Крогот должен выбить критический удар ×4 (Vital Strike)');

  // 4) Машина Судного дня (Withdraw: неуязвимость 2 с при ≤15% ХП)
  const doomAr = new C.Arena([{ id: 1, typeId: 'h00V', col: 3, row: 2 }], 1, [], mkKing(), C.SCALES[1], 1);
  doomAr.pending = [];
  const doom = doomAr.units.find(u => u.typeId === 'h00V');
  doom.hp = doom.maxHp * 0.14;
  doomAr.step();
  assert.strictEqual(doom.withdrawUsed, true, 'Withdraw должен сработать при ≤15% ХП');
  assert(doom.withdrawT > 1.8, 'Withdraw должен дать ~2 с неуязвимости');
  const hpBefore = doom.hp;
  const dmgDealt = doomAr.applyHit(null, doom, 1000, 'chaos', false, null);
  assert.strictEqual(dmgDealt, 0, 'во время Withdraw урон должен блокироваться');
  assert.strictEqual(doom.hp, hpBefore);

  // 5) Разрушитель (Destroyer: всплеск по площади на 4-й выстрел)
  const destAr = new C.Arena([{ id: 1, typeId: 'h11Y', col: 3, row: 2 }], 1, [], mkKing(), C.SCALES[1], 1);
  destAr.pending = [];
  destAr.spawnAttacker({ spawn: 0, kind: 'creep', typeId: 'd1', name: 'Д1', stats: dummyStats, radius: 28, bounty: 1, x: 448, y: 560 });
  destAr.spawnAttacker({ spawn: 0, kind: 'creep', typeId: 'd2', name: 'Д2', stats: dummyStats, radius: 28, bounty: 1, x: 508, y: 560 });
  let sawSplash = false;
  for (let i = 0; i < 80; i++) {
    destAr.step();
    if (destAr.fx.some(f => f.kind === 'splash')) { sawSplash = true; break; }
  }
  assert(sawSplash, 'Разрушитель должен дать всплеск на 4-м выстреле');
});

// ---------------------------------------------------------------- 6. Наёмники
ok('способности наёмников: ауры Командира/Отшельника/Кракена, ×2 Катапульты по Королю, замедление, пламя Инфернала', () => {
  const ar = new C.Arena([{ id: 1, typeId: 'h00Q', col: 3, row: 2 }], 1, ['h04V', 'h04T', 'h051', 'h05A'], mkKing(), C.SCALES[1], 1);
  ar.pending = [];
  // Спавним наёмников вручную рядом друг с другом и Киборгом
  const cyb = ar.units.find(u => u.typeId === 'h00Q');
  const mCmd = C.MERC_BY_ID.h04V;
  const mHer = C.MERC_BY_ID.h04T;
  const mInf = C.MERC_BY_ID.h05A;
  const mCha = C.MERC_BY_ID.h04Y;
  const mTro = C.MERC_BY_ID.h051;
  ar.spawnAttacker({ spawn: 0, kind: 'merc', typeId: mCmd.id, name: mCmd.nameRu, stats: mCmd.stats, radius: mCmd.radius, bounty: 6, fromMerc: true, x: cyb.x, y: cyb.y - 120 });
  ar.spawnAttacker({ spawn: 0, kind: 'merc', typeId: mHer.id, name: mHer.nameRu, stats: mHer.stats, radius: mHer.radius, bounty: 5, fromMerc: true, x: cyb.x + 80, y: cyb.y - 120 });
  ar.spawnAttacker({ spawn: 0, kind: 'merc', typeId: mInf.id, name: mInf.nameRu, stats: mInf.stats, radius: mInf.radius, bounty: 50, fromMerc: true, x: cyb.x - 80, y: cyb.y });
  const her = ar.units.find(u => u.typeId === 'h04T');
  her.hp = 100;
  const cybHp0 = cyb.hp;
  ar.step();
  assert(Math.abs(her.auraDmgMul - 1.08) < 1e-9, 'Командир должен давать +8% к урону союзникам');
  assert(her.hp > 100, 'Отшельник должен лечить союзников (реген)');
  assert(cyb.hp < cybHp0, 'Инфернал должен жечь соседних защитников');

  // Замедление от Ледяного тролля
  ar.applyHit(null, cyb, 10, mTro.stats.attackType, false, { frostSlow: true });
  assert.strictEqual(cyb.slowMul, 0.75, 'Ледяной тролль должен замедлять цель до 0.75×');

  // Двойной урон Катапульты по Королю
  const kingOnly = new C.Arena([], 1, [], mkKing(5000), C.SCALES[1], 1);
  kingOnly.pending = [];
  kingOnly.spawnAttacker({ spawn: 0, kind: 'merc', typeId: mCha.id, name: mCha.nameRu, stats: mCha.stats, radius: mCha.radius, bounty: 10, fromMerc: true, x: 512, y: 1500 });
  const kHp0 = kingOnly.king.hp;
  for (let i = 0; i < 40 && kingOnly.king.hp === kHp0; i++) kingOnly.step();
  const hitDmg = kHp0 - kingOnly.king.hp;
  assert(hitDmg >= C.calcDamage(mCha.stats.damageMin * 2, 'siege', 5, 'hero') - 5, `Катапульта должна бить ×2 по Королю (dmg=${hitDmg})`);
});

// ---------------------------------------------------------------- 7. Валидации act(), экономика и грейды
ok('валидации act(), ветвление улучшений (Стрелок → Пиро → Разрушитель), еда, фермы, возврат, наёмники и Король', () => {
  const g = C.newGame(42, { scale: 1, race: 'mech' });
  const s = g.sides[0];
  assert.strictEqual(g.scale, 1);
  assert.strictEqual(s.gold, 200);
  assert.strictEqual(s.lumber, 20);
  assert.strictEqual(s.foodCap, 10);

  // Границы сетки
  assert.strictEqual(C.act(g, 0, { kind: 'build', typeId: 'h00M', col: -1, row: 0 }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'build', typeId: 'h00M', col: 8, row: 0 }).ok, false);
  assert.strictEqual(C.act(g, 0, { kind: 'build', typeId: 'h00M', col: 0, row: 10 }).ok, false);

  // Постройка, занятая клетка, возврат 100% в ту же волну и 50% на следующую
  const b1 = C.act(g, 0, { kind: 'build', typeId: 'h00O', col: 2, row: 4 });
  assert(b1.ok);
  assert.strictEqual(C.act(g, 0, { kind: 'build', typeId: 'h00M', col: 2, row: 4 }).ok, false);
  assert.strictEqual(C.refund(g, b1.msg), 60, 'в ту же волну 100% возврата');
  g.wave = 2;
  assert.strictEqual(C.refund(g, b1.msg), 30, 'на следующую волну 50% возврата');

  // Ветвление улучшений: Infantry -> Pyro -> Destroyer
  s.gold = 1000;
  s.lumber = 200;
  const up1 = C.act(g, 0, { kind: 'upgrade', id: b1.msg.id, targetId: 'h00Y' });
  assert(up1.ok, 'Infantry -> Pyro');
  const up2 = C.act(g, 0, { kind: 'upgrade', id: b1.msg.id, targetId: 'h11Y' });
  assert(up2.ok, 'Pyro -> Destroyer');
  assert.strictEqual(C.foodUsed(s), 1);

  // Лимит еды и ферма
  s.foodCap = 1;
  assert.strictEqual(C.act(g, 0, { kind: 'build', typeId: 'h00M', col: 0, row: 1 }).ok, false, 'без еды строить нельзя');
  assert(C.act(g, 0, { kind: 'farm' }).ok, 'ферма должна расширить еду');
  assert.strictEqual(s.foodCap, 9);
  assert(C.act(g, 0, { kind: 'build', typeId: 'h00M', col: 0, row: 1 }).ok);

  // Рабочий и грейд добычи дерева
  assert(C.act(g, 0, { kind: 'wisp' }).ok);
  assert.strictEqual(s.wisps, 2);
  assert(C.act(g, 0, { kind: 'lumberUp' }).ok);
  assert.strictEqual(s.lumberLv, 1);

  // Наёмник (закрытый на 2-й волне Демон недоступен; Ополченец доступен и даёт +доход)
  assert.strictEqual(C.act(g, 0, { kind: 'merc', id: 'h0BR' }).ok, false, 'Демон закрыт до 15-й волны');
  assert(C.act(g, 0, { kind: 'merc', id: 'h04O' }).ok);
  assert.strictEqual(s.income, 1);

  // Улучшение и лечение Короля
  assert(C.act(g, 0, { kind: 'kingUp', stat: 'hp' }).ok);
  assert.strictEqual(s.income, 3);
  s.kingHp = 500;
  assert(C.act(g, 0, { kind: 'kingHeal' }).ok);
  assert(s.kingHp > 500 && s.healsLeft === 1);
});

// ---------------------------------------------------------------- 8. Восстановление бойцов и автолечение Короля
ok('восстановление бойцов после гибели и автолечение Короля при ≤25% ХП', () => {
  const g = C.newGame(10, { scale: 1, race: 'mech' });
  C.act(g, 0, { kind: 'build', typeId: 'h00M', col: 3, row: 1 }); // 1 слабый новобранец — точно умрёт
  g.sides[0].kingHp = g.sides[0].kingMaxHp * 0.2; // 20% ХП -> должно сработать автолечение
  C.startDay(g);
  assert.strictEqual(g.sides[0].arena.healsUsed, 0);
  C.tick(g);
  assert.strictEqual(g.sides[0].arena.healsUsed, 1, 'автолечение Короля должно сработать при ≤25% ХП');
  assert.strictEqual(g.sides[0].healsLeft, 1);
  assert(g.sides[0].kingHp > g.sides[0].kingMaxHp * 0.45);

  while (g.phase === 'day') C.tick(g);
  if (g.phase === 'evening') {
    C.nextMorning(g);
    assert.strictEqual(g.sides[0].units.length, 1, 'погибший воин должен восстановиться после волны');
    assert.strictEqual(g.sides[0].units[0].col, 3);
    assert.strictEqual(g.sides[0].units[0].row, 1);
  }
});

// ---------------------------------------------------------------- 9. Детерминизм и зеркальность P2P
ok('детерминизм и зеркальная симуляция для P2P-мультиплеера (1× и ×3)', () => {
  for (const scale of [1, 3]) {
    const g1 = C.newGame(777, { scale, race: 'mech' });
    const g2 = C.newGame(777, { scale, race: 'mech' });
    const cloneSide = s => JSON.parse(JSON.stringify({
      raceId: s.raceId, palette: s.palette, gold: s.gold, lumber: s.lumber, income: s.income,
      foodCap: s.foodCap, wisps: s.wisps, lumberLv: s.lumberLv, farmLv: s.farmLv,
      kingHp: s.kingHp, kingMaxHp: s.kingMaxHp, kingUpg: s.kingUpg, healsLeft: s.healsLeft,
      earnedTotal: s.earnedTotal, sentTotal: s.sentTotal, nextId: s.nextId, ordered: s.ordered, units: s.units,
    }));

    for (let wave = 1; wave <= 6 && g1.phase !== 'over'; wave++) {
      C.botMorning(g1, 0, 'balanced');
      C.botMorning(g1, 1, 'aggressive');
      Object.assign(g2.sides[0], cloneSide(g1.sides[1]));
      Object.assign(g2.sides[1], cloneSide(g1.sides[0]));
      C.startDay(g1);
      C.startDay(g2);
      while (g1.phase === 'day') C.tick(g1);
      while (g2.phase === 'day') C.tick(g2);
      assert.strictEqual(g1.sides[0].kingHp, g2.sides[1].kingHp, `scale=${scale} W${wave} kingHp mirror 0<->1`);
      assert.strictEqual(g1.sides[1].kingHp, g2.sides[0].kingHp, `scale=${scale} W${wave} kingHp mirror 1<->0`);
      assert.strictEqual(g1.sides[0].gold, g2.sides[1].gold, `scale=${scale} W${wave} gold mirror`);
      assert.strictEqual(g1.sides[0].lumber, g2.sides[1].lumber, `scale=${scale} W${wave} lumber mirror`);
      assert.strictEqual(g1.phase, g2.phase);
      if (g1.phase === 'evening') { C.nextMorning(g1); C.nextMorning(g2); }
    }
  }
});

// ---------------------------------------------------------------- 10. Полные матчи бот-против-бота (1× и ×3)
ok('полные матчи бот-против-бота корректно идут в режимах 1× и ×3', () => {
  const m1 = playBots(31, 1, 'balanced', 'aggressive', 31);
  assert(m1.wave >= 1 && m1.wave <= 31);
  const m3 = playBots(99, 3, 'defensive', 'balanced', 31);
  assert(m3.wave >= 1 && m3.wave <= 31);
  // Проверяем, что в 1× и ×3 действительно разное число врагов на 1-й волне
  assert.strictEqual(C.waveSummary(1, 1).count, 12);
  assert.strictEqual(C.waveSummary(1, 3).count, 36);
  assert.strictEqual(C.waveSummary(10, 1).count, 1);
  assert.strictEqual(C.waveSummary(10, 3).count, 3);
});

console.log('\nвсе проверки симуляции Legion TD пройдены: ' + passed);
