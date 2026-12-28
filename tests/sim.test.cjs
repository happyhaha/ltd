// Автотесты ядра новой кооп TD:
// постройка, 2 базовых улучшения, блокировка ветки до Ур.3, эволюция, прокачка статов,
// продажа за 70%, добивание, передача золота, обе карты, лимит 80 и особые крипы.
const assert = require('assert');
const Core = require('../src/core.js');
const B = Core.BAL;

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log('✓', name);
}

test('Both maps build closed looping paths and valid spawn distances', () => {
  for (const mapId of ['circle', 'eight']) {
    const p = Core.getPath(mapId);
    assert(p.total > 400, `${mapId} path too short`);
    assert(p.spawnDist >= 0 && p.spawnDist < p.total, `${mapId} bad spawnDist`);
    const s = Core.samplePath(p, p.spawnDist);
    assert(Number.isFinite(s.x) && Number.isFinite(s.y));
  }
});

test('Build -> 2 base upgrades -> branch blocked before tier 3 -> evolve -> stat upgrade', () => {
  const g = Core.newGame({ mapId: 'solo' === 'coop' ? 'eight' : 'circle', mode: 'coop', seed: 777 });
  g.players[0].gold = 500;

  // Build sniper
  const rBuild = Core.applyAction(g, 0, { act: 'build', col: 0, row: 0, type: 'sniper' });
  assert.strictEqual(rBuild.ok, true);
  const tid = rBuild.towerId;
  const tw = g.towers[0];
  assert.strictEqual(tw.tier, 1);

  // Branch must fail before 2 upgrades (tier 3)
  assert.strictEqual(Core.applyAction(g, 0, { act: 'branch', id: tid, branchId: 'pa_crit' }).err, 'need_tier_3');

  // First upgrade: 1 -> 2
  assert.strictEqual(Core.applyAction(g, 0, { act: 'upgrade', id: tid }).ok, true);
  assert.strictEqual(tw.tier, 2);
  // Still blocked at tier 2
  assert.strictEqual(Core.applyAction(g, 0, { act: 'branch', id: tid, branchId: 'pa_crit' }).err, 'need_tier_3');

  // Second upgrade: 2 -> 3
  assert.strictEqual(Core.applyAction(g, 0, { act: 'upgrade', id: tid }).ok, true);
  assert.strictEqual(tw.tier, 3);
  // Further base upgrade blocked
  assert.strictEqual(Core.applyAction(g, 0, { act: 'upgrade', id: tid }).err, 'max_tier');

  // Branch evolution now succeeds
  assert.strictEqual(Core.applyAction(g, 0, { act: 'branch', id: tid, branchId: 'pa_crit' }).ok, true);
  assert.strictEqual(tw.branchId, 'pa_crit');

  // Stat upgrade scales crit chance
  const stBefore = Core.getTowerStats(tw, g.towers, g.mapId);
  assert.strictEqual(Core.applyAction(g, 0, { act: 'stat', id: tid, statIdx: 0 }).ok, true);
  const stAfter = Core.getTowerStats(tw, g.towers, g.mapId);
  assert(stAfter.critChance > stBefore.critChance, 'critChance should increase');
});

test('Sell refunds exactly 70% of total invested gold', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 123 });
  g.players[0].gold = 400;
  const r = Core.applyAction(g, 0, { act: 'build', col: 1, row: 1, type: 'catapult' });
  Core.applyAction(g, 0, { act: 'upgrade', id: r.towerId });
  const tw = g.towers[0];
  const invested = tw.invested;
  const goldBefore = g.players[0].gold;
  const s = Core.applyAction(g, 0, { act: 'sell', id: r.towerId });
  assert.strictEqual(s.ok, true);
  assert.strictEqual(s.refund, Math.floor(invested * 0.70));
  assert.strictEqual(g.players[0].gold, goldBefore + s.refund);
  assert.strictEqual(g.towers.length, 0);
});

test('Cross-border aura buffs partner towers across seam on Общий круг', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'coop', seed: 55 });
  g.players[0].gold = 500;
  g.players[1].gold = 500;
  // Player 0 builds sniper on top-inner row; Player 1 builds aura on bottom-inner row
  const s0 = Core.applyAction(g, 0, { act: 'build', col: 1, row: 0, type: 'sniper' });
  const tw0 = g.towers.find(t => t.id === s0.towerId);
  const stUnbuffed = Core.getTowerStats(tw0, g.towers, g.mapId);

  Core.applyAction(g, 1, { act: 'build', col: 1, row: 2, type: 'aura' });
  const stBuffed = Core.getTowerStats(tw0, g.towers, g.mapId);
  assert.strictEqual(stBuffed.buffed, true, 'partner aura must reach across seam');
  assert(stBuffed.dmg > stUnbuffed.dmg, 'aura should increase dmg');
  assert(stBuffed.cd < stUnbuffed.cd, 'aura should decrease cd');
});

test('Share gold transfers 50g from host to guest in co-op', () => {
  const g = Core.newGame({ mapId: 'eight', mode: 'coop', seed: 99 });
  assert.strictEqual(g.players[0].gold, 120);
  assert.strictEqual(g.players[1].gold, 120);
  const r = Core.applyAction(g, 0, { act: 'share', amount: 50 });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(g.players[0].gold, 70);
  assert.strictEqual(g.players[1].gold, 170);
});

test('Last-hit grants bounty only to killer owner', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'coop', seed: 11 });
  g.wave = 1;
  Core.spawnCreep(g, 'normal');
  const c = g.creeps[0];
  const g0 = g.players[0].gold, g1 = g.players[1].gold;
  const bounty = c.bounty;
  Core.dealDamage(g, c, 9999, 'phys', 1, {});
  assert.strictEqual(g.players[0].gold, g0);
  assert.strictEqual(g.players[1].gold, g1 + bounty);
  assert.strictEqual(g.players[1].kills, 1);
});

test('Shielded creeps absorb 1 layer per hit, Matryoshka splits, Boss weighs 10', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 22 });
  g.wave = 1;
  Core.spawnCreep(g, 'shielded');
  const sh = g.creeps[0];
  assert.strictEqual(sh.shields, 4);
  Core.dealDamage(g, sh, 9999, 'phys', 0, {});
  assert.strictEqual(sh.shields, 3, 'huge hit should only strip 1 shield layer');
  assert(sh.hp > 0);

  // Matryoshka splits into 2 swarm creeps
  Core.spawnCreep(g, 'matryoshka');
  const mt = g.creeps.find(c => c.type === 'matryoshka');
  const beforeCnt = g.creeps.length;
  Core.dealDamage(g, mt, 9999, 'magic', 0, {});
  assert.strictEqual(g.creeps.length, beforeCnt - 1 + 2, 'matryoshka should split into 2');

  // Boss weight = 10
  Core.spawnCreep(g, 'boss');
  assert(Core.creepWeight(g) >= 10);
});

test('Game ends when creep weight reaches limit (80)', () => {
  const g = Core.newGame({ mapId: 'eight', mode: 'solo', seed: 33 });
  g.wave = 1;
  for (let i = 0; i < 8; i++) Core.spawnCreep(g, 'boss');
  assert.strictEqual(Core.creepWeight(g), 80);
  Core.step(g, 0.05);
  assert.strictEqual(g.over, true);
  assert.strictEqual(g.overReason, 'limit');
});

test('Simulation runs 30s cleanly on both maps without NaN or exceptions', () => {
  for (const mapId of ['circle', 'eight']) {
    const g = Core.newGame({ mapId, mode: 'coop', seed: 444 });
    g.players[0].gold = 600;
    g.players[1].gold = 600;
    Core.applyAction(g, 0, { act: 'build', col: 0, row: 0, type: 'sniper' });
    Core.applyAction(g, 0, { act: 'build', col: 1, row: 0, type: 'magic' });
    Core.applyAction(g, 1, { act: 'build', col: 2, row: 1, type: 'catapult' });
    Core.applyAction(g, 1, { act: 'build', col: 3, row: 1, type: 'control' });
    for (let i = 0; i < 600; i++) Core.step(g, 0.05);
    assert(Number.isFinite(g.time) && g.wave >= 1);
    const snap = Core.exportSnapshot(g);
    assert(snap && Array.isArray(snap.creeps) && Array.isArray(snap.towers));
  }
});

test('Custom creepLimit triggers gameover and clamps out-of-range values', () => {
  assert.strictEqual(Core.clampCreepLimit(undefined), 80);
  assert.strictEqual(Core.clampCreepLimit(5), 20);
  assert.strictEqual(Core.clampCreepLimit(999), 500);
  assert.strictEqual(Core.clampCreepLimit(45.4), 45);

  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 101, creepLimit: 30 });
  assert.strictEqual(g.creepLimit, 30);
  g.wave = 1;
  for (let i = 0; i < 3; i++) Core.spawnCreep(g, 'boss');
  assert.strictEqual(Core.creepWeight(g), 30);
  Core.step(g, 0.05);
  assert.strictEqual(g.over, true);
  assert.strictEqual(g.overReason, 'limit');
});

test('Snapshot preserves creepLimit, filters incremental events, and predictGuest advances smoothly', () => {
  const host = Core.newGame({ mapId: 'eight', mode: 'coop', seed: 202, creepLimit: 60 });
  host.wave = 1;
  Core.spawnCreep(host, 'normal');
  Core.step(host, 0.05);
  const firstEvSeq = host.evSeq;
  const snap1 = Core.exportSnapshot(host, 0);
  assert.strictEqual(snap1.creepLimit, 60);
  assert(snap1.creeps.length === 1 && snap1.creeps[0].effSpd > 0 && Number.isFinite(snap1.creeps[0].dist));

  const guest = Core.newGame({ mapId: 'eight', mode: 'coop', seed: 202, creepLimit: 80 });
  Core.applySnapshot(guest, snap1);
  assert.strictEqual(guest.creepLimit, 60);
  const beforeDist = guest.creeps[0].dist;
  const beforeX = guest.creeps[0].rx;
  const beforeY = guest.creeps[0].ry;

  Core.predictGuest(guest, 0.032);
  Core.predictGuest(guest, 0.032);
  const c = guest.creeps[0];
  assert(Number.isFinite(c.dist) && c.dist > beforeDist, 'dist should advance');
  assert(Number.isFinite(c.x) && Number.isFinite(c.y));
  assert(Number.isFinite(c.rx) && Number.isFinite(c.ry));
  assert(Math.hypot(c.rx - beforeX, c.ry - beforeY) > 0.01, 'visual position should smoothly move');

  // Incremental event filter excludes already-sent events
  const snap2 = Core.exportSnapshot(host, firstEvSeq);
  assert(snap2.events.every(e => e.id > firstEvSeq), 'incremental snapshot must only include newer events');
  Core.applySnapshot(guest, snap2);
  assert(Number.isFinite(guest.creeps[0].rx) && Number.isFinite(guest.creeps[0].ry));
});

test('Lion (Подкоп) cannot perma-stun even with max upgrades, Octarine aura, and 3 towers', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 303, creepLimit: 200 });
  g.players[0].gold = 99999;
  for (let col = 0; col < 3; col++) {
    const r = Core.applyAction(g, 0, { act: 'build', col, row: 0, type: 'control' });
    Core.applyAction(g, 0, { act: 'upgrade', id: r.towerId });
    Core.applyAction(g, 0, { act: 'upgrade', id: r.towerId });
    Core.applyAction(g, 0, { act: 'branch', id: r.towerId, branchId: 'lion' });
    g.towers[g.towers.length - 1].stats = [15, 15, 15];
  }
  const a = Core.applyAction(g, 0, { act: 'build', col: 1, row: 1, type: 'aura' });
  Core.applyAction(g, 0, { act: 'upgrade', id: a.towerId });
  Core.applyAction(g, 0, { act: 'upgrade', id: a.towerId });
  Core.applyAction(g, 0, { act: 'branch', id: a.towerId, branchId: 'octarine' });
  g.towers[g.towers.length - 1].stats = [15, 15, 15];

  const st = Core.getTowerStats(g.towers[0], g.towers, g.mapId);
  assert(st.stunDur <= 1.35, `stunDur too high: ${st.stunDur}`);
  assert(st.cd >= 3.0, `lion cd too low: ${st.cd}`);

  g.wave = 1;
  g.waveTimer = 999;
  Core.spawnCreep(g, 'normal', 200, 1000);
  const c = g.creeps[0];
  for (let i = 0; i < 200; i++) Core.step(g, 0.05); // 10 seconds
  assert(c.traveled > 35, `creep got perma-stunned! traveled=${c.traveled}`);
  assert(c.hp < c.maxHp, 'lion should deal damage');
});

test('Enigma (Дыра) caps duration/CD and grants hold immunity after 2s', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 404, creepLimit: 200 });
  g.players[0].gold = 99999;
  const r = Core.applyAction(g, 0, { act: 'build', col: 1, row: 0, type: 'control' });
  Core.applyAction(g, 0, { act: 'upgrade', id: r.towerId });
  Core.applyAction(g, 0, { act: 'upgrade', id: r.towerId });
  Core.applyAction(g, 0, { act: 'branch', id: r.towerId, branchId: 'enigma' });
  g.towers[0].stats = [15, 15, 15];

  const a = Core.applyAction(g, 0, { act: 'build', col: 1, row: 1, type: 'aura' });
  Core.applyAction(g, 0, { act: 'upgrade', id: a.towerId });
  Core.applyAction(g, 0, { act: 'upgrade', id: a.towerId });
  Core.applyAction(g, 0, { act: 'branch', id: a.towerId, branchId: 'octarine' });
  g.towers[1].stats = [15, 15, 15];

  const st = Core.getTowerStats(g.towers[0], g.towers, g.mapId);
  assert(st.vortexDur <= 2.0, `vortexDur too high: ${st.vortexDur}`);
  assert(st.cd >= 5.0, `enigma cd too low: ${st.cd}`);

  g.wave = 1;
  g.waveTimer = 999;
  Core.spawnCreep(g, 'normal', 100, 1000);
  const c = g.creeps[0];
  g.zones.push({ kind: 'vortex', x: c.x, y: c.y, r: 90, dps: 1, t: 0, dur: 10, owner: 0 });
  let sawImm = false;
  for (let i = 0; i < 100; i++) {
    Core.step(g, 0.05);
    if (c.holdImmT > 0) sawImm = true;
  }
  assert(sawImm, 'creep must gain holdImmT after being held for 2s');
  assert(c.traveled > 20, `creep must keep moving during hold immunity, traveled=${c.traveled}`);
});

test('Late-wave HP stays killable and Team-DPS soft cap prevents unkillable walls without sell exploit', () => {
  const hp25 = Core.waveBaseHp(25);
  const hp35 = Core.waveBaseHp(35);
  assert(hp25 < 1800, `wave 25 raw HP too high: ${hp25}`);
  assert(hp35 < 3000, `wave 35 raw HP too high: ${hp35}`);

  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 505 });
  g.players[0].gold = 9999;
  const s = Core.applyAction(g, 0, { act: 'build', col: 0, row: 0, type: 'sniper' });
  const dps = Core.estimateTeamDps(g);
  assert(dps > 0);
  const effLow = Core.effectiveWaveBaseHp(g, 25);
  assert(effLow < hp25, 'low-DPS team should get softened HP');
  assert(effLow >= Math.round(hp25 * 0.45), 'soft cap must respect 45% floor');

  // Selling towers cannot lower HP below the peakTeamDps anchor
  g.peakTeamDps = 400;
  Core.applyAction(g, 0, { act: 'sell', id: s.towerId });
  const r2 = Core.applyAction(g, 0, { act: 'build', col: 0, row: 0, type: 'sniper' });
  const effAfterSell = Core.effectiveWaveBaseHp(g, 25);
  assert(effAfterSell > effLow, `selling should not shrink HP below peak anchor: ${effAfterSell} vs ${effLow}`);
  assert(r2.ok);
});

test('Solo mode allows building across both grids while Co-op keeps grids separate', () => {
  for (const mapId of ['circle', 'eight']) {
    const g = Core.newGame({ mapId, mode: 'solo', seed: 606 });
    g.players[0].gold = 500;
    const b0 = Core.applyAction(g, 0, { act: 'build', gridIdx: 0, col: 0, row: 0, type: 'sniper' });
    const b1 = Core.applyAction(g, 0, { act: 'build', gridIdx: 1, col: 1, row: 0, type: 'magic' });
    assert.strictEqual(b0.ok, true);
    assert.strictEqual(b1.ok, true);
    const tTop = Core.towerAt(g, 1, 1, 0);
    assert(tTop && tTop.owner === 0 && tTop.gridIdx === 1, 'top-grid tower must be owned by player 0 in solo');
    assert.strictEqual(Core.applyAction(g, 0, { act: 'upgrade', id: tTop.id }).ok, true);
    assert.strictEqual(Core.applyAction(g, 0, { act: 'sell', id: tTop.id }).ok, true);
  }

  // Co-op ignores gridIdx=1 for player 0 and builds on own grid 0
  const coop = Core.newGame({ mapId: 'circle', mode: 'coop', seed: 607 });
  coop.players[0].gold = 300;
  const r = Core.applyAction(coop, 0, { act: 'build', gridIdx: 1, col: 2, row: 1, type: 'sniper' });
  assert.strictEqual(r.ok, true);
  const placed = coop.towers[0];
  assert.strictEqual(placed.gridIdx, 0, 'co-op player 0 cannot build on partner grid');
  assert.strictEqual(placed.owner, 0);
});

console.log(`\nALL ${passed} TESTS PASSED!`);
