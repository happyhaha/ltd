// Застава — детерминированный 2D автобатлер в духе Warcraft III: Legion TD Mega.
// Работает и в браузере (глобальный Core), и в Node (module.exports).
const Core = (function () {
  'use strict';
  const EPS = 1e-9;

  const B = typeof Balance !== 'undefined' ? Balance : require('./data/balance.js');
  const {
    GRID, DT, ARMOR, ATTACK, COMBAT, SCALES,
    RACES, RACE_BY_ID, FIGHTERS, PROPHET, MERCS, MERC_BY_ID, WAVES, ECONOMY, ENABLED_RACES,
  } = B;
  const MAX_WAVES = WAVES.length; // 31

  // ---------------------------------------------------------------- утилиты и PRNG
  function rngStep(state) {
    let s = (state + 0x6D2B79F5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return { s, v: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
  }
  function rand(g) {
    const r = rngStep(g.rs);
    g.rs = r.s;
    return r.v;
  }
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  // Формула снижения урона от брони Warcraft III (0.06 за единицу брони)
  function armorReduction(armor) {
    if (armor >= 0) return 1 - (0.06 * armor) / (1 + 0.06 * armor);
    return 2 - Math.pow(0.94, -armor);
  }
  function typeMultiplier(atkType, armorType) {
    const row = COMBAT.damageMatrix[atkType];
    if (!row) return 1;
    const m = row[armorType];
    return typeof m === 'number' ? m : 1;
  }
  function calcDamage(rawDmg, atkType, targetArmor, targetArmorType) {
    return rawDmg * typeMultiplier(atkType, targetArmorType) * armorReduction(targetArmor);
  }

  function cellCenter(col, row) {
    return {
      x: col * GRID.cell + GRID.cell / 2,
      y: GRID.buildY0 + row * GRID.cell + GRID.cell / 2,
    };
  }

  function scaleCfg(scale) {
    return SCALES[scale === 3 ? 3 : 1];
  }

  function mercUnlocked(m, wave) {
    return wave >= m.unlockWave || (m.bossWaveEarlyUnlock != null && wave === m.bossWaveEarlyUnlock);
  }

  function unitAt(side, col, row) {
    return side.units.find(u => u.col === col && u.row === row) || null;
  }
  function foodUsed(side) {
    let sum = 0;
    for (const u of side.units) sum += FIGHTERS[u.typeId].foodCost;
    return sum;
  }
  function armyValue(side) {
    let sum = 0;
    for (const u of side.units) sum += FIGHTERS[u.typeId].cost.totalGold;
    return sum;
  }
  function lumberPerSec(side) {
    return (side.wisps * (ECONOMY.wispBaseHarvest + side.lumberLv)) / ECONOMY.wispCycleSec;
  }
  function kingState(side, cfg) {
    return {
      hp: side.kingHp,
      maxHp: side.kingMaxHp,
      regen: cfg.kingRegen + side.kingUpg.regen * cfg.kingUpgRegenStep,
      dmgMin: cfg.kingDmgMin + side.kingUpg.atk * cfg.kingUpgAtkStep,
      dmgMax: cfg.kingDmgMax + side.kingUpg.atk * cfg.kingUpgAtkStep,
      cd: cfg.kingCd,
      range: cfg.kingRange,
      armor: cfg.kingArmor,
      healsLeft: side.healsLeft,
      healPct: cfg.healPct,
    };
  }
  function refund(g, unit) {
    const cur = unit.spentWave === g.wave ? (unit.spentAmount || 0) : (unit.builtWave === g.wave ? unit.invested : 0);
    const older = Math.max(0, unit.invested - cur);
    return cur + Math.floor(older / 2);
  }
  function waveSummary(waveNum, scale) {
    const w = WAVES[clamp(waveNum - 1, 0, MAX_WAVES - 1)];
    const cfg = scaleCfg(scale);
    const count = cfg.id === 3 ? w.scale3x.count : w.classic1x.count;
    return {
      wave: w.wave,
      unitId: w.unitId,
      name: w.name,
      nameRu: w.nameRu,
      isBoss: w.isBoss,
      isAir: w.isAir,
      isRanged: w.isRanged,
      isEndless: w.isEndless,
      count,
      bounty: w.classic1x.bounty,
      clearBonus: w.oze.clearBonus * cfg.clearBonusMul,
      recommendedValue: Math.round(w.oze.recommendedValue * (cfg.id === 3 ? 0.35 : 0.12)),
      stats: w.stats,
    };
  }

  // ---------------------------------------------------------------- Арена боя (живой 2D-автобатлер)
  const PROJ_SPEED = {
    pierce: 980,
    normal: 850,
    magic: 900,
    siege: 740,
    chaos: 920,
    hero: 1200,
  };

  function isTrueMelee(range) { return range <= 128; }
  function isReachMelee(range) { return range > 128 && range <= 200; }

  class Arena {
    constructor(placedUnits, waveNum, incomingMercIds, kingSt, cfg, waveSeed) {
      this.wave = waveNum;
      this.cfg = cfg || SCALES[1];
      this.dt = DT;
      this.t = 0;
      this.W = GRID.width;
      this.H = GRID.height;
      // Независимый локальный PRNG с одинаковым сидом для обеих линий одной волны —
      // гарантирует точную зеркальность в P2P-мультиплеере!
      this.rs = ((waveSeed >>> 0) ^ Math.imul(waveNum, 2654435761)) >>> 0;
      if (!this.rs) this.rs = 1337;

      this.nextUid = 1;
      this.nextProjId = 1;
      this.nextFxId = 1;
      this.units = [];
      this.projs = [];
      this.fx = [];
      this.kills = 0;
      this.leaks = 0;
      this.goldEarned = 0;
      this.healsUsed = 0;
      this.kingDmgTaken = 0;
      this.defendersAlive = 0;
      this.attackersAlive = 0;

      // 1. Оживляем защитников на исходных клетках сетки
      const sortedPlaced = placedUnits.slice().sort((a, b) => (a.row - b.row) || (a.col - b.col) || ((a.id || 0) - (b.id || 0)));
      for (const pu of sortedPlaced) {
        const f = FIGHTERS[pu.typeId];
        if (!f) continue;
        const pos = cellCenter(pu.col, pu.row);
        const s = f.stats;
        const u = {
          id: this.nextUid++,
          refId: pu.id || 0,
          team: 0,
          kind: 'fighter',
          typeId: f.id,
          name: f.nameRu,
          x: pos.x,
          y: pos.y,
          r: f.radius,
          hp: s.hp,
          maxHp: s.hp,
          hpRegen: s.hpRegen || 0,
          armor: s.armor,
          armorType: s.armorType,
          dmgMin: s.damageMin,
          dmgMax: s.damageMax,
          attackType: s.attackType,
          attackCd: s.attackCooldown > 0 ? s.attackCooldown : 1,
          range: s.range,
          isRanged: s.range > 200,
          isFlying: !!s.isFlying,
          moveSpeed: s.moveSpeed > 0 ? s.moveSpeed : 270,
          splash: s.splash || null,
          bounce: s.bounce || null,
          isBoss: false,
          immovable: false,
          bounty: 0,
          mana: f.id === 'h00X' ? 0 : (f.id === 'h11Y' ? 0 : (s.manaStart || 0)),
          maxMana: f.id === 'h00X' ? 9 : (f.id === 'h11Y' ? 4 : (s.mana || 0)),
          surgeCd: 0,
          cd: 0,
          targetId: 0,
          auraDmgMul: 1,
          auraRegen: 0,
          slowMul: 1,
          slowT: 0,
          poisonDps: 0,
          poisonT: 0,
          withdrawUsed: false,
          withdrawT: 0,
          hitT: 0,
          alive: true,
          leaked: false,
          fromMerc: false,
          dealt: 0,
        };
        this.units.push(u);
      }

      // 2. Король — неподвижная финальная линия обороны
      this.king = {
        id: this.nextUid++,
        refId: 0,
        team: 0,
        kind: 'king',
        typeId: 'king',
        name: 'Король',
        x: GRID.kingX,
        y: GRID.kingY,
        r: GRID.kingRadius,
        hp: kingSt.hp,
        maxHp: kingSt.maxHp,
        hpRegen: kingSt.regen,
        armor: kingSt.armor,
        armorType: 'hero',
        dmgMin: kingSt.dmgMin,
        dmgMax: kingSt.dmgMax,
        attackType: 'hero',
        attackCd: kingSt.cd,
        range: kingSt.range,
        isRanged: true,
        isFlying: false,
        moveSpeed: 0,
        splash: null,
        bounce: null,
        isBoss: false,
        immovable: true,
        bounty: 0,
        mana: 0,
        maxMana: 0,
        surgeCd: 0,
        cd: 0,
        targetId: 0,
        auraDmgMul: 1,
        auraRegen: 0,
        slowMul: 1,
        slowT: 0,
        poisonDps: 0,
        poisonT: 0,
        withdrawUsed: false,
        withdrawT: 0,
        hitT: 0,
        alive: kingSt.hp > 0,
        leaked: false,
        fromMerc: false,
        healsLeft: kingSt.healsLeft,
        healPct: kingSt.healPct,
        dealt: 0,
      };
      this.units.push(this.king);

      // 3. Очередь врагов: крипы волны + наёмники соперника
      this.pending = [];
      const w = WAVES[clamp(waveNum - 1, 0, MAX_WAVES - 1)];
      const waveCount = this.cfg.id === 3 ? w.scale3x.count : w.classic1x.count;
      const colsPerRow = Math.min(8, Math.max(1, Math.ceil(Math.sqrt(waveCount * 2.2))));
      const xSpan = 832; // [96..928]
      for (let i = 0; i < waveCount; i++) {
        const col = i % colsPerRow;
        const row = Math.floor(i / colsPerRow);
        const x = colsPerRow === 1 ? this.W / 2 : 96 + (col / (colsPerRow - 1)) * xSpan;
        const y = clamp(GRID.spawnTop + row * 48 + (col % 2) * 14, w.radius, GRID.spawnBot + 40);
        this.pending.push({
          spawn: i * this.cfg.spawnIv,
          kind: 'creep',
          typeId: w.unitId,
          name: w.nameRu,
          stats: w.stats,
          radius: w.radius,
          bounty: w.classic1x.bounty,
          isBoss: w.isBoss,
          fromMerc: false,
          x,
          y,
        });
      }

      if (incomingMercIds && incomingMercIds.length) {
        const front = [];
        const back = [];
        for (const mid of incomingMercIds) {
          const m = MERC_BY_ID[mid];
          if (!m) continue;
          if (m.stats.range > 200) back.push(m); else front.push(m);
        }
        front.forEach((m, idx) => {
          const slot = (idx % 6);
          const x = 180 + slot * 130;
          const y = 260 + Math.floor(idx / 6) * 44;
          this.pending.push({
            spawn: 0.05 + idx * 0.08,
            kind: 'merc',
            typeId: m.id,
            name: m.nameRu,
            stats: m.stats,
            radius: m.radius,
            bounty: m.bounty,
            isBoss: false,
            fromMerc: true,
            x,
            y,
          });
        });
        back.forEach((m, idx) => {
          const slot = (idx % 6);
          const x = 220 + slot * 116;
          const y = 90 + Math.floor(idx / 6) * 44;
          this.pending.push({
            spawn: 0.45 + idx * 0.1,
            kind: 'merc',
            typeId: m.id,
            name: m.nameRu,
            stats: m.stats,
            radius: m.radius,
            bounty: m.bounty,
            isBoss: false,
            fromMerc: true,
            x,
            y,
          });
        });
      }

      this.pending.sort((a, b) => a.spawn - b.spawn || (a.fromMerc ? 1 : 0) - (b.fromMerc ? 1 : 0));
      this.pi = 0;
      this.recountAlive();
    }

    rand() {
      const r = rngStep(this.rs);
      this.rs = r.s;
      return r.v;
    }

    recountAlive() {
      let def = 0;
      let atk = 0;
      for (const u of this.units) {
        if (!u.alive) continue;
        if (u.team === 0 && u.kind === 'fighter') def++;
        else if (u.team === 1) atk++;
      }
      this.defendersAlive = def;
      this.attackersAlive = atk;
    }

    inAttackRange(u, v) {
      if (!u.alive || !v.alive) return false;
      const dist = Math.hypot(v.x - u.x, v.y - u.y);
      if (u.kind === 'king') {
        const leakOk = v.y >= GRID.kingEngageY || this.defendersAlive === 0;
        return leakOk && dist <= u.range + u.r + v.r;
      }
      if (!u.isRanged) {
        const gap = isTrueMelee(u.range) ? 24 : 65;
        return dist <= u.r + v.r + gap;
      }
      return dist <= u.range + u.r + v.r;
    }

    finished() {
      if (this.king.hp <= EPS) return true;
      if (this.pi >= this.pending.length && this.attackersAlive === 0) return true;
      if (this.t >= 180) return true;
      return false;
    }

    pushFx(obj) {
      obj.id = this.nextFxId++;
      obj.t = this.t;
      this.fx.push(obj);
    }

    spawnAttacker(spec) {
      const s = spec.stats;
      const u = {
        id: this.nextUid++,
        refId: 0,
        team: 1,
        kind: spec.kind,
        typeId: spec.typeId,
        name: spec.name,
        x: clamp(spec.x, spec.radius, this.W - spec.radius),
        y: clamp(spec.y, spec.radius, this.H - spec.radius),
        r: spec.radius,
        hp: s.hp,
        maxHp: s.hp,
        hpRegen: s.hpRegen || 0,
        armor: s.armor,
        armorType: s.armorType,
        dmgMin: s.damageMin,
        dmgMax: s.damageMax,
        attackType: s.attackType,
        attackCd: s.attackCooldown > 0 ? s.attackCooldown : 1,
        range: s.range,
        isRanged: s.range > 200,
        isFlying: !!s.isFlying,
        moveSpeed: s.moveSpeed > 0 ? s.moveSpeed : 270,
        splash: s.splash || null,
        bounce: s.bounce || null,
        isBoss: !!spec.isBoss,
        immovable: false,
        bounty: spec.bounty || 0,
        mana: 0,
        maxMana: 0,
        surgeCd: 0,
        cd: 0,
        targetId: 0,
        auraDmgMul: 1,
        auraRegen: 0,
        slowMul: 1,
        slowT: 0,
        poisonDps: 0,
        poisonT: 0,
        withdrawUsed: false,
        withdrawT: 0,
        hitT: 0,
        alive: true,
        leaked: false,
        fromMerc: !!spec.fromMerc,
        dealt: 0,
      };
      this.units.push(u);
    }

    applyHit(attacker, target, rawDmg, atkType, isCrit, opts) {
      if (!target || !target.alive) return 0;
      if (target.withdrawT > 0) return 0;
      const dmg = calcDamage(rawDmg, atkType, target.armor, target.armorType);
      target.hp -= dmg;
      target.hitT = 0.14;
      if (attacker) attacker.dealt += dmg;

      if (target.kind === 'king') {
        this.kingDmgTaken += dmg;
        if (attacker && attacker.team === 1 && !attacker.leaked) {
          attacker.leaked = true;
          this.leaks++;
        }
      }

      if (opts && opts.frostSlow) {
        target.slowMul = Math.min(target.slowMul, 0.75);
        target.slowT = Math.max(target.slowT, 2.0);
      }
      if (opts && opts.poison) {
        target.poisonDps = Math.max(target.poisonDps, 18);
        target.poisonT = Math.max(target.poisonT, 3.0);
      }

      if (isCrit) {
        this.pushFx({ kind: 'crit', x: target.x, y: target.y - target.r - 12, v: Math.round(dmg) });
      }

      if (target.hp <= EPS) {
        target.hp = 0;
        target.alive = false;
        if (target.team === 1) {
          this.kills++;
          if (target.bounty > 0) {
            this.goldEarned += target.bounty;
            this.pushFx({ kind: 'gold', x: target.x, y: target.y - target.r, v: target.bounty });
          }
        }
      }
      return dmg;
    }

    step() {
      const dt = this.dt;
      const rush = this.t > 120;

      // 1. Спавн подходящих врагов
      while (this.pi < this.pending.length && this.pending[this.pi].spawn <= this.t + EPS) {
        this.spawnAttacker(this.pending[this.pi++]);
      }

      const byId = new Map();
      for (const u of this.units) if (u.alive) byId.set(u.id, u);

      // 2. Сброс и расчёт аур, статусов, Withdraw и автолечения Короля
      for (const u of this.units) {
        if (!u.alive) continue;
        u.auraDmgMul = 1;
        u.auraRegen = 0;
        if (u.hitT > 0) u.hitT = Math.max(0, u.hitT - dt);
        if (u.surgeCd > 0) u.surgeCd = Math.max(0, u.surgeCd - dt);
        if (u.withdrawT > 0) u.withdrawT = Math.max(0, u.withdrawT - dt);
        if (u.slowT > 0) {
          u.slowT = Math.max(0, u.slowT - dt);
          if (u.slowT <= EPS) { u.slowT = 0; u.slowMul = 1; }
        }
      }

      // Ауры союзников и наёмников
      for (const a of this.units) {
        if (!a.alive) continue;
        if (a.typeId === 'h00P' || a.typeId === 'h00Z') {
          const bonus = a.typeId === 'h00Z' ? 0.12 : 0.07;
          for (const u of this.units) {
            if (!u.alive || u.team !== 0 || u.kind !== 'fighter') continue;
            if (Math.hypot(u.x - a.x, u.y - a.y) <= 500) {
              u.auraDmgMul = Math.max(u.auraDmgMul, 1 + bonus);
            }
          }
        } else if (a.typeId === 'h04V') {
          for (const u of this.units) {
            if (!u.alive || u.team !== 1) continue;
            if (Math.hypot(u.x - a.x, u.y - a.y) <= 300) {
              u.auraDmgMul = Math.max(u.auraDmgMul, 1.08);
            }
          }
        } else if (a.typeId === 'h04T' || a.typeId === 'h05B') {
          const reg = a.typeId === 'h05B' ? 10 : 3;
          for (const u of this.units) {
            if (!u.alive || u.team !== 1) continue;
            if (Math.hypot(u.x - a.x, u.y - a.y) <= 300) {
              u.auraRegen = Math.max(u.auraRegen, reg);
            }
          }
        } else if (a.typeId === 'h05A') {
          // Инфернал: аура пламени (20 маг. урона/с ближайшим защитникам)
          for (const u of this.units) {
            if (!u.alive || u.team !== 0 || u.kind !== 'fighter') continue;
            if (Math.hypot(u.x - a.x, u.y - a.y) <= 160) {
              this.applyHit(a, u, 20 * dt, 'magic', false, null);
            }
          }
        }
      }

      // Реген, яд, Withdraw (Doomsday Machine) и автолечение Короля
      for (const u of this.units) {
        if (!u.alive) continue;
        const totalRegen = (u.hpRegen || 0) + (u.auraRegen || 0);
        if (totalRegen > 0 && u.hp < u.maxHp) {
          u.hp = Math.min(u.maxHp, u.hp + totalRegen * dt);
        }
        if (u.poisonT > 0) {
          u.poisonT = Math.max(0, u.poisonT - dt);
          this.applyHit(null, u, u.poisonDps * dt, 'magic', false, null);
          if (u.poisonT <= EPS) { u.poisonT = 0; u.poisonDps = 0; }
        }
        if (u.alive && u.typeId === 'h00V' && !u.withdrawUsed && u.hp <= u.maxHp * 0.15) {
          u.withdrawUsed = true;
          u.withdrawT = 2.0;
          this.pushFx({ kind: 'withdraw', x: u.x, y: u.y, r: u.r * 1.45 });
        }
      }

      if (this.king.alive && this.king.healsLeft > 0 && this.king.hp <= this.king.maxHp * 0.25) {
        this.king.healsLeft--;
        this.healsUsed++;
        this.king.hp = Math.min(this.king.maxHp, this.king.hp + this.king.maxHp * this.king.healPct);
        this.pushFx({ kind: 'heal', x: this.king.x, y: this.king.y, r: this.king.r * 1.9 });
      }

      // 3. Полёт и попадание снарядов (урон наносится строго в тик прилёта)
      const keptProjs = [];
      for (const p of this.projs) {
        p.t += dt;
        const tg = byId.get(p.tgId);
        if (tg && tg.alive) { p.tx = tg.x; p.ty = tg.y; }
        const frac = p.dur > 0 ? Math.min(1, p.t / p.dur) : 1;
        p.x = p.x0 + (p.tx - p.x0) * frac;
        p.y = p.y0 + (p.ty - p.y0) * frac;
        if (p.t + EPS < p.dur) {
          keptProjs.push(p);
          continue;
        }
        const atk = byId.get(p.atkId) || null;
        if (tg && tg.alive) {
          this.applyHit(atk, tg, p.dmg, p.atkType, p.isCrit, { frostSlow: p.frostSlow, poison: p.poison });
        }
        if (p.splash) {
          const sr = p.splash.r || 140;
          const sk = p.splash.k || 0.5;
          for (const o of this.units) {
            if (!o.alive || o.team !== p.targetTeam || (tg && o.id === tg.id)) continue;
            if (Math.hypot(o.x - p.tx, o.y - p.ty) <= sr) {
              this.applyHit(atk, o, p.dmg * sk, p.atkType, false, null);
            }
          }
          this.pushFx({ kind: 'splash', x: p.tx, y: p.ty, r: sr, atkType: p.atkType });
        }
        if (p.bounce && p.bounce.left > 0 && tg) {
          let best = null;
          let bd = p.bounce.area || 300;
          for (const o of this.units) {
            if (!o.alive || o.team !== p.targetTeam || o.id === tg.id) continue;
            const d = Math.hypot(o.x - p.tx, o.y - p.ty);
            if (d <= bd) { bd = d; best = o; }
          }
          if (best) {
            this.applyHit(atk, best, p.dmg * (1 - (p.bounce.damageLoss || 0.3)), p.atkType, false, null);
          }
        }
      }
      this.projs = keptProjs;

      this.recountAlive();

      // 4. Выбор целей (аггро: сначала те, кто уже в досягаемости атаки)
      const pickTarget = u => {
        if (u.kind === 'king') {
          let best = null;
          let bd = Infinity;
          for (const v of this.units) {
            if (!v.alive || v.team !== 1) continue;
            if (!this.inAttackRange(u, v)) continue;
            const d = Math.hypot(v.x - u.x, v.y - u.y);
            if (d < bd || (d === bd && v.y > best.y)) { bd = d; best = v; }
          }
          return best;
        }
        if (u.team === 0) {
          let bestIn = null;
          let bdIn = Infinity;
          let bestAny = null;
          let bdAny = Infinity;
          for (const v of this.units) {
            if (!v.alive || v.team !== 1) continue;
            const d = Math.hypot(v.x - u.x, v.y - u.y);
            if (this.inAttackRange(u, v)) {
              if (d < bdIn || (d === bdIn && v.y > bestIn.y)) { bdIn = d; bestIn = v; }
            }
            if (d < bdAny || (d === bdAny && v.y > bestAny.y)) { bdAny = d; bestAny = v; }
          }
          return bestIn || bestAny;
        }
        // team === 1 (крип или наёмник)
        if (this.defendersAlive === 0) {
          return this.king.alive ? this.king : null;
        }
        let bestIn = null;
        let bdIn = Infinity;
        let bestAny = null;
        let bdAny = Infinity;
        for (const v of this.units) {
          if (!v.alive || v.team !== 0 || v.kind !== 'fighter') continue;
          const d = Math.hypot(v.x - u.x, v.y - u.y);
          if (this.inAttackRange(u, v)) {
            if (d < bdIn || (d === bdIn && v.id < bestIn.id)) { bdIn = d; bestIn = v; }
          }
          if (d < bdAny || (d === bdAny && v.id < bestAny.id)) { bdAny = d; bestAny = v; }
        }
        return bestIn || bestAny;
      };

      const targets = new Map();
      const attacking = new Set();
      for (const u of this.units) {
        if (!u.alive) continue;
        let tg = byId.get(u.targetId);
        if (!tg || !tg.alive || tg.team === u.team || !this.inAttackRange(u, tg)) {
          tg = pickTarget(u);
          u.targetId = tg ? tg.id : 0;
        }
        if (tg) {
          targets.set(u.id, tg);
          if (this.inAttackRange(u, tg)) attacking.add(u.id);
        }
      }

      // Помечаем прорвавшихся, если они добежали до зоны Короля без живых защитников
      if (this.defendersAlive === 0) {
        for (const u of this.units) {
          if (u.alive && u.team === 1 && !u.leaked && u.y >= GRID.kingEngageY) {
            u.leaked = true;
            this.leaks++;
          }
        }
      }

      // 5. Движение + огибание флангов + жёсткие 2D-коллизии и стены
      const aliveList = this.units.filter(u => u.alive);
      for (const u of aliveList) {
        if (u.immovable) continue;
        const tg = targets.get(u.id);
        if (tg && attacking.has(u.id)) continue;

        let gx = tg ? tg.x : GRID.kingX;
        let gy = tg ? tg.y : GRID.kingY;
        let dx = gx - u.x;
        let dy = gy - u.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1e-4) continue;
        dx /= dist;
        dy /= dist;

        // Если впереди на той же плоскости мешает другой юнит, ближние бойцы обходят его с фланга,
        // а стена физически перекрывает обход со своей стороны.
        if (!u.isRanged) {
          let steerX = 0;
          let steerY = 0;
          for (const b of aliveList) {
            if (b === u || b.isFlying !== u.isFlying) continue;
            const bx = b.x - u.x;
            const by = b.y - u.y;
            const bd = Math.hypot(bx, by);
            const blockDist = u.r + b.r + 22;
            if (bd < 1e-4 || bd > blockDist) continue;
            const dot = (bx * dx + by * dy) / bd;
            if (dot <= 0.45) continue;
            // Две касательные: выбираем ту, которая ближе к свободной от стен стороне (и дальше от блокировщика)
            const px1 = -dy, py1 = dx;
            const px2 = dy, py2 = -dx;
            const s1 = (u.x + px1 * (u.r + 28));
            const s2 = (u.x + px2 * (u.r + 28));
            const w1 = (s1 < u.r || s1 > this.W - u.r) ? -1e6 : 0;
            const w2 = (s2 < u.r || s2 > this.W - u.r) ? -1e6 : 0;
            const sideSign = (u.x - b.x) * px1 + (u.y - b.y) * py1;
            const score1 = w1 + (sideSign >= 0 ? 1 : -1) * 10 - Math.abs(s1 - this.W / 2) * 0.001;
            const score2 = w2 + (sideSign < 0 ? 1 : -1) * 10 - Math.abs(s2 - this.W / 2) * 0.001;
            const chosenX = score1 >= score2 ? px1 : px2;
            const chosenY = score1 >= score2 ? py1 : py2;
            const push = (1 - bd / blockDist) * 0.85;
            steerX += chosenX * push;
            steerY += chosenY * push;
          }
          const mx = dx + steerX;
          const my = dy + steerY;
          const md = Math.hypot(mx, my);
          if (md > 1e-4) { dx = mx / md; dy = my / md; }
        }

        const sp = u.moveSpeed * (u.slowMul || 1) * (rush && u.team === 1 ? 1.5 : 1);
        u.x += dx * sp * dt;
        u.y += dy * sp * dt;
      }

      // Жёсткое разрешение пересечений (12 итераций) + зажим в стенки арены
      for (let iter = 0; iter < 12; iter++) {
        for (let i = 0; i < aliveList.length; i++) {
          const a = aliveList[i];
          for (let j = i + 1; j < aliveList.length; j++) {
            const b = aliveList[j];
            if (a.isFlying !== b.isFlying) continue;
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let dist = Math.hypot(dx, dy);
            const minDist = a.r + b.r;
            if (dist >= minDist) continue;
            if (dist < 1e-6) {
              const ang = ((a.id * 73 + b.id * 137) % 360) * Math.PI / 180;
              dx = Math.cos(ang);
              dy = Math.sin(ang);
              dist = 1;
            } else {
              dx /= dist;
              dy /= dist;
            }
            const overlap = minDist - dist;
            const wA = a.immovable ? 0 : (attacking.has(a.id) ? 0.25 : 1.0);
            const wB = b.immovable ? 0 : (attacking.has(b.id) ? 0.25 : 1.0);
            const sumW = wA + wB;
            if (sumW <= EPS) continue;
            const fA = wA / sumW;
            const fB = wB / sumW;
            a.x -= dx * overlap * fA;
            a.y -= dy * overlap * fA;
            b.x += dx * overlap * fB;
            b.y += dy * overlap * fB;
          }
        }
        for (const u of aliveList) {
          u.x = clamp(u.x, u.r, this.W - u.r);
          u.y = clamp(u.y, u.r, this.H - u.r);
        }
      }

      // 6. Атаки и боевые способности (урон зависит от реальной позиции после коллизий)
      for (const u of aliveList) {
        const speedMul = (u.withdrawT > 0 ? 0.1 : 1) * (u.slowMul || 1);
        u.cd = Math.max(0, u.cd - dt * speedMul);
        const tg = targets.get(u.id);
        if (!tg || !tg.alive) continue;
        if (u.cd > EPS || !this.inAttackRange(u, tg)) continue;

        u.cd = u.attackCd;
        const baseDmg = u.dmgMin + this.rand() * (u.dmgMax - u.dmgMin);
        let dmg = baseDmg * u.auraDmgMul * (rush && u.team === 1 ? 1.5 : 1);
        let isCrit = false;

        // Способности Mech
        if (u.typeId === 'h00W' && this.rand() < 0.27) {
          dmg *= 4;
          isCrit = true;
        } else if (u.typeId === 'h00T' && !tg.isBoss && this.rand() < 0.03) {
          dmg *= 60;
          isCrit = true;
        }

        // Способности наёмников
        if (u.typeId === 'h04Y' && tg.kind === 'king') {
          dmg *= 2;
        }

        let splash = u.splash ? { r: u.splash.half || u.splash.full || 120, k: u.splash.halfFactor || 0.5 } : null;
        if (u.typeId === 'h11Y') {
          u.mana = (u.mana || 0) + 1;
          if (u.mana >= 4) {
            u.mana = 0;
            splash = { r: 140, k: 0.5 };
          }
        }

        if (u.typeId === 'h00X') {
          u.mana = Math.min(9, (u.mana || 0) + 1);
          if (u.mana >= 9 && u.surgeCd <= EPS) {
            u.mana = 0;
            u.surgeCd = 2.0;
            this.applyHit(u, tg, 80, 'magic', false, null);
            this.pushFx({ kind: 'lightning', x0: u.x, y0: u.y, x1: tg.x, y1: tg.y });
          }
        }

        const frostSlow = u.typeId === 'h051';
        const poison = u.typeId === 'h05B';

        if (u.isRanged) {
          const sp = PROJ_SPEED[u.attackType] || 900;
          const dist = Math.hypot(tg.x - u.x, tg.y - u.y);
          const dur = clamp(dist / sp, 0.08, 0.45);
          this.projs.push({
            id: this.nextProjId++,
            atkId: u.id,
            tgId: tg.id,
            targetTeam: tg.team,
            x0: u.x,
            y0: u.y,
            x: u.x,
            y: u.y,
            tx: tg.x,
            ty: tg.y,
            t: 0,
            dur,
            dmg,
            atkType: u.attackType,
            isCrit,
            splash,
            bounce: u.bounce ? { area: u.bounce.area || 300, left: Math.max(0, (u.bounce.maxTargets || 1) - 1), damageLoss: u.bounce.damageLoss || 0.3 } : null,
            frostSlow,
            poison,
          });
        } else {
          this.applyHit(u, tg, dmg, u.attackType, isCrit, { frostSlow, poison });
          this.pushFx({ kind: 'slash', x0: u.x, y0: u.y, x1: tg.x, y1: tg.y, team: u.team, isCrit });
        }
      }

      // Очистка старых эффектов и пересчёт живых
      this.fx = this.fx.filter(f => this.t - f.t <= (f.kind === 'gold' || f.kind === 'crit' ? 0.9 : 0.35));
      this.recountAlive();
      this.t += dt;
    }

    run(maxT = 180) {
      while (!this.finished() && this.t < maxT) this.step();
      return this;
    }
  }

  // ---------------------------------------------------------------- состояние матча
  function newSide(name, isBot, cfg, raceId) {
    const rid = RACE_BY_ID[raceId] ? raceId : ENABLED_RACES[0];
    const palette = RACE_BY_ID[rid].baseFighters.slice();
    return {
      name,
      isBot,
      raceId: rid,
      palette,
      gold: cfg.startGold,
      lumber: cfg.startLumber,
      lumberFrac: 0,
      income: 0,
      foodCap: cfg.startFoodCap,
      wisps: cfg.startWisps,
      lumberLv: 0,
      farmLv: 0,
      kingHp: cfg.kingHp,
      kingMaxHp: cfg.kingHp,
      kingUpg: { hp: 0, atk: 0, regen: 0 },
      healsLeft: cfg.healsStart,
      units: [],
      nextId: 1,
      ordered: [],
      incoming: [],
      earnedTotal: 0,
      sentTotal: 0,
      history: [],
      arena: null,
      stats: null,
    };
  }

  function newGame(seed, opts) {
    opts = opts || {};
    const cfg = scaleCfg(opts.scale);
    const raceId = opts.race && RACE_BY_ID[opts.race] ? opts.race : ENABLED_RACES[0];
    const baseSeed = (seed >>> 0) || 12345;
    const g = {
      wave: 1,
      maxWaves: MAX_WAVES,
      scale: cfg.id,
      raceId,
      phase: 'morning',
      seed: baseSeed,
      rs: baseSeed,
      prepLeft: cfg.prepTime,
      battleTime: 0,
      sides: [newSide('Вы', false, cfg, raceId), newSide('Бот', true, cfg, raceId)],
      zeroAt: [null, null],
      over: null,
    };
    snapMorning(g);
    return g;
  }

  function snapMorning(g) {
    g.snap = g.sides.map(s => ({
      lumber: Math.floor(s.lumber),
      income: s.income,
      wisps: s.wisps,
      foodUsed: foodUsed(s),
      foodCap: s.foodCap,
      units: s.units.map(u => Object.assign({}, u)),
    }));
  }

  const ok = msg => ({ ok: true, msg });
  const no = msg => ({ ok: false, msg });

  function act(g, si, a) {
    if (g.phase !== 'morning') return no('Действие доступно только во время подготовки');
    const s = g.sides[si];
    const cfg = scaleCfg(g.scale);
    switch (a.kind) {
      case 'build': {
        const f = FIGHTERS[a.typeId];
        if (!f || !s.palette.includes(a.typeId)) return no('Этот боец недоступен');
        if (!Number.isInteger(a.col) || a.col < 0 || a.col >= GRID.cols || !Number.isInteger(a.row) || a.row < 0 || a.row >= GRID.buildRows) {
          return no('Нет такой клетки');
        }
        if (unitAt(s, a.col, a.row)) return no('Клетка занята');
        if (s.gold < f.cost.gold) return no('Не хватает золота');
        if (foodUsed(s) + f.foodCost > s.foodCap) return no('Не хватает еды — улучшите ферму');
        s.gold -= f.cost.gold;
        const unit = {
          id: s.nextId++,
          typeId: f.id,
          col: a.col,
          row: a.row,
          builtWave: g.wave,
          invested: f.cost.gold,
          spentWave: g.wave,
          spentAmount: f.cost.gold,
        };
        s.units.push(unit);
        return ok(unit);
      }
      case 'upgrade': {
        const unit = s.units.find(x => x.id === a.id);
        if (!unit) return no('Боец не найден');
        const cur = FIGHTERS[unit.typeId];
        if (!cur || !cur.upgradesTo.includes(a.targetId)) return no('Недоступное улучшение');
        const nxt = FIGHTERS[a.targetId];
        if (!nxt) return no('Улучшение не найдено');
        if (s.gold < nxt.cost.gold) return no('Не хватает золота');
        const foodDelta = nxt.foodCost - cur.foodCost;
        if (foodUsed(s) + foodDelta > s.foodCap) return no('Не хватает еды — улучшите ферму');
        s.gold -= nxt.cost.gold;
        unit.typeId = nxt.id;
        unit.invested += nxt.cost.gold;
        unit.spentAmount = (unit.spentWave === g.wave ? (unit.spentAmount || 0) : 0) + nxt.cost.gold;
        unit.spentWave = g.wave;
        return ok(unit);
      }
      case 'sell': {
        const i = s.units.findIndex(x => x.id === a.id);
        if (i < 0) return no('Боец не найден');
        const r = refund(g, s.units[i]);
        s.gold += r;
        s.units.splice(i, 1);
        return ok(r);
      }
      case 'wisp': {
        if (s.wisps >= ECONOMY.wispMax) return no('Максимум рабочих (' + ECONOMY.wispMax + ')');
        if (s.gold < ECONOMY.wispCost) return no('Не хватает золота');
        s.gold -= ECONOMY.wispCost;
        s.wisps++;
        return ok(s.wisps);
      }
      case 'lumberUp': {
        if (s.lumberLv >= ECONOMY.lumberUpgrades.length) return no('Максимальный уровень добычи');
        const u = ECONOMY.lumberUpgrades[s.lumberLv];
        if (s.gold < u.goldCost) return no('Не хватает золота');
        if (s.lumber < u.lumberCost) return no('Не хватает дерева');
        s.gold -= u.goldCost;
        s.lumber -= u.lumberCost;
        s.lumberLv++;
        return ok(s.lumberLv);
      }
      case 'farm': {
        if (s.foodCap >= cfg.maxFoodCap) return no('Максимальный лимит еды');
        if (s.gold < cfg.farmGold) return no('Не хватает золота');
        if (s.lumber < cfg.farmLumber) return no('Не хватает дерева');
        s.gold -= cfg.farmGold;
        s.lumber -= cfg.farmLumber;
        s.foodCap = Math.min(cfg.maxFoodCap, s.foodCap + cfg.farmStep);
        s.farmLv++;
        return ok(s.foodCap);
      }
      case 'merc': {
        const m = MERC_BY_ID[a.id];
        if (!m) return no('Нет такого наёмника');
        if (!mercUnlocked(m, g.wave)) return no('Откроется на волне ' + m.unlockWave);
        if (s.lumber < m.lumberCost) return no('Не хватает дерева');
        s.lumber -= m.lumberCost;
        s.ordered.push(m.id);
        s.income += m.income;
        s.sentTotal++;
        return ok(m);
      }
      case 'kingUp': {
        const stat = a.stat;
        if (stat !== 'hp' && stat !== 'atk' && stat !== 'regen') return no('Неверное улучшение Короля');
        if (s.kingUpg[stat] >= cfg.kingUpgMax) return no('Максимальный уровень');
        if (s.lumber < cfg.kingUpgLumber) return no('Не хватает дерева');
        s.lumber -= cfg.kingUpgLumber;
        s.kingUpg[stat]++;
        s.income += cfg.kingUpgIncome;
        if (stat === 'hp') {
          s.kingMaxHp += cfg.kingUpgHpStep;
          s.kingHp += cfg.kingUpgHpStep;
        }
        return ok(s.kingUpg[stat]);
      }
      case 'kingHeal': {
        if (s.healsLeft <= 0) return no('Заряды лечения закончились');
        if (s.kingHp >= s.kingMaxHp - EPS) return no('Король полностью здоров');
        s.healsLeft--;
        const add = Math.min(s.kingMaxHp - s.kingHp, s.kingMaxHp * cfg.healPct);
        s.kingHp += add;
        return ok(Math.round(add));
      }
    }
    return no('Неизвестное действие');
  }

  function startDay(g) {
    const cfg = scaleCfg(g.scale);
    const waveSeed = ((g.seed != null ? g.seed : g.rs) ^ Math.imul(g.wave, 0x9E3779B1)) >>> 0;
    g.sides.forEach((s, i) => {
      const opp = g.sides[1 - i];
      s.incoming = opp.ordered.slice();
      s.arena = new Arena(s.units, g.wave, s.incoming, kingState(s, cfg), cfg, waveSeed);
      s.lumberFrac = 0;
      s.stats = {
        goldEarned: 0,
        lumberEarned: 0,
        kills: 0,
        leaks: 0,
        kingDmgTaken: 0,
        healsUsed: 0,
        prevGold: 0,
        prevHeals: s.healsLeft,
        lumberTime: 0,
      };
    });
    g.sides.forEach(s => { s.ordered = []; });
    g.phase = 'day';
    g.battleTime = 0;
    g.zeroAt = [null, null];
  }

  function tick(g) {
    if (g.phase !== 'day') return;
    const dt = DT;
    g.sides.forEach((s, i) => {
      const ar = s.arena;
      if (!ar || ar.finished()) return;
      ar.step();
      s.kingHp = Math.max(0, ar.king.hp);
      s.healsLeft = ar.king.healsLeft;

      const dGold = ar.goldEarned - s.stats.prevGold;
      if (dGold > 0) {
        s.gold += dGold;
        s.earnedTotal += dGold;
        s.stats.goldEarned += dGold;
        s.stats.prevGold = ar.goldEarned;
      }
      s.stats.kills = ar.kills;
      s.stats.leaks = ar.leaks;
      s.stats.kingDmgTaken = ar.kingDmgTaken;
      s.stats.healsUsed = ar.healsUsed;

      if (s.stats.lumberTime < ECONOMY.maxRoundLumberTime) {
        const gain = lumberPerSec(s) * dt;
        s.lumberFrac += gain;
        const whole = Math.floor(s.lumberFrac + EPS);
        if (whole > 0) {
          s.lumber += whole;
          s.lumberFrac -= whole;
          s.stats.lumberEarned += whole;
        }
        s.stats.lumberTime += dt;
      }

      if (s.kingHp <= EPS && g.zeroAt[i] == null) {
        g.zeroAt[i] = g.battleTime;
      }
    });

    g.battleTime += dt;
    const z = g.zeroAt;
    if (z[0] != null || z[1] != null) {
      g.sides.forEach(s => { s.kingHp = Math.max(0, s.kingHp); });
      if (z[0] != null && z[1] != null) return finish(g, null, 'Оба Короля пали одновременно');
      const loser = z[0] != null ? 0 : 1;
      return finish(g, 1 - loser, loser === 0 ? 'Ваш Король пал' : 'Король соперника пал');
    }

    if (g.sides.every(s => !s.arena || s.arena.finished())) {
      evening(g);
    }
  }

  function evening(g) {
    const cfg = scaleCfg(g.scale);
    const w = WAVES[clamp(g.wave - 1, 0, MAX_WAVES - 1)];
    const clearBonus = w.oze.clearBonus * cfg.clearBonusMul;
    g.sides.forEach(s => {
      const st = s.stats || { goldEarned: 0, lumberEarned: 0, kills: 0, leaks: 0, kingDmgTaken: 0, healsUsed: 0, lumberTime: 0 };
      // Гарантированный минимум добычи дерева за волну (быстрый клир не наказывается)
      if ((st.lumberTime || 0) < ECONOMY.minRoundLumberTime) {
        const extraTime = ECONOMY.minRoundLumberTime - (st.lumberTime || 0);
        s.lumberFrac = (s.lumberFrac || 0) + lumberPerSec(s) * extraTime;
      }
      const extraLumber = Math.floor((s.lumberFrac || 0) + EPS);
      if (extraLumber > 0) {
        s.lumber += extraLumber;
        s.lumberFrac -= extraLumber;
        st.lumberEarned += extraLumber;
      }
      const inc = s.income;
      const totalBonus = clearBonus + inc;
      s.gold += totalBonus;
      s.earnedTotal += totalBonus;
      s.history.push({
        wave: g.wave,
        goldEarned: st.goldEarned,
        clearBonus,
        income: inc,
        lumberEarned: st.lumberEarned,
        kills: st.kills,
        leaks: st.leaks,
        kingDmgTaken: st.kingDmgTaken,
        healsUsed: st.healsUsed,
        incoming: s.incoming.slice(),
      });
      // Бойцы автоматически возвращаются на свои клетки в полной готовности
      s.arena = null;
    });
    g.phase = 'evening';
    if (g.wave >= MAX_WAVES) {
      const [a, b] = g.sides;
      const ha = Math.round(a.kingHp);
      const hb = Math.round(b.kingHp);
      if (ha !== hb) return finish(g, ha > hb ? 0 : 1, 'Все 31 волны пройдены: ' + (ha > hb ? 'ваш Король' : 'Король соперника') + ' здоровее');
      const ea = Math.round(a.earnedTotal);
      const eb = Math.round(b.earnedTotal);
      if (ea !== eb) return finish(g, ea > eb ? 0 : 1, 'Здоровье Королей равное, решило золото');
      return finish(g, null, 'Здоровье Королей и золото равны');
    }
  }

  function nextMorning(g) {
    if (g.phase !== 'evening' || g.over) return;
    g.wave++;
    g.phase = 'morning';
    g.prepLeft = scaleCfg(g.scale).prepTime;
    snapMorning(g);
  }

  function finish(g, winner, why) {
    g.phase = 'over';
    g.over = { winner, why };
  }

  // ---------------------------------------------------------------- Бот-соперник
  const FRONT_COLS = [0, 7, 2, 5, 1, 6, 3, 4]; // Сначала края (прижим к стене) и лесенка
  const BACK_COLS = [1, 6, 3, 4, 2, 5, 0, 7];

  function pickCellFor(side, isFront) {
    const rows = isFront ? [1, 2, 0, 3] : [4, 5, 6, 7, 8];
    const cols = isFront ? FRONT_COLS : BACK_COLS;
    for (const r of rows) {
      for (const c of cols) {
        if (!unitAt(side, c, r)) return { col: c, row: r };
      }
    }
    for (let r = 0; r < GRID.buildRows; r++) {
      for (let c = 0; c < GRID.cols; c++) {
        if (!unitAt(side, c, r)) return { col: c, row: r };
      }
    }
    return null;
  }

  function scoreFighterVsWave(f, wStats) {
    const mult = typeMultiplier(f.stats.attackType, wStats.armorType);
    const dmgScore = f.stats.dps * mult * armorReduction(wStats.armor);
    const incMult = typeMultiplier(wStats.attackType, f.stats.armorType);
    const ehp = f.stats.hp / Math.max(0.4, incMult * armorReduction(f.stats.armor));
    return (dmgScore * 2.1 + ehp * 0.12) / Math.max(10, f.cost.gold);
  }

  function botMorning(g, si, style) {
    style = style || 'balanced';
    const s = g.sides[si];
    const cfg = scaleCfg(g.scale);
    const w = WAVES[clamp(g.wave - 1, 0, MAX_WAVES - 1)];

    // 1. Расширение еды (ферма), если почти упёрлись в лимит
    const ensureFood = () => {
      let guard = 0;
      while (foodUsed(s) >= s.foodCap - 1 && s.foodCap < cfg.maxFoodCap && s.gold >= cfg.farmGold && s.lumber >= cfg.farmLumber && guard++ < 4) {
        act(g, si, { kind: 'farm' });
      }
    };
    ensureFood();

    // 2. Постройка и апгрейды армии (держим ~40% танков впереди, ~60% стрелков/DPS сзади)
    const maxActions = 14;
    for (let k = 0; k < maxActions; k++) {
      ensureFood();
      const freeFood = s.foodCap - foodUsed(s);
      const tanks = s.units.filter(u => FIGHTERS[u.typeId].stats.range <= 240).length;
      const wantTank = tanks * 2 < s.units.length || s.units.length === 0;

      let best = null;
      let bestScore = -1;

      // Проверяем улучшения существующих бойцов
      for (const u of s.units) {
        const cur = FIGHTERS[u.typeId];
        for (const tid of cur.upgradesTo) {
          const nxt = FIGHTERS[tid];
          const df = nxt.foodCost - cur.foodCost;
          if (nxt.cost.gold > s.gold || df > freeFood) continue;
          const sc = scoreFighterVsWave(nxt, w.stats) * 1.18;
          if (sc > bestScore) {
            bestScore = sc;
            best = { kind: 'upgrade', id: u.id, targetId: tid };
          }
        }
      }

      // Проверяем покупку новых базовых бойцов из палитры
      for (const tid of s.palette) {
        const f = FIGHTERS[tid];
        if (f.cost.gold > s.gold || f.foodCost > freeFood) continue;
        const isFront = f.stats.range <= 240;
        const cell = pickCellFor(s, isFront);
        if (!cell) continue;
        const roleBonus = (wantTank === isFront) ? 1.25 : 0.9;
        const sc = scoreFighterVsWave(f, w.stats) * roleBonus;
        if (sc > bestScore) {
          bestScore = sc;
          best = { kind: 'build', typeId: tid, col: cell.col, row: cell.row };
        }
      }

      if (!best) break;
      const res = act(g, si, best);
      if (!res.ok) break;
    }

    // 3. Рабочие (Wisps) и грейды добычи дерева
    const wispTarget = style === 'aggressive'
      ? (g.scale === 3 ? 8 : 6)
      : style === 'defensive'
        ? (g.scale === 3 ? 5 : 3)
        : (g.scale === 3 ? 6 : 4);
    if (s.units.length >= 2 && s.wisps < wispTarget && s.gold >= ECONOMY.wispCost) {
      act(g, si, { kind: 'wisp' });
    }
    if (s.lumberLv < ECONOMY.lumberUpgrades.length) {
      const lu = ECONOMY.lumberUpgrades[s.lumberLv];
      if (s.wisps >= 2 && s.gold >= lu.goldCost + 40 && s.lumber >= lu.lumberCost + 20) {
        act(g, si, { kind: 'lumberUp' });
      }
    }

    // 4. Апгрейд Короля (при просадке ХП или в защитном стиле)
    const lowKing = s.kingHp < s.kingMaxHp * (style === 'defensive' ? 0.85 : 0.72);
    if ((lowKing || (style === 'defensive' && g.wave % 3 === 0)) && s.lumber >= cfg.kingUpgLumber) {
      const order = s.kingHp < s.kingMaxHp * 0.6 ? ['hp', 'regen', 'atk'] : ['atk', 'hp', 'regen'];
      for (const st of order) {
        if (act(g, si, { kind: 'kingUp', stat: st }).ok) break;
      }
    }

    // 5. Наёмники (отправляем за дерево, агрессивный копит на сильных перед боссом)
    const saveForBoss = style === 'aggressive' && g.wave >= 6 && g.wave < 10 && s.lumber < 180;
    const shouldSend = !saveForBoss && (g.wave >= 2 || style === 'aggressive');
    if (shouldSend) {
      for (let k = 0; k < 2; k++) {
        const opts = MERCS.filter(m => mercUnlocked(m, g.wave) && m.lumberCost <= s.lumber);
        if (!opts.length) break;
        opts.sort((a, b) => (style === 'aggressive' ? b.lumberCost - a.lumberCost : b.income / b.lumberCost - a.income / a.lumberCost));
        const pick = style === 'aggressive'
          ? opts[0]
          : opts[Math.min(opts.length - 1, Math.floor(rand(g) * Math.min(3, opts.length)))];
        if (!act(g, si, { kind: 'merc', id: pick.id }).ok) break;
        if (style === 'defensive') break;
      }
    }
  }

  return {
    GRID,
    DT,
    ARMOR,
    ATTACK,
    COMBAT,
    SCALES,
    RACES,
    RACE_BY_ID,
    FIGHTERS,
    PROPHET,
    MERCS,
    MERC_BY_ID,
    WAVES,
    ECONOMY,
    ENABLED_RACES,
    MAX_WAVES,
    Arena,
    armorReduction,
    typeMultiplier,
    calcDamage,
    cellCenter,
    scaleCfg,
    mercUnlocked,
    unitAt,
    foodUsed,
    armyValue,
    lumberPerSec,
    kingState,
    refund,
    waveSummary,
    newGame,
    act,
    startDay,
    tick,
    evening,
    nextMorning,
    botMorning,
    rand,
  };
})();
if (typeof module !== 'undefined') module.exports = Core;
