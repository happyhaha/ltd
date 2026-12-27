// Застава · Мастерская — ядро игры 1×1 (без графики). Работает в браузере и в Node.
// Внутренние имена исторические: shops = башни, buyers = враги, desire = здоровье, wallet = награда,
// council/trust = База и её прочность, intrigues = наёмники, influence = кристаллы/энергия, conn = завод.
const Core = (function () {
  'use strict';
  const EPS = 1e-9;

  const { ARMOR, ATTACK, TILES, TIERS, KITS, COMBOS, BAL } =
    typeof Balance !== 'undefined' ? Balance : require('./data/balance.js');
  const TYPES = Object.keys(BAL.shops);
  const INTR = Object.fromEntries(BAL.intrigues.map(i => [i.id, i]));
  const DAYS = BAL.waves.days.length;

  // ---------------------------------------------------------------- утилиты и ГПСЧ
  function randObj(ro) {
    ro.s = (ro.s + 0x6D2B79F5) | 0;
    let t = ro.s;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function rand(g) {
    const ro = { s: g.rs | 0 };
    const v = randObj(ro);
    g.rs = ro.s;
    return v;
  }
  function stats(type, up) {
    const S = BAL.shops[type];
    return up && S.ups && S.ups[up] ? Object.assign({ atk: S.atk, cd: S.cd, projKind: S.projKind }, S.ups[up]) : Object.assign({ atk: S.atk, cd: S.cd, projKind: S.projKind }, S.base);
  }
  const cellPos = (col, row) => ({ x: col + 0.5, d: BAL.street.road / 2 + row - 0.5 });
  const vsArmor = (atk, bt) => (atk && ATTACK[atk]) ? (ATTACK[atk].vs[BAL.buyers[bt].armor] ?? 1) : 1;
  const mult = (bt, shopType) => BAL.shops[shopType].atk ? vsArmor(BAL.shops[shopType].atk, bt) : 0;
  function allCells() {
    const r = [];
    for (let c = 0; c < BAL.street.length; c++) for (const s of [-1, 1]) for (let w = 1; w <= BAL.street.rows; w++) r.push({ col: c, side: s, row: w });
    return r;
  }
  const tileAt = (tiles, col, side, row) => (tiles || []).find(t => t.col === col && t.side === side && t.row === row) || null;

  // ---------------------------------------------------------------- особые клетки и «Пророк»
  function genTiles(seed) {
    const ro = { s: ((seed >>> 0) ^ 0xA5A55A5A) || 1337 };
    const kinds = ['high', 'power', 'plug', 'gold'];
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = Math.floor(randObj(ro) * (i + 1));
      const tmp = kinds[i]; kinds[i] = kinds[j]; kinds[j] = tmp;
    }
    const cols = [1, 2, 3, 4, 5, 6, 7, 8];
    const picked = [];
    for (let k = 0; k < 4; k++) {
      let col = 1;
      for (let tries = 0; tries < 20; tries++) {
        const cand = cols[Math.floor(randObj(ro) * cols.length)];
        if (picked.every(p => Math.abs(p.col - cand) >= 2)) { col = cand; break; }
        if (tries === 19) col = cols.find(c => picked.every(p => p.col !== c)) ?? 1;
      }
      const side = randObj(ro) < 0.5 ? -1 : 1;
      const row = k < 2 ? 1 : 2;
      picked.push({ col, side, row, kind: kinds[k] });
    }
    return picked;
  }

  function rollPalette(rsObj, prevPalette) {
    const prev = Array.isArray(prevPalette) ? prevPalette : null;
    for (let attempt = 0; attempt < 24; attempt++) {
      const out = TIERS.map(pool => pool[Math.floor(randObj(rsObj) * pool.length)]);
      if (!prev) return out;
      let diff = 0;
      for (let i = 0; i < out.length; i++) if (out[i] !== prev[i]) diff++;
      if (diff >= 3) return out;
    }
    return TIERS.map((pool, i) => {
      if (prev && prev[i] && pool.length > 1) return pool.find(id => id !== prev[i]) || pool[0];
      return pool[Math.floor(randObj(rsObj) * pool.length)];
    });
  }

  // здоровье врагов растёт с волной
  const dayScale = d => (BAL.waves.hpMul || 1) * (1 + BAL.waves.desireGrowth * (d - 1) + (BAL.waves.desireQuad || 0) * (d - 1) * (d - 1));
  const walletScale = d => 1 + BAL.waves.walletGrowth * (d - 1);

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
      t += g.type === 'tank' ? BAL.waves.bossInterval : interval;
      return b;
    });
  }
  function dayBuyers(day, incoming, from, margin) {
    const w = BAL.waves.days[day - 1];
    let list = makeBuyers(w.groups.map(([type, count]) => ({ type, count })), day, w.iv || BAL.waves.interval, 0, null, w.k);
    if (incoming && incoming.length) {
      const front = [], back = [];
      for (const id of incoming) for (const [type, count] of INTR[id].groups) {
        const g = { type, count, mul: INTR[id].mul || 1, intr: id };
        if (BAL.buyers[type].tauntBullet) front.push(g); else back.push(g);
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
    list.sort((a, b) => a.spawn - b.spawn || (BAL.buyers[b.type].tauntBullet ? 1 : 0) - (BAL.buyers[a.type].tauntBullet ? 1 : 0));
    list.forEach((b, i) => { b.id = i; if (margin) b.desire *= margin; });
    return list;
  }
  function waveSummary(day) {
    const w = BAL.waves.days[day - 1];
    return {
      name: w.name || ('Волна ' + day),
      tag: w.tag || null,
      iv: w.iv || BAL.waves.interval,
      k: w.k || 1,
      groups: w.groups.map(([t, n]) => ({ type: t, count: n, desire: BAL.buyers[t].desire * dayScale(day) * (w.k || 1) })),
    };
  }

  const PROJ_SPEED = {
    bullet: 17, water: 12, glue: 10, oil: 10, acid: 11, coin: 16, sniper: 22, bomb: 8.5,
  };
  const PROJ_DUR = {
    bullet: [0.08, 0.22], water: [0.12, 0.28], glue: [0.16, 0.34], oil: [0.16, 0.34],
    acid: [0.15, 0.32], coin: [0.10, 0.24], sniper: [0.07, 0.20], bomb: [0.22, 0.46],
  };

  // ---------------------------------------------------------------- симуляция линии
  class Street {
    constructor(shops, buyers, dt, tiles) {
      this.dt = dt;
      this.L = BAL.street.length;
      this.t = 0;
      this.tiles = tiles || [];
      this.nextBuyerId = buyers.length ? Math.max(...buyers.map(b => b.id || 0)) + 1 : 1;
      this.shops = shops.map(sh => {
        const st = stats(sh.type, sh.up);
        const p = cellPos(sh.col, sh.row);
        const tile = tileAt(this.tiles, sh.col, sh.side, sh.row);
        const tSpec = tile ? TILES[tile.kind] : null;
        const range = (st.range > 0 && tSpec && tSpec.rangeMul) ? st.range * tSpec.rangeMul : st.range;
        const aura = st.aura
          ? Object.assign({}, st.aura, { r: st.aura.r + ((tSpec && tSpec.auraAdd) || 0) })
          : null;
        return {
          ref: sh, type: sh.type, st: aura ? Object.assign({}, st, { aura }) : st,
          x: p.x, lat: sh.side * p.d, d: p.d,
          tileKind: tile ? tile.kind : null,
          rate: st.rate, range,
          dmgMul: (tSpec && tSpec.dmgMul) || 1,
          speedMul: (tSpec && tSpec.speedMul) || 1,
          goldMul: (tSpec && tSpec.goldMul) || 1,
          trueDmg: false,
          target: null, targets: [], dealt: 0, xin: 1, xout: -1,
          smokeT: 0, smokeAt: null, shotN: 0, critAt: null,
          rampTargetId: null, rampN: 0,
          cd: 0, kbT: 0, fireSeq: 0, lastFireKind: null, lastTargets: [],
        };
      });
      // Генераторы не складываются: действует самая сильная аура рядом
      for (const o of this.shops) {
        if (o.st.aura) continue;
        let dmg = 0, spd = 0, td = false;
        for (const a of this.shops) {
          if (a.st.aura && Math.hypot(a.x - o.x, a.lat - o.lat) <= a.st.aura.r + EPS) {
            dmg = Math.max(dmg, a.st.aura.dmg || 0);
            spd = Math.max(spd, a.st.aura.speed || 0);
            if (a.st.aura.trueDmg) td = true;
          }
        }
        o.dmgMul *= (1 + dmg);
        o.speedMul *= (1 + spd);
        o.trueDmg = td;
      }
      for (const s of this.shops) {
        if ((s.rate > 0 || s.st.spotlight) && s.range > s.d) {
          const h = Math.sqrt(s.range * s.range - s.d * s.d);
          s.xin = s.x - h; s.xout = s.x + h;
        }
      }
      this.pending = buyers.slice().sort((a, b) => a.spawn - b.spawn || a.id - b.id);
      this.pi = 0; this.active = [];
      this.income = 0; this.unmet = 0; this.comp = 0; this.sat = 0;
      this.projs = []; this.impacts = []; this.projId = 0; this.fxId = 0;
    }

    finished() { return this.pi >= this.pending.length && this.active.length === 0; }

    hitMul(s, b) {
      let m = s.st.atk ? vsArmor(s.st.atk, b.type) : 1;
      // Кислота разъедает штраф брони
      if (b.corrode > 0 && m < 1) {
        m = m + (1 - m) * Math.min(1, b.corrode);
      }
      if (s.trueDmg && m < 1) m = 1;
      const tb = BAL.buyers[b.type].tauntBullet;
      if (s.st.atk === 'bullet' && tb && !b.spotted && !s.st.pierceShield) {
        m *= tb.dmgMul;
      }
      if (b.corrode > 0) {
        m *= (1 + 0.25 * Math.min(1, b.corrode));
      }
      return m;
    }

    hurt(s, b, dmg, opts) {
      if (!b || b.left <= EPS) return 0;
      opts = opts || {};
      const atk = opts.atk || (s && s.st && s.st.atk) || null;
      let multAll = (1 + (b.brittle || 0)) * (b.spotMul || 1) * (b.wardMul || 1);
      // Физические комбо: Масло + Огонь, Вода + Ток
      if (!opts.noCombo && atk === 'fire' && b.oilT > EPS) {
        multAll *= 2.0;
        this.impacts.push({ id: ++this.fxId, kind: 'comboFire', x: b.x, tgId: b.id, r: 0.72, t: this.t });
      }
      if (!opts.noCombo && atk === 'shock' && b.wetT > EPS) {
        multAll *= 2.0;
        this.impacts.push({ id: ++this.fxId, kind: 'comboShock', x: b.x, tgId: b.id, r: 0.72, t: this.t });
      }
      const deal = dmg * multAll;
      b.left -= deal;
      b.hitT = 0.12;
      b.hit = true;
      if (s) {
        s.dealt += deal;
        b.lastHitShop = s;
      }
      return deal;
    }

    initBuyer(b, x) {
      b.x = x; b.left = b.desire; b.state = 'walking';
      b.burnT = 0; b.burnDps = 0; b.burnSource = null;
      b.poisonT = 0; b.poisonDps = 0; b.poisonSource = null; b.poisonSpreadR = 0;
      b.oilT = 0; b.oilExplodePct = 0; b.oilExplodeR = 0;
      b.wetT = 0; b.corrode = 0;
      b.slow = 1; b.slowT = 0; b.stunT = 0;
      b.brittle = 0; b.brittleT = 0; b.spotMul = 1; b.spotted = false;
      b.smoked = false; b.didSplit = false;
      b.hitT = 0; b.hit = false; b.inFlight = 0; b.lastHitShop = null;
      return b;
    }

    step() {
      const dt = this.dt, ev = [], act = this.active;
      while (this.pi < this.pending.length && this.pending[this.pi].spawn <= this.t + EPS) {
        const b = this.pending[this.pi++];
        act.push(this.initBuyer(b, b.speed * (this.t - b.spawn)));
      }
      // Сброс и обновление статусов
      for (const b of act) {
        b.haste = 1; b.wardMul = 1; b.spotMul = 1; b.spotted = false;
        if (b.slowT > 0) { b.slowT = Math.max(0, b.slowT - dt); if (b.slowT <= EPS) { b.slowT = 0; b.slow = 1; } } else b.slow = 1;
        if (b.stunT > 0) b.stunT = Math.max(0, b.stunT - dt);
        if (b.wetT > 0) b.wetT = Math.max(0, b.wetT - dt);
        if (b.oilT > 0) {
          b.oilT = Math.max(0, b.oilT - dt);
          if (b.oilT <= EPS) { b.oilT = 0; b.oilExplodePct = 0; b.oilExplodeR = 0; }
        }
        if (b.brittleT > 0) { b.brittleT = Math.max(0, b.brittleT - dt); if (b.brittleT <= EPS) { b.brittleT = 0; b.brittle = 0; } } else b.brittle = 0;
        if (b.hitT > 0) { b.hitT = Math.max(0, b.hitT - dt); if (b.hitT <= EPS) { b.hitT = 0; b.hit = false; } } else b.hit = false;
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
            if (s.rate <= 0 && !s.st.spotlight) continue;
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

      const applySlow = (b, val, dur) => {
        if (val < b.slow - EPS) { b.slow = val; b.slowT = dur; }
        else if (Math.abs(val - b.slow) <= EPS) { b.slowT = Math.max(b.slowT, dur); }
      };
      const applyStun = (b, dur) => {
        const d = b.type === 'tank' ? dur * 0.5 : dur;
        b.stunT = Math.max(b.stunT, d);
      };
      const applyBrittle = (b, val, dur) => {
        if (val > b.brittle + EPS) { b.brittle = val; b.brittleT = dur; }
        else if (Math.abs(val - b.brittle) <= EPS) { b.brittleT = Math.max(b.brittleT, dur); }
      };
      const applyBurn = (b, st, s) => {
        const dps = st.burn.dps * s.dmgMul;
        if (dps >= b.burnDps || b.burnT <= EPS) { b.burnDps = dps; b.burnSource = s; }
        b.burnT = Math.max(b.burnT, st.burn.t);
      };
      const applyPoison = (b, st, s) => {
        const dps = st.poison.dps * s.dmgMul;
        if (dps >= b.poisonDps || b.poisonT <= EPS) { b.poisonDps = dps; b.poisonSource = s; }
        b.poisonT = Math.max(b.poisonT, st.poison.t);
        if (st.poison.spreadR) b.poisonSpreadR = Math.max(b.poisonSpreadR || 0, st.poison.spreadR);
      };
      const applyStatuses = (b, st, s, baseCd) => {
        if (st.wet) { b.wetT = Math.max(b.wetT, st.wet.dur); applySlow(b, st.wet.slow, st.wet.dur); }
        if (st.oil) {
          b.oilT = Math.max(b.oilT, st.oil.dur);
          applySlow(b, st.oil.slow, st.oil.dur);
          if (st.oil.explodePct) {
            b.oilExplodePct = Math.max(b.oilExplodePct || 0, st.oil.explodePct);
            b.oilExplodeR = Math.max(b.oilExplodeR || 0, st.oil.explodeR || 1.1);
          }
        }
        if (st.slow) applySlow(b, st.slow, st.slowDur || (baseCd + 0.5));
        if (st.brittle) applyBrittle(b, st.brittle, st.slowDur || (baseCd + 0.5));
        if (st.corrode) b.corrode = Math.min(1, (b.corrode || 0) + st.corrode);
        if (st.burn) applyBurn(b, st, s);
        if (st.poison) applyPoison(b, st, s);
        if (st.stun) applyStun(b, st.stun);
      };

      // Ауры врагов и глушилка на подходе
      for (const b of act) {
        if (b.left <= EPS) continue;
        const B = BAL.buyers[b.type];
        if (B.haste) for (const o of act) if (o !== b && o.left > EPS && Math.abs(o.x - b.x) <= B.haste.r) o.haste = Math.max(o.haste, B.haste.mul);
        if (B.ward) for (const o of act) if (o !== b && o.left > EPS && Math.abs(o.x - b.x) <= B.ward.r) o.wardMul = Math.min(o.wardMul, B.ward.dmgMul);
        if (B.smoke && !b.smoked && b.x >= B.smoke.atX) triggerSmoke(b);
      }

      // Прожектор светит цели до выстрелов, чтобы все башни сразу получили бонус и игнор щита
      for (const s of this.shops) {
        if (!s.st.spotlight) continue;
        s.targets = [];
        if (s.smokeT > 0) { s.smokeT = Math.max(0, s.smokeT - dt); if (s.smokeT <= EPS) s.smokeT = 0; continue; }
        const sp = s.st.spotlight;
        const cands = act.filter(b => b.left > EPS && b.x >= s.xin && b.x <= s.xout);
        cands.sort((a, b) => (b.desire - a.desire) || (b.x - a.x) || (a.id - b.id));
        const picked = cands.slice(0, sp.maxTargets || 1);
        s.targets = picked;
        for (const tg of picked) {
          const isolated = !act.some(o => o !== tg && o.left > EPS && Math.abs(o.x - tg.x) <= (sp.soloR || 1.1));
          const amp = isolated ? (sp.soloAmp || sp.amp) : sp.amp;
          tg.spotMul = Math.max(tg.spotMul, 1 + amp);
          tg.spotted = true;
          if (sp.slow) applySlow(tg, sp.slow, 0.35);
        }
      }

      // Фаза 1: полёт и прилёт снарядов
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
          let rampMul = 1;
          if (st.rampMax) {
            if (s.rampTargetId === pr.tg.id) s.rampN = (s.rampN || 0) + 1;
            else { s.rampTargetId = pr.tg.id; s.rampN = 0; }
            rampMul = Math.min(st.rampMax, 1 + s.rampN * (st.rampStep || 0.35));
          }
          this.hurt(s, pr.tg, pr.shotDmg * this.hitMul(s, pr.tg) * execMul * critMul * rampMul);
          applyStatuses(pr.tg, st, s, pr.fireCd);
          if (pr.isCrit) s.critAt = this.t;
        }
        if (st.splash) {
          for (const o of act) if (o !== pr.tg && o.left > EPS && Math.abs(o.x - pr.hitX) <= st.splash.r) {
            this.hurt(s, o, pr.shotDmg * st.splash.k * this.hitMul(s, o));
            if (st.wet || st.oil || st.slow || st.corrode || st.poison || st.stun || (st.burn && st.burnAll)) {
              applyStatuses(o, st.burnAll ? st : Object.assign({}, st, { burn: null }), s, pr.fireCd);
            }
          }
        }
        this.impacts.push({ id: ++this.fxId, kind: pr.kind, x: pr.hitX, tgId: pr.tg ? pr.tg.id : 0, r: pr.splashR, br: pr.br, isCrit: pr.isCrit, t: this.t });
      }
      this.projs = keptProjs;
      this.impacts = this.impacts.filter(imp => this.t - imp.t <= 0.5 + EPS);

      // Фаза 2: стрельба башен
      for (const s of this.shops) {
        if (s.st.spotlight) continue;
        s.targets = [];
        if (s.rate <= 0) continue;
        if (s.smokeT > 0) { s.smokeT = Math.max(0, s.smokeT - dt); if (s.smokeT <= EPS) s.smokeT = 0; continue; }
        s.cd = Math.max(0, s.cd - dt);
        const baseFireCd = s.st.cd || 0.6;
        const fireCd = baseFireCd / (s.speedMul || 1);
        const shotDmg = s.rate * s.dmgMul * baseFireCd;
        const inR = b => b.left > EPS && b.x >= s.xin && b.x <= s.xout;
        const st = s.st;

        if (st.aoe) {
          const hitList = [];
          for (const b of act) if (inR(b)) hitList.push(b);
          s.targets = hitList;
          if (hitList.length && s.cd <= EPS) {
            s.cd = fireCd; s.fireSeq++;
            s.lastFireKind = s.type;
            s.lastTargets = hitList.slice();
            const crowdMul = st.crowdBonus ? (1 + st.crowdBonus * Math.max(0, hitList.length - 1)) : 1;
            for (const b of hitList) {
              this.hurt(s, b, shotDmg * crowdMul * this.hitMul(s, b));
              applyStatuses(b, st, s, baseFireCd);
            }
          }
          continue;
        }

        const aliveForTarget = b => inR(b) && b.left - (b.inFlight || 0) > EPS;
        const pickBetter = (cur, cand) => {
          if (!cur) return cand;
          if (st.targetLowHp) {
            if (cand.left < cur.left - EPS) return cand;
            if (Math.abs(cand.left - cur.left) <= EPS && cand.x > cur.x) return cand;
            return cur;
          }
          if (cand.x > cur.x + EPS) return cand;
          if (Math.abs(cand.x - cur.x) <= EPS && cand.id < cur.id) return cand;
          return cur;
        };

        let tg = null;
        if (st.atk === 'bullet' && !st.pierceShield) {
          let tpAlive = null, tpAny = null;
          for (const b of act) if (inR(b) && BAL.buyers[b.type].tauntBullet && !b.spotted) {
            if (aliveForTarget(b)) tpAlive = pickBetter(tpAlive, b);
            tpAny = pickBetter(tpAny, b);
          }
          tg = tpAlive || tpAny;
        }
        if (!tg) {
          if (!st.targetLowHp && s.target && s.target.state === 'walking' && aliveForTarget(s.target)) {
            tg = s.target;
          } else {
            for (const b of act) if (aliveForTarget(b)) tg = pickBetter(tg, b);
          }
          if (!tg) {
            if (!st.targetLowHp && s.target && s.target.state === 'walking' && inR(s.target)) tg = s.target;
            else for (const b of act) if (inR(b)) tg = pickBetter(tg, b);
          }
        }
        s.target = tg;
        if (!tg) continue;
        s.targets.push(tg);
        if (s.cd > EPS) continue;
        s.cd = fireCd; s.fireSeq++;

        if (st.chain) {
          const bonusJumps = tg.wetT > EPS ? 2 : 0;
          const totalJumps = (st.chain.n || 3) + bonusJumps;
          const near = act.filter(o => o !== tg && o.left > EPS && Math.abs(o.x - tg.x) <= st.chain.r)
            .sort((a, b) => Math.abs(a.x - tg.x) - Math.abs(b.x - tg.x) || a.id - b.id)
            .slice(0, totalJumps - 1);
          const chainTargets = [tg].concat(near);
          s.targets = chainTargets; s.lastFireKind = 'chain'; s.lastTargets = chainTargets.slice();
          this.hurt(s, tg, shotDmg * this.hitMul(s, tg));
          if (st.stun) applyStun(tg, st.stun);
          for (const o of near) {
            this.hurt(s, o, shotDmg * st.chain.k * this.hitMul(s, o));
            if (st.stun) applyStun(o, st.stun);
          }
          continue;
        }

        if (st.kb) {
          s.kbT = (s.kbT || 0) + baseFireCd;
          if (s.kbT >= st.kb.every) {
            s.kbT = 0; s.kbAt = this.t;
            if (tg.type !== 'tank' && (tg.kbN || 0) < 3) {
              tg.kbN = (tg.kbN || 0) + 1;
              tg.x = Math.max(0, tg.x - st.kb.dist);
            }
          }
        }

        let isCrit = false;
        if (st.crit) { s.shotN++; isCrit = (s.shotN % st.crit.every === 0); }
        const kind = st.projKind || 'bullet';
        const [minD, maxD] = PROJ_DUR[kind] || [0.10, 0.25];
        const spd = PROJ_SPEED[kind] || 13;
        const dist = Math.hypot(tg.x - s.x, s.d);
        const dur = Math.max(minD, Math.min(maxD, dist / spd));
        const estDmg = shotDmg * this.hitMul(s, tg) * (isCrit ? st.crit.mult : 1);
        tg.inFlight = (tg.inFlight || 0) + estDmg;
        const br = (s.ref.up || '')[0] || null;
        s.lastFireKind = kind; s.lastTargets = [tg];
        this.projs.push({
          id: ++this.projId, shop: s, kind, tg, hitX: tg.x, t: 0, dur,
          shotDmg, estDmg, isCrit, br, splashR: st.splash ? st.splash.r : 0, fireCd: baseFireCd,
        });
      }

      // Горение и яд (горение ×2 по маслу)
      for (const b of act) {
        if (b.left <= EPS) continue;
        if (b.burnT > 0) {
          const oilMul = b.oilT > EPS ? 2.0 : 1.0;
          const bdmg = b.burnDps * oilMul * vsArmor('fire', b.type) * dt * (1 + (b.brittle || 0)) * (b.spotMul || 1) * (b.wardMul || 1);
          b.left -= bdmg;
          if (b.burnSource) { b.burnSource.dealt += bdmg; b.lastHitShop = b.burnSource; }
          b.burnT -= dt;
          if (b.burnT <= EPS) { b.burnT = 0; b.burnDps = 0; b.burnSource = null; }
        }
        if (b.left > EPS && b.poisonT > 0) {
          const pdmg = b.poisonDps * vsArmor('acid', b.type) * dt * (1 + (b.brittle || 0)) * (b.spotMul || 1) * (b.wardMul || 1);
          b.left -= pdmg;
          if (b.poisonSource) { b.poisonSource.dealt += pdmg; b.lastHitShop = b.poisonSource; }
          b.poisonT -= dt;
          if (b.poisonT <= EPS) { b.poisonT = 0; b.poisonDps = 0; b.poisonSource = null; b.poisonSpreadR = 0; }
        }
      }

      // Регенерация и лечение врагов
      for (const b of act) {
        if (b.left <= EPS) continue;
        const B = BAL.buyers[b.type];
        if (B.regen) b.left = Math.min(b.desire, b.left + B.regen * b.desire * dt);
        if (b.heal) for (const o of act) if (o !== b && o.left > EPS && Math.abs(o.x - b.x) <= B.heal.r) o.left = Math.min(o.desire, o.left + b.heal * dt);
      }

      // Смерть (включая взрыв масла, перескок яда, деление матрёшки, бонус копилки/кассы), движение и прорыв
      const spawned = [];
      const still = [];
      for (const b of act) {
        const B = BAL.buyers[b.type];
        if (b.left <= EPS) {
          if (B.smoke && !b.smoked && b.x >= B.smoke.minDeathX) triggerSmoke(b);
          // Взрыв промасленного врага (ветка Масло-B)
          if (b.oilExplodePct > 0) {
            const exDmg = b.desire * b.oilExplodePct;
            const exR = b.oilExplodeR || 1.1;
            for (const o of act) {
              if (o !== b && o.left > EPS && Math.abs(o.x - b.x) <= exR) {
                this.hurt(null, o, exDmg * vsArmor('fire', o.type), { atk: 'fire', noCombo: true });
              }
            }
            this.impacts.push({ id: ++this.fxId, kind: 'comboBlast', x: b.x, tgId: b.id, r: exR, t: this.t });
          }
          // Перескок яда (ветка Кислота-B)
          if (b.poisonSpreadR > 0 && b.poisonT > 0 && b.poisonDps > 0) {
            let nxt = null, bd = b.poisonSpreadR;
            for (const o of act) {
              if (o === b || o.left <= EPS) continue;
              const d = Math.abs(o.x - b.x);
              if (d <= bd) { bd = d; nxt = o; }
            }
            if (nxt) {
              if (b.poisonDps >= nxt.poisonDps || nxt.poisonT <= EPS) {
                nxt.poisonDps = b.poisonDps;
                nxt.poisonSource = b.poisonSource;
              }
              nxt.poisonT = Math.max(nxt.poisonT, b.poisonT);
              nxt.poisonSpreadR = Math.max(nxt.poisonSpreadR || 0, b.poisonSpreadR);
            }
          }
          // Деление (Матрёшка / Делитель)
          if (B.split && !b.didSplit) {
            b.didSplit = true;
            const cnt = B.split.count || 2;
            const hpPct = B.split.hpPct || 0.35;
            for (let k = 0; k < cnt; k++) {
              const jx = (k - (cnt - 1) / 2) * 0.14;
              const child = this.initBuyer({
                id: this.nextBuyerId++,
                type: 'mini',
                spawn: this.t,
                speed: BAL.buyers.mini.speed,
                desire: Math.max(0.5, b.desire * hpPct),
                wallet: 0,
                from: b.from,
                intr: null,
              }, Math.max(0, Math.min(this.L - 0.15, b.x + jx)));
              child.didSplit = true;
              spawned.push(child);
            }
          }
          // Награда за убийство (с учётом Копилки и клетки Касса)
          let reward = b.wallet;
          const killer = b.lastHitShop;
          if (reward > 0 && killer) {
            reward *= (1 + (killer.st.killGoldMul || 0)) * (killer.goldMul || 1);
          }
          b.left = 0; b.state = 'satisfied';
          this.income += reward; this.sat++;
          ev.push({ k: 'sat', b, reward });
          continue;
        }
        // Защита от бесконечной волны: после 4 минут враги бегут вперёд ×2
        const rush = this.t > 240;
        const slowed = (B.slowFloor != null) ? Math.max(B.slowFloor, b.slow) : b.slow;
        const sp = b.stunT > EPS && !rush
          ? 0
          : b.speed * (rush ? 2 : slowed) * (b.haste || 1);
        b.x += sp * dt;
        if (b.x >= this.L - EPS) { b.state = 'complainer'; this.comp++; this.unmet += b.left; ev.push({ k: 'comp', b }); continue; }
        still.push(b);
      }
      for (const ch of spawned) still.push(ch);
      this.active = still;
      this.t += dt;
      return ev;
    }

    run(maxT = 600) { while (!this.finished() && this.t < maxT) this.step(); return this; }
  }

  // ---------------------------------------------------------------- состояние матча
  function newSide(name, isBot, mode, rollSeed) {
    const isProphet = !mode || mode === 'prophet' || !KITS[mode];
    const rsObj = { s: (rollSeed >>> 0) || 12345 };
    const palette = isProphet ? rollPalette(rsObj, null) : KITS[mode].palette.slice();
    return {
      name, isBot,
      mode: isProphet ? 'prophet' : mode,
      palette,
      rerollsLeft: isProphet ? (BAL.rerollsMax || 2) : 0,
      rollRs: rsObj.s,
      coins: BAL.eco.startCoins, influence: BAL.eco.startInfluence, conn: 0, bonus: 0,
      trust: BAL.council.trust, trustMax: BAL.council.trust,
      upg: { reception: 0, authority: 0, heralds: 0 },
      shops: [], nextId: 1, ordered: [], incoming: [], earnedTotal: 0, history: [],
      street: null, council: null, stats: null,
    };
  }
  function newGame(seed, opts) {
    opts = opts || {};
    const s0 = (seed >>> 0) || 12345;
    const mode = opts.mode || 'prophet';
    const isGuest = !!opts.isGuest;
    const seedA = ((s0 ^ 0x1B873593) >>> 0) || 11111;
    const seedB = ((s0 ^ 0x85EBCA6B) >>> 0) || 22222;
    const g = {
      day: 1, phase: 'morning',
      seed: s0, rs: s0,
      mode: (!mode || mode === 'prophet' || !KITS[mode]) ? 'prophet' : mode,
      tiles: genTiles(s0),
      morningLeft: BAL.eco.morningTime, dayTime: 0,
      sides: [
        newSide('Вы', false, mode, isGuest ? seedB : seedA),
        newSide('Бот', true, mode, isGuest ? seedA : seedB),
      ],
      zeroAt: [null, null], over: null, fx: [],
    };
    snapMorning(g);
    return g;
  }
  function snapMorning(g) {
    g.snap = g.sides.map(s => ({
      influence: s.influence,
      palette: s.palette ? s.palette.slice() : [],
      shops: s.shops.map(x => Object.assign({}, x)),
    }));
  }
  const shopAt = (s, col, side, row) => s.shops.find(x => x.col === col && x.side === side && x.row === row);
  const ok = (msg) => ({ ok: true, msg }), no = (msg) => ({ ok: false, msg });
  const level = up => up ? 2 : 1;
  const nextUp = (up, branch) => (!up && (branch === 'a' || branch === 'b')) ? branch : null;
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
        if (!a.anyTower && s.palette && !s.palette.includes(a.type)) return no('Этой башни нет в вашем наборе');
        if (a.row < 1 || a.row > BAL.street.rows || a.col < 0 || a.col >= BAL.street.length) return no('Нет такой клетки');
        if (shopAt(s, a.col, a.side, a.row)) return no('Клетка занята');
        if (s.coins < S.cost) return no('Не хватает золота');
        s.coins -= S.cost;
        const sh = {
          id: s.nextId++, type: a.type, up: false,
          col: a.col, side: a.side, row: a.row,
          builtDay: g.day, invested: S.cost, spentTodayDay: g.day, spentToday: S.cost,
        };
        s.shops.push(sh);
        return ok(sh);
      }
      case 'upgrade': {
        const sh = s.shops.find(x => x.id === a.id); if (!sh) return no('Нет башни');
        const next = nextUp(sh.up, a.branch);
        if (!next) return no(sh.up ? 'Башня уже улучшена' : 'Выберите улучшение');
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
      case 'reroll': {
        if (s.mode !== 'prophet') return no('Переброс только в режиме «Пророк»');
        if ((s.rerollsLeft || 0) <= 0) return no('Перебросы закончились');
        s.rerollsLeft--;
        const rsObj = { s: (s.rollRs >>> 0) || 12345 };
        s.palette = rollPalette(rsObj, s.palette);
        s.rollRs = rsObj.s;
        return ok(s.palette.slice());
      }
      case 'conn': {
        const c = BAL.eco.connCost(s.conn); if (s.coins < c) return no('Не хватает золота');
        s.coins -= c; s.conn++; return ok();
      }
      case 'intrigue': {
        const I = INTR[a.id]; if (!I) return no('Нет такого наёмника');
        if (s.influence < I.cost) return no('Не хватает энергии');
        s.influence -= I.cost; s.ordered.push(I.id); s.bonus += I.bonus; return ok();
      }
      case 'council': {
        const U = BAL.council.upgrades[a.id], lv = s.upg[a.id];
        if (!U || lv >= U.costs.length) return no('Максимальный уровень');
        if (s.influence < U.costs[lv]) return no('Не хватает энергии');
        s.influence -= U.costs[lv]; s.upg[a.id]++; s.bonus += U.bonus || 0;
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
      s.street = new Street(s.shops, dayBuyers(g.day, s.incoming, 1 - i), BAL.dt, g.tiles);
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
            const reward = e.reward != null ? e.reward : b.wallet;
            s.coins += reward; s.earnedTotal += reward; s.stats.earned += reward; s.stats.sat++;
            if (reward > 0) g.fx.push({ side: i, kind: 'coin', x: b.x, v: reward, t: 0, id: b.id, type: b.type });
          } else {
            s.stats.comp++; c.queue.push(b); s.stats.leakT[b.type] = (s.stats.leakT[b.type] || 0) + 1;
            g.fx.push({ side: i, kind: 'comp', x: b.x, t: 0, id: b.id });
            if (b.from != null && b.wallet > 0) {
              const o = g.sides[b.from]; o.coins += b.wallet; o.earnedTotal += b.wallet; o.stats.rewards += b.wallet;
            }
          }
        }
      }
      if (!c.serving && c.queue.length) {
        c.serving = c.queue.shift();
        c.total = c.left = BAL.buyers[c.serving.type].serve / BAL.council.upgrades.reception.values[s.upg.reception];
      }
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
      if (z[0] != null && z[1] != null) return finish(g, null, 'Обе Базы пали одновременно');
      const loser = z[0] != null ? 0 : 1;
      return finish(g, 1 - loser, loser === 0 ? 'Ваша База пала' : 'База соперника пала');
    }
    if (g.sides.every(s => s.council.done)) evening(g);
  }

  function evening(g) {
    g.sides.forEach(s => {
      const bankBonus = s.shops.reduce((a, sh) => a + (stats(sh.type, sh.up).waveGold || 0), 0);
      const inc = BAL.eco.baseIncome + s.bonus + bankBonus;
      const infl = BAL.eco.influencePerDay + s.conn;
      const cleanBonus = s.stats.comp === 0 ? (BAL.eco.cleanBase + BAL.eco.cleanPerDay * g.day) : 0;
      s.coins += inc + cleanBonus; s.earnedTotal += inc + cleanBonus; s.influence += infl;
      const regen = Math.min(BAL.council.upgrades.heralds.values[s.upg.heralds], s.trustMax - s.trust);
      s.trust += Math.max(0, regen);
      s.history.push(Object.assign({ day: g.day, income: inc, bankBonus, cleanBonus, infl, regen: Math.max(0, regen), incoming: s.incoming.slice() }, s.stats));
      s.street = null;
    });
    g.phase = 'evening';
    if (g.day >= DAYS) {
      const [a, b] = g.sides, ta = Math.round(a.trust * 10), tb = Math.round(b.trust * 10);
      if (ta !== tb) return finish(g, ta > tb ? 0 : 1, 'Все волны отбиты: ' + (ta > tb ? 'ваша База' : 'База соперника') + ' целее');
      const ea = Math.round(a.earnedTotal), eb = Math.round(b.earnedTotal);
      if (ea !== eb) return finish(g, ea > eb ? 0 : 1, 'Прочность Баз равная, решило золото');
      return finish(g, null, 'Прочность и золото равны');
    }
  }
  function nextMorning(g) {
    if (g.phase !== 'evening' || g.over) return;
    g.day++; g.phase = 'morning'; g.morningLeft = BAL.eco.morningTime; snapMorning(g);
  }
  function finish(g, winner, why) { g.phase = 'over'; g.over = { winner, why }; }

  // ---------------------------------------------------------------- умный бот
  function evalShops(shops, day, margin, threat, tiles) {
    const st = new Street(shops, dayBuyers(day, threat || [], 0, margin), 0.1, tiles).run(180);
    return st.income - 2.5 * st.unmet - 3 * st.comp;
  }
  function candidateCells(s, tiles) {
    const free = allCells().filter(c => !shopAt(s, c.col, c.side, c.row));
    const specials = (tiles || []).filter(t => !shopAt(s, t.col, t.side, t.row));
    const normal = free.filter(c => !tileAt(tiles, c.col, c.side, c.row));
    normal.sort((a, b) => (a.row - b.row) * 3 + Math.abs(a.col - 4.5) - Math.abs(b.col - 4.5) || a.side - b.side);
    const out = specials.slice(0, 4);
    for (const c of normal.filter(x => x.row === 1).slice(0, 3)) out.push(c);
    if (out.length < 4) for (const c of normal.filter(x => x.row === 2).slice(0, 2)) out.push(c);
    return out;
  }
  function capacity(s) {
    const cap = {};
    for (const bt of Object.keys(BAL.buyers)) {
      cap[bt] = s.shops.reduce((a, sh) => {
        const st = stats(sh.type, sh.up);
        return a + (st.atk ? st.rate * vsArmor(st.atk, bt) : 0);
      }, 0);
    }
    return cap;
  }
  function botMorning(g, si, style, opts) {
    style = style || 'balanced'; opts = opts || {};
    const s = g.sides[si], o = (g.snap && g.snap[1 - si]) || g.sides[1 - si], day = g.day, U = BAL.council.upgrades;
    const allowed = (opts.types || s.palette || TYPES).filter(t => BAL.shops[t]);
    const aggro = style === 'aggressive' ? 1 : style === 'defensive' ? 0.35 : 0.7;

    // 1. Защита Базы при просадке
    const low = s.trust < s.trustMax * (style === 'defensive' ? 0.9 : 0.7);
    if (low) {
      for (const id of ['reception', 'heralds', 'authority']) {
        const lv = s.upg[id];
        if (lv < 3 && s.influence >= U[id].costs[lv]) { act(g, si, { kind: 'council', id }); break; }
      }
    }

    // 2. Постройка и улучшения башен под текущую волну (жадный перебор с учётом особых клеток)
    const margin = 1.1;
    const can = BAL.intrigues.filter(I => I.cost <= o.influence).pop();
    const threat = can && day <= 3 ? [can.id] : [];
    const maxIter = 5;
    for (let iter = 0; iter < maxIter; iter++) {
      const base = evalShops(s.shops, day, margin, threat, g.tiles);
      let best = null;
      const consider = (a, cost, shops) => {
        if (cost > s.coins) return;
        const gain = evalShops(shops, day, margin, threat, g.tiles) - base;
        const v = gain / Math.max(10, cost);
        if (gain > 1 && (!best || v > best.v)) best = { a, v };
      };
      const cands = candidateCells(s, g.tiles);
      for (const c of cands) for (const t of allowed) {
        const st = stats(t, false);
        if (c.row === 2 && !st.aura && !st.spotlight && st.range < 2.9) continue;
        consider({ kind: 'build', type: t, col: c.col, side: c.side, row: c.row }, BAL.shops[t].cost,
          s.shops.concat([{ type: t, up: false, col: c.col, side: c.side, row: c.row }]));
      }
      for (const sh of s.shops) {
        if (sh.up) continue;
        for (const br of ['a', 'b']) {
          const nx = nextUp(sh.up, br);
          if (!nx) continue;
          consider({ kind: 'upgrade', id: sh.id, branch: br }, BAL.shops[sh.type].ups[nx].cost,
            s.shops.map(x => x === sh ? Object.assign({}, x, { up: nx }) : x));
        }
      }
      if (!best) break;
      act(g, si, best.a);
    }

    // 3. Завод (аналог шахты: +1 энергия за волну)
    const wantConn = style === 'aggressive' ? 4 : 3;
    if (day <= 10 && s.conn < wantConn && s.coins >= BAL.eco.connCost(s.conn) + 25) {
      act(g, si, { kind: 'conn' });
    }

    // 4. Запас золота: ставим дорогие башни / улучшаем имеющиеся
    for (let k = 0; k < 4 && s.coins > 130; k++) {
      const unup = s.shops.find(x => !x.up && Math.min(BAL.shops[x.type].ups.a.cost, BAL.shops[x.type].ups.b.cost) < s.coins - 45);
      if (unup && k % 2 === 0) {
        const sc = b => evalShops(s.shops.map(x => x === unup ? Object.assign({}, x, { up: b }) : x), day, margin, threat, g.tiles);
        const br = s.coins >= BAL.shops[unup.type].ups.a.cost && (s.coins < BAL.shops[unup.type].ups.b.cost || sc('a') >= sc('b')) ? 'a' : 'b';
        if (act(g, si, { kind: 'upgrade', id: unup.id, branch: br }).ok) continue;
      }
      const c = candidateCells(s, g.tiles)[0];
      if (!c) break;
      const affordable = allowed.filter(t => BAL.shops[t].cost <= s.coins - 45 && (c.row === 1 || stats(t, false).aura || stats(t, false).spotlight || stats(t, false).range >= 2.9));
      if (!affordable.length) break;
      affordable.sort((a, b) => BAL.shops[b].cost - BAL.shops[a].cost);
      if (!act(g, si, { kind: 'build', type: affordable[0], col: c.col, side: c.side, row: c.row }).ok) break;
    }

    // 5. Наёмники: подбираем контр-подлянку под оборону соперника
    const curTag = BAL.waves.days[day - 1].tag;
    const nextTag = day < DAYS ? BAL.waves.days[day].tag : null;
    const saveForBig = style === 'aggressive' && day >= 3 && day < DAYS && s.influence < 11
      && curTag !== 'boss' && curTag !== 'peak'
      && (nextTag === 'boss' || nextTag === 'peak' || day % 3 !== 0);
    const skipMercs = saveForBig && rand(g) < 0.7;
    if (day >= 2 && !opts.noMercs && !skipMercs && rand(g) < aggro) {
      const reserve = low ? 3 : 0, cap = capacity(o);
      const wDay = BAL.waves.days[day - 1], oppShops = o.shops || [];
      const nBullets = oppShops.filter(x => x.type === 'mg' || x.type === 'water' || x.type === 'bank').length;
      const nSlow = oppShops.filter(x => x.type === 'glue' || x.type === 'water').length;
      const nSplash = oppShops.filter(x => x.type === 'flame' || x.type === 'bomb' || x.type === 'shock').length;
      const nExpensive = oppShops.filter(x => (x.invested || BAL.shops[x.type].cost) >= 115 || !!x.up).length;
      const hasType = t => wDay.groups.some(([gt]) => gt === t);
      const isBoss = curTag === 'boss' || hasType('tank');
      const isHeavyWave = isBoss || (curTag === 'peak' && (hasType('armored') || hasType('tank')));
      const isFastOrCrowd = curTag === 'crowd' || hasType('runner') || hasType('grunt');

      for (let k = 0; k < 2; k++) {
        const mercOpts = BAL.intrigues.filter(I => I.cost <= s.influence - reserve);
        if (!mercOpts.length) break;
        let best = null, bv = -1;
        for (const I of mercOpts) {
          const bt = I.groups[I.groups.length - 1][0];
          let score = 1;
          if (I.id === 'shield') score = 1.0 + nBullets * 0.7 + (nBullets >= 2 ? 0.45 : 0);
          else if (I.id === 'jammer') score = 0.8 + (nExpensive > 0 ? 1.1 + Math.min(1.0, nExpensive * 0.35) : 0);
          else if (I.id === 'matryoshka') score = 1.0 + (nSplash === 0 ? 1.1 : 0.3);
          else if (I.id === 'juggernaut') score = 1.0 + (isBoss ? 1.5 : 0) + (isHeavyWave ? 0.9 : 0) + (oppShops.length >= 4 ? 0.4 : 0);
          else if (I.id === 'booster') score = 1.0 + (nSlow === 0 ? 0.9 : 0) + (isFastOrCrowd ? 0.8 : 0);
          else if (I.id === 'kamikaze') score = 1.0 + (nSlow === 0 ? 0.9 : 0) + (isFastOrCrowd ? 0.65 : 0);
          const dupMul = s.ordered.includes(I.id) && I.id !== 'jammer' && I.id !== 'kamikaze' ? 0.45 : 1;
          const costMul = style === 'aggressive' ? Math.pow(I.cost, 0.45) : Math.pow(I.cost, 0.25);
          const v = score * costMul * (1 + 2 / (1 + cap[bt])) * dupMul * (0.85 + 0.3 * rand(g));
          if (v > bv) { bv = v; best = I; }
        }
        act(g, si, { kind: 'intrigue', id: best.id });
        if (rand(g) > aggro) break;
      }
    }

    // 6. Остаток энергии — Базе
    if (s.influence >= 3 && style === 'defensive') {
      for (const id of ['reception', 'authority', 'heralds']) {
        const lv = s.upg[id];
        if (lv < 3 && s.influence >= U[id].costs[lv]) { act(g, si, { kind: 'council', id }); break; }
      }
    }
  }

  return {
    ARMOR, ATTACK, TILES, TIERS, KITS, COMBOS, BAL,
    TYPES, INTR, DAYS,
    rand, stats, cellPos, vsArmor, mult, allCells, tileAt,
    genTiles, rollPalette,
    dayScale, walletScale, dayBuyers, waveSummary,
    Street, newGame, snapMorning, shopAt, level, nextUp, refund,
    act, startDay, tick, evening, nextMorning, botMorning,
  };
})();
if (typeof module !== 'undefined') module.exports = Core;
