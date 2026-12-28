// Баланс новой игры: 2 карты («Общий круг» и «Восьмёрка»), 5 башен × 3 ветки в духе Dota 2, 10 типов крипов.
const BAL = (function () {
  'use strict';

  const LOGICAL_W = 260;
  const LOGICAL_H = 300;

  const MAPS = {
    circle: {
      id: 'circle',
      name: 'Общий круг',
      short: 'Круг',
      roadW: 22,
      pts: [
        { x: 20, y: 24 },
        { x: 240, y: 24 },
        { x: 240, y: 276 },
        { x: 20, y: 276 },
      ],
      radii: [18, 18, 18, 18],
      spawnPos: { x: 130, y: 24 },
      grids: [
        // Player 0 (host / bottom)
        { x: 46, y: 160, w: 168, h: 90, cols: 4, rows: 3 },
        // Player 1 (guest / top)
        { x: 46, y: 50, w: 168, h: 90, cols: 4, rows: 3 },
      ],
      seamY: 150,
    },
    eight: {
      id: 'eight',
      name: 'Восьмёрка',
      short: '8-ка',
      roadW: 20,
      pts: [
        { x: 130, y: 150 },
        { x: 234, y: 114 },
        { x: 234, y: 24 },
        { x: 26, y: 24 },
        { x: 26, y: 114 },
        { x: 130, y: 150 },
        { x: 234, y: 186 },
        { x: 234, y: 276 },
        { x: 26, y: 276 },
        { x: 26, y: 186 },
      ],
      radii: [0, 16, 16, 16, 16, 0, 16, 16, 16, 16],
      spawnPos: { x: 130, y: 24 },
      grids: [
        // Player 0 (host / bottom)
        { x: 56, y: 196, w: 148, h: 58, cols: 4, rows: 2 },
        // Player 1 (guest / top)
        { x: 56, y: 46, w: 148, h: 58, cols: 4, rows: 2 },
      ],
      center: { x: 130, y: 150 },
    },
  };

  const RULES = {
    START_GOLD: 120,
    CREEP_LIMIT: 80,
    SHARE_AMOUNT: 50,
    SELL_RATIO: 0.70,
    WAVE_INTERVAL: 22,
    GRACE_TIME: 5,
    SPAWN_INTERVAL: 0.65,
    GOLD_GOBLIN_EVERY: 4, // каждые 4 волны выходит бонусный золотой гоблин
    TIER_UPGRADE_COST_MUL: [0, 0.75, 1.15], // tier 1->2, tier 2->3
    BRANCH_COST_MUL: 1.6,
    TIER_DMG_MUL: [1, 1.38, 1.85],
    TIER_SPD_MUL: [1, 1.12, 1.25],
    STAT_BASE_COST: 35,
    STAT_COST_STEP: 24,
    STAT_COST_EXP: 1.14,
  };

  const TOWERS = {
    sniper: {
      id: 'sniper',
      name: 'Снайпер',
      short: 'Снайп.',
      sprite: 'tower_crossbow',
      cost: 40,
      role: 'Физ. урон в 1 цель',
      dmgType: 'phys',
      range: 96,
      dmg: 22,
      cd: 0.95,
      branches: [
        {
          id: 'pa_crit',
          name: 'Крит (PA)',
          short: 'Крит',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Редкий сокрушительный крит по боссам',
          base: { critChance: 0.20, critMul: 3.0 },
          stats: [
            { key: 'chance', label: 'Шанс крита', delta: '+4%', baseCost: 35 },
            { key: 'mul', label: 'Сила крита', delta: '+45%', baseCost: 35 },
            { key: 'dmg', label: 'Атака', delta: '+18', baseCost: 30 },
          ],
        },
        {
          id: 'troll',
          name: 'Пулемёт (Troll)',
          short: 'Пулемёт',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Разгон скорости при выстрелах подряд',
          base: { fervorStep: 0.14, fervorCap: 1.8 },
          stats: [
            { key: 'step', label: 'Разгон', delta: '+6%', baseCost: 35 },
            { key: 'cap', label: 'Лимит ск.', delta: '+55%', baseCost: 35 },
            { key: 'dmg', label: 'Атака', delta: '+8', baseCost: 30 },
          ],
        },
        {
          id: 'medusa',
          name: 'Залп (Medusa)',
          short: 'Залп',
          ring: '#c084fc',
          hi: '#f3e8ff',
          desc: 'Веер болтов сразу по нескольким целям',
          base: { targets: 3, splitMul: 0.65 },
          stats: [
            { key: 'targets', label: 'Цели', delta: '+1', baseCost: 42 },
            { key: 'mul', label: 'Урон стрел', delta: '+10%', baseCost: 35 },
            { key: 'range', label: 'Дальность', delta: '+12', baseCost: 28 },
          ],
        },
      ],
    },
    catapult: {
      id: 'catapult',
      name: 'Катапульта',
      short: 'Катап.',
      sprite: 'tower_catapult',
      cost: 60,
      role: 'Урон по площади',
      dmgType: 'phys',
      range: 92,
      dmg: 28,
      cd: 1.75,
      splashR: 26,
      branches: [
        {
          id: 'macropyre',
          name: 'Огонь (Jakiro)',
          short: 'Огонь',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Полоса огня на дороге, жжёт всех',
          base: { zoneDps: 24, zoneDur: 3.5, zoneR: 28 },
          stats: [
            { key: 'dps', label: 'Урон/сек', delta: '+14', baseCost: 35 },
            { key: 'dur', label: 'Длит. огня', delta: '+0.7с', baseCost: 32 },
            { key: 'cd', label: 'Перезарядка', delta: '−9%', baseCost: 38 },
          ],
        },
        {
          id: 'calldown',
          name: 'Бомбы (Gyro)',
          short: 'Бомбы',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Мощный обстрел по огромной зоне',
          base: { splashR: 42, dmgBonus: 26 },
          stats: [
            { key: 'radius', label: 'Радиус', delta: '+6', baseCost: 32 },
            { key: 'dmg', label: 'Урон залпа', delta: '+28', baseCost: 35 },
            { key: 'cd', label: 'Перезарядка', delta: '−9%', baseCost: 38 },
          ],
        },
        {
          id: 'acidspray',
          name: 'Кислота (Alch)',
          short: 'Кислота',
          ring: '#8be838',
          hi: '#e8ffc2',
          desc: 'Облако срезает броню для всех башен',
          base: { zoneDps: 14, zoneDur: 4.0, zoneR: 32, armorShred: 0.25 },
          stats: [
            { key: 'shred', label: 'Срез брони', delta: '+8%', baseCost: 36 },
            { key: 'radius', label: 'Радиус', delta: '+6', baseCost: 32 },
            { key: 'dur', label: 'Длит. лужи', delta: '+0.8с', baseCost: 32 },
          ],
        },
      ],
    },
    magic: {
      id: 'magic',
      name: 'Маг',
      short: 'Маг',
      sprite: 'tower_mage',
      cost: 55,
      role: 'Магия сквозь броню',
      dmgType: 'magic',
      range: 92,
      dmg: 26,
      cd: 1.25,
      branches: [
        {
          id: 'zeus',
          name: 'Молния (Zeus)',
          short: 'Молния',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Цепь молний прыгает по всей толпе',
          base: { bounces: 4, bounceR: 56 },
          stats: [
            { key: 'bounces', label: 'Отскоки', delta: '+1', baseCost: 40 },
            { key: 'dmg', label: 'Урон молнии', delta: '+16', baseCost: 34 },
            { key: 'cd', label: 'Перезарядка', delta: '−9%', baseCost: 38 },
          ],
        },
        {
          id: 'lina',
          name: 'Разряд (Lina)',
          short: 'Разряд',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Гигантский удар по самому жирному',
          base: { nukeMul: 3.8, cd: 2.8 },
          stats: [
            { key: 'dmg', label: 'Урон разряда', delta: '+65', baseCost: 38 },
            { key: 'cd', label: 'Перезарядка', delta: '−10%', baseCost: 40 },
            { key: 'range', label: 'Дальность', delta: '+14', baseCost: 28 },
          ],
        },
        {
          id: 'sandking',
          name: 'Чума (Sand)',
          short: 'Чума',
          ring: '#96f23d',
          hi: '#eaffcc',
          desc: 'Смерть заражённого взрывает соседей',
          base: { poisonDur: 4.5, explodeDmg: 42, explodeR: 34 },
          stats: [
            { key: 'explode', label: 'Урон взрыва', delta: '+26', baseCost: 35 },
            { key: 'radius', label: 'Радиус', delta: '+6', baseCost: 32 },
            { key: 'dur', label: 'Длит. яда', delta: '+1.0с', baseCost: 30 },
          ],
        },
      ],
    },
    control: {
      id: 'control',
      name: 'Контроль',
      short: 'Контр.',
      sprite: 'tower_frost',
      cost: 50,
      role: 'Замедление и стан',
      dmgType: 'magic',
      range: 88,
      dmg: 12,
      cd: 1.35,
      slowPct: 0.28,
      slowDur: 2.2,
      branches: [
        {
          id: 'lion',
          name: 'Подкоп (Lion)',
          short: 'Подкоп',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Краткий подкоп + замедление (без вечного стана)',
          base: { stunDur: 0.75, slowPct: 0.40, slowDur: 2.2, spikeR: 38, cd: 4.2 },
          stats: [
            { key: 'stun', label: 'Урон + стан', delta: '+35 / до 1.35с', baseCost: 36 },
            { key: 'cd', label: 'КД + замедл.', delta: '−7% (≥3с) / +4%', baseCost: 38 },
            { key: 'radius', label: 'Радиус + урон', delta: '+6 / +20', baseCost: 32 },
          ],
        },
        {
          id: 'cm_nova',
          name: 'Холод (CM)',
          short: 'Холод',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Ледяной взрыв сильно тормозит зону',
          base: { slowPct: 0.45, slowDur: 3.0, novaR: 40 },
          stats: [
            { key: 'slow', label: 'Замедление', delta: '+5%', baseCost: 36 },
            { key: 'dur', label: 'Длит. льда', delta: '+0.6с', baseCost: 32 },
            { key: 'cd', label: 'Перезарядка', delta: '−9%', baseCost: 36 },
          ],
        },
        {
          id: 'enigma',
          name: 'Дыра (Enigma)',
          short: 'Дыра',
          ring: '#c084fc',
          hi: '#f3e8ff',
          desc: 'Стягивает толпу на миг, затем тормозит',
          base: { vortexDur: 1.4, vortexR: 42, vortexDps: 22, cd: 6.4 },
          stats: [
            { key: 'dur', label: 'Урон + стяжка', delta: '+14/с / до 2с', baseCost: 40 },
            { key: 'radius', label: 'Радиус', delta: '+6 (до 78)', baseCost: 34 },
            { key: 'cd', label: 'Перезарядка', delta: '−7% (≥5с)', baseCost: 42 },
          ],
        },
      ],
    },
    aura: {
      id: 'aura',
      name: 'Аура',
      short: 'Аура',
      sprite: 'tower_banner',
      cost: 70,
      role: 'Усиливает соседей',
      dmgType: 'none',
      range: 0,
      dmg: 0,
      cd: 0,
      auraR: 58,
      baseDmgAura: [0.12, 0.20, 0.28],
      baseSpdAura: [0.10, 0.16, 0.24],
      branches: [
        {
          id: 'beast',
          name: 'Скорость (Beast)',
          short: 'Скор.',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Ускоряет стрельбу башен вокруг',
          base: { spdAura: 0.35, dmgAura: 0.10 },
          stats: [
            { key: 'spd', label: 'Скорость', delta: '+10%', baseCost: 38 },
            { key: 'radius', label: 'Радиус', delta: '+8', baseCost: 32 },
            { key: 'dmg', label: 'Бонус урона', delta: '+6%', baseCost: 34 },
          ],
        },
        {
          id: 'venge',
          name: 'Урон (Venge)',
          short: 'Урон',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Сильнее бьют и чаще критуют соседи',
          base: { dmgAura: 0.38, critAura: 0.08 },
          stats: [
            { key: 'dmg', label: 'Урон ауры', delta: '+12%', baseCost: 38 },
            { key: 'radius', label: 'Радиус', delta: '+8', baseCost: 32 },
            { key: 'crit', label: 'Шанс крита', delta: '+3%', baseCost: 38 },
          ],
        },
        {
          id: 'octarine',
          name: 'КД (Octarine)',
          short: 'КД',
          ring: '#c084fc',
          hi: '#f3e8ff',
          desc: 'Сокращает перезарядку спеллов рядом',
          base: { cdrAura: 0.22, rangeAura: 0.12 },
          stats: [
            { key: 'cdr', label: 'Сниж. КД', delta: '+5%', baseCost: 42 },
            { key: 'radius', label: 'Радиус', delta: '+9', baseCost: 32 },
            { key: 'range', label: 'Дальность', delta: '+6%', baseCost: 32 },
          ],
        },
      ],
    },
  };

  const TOWER_ORDER = ['sniper', 'catapult', 'magic', 'control', 'aura'];

  const CREEPS = {
    normal: {
      id: 'normal', name: 'Гоблин', badge: 'База', pillCls: '',
      weight: 1, hpMul: 1.0, spd: 36, count: 10, bountyMul: 1.0, physResist: 0,
      shields: 0, regenPct: 0, unslowable: false, splits: 0, armorColor: '#59a628',
    },
    swarm: {
      id: 'swarm', name: 'Стая', badge: 'Рой ×22', pillCls: 'crowd',
      weight: 1, hpMul: 0.36, spd: 40, count: 22, bountyMul: 0.45, physResist: 0,
      shields: 0, regenPct: 0, unslowable: false, splits: 0, armorColor: '#59a628',
    },
    sprinter: {
      id: 'sprinter', name: 'Волки', badge: 'Быстрые', pillCls: 'fast',
      weight: 1, hpMul: 0.72, spd: 60, count: 10, bountyMul: 1.05, physResist: 0,
      shields: 0, regenPct: 0, unslowable: false, splits: 0, armorColor: '#7c7265',
    },
    tank: {
      id: 'tank', name: 'Големы', badge: '−35% физ.', pillCls: 'shield',
      weight: 1, hpMul: 1.45, spd: 26, count: 8, bountyMul: 1.35, physResist: 0.35,
      shields: 0, regenPct: 0, unslowable: false, splits: 0, armorColor: '#6e665b',
    },
    shielded: {
      id: 'shielded', name: 'Щитовики', badge: '4 щита', pillCls: 'shield',
      weight: 1, hpMul: 0.85, spd: 34, count: 9, bountyMul: 1.25, physResist: 0,
      shields: 4, regenPct: 0, unslowable: false, splits: 0, armorColor: '#4f6f94',
    },
    regen: {
      id: 'regen', name: 'Жрецы', badge: 'Реген', pillCls: 'regen',
      weight: 1, hpMul: 1.15, spd: 33, count: 9, bountyMul: 1.25, physResist: 0,
      shields: 0, regenPct: 0.025, unslowable: false, splits: 0, armorColor: '#2e8564',
    },
    unstoppable: {
      id: 'unstoppable', name: 'Берсерки', badge: 'Без льда', pillCls: 'unslow',
      weight: 1, hpMul: 1.10, spd: 42, count: 9, bountyMul: 1.25, physResist: 0,
      shields: 0, regenPct: 0, unslowable: true, splits: 0, armorColor: '#c85a26',
    },
    matryoshka: {
      id: 'matryoshka', name: 'Чернокн.', badge: 'Делятся', pillCls: 'smoke',
      weight: 1, hpMul: 1.05, spd: 32, count: 7, bountyMul: 1.3, physResist: 0,
      shields: 0, regenPct: 0, unslowable: false, splits: 2, armorColor: '#7238ba',
    },
    boss: {
      id: 'boss', name: 'Тролль-вожак', badge: 'Лимит ×10', pillCls: 'boss',
      weight: 10, hpMul: 7.5, spd: 22, count: 1, bountyMul: 8.0, physResist: 0.15,
      shields: 0, regenPct: 0.008, unslowable: false, splits: 0, armorColor: '#4c7a38',
    },
    goblin: {
      id: 'goblin', name: 'Зол. гоблин', badge: 'Бонус +g', pillCls: 'haste',
      weight: 0, hpMul: 0.9, spd: 52, count: 1, bountyMul: 4.5, physResist: 0,
      shields: 0, regenPct: 0, unslowable: false, splits: 0, maxLaps: 2, armorColor: '#e6b422',
    },
  };

  const WAVE_BAG = ['swarm', 'sprinter', 'tank', 'shielded', 'regen', 'unstoppable', 'matryoshka', 'normal'];

  return {
    LOGICAL_W,
    LOGICAL_H,
    MAPS,
    RULES,
    TOWERS,
    TOWER_ORDER,
    CREEPS,
    WAVE_BAG,
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BAL;
}
