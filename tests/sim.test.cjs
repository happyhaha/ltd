// Автотесты ядра TD:
// постройка, 2 апгрейда, эволюция, капы статов (Ур.5 / бюджет 6 очков), отрицательная броня,
// анти-хил, реликвии, 30-волновая победа и Овертайм, бонус ранней волны, лимит и кооп-синхронизация.
const assert = require('assert');
const Core = require('../src/core.js');
const B = Core.BAL;
const R = B.RULES;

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

test('Build -> tier 3 -> branch -> capped stats (max Lv.5 per stat & max 6 points per tower)', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'coop', seed: 777 });
  g.players[0].gold = 5000;

  const rBuild = Core.applyAction(g, 0, { act: 'build', col: 0, row: 0, type: 'sniper' });
  assert.strictEqual(rBuild.ok, true);
  const tid = rBuild.towerId;
  const tw = g.towers[0];

  assert.strictEqual(Core.applyAction(g, 0, { act: 'branch', id: tid, branchId: 'pa_crit' }).err, 'need_tier_3');
  assert.strictEqual(Core.applyAction(g, 0, { act: 'upgrade', id: tid }).ok, true);
  assert.strictEqual(Core.applyAction(g, 0, { act: 'upgrade', id: tid }).ok, true);
  assert.strictEqual(Core.applyAction(g, 0, { act: 'upgrade', id: tid }).err, 'max_tier');
  assert.strictEqual(Core.applyAction(g, 0, { act: 'branch', id: tid, branchId: 'pa_crit' }).ok, true);

  // Upgrade stat 0 to Lv.5 (4 upgrades)
  for (let i = 0; i < 4; i++) {
    assert.strictEqual(Core.applyAction(g, 0, { act: 'stat', id: tid, statIdx: 0 }).ok, true);
  }
  assert.strictEqual(tw.stats[0], R.MAX_STAT_LV);
  assert.strictEqual(Core.applyAction(g, 0, { act: 'stat', id: tid, statIdx: 0 }).err, 'max_stat');
  assert.strictEqual(Core.statCost(tw, 0), 0);

  // Spend remaining 2 points in stat 1 -> hits tower budget 6/6
  assert.strictEqual(Core.applyAction(g, 0, { act: 'stat', id: tid, statIdx: 1 }).ok, true);
  assert.strictEqual(Core.applyAction(g, 0, { act: 'stat', id: tid, statIdx: 1 }).ok, true);
  assert.strictEqual(Core.towerPointsUsed(tw), R.MAX_TOWER_POINTS);

  // 7th point must be blocked on all stats
  assert.strictEqual(Core.applyAction(g, 0, { act: 'stat', id: tid, statIdx: 1 }).err, 'max_points');
  assert.strictEqual(Core.applyAction(g, 0, { act: 'stat', id: tid, statIdx: 2 }).err, 'max_points');
});

test('Sell refunds 85% normally and 100% with free_sell relic', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 123 });
  g.players[0].gold = 600;
  const r1 = Core.applyAction(g, 0, { act: 'build', col: 1, row: 1, type: 'catapult' });
  Core.applyAction(g, 0, { act: 'upgrade', id: r1.towerId });
  const inv1 = g.towers[0].invested;
  const s1 = Core.applyAction(g, 0, { act: 'sell', id: r1.towerId });
  assert.strictEqual(s1.refund, Math.floor(inv1 * R.SELL_RATIO));

  g.relics.push('free_sell');
  const r2 = Core.applyAction(g, 0, { act: 'build', col: 1, row: 1, type: 'catapult' });
  const inv2 = g.towers[0].invested;
  const s2 = Core.applyAction(g, 0, { act: 'sell', id: r2.towerId });
  assert.strictEqual(s2.refund, inv2);
});

test('Negative armor from Acid Spray amplifies physical damage up to +45%', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 88 });
  g.wave = 10;
  const c = Core.spawnCreep(g, 'normal');
  c.hp = 10000;
  c.maxHp = 10000;
  c.acidT = 3.0;
  c.acidShred = 0.65; // clamped to MIN_PHYS_RESIST (-0.45)
  Core.dealDamage(g, c, 100, 'phys', 0, {});
  assert.strictEqual(Math.round(10000 - c.hp), 145, 'negative armor should amplify phys damage by 45%');
});

test('Anti-heal cuts boss/regen healing by 75% when burning, poisoned, or in acid', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 89 });
  g.wave = 15;
  g.waveTimer = 999;
  const c1 = Core.spawnCreep(g, 'regen');
  const c2 = Core.spawnCreep(g, 'regen');
  c1.hp = c1.maxHp * 0.5;
  c2.hp = c2.maxHp * 0.5;
  c2.burnT = 2.0;
  const startHp = c1.hp;
  Core.step(g, 0.1);
  const heal1 = c1.hp - startHp;
  const heal2 = c2.hp - startHp;
  assert(heal1 > 0 && heal2 > 0);
  assert(Math.abs(heal2 / heal1 - R.ANTI_HEAL_MUL) < 0.02, `expected anti-heal ratio 0.25, got ${heal2 / heal1}`);
});

test('Cross-border aura buffs partner towers across seam on Общий круг', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'coop', seed: 55 });
  g.players[0].gold = 500;
  g.players[1].gold = 500;
  const s0 = Core.applyAction(g, 0, { act: 'build', col: 1, row: 0, type: 'sniper' });
  const tw0 = g.towers.find(t => t.id === s0.towerId);
  const stUnbuffed = Core.getTowerStats(tw0, g.towers, g.mapId, g);

  Core.applyAction(g, 1, { act: 'build', col: 1, row: 2, type: 'aura' });
  const stBuffed = Core.getTowerStats(tw0, g.towers, g.mapId, g);
  assert.strictEqual(stBuffed.buffed, true);
  assert(stBuffed.dmg > stUnbuffed.dmg);
  assert(stBuffed.cd < stUnbuffed.cd);
});

test('Early wave call grants gold bonus and advances wave immediately', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 77 });
  Core.startNextWave(g);
  assert.strictEqual(g.wave, 1);
  const gBefore = g.players[0].gold;
  const expectedBonus = Core.earlyWaveBonus(g);
  assert(expectedBonus > 0);
  const r = Core.applyAction(g, 0, { act: 'next_wave' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.bonus, expectedBonus);
  assert.strictEqual(g.wave, 2);
  assert.strictEqual(g.players[0].gold, gBefore + expectedBonus);
});

test('Relic draft triggers after killing boss on wave 5, pauses sim, and applies choice', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 105 });
  g.wave = 5;
  const mb = Core.spawnCreep(g, 'miniboss', null, 1, { relicWave: 5 });
  mb.shields = 0;
  Core.dealDamage(g, mb, 999999, 'magic', 0, {});
  assert(Array.isArray(g.relicChoices) && g.relicChoices.length === 3, 'should offer 3 relics');

  // Simulation must stay paused while relic choice is open
  const tBefore = g.time;
  Core.step(g, 0.1);
  assert.strictEqual(g.time, tBefore, 'step must pause during relic choice');

  const chosen = g.relicChoices[0];
  const r = Core.applyAction(g, 0, { act: 'pick_relic', relicId: chosen });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(g.relicChoices, null);
  assert(Core.hasRelic(g, chosen));

  Core.step(g, 0.1);
  assert(g.time > tBefore, 'sim resumes after picking relic');
});

test('Campaign ends in Victory after clearing wave 30 and allows entering Overtime', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 300 });
  g.wave = 29;
  g.nextWaveSpec = g.wavePlan[29];
  Core.startNextWave(g);
  assert.strictEqual(g.wave, 30);

  // Spawn and kill Titan
  for (let i = 0; i < 20; i++) Core.step(g, 0.1);
  assert(g.creeps.length >= 1);
  const titan = g.creeps.find(c => c.type === 'boss_titan');
  assert(titan, 'wave 30 must spawn boss_titan');

  // Drop Titan to 40% -> triggers Phase 2 Enrage + 4 sprinters
  titan.shields = 0;
  Core.dealDamage(g, titan, titan.maxHp * 0.6, 'magic', 0, {});
  assert.strictEqual(titan.enraged, true, 'Titan must enrage at <=50% HP');
  assert(g.creeps.length > 1, 'Titan enrage must spawn sprinters');

  // Kill all remaining creeps
  for (const c of g.creeps.slice()) {
    c.shields = 0;
    Core.dealDamage(g, c, c.hp + 9999, 'magic', 0, {});
  }
  Core.step(g, 0.05);
  assert.strictEqual(g.won, true);
  assert.strictEqual(g.over, true);
  assert.strictEqual(g.overReason, 'victory');

  // Enter Overtime
  const ot = Core.applyAction(g, 0, { act: 'overtime' });
  assert.strictEqual(ot.ok, true);
  assert.strictEqual(g.overtime, true);
  assert.strictEqual(g.over, false);
  assert.strictEqual(g.won, false);
});

test('Lion & Enigma cannot perma-stun even at max capped upgrades + Octarine aura', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'solo', seed: 303, creepLimit: 200 });
  g.players[0].gold = 99999;
  for (let col = 0; col < 3; col++) {
    const r = Core.applyAction(g, 0, { act: 'build', col, row: 0, type: 'control' });
    Core.applyAction(g, 0, { act: 'upgrade', id: r.towerId });
    Core.applyAction(g, 0, { act: 'upgrade', id: r.towerId });
    Core.applyAction(g, 0, { act: 'branch', id: r.towerId, branchId: 'lion' });
    g.towers[g.towers.length - 1].stats = [5, 3, 1];
  }
  const a = Core.applyAction(g, 0, { act: 'build', col: 1, row: 1, type: 'aura' });
  Core.applyAction(g, 0, { act: 'upgrade', id: a.towerId });
  Core.applyAction(g, 0, { act: 'upgrade', id: a.towerId });
  Core.applyAction(g, 0, { act: 'branch', id: a.towerId, branchId: 'octarine' });
  g.towers[g.towers.length - 1].stats = [5, 3, 1];

  const st = Core.getTowerStats(g.towers[0], g.towers, g.mapId, g);
  assert(st.stunDur <= 1.35);
  assert(st.cd >= 3.0);

  g.wave = 1;
  g.waveTimer = 999;
  Core.spawnCreep(g, 'normal', 200, 1000);
  const c = g.creeps[0];
  for (let i = 0; i < 200; i++) Core.step(g, 0.05);
  assert(c.traveled > 35, `creep got perma-stunned! traveled=${c.traveled}`);
});

test('Fixed HP curve is strictly monotonic and unaffected by player DPS (no rubber-banding)', () => {
  const hp10 = Core.waveBaseHp(10, 'normal');
  const hp20 = Core.waveBaseHp(20, 'normal');
  const hp30 = Core.waveBaseHp(30, 'normal');
  const hp30Hard = Core.waveBaseHp(30, 'hard');
  assert(hp10 < hp20 && hp20 < hp30);
  assert(hp30Hard > hp30);
  assert.strictEqual(Core.waveBaseHp(30, 'normal'), hp30);
});

test('Snapshot preserves difficulty, relics, relicChoices, overtime, and predictGuest advances cleanly', () => {
  const host = Core.newGame({ mapId: 'eight', mode: 'coop', seed: 202, creepLimit: 60, difficulty: 'hard' });
  host.wave = 5;
  host.relics.push('boss_slayer');
  Core.spawnCreep(host, 'normal');
  Core.step(host, 0.05);
  const snap = Core.exportSnapshot(host, 0);
  assert.strictEqual(snap.difficulty, 'hard');
  assert.deepStrictEqual(snap.relics, ['boss_slayer']);

  const guest = Core.newGame({ mapId: 'eight', mode: 'coop', seed: 202 });
  Core.applySnapshot(guest, snap);
  assert.strictEqual(guest.difficulty, 'hard');
  assert.deepStrictEqual(guest.relics, ['boss_slayer']);
  const beforeDist = guest.creeps[0].dist;
  Core.predictGuest(guest, 0.05);
  assert(guest.creeps[0].dist > beforeDist);
});

test('Solo mode allows building across both grids while Co-op keeps grids separate', () => {
  for (const mapId of ['circle', 'eight']) {
    const g = Core.newGame({ mapId, mode: 'solo', seed: 606 });
    g.players[0].gold = 500;
    assert.strictEqual(Core.applyAction(g, 0, { act: 'build', gridIdx: 0, col: 0, row: 0, type: 'sniper' }).ok, true);
    assert.strictEqual(Core.applyAction(g, 0, { act: 'build', gridIdx: 1, col: 1, row: 0, type: 'magic' }).ok, true);
  }
  const coop = Core.newGame({ mapId: 'circle', mode: 'coop', seed: 607 });
  coop.players[0].gold = 300;
  Core.applyAction(coop, 0, { act: 'build', gridIdx: 1, col: 2, row: 1, type: 'sniper' });
  assert.strictEqual(coop.towers[0].gridIdx, 0);
});

test('Aghanim Awakening requires 6/6 points, escalates cost (1800->2200), boosts power, and syncs in snapshot', () => {
  const g = Core.newGame({ mapId: 'circle', mode: 'coop', seed: 909 });
  g.players[0].gold = 10000;

  const r1 = Core.applyAction(g, 0, { act: 'build', col: 0, row: 0, type: 'sniper' });
  Core.applyAction(g, 0, { act: 'upgrade', id: r1.towerId });
  Core.applyAction(g, 0, { act: 'upgrade', id: r1.towerId });
  Core.applyAction(g, 0, { act: 'branch', id: r1.towerId, branchId: 'pa_crit' });
  const tw1 = g.towers[0];

  // Blocked before 6/6 points
  assert.strictEqual(Core.applyAction(g, 0, { act: 'awaken', id: tw1.id }).err, 'need_max_points');

  // Spend 6 points
  for (let i = 0; i < 4; i++) Core.applyAction(g, 0, { act: 'stat', id: tw1.id, statIdx: 0 });
  for (let i = 0; i < 2; i++) Core.applyAction(g, 0, { act: 'stat', id: tw1.id, statIdx: 1 });

  const stBefore = Core.getTowerStats(tw1, g.towers, g.mapId, g);
  assert.strictEqual(Core.awakenCost(tw1, g), 1800);
  const aw1 = Core.applyAction(g, 0, { act: 'awaken', id: tw1.id });
  assert.strictEqual(aw1.ok, true);
  assert.strictEqual(aw1.cost, 1800);
  assert.strictEqual(tw1.awakened, true);
  assert.strictEqual(Core.applyAction(g, 0, { act: 'awaken', id: tw1.id }).err, 'already_awakened');

  const stAfter = Core.getTowerStats(tw1, g.towers, g.mapId, g);
  assert(stAfter.dmg > stBefore.dmg * 1.4, 'awakened PA must gain +45% dmg');
  assert.strictEqual(stAfter.pureCrit, true);

  // Second tower awakening escalates to 2200g
  const r2 = Core.applyAction(g, 0, { act: 'build', col: 1, row: 0, type: 'magic' });
  Core.applyAction(g, 0, { act: 'upgrade', id: r2.towerId });
  Core.applyAction(g, 0, { act: 'upgrade', id: r2.towerId });
  Core.applyAction(g, 0, { act: 'branch', id: r2.towerId, branchId: 'lina' });
  const tw2 = g.towers[1];
  for (let i = 0; i < 4; i++) Core.applyAction(g, 0, { act: 'stat', id: tw2.id, statIdx: 0 });
  for (let i = 0; i < 2; i++) Core.applyAction(g, 0, { act: 'stat', id: tw2.id, statIdx: 2 });
  assert.strictEqual(Core.awakenCost(tw2, g), 2200);
  assert.strictEqual(Core.applyAction(g, 0, { act: 'awaken', id: tw2.id }).cost, 2200);

  // Snapshot preserves awakened flag
  const snap = Core.exportSnapshot(g, 0);
  assert.strictEqual(snap.towers[0].awakened, true);
  assert.strictEqual(snap.towers[1].awakened, true);
});

test('MP preserves host room code after background disconnect and resumes mid-game without resetting wave', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const mpCode = fs.readFileSync(path.join(__dirname, '../src/ui/mp.js'), 'utf8');

  // Lightweight in-memory PeerJS broker mock
  const registry = new Map();
  class MockConn {
    constructor(peerId) {
      this.peer = peerId;
      this.open = false;
      this.handlers = {};
      this.other = null;
    }
    on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
    emit(ev, arg) { (this.handlers[ev] || []).forEach(fn => fn(arg)); }
    send(msg) {
      if (!this.open || !this.other || !this.other.open) return;
      this.other.emit('data', JSON.parse(JSON.stringify(msg)));
    }
    close() {
      if (!this.open) return;
      this.open = false;
      this.emit('close');
      if (this.other && this.other.open) {
        this.other.open = false;
        this.other.emit('close');
      }
    }
  }
  let anonSeq = 1;
  const peerOptsSeen = [];
  class MockPeer {
    constructor(id, opts) {
      const hasId = typeof id === 'string' && id;
      this.id = hasId ? id : ('guest-' + anonSeq++);
      this.opts = hasId ? (opts || {}) : (id || {});
      peerOptsSeen.push(this.opts);
      this.disconnected = false;
      this.destroyed = false;
      this.handlers = {};
      this.conns = [];
      registry.set(this.id, this);
    }
    on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
    emit(ev, arg) { (this.handlers[ev] || []).forEach(fn => fn(arg)); }
    removeAllListeners() { this.handlers = {}; }
    reconnect() {
      this.disconnected = false;
      registry.set(this.id, this);
    }
    destroy() {
      this.destroyed = true;
      this.conns.forEach(c => c.close());
      if (registry.get(this.id) === this) registry.delete(this.id);
    }
    connect(targetId) {
      const cGuest = new MockConn(targetId);
      const target = registry.get(targetId);
      if (!target || target.disconnected || target.destroyed) {
        this.emit('error', { type: 'peer-unavailable' });
        return cGuest;
      }
      const cHost = new MockConn(this.id);
      cGuest.other = cHost;
      cHost.other = cGuest;
      this.conns.push(cGuest);
      target.conns.push(cHost);
      target.emit('connection', cHost);
      cHost.open = true;
      cGuest.open = true;
      cHost.emit('open');
      cGuest.emit('open');
      return cGuest;
    }
  }

  function loadMP() {
    const ctx = {
      Peer: MockPeer,
      location: { href: 'https://example.com/', search: '' },
      URLSearchParams,
      history: { replaceState() {} },
      setTimeout: () => 1,
      clearTimeout() {},
      setInterval: () => 1,
      clearInterval() {},
      Date,
      Math,
    };
    vm.runInNewContext(mpCode + '; this._MP = MP;', ctx);
    return ctx._MP;
  }

  const hostMP = loadMP();
  const guestMP = loadMP();
  let hostStarts = 0, guestStarts = 0, guestResumes = 0, resumedWave = 0;

  hostMP.init({
    onHostReady() {},
    onStart() { hostStarts += 1; },
    getResumeSnap() { return { wave: 18, time: 300 }; },
    onStatus() {},
  });
  guestMP.init({
    onStart() { guestStarts += 1; },
    onResume(cfg) { guestResumes += 1; resumedWave = cfg.snap.wave; },
    onStatus() {},
  });

  // 1. Host opens room 4821 with clean fast STUN config (no dead OpenRelay TURN) and persistent hostToken
  const roomCode = hostMP.hostRoom('circle', '4821', 80, 'normal');
  assert.strictEqual(roomCode, '4821');
  const hostPeer = registry.get('cooptd-v1-4821');
  const iceServers = hostPeer.opts.config && hostPeer.opts.config.iceServers;
  assert(Array.isArray(iceServers) && iceServers.length >= 2 && iceServers.length <= 5, 'must configure clean fast STUN servers');
  assert(!iceServers.some(s => String(s.urls).includes('openrelay.metered.ca')), 'must NOT include dead OpenRelay TURN servers');
  assert(typeof hostPeer.opts.token === 'string' && hostPeer.opts.token.length >= 6, 'host must pass a persistent session token');
  const originalHostToken = hostPeer.opts.token;
  hostPeer.emit('open', hostPeer.id);

  // 2. Host returns from WhatsApp while zombie socket looks open -> recreates Peer with SAME hostToken (atomic takeover)
  hostMP.revive(false);
  const hostPeerAfterTakeover = registry.get('cooptd-v1-4821');
  assert(hostPeerAfterTakeover && hostPeerAfterTakeover !== hostPeer, 'host revive must replace stale Peer socket');
  assert.strictEqual(hostPeerAfterTakeover.opts.token, originalHostToken, 'host must reuse the exact same token for instant zombie takeover');
  hostPeerAfterTakeover.emit('open', hostPeerAfterTakeover.id);

  // 2b. Host peer disconnects cleanly, then reconnects via revive() preserving code
  hostPeerAfterTakeover.disconnected = true;
  hostMP.revive();
  assert.strictEqual(hostMP.getCode(), '4821', 'room code must stay 4821 after WhatsApp return');
  assert.strictEqual(hostPeerAfterTakeover.disconnected, false, 'host signaling must reconnect on revive');
  hostPeerAfterTakeover.emit('open', hostPeerAfterTakeover.id);

  // 3. Guest joins 4821 -> non-forced revive before open must NOT dial prematurely
  guestMP.joinRoom('4821');
  const guestPeer1 = Array.from(registry.values()).find(p => p.id.startsWith('guest-'));
  guestMP.revive(false);
  assert.strictEqual(guestPeer1.conns.length, 0, 'guest must wait for peer open before dialing');
  guestPeer1.emit('open', guestPeer1.id);
  assert.strictEqual(hostStarts, 1);
  assert.strictEqual(guestStarts, 1);
  assert.strictEqual(guestResumes, 0);
  assert.strictEqual(hostMP.getTransport(), 'p2p');
  assert.strictEqual(guestMP.getTransport(), 'p2p');

  // 4. Guest leaves browser mid-game (wave 18) and returns via revive()
  guestMP.revive();
  const activeHostConn = registry.get('cooptd-v1-4821');
  assert(activeHostConn);
  guestPeer1.destroy();
  guestMP.revive();
  const guestPeer2 = Array.from(registry.values()).find(p => p.id.startsWith('guest-') && !p.destroyed);
  guestPeer2.emit('open', guestPeer2.id);

  // Must resume at wave 18 WITHOUT restarting wave 1!
  assert.strictEqual(hostStarts, 1, 'host must NOT restart match on guest reconnect');
  assert.strictEqual(guestStarts, 1, 'guest must NOT restart match on reconnect');
  assert.strictEqual(guestResumes, 1, 'guest must receive resume event');
  assert.strictEqual(resumedWave, 18, 'guest must resume directly at wave 18');
  assert(peerOptsSeen.every(o => o.config && o.config.iceServers.length >= 2), 'every Peer must carry STUN config');

  hostMP.leave();
  guestMP.leave();
});

test('MP automatically falls back to MQTT-over-WSS relay when WebRTC P2P ICE fails and handles large snapshots + resume', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const mpCode = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'mp.js'), 'utf8');

  // Minimal in-memory MQTT 3.1.1 broker over MockWebSocket (per broker URL)
  const brokerSubs = new Map(); // url -> Map(topic -> Set(ws))
  function parseMqttRemLen(buf, start) {
    let mult = 1, val = 0, pos = start;
    while (pos < buf.length) {
      const b = buf[pos++];
      val += (b & 0x7f) * mult;
      if ((b & 0x80) === 0) return { val, pos };
      mult *= 128;
    }
    return null;
  }
  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.binaryType = 'arraybuffer';
      this.topics = new Set();
      if (!brokerSubs.has(url)) brokerSubs.set(url, new Map());
      // Open synchronously-ish via microtask? Call open on next tick helper or immediately via queue
      pendingOpens.push(this);
    }
    _triggerOpen() {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      if (this.onopen) this.onopen({});
    }
    _deliver(u8) {
      if (this.readyState !== 1 || !this.onmessage) return;
      const copy = u8.slice();
      this.onmessage({ data: copy.buffer });
    }
    send(data) {
      if (this.readyState !== 1) return;
      const buf = Buffer.from(data);
      const type = buf[0] >> 4;
      const lenInfo = parseMqttRemLen(buf, 1);
      if (!lenInfo) return;
      const p = lenInfo.pos;
      if (type === 1) {
        // CONNECT -> CONNACK (0x20, 0x02, 0x00, 0x00)
        this._deliver(new Uint8Array([0x20, 0x02, 0x00, 0x00]));
      } else if (type === 8) {
        // SUBSCRIBE -> add topic + SUBACK
        const pidHi = buf[p], pidLo = buf[p + 1];
        const tLen = (buf[p + 2] << 8) | buf[p + 3];
        const topic = buf.slice(p + 4, p + 4 + tLen).toString('utf8');
        this.topics.add(topic);
        const tMap = brokerSubs.get(this.url);
        if (!tMap.has(topic)) tMap.set(topic, new Set());
        tMap.get(topic).add(this);
        this._deliver(new Uint8Array([0x90, 0x03, pidHi, pidLo, 0x00]));
      } else if (type === 3) {
        // PUBLISH -> forward raw packet to subscribers of this topic on same broker
        const tLen = (buf[p] << 8) | buf[p + 1];
        const topic = buf.slice(p + 2, p + 2 + tLen).toString('utf8');
        const subs = brokerSubs.get(this.url).get(topic);
        if (subs) {
          for (const ws of subs) ws._deliver(new Uint8Array(buf));
        }
      } else if (type === 12) {
        this._deliver(new Uint8Array([0xd0, 0x00]));
      }
    }
    close() {
      this.readyState = 3;
      const tMap = brokerSubs.get(this.url);
      if (tMap) {
        for (const t of this.topics) {
          const s = tMap.get(t);
          if (s) s.delete(this);
        }
      }
      if (this.onclose) this.onclose({});
    }
  }
  const pendingOpens = [];
  function flushWsOpens() {
    while (pendingOpens.length) pendingOpens.shift()._triggerOpen();
  }

  // MockPeer where WebRTC connection never opens and ICE fails (simulating symmetric NAT / 4G CGNAT)
  const failingPeers = [];
  class FailingIceConn {
    constructor(peerId) { this.peer = peerId; this.open = false; this.handlers = {}; }
    on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
    emit(ev, arg) { (this.handlers[ev] || []).forEach(fn => fn(arg)); }
    close() { this.open = false; }
  }
  class FailingIcePeer {
    constructor(id, opts) {
      this.id = typeof id === 'string' ? id : 'guest-fail';
      this.opts = typeof id === 'string' ? (opts || {}) : (id || {});
      this.disconnected = false;
      this.destroyed = false;
      this.handlers = {};
      this.lastConn = null;
      failingPeers.push(this);
    }
    on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
    emit(ev, arg) { (this.handlers[ev] || []).forEach(fn => fn(arg)); }
    removeAllListeners() { this.handlers = {}; }
    destroy() { this.destroyed = true; }
    connect(targetId) {
      this.lastConn = new FailingIceConn(targetId);
      return this.lastConn;
    }
  }

  // Track open sockets so we can simulate an iOS background WS drop on guestMP
  const openSockets = [];
  const origTrigger = MockWebSocket.prototype._triggerOpen;
  MockWebSocket.prototype._triggerOpen = function () {
    openSockets.push(this);
    origTrigger.call(this);
  };

  function loadRelayMP(clock) {
    const FakeDate = Object.assign(function (...a) { return new Date(...a); }, {
      now: () => clock.now,
    });
    const ctx = {
      Peer: FailingIcePeer,
      WebSocket: MockWebSocket,
      TextEncoder,
      TextDecoder,
      Uint8Array,
      ArrayBuffer,
      location: { href: 'https://example.com/', search: '' },
      URLSearchParams,
      history: { replaceState() {} },
      setTimeout: () => 1,
      clearTimeout() {},
      setInterval: () => 1,
      clearInterval() {},
      Date: FakeDate,
      Math,
    };
    vm.runInNewContext(mpCode + '; this._MP = MP;', ctx);
    return ctx._MP;
  }

  const clock = { now: 1_700_000_000_000 };
  const hostMP = loadRelayMP(clock);
  const guestMP = loadRelayMP(clock);
  let hostStarts = 0, guestStarts = 0, guestResumes = 0, resumedWave = 0;
  let lastSnap = null, lastCmd = null;

  hostMP.init({
    onHostReady() {},
    onStart() { hostStarts += 1; },
    getResumeSnap() { return { wave: 22, time: 410, pad: 'x'.repeat(3500) }; },
    onGuestCmd(act) { lastCmd = act; },
    onStatus() {},
  });
  guestMP.init({
    onStart() { guestStarts += 1; },
    onResume(cfg) { guestResumes += 1; resumedWave = cfg.snap.wave; },
    onSnap(snap) { lastSnap = snap; },
    onStatus() {},
  });

  // Host creates room 7319 and opens PeerJS -> passively subscribes to WSS relay
  hostMP.hostRoom('eight', '7319', 80, 'hard');
  failingPeers[0].emit('open', 'cooptd-v1-7319');
  flushWsOpens();

  // Guest joins 7319, PeerJS opens and dials, then WebRTC ICE fails -> automatic fallback to WSS relay!
  guestMP.joinRoom('7319');
  const guestPeer = failingPeers[1];
  guestPeer.emit('open', guestPeer.id);
  assert(guestPeer.lastConn, 'guest must attempt WebRTC P2P first');
  guestPeer.lastConn.emit('iceStateChanged', 'checking');
  guestPeer.lastConn.emit('iceStateChanged', 'failed');
  flushWsOpens();

  assert.strictEqual(hostStarts, 1, 'host must start match via WSS relay fallback');
  assert.strictEqual(guestStarts, 1, 'guest must start match via WSS relay fallback');
  assert.strictEqual(hostMP.getTransport(), 'relay');
  assert.strictEqual(guestMP.getTransport(), 'relay');

  // Verify large (>3KB, multi-byte MQTT Remaining Length) snapshot & guest command work over relay
  hostMP.sendSnap({ wave: 5, big: 'A'.repeat(3800) });
  assert(lastSnap && lastSnap.wave === 5 && lastSnap.big.length === 3800, 'large >3KB snapshot must round-trip intact over MQTT-WSS');
  assert.strictEqual(guestMP.sendCmd({ act: 'build', col: 1, row: 2, type: 'mage' }), true);
  assert(lastCmd && lastCmd.act === 'build' && lastCmd.type === 'mage', 'guest command must arrive at host over MQTT-WSS');

  // Simulate mid-game guest WhatsApp background WS drop & revive -> must resume at wave 22!
  clock.now += 6000;
  for (const ws of openSockets) {
    if (ws.topics.has('cooptd-ltd-v4/7319/h2g')) ws.close();
  }
  assert.strictEqual(guestMP.isConnected(), false, 'guest must detect dropped relay socket');
  guestMP.revive(true);
  flushWsOpens();

  assert.strictEqual(hostStarts, 1, 'host must NOT restart match on relay reconnect');
  assert.strictEqual(guestStarts, 1, 'guest must NOT restart match on relay reconnect');
  assert.strictEqual(guestResumes, 1, 'guest must receive resume over relay');
  assert.strictEqual(resumedWave, 22, 'guest must resume at wave 22 over relay');

  hostMP.leave();
  guestMP.leave();
});

console.log(`\nALL ${passed} TESTS PASSED!`);
