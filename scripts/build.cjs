// Сборка: склеивает src/ui/*, компактную базу LTD_DATA (из src/data/ltd-raw.json),
// src/data/balance.js, src/core.js и PeerJS в один автономный файл dist/index.html.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function compactLtdData(raw) {
  const pickStats = s => {
    const out = {
      hp: s.hp,
      hpRegen: s.hpRegen,
      mana: s.mana,
      manaStart: s.manaStart,
      manaRegen: s.manaRegen,
      armor: s.armor,
      armorType: s.armorType,
      damageMin: s.damageMin,
      damageMax: s.damageMax,
      damageAvg: s.damageAvg,
      attackType: s.attackType,
      attackCooldown: s.attackCooldown,
      dps: s.dps,
      range: s.range,
      isRanged: s.isRanged,
      weaponType: s.weaponType,
      moveSpeed: s.moveSpeed,
      collision: s.collision,
      isFlying: s.isFlying,
    };
    if (s.splash) out.splash = s.splash;
    if (s.bounce) out.bounce = s.bounce;
    if (s.attack2) out.attack2 = s.attack2;
    return out;
  };

  const fighters = {};
  for (const [id, f] of Object.entries(raw.fighters)) {
    fighters[id] = {
      id: f.id,
      fighterId: f.fighterId,
      name: f.name,
      raceId: f.raceId,
      tier: f.tier,
      isBase: f.isBase,
      upgradeFrom: f.upgradeFrom,
      upgradesTo: f.upgradesTo,
      cost: f.cost,
      stats: pickStats(f.stats),
      abilities: (f.abilities || []).map(a => ({
        id: a.id,
        name: a.name,
        code: a.code,
        description: a.description,
        cooldown: a.cooldown,
        manaCost: a.manaCost,
        area: a.area,
        duration: a.duration,
        range: a.range,
        data: a.data,
      })),
      hasScriptedAbility: !!f.hasScriptedAbility,
    };
  }

  return {
    combat: raw.combat,
    races: raw.races.map(r => ({
      id: r.id,
      name: r.name,
      nameRu: r.nameRu,
      styleRu: r.styleRu,
      baseFighters: r.baseFighters,
      allFighters: r.allFighters,
    })),
    fighters,
    prophet: { pools: raw.prophet.pools },
    mercenaries: raw.mercenaries.map(m => ({
      id: m.id,
      name: m.name,
      barracks: m.barracks,
      tier: m.tier,
      unlockWave: m.unlockWave,
      bossWaveEarlyUnlock: m.bossWaveEarlyUnlock,
      lumberCost: m.lumberCost,
      income: m.income,
      bounty: m.bounty,
      stats: pickStats(m.stats),
      abilities: (m.abilities || []).map(a => ({
        id: a.id,
        name: a.name,
        code: a.code,
        description: a.description,
        cooldown: a.cooldown,
        area: a.area,
        data: a.data,
      })),
      description: m.description,
    })),
    waves: raw.waves.map(w => ({
      wave: w.wave,
      unitId: w.unitId,
      name: w.name,
      isBoss: w.isBoss,
      isAir: w.isAir,
      isRanged: w.isRanged,
      isEndless: w.isEndless,
      stats: pickStats(w.stats),
      abilities: (w.abilities || []).map(a => ({
        id: a.id,
        name: a.name,
        code: a.code,
      })),
      classic1x: w.classic1x,
      scale3x: w.scale3x,
      oze: w.oze,
    })),
    economy: {
      wisp: raw.economy.wisp,
      lumberUpgrades: raw.economy.lumberUpgrades,
      farms: raw.economy.farms,
      king: raw.economy.king,
    },
  };
}

const tpl = read('src/ui/template.html');
const css = read('src/ui/styles.css');
const peer = fs.readFileSync(require.resolve('peerjs/dist/peerjs.min.js'), 'utf8').replace(/\/\/# sourceMappingURL=.*$/m, '');
const rawLtd = JSON.parse(read('src/data/ltd-raw.json'));
const iconsMeta = JSON.parse(read('src/assets/wc3-icons.json'));
const iconsWebpB64 = fs.readFileSync(path.join(root, 'src/assets/wc3-icons.webp')).toString('base64');
const iconsCode = 'const WC3_ICONS = ' + JSON.stringify({
  tile: iconsMeta.tile,
  cols: iconsMeta.cols,
  rows: iconsMeta.rows,
  map: iconsMeta.map,
  src: 'data:image/webp;base64,' + iconsWebpB64,
}) + ';';
const ltdCode = 'const LTD_DATA = ' + JSON.stringify(compactLtdData(rawLtd)) + ';' + iconsCode;
const balance = read('src/data/balance.js');
const core = read('src/core.js');
const sfx = read('src/ui/sfx.js');
const render = read('src/ui/render.js');
const mp = read('src/ui/mp.js');
const app = read('src/ui/app.js');

if (/<\/style/i.test(css)) throw new Error('src/ui/styles.css содержит </style>');
for (const [name, code] of [
  ['peerjs', peer],
  ['ltd-data', ltdCode],
  ['src/data/balance.js', balance],
  ['src/core.js', core],
  ['src/ui/sfx.js', sfx],
  ['src/ui/render.js', render],
  ['src/ui/mp.js', mp],
  ['src/ui/app.js', app],
]) {
  if (/<\/script/i.test(code)) throw new Error(name + ' содержит </script>');
}

const html = tpl
  .replace('/*STYLES*/', () => css)
  .replace('/*PEERJS*/', () => peer)
  .replace('/*LTD_DATA*/', () => ltdCode)
  .replace('/*BALANCE*/', () => balance)
  .replace('/*CORE*/', () => core)
  .replace('/*SFX*/', () => sfx)
  .replace('/*RENDER*/', () => render)
  .replace('/*MP*/', () => mp)
  .replace('/*APP*/', () => app);

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/index.html'), html);
console.log('dist/index.html', (html.length / 1024).toFixed(0) + ' КБ');
