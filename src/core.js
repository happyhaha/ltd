// Детерминированное ядро симуляции нового кооп TD (один бесконечный забег на круге / восьмёрке).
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
      // Найдём ближайшую точку на маршруте к воротам спавна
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

  // ---------- Стоимости ----------
  function upgradeCost(tower) {
    const td = B.TOWERS[tower.type];
    if (!td || tower.tier >= 3) return 0;
    return Math.round(td.cost * R.TIER_UPGRADE_COST_MUL[tower.tier]);
  }

  function branchCost(tower) {
    const td = B.TOWERS[tower.type];
    if (!td) return 0;
    return Math.round(td.cost * R.BRANCH_COST_MUL);
  }

  function statCost(tower, statIdx) {
    const br = getBranchDef(tower.type, tower.branchId);
    if (!br || !br.stats[statIdx]) return 0;
    const lv = (tower.stats && tower.stats[statIdx]) || 1;
    const base = br.stats[statIdx].baseCost || R.STAT_BASE_COST;
    return Math.round(base * Math.pow(R.STAT_COST_EXP, lv - 1) + (lv - 1) * 10);
  }

  function sellValue(tower) {
    return Math.floor((tower.invested || 0) * R.SELL_RATIO);
  }

  // ---------- Статы башни с учётом уровня, ветки, статов и соседних аур ----------
  function getAuraSpec(tower) {
    if (tower.type !== 'aura') return null;
    const td = B.TOWERS.aura;
    const lv = Math.max(0, Math.min(2, (tower.tier || 1) - 1));
    let auraR = td.auraR + lv * 6;
    let dmgAura = td.baseDmgAura[lv];
    let spdAura = td.baseSpdAura[lv];
    let critAura = 0;
    let cdrAura = 0;
    let rangeAura = 0;

    if (tower.branchId) {
      const s0 = ((tower.stats && tower.stats[0]) || 1) - 1;
      const s1 = ((tower.stats && tower.stats[1]) || 1) - 1;
      const s2 = ((tower.stats && tower.stats[2]) || 1) - 1;
      if (tower.branchId === 'beast') {
        spdAura = 0.35 + s0 * 0.10;
        auraR = td.auraR + 14 + s1 * 8;
        dmgAura = 0.10 + s2 * 0.06;
      } else if (tower.branchId === 'venge') {
        dmgAura = 0.38 + s0 * 0.12;
        auraR = td.auraR + 14 + s1 * 8;
        critAura = 0.08 + s2 * 0.03;
      } else if (tower.branchId === 'octarine') {
        cdrAura = Math.min(0.65, 0.22 + s0 * 0.05);
        auraR = td.auraR + 14 + s1 * 9;
        rangeAura = 0.12 + s2 * 0.06;
      }
    }
    return { auraR, dmgAura, spdAura, critAura, cdrAura, rangeAura };
  }

  function getTowerStats(tower, allTowers, mapId) {
    const td = B.TOWERS[tower.type];
    const lv = Math.max(0, Math.min(2, (tower.tier || 1) - 1));
    if (tower.type === 'aura') {
      const a = getAuraSpec(tower);
      return { ...a, dmg: 0, cd: 0, range: 0, isAura: true };
    }

    let dmg = td.dmg * R.TIER_DMG_MUL[lv];
    let cd = td.cd / R.TIER_SPD_MUL[lv];
    let range = td.range + lv * 6;
    let splashR = td.splashR || 0;
    let slowPct = td.slowPct || 0;
    let slowDur = td.slowDur || 0;

    // Ветковые параметры
    const out = {
      dmgType: td.dmgType,
      critChance: 0,
      critMul: 1,
      fervorStep: 0,
      fervorCap: 0,
      targets: 1,
      splitMul: 1,
      zoneDps: 0,
      zoneDur: 0,
      zoneR: 0,
      armorShred: 0,
      bounces: 1,
      bounceR: 0,
      poisonDur: 0,
      explodeDmg: 0,
      explodeR: 0,
      stunDur: 0,
      spikeR: 0,
      novaR: 0,
      vortexDur: 0,
      vortexR: 0,
      vortexDps: 0,
      minCd: 0.11,
      isAura: false,
    };

    const s0 = ((tower.stats && tower.stats[0]) || 1) - 1;
    const s1 = ((tower.stats && tower.stats[1]) || 1) - 1;
    const s2 = ((tower.stats && tower.stats[2]) || 1) - 1;

    switch (tower.branchId) {
      case 'pa_crit':
        out.critChance = Math.min(0.75, 0.20 + s0 * 0.04);
        out.critMul = 3.0 + s1 * 0.45;
        dmg += s2 * 18;
        break;
      case 'troll':
        out.fervorStep = 0.14 + s0 * 0.06;
        out.fervorCap = 1.8 + s1 * 0.55;
        dmg = dmg * 0.72 + s2 * 8;
        cd *= 0.62;
        break;
      case 'medusa':
        out.targets = Math.min(8, 3 + s0);
        out.splitMul = 0.65 + s1 * 0.10;
        range += s2 * 12;
        break;
      case 'macropyre':
        out.zoneDps = 24 + s0 * 14;
        out.zoneDur = 3.5 + s1 * 0.7;
        out.zoneR = 28;
        cd *= Math.pow(0.91, s2);
        break;
      case 'calldown':
        splashR = 42 + s0 * 6;
        dmg += 26 + s1 * 28;
        cd *= Math.pow(0.91, s2);
        break;
      case 'acidspray':
        out.zoneDps = 14 + s0 * 4;
        out.armorShred = Math.min(0.85, 0.25 + s0 * 0.08);
        out.zoneR = 32 + s1 * 6;
        out.zoneDur = 4.0 + s2 * 0.8;
        break;
      case 'zeus':
        out.bounces = 4 + s0;
        out.bounceR = 56;
        dmg += s1 * 16;
        cd *= Math.pow(0.91, s2);
        break;
      case 'lina':
        dmg = dmg * 3.8 + s0 * 65;
        cd = 2.8 * Math.pow(0.90, s1);
        range += s2 * 14;
        break;
      case 'sandking':
        out.poisonDur = 4.5 + s2 * 1.0;
        out.explodeDmg = 42 + s0 * 26;
        out.explodeR = 34 + s1 * 6;
        break;
      case 'lion':
        out.stunDur = Math.min(1.35, 0.75 + s0 * 0.12);
        dmg += 18 + s0 * 35 + s2 * 20;
        slowPct = Math.min(0.65, 0.40 + s1 * 0.04);
        slowDur = 2.2 + Math.min(1.2, s1 * 0.15);
        cd = Math.max(3.0, 4.2 * Math.pow(0.93, s1));
        out.minCd = 3.0;
        out.spikeR = Math.min(72, 38 + s2 * 6);
        break;
      case 'cm_nova':
        slowPct = Math.min(0.75, 0.45 + s0 * 0.05);
        slowDur = 3.0 + s1 * 0.6;
        out.novaR = 40;
        cd *= Math.pow(0.91, s2);
        break;
      case 'enigma':
        out.vortexDur = Math.min(2.0, 1.4 + s0 * 0.12);
        out.vortexR = Math.min(78, 42 + s1 * 6);
        out.vortexDps = 22 + s0 * 14 + s2 * 10;
        cd = Math.max(5.0, 6.4 * Math.pow(0.93, s2));
        out.minCd = 5.0;
        break;
    }

    // Применяем ближайшие ауры (свои И напарника — работает через стык!)
    let bestDmgAura = 0, bestSpdAura = 0, bestCritAura = 0, bestCdrAura = 0, bestRangeAura = 0;
    let extraDmg = 0, extraSpd = 0;
    let buffed = false;
    if (allTowers && allTowers.length) {
      const tp = cellCenter(mapId, towerGrid(tower), tower.col, tower.row);
      for (const a of allTowers) {
        if (a.type !== 'aura') continue;
        const ap = cellCenter(mapId, towerGrid(a), a.col, a.row);
        const spec = getAuraSpec(a);
        if (Math.hypot(ap.x - tp.x, ap.y - tp.y) <= spec.auraR + 0.01) {
          buffed = true;
          if (spec.dmgAura > bestDmgAura) { extraDmg += bestDmgAura * 0.25; bestDmgAura = spec.dmgAura; }
          else extraDmg += spec.dmgAura * 0.25;
          if (spec.spdAura > bestSpdAura) { extraSpd += bestSpdAura * 0.25; bestSpdAura = spec.spdAura; }
          else extraSpd += spec.spdAura * 0.25;
          bestCritAura = Math.max(bestCritAura, spec.critAura);
          bestCdrAura = Math.max(bestCdrAura, spec.cdrAura);
          bestRangeAura = Math.max(bestRangeAura, spec.rangeAura);
        }
      }
    }

    dmg *= (1 + bestDmgAura + Math.min(0.4, extraDmg));
    const spdMul = 1 + bestSpdAura + Math.min(0.5, extraSpd);
    const cdrMul = Math.max(0.35, 1 - bestCdrAura);
    if (out.minCd > 0.11) {
      cd = Math.max(out.minCd, cd * cdrMul);
    } else {
      cd = Math.max(0.11, (cd / spdMul) * cdrMul);
    }
    range *= (1 + bestRangeAura);
    if (bestCritAura > 0) {
      out.critChance = Math.min(0.85, out.critChance + bestCritAura);
      if (out.critMul < 1.8) out.critMul = 1.8;
    }

    // Разгон Troll Warlord (Fervor)
    if (out.fervorStep > 0 && tower.fervor > 0) {
      const fMul = 1 + Math.min(out.fervorCap, tower.fervor * out.fervorStep);
      cd = Math.max(0.08, cd / fMul);
    }

    return { ...out, dmg, cd, range, splashR, slowPct, slowDur, buffed };
  }

  // ---------- Волны и вес крипов ----------
  function nextFromBag(g) {
    if (!g.bag || !g.bag.length) {
      g.bag = B.WAVE_BAG.slice();
      for (let i = g.bag.length - 1; i > 0; i--) {
        const j = Math.floor(g.rand() * (i + 1));
        const tmp = g.bag[i]; g.bag[i] = g.bag[j]; g.bag[j] = tmp;
      }
    }
    return g.bag.pop();
  }

  function pickWaveKind(g, waveNum) {
    if (waveNum <= 1) return 'normal';
    if (waveNum % 5 === 0) return 'boss';
    return nextFromBag(g);
  }

  function waveBaseHp(waveNum) {
    // Плавный бесконечный полиномиальный рост: без взрыва на 25+ волне
    const w = Math.max(1, waveNum);
    return Math.round(42 + w * 14 + Math.pow(w, 1.92) * 2.15);
  }

  function estimateTeamDps(g) {
    if (!g || !g.towers || !g.towers.length) return 0;
    let total = 0;
    for (const tw of g.towers) {
      if (tw.type === 'aura') continue;
      const st = getTowerStats(tw, g.towers, g.mapId);
      const avgHit = st.dmg * (1 + st.critChance * (st.critMul - 1));
      const baseDps = avgHit / Math.max(0.1, st.cd);
      let mult = 1;
      if (tw.branchId === 'medusa') mult = st.targets * st.splitMul;
      else if (tw.branchId === 'zeus') mult = 1 + (st.bounces - 1) * 0.65;
      else if (tw.type === 'catapult') mult = 1.6;
      else if (tw.branchId === 'lion' || tw.branchId === 'cm_nova') mult = 1.45;
      let dps = baseDps * mult;
      if (st.zoneDps > 0) dps += st.zoneDps * 1.4;
      if (st.vortexDps > 0) dps += st.vortexDps * 1.4;
      if (st.explodeDmg > 0) dps += (st.explodeDmg * 0.45) / Math.max(0.5, st.cd);
      total += dps;
    }
    return total;
  }

  function effectiveWaveBaseHp(g, waveNum) {
    const w = Math.max(1, waveNum);
    const raw = waveBaseHp(w);
    if (!g || w < 10 || !g.towers || !g.towers.length) return raw;
    const curDps = estimateTeamDps(g);
    const refDps = Math.max(curDps, (g.peakTeamDps || 0) * 0.85);
    const maxTtk = 2.2 + Math.min(2.8, (w - 10) * 0.08);
    const dpsCap = Math.round(refDps * maxTtk);
    const floorHp = Math.round(raw * 0.45);
    return Math.min(raw, Math.max(floorHp, dpsCap));
  }

  function waveBaseBounty(waveNum) {
    return Math.max(5, Math.round(6 + waveNum * 1.15));
  }

  function creepWeight(g) {
    let w = 0;
    for (const c of g.creeps) w += B.CREEPS[c.type].weight || 0;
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

  // ---------- Создание игры ----------
  function newGame(opts) {
    opts = opts || {};
    const mapId = B.MAPS[opts.mapId] ? opts.mapId : 'circle';
    const mode = opts.mode === 'coop' ? 'coop' : 'solo';
    const seed = (opts.seed >>> 0) || 12345;
    const g = {
      mapId,
      mode,
      seed,
      creepLimit: clampCreepLimit(opts.creepLimit),
      peakTeamDps: 0,
      _rngState: seed,
      _lastSnapEvId: 0,
      bag: [],
      time: 0,
      wave: 0,
      nextWaveKind: 'normal',
      waveTimer: R.GRACE_TIME,
      spawnQueue: [],
      spawnCd: 0,
      nextId: 1,
      players: [
        { gold: mode === 'solo' ? R.START_GOLD + 40 : R.START_GOLD, kills: 0, dmg: 0 },
        { gold: mode === 'solo' ? 0 : R.START_GOLD, kills: 0, dmg: 0 },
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
    return g;
  }

  function towerAt(g, gridIdx, col, row) {
    return g.towers.find(t => towerGrid(t) === gridIdx && t.col === col && t.row === row) || null;
  }

  function applyAction(g, playerIdx, act) {
    if (!g || g.over || !act || (playerIdx !== 0 && playerIdx !== 1)) {
      return { ok: false, err: 'invalid' };
    }
    const p = g.players[playerIdx];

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
      const cost = upgradeCost(tw);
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
      const cost = branchCost(tw);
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
      const cost = statCost(tw, idx);
      if (p.gold < cost) return { ok: false, err: 'no_gold' };
      p.gold -= cost;
      tw.stats[idx] = (tw.stats[idx] || 1) + 1;
      tw.invested += cost;
      pushEvent(g, { kind: 'stat', owner: playerIdx, towerId: tw.id, statIdx: idx, lv: tw.stats[idx] });
      return { ok: true, lv: tw.stats[idx] };
    }

    if (act.act === 'sell') {
      const i = g.towers.findIndex(t => t.id === act.id && t.owner === playerIdx);
      if (i < 0) return { ok: false, err: 'not_found' };
      const tw = g.towers[i];
      const refund = sellValue(tw);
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
  function spawnCreep(g, type, dist, hpScale) {
    const def = B.CREEPS[type];
    const path = getPath(g.mapId);
    const d = dist != null ? dist : path.spawnDist;
    const baseHp = effectiveWaveBaseHp(g, Math.max(1, g.wave));
    const maxHp = Math.max(10, Math.round(baseHp * def.hpMul * (hpScale || 1)));
    const bounty = Math.max(2, Math.round(waveBaseBounty(Math.max(1, g.wave)) * def.bountyMul));
    const p = samplePath(path, d);
    g.creeps.push({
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
      causticT: 0,
      causticDmg: 0,
      causticR: 0,
      causticOwner: 0,
      burnT: 0,
      hitT: 0,
      holdT: 0,
      holdImmT: 0,
      holdAcc: 0,
    });
  }

  function startNextWave(g) {
    g.wave += 1;
    g.peakTeamDps = Math.max(g.peakTeamDps || 0, estimateTeamDps(g));
    const kind = g.nextWaveKind || pickWaveKind(g, g.wave);
    const def = B.CREEPS[kind];
    const waveCountMul = Math.min(3.2, 1 + Math.max(0, g.wave - 5) * 0.045);
    let count;
    if (kind === 'boss') {
      count = g.wave >= 25 ? 3 : g.wave >= 10 ? 2 : 1;
    } else {
      count = Math.round(def.count * waveCountMul * (g.mode === 'coop' ? 1.35 : 1));
    }
    for (let i = 0; i < count; i++) g.spawnQueue.push(kind);
    if (g.wave % R.GOLD_GOBLIN_EVERY === 0) g.spawnQueue.push('goblin');
    g.nextWaveKind = pickWaveKind(g, g.wave + 1);
    g.waveTimer = R.WAVE_INTERVAL;
    pushEvent(g, { kind: 'wave', wave: g.wave, waveKind: kind });
  }

  function dealDamage(g, c, rawDmg, dmgType, ownerIdx, meta) {
    if (!c || c.hp <= 0) return false;
    meta = meta || {};

    // Щиты (как Refraction): любой удар снимает 1 слой
    if (c.shields > 0 && !meta.isDot) {
      c.shields -= 1;
      c.hitT = 0.1;
      if (meta.isCrit) {
        pushEvent(g, { kind: 'crit', x: c.x, y: c.y, r: 10 });
      }
      return false;
    }

    let dmg = rawDmg;
    const def = B.CREEPS[c.type];
    if (dmgType === 'phys' && def.physResist > 0) {
      const shred = c.acidT > 0 ? c.acidShred : 0;
      const effResist = Math.max(0, def.physResist - shred);
      dmg *= (1 - effResist);
    }
    if (dmg < 1) dmg = 1;

    c.hp -= dmg;
    if (!meta.isDot) c.hitT = 0.1;
    if (g.players[ownerIdx]) g.players[ownerIdx].dmg += dmg;

    if (meta.isCrit) {
      pushEvent(g, { kind: 'crit', x: c.x, y: c.y, r: 13 });
    }

    if (c.hp <= 0) {
      const idx = g.creeps.indexOf(c);
      if (idx >= 0) g.creeps.splice(idx, 1);
      // Добивание: золото получает владелец башни, нанёсшей последний удар!
      g.players[ownerIdx].gold += c.bounty;
      g.players[ownerIdx].kills += 1;
      pushEvent(g, { kind: 'gold', x: c.x, y: c.y, v: c.bounty, owner: ownerIdx, isBoss: c.type === 'boss' });

      // Матрёшка (Чернокнижник): делится на 2 мелких
      if (def.splits > 0) {
        for (let k = 0; k < def.splits; k++) {
          spawnCreep(g, 'swarm', c.dist + (k === 0 ? -5 : 5), 0.9);
        }
      }

      // Чума Sand King (Caustic Finale): взрыв при смерти
      if (c.causticT > 0 && c.causticDmg > 0) {
        pushEvent(g, { kind: 'burst', x: c.x, y: c.y, r: c.causticR, bkind: 'acid' });
        const snapCreeps = g.creeps.slice();
        for (const other of snapCreeps) {
          if (other.hp > 0 && Math.hypot(other.x - c.x, other.y - c.y) <= c.causticR) {
            dealDamage(g, other, c.causticDmg, 'magic', c.causticOwner, { isDot: false });
          }
        }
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

    // Fervor (Troll Warlord)
    if (tw.branchId === 'troll') {
      if (tw.lastTargetId === primary.id) tw.fervor = Math.min(20, (tw.fervor || 0) + 1);
      else tw.fervor = 1;
      tw.lastTargetId = primary.id;
    }

    const rollCrit = () => {
      if (st.critChance > 0 && g.rand() < st.critChance) return true;
      return false;
    };

    if (tw.type === 'sniper') {
      for (const tg of targets) {
        const crit = rollCrit();
        const dmg = st.dmg * (tw.branchId === 'medusa' ? st.splitMul : 1) * (crit ? st.critMul : 1);
        pushEvent(g, { kind: 'bolt', x1: pos.x, y1: pos.y, x2: tg.x, y2: tg.y, crit, owner: tw.owner, br: tw.branchId });
        dealDamage(g, tg, dmg, 'phys', tw.owner, { isCrit: crit });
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
        }
      }
      if (tw.branchId === 'macropyre') {
        g.zones.push({
          kind: 'fire', x: primary.x, y: primary.y, r: st.zoneR,
          dps: st.zoneDps, t: 0, dur: st.zoneDur, owner: tw.owner,
        });
      } else if (tw.branchId === 'acidspray') {
        g.zones.push({
          kind: 'acid', x: primary.x, y: primary.y, r: st.zoneR,
          dps: st.zoneDps, shred: st.armorShred, t: 0, dur: st.zoneDur, owner: tw.owner,
        });
      } else {
        pushEvent(g, { kind: 'burst', x: primary.x, y: primary.y, r: st.splashR, bkind: 'splash' });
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
      } else if (tw.branchId === 'lina') {
        const crit = rollCrit();
        pushEvent(g, { kind: 'bolt', x1: pos.x, y1: pos.y, x2: primary.x, y2: primary.y, crit: true, lina: true, owner: tw.owner });
        dealDamage(g, primary, st.dmg * (crit ? st.critMul : 1), 'magic', tw.owner, { isCrit: crit });
      } else if (tw.branchId === 'sandking') {
        pushEvent(g, { kind: 'orb', x1: pos.x, y1: pos.y, x2: primary.x, y2: primary.y, col: '#96f23d', owner: tw.owner });
        primary.causticT = st.poisonDur;
        primary.causticDmg = st.explodeDmg;
        primary.causticR = st.explodeR;
        primary.causticOwner = tw.owner;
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
            dealDamage(g, tg, st.dmg, 'magic', tw.owner, {});
          }
        }
      } else if (tw.branchId === 'enigma') {
        g.zones.push({
          kind: 'vortex', x: primary.x, y: primary.y, r: st.vortexR,
          dps: st.vortexDps, t: 0, dur: st.vortexDur, owner: tw.owner,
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
    if (!g || g.over) return;
    const dt = Math.min(0.1, Math.max(0, dtRaw));
    g.time += dt;

    // 1. Таймер и очередь спавна волн
    g.waveTimer -= dt;
    if (g.waveTimer <= 0) startNextWave(g);

    if (g.spawnQueue.length > 0) {
      g.spawnCd -= dt;
      if (g.spawnCd <= 0) {
        const type = g.spawnQueue.shift();
        spawnCreep(g, type);
        const baseCd = type === 'swarm' ? R.SPAWN_INTERVAL * 0.48 : R.SPAWN_INTERVAL;
        const paceMul = g.spawnQueue.length > 16 ? Math.max(0.38, 16 / g.spawnQueue.length) : 1;
        g.spawnCd = baseCd * paceMul;
      }
    }

    // 2. Зоны на дороге (Macropyre, Acid Spray, Black Hole)
    for (let i = g.zones.length - 1; i >= 0; i--) {
      const z = g.zones[i];
      z.t += dt;
      if (z.t >= z.dur) { g.zones.splice(i, 1); continue; }
      const snap = g.creeps.slice();
      for (const c of snap) {
        if (c.hp <= 0) continue;
        const dd = Math.hypot(c.x - z.x, c.y - z.y);
        if (dd <= z.r) {
          if (z.kind === 'fire') {
            c.burnT = 0.35;
            dealDamage(g, c, z.dps * dt, 'magic', z.owner, { isDot: true });
          } else if (z.kind === 'acid') {
            c.acidT = 0.5;
            c.acidShred = Math.max(c.acidShred, z.shred || 0.25);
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
            dealDamage(g, c, z.dps * dt, 'magic', z.owner, { isDot: true });
          }
        }
      }
    }

    // 3. Движение и статусы крипов по замкнутому маршруту
    const path = getPath(g.mapId);
    for (let i = g.creeps.length - 1; i >= 0; i--) {
      const c = g.creeps[i];
      const def = B.CREEPS[c.type];
      if (c.slowT > 0) { c.slowT -= dt; if (c.slowT <= 0) c.slowPct = 0; }
      if (c.stunT > 0) c.stunT -= dt;
      if (c.stunImmT > 0) c.stunImmT -= dt;
      if (c.acidT > 0) { c.acidT -= dt; if (c.acidT <= 0) c.acidShred = 0; }
      if (c.causticT > 0) c.causticT -= dt;
      if (c.burnT > 0) c.burnT -= dt;
      if (c.hitT > 0) c.hitT -= dt;
      if (c.holdT > 0) c.holdT -= dt;
      if (c.holdImmT > 0) c.holdImmT -= dt;
      if (c.holdT <= 0 && c.holdAcc > 0) c.holdAcc = Math.max(0, c.holdAcc - dt * 0.5);

      // Регенерация (Жрецы и босс)
      if (def.regenPct > 0 && c.hp < c.maxHp) {
        c.hp = Math.min(c.maxHp, c.hp + c.maxHp * def.regenPct * dt);
      }

      if (c.stunT <= 0 && c.holdT <= 0) {
        const slowMul = (c.slowT > 0 && !def.unslowable) ? (1 - c.slowPct) : 1;
        const delta = def.spd * slowMul * dt;
        c.dist += delta;
        c.traveled += delta;
        const p = samplePath(path, c.dist);
        c.x = p.x;
        c.y = p.y;
      }

      // Золотой гоблин исчезает после 2 кругов
      if (def.maxLaps && c.traveled >= path.total * def.maxLaps) {
        g.creeps.splice(i, 1);
      }
    }

    // 4. Выстрелы башен
    for (const tw of g.towers) {
      if (tw.type === 'aura') continue;
      tw.cd -= dt;
      if (tw.cd <= 0) {
        const st = getTowerStats(tw, g.towers, g.mapId);
        const pos = cellCenter(g.mapId, towerGrid(tw), tw.col, tw.row);
        if (fireTower(g, tw, st, pos)) {
          tw.cd = st.cd;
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
    }
  }

  // ---------- Сериализация снимка для PeerJS ----------
  function exportSnapshot(g, sinceEvId) {
    const events = sinceEvId != null
      ? g.events.filter(e => e.id > sinceEvId).slice(-24)
      : g.events.slice(-24);
    return {
      mapId: g.mapId,
      mode: g.mode,
      creepLimit: g.creepLimit,
      time: Math.round(g.time * 100) / 100,
      wave: g.wave,
      nextWaveKind: g.nextWaveKind,
      waveTimer: Math.round(g.waveTimer * 10) / 10,
      over: g.over,
      players: g.players.map(p => ({ gold: Math.floor(p.gold), kills: p.kills, dmg: Math.round(p.dmg) })),
      towers: g.towers.map(t => ({
        id: t.id, owner: t.owner, gridIdx: towerGrid(t), col: t.col, row: t.row,
        type: t.type, tier: t.tier, branchId: t.branchId,
        stats: t.stats.slice(), invested: t.invested,
        angle: Math.round((t.angle || 0) * 100) / 100,
      })),
      creeps: g.creeps.map(c => {
        const def = B.CREEPS[c.type];
        const slowMul = (c.slowT > 0 && !def.unslowable) ? (1 - c.slowPct) : 1;
        const effSpd = (c.stunT > 0 || c.holdT > 0) ? 0 : def.spd * slowMul;
        return {
          id: c.id, type: c.type,
          dist: Math.round(c.dist * 10) / 10,
          effSpd: Math.round(effSpd * 10) / 10,
          x: Math.round(c.x * 10) / 10, y: Math.round(c.y * 10) / 10,
          hp: Math.round(c.hp), maxHp: c.maxHp, shields: c.shields,
          slowT: c.slowT > 0 ? 1 : 0, stunT: c.stunT > 0 ? 1 : 0,
          holdT: c.holdT > 0 ? 1 : 0,
          acidT: c.acidT > 0 ? 1 : 0, burnT: c.burnT > 0 ? 1 : 0,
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
    g.creepLimit = clampCreepLimit(snap.creepLimit != null ? snap.creepLimit : g.creepLimit);
    g.time = snap.time;
    g.wave = snap.wave;
    g.nextWaveKind = snap.nextWaveKind;
    g.waveTimer = snap.waveTimer;
    g.over = snap.over;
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
    if (!g || g.over) return;
    const dt = Math.min(0.05, Math.max(0, dtRaw));
    g.time += dt;
    g.waveTimer = Math.max(0, g.waveTimer - dt);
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
    buildPath,
    getPath,
    samplePath,
    cellCenter,
    towerGrid,
    getBranchDef,
    upgradeCost,
    branchCost,
    statCost,
    sellValue,
    getAuraSpec,
    getTowerStats,
    waveBaseHp,
    estimateTeamDps,
    effectiveWaveBaseHp,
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
