// Прогон баланса 30-волновой кампании: проверяем разные билды, карты и 3 сложности.
const Core = require('../src/core.js');
const B = Core.BAL;
const R = B.RULES;

const BUILDS = {
  crit_acid: [
    { grid: 0, col: 0, row: 0, type: 'sniper', br: 'pa_crit', stats: [0, 1, 2, 0, 1, 2] },
    { grid: 0, col: 3, row: 0, type: 'magic', br: 'zeus', stats: [1, 2, 0, 1, 2, 0] },
    { grid: 0, col: 1, row: 0, type: 'catapult', br: 'acidspray', stats: [0, 1, 0, 2, 1, 0] },
    { grid: 0, col: 2, row: 0, type: 'control', br: 'cm_nova', stats: [0, 2, 1, 0, 2, 1] },
    { grid: 0, col: 1, row: 1, type: 'aura', br: 'venge', stats: [0, 2, 1, 0, 2, 0] },
    { grid: 0, col: 2, row: 1, type: 'sniper', br: 'troll', stats: [2, 1, 0, 2, 1, 2] },
    { grid: 1, col: 0, row: 1, type: 'magic', br: 'lina', stats: [2, 1, 0, 2, 1, 2] },
    { grid: 1, col: 3, row: 1, type: 'catapult', br: 'macropyre', stats: [0, 2, 1, 0, 2, 0] },
    { grid: 1, col: 1, row: 1, type: 'aura', br: 'beast', stats: [0, 2, 1, 0, 2, 0] },
    { grid: 1, col: 2, row: 1, type: 'sniper', br: 'medusa', stats: [0, 1, 2, 1, 2, 0] },
    { grid: 0, col: 0, row: 1, type: 'magic', br: 'lina', stats: [2, 0, 1, 2, 0, 1] },
    { grid: 0, col: 3, row: 1, type: 'sniper', br: 'pa_crit', stats: [0, 1, 2, 0, 1, 2] },
  ],
  magic_burn: [
    { grid: 0, col: 0, row: 0, type: 'magic', br: 'zeus', stats: [1, 2, 0, 1, 2, 0] },
    { grid: 0, col: 3, row: 0, type: 'catapult', br: 'macropyre', stats: [0, 2, 1, 0, 2, 0] },
    { grid: 0, col: 1, row: 0, type: 'control', br: 'cm_nova', stats: [0, 2, 1, 0, 2, 1] },
    { grid: 0, col: 2, row: 0, type: 'magic', br: 'lina', stats: [2, 1, 0, 2, 1, 2] },
    { grid: 0, col: 1, row: 1, type: 'aura', br: 'octarine', stats: [0, 1, 2, 0, 1, 0] },
    { grid: 0, col: 2, row: 1, type: 'magic', br: 'sandking', stats: [0, 2, 1, 0, 2, 0] },
    { grid: 1, col: 1, row: 1, type: 'sniper', br: 'troll', stats: [2, 1, 0, 2, 1, 2] },
    { grid: 1, col: 2, row: 1, type: 'magic', br: 'lina', stats: [2, 1, 0, 2, 1, 2] },
    { grid: 1, col: 0, row: 1, type: 'catapult', br: 'calldown', stats: [1, 2, 0, 1, 2, 1] },
    { grid: 1, col: 3, row: 1, type: 'control', br: 'enigma', stats: [0, 2, 1, 0, 2, 0] },
    { grid: 0, col: 0, row: 1, type: 'aura', br: 'beast', stats: [0, 2, 1, 0, 2, 0] },
    { grid: 0, col: 3, row: 1, type: 'magic', br: 'zeus', stats: [1, 2, 0, 1, 2, 1] },
  ],
  naive_spam: [
    { grid: 0, col: 0, row: 0, type: 'sniper', br: 'medusa', stats: [0, 1, 2, 0, 1, 2] },
    { grid: 0, col: 1, row: 0, type: 'sniper', br: 'medusa', stats: [0, 1, 2, 0, 1, 2] },
    { grid: 0, col: 2, row: 0, type: 'sniper', br: 'troll', stats: [0, 1, 2, 0, 1, 2] },
    { grid: 0, col: 3, row: 0, type: 'catapult', br: 'calldown', stats: [0, 1, 2, 0, 1, 2] },
    { grid: 0, col: 0, row: 1, type: 'sniper', br: 'medusa', stats: [0, 1, 2, 0, 1, 2] },
    { grid: 0, col: 1, row: 1, type: 'catapult', br: 'calldown', stats: [0, 1, 2, 0, 1, 2] },
    { grid: 0, col: 2, row: 1, type: 'sniper', br: 'troll', stats: [0, 1, 2, 0, 1, 2] },
    { grid: 0, col: 3, row: 1, type: 'sniper', br: 'medusa', stats: [0, 1, 2, 0, 1, 2] },
  ],
};

function runBot(mapId, difficulty, buildName, seed) {
  const g = Core.newGame({ mapId, mode: 'solo', difficulty, seed });
  const plan = BUILDS[buildName];
  const built = [];
  let maxWeight = 0;

  for (let tick = 0; tick < 30000 && !g.over; tick++) {
    // 1. Pick relic if offered
    if (g.relicChoices && g.relicChoices.length) {
      Core.applyAction(g, 0, { act: 'pick_relic', relicId: g.relicChoices[0] });
    }

    // 2. Spend gold smartly: build first 4, evolve them, then expand & cap
    let spent = true;
    while (spent) {
      spent = false;
      const gold = g.players[0].gold;
      const targetCount = Math.min(plan.length, Math.max(4, Math.floor(g.wave / 2) + 3));

      // Build next tower in plan
      if (built.length < targetCount) {
        const bp = plan[built.length];
        const gDef = B.MAPS[mapId].grids[bp.grid];
        // На Круге внешние ряды (row=rows-1 для grid 0, row=0 для grid 1) ближе к дороге
        let row = bp.row;
        if (mapId === 'circle') {
          if (bp.grid === 0) row = bp.row === 0 ? gDef.rows - 1 : gDef.rows - 2;
          else row = bp.row === 1 ? 0 : 1;
        }
        if (gold >= B.TOWERS[bp.type].cost) {
          const r = Core.applyAction(g, 0, { act: 'build', gridIdx: bp.grid, col: bp.col, row, type: bp.type });
          if (r.ok) {
            built.push({ id: r.towerId, bp, statPtr: 0 });
            spent = true;
            continue;
          }
        }
      }

      // Upgrade / branch existing towers
      for (const item of built) {
        const tw = g.towers.find(t => t.id === item.id);
        if (!tw) continue;
        if (tw.tier < 3) {
          if (g.players[0].gold >= Core.upgradeCost(tw, g)) {
            if (Core.applyAction(g, 0, { act: 'upgrade', id: tw.id }).ok) { spent = true; break; }
          }
        } else if (!tw.branchId) {
          if (g.players[0].gold >= Core.branchCost(tw, g)) {
            if (Core.applyAction(g, 0, { act: 'branch', id: tw.id, branchId: item.bp.br }).ok) { spent = true; break; }
          }
        }
      }
      if (spent) continue;

      // Upgrade branch stats according to build priority
      for (const item of built) {
        const tw = g.towers.find(t => t.id === item.id);
        if (!tw || !tw.branchId) continue;
        if (Core.towerPointsUsed(tw) >= R.MAX_TOWER_POINTS) continue;
        const stIdx = item.bp.stats[item.statPtr] != null ? item.bp.stats[item.statPtr] : 0;
        const cost = Core.statCost(tw, stIdx);
        if (cost > 0 && g.players[0].gold >= cost) {
          if (Core.applyAction(g, 0, { act: 'stat', id: tw.id, statIdx: stIdx }).ok) {
            item.statPtr += 1;
            spent = true;
            break;
          }
        }
      }
    }

    Core.step(g, 0.05);
    const w = Core.creepWeight(g);
    if (w > maxWeight) maxWeight = w;
  }

  return {
    won: g.won,
    wave: g.wave,
    time: Math.round(g.time),
    maxWeight,
    towers: g.towers.length,
    relics: g.relics.length,
    goldLeft: Math.floor(g.players[0].gold),
  };
}

for (const diff of B.DIFFICULTY_ORDER) {
  console.log(`\n=== DIFFICULTY: ${diff.toUpperCase()} ===`);
  for (const mapId of ['circle', 'eight']) {
    for (const bName of Object.keys(BUILDS)) {
      let wins = 0, sumWave = 0, sumPeakW = 0, sumGold = 0;
      const N = 5;
      for (let s = 1; s <= N; s++) {
        const res = runBot(mapId, diff, bName, 1000 * s + 77);
        if (res.won) wins++;
        sumWave += res.wave;
        sumPeakW += res.maxWeight;
        sumGold += res.goldLeft;
      }
      console.log(
        `  ${mapId.padEnd(6)} | ${bName.padEnd(10)} | wins: ${wins}/${N} | avgWave: ${(sumWave / N).toFixed(1)} | peakW: ${(sumPeakW / N).toFixed(0)}/80 | goldLeft: ${(sumGold / N).toFixed(0)}`
      );
    }
  }
}
