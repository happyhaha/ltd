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

// ---------------------------------------------------------------- 12. Режим Prophet и перебросы
ok('режим Prophet: раздача T1–T6 без мин, переброс 6 новых бойцов, лимит и сохранение армии', () => {
  const g = C.newGame(2026, { scale: 1, race: 'prophet' });
  const s0 = g.sides[0];
  const s1 = g.sides[1];
  assert.strictEqual(s0.raceId, 'prophet');
  assert.strictEqual(s0.rerollsLeft, C.PROPHET_CFG.rerollsMax);
  assert.strictEqual(s0.palette.length, 6);
  assert.strictEqual(s1.palette.length, 6);
  assert.notDeepStrictEqual(s0.palette, s1.palette, 'у двух игроков разные стартовые наборы');

  for (let t = 1; t <= 6; t++) {
    const id = s0.palette[t - 1];
    assert(C.PROPHET.pools['tier' + t].includes(id), `неверный боец ${id} в слоте T${t}`);
    assert.notStrictEqual(id, 'h0A8', 'малая мина гоблина не должна выпадать в Prophet');
    assert.strictEqual(C.FIGHTERS[id].isBase, true);
  }

  // Построим первого бойца из стартовой палитры
  const builtId = s0.palette[0];
  s0.gold = 500;
  const br = C.act(g, 0, { kind: 'build', typeId: builtId, col: 0, row: 1 });
  assert(br.ok, 'постройка базового бойца должна работать: ' + br.msg);
  const placed = s0.units[0];

  // Переброс 1: меняет все 6 слотов и сохраняет поставленного бойца
  const prevPal = s0.palette.slice();
  const r1 = C.act(g, 0, { kind: 'reroll' });
  assert(r1.ok, 'первый переброс должен сработать');
  assert.strictEqual(s0.rerollsLeft, C.PROPHET_CFG.rerollsMax - 1);
  for (let t = 0; t < 6; t++) {
    assert.notStrictEqual(s0.palette[t], prevPal[t], `слот T${t + 1} должен смениться после переброса`);
  }
  assert.strictEqual(s0.units.length, 1, 'поставленный боец остаётся на поле');
  const upTarget = C.FIGHTERS[placed.typeId].upgradesTo[0];
  if (upTarget) {
    const ur = C.act(g, 0, { kind: 'upgrade', id: placed.id, targetId: upTarget });
    assert(ur.ok, 'улучшение старого бойца после переброса должно работать: ' + ur.msg);
  }

  // Переброс 2 и отказ на 3-й попытке
  assert(C.act(g, 0, { kind: 'reroll' }).ok);
  assert.strictEqual(s0.rerollsLeft, 0);
  assert.strictEqual(C.act(g, 0, { kind: 'reroll' }).ok, false, 'третий переброс должен быть запрещён');

  // На обычной расе переброс запрещён
  const gm = C.newGame(42, { scale: 1, race: 'mech' });
  assert.strictEqual(C.act(gm, 0, { kind: 'reroll' }).ok, false, 'переброс недоступен вне Prophet');
});

// ---------------------------------------------------------------- 13. Способности остальных 13 рас
ok('способности 13 рас: Ghost T3, мины, мульти-отскок, призывы, лечение, щит маны, стан, броня, уклон, вампиризм, мультивыстрел', () => {
  // Ghost T3 (нулевая автоатака, урон только способностью)
  for (const gid of ['h05R', 'h05U', 'h998']) {
    const ar = new C.Arena([{ id: 1, typeId: gid, col: 3, row: 1 }], 1, [], mkKing(), C.SCALES[1], 77).run();
    const u = ar.units.find(x => x.typeId === gid);
    assert(u && u.dealt > 0 && ar.kills > 0, `${gid} должен наносить урон и убивать врагов способностью`);
  }

  // Goblin mines (Kaboom!)
  for (const mid of ['h0A8', 'h0AU']) {
    const ar = new C.Arena([{ id: 1, typeId: mid, col: 3, row: 0 }], 1, [], mkKing(), C.SCALES[1], 77);
    const mine = ar.units.find(x => x.typeId === mid);
    assert(mine && mine.immovable, `${mid} должен быть неподвижной миной`);
    let sawSplash = false;
    for (let i = 0; i < 400 && !ar.finished(); i++) {
      ar.step();
      if (ar.fx.some(f => f.kind === 'splash')) sawSplash = true;
    }
    assert(mine.dealt > 0 && sawSplash, `${mid} должен взорваться и нанести урон`);
  }

  // Multi-bounce (Royal Griffin h0A0, maxTargets=4)
  {
    const ar = new C.Arena([{ id: 1, typeId: 'h0A0', col: 3, row: 2 }], 1, [], mkKing(), C.SCALES[1], 11);
    let chains = 0;
    for (let i = 0; i < 120 && !ar.finished(); i++) {
      ar.step();
      chains += ar.fx.filter(f => f.kind === 'chain').length;
    }
    assert(chains > 0, 'Royal Griffin должен давать цепочку отскоков (chain FX)');
  }

  // Summoners & Mirage (h01V, h0BX, h0CQ, h08S)
  for (const sid of ['h01V', 'h0BX', 'h0CQ', 'h08S']) {
    const ar = new C.Arena([{ id: 1, typeId: sid, col: 3, row: 2 }], 2, [], mkKing(), C.SCALES[1], 55);
    let sawSummon = false;
    for (let i = 0; i < 160 && !ar.finished(); i++) {
      ar.step();
      if (ar.units.some(u => u.kind === 'summon')) { sawSummon = true; break; }
    }
    assert(sawSummon, `${sid} должен призывать боевого союзника`);
  }

  // Healers (Priest h09R, Yggdrasil h01M, Medicine Man h06O)
  for (const hid of ['h09R', 'h01M', 'h06O']) {
    const ar = new C.Arena([
      { id: 1, typeId: 'h00Q', col: 3, row: 0 },
      { id: 2, typeId: hid, col: 3, row: 3 },
    ], 1, [], mkKing(), C.SCALES[1], 33);
    const tank = ar.units.find(u => u.typeId === 'h00Q');
    tank.hp = tank.maxHp * 0.4;
    let sawHeal = false;
    for (let i = 0; i < 120; i++) {
      ar.step();
      if (ar.fx.some(f => f.kind === 'heal')) { sawHeal = true; break; }
    }
    assert(sawHeal, `${hid} должен лечить раненого союзника`);
  }

  // Mana Shield (Seer of Darkness h04A, Meridian h060)
  for (const msid of ['h04A', 'h060']) {
    const ar = new C.Arena([{ id: 1, typeId: msid, col: 3, row: 1 }], 1, [], mkKing(), C.SCALES[1], 19);
    const u = ar.units.find(x => x.typeId === msid);
    const startMana = u.mana;
    assert(startMana > 0, `${msid} должен стартовать с полной маной`);
    const hpBefore = u.hp;
    ar.applyHit(null, u, 100, 'chaos', false, null);
    assert(u.mana < startMana, `${msid} должен тратить ману на щит`);
    assert(hpBefore - u.hp < 25, `${msid} щит маны должен гасить основную часть урона`);
  }

  // Stun / Bash (Ogre Pulverizer h013, Thrall h0CC)
  {
    const ar = new C.Arena([{ id: 1, typeId: 'h0CC', col: 3, row: 1 }], 2, [], mkKing(), C.SCALES[1], 91);
    let sawStun = false;
    for (let i = 0; i < 120 && !ar.finished(); i++) {
      ar.step();
      if (ar.units.some(u => u.team === 1 && u.stunT > 0)) { sawStun = true; break; }
    }
    assert(sawStun, 'Thrall должен оглушать врага (Storm Bolt)');
  }

  // Armor break (Soul of Villain h05T, Ascendant h08Y)
  for (const abid of ['h05T', 'h08Y']) {
    const ar = new C.Arena([{ id: 1, typeId: abid, col: 3, row: 2 }], 2, [], mkKing(), C.SCALES[1], 29);
    let sawBreak = false;
    for (let i = 0; i < 120 && !ar.finished(); i++) {
      ar.step();
      if (ar.units.some(u => u.team === 1 && u.armorDebuffT > 0)) { sawBreak = true; break; }
    }
    assert(sawBreak, `${abid} должен снижать броню врага`);
  }

  // Evasion (Ancient Wandigoo h0BL, 50% dodge)
  {
    const ar = new C.Arena([{ id: 1, typeId: 'h0BL', col: 3, row: 1 }], 1, [], mkKing(), C.SCALES[1], 101);
    const u = ar.units.find(x => x.typeId === 'h0BL');
    let dodges = 0;
    for (let i = 0; i < 60; i++) {
      if (ar.applyHit(null, u, 10, 'chaos', false, null) === 0) dodges++;
    }
    assert(dodges > 10, `Ancient Wandigoo должен уклоняться (dodges=${dodges}/60)`);
  }

  // Lifesteal (Frenzy Ghoul h0CK, 15%)
  {
    const ar = new C.Arena([{ id: 1, typeId: 'h0CK', col: 3, row: 1 }], 1, [], mkKing(), C.SCALES[1], 44);
    const gh = ar.units.find(x => x.typeId === 'h0CK');
    gh.hp = 500;
    const dummy = { id: 999, team: 1, kind: 'creep', alive: true, withdrawT: 0, armor: 0, armorType: 'unarmored', hp: 1000, maxHp: 1000, x: gh.x, y: gh.y - 40, r: 20, bounty: 0, leaked: false };
    ar.applyHit(gh, dummy, 100, 'chaos', false, null);
    assert(gh.hp > 510, 'Frenzy Ghoul должен восстанавливать ХП вампиризмом');
  }

  // Multishot (Elite Archer h09M)
  {
    const ar = new C.Arena([{ id: 1, typeId: 'h09M', col: 3, row: 3 }], 1, [], mkKing(), C.SCALES[1], 17);
    let maxProjs = 0;
    for (let i = 0; i < 120 && !ar.finished(); i++) {
      ar.step();
      if (ar.projs.length > maxProjs) maxProjs = ar.projs.length;
    }
    assert(maxProjs >= 2, `Elite Archer должен выпускать мультивыстрел (maxProjs=${maxProjs})`);
  }
});

// ---------------------------------------------------------------- 14. Бот-против-бота по всем 14 расам + Prophet
ok('бот-против-бота без ошибок на всех 14 расах (1×) и в режиме Prophet (1× и ×3)', () => {
  const modes = C.RACES.map(r => r.id).concat(['prophet']);
  for (const rid of modes) {
    const g = C.newGame(500 + rid.length * 17, { scale: 1, race: rid });
    for (let w = 1; w <= 5 && g.phase !== 'over'; w++) {
      C.botMorning(g, 0, 'balanced');
      C.botMorning(g, 1, 'aggressive');
      C.startDay(g);
      let ticks = 0;
      while (g.phase === 'day' && ticks++ < 4000) C.tick(g);
      assert(ticks < 4000, `${rid} W${w} не закончилась`);
      assert(Number.isFinite(g.sides[0].gold) && Number.isFinite(g.sides[0].lumber), `${rid} NaN ресурсы`);
      assert(Number.isFinite(g.sides[0].kingHp) && Number.isFinite(g.sides[1].kingHp), `${rid} NaN ХП Короля`);
      if (g.phase === 'evening') C.nextMorning(g);
    }
  }
  // Prophet в ×3
  const g3 = C.newGame(909, { scale: 3, race: 'prophet' });
  for (let w = 1; w <= 5 && g3.phase !== 'over'; w++) {
    C.botMorning(g3, 0, 'balanced');
    C.botMorning(g3, 1, 'defensive');
    C.startDay(g3);
    let ticks = 0;
    while (g3.phase === 'day' && ticks++ < 4000) C.tick(g3);
    assert(ticks < 4000 && Number.isFinite(g3.sides[0].kingHp));
    if (g3.phase === 'evening') C.nextMorning(g3);
  }
});

// ---------------------------------------------------------------- 15. P2P зеркальность в режиме Prophet
ok('детерминизм и зеркальная симуляция P2P в режиме Prophet с перебросом', () => {
  const host = C.newGame(12345, { scale: 1, race: 'prophet', isGuest: false });
  const guest = C.newGame(12345, { scale: 1, race: 'prophet', isGuest: true });
  assert.deepStrictEqual(host.sides[0].palette, guest.sides[1].palette, 'host.0 === guest.1');
  assert.deepStrictEqual(host.sides[1].palette, guest.sides[0].palette, 'host.1 === guest.0');
  assert.notDeepStrictEqual(host.sides[0].palette, host.sides[1].palette, 'разные роллы у сторон');

  // Хозяин перебрасывает на 1-й волне
  assert(C.act(host, 0, { kind: 'reroll' }).ok);

  const cloneSide = s => JSON.parse(JSON.stringify({
    raceId: s.raceId, palette: s.palette, rerollsLeft: s.rerollsLeft,
    gold: s.gold, lumber: s.lumber, income: s.income,
    foodCap: s.foodCap, wisps: s.wisps, lumberLv: s.lumberLv, farmLv: s.farmLv,
    kingHp: s.kingHp, kingMaxHp: s.kingMaxHp, kingUpg: s.kingUpg, healsLeft: s.healsLeft,
    earnedTotal: s.earnedTotal, sentTotal: s.sentTotal, nextId: s.nextId, ordered: s.ordered, units: s.units,
  }));

  for (let wave = 1; wave <= 4 && host.phase !== 'over'; wave++) {
    C.botMorning(host, 0, 'balanced');
    C.botMorning(host, 1, 'aggressive');
    Object.assign(guest.sides[0], cloneSide(host.sides[1]));
    Object.assign(guest.sides[1], cloneSide(host.sides[0]));
    C.startDay(host);
    C.startDay(guest);
    while (host.phase === 'day') C.tick(host);
    while (guest.phase === 'day') C.tick(guest);
    assert.strictEqual(host.sides[0].kingHp, guest.sides[1].kingHp, `Prophet W${wave} kingHp mirror 0<->1`);
    assert.strictEqual(host.sides[1].kingHp, guest.sides[0].kingHp, `Prophet W${wave} kingHp mirror 1<->0`);
    assert.strictEqual(host.sides[0].gold, guest.sides[1].gold, `Prophet W${wave} gold mirror`);
    assert.strictEqual(host.sides[0].lumber, guest.sides[1].lumber, `Prophet W${wave} lumber mirror`);
    if (host.phase === 'evening') { C.nextMorning(host); C.nextMorning(guest); }
  }
});

// ---------------------------------------------------------------- 16. Умный бот-ИИ
ok('умный бот: лечит Короля <45%, не берёт рабочих после прорыва, контрит броню наёмниками и детерминирован', () => {
  // 1) Лечение Короля при просадке ниже 45% ХП
  const gHeal = C.newGame(501, { scale: 1, race: 'mech' });
  gHeal.sides[1].kingHp = gHeal.sides[1].kingMaxHp * 0.35;
  const healsBefore = gHeal.sides[1].healsLeft;
  C.botMorning(gHeal, 1, 'balanced');
  assert.strictEqual(gHeal.sides[1].healsLeft, healsBefore - 1, 'бот должен вылечить Короля при <45% ХП');
  assert(gHeal.sides[1].kingHp > gHeal.sides[1].kingMaxHp * 0.55);

  // 2) После прорыва на прошлой волне бот не покупает рабочих
  const gLeak = C.newGame(502, { scale: 1, race: 'mech' });
  gLeak.wave = 3;
  gLeak.sides[1].gold = 400;
  gLeak.sides[1].wisps = 1;
  gLeak.sides[1].history.push({ wave: 2, leaks: 2 });
  C.botMorning(gLeak, 1, 'balanced');
  assert.strictEqual(gLeak.sides[1].wisps, 1, 'после прорыва бот не тратит золото на рабочего');

  // 3) Контр-броня при выборе наёмников по снимку армии соперника
  const heavyFighter = Object.values(C.FIGHTERS).find(f => f.stats.armorType === 'heavy');
  const fortFighter = Object.values(C.FIGHTERS).find(f => f.stats.armorType === 'fortified');
  assert(heavyFighter && fortFighter, 'в базе есть бойцы с heavy и fortified бронёй');

  const gHeavy = C.newGame(503, { scale: 1, race: 'mech' });
  gHeavy.wave = 3;
  gHeavy.sides[1].gold = 0;
  gHeavy.sides[1].lumber = 100;
  gHeavy.snap = [{ units: [{ typeId: heavyFighter.id }] }, { units: [] }];
  C.botMorning(gHeavy, 1, 'balanced');
  assert.strictEqual(gHeavy.sides[1].ordered[0], 'h04T', 'против heavy брони бот выбирает магию (Отшельник)');

  const gFort = C.newGame(504, { scale: 1, race: 'mech' });
  gFort.wave = 3;
  gFort.sides[1].gold = 0;
  gFort.sides[1].lumber = 200;
  gFort.snap = [{ units: [{ typeId: fortFighter.id }] }, { units: [] }];
  C.botMorning(gFort, 1, 'balanced');
  assert.strictEqual(gFort.sides[1].ordered[0], 'h04Y', 'против fortified брони бот выбирает осаду (Катапульта)');

  // 4) Детерминизм двух прогонов с одинаковым seed
  const runA = C.newGame(8888, { scale: 1, race: 'mech' });
  const runB = C.newGame(8888, { scale: 1, race: 'mech' });
  for (let w = 1; w <= 4 && runA.phase !== 'over'; w++) {
    C.botMorning(runA, 0, 'balanced'); C.botMorning(runA, 1, 'aggressive');
    C.botMorning(runB, 0, 'balanced'); C.botMorning(runB, 1, 'aggressive');
    C.startDay(runA); C.startDay(runB);
    while (runA.phase === 'day') C.tick(runA);
    while (runB.phase === 'day') C.tick(runB);
    assert.strictEqual(runA.sides[0].kingHp, runB.sides[0].kingHp, `W${w} kingHp[0] детерминизм`);
    assert.strictEqual(runA.sides[1].kingHp, runB.sides[1].kingHp, `W${w} kingHp[1] детерминизм`);
    assert.strictEqual(runA.sides[0].gold, runB.sides[0].gold, `W${w} gold[0] детерминизм`);
    assert.strictEqual(runA.sides[1].lumber, runB.sides[1].lumber, `W${w} lumber[1] детерминизм`);
    if (runA.phase === 'evening') { C.nextMorning(runA); C.nextMorning(runB); }
  }
});

console.log('\nвсе проверки симуляции Legion TD пройдены: ' + passed);
