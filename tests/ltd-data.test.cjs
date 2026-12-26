'use strict';

// Автотесты целостности выгруженной базы WC3 Legion TD (src/data/ltd-raw.json).
const assert = require('assert');
const db = require('../src/data/ltd-raw.json');

const results = [];
function test(name, fn) {
  fn();
  results.push(name);
  console.log('ok ' + name);
}

const KNOWN_ABILITY_ONLY_FIGHTERS = new Set([
  'h05R', // Phantom (Ghost T3: 0 autoattack, uses Silent Scream)
  'h05U', // Hellghost (Ghost T3: 0 autoattack, uses Cacophony)
  'h998', // HELLRAISER (Ghost T3: 0 autoattack, uses Death Bass)
]);

const KNOWN_ZERO_COLLISION_MINES = new Set([
  'h0A8', // Small Land Mine (Goblin T1)
  'h0AT', // Medium Land Mine (Goblin T1)
  'h0AU', // Ultra Land Mine (Goblin T1)
]);

test('14 рас, по 6 базовых бойцов, всего 184 уникальных бойца', () => {
  assert.strictEqual(db.races.length, 14);
  const ids = new Set();
  for (const r of db.races) {
    assert.strictEqual(r.baseFighters.length, 6, `${r.id}: baseFighters != 6`);
    for (const bid of r.baseFighters) {
      assert.ok(db.fighters[bid], `${r.id}: missing base fighter ${bid}`);
      assert.strictEqual(db.fighters[bid].isBase, true, `${bid} should be isBase`);
    }
    for (const fid of r.allFighters) {
      assert.ok(db.fighters[fid], `${r.id}: missing fighter ${fid}`);
      assert.ok(db.fighters[fid].fighterId, `${fid}: missing fighterId`);
      for (const uid of db.fighters[fid].upgradesTo) {
        assert.ok(db.fighters[uid], `${fid}: missing upgrade ${uid}`);
      }
      ids.add(fid);
    }
  }
  assert.strictEqual(ids.size, 184);
  assert.strictEqual(Object.keys(db.fighters).length, 184);
});

test('валидные характеристики, цены, коллизии и типы урона/брони у всех 184 бойцов', () => {
  const validArmors = new Set(db.combat.armorTypes);
  const validAttacks = new Set(db.combat.attackTypes);

  for (const f of Object.values(db.fighters)) {
    const s = f.stats;
    assert.ok(Number.isFinite(s.hp) && s.hp > 0, `${f.id} (${f.name}): invalid hp=${s.hp}`);
    assert.ok(Number.isFinite(s.armor) && s.armor >= 0, `${f.id}: invalid armor=${s.armor}`);
    assert.ok(f.cost.gold > 0, `${f.id}: invalid gold=${f.cost.gold}`);
    assert.ok(f.cost.totalGold >= f.cost.gold, `${f.id}: totalGold < gold`);
    assert.ok(validArmors.has(s.armorType), `${f.id}: invalid armorType=${s.armorType}`);
    assert.ok(validAttacks.has(s.attackType), `${f.id}: invalid attackType=${s.attackType}`);
    assert.ok(db.combat.damageMatrix[s.attackType], `${f.id}: attackType not in damageMatrix`);

    if (!KNOWN_ZERO_COLLISION_MINES.has(f.id)) {
      assert.ok(Number.isFinite(s.collision) && s.collision > 0, `${f.id} (${f.name}): invalid collision=${s.collision}`);
    }
    if (!KNOWN_ABILITY_ONLY_FIGHTERS.has(f.id)) {
      assert.ok(s.damageMin > 0, `${f.id} (${f.name}): invalid damageMin=${s.damageMin}`);
      assert.ok(s.damageMax >= s.damageMin, `${f.id} (${f.name}): damageMax < damageMin`);
      assert.ok(s.attackCooldown > 0, `${f.id} (${f.name}): invalid attackCooldown=${s.attackCooldown}`);
      assert.ok(s.range > 0, `${f.id} (${f.name}): invalid range=${s.range}`);
    }
  }
});

test('пул Prophet: T1=13, T2..T6=14, все являются базовыми бойцами', () => {
  const expected = { tier1: 13, tier2: 14, tier3: 14, tier4: 14, tier5: 14, tier6: 14 };
  for (const [tier, len] of Object.entries(expected)) {
    const pool = db.prophet.pools[tier];
    assert.ok(Array.isArray(pool), `missing prophet pool ${tier}`);
    assert.strictEqual(pool.length, len, `${tier}: expected ${len}, got ${pool.length}`);
    for (const id of pool) {
      assert.ok(db.fighters[id], `${tier}: unknown fighter ${id}`);
      assert.strictEqual(db.fighters[id].isBase, true, `${tier}: ${id} is not base`);
    }
  }
});

test('24 наёмника (12 базовых T1, 9 продвинутых T2, 3 элитных T3) с полными статами', () => {
  assert.strictEqual(db.mercenaries.length, 24);
  const t1 = db.mercenaries.filter(m => m.barracks === 'basic' && m.tier === 1);
  const t2 = db.mercenaries.filter(m => m.barracks === 'advanced' && m.tier === 2);
  const t3 = db.mercenaries.filter(m => m.barracks === 'advanced' && m.tier === 3);
  assert.strictEqual(t1.length, 12);
  assert.strictEqual(t2.length, 9);
  assert.strictEqual(t3.length, 3);

  const validArmors = new Set(db.combat.armorTypes);
  const validAttacks = new Set(db.combat.attackTypes);
  for (const m of db.mercenaries) {
    assert.ok(m.lumberCost > 0, `${m.id}: invalid lumberCost`);
    assert.ok(m.income > 0, `${m.id}: invalid income`);
    assert.ok(m.bounty > 0, `${m.id}: invalid bounty`);
    assert.ok(m.stats.hp > 0, `${m.id}: invalid hp`);
    assert.ok(m.stats.dps > 0, `${m.id}: invalid dps`);
    assert.ok(validArmors.has(m.stats.armorType), `${m.id}: invalid armorType`);
    assert.ok(validAttacks.has(m.stats.attackType), `${m.id}: invalid attackType`);
  }
});

test('31 классическая волна + 4 доп. волны OZE, флаги боссов/воздуха/брони и масштабы', () => {
  assert.strictEqual(db.waves.length, 31);
  assert.strictEqual(db.extraWaves.length, 4);

  for (let i = 0; i < 31; i++) {
    const w = db.waves[i];
    assert.strictEqual(w.wave, i + 1);
    assert.ok(w.stats.hp > 0, `W${w.wave}: invalid hp`);
    assert.ok(w.classic1x.count > 0, `W${w.wave}: classic1x.count <= 0`);
    assert.strictEqual(w.scale3x.count, w.classic1x.count * 3, `W${w.wave}: scale3x mismatch`);
    assert.ok(w.oze.count > 0, `W${w.wave}: oze.count <= 0`);
  }

  for (const bw of [10, 20, 30]) {
    assert.strictEqual(db.waves[bw - 1].isBoss, true, `W${bw} must be boss`);
  }
  for (const aw of [5, 13, 21, 29]) {
    assert.strictEqual(db.waves[aw - 1].isAir, true, `W${aw} must be air`);
  }
  assert.strictEqual(db.waves[19].stats.armorType, 'enchanted', 'W20 Dragon Turtle must be enchanted');
  for (const fw of [6, 11, 17, 22, 28, 30]) {
    assert.strictEqual(db.waves[fw - 1].stats.armorType, 'fortified', `W${fw} must be fortified`);
  }
  assert.strictEqual(db.waves[30].isEndless, true, 'W31 must be endless');
  assert.strictEqual(db.extraWaves[0].wave, 32);
  assert.strictEqual(db.extraWaves[3].wave, 35);
});

test('точная матрица урона WC3 Legion TD (war3mapmisc.txt)', () => {
  const m = db.combat.damageMatrix;
  assert.strictEqual(m.pierce.light, 1.3);
  assert.strictEqual(m.normal.medium, 1.2);
  assert.strictEqual(m.magic.heavy, 1.2);
  assert.strictEqual(m.siege.fortified, 1.25);
  assert.strictEqual(m.magic.enchanted, 1.25);
  for (const a of db.combat.armorTypes) {
    assert.strictEqual(m.chaos[a], 1, `chaos vs ${a} must be 1`);
  }
});

console.log('\nвсе проверки базы LTD пройдены: ' + results.length);
