// Застава — ядро игры 1×1 в духе lane tower defense (без графики). Работает в браузере и в Node.
// Внутренние имена исторические: shops = башни, buyers = враги, desire = здоровье, wallet = награда,
// council/trust = Король и его здоровье, intrigues = наёмники, influence = кристаллы, conn = шахты.
const Core = (function () {
  'use strict';
  const EPS = 1e-9;

  const { ARMOR, ATTACK, BAL } = typeof Balance !== 'undefined' ? Balance : require('./data/balance.js');
  const TYPES = Object.keys(BAL.shops);
  const INTR = Object.fromEntries(BAL.intrigues.map(i => [i.id, i]));
  const DAYS = BAL.waves.days.length;

  // ---------------------------------------------------------------- утилиты
  function rand(g) { // mulberry32, состояние хранится в g.rs (сериализуемо)
    g.rs = (g.rs + 0x6D2B79F5) | 0; let t = g.rs;
    t = Math.imul(t ^ (t >>> 15), 1 | t); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  // Характеристики башни с учётом выбранного улучшения (up: false | 'a' | 'b')
  function stats(type, up) {
    const S = BAL.shops[type];
    return up && S.ups[up] ? Object.assign({ atk: S.atk }, S.ups[up]) : Object.assign({ atk: S.atk }, S.base);
  }
  const cellPos = (col, row) => ({ x: col + 0.5, d: BAL.street.road / 2 + row - 0.5 });
  // множитель урона атаки по броне врага
  const vsArmor = (atk, bt) => ATTACK[atk].vs[BAL.buyers[bt].armor];
  const mult = (bt, shopType) => BAL.shops[shopType].atk ? vsArmor(BAL.shops[shopType].atk, bt) : 0;
  function allCells() {
    const r = [];
    for (let c = 0; c < BAL.street.length; c++) for (const s of [-1, 1]) for (let w = 1; w <= BAL.street.rows; w++) r.push({ col: c, side: s, row: w });
    return r;
  }
  // здоровье врагов растёт всё быстрее: линейно плюс квадрат, чтобы поздние волны догоняли экономику
  // hpMul — общий множитель здоровья всех врагов (0.7 = на 30% слабее)
  const dayScale = d => (BAL.waves.hpMul || 1) * (1 + BAL.waves.desireGrowth * (d - 1) + (BAL.waves.desireQuad || 0) * (d - 1) * (d - 1));
  const walletScale = d => 1 + BAL.waves.walletGrowth * (d - 1);

  // groups: [{type,count,mul,intr}] -> пропорциональное чередование
  function interleave(groups) {
    const total = groups.reduce((a, g) => a + g.count, 0), taken = groups.map(() => 0), out = [];
    for (let k = 0; k < total; k++) {
      let best = -1, bv = Infinity;
      groups.forEach((g, i) => { if (taken[i] < g.count) { const v = (taken[i] + 0.5) / g.count; if (v < bv) { bv = v; best = i; } } });
      out.push(groups[best]); taken[best]++;
    }
    return out;
  }
  function makeBuyers(groups, day, interval, offset, from, k) {
    const ds = dayScale(day) * (k || 1), ws = walletScale(day);
    let t = offset;
    return interleave(groups).map(g => {
      const B = BAL.buyers[g.type], m = g.mul || 1;
      const b = { type: g.type, spawn: t, speed: B.speed, desire: B.desire * ds * m, wallet: B.wallet * ws * m, from, intr: g.intr || null };
      if (B.heal) b.heal = B.heal.hps * ds;
      t += g.type === 'boss' ? BAL.waves.bossInterval : interval;
      return b;
    });
  }
  // Враги волны: обычная волна + наёмники соперника (from = индекс заказчика)
  function dayBuyers(day, incoming, from, margin) {
    const w = BAL.waves.days[day - 1];
    let list = makeBuyers(w.groups.map(([type, count]) => ({ type, count })), day, w.iv || BAL.waves.interval, 0, null, w.k);
    if (incoming && incoming.length) {
      const front = [], back = [];
      for (const id of incoming) for (const [type, count] of INTR[id].groups) {
        const g = { type, count, mul: INTR[id].mul || 1, intr: id };
        if (BAL.buyers[type].tauntPierce) front.push(g); else back.push(g);
      }
      const frontTotal = front.reduce((a, g) => a + g.count, 0);
      if (frontTotal) {
        const frontIv = frontTotal > 4 ? Math.max(0.32, Math.min(BAL.waves.interval, 6 / frontTotal)) : BAL.waves.interval;
        list = list.concat(makeBuyers(front, day, frontIv, 0, from));
      }
      const backTotal = back.reduce((a, g) => a + g.count, 0);
      if (backTotal) {
        const backIv = backTotal > 4 ? Math.max(0.32, Math.min(BAL.waves.interval, 6 / backTotal)) : BAL.waves.interval;
        list = list.concat(makeBuyers(back, day, backIv, 0.6, from));
      }
    }
    list.sort((a, b) => a.spawn - b.spawn || (BAL.buyers[b.type].tauntPierce ? 1 : 0) - (BAL.buyers[a.type].tauntPierce ? 1 : 0));
    list.forEach((b, i) => { b.id = i; if (margin) b.desire *= margin; });
    return list;
  }
  function waveSummary(day) {
    const w = BAL.waves.days[day - 1];
    return { name: w.name || ('Волна ' + day), tag: w.tag || null, iv: w.iv || BAL.waves.interval, k: w.k || 1, groups: w.groups.map(([t, n]) => ({ type: t, count: n, desire: BAL.buyers[t].desire * dayScale(day) * (w.k || 1) })) };
  }

  const FIRE_CD = { crossbow: 0.5, catapult: 1.0, stone: 0.7, mage: 0.6, frost: 0.6 };
  const PROJ_SPEED = { crossbow: 16, catapult: 8.5, mage: 11, frost: 12 };
  const PROJ_DUR = { crossbow: [0.10, 0.25], catapult: [0.20, 0.45], mage: [0.15, 0.30], frost: [0.15, 0.25] };

  // ---------------------------------------------------------------- симуляция поля
  // Башня бьёт врага, который ближе всех к выходу и в зоне её дальности, и держит его,
  // пока он не погибнет или не выйдет из зоны. Урон = rate × множитель атаки по броне × бонус знамён.
  class Street {
    constructor(shops, buyers, dt) {
      this.dt = dt; this.L = BAL.street.length; this.t = 0;
      this.shops = shops.map(sh => {
        const st = stats(sh.type, sh.up), p = cellPos(sh.col, sh.row);
        return { ref: sh, type: sh.type, st, x: p.x, lat: sh.side * p.d, d: p.d, rate: st.rate, range: st.range, dmgMul: 1, speedMul: 1, target: null, targets: [], dealt: 0, xin: 1, xout: -1,
                 smokeT: 0, smokeAt: null, shotT: 0, shotN: 0, critAt: null,
                 cd: 0, fireSeq: 0, lastFireKind: null, lastTargets: [] };
      });
      // знамёна не складываются: на башню действует самое сильное знамя рядом
      for (const o of this.shops) {
        if (o.st.aura) continue;
        let dmg = 0, spd = 0;
        for (const a of this.shops) if (a.st.aura && Math.sqrt((a.x - o.x) * (a.x - o.x) + (a.lat - o.lat) * (a.lat - o.lat)) <= a.st.aura.r + EPS) { dmg = Math.max(dmg, a.st.aura.dmg || 0); spd = Math.max(spd, a.st.aura.speed || 0); }
        o.dmgMul += dmg; o.speedMul += spd;
      }
      for (const s of this.shops) if (s.rate > 0 && s.range > s.d) { const h = Math.sqrt(s.range * s.range - s.d * s.d); s.xin = s.x - h; s.xout = s.x + h; }
      this.pending = buyers.slice().sort((a, b) => a.spawn - b.spawn || a.id - b.id);
      this.pi = 0; this.active = []; this.income = 0; this.unmet = 0; this.comp = 0; this.sat = 0;
      this.projs = []; this.impacts = []; this.projId = 0; this.fxId = 0;
    }
    finished() { return this.pi >= this.pending.length && this.active.length === 0; }
    // щитоносец снижает получаемый колющий урон
    hitMul(s, b) {
      const m = vsArmor(s.st.atk, b.type);
      const tp = BAL.buyers[b.type].tauntPierce;
      return s.st.atk === 'pierce' && tp ? m * tp.dmgMul : m;
    }
    // brittle — «хрупкость» от снежной башни; wardMul — защита от осадного командира
    hurt(s, b, dmg) { if (b.left <= EPS) return; dmg *= (1 + (b.brittle || 0)) * (b.wardMul || 1); b.left -= dmg; b.hitT = 0.12; b.hit = true; s.dealt += dmg; }
    step() {
      const dt = this.dt, ev = [], act = this.active;
      while (this.pi < this.pending.length && this.pending[this.pi].spawn <= this.t + EPS) {
        const b = this.pending[this.pi++];
        b.x = b.speed * (this.t - b.spawn); b.left = b.desire; b.state = 'walking'; b.burnT = 0; b.burnDps = 0; b.burnSource = null; b.smoked = false;
        b.slow = 1; b.slowT = 0; b.brittle = 0; b.brittleT = 0; b.hitT = 0; b.hit = false; b.inFlight = 0;
        act.push(b);
      }
      for (const b of act) {
        b.haste = 1; b.wardMul = 1;
        if (b.slowT > 0) { b.slowT = Math.max(0, b.slowT - dt); if (b.slowT <= EPS) { b.slowT = 0; b.slow = 1; } } else { b.slow = 1; }
        if (b.brittleT > 0) { b.brittleT = Math.max(0, b.brittleT - dt); if (b.brittleT <= EPS) { b.brittleT = 0; b.brittle = 0; } } else { b.brittle = 0; }
        if (b.brittleNext) { b.brittle = Math.max(b.brittle, b.brittleNext); b.brittleT = Math.max(b.brittleT, dt); b.brittleNext = 0; }
        if (b.hitT > 0) { b.hitT = Math.max(0, b.hitT - dt); if (b.hitT <= EPS) { b.hitT = 0; b.hit = false; } } else { b.hit = false; }
      }
      const triggerSmoke = (b) => {
        if (b.smoked) return;
        const B = BAL.buyers[b.type];
        if (!B.smoke) return;
        b.smoked = true;
        let best = null, bestIdx = -1, bestCost = -1, bestId = -1;
        const pick = (requireUnsmoked) => {
          for (let i = 0; i < this.shops.length; i++) {
            const s = this.shops[i];
            if (s.rate <= 0) continue;
            if (requireUnsmoked && s.smokeT > EPS) continue;
            const cost = s.ref.invested || BAL.shops[s.type].cost;
            const id = s.ref.id || 0;
            if (cost > bestCost || (cost === bestCost && (id > bestId || (id === bestId && i > bestIdx)))) {
              best = s; bestIdx = i; bestCost = cost; bestId = id;
            }
          }
        };
        pick(true);
        if (!best) pick(false);
        if (best) { best.smokeT = Math.max(best.smokeT, B.smoke.dur); best.smokeAt = this.t; }
      };
      // ауры врагов (до стрельбы, чтобы башни сразу видели wardMul) и дым на подходе
      for (const b of act) {
        if (b.left <= EPS) continue;
        const B = BAL.buyers[b.type];
        if (B.haste) for (const o of act) if (o !== b && o.left > EPS && Math.abs(o.x - b.x) <= B.haste.r) o.haste = Math.max(o.haste, B.haste.mul);
        if (B.ward) for (const o of act) if (o !== b && o.left > EPS && Math.abs(o.x - b.x) <= B.ward.r) o.wardMul = Math.min(o.wardMul, B.ward.dmgMul);
        if (B.smoke && !b.smoked && b.x >= B.smoke.atX) triggerSmoke(b);
      }
      const applyBurn = (b, st, s) => {
        const dps = st.burn.dps * s.dmgMul;
        if (dps >= b.burnDps || b.burnT <= EPS) { b.burnDps = dps; b.burnSource = s; }
        b.burnT = Math.max(b.burnT, st.burn.t);
      };
      const applySlow = (b, val, dur) => {
        if (val < b.slow - EPS) { b.slow = val; b.slowT = dur; }
        else if (Math.abs(val - b.slow) <= EPS) { b.slowT = Math.max(b.slowT, dur); }
      };
      const applyBrittle = (b, val, dur) => {
        if (val > b.brittle + EPS) { b.brittle = val; b.brittleT = dur; }
        else if (Math.abs(val - b.brittle) <= EPS) { b.brittleT = Math.max(b.brittleT, dur); }
      };
      // Фаза 1: полёт и прилёт снарядов (до стрельбы башен)
      const keptProjs = [];
      for (const pr of this.projs) {
        pr.t += dt;
        if (pr.tg && pr.tg.state === 'walking') pr.hitX = pr.tg.x;
        if (pr.t + EPS < pr.dur) { keptProjs.push(pr); continue; }
        if (pr.tg) pr.tg.inFlight = Math.max(0, (pr.tg.inFlight || 0) - pr.estDmg);
        const s = pr.shop, st = s.st;
        if (pr.tg && pr.tg.state === 'walking' && pr.tg.left > EPS) {
          const execMul = (st.execute && pr.tg.left < pr.tg.desire * st.execute.below) ? st.execute.mult : 1;
          const critMul = pr.isCrit ? st.crit.mult : 1;
          this.hurt(s, pr.tg, pr.shotDmg * this.hitMul(s, pr.tg) * execMul * critMul);
          if (st.slow) applySlow(pr.tg, st.slow, pr.fireCd + 0.3);
          if (st.brittle) applyBrittle(pr.tg, st.brittle, pr.fireCd + 0.3);
          if (st.burn) applyBurn(pr.tg, st, s);
          if (pr.isCrit) s.critAt = this.t;
        }
        if (st.splash) {
          for (const o of act) if (o !== pr.tg && o.left > EPS && Math.abs(o.x - pr.hitX) <= st.splash.r) {
            this.hurt(s, o, pr.shotDmg * st.splash.k * this.hitMul(s, o));
            if (st.burn && st.burnAll) applyBurn(o, st, s);
          }
        }
        this.impacts.push({ id: ++this.fxId, kind: pr.kind, x: pr.hitX, tgId: pr.tg ? pr.tg.id : 0, r: pr.splashR, fire: pr.br === 'a', isCrit: pr.isCrit, t: this.t });
      }
      this.projs = keptProjs;
      this.impacts = this.impacts.filter(imp => this.t - imp.t <= 0.5 + EPS);
      // Фаза 2: стрельба башен с перезарядкой cd и учётом урона в полёте (inFlight)
      for (const s of this.shops) {
        s.targets = [];
        if (s.rate <= 0) continue;
        if (s.smokeT > 0) { s.smokeT = Math.max(0, s.smokeT - dt); if (s.smokeT <= EPS) s.smokeT = 0; continue; }
        s.cd = Math.max(0, s.cd - dt);
        const baseFireCd = FIRE_CD[s.type] || 0.6;
        const fireCd = baseFireCd / (s.speedMul || 1);
        const shotDmg = s.rate * s.dmgMul * baseFireCd;
        const inR = b => b.left > EPS && b.x >= s.xin && b.x <= s.xout;
        const st = s.st;
        if (st.aoe) { // бьёт всех в зоне
          const hitList = [];
          for (const b of act) if (inR(b)) hitList.push(b);
          s.targets = hitList;
          if (hitList.length && s.cd <= EPS) {
            s.cd = fireCd; s.fireSeq++;
            s.lastFireKind = s.type === 'frost' ? 'frostRing' : 'slam';
            s.lastTargets = hitList.slice();
            for (const b of hitList) {
              this.hurt(s, b, shotDmg * this.hitMul(s, b));
              if (st.slow) applySlow(b, st.slow, baseFireCd + 0.3);
              if (st.brittle) applyBrittle(b, st.brittle, baseFireCd + 0.3);
            }
          }
          if (st.kb) { // молот правосудия: раз в несколько секунд отбрасывает всех назад (кроме вожаков)
            s.kbT = (s.kbT || 0) + dt;
            if (s.targets.length && s.kbT >= st.kb.every) {
              s.kbT = 0; s.kbAt = this.t;
              for (const b of s.targets) if (b.type !== 'boss' && b.type !== 'golem' && (b.kbN || 0) < 3) { b.kbN = (b.kbN || 0) + 1; b.x = Math.max(0, b.x - st.kb.dist); }
            }
          }
          continue;
        }
        const aliveForTarget = b => inR(b) && b.left - (b.inFlight || 0) > EPS;
        let tg = null;
        if (st.atk === 'pierce') { // щитоносец перехватывает колющий огонь
          let tpAlive = null, tpAny = null;
          for (const b of act) if (inR(b) && BAL.buyers[b.type].tauntPierce) {
            if (aliveForTarget(b) && (!tpAlive || b.x > tpAlive.x || (b.x === tpAlive.x && b.id < tpAlive.id))) tpAlive = b;
            if (!tpAny || b.x > tpAny.x || (b.x === tpAny.x && b.id < tpAny.id)) tpAny = b;
          }
          tg = tpAlive || tpAny;
        }
        if (!tg) {
          if (s.target && s.target.state === 'walking' && aliveForTarget(s.target)) {
            tg = s.target;
          } else {
            for (const b of act) if (aliveForTarget(b) && (!tg || b.x > tg.x || (b.x === tg.x && b.id < tg.id))) tg = b;
          }
          if (!tg) {
            if (s.target && s.target.state === 'walking' && inR(s.target)) {
              tg = s.target;
            } else {
              for (const b of act) if (inR(b) && (!tg || b.x > tg.x || (b.x === tg.x && b.id < tg.id))) tg = b;
            }
          }
        }
        s.target = tg;
        if (!tg) continue;
        s.targets.push(tg);
        if (s.cd > EPS) continue;
        s.cd = fireCd; s.fireSeq++;
        if (st.chain) { // мгновенная цепная молния
          const near = act.filter(o => o !== tg && o.left > EPS && Math.abs(o.x - tg.x) <= st.chain.r)
            .sort((a, b) => Math.abs(a.x - tg.x) - Math.abs(b.x - tg.x) || a.id - b.id)
            .slice(0, st.chain.n - 1);
          const chainTargets = [tg].concat(near);
          s.targets = chainTargets; s.lastFireKind = 'chain'; s.lastTargets = chainTargets.slice();
          this.hurt(s, tg, shotDmg * this.hitMul(s, tg));
          for (const o of near) this.hurt(s, o, shotDmg * st.chain.k * this.hitMul(s, o));
          continue;
        }
        let isCrit = false;
        if (st.crit) { s.shotN++; isCrit = (s.shotN % st.crit.every === 0); }
        const kind = s.type === 'crossbow' ? 'bolt' : s.type === 'catapult' ? 'rock' : s.type === 'mage' ? 'orb' : 'shard';
        const [minD, maxD] = PROJ_DUR[s.type] || [0.12, 0.28];
        const spd = PROJ_SPEED[s.type] || 12;
        const dist = Math.hypot(tg.x - s.x, s.d);
        const dur = Math.max(minD, Math.min(maxD, dist / spd));
        const estDmg = shotDmg * this.hitMul(s, tg) * (isCrit ? st.crit.mult : 1);
        tg.inFlight = (tg.inFlight || 0) + estDmg;
        const br = (s.ref.up || '')[0] || null;
        s.lastFireKind = kind; s.lastTargets = [tg];
        this.projs.push({ id: ++this.projId, shop: s, kind, tg, hitX: tg.x, t: 0, dur, shotDmg, estDmg, isCrit, br, splashR: st.splash ? st.splash.r : 0, fireCd: baseFireCd });
      }
      for (const b of act) if (b.burnT > 0 && b.left > EPS) {
        const bdmg = b.burnDps * vsArmor('siege', b.type) * dt * (1 + (b.brittle || 0)) * (b.wardMul || 1);
        b.left -= bdmg;
        if (b.burnSource) b.burnSource.dealt += bdmg;
        b.burnT -= dt;
        if (b.burnT <= EPS) { b.burnT = 0; b.burnDps = 0; b.burnSource = null; }
      }
      for (const b of act) { // способности врагов
        if (b.left <= EPS) continue;
        const B = BAL.buyers[b.type];
        if (B.regen) b.left = Math.min(b.desire, b.left + B.regen * b.desire * dt);
        if (b.heal) for (const o of act) if (o !== b && o.left > EPS && Math.abs(o.x - b.x) <= B.heal.r) o.left = Math.min(o.desire, o.left + b.heal * dt);
      }
      const still = [];
      for (const b of act) {
        const B = BAL.buyers[b.type];
        if (b.left <= EPS) {
          if (B.smoke && !b.smoked && b.x >= B.smoke.minDeathX) triggerSmoke(b);
          b.left = 0; b.state = 'satisfied'; this.income += b.wallet; this.sat++; ev.push({ k: 'sat', b }); continue;
        }
        // защита от бесконечной волны: после 4 минут враги бегут вперёд, не замедляясь
        const rush = this.t > 240;
        const sp = b.speed * (B.unslowable || rush ? 1 : b.slow) * (b.haste || 1) * (B.rage && b.left < b.desire * 0.5 ? B.rage : 1) * (rush ? 2 : 1);
        b.x += sp * dt;
        if (b.x >= this.L - EPS) { b.state = 'complainer'; this.comp++; this.unmet += b.left; ev.push({ k: 'comp', b }); continue; }
        still.push(b);
      }
      this.active = still;
      this.t += dt;
      return ev;
    }
    run(maxT = 600) { while (!this.finished() && this.t < maxT) this.step(); return this; }
  }

  // ---------------------------------------------------------------- состояние матча
  function newSide(name, isBot) {
    return {
      name, isBot, coins: BAL.eco.startCoins, influence: BAL.eco.startInfluence, conn: 0, bonus: 0,
      trust: BAL.council.trust, trustMax: BAL.council.trust, upg: { reception: 0, authority: 0, heralds: 0 },
      shops: [], nextId: 1, ordered: [], incoming: [], earnedTotal: 0, history: [],
      street: null, council: null, stats: null,
    };
  }
  function newGame(seed) {
    const g = { day: 1, phase: 'morning', rs: (seed >>> 0) || 12345, morningLeft: BAL.eco.morningTime, dayTime: 0,
             sides: [newSide('Вы', false), newSide('Бот', true)], zeroAt: [null, null], over: null, fx: [] };
    snapMorning(g); return g;
  }
  // Что видно о сопернике в начале подготовки: его кристаллы и башни после прошлой волны
  function snapMorning(g) { g.snap = g.sides.map(s => ({ influence: s.influence, shops: s.shops.map(x => Object.assign({}, x)) })); }
  const shopAt = (s, col, side, row) => s.shops.find(x => x.col === col && x.side === side && x.row === row);
  const ok = (msg) => ({ ok: true, msg }), no = (msg) => ({ ok: false, msg });
  // Уровни башни: false (1) → 'a' или 'b' (2) → 'a2' или 'b2' (3)
  const level = up => !up ? 1 : up.length === 1 ? 2 : 3;
  function nextUp(up, branch) {
    if (!up) return branch === 'a' || branch === 'b' ? branch : null;
    return up === 'a' || up === 'b' ? up + '2' : null;
  }
  function refund(g, sh) {
    const today = sh.spentTodayDay === g.day ? (sh.spentToday || 0) : (sh.builtDay === g.day ? sh.invested : 0);
    const older = Math.max(0, sh.invested - today);
    return today + Math.floor(older / 2);
  }

  function act(g, si, a) {
    if (g.phase !== 'morning') return no('Строить можно только во время подготовки');
    const s = g.sides[si];
    switch (a.kind) {
      case 'build': {
        const S = BAL.shops[a.type]; if (!S) return no('Нет такой башни');
        if (a.row < 1 || a.row > BAL.street.rows || a.col < 0 || a.col >= BAL.street.length) return no('Нет такой клетки');
        if (shopAt(s, a.col, a.side, a.row)) return no('Клетка занята');
        if (s.coins < S.cost) return no('Не хватает золота');
        s.coins -= S.cost;
        const sh = { id: s.nextId++, type: a.type, up: false, col: a.col, side: a.side, row: a.row, builtDay: g.day, invested: S.cost, spentTodayDay: g.day, spentToday: S.cost };
        s.shops.push(sh); return ok(sh);
      }
      case 'upgrade': {
        const sh = s.shops.find(x => x.id === a.id); if (!sh) return no('Нет башни');
        const next = nextUp(sh.up, a.branch);
        if (!next) return no(sh.up ? 'Башня уже на третьем уровне' : 'Выберите улучшение');
        const U = BAL.shops[sh.type].ups[next];
        if (s.coins < U.cost) return no('Не хватает золота');
        s.coins -= U.cost; sh.up = next;
        sh.spentToday = (sh.spentTodayDay === g.day ? (sh.spentToday || 0) : 0) + U.cost;
        sh.spentTodayDay = g.day;
        sh.invested += U.cost;
        return ok(sh);
      }
      case 'sell': {
        const i = s.shops.findIndex(x => x.id === a.id); if (i < 0) return no('Нет башни');
        const r = refund(g, s.shops[i]); s.coins += r; s.shops.splice(i, 1); return ok(r);
      }
      case 'conn': {
        const c = BAL.eco.connCost(s.conn); if (s.coins < c) return no('Не хватает золота');
        s.coins -= c; s.conn++; return ok();
      }
      case 'intrigue': {
        const I = INTR[a.id]; if (!I) return no('Нет такого наёмника');
        if (s.influence < I.cost) return no('Не хватает кристаллов');
        s.influence -= I.cost; s.ordered.push(I.id); s.bonus += I.bonus; return ok();
      }
      case 'council': {
        const U = BAL.council.upgrades[a.id], lv = s.upg[a.id];
        if (!U || lv >= U.costs.length) return no('Максимальный уровень');
        if (s.influence < U.costs[lv]) return no('Не хватает кристаллов');
        s.influence -= U.costs[lv]; s.upg[a.id]++; s.bonus += U.bonus || 0; // как в Legion TD: улучшение Короля тоже даёт доход
        if (a.id === 'authority') { const d = U.values[lv + 1] - U.values[lv]; s.trustMax += d; s.trust += d; }
        return ok();
      }
    }
    return no('Неизвестное действие');
  }

  function startDay(g) {
    g.sides.forEach((s, i) => {
      const o = g.sides[1 - i];
      s.incoming = o.ordered.slice();
      s.street = new Street(s.shops, dayBuyers(g.day, s.incoming, 1 - i), BAL.dt);
      s.council = { queue: [], serving: null, left: 0, total: 0, final: null, done: false };
      s.stats = { earned: 0, sat: 0, comp: 0, trustLost: 0, rewards: 0, left: 0, buyers: s.street.pending.length, spawnT: {}, leakT: {} };
      for (const b of s.street.pending) s.stats.spawnT[b.type] = (s.stats.spawnT[b.type] || 0) + 1;
    });
    g.sides.forEach(s => { s.ordered = []; });
    g.phase = 'day'; g.dayTime = 0; g.zeroAt = [null, null]; g.fx = [];
  }

  function tick(g) {
    if (g.phase !== 'day') return;
    const dt = BAL.dt;
    g.sides.forEach((s, i) => {
      const c = s.council; if (c.done) return;
      if (!s.street.finished()) {
        for (const e of s.street.step()) {
          const b = e.b;
          if (e.k === 'sat') {
            s.coins += b.wallet; s.earnedTotal += b.wallet; s.stats.earned += b.wallet; s.stats.sat++;
            g.fx.push({ side: i, kind: 'coin', x: b.x, v: b.wallet, t: 0, id: b.id, type: b.type });
          } else {
            s.stats.comp++; c.queue.push(b); s.stats.leakT[b.type] = (s.stats.leakT[b.type] || 0) + 1;
            g.fx.push({ side: i, kind: 'comp', x: b.x, t: 0, id: b.id });
            if (b.from != null) { // награду за прорвавшегося наёмника получает тот, кто его нанял
              const o = g.sides[b.from]; o.coins += b.wallet; o.earnedTotal += b.wallet; o.stats.rewards += b.wallet;
            }
          }
        }
      }
      if (!c.serving && c.queue.length) { c.serving = c.queue.shift(); c.total = c.left = BAL.buyers[c.serving.type].serve / BAL.council.upgrades.reception.values[s.upg.reception]; }
      let loss = 0;
      if (c.serving) loss += BAL.buyers[c.serving.type].drain;
      for (const b of c.queue) loss += BAL.buyers[b.type].drain;
      loss *= dt; s.trust -= loss; s.stats.trustLost += loss;
      if (c.serving) { c.left -= dt; if (c.left <= 0) c.serving = null; }
      if (s.street.finished()) {
        if (!c.serving && !c.queue.length) c.done = true;
        else {
          if (c.final == null) c.final = BAL.council.finalTime;
          c.final -= dt;
          if (c.final <= 0) {
            const rest = (c.serving ? [c.serving] : []).concat(c.queue);
            const pen = rest.reduce((a, b) => a + BAL.buyers[b.type].penalty, 0);
            s.trust -= pen; s.stats.trustLost += pen; s.stats.left = rest.length;
            c.queue = []; c.serving = null; c.done = true; c.final = 0;
          }
        }
      }
      if (s.trust <= 0 && g.zeroAt[i] == null) g.zeroAt[i] = g.dayTime;
    });
    g.dayTime += dt;
    for (const f of g.fx) f.t += dt;
    g.fx = g.fx.filter(f => f.t < 1.6);
    const z = g.zeroAt;
    if (z[0] != null || z[1] != null) {
      g.sides.forEach(s => { s.trust = Math.max(0, s.trust); });
      if (z[0] != null && z[1] != null) return finish(g, null, 'Оба Короля пали одновременно');
      const loser = z[0] != null ? 0 : 1;
      return finish(g, 1 - loser, loser === 0 ? 'Ваш Король пал' : 'Король соперника пал');
    }
    if (g.sides.every(s => s.council.done)) evening(g);
  }

  function evening(g) {
    g.sides.forEach(s => {
      const inc = BAL.eco.baseIncome + s.bonus, infl = BAL.eco.influencePerDay + s.conn;
      const cleanBonus = s.stats.comp === 0 ? (BAL.eco.cleanBase + BAL.eco.cleanPerDay * g.day) : 0;
      s.coins += inc + cleanBonus; s.earnedTotal += inc + cleanBonus; s.influence += infl;
      const regen = Math.min(BAL.council.upgrades.heralds.values[s.upg.heralds], s.trustMax - s.trust);
      s.trust += Math.max(0, regen);
      s.history.push(Object.assign({ day: g.day, income: inc, cleanBonus, infl, regen: Math.max(0, regen), incoming: s.incoming.slice() }, s.stats));
      s.street = null;
    });
    g.phase = 'evening';
    if (g.day >= DAYS) {
      const [a, b] = g.sides, ta = Math.round(a.trust * 10), tb = Math.round(b.trust * 10);
      if (ta !== tb) return finish(g, ta > tb ? 0 : 1, 'Все волны отбиты: ' + (ta > tb ? 'ваш Король' : 'Король соперника') + ' здоровее');
      const ea = Math.round(a.earnedTotal), eb = Math.round(b.earnedTotal);
      if (ea !== eb) return finish(g, ea > eb ? 0 : 1, 'Здоровье Королей равное, решило золото');
      return finish(g, null, 'Здоровье и золото равны');
    }
  }
  function nextMorning(g) {
    if (g.phase !== 'evening' || g.over) return;
    g.day++; g.phase = 'morning'; g.morningLeft = BAL.eco.morningTime; snapMorning(g);
  }
  function finish(g, winner, why) { g.phase = 'over'; g.over = { winner, why }; }

  // ---------------------------------------------------------------- бот
  // Бот видит ту же волну, что и игрок, и подбирает башни перебором с симуляцией этой волны.
  function evalShops(shops, day, margin, threat) {
    const st = new Street(shops, dayBuyers(day, threat || [], 0, margin), 0.1).run();
    return st.income - 2.5 * st.unmet - 3 * st.comp;
  }
  function candidateCells(s) {
    const free = allCells().filter(c => !shopAt(s, c.col, c.side, c.row));
    free.sort((a, b) => (a.row - b.row) * 3 + Math.abs(a.col - 4.5) - Math.abs(b.col - 4.5) || a.side - b.side);
    return free.filter(c => c.row === 1).slice(0, 3).concat(free.filter(c => c.row === 2).slice(0, 2));
  }
  function capacity(s) { // урон в секунду по каждому виду врага
    const cap = {};
    for (const bt of Object.keys(BAL.buyers)) cap[bt] = s.shops.reduce((a, sh) => { const st = stats(sh.type, sh.up); return a + (st.atk ? st.rate * vsArmor(st.atk, bt) : 0); }, 0);
    return cap;
  }
  // opts.types — какие башни боту можно строить (для анализа стратегий), opts.noMercs — не нанимать наёмников
  function botMorning(g, si, style, opts) {
    style = style || 'balanced'; opts = opts || {};
    const allowed = opts.types || TYPES;
    const s = g.sides[si], o = (g.snap && g.snap[1 - si]) || g.sides[1 - si], day = g.day, U = BAL.council.upgrades;
    const aggro = style === 'aggressive' ? 1 : style === 'defensive' ? 0.35 : 0.7;
    // 1. Защита Короля (кристаллы)
    const low = s.trust < s.trustMax * (style === 'defensive' ? 0.9 : 0.7);
    if (low) {
      for (const id of ['reception', 'heralds', 'authority']) {
        const lv = s.upg[id]; if (lv < 3 && s.influence >= U[id].costs[lv]) { act(g, si, { kind: 'council', id }); break; }
      }
    }
    // 2. Башни под эту волну (жадный перебор с симуляцией)
    const margin = 1.15;
    const can = BAL.intrigues.filter(I => I.cost <= o.influence).pop();
    const threat = can && day <= 3 ? [can.id] : [];
    for (let iter = 0; iter < 7; iter++) {
      const base = evalShops(s.shops, day, margin, threat);
      let best = null;
      const consider = (a, cost, shops) => {
        if (cost > s.coins) return;
        const gain = evalShops(shops, day, margin, threat) - base;
        const v = gain / cost;
        if (gain > 1 && (!best || v > best.v)) best = { a, v };
      };
      for (const c of candidateCells(s)) for (const t of allowed) {
        const st = stats(t, false);
        if (c.row === 2 && !st.aura && st.range < 3) continue;
        consider({ kind: 'build', type: t, col: c.col, side: c.side, row: c.row }, BAL.shops[t].cost,
          s.shops.concat([{ type: t, up: false, col: c.col, side: c.side, row: c.row }]));
      }
      for (const sh of s.shops) for (const br of (sh.up ? [null] : ['a', 'b'])) {
        const nx = nextUp(sh.up, br); if (!nx) continue;
        consider({ kind: 'upgrade', id: sh.id, branch: br }, BAL.shops[sh.type].ups[nx].cost, s.shops.map(x => x === sh ? Object.assign({}, x, { up: nx }) : x));
      }
      if (!best) break;
      act(g, si, best.a);
    }
    // 3. Шахты — вложение в будущее
    const want = style === 'aggressive' ? 4 : 3;
    if (day <= 10 && s.conn < want && s.coins >= BAL.eco.connCost(s.conn) + 25) act(g, si, { kind: 'conn' });
    // 4. Много золота: строим универсальные башни про запас
    for (let k = 0; k < 4 && s.coins > 150; k++) {
      const up = s.shops.find(x => { const nx = nextUp(x.up, 'a') || nextUp(x.up, 'b'); return nx && BAL.shops[x.type].ups[nx].cost < s.coins - 60; });
      if (up && (k % 2 || !candidateCells(s).length)) {
        // ветку выбираем по пользе против этой волны; при равенстве — по номеру башни, чтобы были обе
        let br = 'a';
        if (!up.up) {
          const sc = b => evalShops(s.shops.map(x => x === up ? Object.assign({}, x, { up: b }) : x), day, margin, threat);
          const va = sc('a'), vb = sc('b');
          br = va > vb + 1 ? 'a' : vb > va + 1 ? 'b' : (up.id % 2 ? 'a' : 'b');
        }
        act(g, si, { kind: 'upgrade', id: up.id, branch: br }); continue;
      }
      const c = candidateCells(s)[0]; if (!c) break;
      const pref = (c.row === 2 ? ['crossbow', 'catapult', 'banner'] : ['catapult', 'mage', 'stone', 'crossbow', 'frost']).filter(t => allowed.includes(t));
      const t = pref.length ? pref[s.shops.length % pref.length] : allowed[0];
      if (c.row === 2 && !stats(t, false).aura && stats(t, false).range < 3) break;
      if (s.coins - BAL.shops[t].cost > 60) act(g, si, { kind: 'build', type: t, col: c.col, side: c.side, row: c.row }); else break;
    }
    // 5. Наёмники: подбираем подлянку под оборону соперника и состав текущей волны.
    // Агрессивный бот может копить кристаллы на дорогих наёмников (smoker/raider/commander) перед сильными волнами и боссами.
    const curTag = BAL.waves.days[day - 1].tag;
    const nextTag = day < DAYS ? BAL.waves.days[day].tag : null;
    const saveForBig = style === 'aggressive' && day >= 3 && day < DAYS && s.influence < 11
      && curTag !== 'boss' && curTag !== 'peak'
      && (nextTag === 'boss' || nextTag === 'peak' || day % 3 !== 0);
    const skipMercs = saveForBig && rand(g) < 0.7;
    if (day >= 2 && !opts.noMercs && !skipMercs && rand(g) < aggro) {
      const reserve = low ? 3 : 0, cap = capacity(o);
      const wDay = BAL.waves.days[day - 1], oppShops = o.shops || [];
      const nCrossbow = oppShops.filter(x => x.type === 'crossbow').length;
      const nFrost = oppShops.filter(x => x.type === 'frost').length;
      const nExpensive = oppShops.filter(x => (x.invested || BAL.shops[x.type].cost) >= 85 || level(x.up) >= 2).length;
      const hasType = t => wDay.groups.some(([gt]) => gt === t);
      const isBoss = curTag === 'boss' || hasType('boss');
      const isHeavyWave = isBoss || ((curTag === 'peak' || hasType('golem')) && (hasType('golem') || hasType('knight') || hasType('berserk')));
      const isFastOrCrowd = curTag === 'crowd' || hasType('wolf') || hasType('goblin');
      for (let k = 0; k < 2; k++) {
        const mercOpts = BAL.intrigues.filter(I => I.cost <= s.influence - reserve);
        if (!mercOpts.length) break;
        let best = null, bv = -1;
        for (const I of mercOpts) {
          const bt = I.groups[I.groups.length - 1][0];
          let score = 1;
          if (I.id === 'shielder') score = 1.0 + nCrossbow * 0.75 + (nCrossbow >= 2 ? 0.5 : 0);
          else if (I.id === 'smoker') score = 0.8 + (nExpensive > 0 ? 1.1 + Math.min(1.0, nExpensive * 0.35) : 0);
          else if (I.id === 'priest') score = 1.0 + (isBoss ? 1.6 : 0) + (isHeavyWave ? 0.8 : 0) + (hasType('golem') ? 0.5 : 0);
          else if (I.id === 'commander') score = 1.0 + (isBoss ? 1.5 : 0) + (isHeavyWave ? 0.9 : 0) + (oppShops.length >= 4 ? 0.4 : 0);
          else if (I.id === 'drummer') score = 1.0 + (nFrost === 0 ? 0.9 : 0) + (isFastOrCrowd ? 0.8 : 0);
          else if (I.id === 'raider') score = 1.0 + (nFrost === 0 ? 0.9 : 0) + (isFastOrCrowd ? 0.65 : 0);
          const dupMul = s.ordered.includes(I.id) && I.id !== 'smoker' && I.id !== 'raider' ? 0.45 : 1;
          const costMul = style === 'aggressive' ? Math.pow(I.cost, 0.45) : Math.pow(I.cost, 0.25);
          const v = score * costMul * (1 + 2 / (1 + cap[bt])) * dupMul * (0.85 + 0.3 * rand(g));
          if (v > bv) { bv = v; best = I; }
        }
        act(g, si, { kind: 'intrigue', id: best.id });
        if (rand(g) > aggro) break;
      }
    }
    // 6. Остаток кристаллов — Королю
    for (const id of ['reception', 'heralds', 'authority']) {
      const lv = s.upg[id];
      if (lv < 3 && s.influence >= U[id].costs[lv] + (style === 'aggressive' ? 6 : 2)) act(g, si, { kind: 'council', id });
    }
  }

  return { BAL, ARMOR, ATTACK, TYPES, INTR, DAYS, FIRE_CD, Street, newGame, act, startDay, tick, evening, nextMorning, botMorning,
           waveSummary, dayBuyers, stats, cellPos, mult, vsArmor, allCells, shopAt, refund, capacity, rand, level, nextUp };
})();
if (typeof module !== 'undefined') module.exports = Core;
