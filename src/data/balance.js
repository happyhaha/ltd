// Баланс игры: 2 карты («Общий круг» и «Восьмёрка»), 30 волн + Овертайм, 3 сложности,
// 5 башен × 3 ветки с капом статов (Ур.5 и бюджет 6 очков), уникальные боссы и 12 реликвий.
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

  const DIFFICULTIES = {
    normal: {
      id: 'normal',
      name: 'Обычный',
      short: 'Обычн.',
      desc: 'Базовый баланс на 30 волн',
      hpMul: 1.0,
      spdMul: 1.0,
      goldMul: 1.0,
      startGoldBonus: 0,
    },
    hard: {
      id: 'hard',
      name: 'Сложный',
      short: 'Сложн.',
      desc: '+38% HP врагов, +9% скорость',
      hpMul: 1.38,
      spdMul: 1.09,
      goldMul: 0.94,
      startGoldBonus: 0,
    },
    nightmare: {
      id: 'nightmare',
      name: 'Кошмар',
      short: 'Кошмар',
      desc: '+78% HP врагов, +15% скорость',
      hpMul: 1.78,
      spdMul: 1.15,
      goldMul: 0.88,
      startGoldBonus: 20,
    },
  };

  const DIFFICULTY_ORDER = ['normal', 'hard', 'nightmare'];

  const RULES = {
    MAX_CAMPAIGN_WAVE: 30,
    START_GOLD: 130,
    CREEP_LIMIT: 80,
    SHARE_AMOUNT: 50,
    SELL_RATIO: 0.85,
    WAVE_INTERVAL: 22,
    GRACE_TIME: 5,
    SPAWN_INTERVAL: 0.62,
    GOLD_GOBLIN_EVERY: 4,
    TIER_UPGRADE_COST_MUL: [0, 0.75, 1.15], // tier 1->2, tier 2->3
    BRANCH_COST_MUL: 1.55,
    TIER_DMG_MUL: [1, 1.40, 1.90],
    TIER_SPD_MUL: [1, 1.12, 1.26],
    MAX_STAT_LV: 5,       // каждый стат ветки качается от Ур.1 до Ур.5 (4 апгрейда)
    MAX_TOWER_POINTS: 6,  // максимум 6 очков прокачки на одну башню (выбор специализации!)
    STAT_BASE_COST: 40,
    STAT_COST_MULS: [1, 1.65, 2.55, 3.8], // множитель цены для Ур.1->2, 2->3, 3->4, 4->5
    AWAKEN_BASE_COST: 1800, // Скипетр Аганима: 1800 -> 2200 -> 2600 -> 3000...
    AWAKEN_STEP_COST: 400,
    ANTI_HEAL_MUL: 0.25,  // огонь, кислота и яд режут реген на 75%
    MIN_PHYS_RESIST: -0.45, // отрицательная броня усиливает физ. урон до +45%
    RELIC_WAVES: [5, 10, 15, 20, 25],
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
      range: 100,
      dmg: 22,
      cd: 0.94,
      branches: [
        {
          id: 'pa_crit',
          name: 'Удар милосердия',
          short: 'Удар милосердия',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Сокрушительный крит и добивание боссов',
          aghanim: '+45% урона; криты бьют сквозь броню и сносят +4.5% HP боссов',
          base: { critChance: 0.20, critMul: 2.8 },
          stats: [
            { key: 'chance', label: 'Шанс крита', delta: '+10%', baseCost: 42 },
            { key: 'mul', label: 'Сила крита', delta: '+65%', baseCost: 42 },
            { key: 'boss', label: 'Урон / Казнь', delta: '+24 / +12%', baseCost: 40 },
          ],
        },
        {
          id: 'troll',
          name: 'Пыл битвы',
          short: 'Пыл битвы',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Разгон скорости по цели и сбивание щитов',
          aghanim: '+40% урона, стрельба по 2 целям и разгон не сбрасывается',
          base: { fervorStep: 0.16, fervorCap: 1.6 },
          stats: [
            { key: 'step', label: 'Разгон', delta: '+8%', baseCost: 38 },
            { key: 'cap', label: 'Лимит ск.', delta: '+65%', baseCost: 42 },
            { key: 'dmg', label: 'Атака', delta: '+12', baseCost: 38 },
          ],
        },
        {
          id: 'medusa',
          name: 'Раздельный выстрел',
          short: 'Разд. выстрел',
          ring: '#c084fc',
          hi: '#f3e8ff',
          desc: 'Веер болтов сразу по нескольким целям',
          aghanim: '+2 цели, +35% урона и рикошет каждой стрелы в соседа',
          base: { targets: 3, splitMul: 0.64 },
          stats: [
            { key: 'targets', label: 'Цели', delta: '+1', baseCost: 46 },
            { key: 'mul', label: 'Урон стрел', delta: '+14%', baseCost: 42 },
            { key: 'dmg', label: 'Сила болта', delta: '+16', baseCost: 38 },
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
      range: 96,
      dmg: 28,
      cd: 1.72,
      splashR: 26,
      branches: [
        {
          id: 'macropyre',
          name: 'Макропир',
          short: 'Макропир',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Полоса огня: жжёт толпу и режет реген −75%',
          aghanim: 'Огонь шире и мощнее ×1.65; горящие получают +20% урона',
          base: { zoneDps: 28, zoneDur: 3.2, zoneR: 28 },
          stats: [
            { key: 'dps', label: 'Урон/сек', delta: '+22', baseCost: 40 },
            { key: 'dur', label: 'Длит. огня', delta: '+0.8с', baseCost: 36 },
            { key: 'cd', label: 'Перезарядка', delta: '−12%', baseCost: 44 },
          ],
        },
        {
          id: 'calldown',
          name: 'Авиаудар',
          short: 'Авиаудар',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Мощный обстрел по широкой зоне',
          aghanim: 'Двойной залп (+50% урона) и замедление 35% в зоне взрыва',
          base: { splashR: 38, dmgBonus: 28 },
          stats: [
            { key: 'radius', label: 'Радиус', delta: '+5', baseCost: 36 },
            { key: 'dmg', label: 'Урон залпа', delta: '+34', baseCost: 42 },
            { key: 'cd', label: 'Перезарядка', delta: '−12%', baseCost: 44 },
          ],
        },
        {
          id: 'acidspray',
          name: 'Кислотный туман',
          short: 'Кислот. туман',
          ring: '#8be838',
          hi: '#e8ffc2',
          desc: 'Срезает броню в минус (до −45%) и режет реген',
          aghanim: 'Срез брони до −65%, урон ×1.7 и +30% золота за убитых в луже',
          base: { zoneDps: 18, zoneDur: 3.8, zoneR: 32, armorShred: 0.25 },
          stats: [
            { key: 'shred', label: 'Срез брони', delta: '+12%', baseCost: 42 },
            { key: 'dps', label: 'Едкость', delta: '+16/с +3р', baseCost: 38 },
            { key: 'dur', label: 'Длит. лужи', delta: '+0.9с', baseCost: 36 },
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
      range: 96,
      dmg: 26,
      cd: 1.24,
      branches: [
        {
          id: 'zeus',
          name: 'Цепная молния',
          short: 'Цепная молния',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Цепь молний прыгает по всей толпе',
          aghanim: '+4 отскока, +40% урона; каждый 3-й залп — ульт по 5 врагам (+3% HP)',
          base: { bounces: 4, bounceR: 54 },
          stats: [
            { key: 'bounces', label: 'Отскоки', delta: '+1', baseCost: 44 },
            { key: 'dmg', label: 'Урон молнии', delta: '+22', baseCost: 40 },
            { key: 'cd', label: 'Перезарядка', delta: '−12%', baseCost: 44 },
          ],
        },
        {
          id: 'lina',
          name: 'Клинок Лагуны',
          short: 'Клинок Лагуны',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Удар по самому жирному + ожог % текущего HP',
          aghanim: '+55% урона, +3% ожога HP; добивание сбрасывает КД на 55%',
          base: { nukeMul: 3.6, cd: 2.7, hpPct: 0.025 },
          stats: [
            { key: 'dmg', label: 'Урон разряда', delta: '+80', baseCost: 42 },
            { key: 'cd', label: 'Перезарядка', delta: '−12%', baseCost: 44 },
            { key: 'hpPct', label: 'Ожог HP', delta: '+1.5% HP', baseCost: 46 },
          ],
        },
        {
          id: 'sandking',
          name: 'Едкий финал',
          short: 'Едкий финал',
          ring: '#96f23d',
          hi: '#eaffcc',
          desc: 'Яд режет реген; смерть взрывает соседей (% HP)',
          aghanim: 'Урон ×1.6 и взрыв перекидывает яд на всех задетых (цепная реакция)',
          base: { poisonDur: 4.0, explodeDmg: 48, explodeR: 34 },
          stats: [
            { key: 'explode', label: 'Взрыв', delta: '+36 / +3% HP', baseCost: 42 },
            { key: 'radius', label: 'Радиус', delta: '+5', baseCost: 36 },
            { key: 'dur', label: 'Яд/с + длит.', delta: '+10/с +1с', baseCost: 38 },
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
      range: 94,
      dmg: 12,
      cd: 1.32,
      slowPct: 0.28,
      slowDur: 2.2,
      branches: [
        {
          id: 'lion',
          name: 'Земляной шип',
          short: 'Земляной шип',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Подкоп по зоне + замедление (без вечного стана)',
          aghanim: 'Урон ×2, радиус +16; задетые враги получают +30% урона',
          base: { stunDur: 0.75, slowPct: 0.36, slowDur: 2.2, spikeR: 36, cd: 4.2 },
          stats: [
            { key: 'stun', label: 'Урон + стан', delta: '+40 / +0.14с', baseCost: 40 },
            { key: 'cd', label: 'КД + замедл.', delta: '−8% / +6%', baseCost: 42 },
            { key: 'radius', label: 'Радиус + урон', delta: '+6 / +28', baseCost: 38 },
          ],
        },
        {
          id: 'cm_nova',
          name: 'Кристальная нова',
          short: 'Крист. нова',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Ледяной взрыв сильно тормозит всю зону',
          aghanim: 'Урон ×2, радиус +18; враги во льду получают +28% урона',
          base: { slowPct: 0.42, slowDur: 2.8, novaR: 40 },
          stats: [
            { key: 'slow', label: 'Замедление', delta: '+7%', baseCost: 40 },
            { key: 'dur', label: 'Длит. + урон', delta: '+0.7с / +14', baseCost: 36 },
            { key: 'cd', label: 'Перезарядка', delta: '−12%', baseCost: 42 },
          ],
        },
        {
          id: 'enigma',
          name: 'Чёрная дыра',
          short: 'Чёрная дыра',
          ring: '#c084fc',
          hi: '#f3e8ff',
          desc: 'Стягивает толпу в точку и наносит маг. урон',
          aghanim: 'Урон ×2.2, жжёт 2.5% макс. HP/с и вешает +25% уязвимости',
          base: { vortexDur: 1.35, vortexR: 40, vortexDps: 26, cd: 6.4 },
          stats: [
            { key: 'dur', label: 'Урон + стяжка', delta: '+20/с +0.15с', baseCost: 44 },
            { key: 'radius', label: 'Радиус', delta: '+6', baseCost: 38 },
            { key: 'cd', label: 'КД + урон', delta: '−6% / +14/с', baseCost: 44 },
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
      auraR: 54,
      baseDmgAura: [0.12, 0.20, 0.28],
      baseSpdAura: [0.10, 0.16, 0.24],
      branches: [
        {
          id: 'beast',
          name: 'Внутренний зверь',
          short: 'Внутр. зверь',
          ring: '#5ad1ff',
          hi: '#d6f6ff',
          desc: 'Ускоряет стрельбу соседних башен',
          aghanim: 'Радиус ауры ×1.45, бонусы скорости и урона сильнее в 1.55×',
          base: { spdAura: 0.32, dmgAura: 0.12 },
          stats: [
            { key: 'spd', label: 'Скорость', delta: '+11%', baseCost: 42 },
            { key: 'radius', label: 'Радиус', delta: '+7', baseCost: 36 },
            { key: 'dmg', label: 'Бонус урона', delta: '+8%', baseCost: 38 },
          ],
        },
        {
          id: 'venge',
          name: 'Аура мести',
          short: 'Аура мести',
          ring: '#f0bd2e',
          hi: '#fff3a8',
          desc: 'Сильнее бьют и чаще критуют соседи',
          aghanim: 'Радиус ×1.45, бонусы ×1.55 и +35% к силе крита соседей',
          base: { dmgAura: 0.36, critAura: 0.08 },
          stats: [
            { key: 'dmg', label: 'Урон ауры', delta: '+14%', baseCost: 42 },
            { key: 'radius', label: 'Радиус', delta: '+7', baseCost: 36 },
            { key: 'crit', label: 'Шанс крита', delta: '+4%', baseCost: 42 },
          ],
        },
        {
          id: 'octarine',
          name: 'Октарин',
          short: 'Октарин',
          ring: '#c084fc',
          hi: '#f3e8ff',
          desc: 'Сокращает КД спеллов и слегка повышает дальность',
          aghanim: 'Радиус ×1.45, макс. КД −62% и +30% к урону соседей',
          base: { cdrAura: 0.20, rangeAura: 0.10 },
          stats: [
            { key: 'cdr', label: 'Сниж. КД', delta: '+8%', baseCost: 44 },
            { key: 'radius', label: 'Радиус', delta: '+7', baseCost: 36 },
            { key: 'range', label: 'Дальность', delta: '+5%', baseCost: 36 },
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
      id: 'swarm', name: 'Стая', badge: 'Рой ×20', pillCls: 'crowd',
      weight: 1, hpMul: 0.38, spd: 40, count: 20, bountyMul: 0.48, physResist: 0,
      shields: 0, regenPct: 0, unslowable: false, splits: 0, armorColor: '#59a628',
    },
    sprinter: {
      id: 'sprinter', name: 'Волки', badge: 'Быстрые', pillCls: 'fast',
      weight: 1, hpMul: 0.74, spd: 58, count: 10, bountyMul: 1.05, physResist: 0,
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
      shields: 0, regenPct: 0.022, unslowable: false, splits: 0, armorColor: '#2e8564',
    },
    unstoppable: {
      id: 'unstoppable', name: 'Берсерки', badge: 'Без льда', pillCls: 'unslow',
      weight: 1, hpMul: 1.10, spd: 42, count: 9, bountyMul: 1.25, physResist: 0,
      shields: 0, regenPct: 0, unslowable: true, splits: 0, armorColor: '#c85a26',
    },
    matryoshka: {
      id: 'matryoshka', name: 'Чернокн.', badge: 'Делятся', pillCls: 'smoke',
      weight: 1, hpMul: 1.05, spd: 32, count: 7, bountyMul: 1.30, physResist: 0,
      shields: 0, regenPct: 0, unslowable: false, splits: 2, armorColor: '#7238ba',
    },
    miniboss: {
      id: 'miniboss', name: 'Вожак', badge: 'Мини-босс · Реликвия', pillCls: 'boss',
      isBoss: true, weight: 6, hpMul: 5.8, spd: 25, count: 1, bountyMul: 6.5, physResist: 0.15,
      shields: 3, regenPct: 0.003, unslowable: false, splits: 0, armorColor: '#9c6b1c',
    },
    boss_colossus: {
      id: 'boss_colossus', name: 'Колосс', badge: 'Босс В.10 · Броня + Щиты', pillCls: 'boss',
      isBoss: true, weight: 10, hpMul: 8.8, spd: 21, count: 1, bountyMul: 11.0, physResist: 0.35,
      shields: 8, regenPct: 0, unslowable: false, splits: 0, armorColor: '#787064',
    },
    boss_brood: {
      id: 'boss_brood', name: 'Матка роя', badge: 'Босс В.20 · Призыв + Реген', pillCls: 'boss',
      isBoss: true, weight: 12, hpMul: 9.8, spd: 23, count: 1, bountyMul: 13.0, physResist: 0.10,
      shields: 0, regenPct: 0.0045, summonEvery: 5.5, summonCount: 3, unslowable: false, splits: 0, armorColor: '#7a2c9e',
    },
    boss_titan: {
      id: 'boss_titan', name: 'Титан', badge: 'ФИНАЛ В.30 · Ярость на 50%', pillCls: 'boss',
      isBoss: true, weight: 15, hpMul: 12.5, spd: 22, count: 1, bountyMul: 18.0, physResist: 0.22,
      shields: 10, regenPct: 0.0035, enrageAt: 0.50, unslowable: false, splits: 0, armorColor: '#b83227',
    },
    boss: {
      id: 'boss', name: 'Тролль-вожак', badge: 'Босс Овертайма', pillCls: 'boss',
      isBoss: true, weight: 10, hpMul: 8.5, spd: 23, count: 1, bountyMul: 9.5, physResist: 0.18,
      shields: 4, regenPct: 0.0035, unslowable: false, splits: 0, armorColor: '#4c7a38',
    },
    goblin: {
      id: 'goblin', name: 'Зол. гоблин', badge: 'Бонус +g', pillCls: 'haste',
      weight: 0, hpMul: 0.85, spd: 52, count: 1, bountyMul: 4.8, physResist: 0,
      shields: 0, regenPct: 0, unslowable: false, splits: 0, maxLaps: 2, armorColor: '#e6b422',
    },
  };

  // Реликвии (выбор 1 из 3 после мини-боссов и боссов на волнах 5, 10, 15, 20, 25)
  const RELICS = [
    {
      id: 'crit_splash',
      name: 'Осколочный крит',
      short: 'Крит-сплэш',
      desc: 'Криты наносят 35% урона всем врагам в радиусе 32',
    },
    {
      id: 'frost_vuln',
      name: 'Хрупкий лёд',
      short: 'Хрупкий лёд',
      desc: 'Замедленные и оглушённые враги получают +22% урона',
    },
    {
      id: 'arcane_burn',
      name: 'Тайный ожог',
      short: 'Тайный ожог',
      desc: 'Магические попадания сжигают +1.2% текущего HP цели',
    },
    {
      id: 'free_sell',
      name: 'Гибкая тактика',
      short: 'Продажа 100%',
      desc: 'Продажа любой башни возвращает 100% вложенного золота',
    },
    {
      id: 'greed_gold',
      name: 'Алчность',
      short: '+25% золота',
      desc: '+25% золота за убийства, но враги на 10% быстрее',
    },
    {
      id: 'boss_slayer',
      name: 'Охотник на титанов',
      short: '+30% по боссам',
      desc: 'Все башни наносят +30% урона по боссам и мини-боссам',
    },
    {
      id: 'aura_reach',
      name: 'Резонанс аур',
      short: 'Ауры +25%',
      desc: 'Радиус всех аур +25% и их бонусы сильнее на 20%',
    },
    {
      id: 'dot_master',
      name: 'Едкое пламя',
      short: 'Зоны +45%',
      desc: 'Урон огня, кислоты, яда и воронки увеличен на 45%',
    },
    {
      id: 'shield_breaker',
      name: 'Пробой щитов',
      short: '−2 щита / броня',
      desc: 'Атаки снимают 2 щита за удар и пробивают 15% физ. брони',
    },
    {
      id: 'cheap_evolve',
      name: 'Дешёвая эволюция',
      short: 'Апгрейд −25%',
      desc: 'Улучшение тиров и выбор ветки стоят на 25% дешевле',
    },
    {
      id: 'swift_hands',
      name: 'Боевой темп',
      short: '+15% скорость',
      desc: 'Все башни атакуют на 15% быстрее (с учётом лимита КД)',
    },
    {
      id: 'gold_interest',
      name: 'Военная казна',
      short: '+12% казна',
      desc: 'В начале каждой волны +12% к текущему золоту (до +120g)',
    },
  ];

  const RELIC_MAP = {};
  for (const r of RELICS) RELIC_MAP[r.id] = r;

  // Ступенчатое раскрытие типов врагов по этапам кампании
  const WAVE_TIERS = {
    t1: ['swarm', 'sprinter', 'normal'],
    t2: ['tank', 'shielded', 'swarm', 'sprinter'],
    t3: ['regen', 'unstoppable', 'tank', 'shielded'],
    t4: ['matryoshka', 'unstoppable', 'regen', 'tank'],
    combo1: [
      ['tank', 'regen'],
      ['shielded', 'sprinter'],
      ['matryoshka', 'unstoppable'],
      ['swarm', 'tank'],
    ],
    combo2: [
      ['tank', 'shielded'],
      ['regen', 'unstoppable'],
      ['matryoshka', 'regen'],
      ['sprinter', 'unstoppable'],
    ],
  };

  const WAVE_BAG = ['swarm', 'sprinter', 'tank', 'shielded', 'regen', 'unstoppable', 'matryoshka', 'normal'];

  return {
    LOGICAL_W,
    LOGICAL_H,
    MAPS,
    DIFFICULTIES,
    DIFFICULTY_ORDER,
    RULES,
    TOWERS,
    TOWER_ORDER,
    CREEPS,
    RELICS,
    RELIC_MAP,
    WAVE_TIERS,
    WAVE_BAG,
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BAL;
}
