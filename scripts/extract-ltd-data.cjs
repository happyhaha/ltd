#!/usr/bin/env node
'use strict';

// Extracts WC3 Legion TD Mega/OZE data from team-oze/LegionTD-Map via `gh api`
// and writes:
//   - src/data/ltd-raw.json
//   - docs/ltd-database.md
//
// Zero external npm dependencies. Optional CLI flag: --cache <dir> (default: /tmp/ltd-map-cache).

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPO = 'team-oze/LegionTD-Map';
const ROOT = path.resolve(__dirname, '..');
const OUT_JSON = path.join(ROOT, 'src', 'data', 'ltd-raw.json');
const OUT_MD = path.join(ROOT, 'docs', 'ltd-database.md');

const SOURCE_FILES = [
  'MapData/war3map.j',
  'MapData/war3mapmisc.txt',
  'MapData/war3mapskin.txt',
  'MapData/units/UnitBalance.slk',
  'MapData/units/UnitWeapons.slk',
  'MapData/units/UnitData.slk',
  'MapData/units/UnitUI.slk',
  'MapData/units/UnitAbilities.slk',
  'MapData/units/AbilityData.slk',
  'MapData/units/UpgradeData.slk',
  'MapData/units/CampaignUnitStrings.txt',
  'MapData/units/CampaignAbilityStrings.txt',
  'MapData/units/CommonAbilityStrings.txt',
  'MapData/units/ItemAbilityStrings.txt',
  'MapData/units/CampaignUpgradeStrings.txt',
];

const RACES_META = [
  { id: 'mech',       builderId: 'u000', ru: 'Мех',        style: 'Сильные базовые статы, аура урона, криты и броня' },
  { id: 'beast',      builderId: 'u001', ru: 'Звери',      style: 'Сбалансированные бойцы, быстрые атаки и сплэш дракона' },
  { id: 'shadow',     builderId: 'u002', ru: 'Тень',       style: 'Тёмная магия, высокий урон и дебафы' },
  { id: 'nature',     builderId: 'u003', ru: 'Природа',    style: 'Медленная живучая оборона, реген и контроль' },
  { id: 'element',    builderId: 'u00C', ru: 'Стихии',     style: 'Атакующая магия, отскоки и элементали' },
  { id: 'ghost',      builderId: 'u00G', ru: 'Призраки',   style: 'Сильные способности и уклонение/магия' },
  { id: 'demi_human', builderId: 'u00H', ru: 'Полулюди',   style: 'Смешанный отряд: гоблины, инженеры, минотавры' },
  { id: 'marine',     builderId: 'u00J', ru: 'Море',       style: 'Океанические существа, призывы и ауры' },
  { id: 'arctic',     builderId: 'u00K', ru: 'Арктика',    style: 'Мастера холода, замедление и дракон' },
  { id: 'elf',        builderId: 'u00L', ru: 'Эльфы',      style: 'Стрелки, отскоки, увороты и магия' },
  { id: 'goblin',     builderId: 'u00M', ru: 'Гоблины',    style: 'Мины, турели, механизмы и ремонт' },
  { id: 'paladin',    builderId: 'u00O', ru: 'Паладины',   style: 'Сбалансированные люди, лечение и ауры света' },
  { id: 'orc',        builderId: 'u00U', ru: 'Орки',       style: 'Мощный ближний бой и аура регенерации' },
  { id: 'undead',     builderId: 'u00Z', ru: 'Нежить',     style: 'Орды, воскрешение, яд и сплэш' },
];

const IGNORED_ABILITIES = new Set([
  'A008', // Sell
  'Aloc', // Locust
  'Avul', // Invulnerable
  'AInv', // Inventory
  'A963', // Fortified Unit marker
  'A04Y', // Boss Unit marker
]);

const BASIC_BARRACKS_ID = 'h05C';
const ADV_BARRACKS_ID = 'h0B0';
const ADV_BARRACKS_STAGE_IDS = ['h05D', 'h0D9', 'h0AZ', 'h0JF', 'h0B0'];

// ---------------------------------------------------------------- CLI & Fetch

function parseArgs(argv) {
  let cacheDir = '/tmp/ltd-map-cache';
  let noCache = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--cache' && argv[i + 1]) {
      cacheDir = path.resolve(argv[++i]);
    } else if (argv[i] === '--no-cache') {
      noCache = true;
    }
  }
  return { cacheDir, noCache };
}

function ghApi(endpoint, jq) {
  const args = ['api', endpoint];
  if (jq) args.push('--jq', jq);
  return execFileSync('gh', args, {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  }).trim();
}

function fetchSourceFile(relPath, cacheDir, noCache) {
  const cachePath = path.join(cacheDir, relPath);
  if (!noCache && fs.existsSync(cachePath)) {
    return fs.readFileSync(cachePath, 'utf8');
  }
  // Always use --jq .content + base64 decode: raw Accept header fails on files with escape chars.
  const b64 = ghApi(`repos/${REPO}/contents/${relPath}`, '.content');
  const text = Buffer.from(b64.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (!noCache) {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, text, 'utf8');
  }
  return text;
}

// ---------------------------------------------------------------- Parsers

function parseSlk(text) {
  const rows = new Map();
  let x = 0;
  let y = 0;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const rec = line[0];
    if (rec !== 'C' && rec !== 'F') continue;
    // F records in Widgetizer/Excel SLK files set Y/X cursor without repeating on C records.
    const my = /;Y(\d+)/.exec(line);
    const mx = /;X(\d+)/.exec(line);
    if (my) y = parseInt(my[1], 10);
    if (mx) x = parseInt(mx[1], 10);
    if (rec === 'C') {
      const mk = /;K(.*)$/.exec(line);
      if (mk) {
        let v = mk[1];
        if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') {
          v = v.slice(1, -1).replace(/;;/g, ';');
        }
        let row = rows.get(y);
        if (!row) {
          row = new Map();
          rows.set(y, row);
        }
        row.set(x, v);
      }
    }
  }
  const headerRow = rows.get(1);
  if (!headerRow) throw new Error('SLK missing header row 1');
  const result = {};
  for (const [ry, cols] of rows.entries()) {
    if (ry === 1) continue;
    const key = cols.get(1);
    if (!key) continue;
    const obj = {};
    for (const [cx, h] of headerRow.entries()) {
      if (cols.has(cx)) obj[h] = cols.get(cx);
    }
    result[key] = obj;
  }
  return result;
}

function parseIni(text) {
  const res = {};
  let cur = null;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('//')) continue;
    const m = /^\[([^\]]+)\]$/.exec(line);
    if (m) {
      cur = m[1];
      if (!res[cur]) res[cur] = {};
    } else if (cur) {
      const eq = line.indexOf('=');
      if (eq !== -1) {
        const k = line.slice(0, eq).trim();
        const v = line.slice(eq + 1).trim();
        res[cur][k] = v;
      }
    }
  }
  return res;
}

function cleanWc3Text(str) {
  if (str == null) return '';
  let s = String(str).trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    s = s.slice(1, -1);
  }
  s = s
    .replace(/\|cff[0-9a-fA-F]{6}/g, '')
    .replace(/\|c[0-9a-fA-F]{8}/g, '')
    .replace(/\|r/g, '')
    .replace(/\|n/gi, '\n')
    .trim();
  if (s === ',' || s === '_') return '';
  return s;
}

function stripOneLine(str) {
  return cleanWc3Text(str).replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function num(v, fallback = 0) {
  if (v == null || v === '' || v === '_' || v === '-') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function iconBasename(artPath) {
  if (!artPath) return null;
  const first = String(artPath).split(',')[0].trim();
  if (!first) return null;
  const parts = first.split(/[\\/]/);
  return parts[parts.length - 1] || null;
}

function splitCsv(val) {
  if (!val || val === '_' || val === ',') return [];
  return String(val)
    .split(',')
    .map(s => s.trim())
    .filter(s => s && s !== '_');
}

// ---------------------------------------------------------------- Normalization

function normArmorType(raw) {
  const s = String(raw || 'none').toLowerCase().trim();
  if (s === 'none' || s === 'unarmored') return 'unarmored';
  if (s === 'small' || s === 'light') return 'light';
  if (s === 'medium') return 'medium';
  if (s === 'large' || s === 'heavy') return 'heavy';
  // Verified against war3mapmisc.txt and war3mapskin.txt: WC3 'normal' armor uses Fortified values and icon.
  if (s === 'normal' || s === 'fort' || s === 'fortified') return 'fortified';
  if (s === 'divine' || s === 'enchanted') return 'enchanted';
  if (s === 'hero') return 'hero';
  return s;
}

function normAttackType(raw) {
  const s = String(raw || 'normal').toLowerCase().trim();
  if (s === 'pierce' || s === 'piercing') return 'pierce';
  if (s === 'normal') return 'normal';
  if (s === 'magic' || s === 'magical') return 'magic';
  if (s === 'siege') return 'siege';
  if (s === 'chaos') return 'chaos';
  if (s === 'hero') return 'hero';
  if (s === 'spells' || s === 'spell') return 'spells';
  return s;
}

// ---------------------------------------------------------------- JASS decoder

function decodeJassHexRawcodes(jass) {
  return jass.replace(/\$([0-9A-Fa-f]{8})/g, (match, hex) => {
    const val = parseInt(hex, 16);
    const bytes = [
      (val >>> 24) & 0xff,
      (val >>> 16) & 0xff,
      (val >>> 8) & 0xff,
      val & 0xff,
    ];
    if (bytes.every(b => b >= 0x20 && b <= 0x7e)) {
      return "'" + String.fromCharCode(...bytes) + "'";
    }
    return match;
  });
}

function extractFunctionBody(jass, fnName) {
  const re = new RegExp(`^function\\s+${fnName}\\s+takes[\\s\\S]*?^endfunction`, 'm');
  const m = re.exec(jass);
  if (!m) throw new Error(`JASS function ${fnName} not found`);
  return m[0];
}

function parseIntList(str) {
  if (!str) return [];
  const matches = str.match(/\d+/g);
  return matches ? matches.map(s => parseInt(s, 10)) : [];
}

function parseJassStringAssigns(body, varName) {
  const re = new RegExp(`set\\s+${varName}="([^"]*)"`);
  const m = re.exec(body);
  return m ? m[1] : '';
}

function parseJassData(jassDecoded) {
  // 1. Wave unit IDs WV[1..35] from DAE
  const dae = extractFunctionBody(jassDecoded, 'DAE');
  const waveUnitIds = [];
  for (const m of dae.matchAll(/set\s+WV\[EE\]='([^']+)'/g)) {
    waveUnitIds.push(m[1]);
  }

  // 2. Tower -> Fighter pairs from DFE and DGE
  const towerToFighter = {};
  for (const fn of ['DFE', 'DGE']) {
    const body = extractFunctionBody(jassDecoded, fn);
    const pairRe = /set\s+YE\[EE\]='([^']+)'\s*\r?\n\s*set\s+WE\[EE\]='([^']+)'/g;
    for (const m of body.matchAll(pairRe)) {
      towerToFighter[m[2]] = m[1];
    }
  }

  // 3. Builder IDs OC[0..15] from DDE
  const dde = extractFunctionBody(jassDecoded, 'DDE');
  const builderIds = [];
  for (const m of dde.matchAll(/set\s+OC\[\d+\]='([^']+)'/g)) {
    builderIds.push(m[1]);
  }

  // 4. Prophet pools from QZE
  const qze = extractFunctionBody(jassDecoded, 'QZE');
  const prophetMap = { MB: 'tier1', QB: 'tier2', SB: 'tier3', TB: 'tier4', UB: 'tier5', WB: 'tier6' };
  const prophetPools = { tier1: [], tier2: [], tier3: [], tier4: [], tier5: [], tier6: [] };
  for (const m of qze.matchAll(/set\s+(MB|QB|SB|TB|UB|WB)\[EE\]='([^']+)'/g)) {
    prophetPools[prophetMap[m[1]]].push(m[2]);
  }

  // 5. Wave counts/bounties/flags from DIE (OZE 5.0b active) and D0E (classic 1x * 10)
  const die = extractFunctionBody(jassDecoded, 'DIE');
  const d0e = extractFunctionBody(jassDecoded, 'D0E');
  const ozeCounts = parseIntList(parseJassStringAssigns(die, 'ZX'));
  const ozeBounties = parseIntList(parseJassStringAssigns(die, 'VO'));
  const d0eCountsRaw = parseIntList(parseJassStringAssigns(d0e, 'ZX'));
  const d0eBounties = parseIntList(parseJassStringAssigns(d0e, 'VO'));
  const airWaves = parseIntList(parseJassStringAssigns(die, 'WO'));
  const bossWaves = parseIntList(parseJassStringAssigns(die, 'YO'));
  const rangedWaves = parseIntList(parseJassStringAssigns(die, 'ZO'));

  // 6. Recommended values QC[1..35] & clear bonuses OO[1..35] (if G==false branch) from DRE
  const dre = extractFunctionBody(jassDecoded, 'DRE');
  const recommendedValues = {};
  for (const m of dre.matchAll(/set\s+QC\[(\d+)\]="(\d+)"/g)) {
    recommendedValues[parseInt(m[1], 10)] = parseInt(m[2], 10);
  }
  const clearBonuses = {};
  const normalBranchMatch = /if\s+G==false\s+then([\s\S]*?)else/.exec(dre);
  const bonusSrc = normalBranchMatch ? normalBranchMatch[1] : dre;
  for (const m of bonusSrc.matchAll(/set\s+OO\[(\d+)\]=(\d+)/g)) {
    clearBonuses[parseInt(m[1], 10)] = parseInt(m[2], 10);
  }

  // 7. Advanced Barracks unlock wave map from PPE
  const ppe = extractFunctionBody(jassDecoded, 'PPE');
  const barracksWaveTriggers = [];
  for (const m of ppe.matchAll(/if\s+OE==(\d+)[\s\S]*?ReplaceUnitBJ\([^,]+,'([^']+)'/g)) {
    barracksWaveTriggers.push({ wave: parseInt(m[1], 10), buildingId: m[2] });
  }

  return {
    waveUnitIds,
    towerToFighter,
    builderIds,
    prophetPools,
    ozeCounts,
    ozeBounties,
    d0eCountsRaw,
    d0eBounties,
    airWaves: new Set(airWaves),
    bossWaves: new Set(bossWaves),
    rangedWaves: new Set(rangedWaves),
    recommendedValues,
    clearBonuses,
    barracksWaveTriggers,
  };
}

// ---------------------------------------------------------------- Combat matrix

function parseDamageMatrix(miscIni) {
  const misc = miscIni.Misc || {};
  // WC3 DamageBonus* column order: [light, medium, heavy, fortified, normal(fort), hero, enchanted(divine), unarmored]
  const cols = ['light', 'medium', 'heavy', 'fortified', '_normal', 'hero', 'enchanted', 'unarmored'];
  const armorTypes = ['unarmored', 'light', 'medium', 'heavy', 'fortified', 'enchanted', 'hero'];
  const readRow = (key) => {
    const vals = splitCsv(misc[key]).map(Number);
    const row = {};
    for (const a of armorTypes) {
      const idx = cols.indexOf(a);
      row[a] = idx >= 0 && Number.isFinite(vals[idx]) ? vals[idx] : 1;
    }
    return row;
  };
  const matrix = {
    pierce: readRow('DamageBonusPierce'),
    normal: readRow('DamageBonusNormal'),
    magic:  readRow('DamageBonusMagic'),
    siege:  readRow('DamageBonusSiege'),
    chaos:  Object.fromEntries(armorTypes.map(a => [a, 1])),
    hero:   readRow('DamageBonusHero'),
  };
  return {
    attackTypes: Object.keys(matrix),
    armorTypes,
    damageMatrix: matrix,
    armorFormula: {
      factor: 0.06,
      expression: 'armor >= 0 ? 1 - (0.06 * armor) / (1 + 0.06 * armor) : 2 - Math.pow(0.94, -armor)',
    },
    sourceNote: 'Extracted from MapData/war3mapmisc.txt; WC3 "normal" armor maps to fortified (70/80/70/125/100) and "divine" maps to enchanted.',
  };
}

// ---------------------------------------------------------------- Stats & Abilities

function extractAbilities(fighterId, towerId, tables) {
  const { ua, ad, cas, coas, ias, jassDecoded } = tables;
  const rawList = splitCsv((ua[fighterId] || {}).abilList);
  const towerAbilIds = towerId ? splitCsv((ua[towerId] || {}).abilList) : [];

  const lookupStrings = (aid) => cas[aid] || coas[aid] || ias[aid] || {};

  const abilities = [];
  for (const aid of rawList) {
    if (IGNORED_ABILITIES.has(aid)) continue;
    const str = lookupStrings(aid);
    const d = ad[aid] || {};
    const name = cleanWc3Text(str.Name) || aid;
    let description = stripOneLine(str.Ubertip);
    // Fallback: if fighter ability lacks Ubertip (e.g. Captain A009 Leadership),
    // match tower ability with the same Name (e.g. A993 Leadership).
    if (!description && towerAbilIds.length > 0) {
      for (const tidAbil of towerAbilIds) {
        if (IGNORED_ABILITIES.has(tidAbil)) continue;
        const tStr = lookupStrings(tidAbil);
        if (cleanWc3Text(tStr.Name).toLowerCase() === name.toLowerCase()) {
          const fallbackTip = stripOneLine(tStr.Ubertip);
          if (fallbackTip) {
            description = fallbackTip;
            break;
          }
        }
      }
    }

    const dataFields = {};
    for (const key of ['DataA1', 'DataB1', 'DataC1', 'DataD1', 'DataE1', 'DataF1']) {
      if (d[key] != null && d[key] !== '' && d[key] !== '_') {
        const parsed = Number(d[key]);
        dataFields[key] = Number.isFinite(parsed) ? parsed : d[key];
      }
    }

    abilities.push({
      id: aid,
      name,
      code: d.code && d.code !== '_' ? d.code : null,
      description,
      cooldown: num(d.Cool1, 0),
      manaCost: num(d.Cost1, 0),
      area: num(d.Area1, 0),
      duration: num(d.Dur1, 0),
      range: num(d.Rng1, 0),
      data: dataFields,
    });
  }

  // Check if JASS references this fighter ID inside a conditional check (e.g. Destroyer h22C scripted trigger).
  const re = new RegExp(`'${fighterId}'`, 'g');
  const hits = jassDecoded.match(re) || [];
  const triggerHit = new RegExp(`==\\s*'${fighterId}'`).test(jassDecoded);
  const hasScriptedAbility = triggerHit || hits.length > 2;

  return { abilities, hasScriptedAbility };
}

function buildUnitStats(uid, ub, uw, ud) {
  const b = ub[uid] || {};
  const w = uw[uid] || {};
  const d = ud[uid] || {};

  const dmgPlus = num(w.dmgplus1, 0);
  const dice = num(w.dice1, 0);
  const sides = num(w.sides1, 0);
  const damageMin = dmgPlus + dice;
  const damageMax = dmgPlus + dice * sides;
  const damageAvg = round2((damageMin + damageMax) / 2);
  const attackCooldown = num(w.cool1, 0);
  const dps = attackCooldown > 0 && damageAvg > 0 ? round2(damageAvg / attackCooldown) : 0;
  const range = num(w.rangeN1, 0);
  const weaponType = w.weapTp1 && w.weapTp1 !== '_' ? w.weapTp1 : 'normal';
  const isRanged = range > 150 || (weaponType !== 'normal' && weaponType !== 'none');

  const fArea = num(w.Farea1, 0);
  const hArea = num(w.Harea1, 0);
  const qArea = num(w.Qarea1, 0);
  const splash =
    weaponType === 'msplash' && (fArea > 0 || hArea > 0 || qArea > 0)
      ? {
          full: fArea,
          half: hArea,
          quarter: qArea,
          halfFactor: num(w.Hfact1, 0.5),
          quarterFactor: num(w.Qfact1, 0.25),
        }
      : null;

  const bounce =
    weaponType === 'mbounce'
      ? {
          area: fArea,
          maxTargets: num(w.targCount1, 1),
          damageLoss: num(w.damageLoss1, 0),
        }
      : null;

  const weapsOn = String(w.weapsOn || '1');
  let attack2 = null;
  if (weapsOn === '2' || weapsOn === '3') {
    const dp2 = num(w.dmgplus2, 0);
    const d2 = num(w.dice2, 0);
    const s2 = num(w.sides2, 0);
    const cd2 = num(w.cool2, 0);
    if (dp2 + d2 > 0 && cd2 > 0) {
      const min2 = dp2 + d2;
      const max2 = dp2 + d2 * s2;
      const avg2 = round2((min2 + max2) / 2);
      attack2 = {
        damageMin: min2,
        damageMax: max2,
        damageAvg: avg2,
        attackType: normAttackType(w.atkType2),
        attackCooldown: cd2,
        dps: round2(avg2 / cd2),
        range: num(w.rangeN2, 0),
        weaponType: w.weapTp2 && w.weapTp2 !== '_' ? w.weapTp2 : 'normal',
        targets: w.targs2 && w.targs2 !== '_' ? w.targs2 : 'enemies',
      };
    }
  }

  const targTokens = splitCsv(d.targType);
  const isFlying = d.movetp === 'fly' || targTokens.includes('air');

  return {
    hp: num(b.HP, 0),
    hpRegen: num(b.regenHP, 0),
    mana: num(b.manaN, 0),
    manaStart: num(b.mana0, 0),
    manaRegen: num(b.regenMana, 0),
    armor: num(b.def, 0),
    armorType: normArmorType(b.defType),
    damageMin,
    damageMax,
    damageAvg,
    attackType: normAttackType(w.atkType1),
    attackCooldown,
    dps,
    range,
    isRanged,
    weaponType,
    splash,
    bounce,
    moveSpeed: num(b.spd, 0),
    collision: num(b.collision, 0),
    isFlying,
    targets: w.targs1 && w.targs1 !== '_' ? w.targs1 : 'enemies',
    attack2,
  };
}

// ---------------------------------------------------------------- Main extraction

function main() {
  const { cacheDir, noCache } = parseArgs(process.argv.slice(2));
  const sourceCommit = ghApi(`repos/${REPO}/commits/main`, '.sha');
  console.log(`Source: ${REPO}@${sourceCommit.slice(0, 12)} (cache: ${noCache ? 'off' : cacheDir})`);

  const raw = {};
  for (const rel of SOURCE_FILES) {
    raw[rel] = fetchSourceFile(rel, cacheDir, noCache);
  }

  const ub = parseSlk(raw['MapData/units/UnitBalance.slk']);
  const uw = parseSlk(raw['MapData/units/UnitWeapons.slk']);
  const ud = parseSlk(raw['MapData/units/UnitData.slk']);
  const uui = parseSlk(raw['MapData/units/UnitUI.slk']);
  const ua = parseSlk(raw['MapData/units/UnitAbilities.slk']);
  const ad = parseSlk(raw['MapData/units/AbilityData.slk']);
  const upg = parseSlk(raw['MapData/units/UpgradeData.slk']);

  for (const [name, table] of [
    ['UnitBalance', ub],
    ['UnitWeapons', uw],
    ['UnitData', ud],
    ['UnitUI', uui],
    ['UnitAbilities', ua],
  ]) {
    const count = Object.keys(table).length;
    if (count !== 793) {
      console.warn(`Warning: ${name}.slk row count is ${count} (expected 793)`);
    }
  }

  const cus = parseIni(raw['MapData/units/CampaignUnitStrings.txt']);
  const cas = parseIni(raw['MapData/units/CampaignAbilityStrings.txt']);
  const coas = parseIni(raw['MapData/units/CommonAbilityStrings.txt']);
  const ias = parseIni(raw['MapData/units/ItemAbilityStrings.txt']);
  const cupgs = parseIni(raw['MapData/units/CampaignUpgradeStrings.txt']);
  const miscIni = parseIni(raw['MapData/war3mapmisc.txt']);

  const jassDecoded = decodeJassHexRawcodes(raw['MapData/war3map.j']);
  const jass = parseJassData(jassDecoded);

  const tables = { ua, ad, cas, coas, ias, jassDecoded };
  const combat = parseDamageMatrix(miscIni);

  // ---------------------------------------------------------------- Races & Fighters
  const fighters = {};
  const races = [];
  const altarHeroIds = splitCsv((cus.h0DB || {}).Upgrade).filter(id => id !== 'H0DC' && cus[id]);

  for (const meta of RACES_META) {
    const builderStr = cus[meta.builderId] || {};
    const baseIds = splitCsv(builderStr.Builds).filter(id => id !== 'h0DB');
    if (baseIds.length !== 6) {
      throw new Error(`Race ${meta.id} (${meta.builderId}) has ${baseIds.length} base fighters, expected 6`);
    }

    const queue = baseIds.map((tid, idx) => ({
      tid,
      tier: idx + 1,
      isBase: true,
      upgradeFrom: null,
      cumGold: num((ub[tid] || {}).goldcost, 0),
    }));
    const visited = new Set();
    const raceFighterIds = [];

    while (queue.length > 0) {
      const { tid, tier, isBase, upgradeFrom, cumGold } = queue.shift();
      if (visited.has(tid)) continue;
      visited.add(tid);
      raceFighterIds.push(tid);

      const fighterId = jass.towerToFighter[tid];
      if (!fighterId) {
        throw new Error(`Missing tower->fighter mapping for ${tid} (${meta.id})`);
      }

      const tb = ub[tid] || {};
      const td = ud[tid] || {};
      const ts = cus[tid] || {};
      const gold = num(tb.goldcost, 0);
      const pointsGold = num(td.points, 0);
      const upgradesTo = splitCsv(ts.Upgrade).filter(u => cus[u]);

      const { abilities, hasScriptedAbility } = extractAbilities(fighterId, tid, tables);
      const stats = buildUnitStats(fighterId, ub, uw, ud);

      fighters[tid] = {
        id: tid,
        fighterId,
        name: cleanWc3Text(ts.Name) || tid,
        raceId: meta.id,
        tier,
        isBase,
        upgradeFrom,
        upgradesTo,
        cost: {
          gold,
          totalGold: pointsGold > 0 ? pointsGold : cumGold,
          lumber: num(tb.lumbercost, 0),
          food: num(tb.fused, 0),
        },
        stats,
        icon: iconBasename(ts.Art),
        abilities,
        hasScriptedAbility,
      };

      for (const uid of upgradesTo) {
        const upGold = num((ub[uid] || {}).goldcost, 0);
        queue.push({
          tid: uid,
          tier,
          isBase: false,
          upgradeFrom: tid,
          cumGold: cumGold + upGold,
        });
      }
    }

    races.push({
      id: meta.id,
      builderId: meta.builderId,
      name: cleanWc3Text(builderStr.Name) || meta.id,
      nameRu: meta.ru,
      styleRu: meta.style,
      description: stripOneLine(builderStr.Ubertip),
      baseFighters: baseIds,
      allFighters: raceFighterIds,
      totalUnits: raceFighterIds.length,
    });
  }

  // ---------------------------------------------------------------- Prophet
  const prophet = {
    builderId: 'u00T',
    name: cleanWc3Text((cus.u00T || {}).Name) || 'Prophet',
    description: stripOneLine((cus.u00T || {}).Ubertip),
    notes: 'Random roll picks 1 base unit per tier (T1..T6). Tier 1 pool excludes Goblin Small Land Mine (h0A8).',
    pools: jass.prophetPools,
  };

  // ---------------------------------------------------------------- Altar of Heroes (metadata only)
  const altarHeroes = altarHeroIds.map(id => ({
    id,
    name: cleanWc3Text((cus[id] || {}).Name).replace(/\s*-\s*\[Level \d+\]/i, '').trim(),
    goldCost: num((ub[id] || {}).goldcost, 0),
    lumberCost: num((ub[id] || {}).lumbercost, 0),
    food: num((ub[id] || {}).fused, 0),
  }));

  // ---------------------------------------------------------------- Mercenaries
  // Determine earliest unlock wave for each active mercenary by inspecting PPE barracks swap order.
  const basicMercIds = splitCsv((cus[BASIC_BARRACKS_ID] || {}).Sellunits);
  const advMercIds = splitCsv((cus[ADV_BARRACKS_ID] || {}).Sellunits);

  // Map mercenary Name -> earliest wave where it is sold without "(Require level N)".
  const unlockWaveById = {};
  for (const id of basicMercIds) unlockWaveById[id] = 1;

  // Build stage progression: wave 1 uses h05D, then PPE swaps in order (ignoring boss-wave 10/20 temp unlocks).
  const normalStages = [
    { wave: 1, buildingId: 'h05D' },
    ...jass.barracksWaveTriggers
      .filter(s => s.wave !== 10 && s.wave !== 20 && s.wave !== 21)
      .sort((a, b) => a.wave - b.wave),
  ];

  // Track which mercenary names are available (without "Require level" locked placeholder) at each stage.
  const unlockedByName = {};
  for (const st of normalStages) {
    const sold = splitCsv((cus[st.buildingId] || {}).Sellunits);
    for (const sid of sold) {
      const s = cus[sid] || {};
      const mName = cleanWc3Text(s.Name);
      const tip = cleanWc3Text(s.Ubertip);
      const locked = /Require level\s+\d+/i.test(tip);
      if (!locked && mName && unlockedByName[mName] == null) {
        unlockedByName[mName] = st.wave;
      }
    }
  }

  const mercenaries = [];
  for (const mid of [...basicMercIds, ...advMercIds]) {
    const isBasic = basicMercIds.includes(mid);
    const b = ub[mid] || {};
    const d = ud[mid] || {};
    const s = cus[mid] || {};
    const name = cleanWc3Text(s.Name) || mid;
    const lumberCost = num(b.lumbercost, 0);
    const tier = isBasic ? 1 : (lumberCost >= 600 ? 3 : 2);
    const unlockWave = isBasic ? 1 : (unlockedByName[name] || 15);
    const bossEarlyUnlock = !isBasic && unlockWave > 10 ? 10 : null;
    const { abilities } = extractAbilities(mid, null, tables);
    const stats = buildUnitStats(mid, ub, uw, ud);

    const rawTip = cleanWc3Text(s.Ubertip);
    const description = rawTip.split(/\n+/).map(l => l.trim()).filter(Boolean)[0] || '';

    mercenaries.push({
      id: mid,
      name,
      barracks: isBasic ? 'basic' : 'advanced',
      tier,
      unlockWave,
      bossWaveEarlyUnlock: bossEarlyUnlock,
      lumberCost,
      income: num(d.points, 0),
      bounty: num(b.level, 0),
      stats,
      abilities,
      description,
      icon: iconBasename(s.Art),
    });
  }

  // ---------------------------------------------------------------- Waves
  const allWaves = [];
  for (let w = 1; w <= jass.waveUnitIds.length; w++) {
    const unitId = jass.waveUnitIds[w - 1];
    const s = cus[unitId] || {};
    const name = cleanWc3Text(s.Name) || unitId;
    const stats = buildUnitStats(unitId, ub, uw, ud);
    const { abilities } = extractAbilities(unitId, null, tables);

    const d0eRaw = jass.d0eCountsRaw[w - 1] || 0;
    const classicCount = Math.round(d0eRaw / 10);
    const classicBounty = jass.d0eBounties[w - 1] ?? 0;
    const ozeCount = jass.ozeCounts[w - 1] || 0;
    const ozeBounty = jass.ozeBounties[w - 1] ?? 0;

    allWaves.push({
      wave: w,
      unitId,
      name,
      isBoss: jass.bossWaves.has(w),
      isAir: jass.airWaves.has(w) || stats.isFlying,
      isRanged: jass.rangedWaves.has(w) || stats.isRanged,
      isEndless: w === 31,
      stats,
      abilities,
      classic1x: {
        count: classicCount,
        bounty: classicBounty,
      },
      scale3x: {
        count: classicCount * 3,
        bounty: classicBounty,
      },
      oze: {
        count: ozeCount,
        bounty: ozeBounty,
        clearBonus: jass.clearBonuses[w] ?? 0,
        recommendedValue: jass.recommendedValues[w] ?? 0,
      },
    });
  }

  const waves = allWaves.slice(0, 31);
  const extraWaves = allWaves.slice(31);

  // ---------------------------------------------------------------- Economy & King
  const farms = [];
  let farmId = 'h024';
  const seenFarms = new Set();
  while (farmId && !seenFarms.has(farmId) && ub[farmId]) {
    seenFarms.add(farmId);
    const fb = ub[farmId];
    const fsStr = cus[farmId] || {};
    farms.push({
      id: farmId,
      name: cleanWc3Text(fsStr.Name) || farmId,
      goldCost: num(fb.goldcost, 0),
      lumberCost: num(fb.lumbercost, 0),
      foodCap: num(fb.fmade, 0),
    });
    const nextUps = splitCsv(fsStr.Upgrade);
    farmId = nextUps[0] || null;
  }

  const buildUpgList = (uid, startLevel) => {
    const d = upg[uid] || {};
    const maxLevel = num(d.maxlevel, 0);
    const gBase = num(d.goldbase, 0);
    const gMod = num(d.goldmod, 0);
    const lBase = num(d.lumberbase, 0);
    const lMod = num(d.lumbermod, 0);
    const out = [];
    for (let i = 0; i < maxLevel; i++) {
      out.push({
        upgradeId: uid,
        level: startLevel + i,
        goldCost: gBase + gMod * i,
        lumberCost: lBase + lMod * i,
      });
    }
    return out;
  };

  const kingStats = buildUnitStats('h00K', ub, uw, ud);
  const economy = {
    ozeStart: { gold: 750, lumber: 150, foodCap: 15, maxFoodCap: 250 },
    classic1xRef: { gold: 200, lumber: 20, foodCap: 10 },
    scale3xRef: { gold: 600, lumber: 60, foodCap: 15 },
    wisp: {
      id: 'e003',
      name: cleanWc3Text((cus.e003 || {}).Name) || 'Wisp',
      goldCost: num((ub.e003 || {}).goldcost, 50),
      maxCount: 10,
      baseHarvest: num((ad.A09C || {}).DataA1, 2),
    },
    lumberUpgrades: [
      ...buildUpgList('R003', 1),
      ...buildUpgList('R00H', 9),
    ],
    farms,
    barracksUnlocks: normalStages,
    king: {
      id: 'h00K',
      name: cleanWc3Text((cus.h00K || {}).Name) || 'The King',
      stats: kingStats,
      upgrades: [
        {
          id: 'u008',
          upgradeId: 'R000',
          name: cleanWc3Text((cus.u008 || {}).Name),
          lumberCost: num((ub.u008 || {}).lumbercost, 80),
          incomeBonus: 3,
          maxLevel: num((upg.R000 || {}).maxlevel, 75),
        },
        {
          id: 'u009',
          upgradeId: 'R001',
          name: cleanWc3Text((cus.u009 || {}).Name),
          lumberCost: num((ub.u009 || {}).lumbercost, 80),
          incomeBonus: 3,
          maxLevel: num((upg.R001 || {}).maxlevel, 30),
        },
        {
          id: 'u00A',
          upgradeId: 'R002',
          name: cleanWc3Text((cus.u00A || {}).Name),
          lumberCost: num((ub.u00A || {}).lumbercost, 80),
          incomeBonus: 3,
          maxLevel: num((upg.R002 || {}).maxlevel, 35),
        },
      ],
    },
  };

  // ---------------------------------------------------------------- Final JSON
  const db = {
    meta: {
      sourceRepo: REPO,
      sourceCommit,
      mapTitle: 'Legion TD 5.0b Team OZE',
      extractedAt: new Date().toISOString(),
      schemaVersion: 1,
      counts: {
        races: races.length,
        fighters: Object.keys(fighters).length,
        prophetPoolTotal: Object.values(prophet.pools).reduce((s, a) => s + a.length, 0),
        mercenaries: mercenaries.length,
        waves: waves.length,
        extraWaves: extraWaves.length,
        altarHeroes: altarHeroes.length,
      },
      scaleNotes: {
        classic1x: 'D0E_ZX / 10 (оригинальная таблица 1× внутри war3map.j; 12 крабов на W1, 1 босс на W10)',
        scale3x: 'classic1x × 3 (36 крабов на W1, 3 босса на W10)',
        oze: 'Активная таблица DIE в карте OZE 5.0b (~×10: 90 крабов на W1, 17 боссов на W10, старт 750g/150lum)',
      },
      altarHeroes,
    },
    combat,
    races,
    fighters,
    prophet,
    mercenaries,
    waves,
    extraWaves,
    economy,
  };

  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(db, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${path.relative(ROOT, OUT_JSON)} (${(fs.statSync(OUT_JSON).size / 1024).toFixed(1)} KB)`);

  const md = generateMarkdown(db);
  fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
  fs.writeFileSync(OUT_MD, md, 'utf8');
  console.log(`Wrote ${path.relative(ROOT, OUT_MD)} (${(fs.statSync(OUT_MD).size / 1024).toFixed(1)} KB)`);
  console.log('Counts:', JSON.stringify(db.meta.counts));
}

// ---------------------------------------------------------------- Markdown doc

function fmtPct(v) {
  return `${Math.round(v * 100)}%`;
}

const ARMOR_RU = {
  unarmored: 'Без брони',
  light: 'Лёгкая',
  medium: 'Средняя',
  heavy: 'Тяжёлая',
  fortified: 'Укрепл.',
  enchanted: 'Зачаров.',
  hero: 'Герой',
};

const ATK_RU = {
  pierce: 'Колющая',
  normal: 'Обычная',
  magic: 'Магия',
  siege: 'Осадная',
  chaos: 'Хаос',
  hero: 'Герой',
};

function generateMarkdown(db) {
  const { meta, combat, races, fighters, prophet, mercenaries, waves, extraWaves, economy } = db;
  const lines = [];

  lines.push('# База данных WC3 Legion TD (`team-oze/LegionTD-Map`)');
  lines.push('');
  lines.push(`Автоматически выгружено скриптом [extract-ltd-data.cjs](../scripts/extract-ltd-data.cjs) из \`${meta.sourceRepo}@${meta.sourceCommit.slice(0, 10)}\` (${meta.mapTitle}).`);
  lines.push(`Структурированный источник для кода: [ltd-raw.json](../src/data/ltd-raw.json).`);
  lines.push('');
  lines.push(`- **Расы:** ${meta.counts.races} (всего **${meta.counts.fighters}** бойцов вместе с ветками улучшений)`);
  lines.push(`- **Пул Prophet:** T1=${prophet.pools.tier1.length}, T2=${prophet.pools.tier2.length}, T3=${prophet.pools.tier3.length}, T4=${prophet.pools.tier4.length}, T5=${prophet.pools.tier5.length}, T6=${prophet.pools.tier6.length} (итого ${meta.counts.prophetPoolTotal} базовых бойцов; мина T1 Гоблинов исключена)`);
  lines.push(`- **Наёмники:** ${meta.counts.mercenaries} (12 в базовых бараках + 12 в продвинутых)`);
  lines.push(`- **Волны:** ${meta.counts.waves} классических + ${meta.counts.extraWaves} бонусных OZE (32–35)`);
  lines.push('');

  // Scale comparison
  lines.push('## Масштаб: 1× vs ×3 vs OZE (важная находка)');
  lines.push('');
  lines.push('Внутри самой карты `team-oze/LegionTD-Map` хранятся сразу **две** таблицы волн:');
  lines.push('- **`DIE` (активная в OZE 5.0b):** жёсткий ×10-формат (на 1-й волне 90 крабов, на 10-й — 17 боссов, старт 750 золота и 150 дерева).');
  lines.push('- **`D0E` (сохранённая классическая таблица):** при делении на 10 даёт оригинальный **1×** (12 крабов на 1-й волне, 1 босс на 10-й, старт ~200 золота и 20 дерева).');
  lines.push('');
  lines.push('| Параметр | 1× (классика) | ×3 | OZE (активно в карте) |');
  lines.push('|---|---:|---:|---:|');
  lines.push(`| Старт: золото / дерево | ${economy.classic1xRef.gold} / ${economy.classic1xRef.lumber} | ${economy.scale3xRef.gold} / ${economy.scale3xRef.lumber} | ${economy.ozeStart.gold} / ${economy.ozeStart.lumber} |`);
  lines.push(`| Стартовый лимит еды | ${economy.classic1xRef.foodCap} | ${economy.scale3xRef.foodCap} | ${economy.ozeStart.foodCap} |`);
  lines.push(`| Волна 1 (Crab) | ${waves[0].classic1x.count} шт. | ${waves[0].scale3x.count} шт. | ${waves[0].oze.count} шт. |`);
  lines.push(`| Волна 5 (Hawk, воздух) | ${waves[4].classic1x.count} шт. | ${waves[4].scale3x.count} шт. | ${waves[4].oze.count} шт. |`);
  lines.push(`| Волна 10 (Draenei Chieftain, босс) | ${waves[9].classic1x.count} шт. | ${waves[9].scale3x.count} шт. | ${waves[9].oze.count} шт. |`);
  lines.push(`| Волна 20 (Dragon Turtle, босс) | ${waves[19].classic1x.count} шт. | ${waves[19].scale3x.count} шт. | ${waves[19].oze.count} шт. |`);
  lines.push(`| Волна 30 (Magnataur, босс) | ${waves[29].classic1x.count} шт. | ${waves[29].scale3x.count} шт. | ${waves[29].oze.count} шт. |`);
  lines.push('');

  // Schema
  lines.push('## Единая схема данных (`src/data/ltd-raw.json`)');
  lines.push('');
  lines.push('```text');
  lines.push('ltd-raw.json');
  lines.push('├── meta          # источник, коммит, счётчики, заметки по масштабам');
  lines.push('├── combat        # матрица урона 6×7, формула снижения брони (0.06)');
  lines.push('├── races[14]     # id, builderId, name, nameRu, styleRu, baseFighters[6], allFighters[]');
  lines.push('├── fighters{}    # словарь по towerId: fighterId, tier, upgradesTo[], cost{gold,totalGold,food}, stats{}, abilities[]');
  lines.push('├── prophet       # pools.tier1..tier6 (ID базовых бойцов из fighters{})');
  lines.push('├── mercenaries[] # 24 найма: barracks, tier (1/2/3), unlockWave, lumberCost, income, bounty, stats{}, abilities[]');
  lines.push('├── waves[31]     # классические волны 1–31: stats{}, classic1x{}, scale3x{}, oze{}');
  lines.push('├── extraWaves[4] # бонусные волны OZE 32–35');
  lines.push('└── economy       # старт, висп, грейды дерева, фермы, этапы бараков, Король и его грейды');
  lines.push('```');
  lines.push('');
  lines.push('Выбор расы или режима **Prophet** сводится к подмене 6 стартовых ID (`baseFighters`), а весь движок боя, дерева улучшений и характеристик работает из общего словаря `fighters`.');
  lines.push('');

  // Damage matrix
  lines.push('## Матрица урона (`war3mapmisc.txt`)');
  lines.push('');
  lines.push('| Атака \\ Броня | ' + combat.armorTypes.map(a => ARMOR_RU[a] || a).join(' | ') + ' |');
  lines.push('|---|' + combat.armorTypes.map(() => '---:').join('|') + '|');
  for (const atk of combat.attackTypes) {
    lines.push(`| ${ATK_RU[atk] || atk} | ` + combat.armorTypes.map(a => fmtPct(combat.damageMatrix[atk][a])).join(' | ') + ' |');
  }
  lines.push('');
  lines.push('> В WC3 броня `normal` в таблицах SLK фактически равна укреплённой (**70% / 80% / 70% / 125% / 100%**). Босс 20-й волны (*Dragon Turtle*) имеет зачарованную броню (`divine` → `enchanted`).');
  lines.push('');

  // Races summary
  lines.push('## 14 игровых рас');
  lines.push('');
  lines.push('| Раса | Стиль | T1 → T6 (базовые бойцы) | Всего с грейдами |');
  lines.push('|---|---|---|---:|');
  for (const r of races) {
    const tNames = r.baseFighters.map(id => `${fighters[id].name} (${fighters[id].cost.gold}g)`).join(' · ');
    lines.push(`| **${r.name}** (${r.nameRu}) | ${r.styleRu} | ${tNames} | ${r.totalUnits} |`);
  }
  lines.push('');

  // Detailed units per race
  lines.push('## Бойцы всех рас (T1–T6 и грейды)');
  lines.push('');
  for (const r of races) {
    lines.push(`### ${r.name} (${r.nameRu}) — \`${r.builderId}\``);
    lines.push('');
    lines.push('| T | Боец | Цена (всего) | Еда | ХП | Броня | Урон (тип) | КД | DPS | Дальн. | Колл. | Способности |');
    lines.push('|---:|---|---:|---:|---:|---|---|---:|---:|---:|---:|---|');
    const ordered = r.allFighters.map(id => fighters[id]).sort((a, b) => a.tier - b.tier || (a.isBase ? -1 : 1));
    for (const f of ordered) {
      const prefix = f.isBase ? '' : '↳ ';
      const s = f.stats;
      const armor = `${s.armor} ${ARMOR_RU[s.armorType] || s.armorType}`;
      const dmg = `${s.damageMin}-${s.damageMax} ${ATK_RU[s.attackType] || s.attackType}`;
      const cost = f.isBase ? `${f.cost.gold}` : `${f.cost.gold} (${f.cost.totalGold})`;
      const ab = f.abilities.map(a => a.name).join(', ') + (f.hasScriptedAbility ? ' *(скрипт)*' : '');
      lines.push(`| ${f.tier} | ${prefix}${f.name} | ${cost} | ${f.cost.food} | ${s.hp} | ${armor} | ${dmg} | ${s.attackCooldown} | ${s.dps} | ${s.range}${s.isFlying ? ' ✈' : ''} | ${s.collision} | ${ab || '—'} |`);
    }
    lines.push('');
  }

  // Mercenaries
  lines.push('## Наёмники (24 юнита)');
  lines.push('');
  lines.push('| Бараки | Тир | Открыт с волны | Наёмник | Дерево | Доход | Награда | ХП | Броня | Урон (тип) | КД | Дальн. | Способности |');
  lines.push('|---|---:|---:|---|---:|---:|---:|---:|---|---|---:|---:|---|');
  for (const m of mercenaries) {
    const s = m.stats;
    const armor = `${s.armor} ${ARMOR_RU[s.armorType] || s.armorType}`;
    const dmg = `${s.damageMin}-${s.damageMax} ${ATK_RU[s.attackType] || s.attackType}`;
    const unlock = m.bossWaveEarlyUnlock ? `${m.unlockWave} (или босс ${m.bossWaveEarlyUnlock})` : `${m.unlockWave}`;
    const ab = m.abilities.map(a => a.name).join(', ') || '—';
    lines.push(`| ${m.barracks === 'basic' ? 'Базовые' : 'Продвин.'} | ${m.tier} | ${unlock} | **${m.name}** | ${m.lumberCost} | +${m.income} | ${m.bounty} | ${s.hp} | ${armor} | ${dmg} | ${s.attackCooldown} | ${s.range}${s.isFlying ? ' ✈' : ''} | ${ab} |`);
  }
  lines.push('');

  // Waves
  lines.push('## Классические волны 1–31');
  lines.push('');
  lines.push('| # | Враг | Тип | ХП | Броня | Урон (тип) | КД | Дальн. | 1× (шт/нагр) | ×3 (шт) | OZE (шт/бонус/рек.ц.) |');
  lines.push('|---:|---|---|---:|---|---|---:|---:|---:|---:|---:|');
  for (const w of waves) {
    const s = w.stats;
    const flags = [];
    if (w.isBoss) flags.push('Босс');
    if (w.isAir) flags.push('Воздух');
    if (w.isRanged) flags.push('Дальний');
    if (w.isEndless) flags.push('Финал');
    const armor = `${s.armor} ${ARMOR_RU[s.armorType] || s.armorType}`;
    const dmg = `${s.damageMin}-${s.damageMax} ${ATK_RU[s.attackType] || s.attackType}`;
    lines.push(`| ${w.wave} | **${w.name}** | ${flags.join(', ') || 'Ближн.'} | ${s.hp} | ${armor} | ${dmg} | ${s.attackCooldown} | ${s.range} | ${w.classic1x.count} / ${w.classic1x.bounty}g | ${w.scale3x.count} | ${w.oze.count} / ${w.oze.clearBonus}g / ${w.oze.recommendedValue} |`);
  }
  lines.push('');

  if (extraWaves.length > 0) {
    lines.push('### Бонусные волны OZE (32–35)');
    lines.push('');
    lines.push('| # | Враг | ХП | Броня | Урон (тип) | КД | OZE (шт) |');
    lines.push('|---:|---|---:|---|---|---:|---:|');
    for (const w of extraWaves) {
      const s = w.stats;
      lines.push(`| ${w.wave} | **${w.name}** | ${s.hp} | ${s.armor} ${ARMOR_RU[s.armorType] || s.armorType} | ${s.damageMin}-${s.damageMax} ${ATK_RU[s.attackType] || s.attackType} | ${s.attackCooldown} | ${w.oze.count} |`);
    }
    lines.push('');
  }

  // Economy & King
  lines.push('## Экономика и Король');
  lines.push('');
  const k = economy.king;
  lines.push(`- **Король (\`${k.id}\`):** ${k.stats.hp} ХП, реген ${k.stats.hpRegen}/с, броня ${k.stats.armor} (${ARMOR_RU[k.stats.armorType] || k.stats.armorType}), урон ${k.stats.damageMin}-${k.stats.damageMax} (${ATK_RU[k.stats.attackType] || k.stats.attackType}), КД ${k.stats.attackCooldown}, дальность ${k.stats.range}.`);
  lines.push(`- **Улучшения Короля:** ` + k.upgrades.map(u => `${u.name} (${u.lumberCost} дер., +${u.incomeBonus} дохода, макс ${u.maxLevel})`).join('; ') + '.');
  lines.push(`- **Рабочие (Wisp):** ${economy.wisp.goldCost} золота, макс. ${economy.wisp.maxCount}, базовая добыча ${economy.wisp.baseHarvest} дерева/цикл.`);
  lines.push(`- **Апгрейды добычи дерева:** 16 уровней (${economy.lumberUpgrades[0].goldCost}g/${economy.lumberUpgrades[0].lumberCost}l на 1 ур. → ${economy.lumberUpgrades[7].goldCost}g/${economy.lumberUpgrades[7].lumberCost}l на 8 ур. → ${economy.lumberUpgrades[8].goldCost}g/${economy.lumberUpgrades[8].lumberCost}l на 9 ур. → ${economy.lumberUpgrades[15].goldCost}g/${economy.lumberUpgrades[15].lumberCost}l на 16 ур.).`);
  lines.push(`- **Фермы (еда):** ${economy.farms.length} уровней (${economy.farms[0].foodCap} → ${economy.farms[economy.farms.length - 1].foodCap} макс. лимита, потолок карты ${economy.ozeStart.maxFoodCap}).`);
  lines.push('');

  return lines.join('\n');
}

main();
