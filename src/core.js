// Детерминированное ядро симуляции TD:
// 30-волновая кампания + Овертайм, 3 сложности, капы статов (Ур.5 / бюджет 6 очков),
// фиксированная кривая HP (без rubber-banding), отрицательная броня, анти-хил,
// уникальные боссы (10/20/30) и выбор реликвий (1 из 3).
const Core = (function () {
  'use strict';
  const B = typeof BAL !== 'undefined' ? BAL : require('./data/balance.js');
  const R = B.RULES;

  function mulberry32(seed) {
    let a = (seed >>> 0) || 12345;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleArr(arr, randFn) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(randFn() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  function hasRelic(g, id) {
    return !!(g && g.relics && g.relics.indexOf(id) >= 0);
  }

  function getDifficulty(g) {
    const id = g && g.difficulty && B.DIFFICULTIES[g.difficulty] ? g.difficulty : 'normal';
    return B.DIFFICULTIES[id];
  }

  // ---------- Геометрия замкнутых маршрутов ----------
  function buildPath(waypoints, radii, steps = 10) {
    const pts = [];
    const n = waypoints.length;
    const push = (x, y) => {
      if (pts.length && Math.hypot(x - pts[pts.length - 1].x, y - pts[pts.length - 1].y) < 0.05) return;
      pts.push({ x, y });
    };
    for (let i = 0; i < n; i++) {
      const prev = waypoints[(i - 1 + n) % n];
      const curr = waypoints[i];
      const next = waypoints[(i + 1) % n];
      const r = radii[i] || 0;
      if (r <= 0.1) { push(curr.x, curr.y); continue; }
      const v1x = prev.x - curr.x, v1y = prev.y - curr.y, l1 = Math.hypot(v1x, v1y) || 1;
      const v2x = next.x - curr.x, v2y = next.y - curr.y, l2 = Math.hypot(v2x, v2y) || 1;
      const cut = Math.min(r, l1 * 0.45, l2 * 0.45);
      const ax = curr.x + (v1x / l1) * cut, ay = curr.y + (v1y / l1) * cut;
      const bx = curr.x + (v2x / l2) * cut, by = curr.y + (v2y / l2) * cut;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, m = 1 - t;
        push(
          m * m * ax + 2 * m * t * curr.x + t * t * bx,
          m * m * ay + 2 * m * t * curr.y + t * t * by
        );
      }
    }
    const cum = [0];
    let total = 0;
    for (let i = 1; i <= pts.length; i++) {
      const a = pts[i - 1], b = pts[i % pts.length];
      total += Math.hypot(b.x - a.x, b.y - a.y);
      cum.push(total);
    }
    return { pts, cum, total };
  }

  const PATH_CACHE = {};
  function getPath(mapId) {
    if (!PATH_CACHE[mapId]) {
      const m = B.MAPS[mapId] || B.MAPS.circle;
      const path = buildPath(m.pts, m.radii, 12);
      let bestD = 0, bestDist = Infinity;
      for (let d = 0; d < path.total; d += 2) {
        const p = samplePath(path, d);
        const dd = Math.hypot(p.x - m.spawnPos.x, p.y - m.spawnPos.y);
        if (dd < bestDist) { bestDist = dd; bestD = d; }
      }
      path.spawnDist = bestD;
      PATH_CACHE[mapId] = path;
    }
    return PATH_CACHE[mapId];
  }

  function samplePath(path, dist) {
    const total = path.total;
    const d = ((dist % total) + total) % total;
    let lo = 0, hi = path.cum.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (path.cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const a = path.pts[lo], b = path.pts[(lo + 1) % path.pts.length];
    const seg = path.cum[lo + 1] - path.cum[lo] || 1;
    const t = (d - path.cum[lo]) / seg;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  }

  function cellCenter(mapId, ownerIdx, col, row) {
    const m = B.MAPS[mapId] || B.MAPS.circle;
    const g = m.grids[ownerIdx];
    return {
      x: g.x + (col + 0.5) * (g.w / g.cols),
      y: g.y + (row + 0.5) * (g.h / g.rows),
    };
  }

  function towerGrid(tw) {
    return tw && tw.gridIdx != null ? tw.gridIdx : (tw ? tw.owner : 0);
  }

  function getBranchDef(type, branchId) {
    const td = B.TOWERS[type];
    if (!td || !branchId) return null;
    return td.branches.find(b => b.id === branchId) || null;
  }

  // ---------- Лимиты и стоимости улучшений ----------
  function towerPointsUsed(tower) {
    if (!tower || !tower.stats) return 0;
    return ((tower.stats[0] || 1) - 1) + ((tower.stats[1] || 1) - 1) + ((tower.stats[2] || 1) - 1);
  }

  function canUpgradeStat(tower, statIdx) {
    if (!tower || !tower.branchId) return { ok: false, reason: 'need_branch' };
    const br = getBranchDef(tower.type, tower.branchId);
    if (!br || !br.stats[statIdx]) return { ok: false, reason: 'bad_stat' };
    const lv = (tower.stats && tower.stats[statIdx]) || 1;
    if (lv >= R.MAX_STAT_LV) return { ok: false, reason: 'max_stat' };
    if (towerPointsUsed(tower) >= R.MAX_TOWER_POINTS) return { ok: false, reason: 'max_points' };
    return { ok: true, reason: null };
  }

  function canAwaken(tower) {
    if (!tower || !tower.branchId) return { ok: false, reason: 'need_branch' };
    if (tower.awakened) return { ok: false, reason: 'already_awakened' };
    if (towerPointsUsed(tower) < R.MAX_TOWER_POINTS) return { ok: false, reason: 'need_max_points' };
    return { ok: true, reason: null };
  }

  function awakenCost(tower, g) {
    if (!tower) return R.AWAKEN_BASE_COST;
    let count = 0;
    if (g && g.towers) {
      for (const t of g.towers) {
        if (t.owner === tower.owner && t.awakened) count += 1;
      }
    }
    return R.AWAKEN_BASE_COST + count * R.AWAKEN_STEP_COST;
  }

  function upgradeCost(tower, g) {
    const td = B.TOWERS[tower.type];
    if (!td || tower.tier >= 3) return 0;
    const disc = hasRelic(g, 'cheap_evolve') ? 0.75 : 1;
    return Math.round(td.cost * R.TIER_UPGRADE_COST_MUL[tower.tier] * disc);
  }

  function branchCost(tower, g) {
    const td = B.TOWERS[tower.type];
    if (!td) return 0;
    const disc = hasRelic(g, 'cheap_evolve') ? 0.75 : 1;
    return Math.round(td.cost * R.BRANCH_COST_MUL * disc);
  }

  function statCost(tower, statIdx) {
    const chk = canUpgradeStat(tower, statIdx);
    if (!chk.ok) return 0;
    const br = getBranchDef(tower.type, tower.branchId);
    const lv = (tower.stats && tower.stats[statIdx]) || 1;
    const base = br.stats[statIdx].baseCost || R.STAT_BASE_COST;
    const mul = R.STAT_COST_MULS[lv - 1] || 3.8;
    return Math.round(base * mul);
  }

  function sellValue(tower, g) {
    const ratio = hasRelic(g, 'free_sell') ? 1.0 : R.SELL_RATIO;
    return Math.floor((tower.invested || 0) * ratio);
  }

  function earlyWaveBonus(g) {
    if (!g || g.over || g.won || (g.relicChoices && g.relicChoices.length)) return 0;
    if (g.wave >= R.MAX_CAMPAIGN_WAVE && !g.overtime) return 0;
    if (g.waveTimer <= 0.5) return 0;
    if (g.wave === 0) return 0;
    const frac = Math.min(1, g.waveTimer / R.WAVE_INTERVAL);
    const raw = frac * (14 + g.wave * 2.4);
    return Math.max(4, Math.round(raw * (g.mode === 'coop' ? 0.7 : 1)));
  }

  // ---------- Статы башни с учётом уровня, ветки, капа статов, Аганима, аур и реликвий ----------
  function getAuraSpec(tower, g) {
    if (tower.type !== 'aura') return null;
    const td = B.TOWERS.aura;
    const lv = Math.max(0, Math.min(2, (tower.tier || 1) - 1));
    let auraR = td.auraR + lv * 4;
    let dmgAura = td.baseDmgAura[lv];
    let spdAura = td.baseSpdAura[lv];
    let critAura = 0;
    let critMulAura = 0;
    let cdrAura = 0;
    let rangeAura = 0;

    if (tower.branchId) {
      const s0 = Math.min(R.MAX_STAT_LV - 1, Math.max(0, ((tower.stats && tower.stats[0]) || 1) - 1));
      const s1 = Math.min(R.MAX_STAT_LV - 1, Math.max(0, ((tower.stats && tower.stats[1]) || 1) - 1));
      const s2 = Math.min(R.MAX_STAT_LV - 1, Math.max(0, ((tower.stats && tower.stats[2]) || 1) - 1));
      if (tower.branchId === 'beast') {
        spdAura = 0.32 + s0 * 0.11;
        auraR = td.auraR + 8 + s1 * 7;
        dmgAura = 0.12 + s2 * 0.08;
      } else if (tower.branchId === 'venge') {
        dmgAura = 0.36 + s0 * 0.14;
        auraR = td.auraR + 8 + s1 * 7;
        critAura = 0.08 + s2 * 0.04;
      } else if (tower.branchId === 'octarine') {
        cdrAura = Math.min(0.62, 0.20 + s0 * 0.08);
        auraR = td.auraR + 8 + s1 * 7;
        rangeAura = 0.10 + s2 * 0.05;
      }
    }

    if (tower.awakened) {
      auraR *= 1.45;
      if (tower.branchId === 'beast') {
        spdAura *= 1.55;
        dmgAura *= 1.55;
      } else if (tower.branchId === 'venge') {
        dmgAura *= 1.55;
        critAura *= 1.55;
        critMulAura = 0.35;
      } else if (tower.branchId === 'octarine') {
        cdrAura = 0.62;
        dmgAura = Math.max(dmgAura, 0.30);
      }
    }

    if (hasRelic(g, 'aura_reach')) {
      auraR *= 1.25;
      dmgAura *= 1.20;
      spdAura *= 1.20;
      critAura *= 1.20;
      cdrAura = Math.min(0.62, cdrAura * 1.20);
      rangeAura *= 1.20;
    }

    auraR = Math.min(tower.awakened ? 148 : 115, auraR);
    return { auraR, dmgAura, spdAura, critAura, critMulAura, cdrAura, rangeAura };
  }

  function getTowerStats(tower, allTowers, mapId, g) {
    const td = B.TOWERS[tower.type];
    const lv = Math.max(0, Math.min(2, (tower.tier || 1) - 1));
    if (tower.type === 'aura') {
      const a = getAuraSpec(tower, g);
      return { ...a, dmg: 0, cd: 0, range: 0, isAura: true };
    }

    let dmg = td.dmg * R.TIER_DMG_MUL[lv];
    let cd = td.cd / R.TIER_SPD_MUL[lv];
    let range = td.range + lv * 4;
    let splashR = td.splashR || 0;
    let slowPct = td.slowPct || 0;
    let slowDur = td.slowDur || 0;

    const out = {
      dmgType: td.dmgType,
      awakened: !!tower.awakened,
      critChance: 0,
      critMul: 1,
      bossExecBonus: 0,
      pureCrit: false,
      fervorStep: 0,
      fervorCap: 0,
      keepFervor: false,
      targets: 1,
      splitMul: 1,
      ricochet: false,
      zoneDps: 0,
      zoneDur: 0,
      zoneR: 0,
      zoneVuln: 0,
      doubleSalvo: false,
      armorShred: 0,
      acidMinResist: R.MIN_PHYS_RESIST,
      acidGoldBonus: 0,
      bounces: 1,
      bounceR: 0,
      zeusUlt: false,
      hpPct: 0,
      killReset: 0,
      poisonDur: 0,
      poisonDps: 0,
      explodeDmg: 0,
      explodeHpPct: 0,
      explodeR: 0,
      chainPlague: false,
      stunDur: 0,
      spikeR: 0,
      novaR: 0,
      applyVuln: 0,
      vortexDur: 0,
      vortexR: 0,
      vortexDps: 0,
      vortexHpPct: 0,
      minCd: 0.11,
      isAura: false,
    };

    const s0 = Math.min(R.MAX_STAT_LV - 1, Math.max(0, ((tower.stats && tower.stats[0]) || 1) - 1));
    const s1 = Math.min(R.MAX_STAT_LV - 1, Math.max(0, ((tower.stats && tower.stats[1]) || 1) - 1));
    const s2 = Math.min(R.MAX_STAT_LV - 1, Math.max(0, ((tower.stats && tower.stats[2]) || 1) - 1));

    switch (tower.branchId) {
      case 'pa_crit':
        out.critChance = 0.20 + s0 * 0.10;
        out.critMul = 2.8 + s1 * 0.65;
        dmg += s2 * 24;
        out.bossExecBonus = s2 * 0.12;
        if (tower.awakened) {
          dmg *= 1.45;
          out.pureCrit = true;
        }
        break;
      case 'troll':
        out.fervorStep = 0.16 + s0 * 0.08;
        out.fervorCap = 1.6 + s1 * 0.65;
        dmg = dmg * 0.76 + s2 * 12;
        cd *= 0.68;
        out.minCd = 0.10;
        if (tower.awakened) {
          dmg *= 1.40;
          out.targets = 2;
          out.keepFervor = true;
        }
        break;
      case 'medusa':
        out.targets = 3 + s0;
        out.splitMul = 0.64 + s1 * 0.14;
        dmg += s2 * 16;
        if (tower.awakened) {
          out.targets += 2;
          dmg *= 1.35;
          out.ricochet = true;
        }
        break;
      case 'macropyre':
        out.zoneDps = 28 + s0 * 22;
        out.zoneDur = 3.2 + s1 * 0.8;
        out.zoneR = 28;
        cd *= Math.pow(0.88, s2);
        if (tower.awakened) {
          out.zoneDps *= 1.65;
          out.zoneR = Math.round(out.zoneR * 1.45);
          out.zoneVuln = 0.20;
        }
        break;
      case 'calldown':
        splashR = 38 + s0 * 5;
        dmg += 28 + s1 * 34;
        cd *= Math.pow(0.88, s2);
        if (tower.awakened) {
          dmg *= 1.50;
          out.doubleSalvo = true;
        }
        break;
      case 'acidspray':
        out.armorShred = 0.25 + s0 * 0.12;
        out.zoneDps = 18 + s1 * 16;
        out.zoneR = 32 + s1 * 3;
        out.zoneDur = 3.8 + s2 * 0.9;
        if (tower.awakened) {
          out.zoneDps *= 1.70;
          out.armorShred = Math.max(out.armorShred, 0.70);
          out.acidMinResist = -0.65;
          out.acidGoldBonus = 0.30;
        }
        break;
      case 'zeus':
        out.bounces = 4 + s0;
        out.bounceR = 54;
        dmg += s1 * 22;
        cd *= Math.pow(0.88, s2);
        if (tower.awakened) {
          out.bounces += 4;
          dmg *= 1.40;
          out.zeusUlt = true;
        }
        break;
      case 'lina':
        dmg = dmg * 3.6 + s0 * 80;
        cd = 2.7 * Math.pow(0.88, s1);
        out.hpPct = 0.025 + s2 * 0.015;
        if (tower.awakened) {
          dmg *= 1.55;
          out.hpPct += 0.03;
          out.killReset = 0.55;
        }
        break;
      case 'sandking':
        out.explodeDmg = 48 + s0 * 36;
        out.explodeHpPct = 0.05 + s0 * 0.03;
        out.explodeR = 34 + s1 * 5;
        out.poisonDur = 4.0 + s2 * 1.0;
        out.poisonDps = 12 + s2 * 10;
        if (tower.awakened) {
          out.explodeDmg = Math.round(out.explodeDmg * 1.60);
          out.poisonDps *= 1.60;
          out.chainPlague = true;
        }
        break;
      case 'lion':
        out.stunDur = Math.min(1.35, 0.75 + s0 * 0.14);
        dmg += 20 + s0 * 40 + s2 * 28;
        slowPct = Math.min(0.65, 0.36 + s1 * 0.06);
        slowDur = 2.2 + s1 * 0.25;
        cd = Math.max(3.0, 4.2 * Math.pow(0.92, s1));
        out.minCd = 3.0;
        out.spikeR = Math.min(72, 36 + s2 * 6);
        if (tower.awakened) {
          dmg *= 2.0;
          out.spikeR += 16;
          out.applyVuln = 0.30;
        }
        break;
      case 'cm_nova':
        slowPct = Math.min(0.75, 0.42 + s0 * 0.07);
        slowDur = 2.8 + s1 * 0.7;
        dmg += s1 * 14;
        out.novaR = 40;
        cd *= Math.pow(0.88, s2);
        if (tower.awakened) {
          dmg *= 2.0;
          out.novaR += 18;
          out.applyVuln = 0.28;
        }
        break;
      case 'enigma':
        out.vortexDur = Math.min(2.0, 1.35 + s0 * 0.15);
        out.vortexR = Math.min(78, 40 + s1 * 6);
        out.vortexDps = 26 + s0 * 20 + s2 * 14;
        cd = Math.max(5.0, 6.4 * Math.pow(0.94, s2));
        out.minCd = 5.0;
        if (tower.awakened) {
          out.vortexDps *= 2.2;
          out.vortexHpPct = 0.025;
          out.zoneVuln = 0.25;
        }
        break;
    }

    if (hasRelic(g, 'dot_master')) {
      out.zoneDps *= 1.45;
      out.vortexDps *= 1.45;
      out.poisonDps *= 1.45;
    }

    // Применяем ближайшие ауры (свои И напарника через стык)
    let bestDmgAura = 0, bestSpdAura = 0, bestCritAura = 0, bestCritMulAura = 0, bestCdrAura = 0, bestRangeAura = 0;
    let extraDmg = 0, extraSpd = 0;
    let buffed = false;
    if (allTowers && allTowers.length) {
      const tp = cellCenter(mapId, towerGrid(tower), tower.col, tower.row);
      for (const a of allTowers) {
        if (a.type !== 'aura') continue;
        const ap = cellCenter(mapId, towerGrid(a), a.col, a.row);
        const spec = getAuraSpec(a, g);
        if (Math.hypot(ap.x - tp.x, ap.y - tp.y) <= spec.auraR + 0.01) {
          buffed = true;
          if (spec.dmgAura > bestDmgAura) { extraDmg += bestDmgAura * 0.25; bestDmgAura = spec.dmgAura; }
          else extraDmg += spec.dmgAura * 0.25;
          if (spec.spdAura > bestSpdAura) { extraSpd += bestSpdAura * 0.25; bestSpdAura = spec.spdAura; }
          else extraSpd += spec.spdAura * 0.25;
          bestCritAura = Math.max(bestCritAura, spec.critAura);
          bestCritMulAura = Math.max(bestCritMulAura, spec.critMulAura || 0);
          bestCdrAura = Math.max(bestCdrAura, spec.cdrAura);
          bestRangeAura = Math.max(bestRangeAura, spec.rangeAura);
        }
      }
    }

    dmg *= (1 + bestDmgAura + Math.min(0.45, extraDmg));
    const relicSpd = hasRelic(g, 'swift_hands') ? 1.15 : 1;
    const spdMul = (1 + bestSpdAura + Math.min(0.50, extraSpd)) * relicSpd;
    const cdrMul = Math.max(0.38, 1 - bestCdrAura);
    if (out.minCd > 0.11) {
      cd = Math.max(out.minCd, cd * cdrMul);
    } else {
      cd = Math.max(out.minCd, (cd / spdMul) * cdrMul);
    }
    range = Math.min(138, range * (1 + bestRangeAura));
    if (bestCritAura > 0) {
      out.critChance = Math.min(0.85, out.critChance + bestCritAura);
      if (out.critMul < 1.8) out.critMul = 1.8;
    }
    if (bestCritMulAura > 0 && out.critChance > 0) {
      out.critMul += bestCritMulAura;
    }

    // Разгон Troll Warlord (Fervor)
    if (out.fervorStep > 0 && tower.fervor > 0) {
      const fMul = 1 + Math.min(out.fervorCap, tower.fervor * out.fervorStep);
      cd = Math.max(0.08, cd / fMul);
    }

    return { ...out, dmg, cd, range, splashR, slowPct, slowDur, buffed };
  }

  // ---------- План волн (30 ступенчатых волн + Овертайм) ----------
  function buildWavePlan(randFn) {
    const T = B.WAVE_TIERS;
    const t1 = shuffleArr(T.t1, randFn);
    const t2 = shuffleArr(T.t2, randFn);
    const t3 = shuffleArr(T.t3, randFn);
    const t4 = shuffleArr(T.t4, randFn);
    const c1 = shuffleArr(T.combo1, randFn);
    const c2 = shuffleArr(T.combo2, randFn);

    const plan = [];
    // W1..4
    plan.push({ kinds: ['normal'] });
    for (let i = 0; i < 3; i++) plan.push({ kinds: [t1[i]] });
    // W5: Mini-boss
    plan.push({ kinds: ['miniboss', 'swarm'], bossCount: 1, escortKind: 'swarm', escortCount: 6, relicWave: 5 });
    // W6..9
    for (let i = 0; i < 4; i++) plan.push({ kinds: [t2[i]] });
    // W10: Boss 1 - Colossus
    plan.push({ kinds: ['boss_colossus'], bossCount: 1, relicWave: 10 });
    // W11..14
    for (let i = 0; i < 4; i++) plan.push({ kinds: [t3[i]] });
    // W15: Mini-boss + regen escort
    plan.push({ kinds: ['miniboss', 'regen'], bossCount: 1, escortKind: 'regen', escortCount: 5, relicWave: 15 });
    // W16..19
    for (let i = 0; i < 4; i++) plan.push({ kinds: [t4[i]] });
    // W20: Boss 2 - Broodmother
    plan.push({ kinds: ['boss_brood'], bossCount: 1, relicWave: 20 });
    // W21..24: Combined waves
    for (let i = 0; i < 4; i++) plan.push({ kinds: c1[i].slice() });
    // W25: 2x Mini-boss + shielded
    plan.push({ kinds: ['miniboss', 'shielded'], bossCount: 2, escortKind: 'shielded', escortCount: 5, relicWave: 25 });
    // W26..29: Elite combined waves
    for (let i = 0; i < 4; i++) plan.push({ kinds: c2[i].slice() });
    // W30: Final Boss - Titan
    plan.push({ kinds: ['boss_titan'], bossCount: 1 });
    return plan;
  }

  function nextFromBag(g) {
    if (!g.bag || !g.bag.length) {
      g.bag = shuffleArr(B.WAVE_BAG, g.rand);
    }
    return g.bag.pop();
  }

  function makeWaveSpec(g, waveNum) {
    if (waveNum >= 1 && waveNum <= R.MAX_CAMPAIGN_WAVE && g.wavePlan && g.wavePlan[waveNum - 1]) {
      return g.wavePlan[waveNum - 1];
    }
    // Овертайм (волна 31+)
    if (waveNum % 5 === 0) {
      const bossCount = waveNum >= 45 ? 3 : 2;
      return { kinds: ['boss'], bossCount };
    }
    const a = nextFromBag(g);
    let b = nextFromBag(g);
    if (b === a) b = nextFromBag(g);
    return { kinds: [a, b] };
  }

  function describeWaveSpec(spec) {
    if (!spec || !spec.kinds || !spec.kinds.length) {
      return { primary: 'normal', label: 'Гоблин', badge: 'База', pillCls: '' };
    }
    const primary = spec.kinds[0];
    const def = B.CREEPS[primary] || B.CREEPS.normal;
    if (spec.kinds.length === 1 || def.isBoss) {
      const cntTxt = (spec.bossCount && spec.bossCount > 1) ? `${spec.bossCount}× ${def.name}` : def.name;
      return { primary, label: cntTxt, badge: def.badge, pillCls: def.pillCls };
    }
    const def2 = B.CREEPS[spec.kinds[1]] || B.CREEPS.normal;
    return {
      primary,
      label: `${def.name} + ${def2.name}`,
      badge: `${def.badge} / ${def2.badge}`,
      pillCls: def.pillCls || def2.pillCls,
    };
  }

  // Фиксированная честная кривая HP (без rubber-banding от DPS!)
  function waveBaseHp(waveNum, diffId) {
    const w = Math.max(1, waveNum);
    const diff = B.DIFFICULTIES[diffId] || B.DIFFICULTIES.normal;
    let base;
    if (w <= R.MAX_CAMPAIGN_WAVE) {
      base = 44 + w * 20 + Math.pow(w, 2.08) * 2.15;
    } else {
      const w30 = 44 + 30 * 20 + Math.pow(30, 2.08) * 2.15;
      base = w30 * Math.pow(1.12, w - R.MAX_CAMPAIGN_WAVE);
    }
    return Math.round(base * diff.hpMul);
  }

  function waveBaseBounty(waveNum, g) {
    const diff = getDifficulty(g);
    const raw = Math.max(5, 5.5 + waveNum * 0.80);
    const relicMul = hasRelic(g, 'greed_gold') ? 1.25 : 1;
    return Math.max(4, Math.round(raw * diff.goldMul * relicMul));
  }

  function creepWeight(g) {
    let w = 0;
    for (const c of g.creeps) w += (B.CREEPS[c.type] && B.CREEPS[c.type].weight) || 0;
    return w;
  }

  function pushEvent(g, ev) {
    g.evSeq = (g.evSeq || 0) + 1;
    ev.id = g.evSeq;
    g.events.push(ev);
    if (g.events.length > 70) g.events.splice(0, g.events.length - 70);
  }

  function clampCreepLimit(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return R.CREEP_LIMIT;
    return Math.max(20, Math.min(500, Math.round(n)));
  }

  function drawRelicChoices(g) {
    const owned = new Set(g.relics || []);
    const pool = B.RELICS.filter(r => !owned.has(r.id));
    if (!pool.length) return null;
    return shuffleArr(pool, g.rand).slice(0, 3).map(r => r.id);
  }

  // ---------- Создание игры ----------
  function newGame(opts) {
    opts = opts || {};
    const mapId = B.MAPS[opts.mapId] ? opts.mapId : 'circle';
    const mode = opts.mode === 'coop' ? 'coop' : 'solo';
    const difficulty = B.DIFFICULTIES[opts.difficulty] ? opts.difficulty : 'normal';
    const diff = B.DIFFICULTIES[difficulty];
    const seed = (opts.seed >>> 0) || 12345;
    const g = {
      mapId,
      mode,
      difficulty,
      seed,
      creepLimit: clampCreepLimit(opts.creepLimit),
      _rngState: seed,
      _lastSnapEvId: 0,
      bag: [],
      wavePlan: null,
      time: 0,
      wave: 0,
      overtime: false,
      won: false,
      nextWaveSpec: null,
      nextWaveKind: 'normal',
      nextWaveInfo: null,
      waveTimer: R.GRACE_TIME,
      spawnQueue: [],
      spawnCd: 0,
      nextId: 1,
      relics: [],
      relicChoices: null,
      relicWavesDone: [],
      players: [
        { gold: (mode === 'solo' ? R.START_GOLD + 40 : R.START_GOLD) + diff.startGoldBonus, kills: 0, dmg: 0 },
        { gold: mode === 'solo' ? 0 : (R.START_GOLD + diff.startGoldBonus), kills: 0, dmg: 0 },
      ],
      towers: [],
      creeps: [],
      zones: [],
      events: [],
      evSeq: 0,
      over: false,
      overReason: null,
    };
    g.rand = function () {
      g._rngState |= 0;
      g._rngState = (g._rngState + 0x6d2b79f5) | 0;
      let t = Math.imul(g._rngState ^ (g._rngState >>> 15), 1 | g._rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    g.wavePlan = buildWavePlan(g.rand);
    g.nextWaveSpec = makeWaveSpec(g, 1);
    g.nextWaveInfo = describeWaveSpec(g.nextWaveSpec);
    g.nextWaveKind = g.nextWaveInfo.primary;
    return g;
  }

  function towerAt(g, gridIdx, col, row) {
    return g.towers.find(t => towerGrid(t) === gridIdx && t.col === col && t.row === row) || null;
  }

  function applyAction(g, playerIdx, act) {
    if (!g || !act || (playerIdx !== 0 && playerIdx !== 1)) {
      return { ok: false, err: 'invalid' };
    }

    // Переход в Овертайм разрешён после победы
    if (act.act === 'overtime') {
      if (!g.won || g.overReason !== 'victory') return { ok: false, err: 'not_won' };
      g.overtime = true;
      g.won = false;
      g.over = false;
      g.overReason = null;
      g.waveTimer = 4.0;
      g.nextWaveSpec = makeWaveSpec(g, g.wave + 1);
      g.nextWaveInfo = describeWaveSpec(g.nextWaveSpec);
      g.nextWaveKind = g.nextWaveInfo.primary;
      pushEvent(g, { kind: 'overtime', wave: g.wave });
      return { ok: true };
    }

    if (g.over) return { ok: false, err: 'game_over' };

    // Выбор реликвии (1 из 3) — разрешён пока игра на паузе выбора
    if (act.act === 'pick_relic') {
      if (!g.relicChoices || !g.relicChoices.length) return { ok: false, err: 'no_choices' };
      const rid = act.relicId;
      if (g.relicChoices.indexOf(rid) < 0 || !B.RELIC_MAP[rid]) return { ok: false, err: 'bad_relic' };
      g.relics.push(rid);
      g.relicChoices = null;
      pushEvent(g, { kind: 'relic', relicId: rid, owner: playerIdx });
      return { ok: true, relicId: rid };
    }

    if (g.relicChoices && g.relicChoices.length) {
      return { ok: false, err: 'pick_relic_first' };
    }

    const p = g.players[playerIdx];

    if (act.act === 'next_wave') {
      if (g.mode === 'coop' && playerIdx !== 0) return { ok: false, err: 'host_only' };
      if (g.wave >= R.MAX_CAMPAIGN_WAVE && !g.overtime) return { ok: false, err: 'final_wave' };
      if (g.waveTimer <= 0.5) return { ok: false, err: 'too_soon' };
      const bonus = earlyWaveBonus(g);
      if (bonus > 0) {
        g.players[0].gold += bonus;
        if (g.mode === 'coop') g.players[1].gold += bonus;
        pushEvent(g, { kind: 'early_bonus', v: bonus });
      }
      startNextWave(g);
      return { ok: true, bonus, wave: g.wave };
    }

    if (act.act === 'build') {
      const td = B.TOWERS[act.type];
      if (!td) return { ok: false, err: 'bad_type' };
      const reqGrid = act.gridIdx != null ? (act.gridIdx | 0) : playerIdx;
      const gridIdx = g.mode === 'solo' ? ((reqGrid === 0 || reqGrid === 1) ? reqGrid : playerIdx) : playerIdx;
      const grid = B.MAPS[g.mapId].grids[gridIdx];
      const col = act.col | 0, row = act.row | 0;
      if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) return { ok: false, err: 'out_of_bounds' };
      if (towerAt(g, gridIdx, col, row)) return { ok: false, err: 'occupied' };
      if (p.gold < td.cost) return { ok: false, err: 'no_gold' };
      p.gold -= td.cost;
      const tw = {
        id: g.nextId++,
        owner: playerIdx,
        gridIdx,
        col,
        row,
        type: td.id,
        tier: 1,
        branchId: null,
        stats: [1, 1, 1],
        awakened: false,
        shots: 0,
        invested: td.cost,
        cd: 0.1,
        fervor: 0,
        lastTargetId: null,
        angle: gridIdx === 0 ? -Math.PI / 2 : Math.PI / 2,
      };
      g.towers.push(tw);
      pushEvent(g, { kind: 'build', owner: playerIdx, towerId: tw.id, type: tw.type });
      return { ok: true, towerId: tw.id };
    }

    if (act.act === 'upgrade') {
      const tw = g.towers.find(t => t.id === act.id && t.owner === playerIdx);
      if (!tw) return { ok: false, err: 'not_found' };
      if (tw.tier >= 3) return { ok: false, err: 'max_tier' };
      const cost = upgradeCost(tw, g);
      if (p.gold < cost) return { ok: false, err: 'no_gold' };
      p.gold -= cost;
      tw.tier += 1;
      tw.invested += cost;
      pushEvent(g, { kind: 'upgrade', owner: playerIdx, towerId: tw.id, tier: tw.tier });
      return { ok: true, tier: tw.tier };
    }

    if (act.act === 'branch') {
      const tw = g.towers.find(t => t.id === act.id && t.owner === playerIdx);
      if (!tw) return { ok: false, err: 'not_found' };
      if (tw.tier < 3) return { ok: false, err: 'need_tier_3' };
      if (tw.branchId) return { ok: false, err: 'already_branched' };
      const br = getBranchDef(tw.type, act.branchId);
      if (!br) return { ok: false, err: 'bad_branch' };
      const cost = branchCost(tw, g);
      if (p.gold < cost) return { ok: false, err: 'no_gold' };
      p.gold -= cost;
      tw.branchId = br.id;
      tw.stats = [1, 1, 1];
      tw.invested += cost;
      pushEvent(g, { kind: 'branch', owner: playerIdx, towerId: tw.id, branchId: br.id });
      return { ok: true, branchId: br.id };
    }

    if (act.act === 'stat') {
      const tw = g.towers.find(t => t.id === act.id && t.owner === playerIdx);
      if (!tw) return { ok: false, err: 'not_found' };
      if (!tw.branchId) return { ok: false, err: 'need_branch' };
      const idx = act.statIdx | 0;
      if (idx < 0 || idx > 2) return { ok: false, err: 'bad_stat' };
      const chk = canUpgradeStat(tw, idx);
      if (!chk.ok) return { ok: false, err: chk.reason };
      const cost = statCost(tw, idx);
      if (p.gold < cost) return { ok: false, err: 'no_gold' };
      p.gold -= cost;
      tw.stats[idx] = (tw.stats[idx] || 1) + 1;
      tw.invested += cost;
      pushEvent(g, { kind: 'stat', owner: playerIdx, towerId: tw.id, statIdx: idx, lv: tw.stats[idx] });
      return { ok: true, lv: tw.stats[idx], points: towerPointsUsed(tw) };
    }

    if (act.act === 'awaken') {
      const tw = g.towers.find(t => t.id === act.id && t.owner === playerIdx);
      if (!tw) return { ok: false, err: 'not_found' };
      const chk = canAwaken(tw);
      if (!chk.ok) return { ok: false, err: chk.reason };
      const cost = awakenCost(tw, g);
      if (p.gold < cost) return { ok: false, err: 'no_gold' };
      p.gold -= cost;
      tw.awakened = true;
      tw.invested += cost;
      pushEvent(g, { kind: 'awaken', owner: playerIdx, towerId: tw.id, branchId: tw.branchId });
      return { ok: true, cost };
    }

    if (act.act === 'sell') {
      const i = g.towers.findIndex(t => t.id === act.id && t.owner === playerIdx);
      if (i < 0) return { ok: false, err: 'not_found' };
      const tw = g.towers[i];
      const refund = sellValue(tw, g);
      g.towers.splice(i, 1);
      p.gold += refund;
      pushEvent(g, { kind: 'sell', owner: playerIdx, refund });
      return { ok: true, refund };
    }

    if (act.act === 'share') {
      if (g.mode !== 'coop') return { ok: false, err: 'not_coop' };
      const amount = Math.max(1, Math.round(act.amount || R.SHARE_AMOUNT));
      if (p.gold < amount) return { ok: false, err: 'no_gold' };
      const otherIdx = 1 - playerIdx;
      p.gold -= amount;
      g.players[otherIdx].gold += amount;
      pushEvent(g, { kind: 'share', from: playerIdx, to: otherIdx, amount });
      return { ok: true, amount };
    }

    return { ok: false, err: 'unknown' };
  }

  // ---------- Спавн и урон ----------
  function spawnCreep(g, type, dist, hpScale, extra) {
    const def = B.CREEPS[type];
    if (!def) return null;
    const path = getPath(g.mapId);
    const d = dist != null ? dist : path.spawnDist;
    const baseHp = waveBaseHp(Math.max(1, g.wave), g.difficulty);
    const maxHp = Math.max(10, Math.round(baseHp * def.hpMul * (hpScale || 1)));
    const bounty = Math.max(2, Math.round(waveBaseBounty(Math.max(1, g.wave), g) * def.bountyMul * (extra && extra.bountyScale != null ? extra.bountyScale : 1)));
    const p = samplePath(path, d);
    const c = {
      id: g.nextId++,
      type,
      dist: d,
      traveled: 0,
      x: p.x,
      y: p.y,
      hp: maxHp,
      maxHp,
      bounty,
      shields: def.shields || 0,
      slowPct: 0,
      slowT: 0,
      stunT: 0,
      stunImmT: 0,
      acidT: 0,
      acidShred: 0,
      acidMinResist: R.MIN_PHYS_RESIST,
      acidGoldBonus: 0,
      vulnT: 0,
      vulnPct: 0,
      causticT: 0,
      causticDps: 0,
      causticDmg: 0,
      causticHpPct: 0,
      causticR: 0,
      causticOwner: 0,
      causticChain: false,
      burnT: 0,
      hitT: 0,
      holdT: 0,
      holdImmT: 0,
      holdAcc: 0,
      summonT: def.summonEvery || 0,
      enraged: false,
      spdMul: 1,
      relicWave: (extra && extra.relicWave) || 0,
    };
    g.creeps.push(c);
    return c;
  }

  function startNextWave(g) {
    g.wave += 1;

    // Реликвия «Военная казна»: +12% к текущему золоту (до +120g) в начале волны
    if (g.wave >= 2 && hasRelic(g, 'gold_interest')) {
      const pCount = g.mode === 'coop' ? 2 : 1;
      for (let i = 0; i < pCount; i++) {
        const gain = Math.min(120, Math.floor(g.players[i].gold * 0.12));
        if (gain > 0) g.players[i].gold += gain;
      }
    }

    const spec = g.nextWaveSpec || makeWaveSpec(g, g.wave);
    const waveCountMul = Math.min(2.1, 1 + Math.max(0, g.wave - 5) * 0.035);
    const coopMul = g.mode === 'coop' ? 1.35 : 1;
    const primary = spec.kinds[0];
    const primaryDef = B.CREEPS[primary];

    if (primaryDef && primaryDef.isBoss) {
      const bCnt = spec.bossCount || 1;
      for (let i = 0; i < bCnt; i++) {
        g.spawnQueue.push({ type: primary, relicWave: spec.relicWave || 0 });
      }
      if (spec.escortKind && spec.escortCount) {
        const eCnt = Math.round(spec.escortCount * coopMul);
        for (let i = 0; i < eCnt; i++) {
          g.spawnQueue.push({ type: spec.escortKind });
        }
      }
    } else if (spec.kinds.length >= 2) {
      const d1 = B.CREEPS[spec.kinds[0]];
      const d2 = B.CREEPS[spec.kinds[1]];
      const c1 = Math.max(4, Math.round(d1.count * 0.56 * waveCountMul * coopMul));
      const c2 = Math.max(4, Math.round(d2.count * 0.56 * waveCountMul * coopMul));
      const maxN = Math.max(c1, c2);
      for (let i = 0; i < maxN; i++) {
        if (i < c1) g.spawnQueue.push({ type: spec.kinds[0] });
        if (i < c2) g.spawnQueue.push({ type: spec.kinds[1] });
      }
    } else {
      const cnt = Math.round(primaryDef.count * waveCountMul * coopMul);
      for (let i = 0; i < cnt; i++) g.spawnQueue.push({ type: primary });
    }

    if (g.wave % R.GOLD_GOBLIN_EVERY === 0 && g.wave < R.MAX_CAMPAIGN_WAVE) {
      g.spawnQueue.push({ type: 'goblin' });
    }

    if (g.wave < R.MAX_CAMPAIGN_WAVE || g.overtime) {
      g.nextWaveSpec = makeWaveSpec(g, g.wave + 1);
      g.nextWaveInfo = describeWaveSpec(g.nextWaveSpec);
      g.nextWaveKind = g.nextWaveInfo.primary;
      g.waveTimer = R.WAVE_INTERVAL;
    } else {
      // Финальная 30-я волна: ждём её зачистки для победы!
      g.nextWaveSpec = null;
      g.nextWaveInfo = { primary: 'boss_titan', label: 'Финал', badge: 'Добей Титана для победы!', pillCls: 'boss' };
      g.nextWaveKind = 'boss_titan';
      g.waveTimer = 0;
    }

    pushEvent(g, { kind: 'wave', wave: g.wave, waveKind: primary });
  }

  function maybeTriggerRelicDraft(g, relicWave) {
    if (!relicWave || g.relicChoices) return;
    if (g.relicWavesDone.indexOf(relicWave) >= 0) return;
    // Проверяем, остались ли ещё живые или в очереди боссы этой волны
    for (const q of g.spawnQueue) {
      if (q && q.relicWave === relicWave) return;
    }
    for (const c of g.creeps) {
      if (c.hp > 0 && c.relicWave === relicWave) return;
    }
    g.relicWavesDone.push(relicWave);
    const choices = drawRelicChoices(g);
    if (choices && choices.length) {
      g.relicChoices = choices;
      pushEvent(g, { kind: 'relic_offer', wave: relicWave, choices });
    }
  }

  function dealDamage(g, c, rawDmg, dmgType, ownerIdx, meta) {
    if (!c || c.hp <= 0) return false;
    meta = meta || {};
    const def = B.CREEPS[c.type];

    // Щиты (как Refraction): удар снимает 1 слой (или 2 с реликвией Пробой щитов / чистым критом)
    if (c.shields > 0 && !meta.isDot) {
      let strip = hasRelic(g, 'shield_breaker') ? 2 : 1;
      if (meta.pureCrit) strip += 1;
      c.shields = Math.max(0, c.shields - strip);
      c.hitT = 0.1;
      if (meta.isCrit) {
        pushEvent(g, { kind: 'crit', x: c.x, y: c.y, r: 10 });
      }
      return false;
    }

    let dmg = rawDmg;

    // Физическая броня и отрицательный срез брони (до -45%, с Аганимом Кислоты до -65%)
    if (dmgType === 'phys' && !meta.pureCrit) {
      let shred = c.acidT > 0 ? c.acidShred : 0;
      if (hasRelic(g, 'shield_breaker')) shred += 0.15;
      const minRes = c.acidT > 0 ? Math.min(R.MIN_PHYS_RESIST, c.acidMinResist || R.MIN_PHYS_RESIST) : R.MIN_PHYS_RESIST;
      const effResist = Math.max(minRes, (def.physResist || 0) - shred);
      dmg *= (1 - effResist);
    }

    // Уязвимость (Аганим огня / контроля / воронки)
    if (c.vulnT > 0 && c.vulnPct > 0) {
      dmg *= (1 + c.vulnPct);
    }

    // Реликвия «Хрупкий лёд»: +22% урона по замедленным / оглушённым / в воронке
    if (hasRelic(g, 'frost_vuln') && (c.slowT > 0 || c.stunT > 0 || c.holdT > 0)) {
      dmg *= 1.22;
    }

    // Реликвия «Охотник на титанов»: +30% урона по боссам и мини-боссам
    if (hasRelic(g, 'boss_slayer') && def.isBoss) {
      dmg *= 1.30;
    }

    // Реликвия «Тайный ожог»: маг. попадания сжигают +1.2% текущего HP
    if (!meta.isDot && !meta.noRelicBurn && dmgType === 'magic' && hasRelic(g, 'arcane_burn')) {
      dmg += c.hp * 0.012;
    }

    // Аганим PA: крит по боссу сносит +4.5% текущего HP
    if (meta.pureCrit && def.isBoss) {
      dmg += c.hp * 0.045;
    }

    if (dmg < 1) dmg = 1;

    c.hp -= dmg;
    if (!meta.isDot) c.hitT = 0.1;
    if (g.players[ownerIdx]) g.players[ownerIdx].dmg += dmg;

    if (meta.isCrit) {
      pushEvent(g, { kind: 'crit', x: c.x, y: c.y, r: meta.pureCrit ? 16 : 13 });
      // Реликвия «Осколочный крит»: криты бьют 35% по площади
      if (!meta.noCritSplash && hasRelic(g, 'crit_splash')) {
        const snap = g.creeps.slice();
        for (const other of snap) {
          if (other !== c && other.hp > 0 && Math.hypot(other.x - c.x, other.y - c.y) <= 32) {
            dealDamage(g, other, dmg * 0.35, dmgType, ownerIdx, { isDot: false, noCritSplash: true, noRelicBurn: true });
          }
        }
      }
    }

    // Фаза 2 финального босса (Титан: ярость при ≤50% HP)
    if (c.hp > 0 && !c.enraged && def.enrageAt && c.hp <= c.maxHp * def.enrageAt) {
      c.enraged = true;
      c.spdMul = 1.35;
      c.slowT = 0;
      c.slowPct = 0;
      c.stunT = 0;
      c.holdT = 0;
      pushEvent(g, { kind: 'enrage', x: c.x, y: c.y });
      for (let k = 0; k < 4; k++) {
        spawnCreep(g, 'sprinter', c.dist + (k - 1.5) * 6, 0.65, { bountyScale: 0.4 });
      }
    }

    if (c.hp <= 0) {
      const idx = g.creeps.indexOf(c);
      if (idx >= 0) g.creeps.splice(idx, 1);
      const goldGain = (c.acidT > 0 && c.acidGoldBonus > 0)
        ? Math.round(c.bounty * (1 + c.acidGoldBonus))
        : c.bounty;
      g.players[ownerIdx].gold += goldGain;
      g.players[ownerIdx].kills += 1;
      pushEvent(g, { kind: 'gold', x: c.x, y: c.y, v: goldGain, owner: ownerIdx, isBoss: !!def.isBoss });

      if (def.splits > 0) {
        for (let k = 0; k < def.splits; k++) {
          spawnCreep(g, 'swarm', c.dist + (k === 0 ? -5 : 5), 0.9, { bountyScale: 0.6 });
        }
      }

      // Едкий финал (Sand King): взрыв при смерти (+ цепное заражение с Аганимом!)
      if (c.causticT > 0 && (c.causticDmg > 0 || c.causticHpPct > 0)) {
        const burstDmg = c.causticDmg + Math.round(c.maxHp * (c.causticHpPct || 0));
        pushEvent(g, { kind: 'burst', x: c.x, y: c.y, r: c.causticR, bkind: 'acid' });
        const snapCreeps = g.creeps.slice();
        for (const other of snapCreeps) {
          if (other.hp > 0 && Math.hypot(other.x - c.x, other.y - c.y) <= c.causticR) {
            if (c.causticChain && other.causticT <= 0) {
              other.causticT = 3.5;
              other.causticDps = Math.max(other.causticDps || 0, c.causticDps || 0);
              other.causticDmg = Math.max(other.causticDmg || 0, c.causticDmg);
              other.causticHpPct = Math.max(other.causticHpPct || 0, c.causticHpPct || 0);
              other.causticR = Math.max(other.causticR || 0, c.causticR);
              other.causticOwner = c.causticOwner;
              other.causticChain = true;
            }
            dealDamage(g, other, burstDmg, 'magic', c.causticOwner, { isDot: false, noRelicBurn: true });
          }
        }
      }

      if (c.relicWave) {
        maybeTriggerRelicDraft(g, c.relicWave);
      }
      return true;
    }
    return false;
  }

  function findTargets(g, pos, range, maxCount, preferHighestHp) {
    const inRange = [];
    for (const c of g.creeps) {
      if (c.hp <= 0) continue;
      const d = Math.hypot(c.x - pos.x, c.y - pos.y);
      if (d <= range) inRange.push({ c, d });
    }
    if (!inRange.length) return [];
    if (preferHighestHp) {
      inRange.sort((a, b) => b.c.hp - a.c.hp);
    } else {
      inRange.sort((a, b) => b.c.traveled - a.c.traveled);
    }
    return inRange.slice(0, maxCount).map(x => x.c);
  }

  function fireTower(g, tw, st, pos) {
    const targets = findTargets(g, pos, st.range, st.targets, tw.branchId === 'lina');
    if (!targets.length) return false;
    const primary = targets[0];
    tw.angle = Math.atan2(primary.y - pos.y, primary.x - pos.x);
    tw.shots = (tw.shots || 0) + 1;
    tw._nextCdMul = 1;

    // Пыл битвы (Troll Warlord)
    if (tw.branchId === 'troll') {
      if (st.keepFervor || tw.lastTargetId === primary.id) tw.fervor = Math.min(24, (tw.fervor || 0) + 1);
      else tw.fervor = Math.max(1, Math.floor((tw.fervor || 0) * 0.5));
      tw.lastTargetId = primary.id;
    }

    const rollCrit = () => st.critChance > 0 && g.rand() < st.critChance;

    if (tw.type === 'sniper') {
      for (const tg of targets) {
        const crit = rollCrit();
        const def = B.CREEPS[tg.type];
        let dmg = st.dmg * (tw.branchId === 'medusa' ? st.splitMul : 1);
        if (st.bossExecBonus > 0 && (def.isBoss || tg.hp <= tg.maxHp * 0.35)) {
          dmg *= (1 + st.bossExecBonus);
        }
        if (crit) dmg *= st.critMul;
        pushEvent(g, { kind: 'bolt', x1: pos.x, y1: pos.y, x2: tg.x, y2: tg.y, crit, owner: tw.owner, br: tw.branchId });
        dealDamage(g, tg, dmg, 'phys', tw.owner, { isCrit: crit, pureCrit: !!(crit && st.pureCrit) });

        // Аганим Медузы: рикошет каждой стрелы в ближайшего соседа
        if (st.ricochet) {
          let bounce = null, bd = 46;
          for (const other of g.creeps) {
            if (other === tg || other.hp <= 0) continue;
            const d = Math.hypot(other.x - tg.x, other.y - tg.y);
            if (d < bd) { bd = d; bounce = other; }
          }
          if (bounce) {
            pushEvent(g, { kind: 'bolt', x1: tg.x, y1: tg.y, x2: bounce.x, y2: bounce.y, crit: false, owner: tw.owner, br: 'medusa' });
            dealDamage(g, bounce, dmg * 0.65, 'phys', tw.owner, { isCrit: false });
          }
        }
      }
      return true;
    }

    if (tw.type === 'catapult') {
      pushEvent(g, { kind: 'rock', x1: pos.x, y1: pos.y, x2: primary.x, y2: primary.y, br: tw.branchId, owner: tw.owner });
      const snap = g.creeps.slice();
      for (const tg of snap) {
        if (Math.hypot(tg.x - primary.x, tg.y - primary.y) <= st.splashR) {
          const crit = rollCrit();
          dealDamage(g, tg, st.dmg * (crit ? st.critMul : 1), 'phys', tw.owner, { isCrit: crit });
          // Аганим Авиаудара: двойной залп + замедление
          if (st.doubleSalvo && tg.hp > 0) {
            if (!B.CREEPS[tg.type].unslowable) {
              tg.slowPct = Math.max(tg.slowPct, 0.35);
              tg.slowT = Math.max(tg.slowT, 2.0);
            }
            dealDamage(g, tg, st.dmg * 0.65, 'phys', tw.owner, { isCrit: false });
          }
        }
      }
      if (tw.branchId === 'macropyre') {
        g.zones.push({
          kind: 'fire', x: primary.x, y: primary.y, r: st.zoneR,
          dps: st.zoneDps, vuln: st.zoneVuln || 0, t: 0, dur: st.zoneDur, owner: tw.owner,
        });
      } else if (tw.branchId === 'acidspray') {
        g.zones.push({
          kind: 'acid', x: primary.x, y: primary.y, r: st.zoneR,
          dps: st.zoneDps, shred: st.armorShred,
          minResist: st.acidMinResist, goldBonus: st.acidGoldBonus || 0,
          t: 0, dur: st.zoneDur, owner: tw.owner,
        });
      } else {
        pushEvent(g, { kind: 'burst', x: primary.x, y: primary.y, r: st.splashR, bkind: 'splash' });
        if (st.doubleSalvo) {
          pushEvent(g, { kind: 'burst', x: primary.x, y: primary.y, r: st.splashR * 1.15, bkind: 'crit' });
        }
      }
      return true;
    }

    if (tw.type === 'magic') {
      if (tw.branchId === 'zeus') {
        const hit = [primary];
        let curr = primary;
        for (let b = 1; b < st.bounces; b++) {
          let next = null, bd = Infinity;
          for (const c of g.creeps) {
            if (c.hp <= 0 || hit.includes(c)) continue;
            const d = Math.hypot(c.x - curr.x, c.y - curr.y);
            if (d <= st.bounceR && d < bd) { bd = d; next = c; }
          }
          if (!next) break;
          hit.push(next);
          curr = next;
        }
        const pts = [{ x: pos.x, y: pos.y }, ...hit.map(c => ({ x: c.x, y: c.y }))];
        pushEvent(g, { kind: 'chain', pts, owner: tw.owner });
        hit.forEach((tg, i) => {
          const crit = rollCrit();
          dealDamage(g, tg, st.dmg * Math.pow(0.92, i) * (crit ? st.critMul : 1), 'magic', tw.owner, { isCrit: crit });
        });
        // Аганим Зевса: каждый 3-й залп — ульт по 5 врагам на карте (+3% HP)
        if (st.zeusUlt && tw.shots % 3 === 0) {
          const alive = g.creeps.filter(c => c.hp > 0).sort((a, b) => b.hp - a.hp).slice(0, 5);
          for (const zt of alive) {
            pushEvent(g, { kind: 'chain', pts: [{ x: zt.x, y: Math.max(8, zt.y - 44) }, { x: zt.x, y: zt.y }], owner: tw.owner });
            dealDamage(g, zt, st.dmg * 1.15 + zt.hp * 0.03, 'magic', tw.owner, { isCrit: false });
          }
        }
      } else if (tw.branchId === 'lina') {
        const crit = rollCrit();
        const pctDmg = primary.hp * (st.hpPct || 0);
        pushEvent(g, { kind: 'bolt', x1: pos.x, y1: pos.y, x2: primary.x, y2: primary.y, crit: true, lina: true, owner: tw.owner });
        const killed = dealDamage(g, primary, (st.dmg + pctDmg) * (crit ? st.critMul : 1), 'magic', tw.owner, { isCrit: crit });
        if (killed && st.killReset > 0) {
          tw._nextCdMul = 1 - st.killReset;
        }
      } else if (tw.branchId === 'sandking') {
        pushEvent(g, { kind: 'orb', x1: pos.x, y1: pos.y, x2: primary.x, y2: primary.y, col: '#96f23d', owner: tw.owner });
        primary.causticT = st.poisonDur;
        primary.causticDps = Math.max(primary.causticDps || 0, st.poisonDps || 0);
        primary.causticDmg = Math.max(primary.causticDmg || 0, st.explodeDmg);
        primary.causticHpPct = Math.max(primary.causticHpPct || 0, st.explodeHpPct || 0);
        primary.causticR = Math.max(primary.causticR || 0, st.explodeR);
        primary.causticOwner = tw.owner;
        if (st.chainPlague) primary.causticChain = true;
        dealDamage(g, primary, st.dmg, 'magic', tw.owner, {});
      } else {
        pushEvent(g, { kind: 'orb', x1: pos.x, y1: pos.y, x2: primary.x, y2: primary.y, col: '#a78bfa', owner: tw.owner });
        dealDamage(g, primary, st.dmg, 'magic', tw.owner, {});
      }
      return true;
    }

    if (tw.type === 'control') {
      if (tw.branchId === 'lion') {
        pushEvent(g, { kind: 'spike', x1: pos.x, y1: pos.y, x2: primary.x, y2: primary.y, r: st.spikeR, owner: tw.owner });
        const snap = g.creeps.slice();
        for (const tg of snap) {
          if (Math.hypot(tg.x - primary.x, tg.y - primary.y) <= st.spikeR) {
            if ((tg.stunImmT || 0) <= 0) {
              tg.stunT = Math.max(tg.stunT, st.stunDur);
              tg.stunImmT = st.stunDur + 2.4;
            }
            if (!B.CREEPS[tg.type].unslowable) {
              tg.slowPct = Math.max(tg.slowPct, st.slowPct);
              tg.slowT = Math.max(tg.slowT, st.slowDur);
            }
            if (st.applyVuln > 0) {
              tg.vulnPct = Math.max(tg.vulnPct || 0, st.applyVuln);
              tg.vulnT = Math.max(tg.vulnT || 0, 3.5);
            }
            dealDamage(g, tg, st.dmg, 'magic', tw.owner, {});
          }
        }
      } else if (tw.branchId === 'enigma') {
        g.zones.push({
          kind: 'vortex', x: primary.x, y: primary.y, r: st.vortexR,
          dps: st.vortexDps, hpPct: st.vortexHpPct || 0, vuln: st.zoneVuln || 0,
          t: 0, dur: st.vortexDur, owner: tw.owner,
        });
        pushEvent(g, { kind: 'burst', x: primary.x, y: primary.y, r: st.vortexR, bkind: 'vortex' });
      } else if (tw.branchId === 'cm_nova') {
        pushEvent(g, { kind: 'burst', x: primary.x, y: primary.y, r: st.novaR, bkind: 'ice' });
        const snap = g.creeps.slice();
        for (const tg of snap) {
          if (Math.hypot(tg.x - primary.x, tg.y - primary.y) <= st.novaR) {
            if (!B.CREEPS[tg.type].unslowable) {
              tg.slowPct = Math.max(tg.slowPct, st.slowPct);
              tg.slowT = Math.max(tg.slowT, st.slowDur);
            }
            if (st.applyVuln > 0) {
              tg.vulnPct = Math.max(tg.vulnPct || 0, st.applyVuln);
              tg.vulnT = Math.max(tg.vulnT || 0, st.slowDur);
            }
            dealDamage(g, tg, st.dmg, 'magic', tw.owner, {});
          }
        }
      } else {
        pushEvent(g, { kind: 'orb', x1: pos.x, y1: pos.y, x2: primary.x, y2: primary.y, col: '#78c9ff', owner: tw.owner });
        if (!B.CREEPS[primary.type].unslowable) {
          primary.slowPct = Math.max(primary.slowPct, st.slowPct);
          primary.slowT = Math.max(primary.slowT, st.slowDur);
        }
        dealDamage(g, primary, st.dmg, 'magic', tw.owner, {});
      }
      return true;
    }

    return false;
  }

  function step(g, dtRaw) {
    if (!g || g.over || g.won) return;
    if (g.relicChoices && g.relicChoices.length) return;
    const dt = Math.min(0.1, Math.max(0, dtRaw));
    g.time += dt;

    // 1. Таймер и очередь спавна волн
    if (g.wave < R.MAX_CAMPAIGN_WAVE || g.overtime) {
      g.waveTimer -= dt;
      if (g.waveTimer <= 0) startNextWave(g);
    }

    if (g.spawnQueue.length > 0) {
      g.spawnCd -= dt;
      if (g.spawnCd <= 0) {
        const entry = g.spawnQueue.shift();
        const type = typeof entry === 'string' ? entry : entry.type;
        const relicWave = typeof entry === 'object' && entry.relicWave ? entry.relicWave : 0;
        spawnCreep(g, type, null, 1, { relicWave });
        const baseCd = type === 'swarm' ? R.SPAWN_INTERVAL * 0.48 : R.SPAWN_INTERVAL;
        const paceMul = g.spawnQueue.length > 16 ? Math.max(0.38, 16 / g.spawnQueue.length) : 1;
        g.spawnCd = baseCd * paceMul;
      }
    }

    // 2. Зоны на дороге (Макропир, Кислотный туман, Чёрная дыра)
    for (let i = g.zones.length - 1; i >= 0; i--) {
      const z = g.zones[i];
      z.t += dt;
      if (z.t >= z.dur) { g.zones.splice(i, 1); continue; }
      const snap = g.creeps.slice();
      for (const c of snap) {
        if (c.hp <= 0) continue;
        const dd = Math.hypot(c.x - z.x, c.y - z.y);
        if (dd <= z.r) {
          if (z.vuln > 0) {
            c.vulnPct = Math.max(c.vulnPct || 0, z.vuln);
            c.vulnT = Math.max(c.vulnT || 0, 0.5);
          }
          if (z.kind === 'fire') {
            c.burnT = 0.45;
            dealDamage(g, c, z.dps * dt, 'magic', z.owner, { isDot: true });
          } else if (z.kind === 'acid') {
            c.acidT = 0.55;
            c.acidShred = Math.max(c.acidShred, z.shred || 0.25);
            if (z.minResist != null) c.acidMinResist = Math.min(c.acidMinResist || R.MIN_PHYS_RESIST, z.minResist);
            if (z.goldBonus > 0) c.acidGoldBonus = Math.max(c.acidGoldBonus || 0, z.goldBonus);
            dealDamage(g, c, z.dps * dt, 'magic', z.owner, { isDot: true });
          } else if (z.kind === 'vortex') {
            if ((c.holdImmT || 0) <= 0) {
              c.holdT = 0.16;
              c.holdAcc = (c.holdAcc || 0) + dt;
              c.x += (z.x - c.x) * Math.min(1, dt * 3.8);
              c.y += (z.y - c.y) * Math.min(1, dt * 3.8);
              if (c.holdAcc >= 2.0) {
                c.holdAcc = 0;
                c.holdT = 0;
                c.holdImmT = 3.2;
              }
            } else if (!B.CREEPS[c.type].unslowable) {
              c.slowPct = Math.max(c.slowPct, 0.45);
              c.slowT = Math.max(c.slowT, 0.4);
            }
            const vDmg = z.dps * dt + (z.hpPct > 0 ? c.maxHp * z.hpPct * dt : 0);
            dealDamage(g, c, vDmg, 'magic', z.owner, { isDot: true });
          }
        }
      }
    }

    // 3. Движение, статусы, анти-хил, яд и умения боссов
    const path = getPath(g.mapId);
    const diff = getDifficulty(g);
    const globalSpdMul = diff.spdMul * (hasRelic(g, 'greed_gold') ? 1.10 : 1);

    for (let i = g.creeps.length - 1; i >= 0; i--) {
      const c = g.creeps[i];
      if (!c || c.hp <= 0) continue;
      const def = B.CREEPS[c.type];
      if (c.slowT > 0) { c.slowT -= dt; if (c.slowT <= 0) c.slowPct = 0; }
      if (c.stunT > 0) c.stunT -= dt;
      if (c.stunImmT > 0) c.stunImmT -= dt;
      if (c.acidT > 0) {
        c.acidT -= dt;
        if (c.acidT <= 0) { c.acidShred = 0; c.acidMinResist = R.MIN_PHYS_RESIST; c.acidGoldBonus = 0; }
      }
      if (c.vulnT > 0) { c.vulnT -= dt; if (c.vulnT <= 0) c.vulnPct = 0; }
      if (c.burnT > 0) c.burnT -= dt;
      if (c.hitT > 0) c.hitT -= dt;
      if (c.holdT > 0) c.holdT -= dt;
      if (c.holdImmT > 0) c.holdImmT -= dt;
      if (c.holdT <= 0 && c.holdAcc > 0) c.holdAcc = Math.max(0, c.holdAcc - dt * 0.5);

      // Яд Sand King (DoT + анти-хил)
      if (c.causticT > 0) {
        c.causticT -= dt;
        if (c.causticDps > 0) {
          const killed = dealDamage(g, c, c.causticDps * dt, 'magic', c.causticOwner, { isDot: true });
          if (killed) continue;
        }
      }

      // Регенерация с учётом анти-хила (-75% от огня, кислоты или яда)
      if (def.regenPct > 0 && c.hp < c.maxHp) {
        const antiHeal = (c.burnT > 0 || c.acidT > 0 || c.causticT > 0) ? R.ANTI_HEAL_MUL : 1;
        c.hp = Math.min(c.maxHp, c.hp + c.maxHp * def.regenPct * antiHeal * dt);
      }

      // Призыв роя у Босса В.20 (Матка роя)
      if (def.summonEvery > 0) {
        c.summonT -= dt;
        if (c.summonT <= 0) {
          c.summonT = def.summonEvery;
          const cnt = def.summonCount || 3;
          for (let k = 0; k < cnt; k++) {
            spawnCreep(g, 'swarm', c.dist + (k - 1) * 5, 0.72, { bountyScale: 0.35 });
          }
          pushEvent(g, { kind: 'burst', x: c.x, y: c.y, r: 22, bkind: 'vortex' });
        }
      }

      if (c.stunT <= 0 && c.holdT <= 0) {
        const slowMul = (c.slowT > 0 && !def.unslowable) ? (1 - c.slowPct) : 1;
        const delta = def.spd * globalSpdMul * (c.spdMul || 1) * slowMul * dt;
        c.dist += delta;
        c.traveled += delta;
        const p = samplePath(path, c.dist);
        c.x = p.x;
        c.y = p.y;
      }

      if (def.maxLaps && c.traveled >= path.total * def.maxLaps) {
        g.creeps.splice(i, 1);
      }
    }

    // 4. Выстрелы башен
    for (const tw of g.towers) {
      if (tw.type === 'aura') continue;
      tw.cd -= dt;
      if (tw.cd <= 0) {
        const st = getTowerStats(tw, g.towers, g.mapId, g);
        const pos = cellCenter(g.mapId, towerGrid(tw), tw.col, tw.row);
        if (fireTower(g, tw, st, pos)) {
          tw.cd = st.cd * (tw._nextCdMul || 1);
        } else {
          tw.cd = 0.08;
        }
      }
    }

    // 5. Проверка проигрыша по лимиту
    if (creepWeight(g) >= g.creepLimit) {
      g.over = true;
      g.overReason = 'limit';
      pushEvent(g, { kind: 'gameover', wave: g.wave, time: g.time });
      return;
    }

    // 6. Проверка победы (30-я волна полностью зачищена!)
    if (g.wave >= R.MAX_CAMPAIGN_WAVE && !g.overtime && g.spawnQueue.length === 0 && g.creeps.length === 0) {
      g.won = true;
      g.over = true;
      g.overReason = 'victory';
      pushEvent(g, { kind: 'victory', wave: g.wave, time: g.time });
    }
  }

  // ---------- Сериализация снимка для PeerJS ----------
  function exportSnapshot(g, sinceEvId) {
    const events = sinceEvId != null
      ? g.events.filter(e => e.id > sinceEvId).slice(-24)
      : g.events.slice(-24);
    const diff = getDifficulty(g);
    const globalSpdMul = diff.spdMul * (hasRelic(g, 'greed_gold') ? 1.10 : 1);
    return {
      mapId: g.mapId,
      mode: g.mode,
      difficulty: g.difficulty,
      creepLimit: g.creepLimit,
      time: Math.round(g.time * 100) / 100,
      wave: g.wave,
      overtime: g.overtime,
      won: g.won,
      overReason: g.overReason,
      nextWaveKind: g.nextWaveKind,
      nextWaveInfo: g.nextWaveInfo,
      waveTimer: Math.round(g.waveTimer * 10) / 10,
      over: g.over,
      relics: (g.relics || []).slice(),
      relicChoices: g.relicChoices ? g.relicChoices.slice() : null,
      players: g.players.map(p => ({ gold: Math.floor(p.gold), kills: p.kills, dmg: Math.round(p.dmg) })),
      towers: g.towers.map(t => ({
        id: t.id, owner: t.owner, gridIdx: towerGrid(t), col: t.col, row: t.row,
        type: t.type, tier: t.tier, branchId: t.branchId,
        stats: t.stats.slice(), awakened: !!t.awakened, invested: t.invested,
        angle: Math.round((t.angle || 0) * 100) / 100,
      })),
      creeps: g.creeps.map(c => {
        const def = B.CREEPS[c.type];
        const slowMul = (c.slowT > 0 && !def.unslowable) ? (1 - c.slowPct) : 1;
        const effSpd = (c.stunT > 0 || c.holdT > 0) ? 0 : def.spd * globalSpdMul * (c.spdMul || 1) * slowMul;
        return {
          id: c.id, type: c.type,
          dist: Math.round(c.dist * 10) / 10,
          effSpd: Math.round(effSpd * 10) / 10,
          x: Math.round(c.x * 10) / 10, y: Math.round(c.y * 10) / 10,
          hp: Math.round(c.hp), maxHp: c.maxHp, shields: c.shields,
          slowT: c.slowT > 0 ? 1 : 0, stunT: c.stunT > 0 ? 1 : 0,
          holdT: c.holdT > 0 ? 1 : 0,
          acidT: c.acidT > 0 ? 1 : 0, burnT: c.burnT > 0 ? 1 : 0,
          causticT: c.causticT > 0 ? 1 : 0,
          enraged: c.enraged ? 1 : 0,
          hitT: c.hitT > 0 ? 1 : 0,
        };
      }),
      zones: g.zones.map(z => ({
        kind: z.kind, x: Math.round(z.x), y: Math.round(z.y), r: z.r, t: z.t, dur: z.dur,
      })),
      events,
    };
  }

  function applySnapshot(g, snap) {
    if (!snap) return;
    g.mapId = snap.mapId;
    g.mode = snap.mode;
    g.difficulty = snap.difficulty || g.difficulty || 'normal';
    g.creepLimit = clampCreepLimit(snap.creepLimit != null ? snap.creepLimit : g.creepLimit);
    g.time = snap.time;
    g.wave = snap.wave;
    g.overtime = !!snap.overtime;
    g.won = !!snap.won;
    g.overReason = snap.overReason || null;
    g.nextWaveKind = snap.nextWaveKind;
    g.nextWaveInfo = snap.nextWaveInfo || null;
    g.waveTimer = snap.waveTimer;
    g.over = snap.over;
    g.relics = Array.isArray(snap.relics) ? snap.relics.slice() : [];
    g.relicChoices = Array.isArray(snap.relicChoices) ? snap.relicChoices.slice() : null;
    g.players = snap.players;
    g.towers = snap.towers;

    const prevMap = new Map();
    if (g.creeps) {
      for (const pc of g.creeps) prevMap.set(pc.id, pc);
    }
    const nextCreeps = [];
    for (const sc of (snap.creeps || [])) {
      const prev = prevMap.get(sc.id);
      if (prev && prev.rx != null && Math.hypot(prev.rx - sc.x, prev.ry - sc.y) < 35) {
        sc.rx = prev.rx;
        sc.ry = prev.ry;
      } else {
        sc.rx = sc.x;
        sc.ry = sc.y;
      }
      nextCreeps.push(sc);
    }
    g.creeps = nextCreeps;

    g.zones = snap.zones;
    if (!g.events) g.events = [];
    const incoming = snap.events || [];
    for (const ev of incoming) {
      if (ev.id > (g._lastSnapEvId || 0)) {
        g._lastSnapEvId = ev.id;
        g.events.push(ev);
      }
    }
    if (g.events.length > 70) g.events.splice(0, g.events.length - 70);
  }

  function predictGuest(g, dtRaw) {
    if (!g || g.over || g.won || (g.relicChoices && g.relicChoices.length)) return;
    const dt = Math.min(0.05, Math.max(0, dtRaw));
    g.time += dt;
    if (g.wave < R.MAX_CAMPAIGN_WAVE || g.overtime) {
      g.waveTimer = Math.max(0, g.waveTimer - dt);
    }
    if (g.zones) {
      for (let i = 0; i < g.zones.length; i++) g.zones[i].t += dt;
    }
    const path = getPath(g.mapId);
    const k = Math.min(1, dt * 16);
    for (let i = 0; i < g.creeps.length; i++) {
      const c = g.creeps[i];
      if (c.effSpd > 0 && c.dist != null) {
        c.dist += c.effSpd * dt;
        const p = samplePath(path, c.dist);
        c.x = p.x;
        c.y = p.y;
      }
      if (c.rx == null) { c.rx = c.x; c.ry = c.y; }
      c.rx += (c.x - c.rx) * k;
      c.ry += (c.y - c.ry) * k;
      if (c.hitT > 0) c.hitT = Math.max(0, c.hitT - dt);
    }
  }

  return {
    BAL: B,
    clampCreepLimit,
    hasRelic,
    getDifficulty,
    buildPath,
    getPath,
    samplePath,
    cellCenter,
    towerGrid,
    getBranchDef,
    towerPointsUsed,
    canUpgradeStat,
    canAwaken,
    awakenCost,
    upgradeCost,
    branchCost,
    statCost,
    sellValue,
    earlyWaveBonus,
    getAuraSpec,
    getTowerStats,
    waveBaseHp,
    creepWeight,
    newGame,
    towerAt,
    applyAction,
    spawnCreep,
    startNextWave,
    dealDamage,
    step,
    predictGuest,
    exportSnapshot,
    applySnapshot,
    mulberry32,
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Core;
}
