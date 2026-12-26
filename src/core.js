// Застава — детерминированный 2D автобатлер в духе Warcraft III: Legion TD Mega.
// Работает и в браузере (глобальный Core), и в Node (module.exports).
const Core = (function () {
  'use strict';
  const EPS = 1e-9;

  const B = typeof Balance !== 'undefined' ? Balance : require('./data/balance.js');
  const {
    GRID, DT, ARMOR, ATTACK, COMBAT, SCALES,
    RACES, RACE_BY_ID, FIGHTERS, FIGHTER_SKILLS, PROPHET, PROPHET_CFG,
    MERCS, MERC_BY_ID, WAVES, ECONOMY, ENABLED_RACES,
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
  function rollProphetPalette(rsObj, prevPalette) {
    const out = [];
    for (let t = 1; t <= 6; t++) {
      const rawPool = PROPHET.pools['tier' + t] || [];
      const prevId = prevPalette && prevPalette[t - 1];
      const pool = prevId && rawPool.length > 1 ? rawPool.filter(id => id !== prevId) : rawPool;
      const r = rngStep(rsObj.s);
      rsObj.s = r.s;
      const idx = Math.floor(r.v * pool.length);
      out.push(pool[Math.min(pool.length - 1, idx)]);
    }
    return out;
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
        const sk = f.skill || FIGHTER_SKILLS[f.id] || null;
        const isHitCounter = f.id === 'h00X' || f.id === 'h11Y';
        const hasManaShield = !!(sk && sk.manaShield);
        const maxMana = f.id === 'h00X' ? 9 : f.id === 'h11Y' ? 4 : hasManaShield ? (s.mana || 400) : (s.mana || 0);
        const initMana = isHitCounter ? 0 : hasManaShield ? maxMana : (s.manaStart || (sk && sk.manaBonus ? maxMana : 0));
        const isMine = !!(sk && sk.mine);
        const u = {
          id: this.nextUid++,
          refId: pu.id || 0,
          team: 0,
          kind: 'fighter',
          typeId: f.id,
          raceId: f.raceId,
          name: f.nameRu,
          x: pos.x,
          y: pos.y,
          r: f.radius,
          hp: s.hp,
          maxHp: s.hp,
          hpRegen: s.hpRegen || 0,
          armor: s.armor + (sk && sk.bonusArmor ? sk.bonusArmor : 0),
          armorType: s.armorType,
          dmgMin: s.damageMin,
          dmgMax: s.damageMax,
          attackType: s.attackType,
          attackCd: s.attackCooldown > 0 ? s.attackCooldown : 1,
          range: s.range,
          isRanged: isMine ? false : s.range > 200,
          isFlying: !!s.isFlying,
          moveSpeed: isMine ? 0 : (s.moveSpeed > 0 ? s.moveSpeed : 270),
          splash: s.splash || null,
          bounce: s.bounce || null,
          skill: sk,
          isBoss: false,
          immovable: isMine,
          bounty: 0,
          mana: initMana,
          maxMana,
          manaRegen: isHitCounter ? 0 : (s.manaRegen > 0 ? s.manaRegen : (hasManaShield || (sk && sk.manaBonus) ? 2 : 0)),
          surgeCd: 0,
          spellCd: sk ? (sk.pulseAoe ? 0.35 : 0.6) : 0,
          summonCd: sk && sk.summon ? 0.8 : 0,
          summonIds: [],
          mirageDone: false,
          mineFuse: -1,
          hitsCount: 0,
          cd: 0,
          targetId: 0,
          auraDmgMul: 1,
          auraRangedDmgMul: 1,
          auraAtkMul: 1,
          auraMoveMul: 1,
          auraRegen: 0,
          auraLifesteal: 0,
          auraArmor: 0,
          auraManaRegen: 0,
          auraThorns: 0,
          auraEnemyDmgMul: 1,
          auraEnemySlowMul: 1,
          stunT: 0,
          slowMul: 1,
          atkSlowMul: 1,
          slowT: 0,
          poisonDps: 0,
          poisonT: 0,
          missChance: 0,
          missT: 0,
          armorDebuff: 0,
          armorDebuffT: 0,
          armorBuff: 0,
          armorBuffT: 0,
          chillShieldT: 0,
          buffT: sk && sk.selfBuff ? sk.selfBuff.dur : 0,
          furyT: 0,
          furyCd: 0,
          withdrawUsed: false,
          withdrawT: 0,
          hitT: 0,
          alive: true,
          leaked: false,
          fromMerc: false,
          ownerId: 0,
          lifeT: 0,
          burnDps: 0,
          burnR: 0,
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
        raceId: '',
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
        skill: null,
        isBoss: false,
        immovable: true,
        bounty: 0,
        mana: 0,
        maxMana: 0,
        manaRegen: 0,
        surgeCd: 0,
        spellCd: 0,
        summonCd: 0,
        summonIds: [],
        mirageDone: false,
        mineFuse: -1,
        hitsCount: 0,
        cd: 0,
        targetId: 0,
        auraDmgMul: 1,
        auraRangedDmgMul: 1,
        auraAtkMul: 1,
        auraMoveMul: 1,
        auraRegen: 0,
        auraLifesteal: 0,
        auraArmor: 0,
        auraManaRegen: 0,
        auraThorns: 0,
        auraEnemyDmgMul: 1,
        auraEnemySlowMul: 1,
        stunT: 0,
        slowMul: 1,
        atkSlowMul: 1,
        slowT: 0,
        poisonDps: 0,
        poisonT: 0,
        missChance: 0,
        missT: 0,
        armorDebuff: 0,
        armorDebuffT: 0,
        armorBuff: 0,
        armorBuffT: 0,
        chillShieldT: 0,
        buffT: 0,
        furyT: 0,
        furyCd: 0,
        withdrawUsed: false,
        withdrawT: 0,
        hitT: 0,
        alive: kingSt.hp > 0,
        leaked: false,
        fromMerc: false,
        ownerId: 0,
        lifeT: 0,
        burnDps: 0,
        burnR: 0,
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
        if (u.team === 0 && (u.kind === 'fighter' || u.kind === 'summon')) def++;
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

    spawnSummon(owner, spec, isIllusion) {
      const ang = this.rand() * Math.PI * 2;
      const off = owner.r + (spec.r || 26) + 12;
      const sx = clamp(owner.x + Math.cos(ang) * off, spec.r || 26, this.W - (spec.r || 26));
      const sy = clamp(owner.y + Math.sin(ang) * off - 18, spec.r || 26, this.H - (spec.r || 26));
      const u = {
        id: this.nextUid++,
        refId: 0,
        team: 0,
        kind: 'summon',
        typeId: isIllusion ? owner.typeId : ('sum_' + owner.typeId),
        raceId: owner.raceId || '',
        name: spec.name || 'Призыв',
        x: sx,
        y: sy,
        r: spec.r || 26,
        hp: spec.hp,
        maxHp: spec.hp,
        hpRegen: 0,
        armor: spec.armor || 0,
        armorType: spec.armorType || 'medium',
        dmgMin: spec.dmgMin,
        dmgMax: spec.dmgMax,
        attackType: spec.atkType || 'normal',
        attackCd: spec.atkCd > 0 ? spec.atkCd : 1.0,
        range: spec.range || 90,
        isRanged: (spec.range || 90) > 200,
        isFlying: !!spec.isFlying,
        moveSpeed: spec.moveSpeed > 0 ? spec.moveSpeed : 270,
        splash: null,
        bounce: null,
        skill: null,
        isBoss: false,
        immovable: false,
        bounty: 0,
        mana: 0,
        maxMana: 0,
        manaRegen: 0,
        surgeCd: 0,
        spellCd: 0,
        summonCd: 0,
        summonIds: [],
        mirageDone: false,
        mineFuse: -1,
        hitsCount: 0,
        cd: 0.25,
        targetId: 0,
        auraDmgMul: 1,
        auraRangedDmgMul: 1,
        auraAtkMul: 1,
        auraMoveMul: 1,
        auraRegen: 0,
        auraLifesteal: 0,
        auraArmor: 0,
        auraManaRegen: 0,
        auraThorns: 0,
        auraEnemyDmgMul: 1,
        auraEnemySlowMul: 1,
        stunT: 0,
        slowMul: 1,
        atkSlowMul: 1,
        slowT: 0,
        poisonDps: 0,
        poisonT: 0,
        missChance: 0,
        missT: 0,
        armorDebuff: 0,
        armorDebuffT: 0,
        armorBuff: 0,
        armorBuffT: 0,
        chillShieldT: 0,
        buffT: 0,
        furyT: 0,
        furyCd: 0,
        withdrawUsed: false,
        withdrawT: 0,
        hitT: 0,
        alive: true,
        leaked: false,
        fromMerc: false,
        ownerId: owner.id,
        lifeT: 60,
        burnDps: spec.burnDps || 0,
        burnR: spec.burnR || 0,
        dealt: 0,
      };
      this.units.push(u);
      owner.summonIds.push(u.id);
      this.pushFx({ kind: 'shield', x: u.x, y: u.y, r: u.r * 1.4 });
      return u;
    }

    spawnAttacker(spec) {
      const s = spec.stats;
      const u = {
        id: this.nextUid++,
        refId: 0,
        team: 1,
        kind: spec.kind,
        typeId: spec.typeId,
        raceId: '',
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
        skill: null,
        isBoss: !!spec.isBoss,
        immovable: false,
        bounty: spec.bounty || 0,
        mana: 0,
        maxMana: 0,
        manaRegen: 0,
        surgeCd: 0,
        spellCd: 0,
        summonCd: 0,
        summonIds: [],
        mirageDone: false,
        mineFuse: -1,
        hitsCount: 0,
        cd: 0,
        targetId: 0,
        auraDmgMul: 1,
        auraRangedDmgMul: 1,
        auraAtkMul: 1,
        auraMoveMul: 1,
        auraRegen: 0,
        auraLifesteal: 0,
        auraArmor: 0,
        auraManaRegen: 0,
        auraThorns: 0,
        auraEnemyDmgMul: 1,
        auraEnemySlowMul: 1,
        stunT: 0,
        slowMul: 1,
        atkSlowMul: 1,
        slowT: 0,
        poisonDps: 0,
        poisonT: 0,
        missChance: 0,
        missT: 0,
        armorDebuff: 0,
        armorDebuffT: 0,
        armorBuff: 0,
        armorBuffT: 0,
        chillShieldT: 0,
        buffT: 0,
        furyT: 0,
        furyCd: 0,
        withdrawUsed: false,
        withdrawT: 0,
        hitT: 0,
        alive: true,
        leaked: false,
        fromMerc: !!spec.fromMerc,
        ownerId: 0,
        lifeT: 0,
        burnDps: 0,
        burnR: 0,
        dealt: 0,
      };
      this.units.push(u);
    }

    applyHit(attacker, target, rawDmg, atkType, isCrit, opts) {
      if (!target || !target.alive) return 0;
      if (target.withdrawT > 0) return 0;
      const isSpell = !!(opts && opts.isSpell);
      const tsk = target.skill;

      // Промах (Seduce) и уклонение (Evasion)
      if (!isSpell) {
        if (attacker && attacker.missT > 0 && attacker.missChance > 0 && this.rand() < attacker.missChance) {
          return 0;
        }
        if (tsk && tsk.evasion && this.rand() < tsk.evasion) {
          return 0;
        }
      }

      const effArmor = target.armor
        + (target.auraArmor || 0)
        + (target.armorBuffT > 0 ? target.armorBuff : 0)
        + (target.buffT > 0 && tsk && tsk.selfBuff && tsk.selfBuff.armorAdd ? tsk.selfBuff.armorAdd : 0)
        - (target.armorDebuffT > 0 ? target.armorDebuff : 0);

      let dmg = calcDamage(rawDmg, atkType, effArmor, target.armorType);

      if (atkType === 'pierce' && tsk && tsk.pierceMul) {
        dmg *= tsk.pierceMul;
      }

      if (!isSpell && tsk && tsk.block && this.rand() < tsk.block.p) {
        dmg = Math.max(2, dmg - tsk.block.amt);
      }

      if (tsk && tsk.manaShield && target.mana > 0 && dmg > 0) {
        const ms = tsk.manaShield;
        const maxAbsorb = dmg * ms.absorbPct;
        const manaNeeded = maxAbsorb / ms.dmgPerMana;
        if (target.mana >= manaNeeded) {
          target.mana -= manaNeeded;
          dmg -= maxAbsorb;
        } else {
          const absorbed = target.mana * ms.dmgPerMana;
          target.mana = 0;
          dmg = Math.max(0, dmg - absorbed);
        }
      }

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

      // Вампиризм атакующего (собственный + аура для ближников)
      if (!isSpell && attacker && attacker.alive && dmg > 0) {
        const ls = (attacker.skill && attacker.skill.lifesteal ? attacker.skill.lifesteal : 0)
          + (!attacker.isRanged ? (attacker.auraLifesteal || 0) : 0);
        if (ls > 0 && attacker.hp < attacker.maxHp) {
          attacker.hp = Math.min(attacker.maxHp, attacker.hp + dmg * ls);
        }
      }

      // Шипы и замораживающий ответ (только по не-заклинаниям)
      if (!isSpell && attacker && attacker.alive && attacker.team !== target.team) {
        if (!attacker.isRanged) {
          const thornsPct = (tsk && tsk.thornsPct ? tsk.thornsPct : 0) + (target.auraThorns || 0);
          const thornsDmg = rawDmg * thornsPct + (tsk && tsk.thornsFlat ? tsk.thornsFlat : 0);
          if (thornsDmg > 0) {
            this.applyHit(target, attacker, thornsDmg, 'magic', false, { isSpell: true });
          }
        }
        if ((tsk && tsk.chillAttackers) || target.chillShieldT > 0) {
          attacker.slowMul = Math.min(attacker.slowMul, 0.7);
          attacker.atkSlowMul = Math.min(attacker.atkSlowMul, 0.78);
          attacker.slowT = Math.max(attacker.slowT, 3.0);
        }
      }

      // Дебаффы от попадания
      if (opts && opts.frostSlow) {
        target.slowMul = Math.min(target.slowMul, 0.75);
        target.slowT = Math.max(target.slowT, 2.0);
      }
      if (opts && opts.slowHit) {
        const sh = opts.slowHit;
        if (!sh.airOnly || target.isFlying) {
          target.slowMul = Math.min(target.slowMul, sh.moveMul || 1);
          target.atkSlowMul = Math.min(target.atkSlowMul, sh.atkMul || 1);
          target.slowT = Math.max(target.slowT, sh.dur || 3);
        }
      }
      if (opts && opts.poison) {
        target.poisonDps = Math.max(target.poisonDps, 18);
        target.poisonT = Math.max(target.poisonT, 3.0);
      }
      if (opts && opts.poisonHit) {
        const ph = opts.poisonHit;
        if (ph.stackable) {
          target.poisonDps = Math.min(180, (target.poisonDps || 0) + ph.dps);
        } else {
          target.poisonDps = Math.max(target.poisonDps || 0, ph.dps);
        }
        target.poisonT = Math.max(target.poisonT, ph.dur || 5);
      }
      if (opts && opts.armorBreak) {
        target.armorDebuff = Math.max(target.armorDebuff, opts.armorBreak.amt);
        target.armorDebuffT = Math.max(target.armorDebuffT, opts.armorBreak.dur);
      }
      if (opts && opts.stunDur && opts.stunDur > 0 && target.kind !== 'king') {
        target.stunT = Math.max(target.stunT, opts.stunDur);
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
        if (tsk && tsk.deathHeal) {
          const dh = tsk.deathHeal;
          const allies = this.units
            .filter(u => u.alive && u.team === target.team && u.kind !== 'king' && u.hp < u.maxHp && Math.hypot(u.x - target.x, u.y - target.y) <= dh.r)
            .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))
            .slice(0, dh.maxTargets);
          for (const a of allies) {
            a.hp = Math.min(a.maxHp, a.hp + dh.amt);
            this.pushFx({ kind: 'heal', x: a.x, y: a.y, r: a.r * 1.4 });
          }
        }
        if (tsk && tsk.deathBlast) {
          const db = tsk.deathBlast;
          for (const o of this.units) {
            if (!o.alive || o.team === target.team) continue;
            if (Math.hypot(o.x - target.x, o.y - target.y) <= db.r) {
              this.applyHit(target, o, db.dmg, db.atkType || 'magic', false, { isSpell: true });
            }
          }
          this.pushFx({ kind: 'splash', x: target.x, y: target.y, r: db.r });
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

      // 2. Сброс и расчёт аур, маны, таймеров статусов и периодических способностей
      for (const u of this.units) {
        if (!u.alive) continue;
        u.auraDmgMul = 1;
        u.auraRangedDmgMul = 1;
        u.auraAtkMul = 1;
        u.auraMoveMul = 1;
        u.auraRegen = 0;
        u.auraLifesteal = 0;
        u.auraArmor = 0;
        u.auraManaRegen = 0;
        u.auraThorns = 0;
        u.auraEnemyDmgMul = 1;
        u.auraEnemySlowMul = 1;

        if (u.hitT > 0) u.hitT = Math.max(0, u.hitT - dt);
        if (u.surgeCd > 0) u.surgeCd = Math.max(0, u.surgeCd - dt);
        if (u.withdrawT > 0) u.withdrawT = Math.max(0, u.withdrawT - dt);
        if (u.stunT > 0) u.stunT = Math.max(0, u.stunT - dt);
        if (u.missT > 0) {
          u.missT = Math.max(0, u.missT - dt);
          if (u.missT <= EPS) { u.missT = 0; u.missChance = 0; }
        }
        if (u.armorDebuffT > 0) {
          u.armorDebuffT = Math.max(0, u.armorDebuffT - dt);
          if (u.armorDebuffT <= EPS) { u.armorDebuffT = 0; u.armorDebuff = 0; }
        }
        if (u.armorBuffT > 0) {
          u.armorBuffT = Math.max(0, u.armorBuffT - dt);
          if (u.armorBuffT <= EPS) { u.armorBuffT = 0; u.armorBuff = 0; }
        }
        if (u.chillShieldT > 0) u.chillShieldT = Math.max(0, u.chillShieldT - dt);
        if (u.buffT > 0) u.buffT = Math.max(0, u.buffT - dt);
        if (u.furyT > 0) u.furyT = Math.max(0, u.furyT - dt);
        if (u.furyCd > 0) u.furyCd = Math.max(0, u.furyCd - dt);
        if (u.spellCd > 0) u.spellCd = Math.max(0, u.spellCd - dt);
        if (u.summonCd > 0) u.summonCd = Math.max(0, u.summonCd - dt);
        if (u.slowT > 0) {
          u.slowT = Math.max(0, u.slowT - dt);
          if (u.slowT <= EPS) { u.slowT = 0; u.slowMul = 1; u.atkSlowMul = 1; }
        }
        if (u.kind === 'summon' && u.lifeT > 0) {
          u.lifeT -= dt;
          if (u.lifeT <= EPS) { u.hp = 0; u.alive = false; continue; }
        }
      }

      // Ауры союзников, призывов и наёмников
      for (const a of this.units) {
        if (!a.alive) continue;
        const ask = a.skill;
        if (ask && ask.aura) {
          const au = ask.aura;
          const arR = au.r || 450;
          if (au.kind === 'dmg') {
            for (const u of this.units) {
              if (!u.alive || u.team !== a.team || (u.kind !== 'fighter' && u.kind !== 'summon')) continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) u.auraDmgMul = Math.max(u.auraDmgMul, 1 + au.val);
            }
          } else if (au.kind === 'rangedDmg') {
            for (const u of this.units) {
              if (!u.alive || u.team !== a.team || !u.isRanged || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) u.auraRangedDmgMul = Math.max(u.auraRangedDmgMul, 1 + au.val);
            }
          } else if (au.kind === 'haste') {
            for (const u of this.units) {
              if (!u.alive || u.team !== a.team || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) {
                u.auraAtkMul = Math.max(u.auraAtkMul, 1 + au.val);
                u.auraMoveMul = Math.max(u.auraMoveMul, 1 + au.val);
              }
            }
          } else if (au.kind === 'moveSpeed') {
            for (const u of this.units) {
              if (!u.alive || u.team !== a.team || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) u.auraMoveMul = Math.max(u.auraMoveMul, 1 + au.val);
            }
          } else if (au.kind === 'meleeLifesteal') {
            for (const u of this.units) {
              if (!u.alive || u.team !== a.team || u.isRanged || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) u.auraLifesteal = Math.max(u.auraLifesteal, au.val);
            }
          } else if (au.kind === 'regen') {
            for (const u of this.units) {
              if (!u.alive || u.team !== a.team || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) u.auraRegen = Math.max(u.auraRegen, au.val);
            }
          } else if (au.kind === 'armor') {
            for (const u of this.units) {
              if (!u.alive || u.team !== a.team || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) u.auraArmor = Math.max(u.auraArmor, au.val);
            }
          } else if (au.kind === 'manaRegen') {
            for (const u of this.units) {
              if (!u.alive || u.team !== a.team || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) u.auraManaRegen = Math.max(u.auraManaRegen, au.val);
            }
          } else if (au.kind === 'thorns') {
            for (const u of this.units) {
              if (!u.alive || u.team !== a.team || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) u.auraThorns = Math.max(u.auraThorns, au.val);
            }
          } else if (au.kind === 'enemyDmgDown') {
            for (const u of this.units) {
              if (!u.alive || u.team === a.team || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) {
                u.auraEnemyDmgMul = Math.max(0.55, u.auraEnemyDmgMul * (1 - au.val));
              }
            }
          } else if (au.kind === 'enemySlow') {
            for (const u of this.units) {
              if (!u.alive || u.team === a.team || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) {
                u.auraEnemySlowMul = Math.min(u.auraEnemySlowMul, 1 - au.val);
              }
            }
          } else if (au.kind === 'heartstopper') {
            for (const u of this.units) {
              if (!u.alive || u.team === a.team || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) <= arR) {
                const dps = au.flatDps + u.maxHp * au.pctMaxHp;
                this.applyHit(a, u, dps * dt, 'magic', false, { isSpell: true });
              }
            }
          } else if (au.kind === 'geyser') {
            for (const u of this.units) {
              if (!u.alive || u.kind === 'king') continue;
              if (Math.hypot(u.x - a.x, u.y - a.y) > arR) continue;
              if (u.team === a.team) u.auraRegen = Math.max(u.auraRegen, au.healPerSec);
              else this.applyHit(a, u, au.enemyDps * dt, 'magic', false, { isSpell: true });
            }
          }
        }
        // Аура огня у призванного Инфернала/Диабло
        if (a.burnDps > 0 && a.burnR > 0) {
          for (const u of this.units) {
            if (!u.alive || u.team === a.team || u.kind === 'king') continue;
            if (Math.hypot(u.x - a.x, u.y - a.y) <= a.burnR) {
              this.applyHit(a, u, a.burnDps * dt, 'magic', false, { isSpell: true });
            }
          }
        }
        // Ауры наёмников
        if (a.typeId === 'h04V') {
          for (const u of this.units) {
            if (!u.alive || u.team !== 1) continue;
            if (Math.hypot(u.x - a.x, u.y - a.y) <= 300) u.auraDmgMul = Math.max(u.auraDmgMul, 1.08);
          }
        } else if (a.typeId === 'h04T' || a.typeId === 'h05B') {
          const reg = a.typeId === 'h05B' ? 10 : 3;
          for (const u of this.units) {
            if (!u.alive || u.team !== 1) continue;
            if (Math.hypot(u.x - a.x, u.y - a.y) <= 300) u.auraRegen = Math.max(u.auraRegen, reg);
          }
        } else if (a.typeId === 'h05A') {
          for (const u of this.units) {
            if (!u.alive || u.team !== 0 || (u.kind !== 'fighter' && u.kind !== 'summon')) continue;
            if (Math.hypot(u.x - a.x, u.y - a.y) <= 160) {
              this.applyHit(a, u, 20 * dt, 'magic', false, { isSpell: true });
            }
          }
        }
      }

      // Реген ХП/маны, яд, Withdraw, Бешенство, Мины, Призывы и активные способности
      let anyEnemiesAlive = false;
      for (const u of this.units) if (u.alive && u.team === 1) { anyEnemiesAlive = true; break; }

      for (const u of this.units) {
        if (!u.alive) continue;
        const sk = u.skill;

        const totalRegen = (u.hpRegen || 0) + (u.auraRegen || 0);
        if (totalRegen > 0 && u.hp < u.maxHp) {
          u.hp = Math.min(u.maxHp, u.hp + totalRegen * dt);
        }
        if (u.maxMana > 0 && u.typeId !== 'h00X' && u.typeId !== 'h11Y') {
          const mReg = (u.manaRegen || 0) + (u.auraManaRegen || 0) * u.maxMana;
          if (mReg > 0 && u.mana < u.maxMana) {
            u.mana = Math.min(u.maxMana, u.mana + mReg * dt);
          }
        }
        if (u.poisonT > 0) {
          u.poisonT = Math.max(0, u.poisonT - dt);
          this.applyHit(null, u, u.poisonDps * dt, 'magic', false, { isSpell: true });
          if (u.poisonT <= EPS) { u.poisonT = 0; u.poisonDps = 0; }
        }
        if (!u.alive) continue;

        if (sk && sk.withdraw && !u.withdrawUsed && u.hp <= u.maxHp * sk.withdraw.hpPct) {
          u.withdrawUsed = true;
          u.withdrawT = sk.withdraw.dur;
          this.pushFx({ kind: 'withdraw', x: u.x, y: u.y, r: u.r * 1.45 });
        }
        if (sk && sk.frenzy && anyEnemiesAlive && u.hp > 1) {
          u.hp = Math.max(1, u.hp - sk.frenzy.hpDrain * dt);
        }
        if (sk && sk.fury && u.furyCd <= EPS && u.stunT <= EPS && anyEnemiesAlive) {
          const near = this.units.some(e => e.alive && e.team !== u.team && Math.hypot(e.x - u.x, e.y - u.y) <= u.range + 150);
          if (near) {
            u.furyT = sk.fury.dur;
            u.furyCd = sk.fury.cd;
          }
        }
        if (sk && sk.mirage && !u.mirageDone && anyEnemiesAlive) {
          u.mirageDone = true;
          const cnt = sk.mirage.count || 2;
          for (let m = 0; m < cnt; m++) this.spawnSummon(u, sk.mirage, true);
        }
        if (sk && sk.summon && u.summonCd <= EPS && u.stunT <= EPS && anyEnemiesAlive) {
          u.summonIds = u.summonIds.filter(sid => {
            const su = byId.get(sid);
            return su && su.alive;
          });
          if (u.summonIds.length < (sk.summon.max || 2)) {
            this.spawnSummon(u, sk.summon, false);
            u.summonCd = sk.summon.cd || 20;
          }
        }
        if (sk && sk.mine) {
          if (u.mineFuse < 0) {
            const triggered = this.units.some(e => e.alive && e.team !== u.team && Math.hypot(e.x - u.x, e.y - u.y) <= 240);
            if (triggered) u.mineFuse = sk.mine.fuse;
          } else {
            u.mineFuse -= dt;
            if (u.mineFuse <= EPS) {
              const mr = sk.mine.r || 180;
              for (const o of this.units) {
                if (!o.alive || o.team === u.team) continue;
                if (Math.hypot(o.x - u.x, o.y - u.y) <= mr) {
                  this.applyHit(u, o, sk.mine.dmg, 'chaos', false, { isSpell: true });
                }
              }
              this.pushFx({ kind: 'splash', x: u.x, y: u.y, r: mr });
              u.hp = 0;
              u.alive = false;
              continue;
            }
          }
        }

        // Активные периодические способности (не срабатывают в стане)
        if (!sk || u.stunT > EPS || u.spellCd > EPS) continue;

        if (sk.pulseAoe) {
          const sp = sk.pulseAoe;
          const es = this.units
            .filter(e => e.alive && e.team !== u.team && Math.hypot(e.x - u.x, e.y - u.y) <= sp.r)
            .sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))
            .slice(0, sp.maxTargets || 4);
          if (es.length > 0) {
            for (const e of es) {
              this.applyHit(u, e, sp.dmg, sp.atkType || 'magic', false, {
                isSpell: true,
                slowHit: sp.slowMul ? { moveMul: sp.slowMul, atkMul: 0.85, dur: sp.slowDur || 4 } : null,
              });
            }
            this.pushFx({ kind: 'splash', x: u.x, y: u.y, r: sp.r * 0.72 });
            u.spellCd = sp.cd;
            continue;
          }
        }
        if (sk.chainSpell) {
          const cs = sk.chainSpell;
          let cur = this.units
            .filter(e => e.alive && e.team !== u.team && Math.hypot(e.x - u.x, e.y - u.y) <= cs.r)
            .sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0];
          if (cur) {
            const hit = new Set();
            let fromX = u.x, fromY = u.y;
            let dmg = cs.dmg;
            for (let hop = 0; hop < (cs.maxTargets || 5) && cur; hop++) {
              hit.add(cur.id);
              this.applyHit(u, cur, dmg, cs.atkType || 'magic', false, { isSpell: true });
              this.pushFx({ kind: 'chain', x0: fromX, y0: fromY, x1: cur.x, y1: cur.y });
              fromX = cur.x; fromY = cur.y;
              dmg *= (1 - (cs.decay || 0.15));
              let next = null, bd = 320;
              for (const o of this.units) {
                if (!o.alive || o.team === u.team || hit.has(o.id)) continue;
                const d = Math.hypot(o.x - fromX, o.y - fromY);
                if (d <= bd) { bd = d; next = o; }
              }
              cur = next;
            }
            u.spellCd = cs.cd;
            continue;
          }
        }
        if (sk.nova) {
          const nv = sk.nova;
          const es = this.units.filter(e => e.alive && e.team !== u.team && (!nv.groundOnly || !e.isFlying) && Math.hypot(e.x - u.x, e.y - u.y) <= nv.r);
          if (es.length > 0) {
            for (const e of es) {
              this.applyHit(u, e, nv.dmg, 'magic', false, {
                isSpell: true,
                slowHit: nv.slowMul ? { moveMul: nv.slowMul, atkMul: 0.85, dur: nv.slowDur || 4 } : null,
                stunDur: nv.stunDur ? (e.isBoss ? (nv.bossStun || 0.25) : nv.stunDur) : 0,
              });
            }
            this.pushFx({ kind: 'splash', x: u.x, y: u.y, r: nv.r });
            u.spellCd = nv.cd;
            continue;
          }
        }
        if (sk.iceStar) {
          const ic = sk.iceStar;
          const tg = this.units
            .filter(e => e.alive && e.team !== u.team && Math.hypot(e.x - u.x, e.y - u.y) <= ic.r)
            .sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0];
          if (tg) {
            this.applyHit(u, tg, ic.targetDmg, 'magic', false, { isSpell: true, slowHit: { moveMul: ic.slowMul, atkMul: 0.85, dur: ic.slowDur } });
            for (const o of this.units) {
              if (!o.alive || o.team === u.team || o.id === tg.id) continue;
              if (Math.hypot(o.x - tg.x, o.y - tg.y) <= ic.r * 0.85) {
                this.applyHit(u, o, ic.novaDmg, 'magic', false, { isSpell: true, slowHit: { moveMul: ic.slowMul, atkMul: 0.85, dur: ic.slowDur } });
              }
            }
            this.pushFx({ kind: 'splash', x: tg.x, y: tg.y, r: ic.r * 0.85 });
            u.spellCd = ic.cd;
            continue;
          }
        }
        if (sk.stormBolt) {
          const sb = sk.stormBolt;
          const tg = this.units
            .filter(e => e.alive && e.team !== u.team && Math.hypot(e.x - u.x, e.y - u.y) <= sb.r)
            .sort((a, b) => (b.isBoss - a.isBoss) || (b.hp - a.hp))[0];
          if (tg) {
            this.applyHit(u, tg, sb.dmg, 'magic', false, { isSpell: true, stunDur: tg.isBoss ? sb.bossDur : sb.dur });
            this.pushFx({ kind: 'lightning', x0: u.x, y0: u.y, x1: tg.x, y1: tg.y });
            u.spellCd = sb.cd;
            continue;
          }
        }
        if (sk.haunt) {
          const ht = sk.haunt;
          const tg = this.units
            .filter(e => e.alive && e.team !== u.team && Math.hypot(e.x - u.x, e.y - u.y) <= ht.r)
            .sort((a, b) => (b.isBoss - a.isBoss) || (b.hp - a.hp))[0];
          if (tg) {
            this.applyHit(u, tg, ht.dps * 0.5, 'magic', false, {
              isSpell: true,
              poisonHit: { dps: ht.dps, dur: ht.dur },
              slowHit: { moveMul: 0.85, atkMul: ht.atkMul, dur: ht.dur },
            });
            this.pushFx({ kind: 'chain', x0: u.x, y0: u.y, x1: tg.x, y1: tg.y });
            u.spellCd = ht.cd;
            continue;
          }
        }
        if (sk.entangle) {
          const en = sk.entangle;
          const tg = this.units
            .filter(e => e.alive && e.team !== u.team && !e.isFlying && Math.hypot(e.x - u.x, e.y - u.y) <= en.r)
            .sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0];
          if (tg) {
            this.applyHit(u, tg, en.dps, 'magic', false, {
              isSpell: true,
              poisonHit: { dps: en.dps, dur: tg.isBoss ? en.bossDur : en.dur },
              stunDur: tg.isBoss ? en.bossDur : en.dur,
            });
            this.pushFx({ kind: 'splash', x: tg.x, y: tg.y, r: tg.r * 1.5 });
            u.spellCd = en.cd;
            continue;
          }
        }
        if (sk.seduce) {
          const sd = sk.seduce;
          const es = this.units.filter(e => e.alive && e.team !== u.team && Math.hypot(e.x - u.x, e.y - u.y) <= sd.r);
          if (es.length > 0) {
            for (const e of es) {
              e.missChance = Math.max(e.missChance, sd.miss);
              e.missT = Math.max(e.missT, sd.dur);
            }
            this.pushFx({ kind: 'shield', x: u.x, y: u.y, r: sd.r * 0.65 });
            u.spellCd = sd.cd;
            continue;
          }
        }
        if (sk.singleHeal) {
          const sh = sk.singleHeal;
          const ally = this.units
            .filter(a => a.alive && a.team === u.team && a.kind !== 'king' && a.hp < a.maxHp * 0.96 && Math.hypot(a.x - u.x, a.y - u.y) <= sh.r)
            .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))[0];
          if (ally) {
            ally.hp = Math.min(ally.maxHp, ally.hp + sh.amt);
            this.pushFx({ kind: 'heal', x: ally.x, y: ally.y, r: ally.r * 1.4 });
            u.spellCd = sh.cd;
            continue;
          }
        }
        if (sk.aoeHeal) {
          const ah = sk.aoeHeal;
          const allies = this.units
            .filter(a => a.alive && a.team === u.team && a.kind !== 'king' && a.hp < a.maxHp * 0.98 && Math.hypot(a.x - u.x, a.y - u.y) <= ah.r)
            .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))
            .slice(0, ah.maxTargets || 5);
          if (allies.length > 0) {
            for (const ally of allies) {
              ally.hp = Math.min(ally.maxHp, ally.hp + ah.amt);
              this.pushFx({ kind: 'heal', x: ally.x, y: ally.y, r: ally.r * 1.35 });
            }
            u.spellCd = ah.cd;
            continue;
          }
        }
        if (sk.chainHeal) {
          const ch = sk.chainHeal;
          const allies = this.units
            .filter(a => a.alive && a.team === u.team && a.kind !== 'king' && a.hp < a.maxHp * 0.98 && Math.hypot(a.x - u.x, a.y - u.y) <= ch.r)
            .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))
            .slice(0, ch.maxTargets || 7);
          if (allies.length > 0) {
            let amt = ch.amt;
            let fx0 = u.x, fy0 = u.y;
            for (const ally of allies) {
              ally.hp = Math.min(ally.maxHp, ally.hp + amt);
              this.pushFx({ kind: 'heal', x: ally.x, y: ally.y, r: ally.r * 1.25 });
              this.pushFx({ kind: 'chain', x0: fx0, y0: fy0, x1: ally.x, y1: ally.y });
              fx0 = ally.x; fy0 = ally.y;
              amt *= (1 - (ch.decay || 0.1));
            }
            u.spellCd = ch.cd;
            continue;
          }
        }
        if (sk.waterShield && anyEnemiesAlive) {
          const ws = sk.waterShield;
          const ally = this.units
            .filter(a => a.alive && a.team === u.team && a.kind !== 'king' && a.armorBuffT <= 1 && Math.hypot(a.x - u.x, a.y - u.y) <= ws.r)
            .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp) || (a.y - b.y))[0];
          if (ally) {
            ally.armorBuff = Math.max(ally.armorBuff, ws.armorAdd);
            ally.armorBuffT = Math.max(ally.armorBuffT, ws.dur);
            ally.chillShieldT = Math.max(ally.chillShieldT, ws.dur);
            this.pushFx({ kind: 'shield', x: ally.x, y: ally.y, r: ally.r * 1.5 });
            u.spellCd = ws.cd;
          }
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
          this.applyHit(atk, tg, p.dmg, p.atkType, p.isCrit, {
            frostSlow: p.frostSlow,
            poison: p.poison,
            slowHit: p.slowHit,
            poisonHit: p.poisonHit,
            armorBreak: p.armorBreak,
            stunDur: p.stunDur,
          });
          if (p.onHitMagic && tg.alive) {
            this.applyHit(atk, tg, p.onHitMagic, 'magic', false, { isSpell: true });
          }
        }
        if (p.splash) {
          const sr = p.splash.r || 140;
          const sk = p.splash.k || 0.5;
          for (const o of this.units) {
            if (!o.alive || o.team !== p.targetTeam || (tg && o.id === tg.id)) continue;
            if (p.splash.groundOnly && o.isFlying) continue;
            if (Math.hypot(o.x - p.tx, o.y - p.ty) <= sr) {
              this.applyHit(atk, o, p.dmg * sk, p.atkType, false, { isSpell: true });
            }
          }
          this.pushFx({ kind: 'splash', x: p.tx, y: p.ty, r: sr, atkType: p.atkType });
        }
        if (p.bounce && p.bounce.left > 0 && tg) {
          const visited = new Set([tg.id]);
          let bx = p.tx, by = p.ty;
          let bdmg = p.dmg;
          for (let hop = 0; hop < p.bounce.left; hop++) {
            let best = null;
            let bd = p.bounce.area || 300;
            for (const o of this.units) {
              if (!o.alive || o.team !== p.targetTeam || visited.has(o.id)) continue;
              const d = Math.hypot(o.x - bx, o.y - by);
              if (d <= bd) { bd = d; best = o; }
            }
            if (!best) break;
            visited.add(best.id);
            bdmg *= (1 - (p.bounce.damageLoss || 0.3));
            this.applyHit(atk, best, bdmg, p.atkType, false, { isSpell: true });
            this.pushFx({ kind: 'chain', x0: bx, y0: by, x1: best.x, y1: best.y });
            bx = best.x; by = best.y;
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
          if (!v.alive || v.team !== 0 || (v.kind !== 'fighter' && v.kind !== 'summon')) continue;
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
        if (u.immovable || u.stunT > EPS) continue;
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

        const selfMoveMul = (u.buffT > 0 && u.skill && u.skill.selfBuff && u.skill.selfBuff.moveMul) ? u.skill.selfBuff.moveMul : 1;
        const sp = u.moveSpeed * (u.slowMul || 1) * (u.auraEnemySlowMul || 1) * (u.auraMoveMul || 1) * selfMoveMul * (rush && u.team === 1 ? 1.5 : 1);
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
        if (u.stunT > EPS || u.dmgMax <= 0) continue;
        const sk = u.skill;
        const selfAtkMul = (u.buffT > 0 && sk && sk.selfBuff && sk.selfBuff.atkMul) ? sk.selfBuff.atkMul : 1;
        const furyMul = (u.furyT > 0 && sk && sk.fury) ? sk.fury.atkMul : 1;
        const frenzyMul = (sk && sk.frenzy) ? sk.frenzy.atkMul : 1;
        const speedMul = (u.withdrawT > 0 ? 0.1 : 1) * (u.atkSlowMul || u.slowMul || 1) * (u.auraAtkMul || 1) * selfAtkMul * furyMul * frenzyMul;
        u.cd = Math.max(0, u.cd - dt * speedMul);
        const tg = targets.get(u.id);
        if (!tg || !tg.alive) continue;
        if (u.cd > EPS || !this.inAttackRange(u, tg)) continue;

        u.cd = u.attackCd;
        u.hitsCount++;
        const baseDmg = u.dmgMin + this.rand() * (u.dmgMax - u.dmgMin);
        const selfDmgMul = (u.buffT > 0 && sk && sk.selfBuff && sk.selfBuff.dmgMul) ? sk.selfBuff.dmgMul : 1;
        let dmg = baseDmg * u.auraDmgMul * (u.isRanged ? (u.auraRangedDmgMul || 1) : 1) * (u.auraEnemyDmgMul || 1) * selfDmgMul * (rush && u.team === 1 ? 1.5 : 1);
        let isCrit = false;

        if (sk && sk.focusEnergy && u.mana > 0) {
          dmg += Math.floor(u.mana / sk.focusEnergy);
        }
        if (sk && sk.crit && this.rand() < sk.crit.p) {
          dmg *= sk.crit.mul;
          isCrit = true;
        } else if (sk && sk.airCrit && tg.isFlying && this.rand() < sk.airCrit.p) {
          dmg *= sk.airCrit.mul;
          isCrit = true;
        } else if (sk && sk.finishChance && !tg.isBoss && this.rand() < sk.finishChance) {
          dmg *= 60;
          isCrit = true;
        }

        // Способности наёмников
        if (u.typeId === 'h04Y' && tg.kind === 'king') {
          dmg *= 2;
        }

        let splash = u.splash ? { r: u.splash.half || u.splash.full || 120, k: u.splash.halfFactor || 0.5, groundOnly: !!(sk && sk.groundSplash) } : null;
        if (sk && sk.everyNthSplash) {
          u.mana = (u.mana || 0) + 1;
          if (u.mana >= sk.everyNthSplash.n) {
            u.mana = 0;
            splash = { r: sk.everyNthSplash.r, k: sk.everyNthSplash.k };
          }
        }
        if (sk && sk.surge) {
          u.mana = Math.min(sk.surge.hits, (u.mana || 0) + 1);
          if (u.mana >= sk.surge.hits && u.surgeCd <= EPS) {
            u.mana = 0;
            u.surgeCd = sk.surge.cd;
            this.applyHit(u, tg, sk.surge.dmg, 'magic', false, { isSpell: true });
            this.pushFx({ kind: 'lightning', x0: u.x, y0: u.y, x1: tg.x, y1: tg.y });
          }
        }

        let onHitMagic = sk && sk.onHitMagic ? sk.onHitMagic : 0;
        if (sk && sk.manaBonus && u.mana >= sk.manaBonus.cost) {
          u.mana -= sk.manaBonus.cost;
          onHitMagic += sk.manaBonus.dmg;
        }
        let stunDur = 0;
        if (sk && sk.bash && this.rand() < sk.bash.p) {
          onHitMagic += sk.bash.dmg;
          stunDur = tg.isBoss ? (sk.bash.bossDur || 0.2) : sk.bash.dur;
        }
        if (sk && sk.feast && u.hitsCount % sk.feast.hits === 0 && u.hp < u.maxHp) {
          u.hp = Math.min(u.maxHp, u.hp + sk.feast.heal);
          this.pushFx({ kind: 'heal', x: u.x, y: u.y, r: u.r * 1.25 });
        }

        const frostSlow = u.typeId === 'h051';
        const poison = u.typeId === 'h05B';
        const hitOpts = {
          frostSlow,
          poison,
          slowHit: sk && sk.slowHit ? sk.slowHit : null,
          poisonHit: sk && sk.poisonHit ? sk.poisonHit : null,
          armorBreak: sk && sk.armorBreak ? sk.armorBreak : null,
          stunDur,
        };

        if (u.isRanged) {
          const sp = PROJ_SPEED[u.attackType] || 900;
          const fireProj = (targetUnit, dVal, critFlag) => {
            const dist = Math.hypot(targetUnit.x - u.x, targetUnit.y - u.y);
            const dur = clamp(dist / sp, 0.08, 0.45);
            this.projs.push({
              id: this.nextProjId++,
              atkId: u.id,
              tgId: targetUnit.id,
              targetTeam: targetUnit.team,
              x0: u.x,
              y0: u.y,
              x: u.x,
              y: u.y,
              tx: targetUnit.x,
              ty: targetUnit.y,
              t: 0,
              dur,
              dmg: dVal,
              atkType: u.attackType,
              isCrit: critFlag,
              splash,
              bounce: u.bounce ? { area: u.bounce.area || 300, left: Math.max(0, (u.bounce.maxTargets || 1) - 1), damageLoss: u.bounce.damageLoss || 0.3 } : null,
              onHitMagic,
              frostSlow: hitOpts.frostSlow,
              poison: hitOpts.poison,
              slowHit: hitOpts.slowHit,
              poisonHit: hitOpts.poisonHit,
              armorBreak: hitOpts.armorBreak,
              stunDur: hitOpts.stunDur,
            });
          };
          fireProj(tg, dmg, isCrit);
          if (sk && sk.multishot && sk.multishot > 1) {
            const extras = this.units
              .filter(e => e.alive && e.team !== u.team && e.id !== tg.id && this.inAttackRange(u, e))
              .sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))
              .slice(0, sk.multishot - 1);
            for (const ex of extras) fireProj(ex, dmg, false);
          }
        } else {
          this.applyHit(u, tg, dmg, u.attackType, isCrit, hitOpts);
          if (onHitMagic > 0 && tg.alive) {
            this.applyHit(u, tg, onHitMagic, 'magic', false, { isSpell: true });
          }
          if (sk && sk.cleaveProc && this.rand() < sk.cleaveProc.p) {
            for (const o of this.units) {
              if (!o.alive || o.team === u.team || o.id === tg.id || o.isFlying) continue;
              if (Math.hypot(o.x - tg.x, o.y - tg.y) <= sk.cleaveProc.r) {
                this.applyHit(u, o, sk.cleaveProc.dmg, u.attackType, false, { isSpell: true });
              }
            }
            this.pushFx({ kind: 'splash', x: tg.x, y: tg.y, r: sk.cleaveProc.r * 0.7 });
          }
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
  function newSide(name, isBot, cfg, raceId, rollSeed) {
    const isProphet = raceId === 'prophet';
    const rid = isProphet ? 'prophet' : (RACE_BY_ID[raceId] ? raceId : 'mech');
    const rsObj = { s: (rollSeed >>> 0) || 12345 };
    const palette = isProphet ? rollProphetPalette(rsObj, null) : RACE_BY_ID[rid].baseFighters.slice();
    return {
      name,
      isBot,
      raceId: rid,
      palette,
      rollRs: rsObj.s,
      rerollsLeft: isProphet ? PROPHET_CFG.rerollsMax : 0,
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
    const raceId = opts.race === 'prophet'
      ? 'prophet'
      : (opts.race && RACE_BY_ID[opts.race] ? opts.race : 'mech');
    const baseSeed = (seed >>> 0) || 12345;
    const seedA = (baseSeed ^ 0x9E3779B1) >>> 0;
    const seedB = (baseSeed ^ 0x85EBCA6B) >>> 0;
    const s0Seed = opts.isGuest ? seedB : seedA;
    const s1Seed = opts.isGuest ? seedA : seedB;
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
      sides: [newSide('Вы', false, cfg, raceId, s0Seed), newSide('Бот', true, cfg, raceId, s1Seed)],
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
      case 'reroll': {
        if (s.raceId !== 'prophet') return no('Переброс доступен только в режиме Пророк');
        if ((s.rerollsLeft || 0) <= 0) return no('Перебросы закончились');
        s.rerollsLeft--;
        const rsObj = { s: (s.rollRs >>> 0) || 12345 };
        s.palette = rollProphetPalette(rsObj, s.palette);
        s.rollRs = rsObj.s;
        return ok(s.palette.slice());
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

  function scoreFighterVsWave(f, wStats, isAirWave) {
    const sk = f.skill || FIGHTER_SKILLS[f.id] || null;
    let effDps = f.stats.dps || 0;
    if (sk && sk.pulseAoe) {
      effDps += (sk.pulseAoe.dmg * Math.min(sk.pulseAoe.maxTargets || 3, 3)) / Math.max(0.5, sk.pulseAoe.cd || 1.2);
    }
    if (sk && sk.mine) {
      effDps += (sk.mine.dmg * 2) / Math.max(1, sk.mine.fuse || 4);
    }
    if (sk && sk.summon) {
      effDps += ((sk.summon.dmgMin + sk.summon.dmgMax) * 0.5) / Math.max(0.5, sk.summon.atkCd || 1);
    }
    if (sk && sk.multishot) effDps *= 1.6;
    const mult = typeMultiplier(f.stats.attackType, wStats.armorType);
    const dmgScore = effDps * mult * armorReduction(wStats.armor);
    const incMult = typeMultiplier(wStats.attackType, f.stats.armorType);
    const ehp = f.stats.hp / Math.max(0.4, incMult * armorReduction(f.stats.armor));
    let score = (dmgScore * 2.1 + ehp * 0.12) / Math.max(10, f.cost.gold);
    if (sk && (sk.singleHeal || sk.aoeHeal || sk.chainHeal)) score *= 1.15;
    if (sk && sk.aura) score *= 1.12;
    if (sk && sk.summon) score *= 1.12;
    if (isAirWave && (f.stats.range > 200 || f.stats.isFlying || (sk && sk.airCrit))) score *= 1.3;
    return score;
  }

  function dominantArmorFromUnits(units) {
    if (!units || !units.length) return null;
    const weights = {};
    for (const u of units) {
      const f = FIGHTERS[u.typeId];
      if (!f) continue;
      const w = (f.cost.totalGold || f.cost.gold || 50) * (f.stats.range <= 200 ? 1.4 : 1);
      const a = f.stats.armorType;
      weights[a] = (weights[a] || 0) + w;
    }
    let best = null;
    let bestW = -1;
    for (const [arm, w] of Object.entries(weights)) {
      if (w > bestW) { bestW = w; best = arm; }
    }
    return best;
  }

  function botMorning(g, si, style) {
    style = style || 'balanced';
    const s = g.sides[si];
    const cfg = scaleCfg(g.scale);
    const w = WAVES[clamp(g.wave - 1, 0, MAX_WAVES - 1)];
    const wNext = g.wave < MAX_WAVES ? WAVES[g.wave] : null;
    const lookNextW = wNext ? ((wNext.isAir || wNext.isBoss) ? 0.4 : 0.25) : 0;
    const lookCurW = 1 - lookNextW;
    const scoreLookAhead = f => {
      const curSc = scoreFighterVsWave(f, w.stats, w.isAir);
      if (!wNext) return curSc;
      return curSc * lookCurW + scoreFighterVsWave(f, wNext.stats, wNext.isAir) * lookNextW;
    };

    // 0. Если в режиме Пророк на 1-й волне нет дешёвого танка ближнего боя — перебрасываем 1 раз
    if (s.raceId === 'prophet' && g.wave === 1 && s.units.length === 0 && s.rerollsLeft > 0) {
      const hasTank = s.palette.some(tid => {
        const f = FIGHTERS[tid];
        return f && f.stats.range <= 200 && f.cost.gold <= 140 && !(f.skill && f.skill.mine);
      });
      if (!hasTank) act(g, si, { kind: 'reroll' });
    }

    // 0b. Экстренное лечение Короля при просадке ниже 45% ХП
    if (s.healsLeft > 0 && s.kingHp < s.kingMaxHp * 0.45) {
      act(g, si, { kind: 'kingHeal' });
    }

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
          const sc = scoreLookAhead(nxt) * 1.18;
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
        const isFront = f.stats.range <= 240 || !!(f.skill && f.skill.mine);
        const cell = pickCellFor(s, isFront);
        if (!cell) continue;
        const roleBonus = (wantTank === isFront) ? 1.25 : 0.9;
        const sc = scoreLookAhead(f) * roleBonus;
        if (sc > bestScore) {
          bestScore = sc;
          best = { kind: 'build', typeId: tid, col: cell.col, row: cell.row };
        }
      }

      if (!best) break;
      const res = act(g, si, best);
      if (!res.ok) break;
    }

    // 3. Рабочие (Wisps) и грейды добычи дерева (при прорыве на прошлой волне — сначала оборона)
    const lastWave = s.history.length ? s.history[s.history.length - 1] : null;
    const leakedLast = !!(lastWave && lastWave.leaks > 0);
    const wispTarget = style === 'aggressive'
      ? (g.scale === 3 ? 8 : 6)
      : style === 'defensive'
        ? (g.scale === 3 ? 5 : 3)
        : (g.scale === 3 ? 6 : 4);
    if (!leakedLast && s.units.length >= 2 && s.wisps < wispTarget && s.gold >= ECONOMY.wispCost) {
      act(g, si, { kind: 'wisp' });
    }
    if (!leakedLast && s.lumberLv < ECONOMY.lumberUpgrades.length) {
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

    // 5. Наёмники (контрброня соперника, ауры под босса, накопление дерева перед ключевыми волнами)
    const aggSaveWaves = [4, 9, 12, 19];
    const aggSaveLimit = g.scale === 3 ? 320 : 160;
    const saveLumber =
      (style === 'aggressive' && aggSaveWaves.includes(g.wave) && s.lumber < aggSaveLimit) ||
      (style === 'balanced' && g.wave === 9 && s.lumber < 120);
    const shouldSend = !saveLumber && (g.wave >= 2 || style === 'aggressive');
    if (shouldSend) {
      const oppSnap = g.snap && g.snap[1 - si];
      const oppArmor = dominantArmorFromUnits(oppSnap ? oppSnap.units : null);
      const AURA_MERCS = ['h04T', 'h04V', 'h05B', 'h05A'];
      const isBossSoon = w.isBoss || (wNext && wNext.isBoss);
      const scoreMerc = m => {
        let sc = m.income / Math.max(1, m.lumberCost);
        if (oppArmor && typeMultiplier(m.stats.attackType, oppArmor) >= 1.2) sc *= 1.35;
        if ((isBossSoon || g.wave >= 6) && AURA_MERCS.includes(m.id)) sc *= 1.25;
        return sc;
      };
      for (let k = 0; k < 2; k++) {
        const opts = MERCS.filter(m => mercUnlocked(m, g.wave) && m.lumberCost <= s.lumber);
        if (!opts.length) break;
        opts.sort((a, b) => scoreMerc(b) - scoreMerc(a) || (b.lumberCost - a.lumberCost));
        const pick = opts[0];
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
    FIGHTER_SKILLS,
    PROPHET,
    PROPHET_CFG,
    rollProphetPalette,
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
