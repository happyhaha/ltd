// Данные баланса «Заставы · Мастерской»:
// 3 простых типа брони × 5 понятных типов атаки, 12 башен (6 тиров × 2) с жизненными комбо,
// 4 особые клетки карты, 3 готовых набора + режим «Пророк», враги, 21 волна, наёмники, База.
// Работает и в браузере (глобальный Balance), и в Node (module.exports).
const Balance = (function () {
  'use strict';

  // ---------------------------------------------------------------- типы брони и атаки
  const ARMOR = {
    light: { name: 'Обычные', short: 'обычн.', color: '#5fa83a' },
    armor: { name: 'В броне', short: 'броня',  color: '#7c8a99' },
    heavy: { name: 'Техника', short: 'техника', color: '#5e564d' },
  };
  const ATTACK = {
    bullet: { name: 'Пули',    color: '#4caf50', vs: { light: 1.25, armor: 0.65, heavy: 0.80 } },
    fire:   { name: 'Огонь',   color: '#e86a24', vs: { light: 1.25, armor: 1.00, heavy: 0.85 } },
    shock:  { name: 'Ток',     color: '#38a8e8', vs: { light: 1.00, armor: 1.20, heavy: 1.00 } },
    blast:  { name: 'Взрыв',   color: '#d0452e', vs: { light: 1.00, armor: 1.35, heavy: 1.40 } },
    acid:   { name: 'Кислота', color: '#78c432', vs: { light: 0.90, armor: 1.40, heavy: 1.30 } },
  };

  // ---------------------------------------------------------------- 4 особые клетки карты
  const TILES = {
    high:  { name: 'Высотка', icon: '▲', color: '#4aa3f0', what: '+25% к дальности', rangeMul: 1.25, auraAdd: 0.4 },
    power: { name: 'Склад',   icon: '★', color: '#e88235', what: '+25% к урону', dmgMul: 1.25 },
    plug:  { name: 'Розетка', icon: '⚡', color: '#e8bd28', what: '+25% к скорости стрельбы', speedMul: 1.25 },
    gold:  { name: 'Касса',   icon: '$', color: '#45b85c', what: '+25% золота за убийства', goldMul: 1.25 },
  };

  // ---------------------------------------------------------------- 6 тиров × 2 башни
  const TIERS = [
    ['mg', 'water'],
    ['glue', 'oil'],
    ['flame', 'shock'],
    ['acid', 'bank'],
    ['sniper', 'bomb'],
    ['spot', 'gen'],
  ];

  // ---------------------------------------------------------------- готовые наборы (помимо «Пророка»)
  const KITS = {
    furnace: {
      name: 'Печка',
      desc: 'Масло + Огнемёт + Клей + Бомбомёт',
      palette: ['mg', 'oil', 'flame', 'acid', 'bomb', 'gen'],
    },
    electric: {
      name: 'Электрик',
      desc: 'Водомёт + Шокер + Прожектор + Снайпер',
      palette: ['water', 'glue', 'shock', 'bank', 'sniper', 'spot'],
    },
    shredder: {
      name: 'Бронебой',
      desc: 'Кислота + Пулемёт + Копилка + Генератор',
      palette: ['mg', 'glue', 'shock', 'acid', 'sniper', 'gen'],
    },
  };

  // ---------------------------------------------------------------- физические комбо (для подсказок и справки)
  const COMBOS = [
    ['oil',   'flame',  'Масло + Огонь: ×2 урон'],
    ['water', 'shock',  'Вода + Ток: ×2 урон и +2 отскока'],
    ['acid',  'mg',     'Кислота + Пули: снимает штраф брони'],
    ['glue',  'bomb',   'Клей + Бомба: сбивает в кучу под взрыв'],
    ['spot',  'sniper', 'Прожектор + Снайпер: до +80% по цели'],
  ];

  // ---------------------------------------------------------------- баланс (12 башен, 2 уровня: base → a или b)
  const BAL = {
    street: { length: 10, rows: 2, road: 1 },
    dt: 0.05,
    rerollsMax: 2,
    shops: {
      mg: {
        tier: 1, name: 'Пулемёт', atk: 'bullet', cost: 35, cd: 0.25, projKind: 'bullet',
        role: 'быстро строчит по одной цели',
        comboHint: 'Кислота снимает штраф по броне',
        base: { rate: 4.4, range: 2.9 },
        ups: {
          a: { name: 'Спаренный',      cost: 50, rate: 8.2, range: 3.1, cd: 0.18, what: 'вдвое быстрее строчит' },
          b: { name: 'Крупный калибр', cost: 55, rate: 7.6, range: 3.5, crit: { every: 4, mult: 2.2 }, what: 'дальше бьёт, каждый 4-й выстрел ×2.2' },
        },
      },
      water: {
        tier: 1, name: 'Водомёт', atk: 'bullet', cost: 35, cd: 0.55, projKind: 'water',
        role: 'мочит врагов (+усиление для Тока)',
        comboHint: 'Вода + Ток: ×2 урон и +2 отскока',
        base: { rate: 3.0, range: 3.0, splash: { r: 0.7, k: 0.6 }, wet: { dur: 4.0, slow: 0.85 } },
        ups: {
          a: { name: 'Брандспойт', cost: 45, rate: 5.2, range: 3.3, splash: { r: 1.0, k: 0.75 }, wet: { dur: 4.5, slow: 0.82 }, kb: { every: 2.5, dist: 0.55 }, what: 'шире струя и отбрасывает врагов' },
          b: { name: 'Ливень',     cost: 50, rate: 4.6, range: 2.7, aoe: true, wet: { dur: 5.0, slow: 0.82 }, what: 'мочит всех вокруг без остановки' },
        },
      },
      glue: {
        tier: 2, name: 'Клей', atk: 'acid', cost: 55, cd: 0.75, projKind: 'glue',
        role: 'тормозит и сбивает в кучу',
        comboHint: 'Клей + Бомба/Огнемёт: кучный взрыв',
        base: { rate: 1.8, range: 2.7, splash: { r: 0.85, k: 0.7 }, slow: 0.55, slowDur: 3.0 },
        ups: {
          a: { name: 'Суперклей',   cost: 55, rate: 2.8, range: 2.9, splash: { r: 0.9, k: 0.7 }, slow: 0.38, slowDur: 3.5, brittle: 0.20, what: 'почти клеит к месту, +20% урона по цели' },
          b: { name: 'Липкая лужа', cost: 60, rate: 2.6, range: 2.6, aoe: true, slow: 0.58, slowDur: 2.5, what: 'клеит всех в радиусе сразу' },
        },
      },
      oil: {
        tier: 2, name: 'Масло', atk: 'fire', cost: 55, cd: 0.75, projKind: 'oil',
        role: 'обливает маслом (+усиление Огня)',
        comboHint: 'Масло + Огонь: ×2 урон',
        base: { rate: 2.4, range: 2.9, splash: { r: 0.9, k: 0.65 }, oil: { dur: 5.0, slow: 0.86 } },
        ups: {
          a: { name: 'Разлив',        cost: 55, rate: 4.0, range: 3.2, splash: { r: 1.35, k: 0.75 }, oil: { dur: 6.0, slow: 0.82 }, what: 'огромная лужа масла надолго' },
          b: { name: 'Горючая смесь', cost: 60, rate: 4.2, range: 3.0, splash: { r: 1.0, k: 0.75 }, oil: { dur: 5.5, slow: 0.85, explodePct: 0.25, explodeR: 1.1 }, what: 'промасленные взрываются при гибели' },
        },
      },
      flame: {
        tier: 3, name: 'Огнемёт', atk: 'fire', cost: 80, cd: 0.50, projKind: 'flame',
        role: 'жжёт всех вокруг, по маслу ×2',
        comboHint: 'Масло + Огонь: ×2 урон и горение',
        base: { rate: 4.8, range: 2.2, aoe: true, burn: { dps: 2.2, t: 3.0 } },
        ups: {
          a: { name: 'Напалм',       cost: 75, rate: 7.2, range: 2.5, aoe: true, burn: { dps: 5.0, t: 4.0 }, what: 'сильный долгий поджог' },
          b: { name: 'Газовая печь', cost: 80, rate: 7.8, range: 2.6, aoe: true, burn: { dps: 2.8, t: 3.0 }, crowdBonus: 0.12, what: '+12% урона за каждого лишнего врага' },
        },
      },
      shock: {
        tier: 3, name: 'Шокер', atk: 'shock', cost: 80, cd: 0.65, projKind: 'shock',
        role: 'цепная молния, по мокрым ×2',
        comboHint: 'Вода + Ток: ×2 урон и +2 отскока',
        base: { rate: 6.4, range: 3.0, chain: { n: 3, r: 1.7, k: 0.85 } },
        ups: {
          a: { name: 'Катушка Теслы',  cost: 75, rate: 10.2, range: 3.3, chain: { n: 5, r: 2.0, k: 0.90 }, what: 'бьёт сразу по 5 целям' },
          b: { name: 'Высоковольтный', cost: 80, rate: 9.8,  range: 3.1, chain: { n: 3, r: 1.8, k: 0.85 }, stun: 0.35, what: 'оглушает врагов на 0.35 с' },
        },
      },
      acid: {
        tier: 4, name: 'Кислота', atk: 'acid', cost: 115, cd: 0.70, projKind: 'acid',
        role: 'разъедает броню навсегда',
        comboHint: 'Кислота + Пули: пробивает броню',
        base: { rate: 5.8, range: 3.0, splash: { r: 0.75, k: 0.75 }, corrode: 0.35, poison: { dps: 2.5, t: 3.0 } },
        ups: {
          a: { name: 'Чан кислоты', cost: 90, rate: 8.8,  range: 3.2, splash: { r: 1.25, k: 0.85 }, corrode: 0.5, poison: { dps: 3.2, t: 3.5 }, what: 'разъедает броню большой группе' },
          b: { name: 'Концентрат',  cost: 95, rate: 10.5, range: 3.2, splash: { r: 0.8, k: 0.75 }, corrode: 0.5, poison: { dps: 6.5, t: 4.0, spreadR: 1.5 }, what: 'сильный яд, перескакивает после смерти' },
        },
      },
      bank: {
        tier: 4, name: 'Копилка', atk: 'bullet', cost: 115, cd: 0.55, projKind: 'coin',
        role: 'добивает слабых (+50% золота)',
        comboHint: 'Клетка «Касса» ещё сильнее разгоняет доход',
        base: { rate: 6.4, range: 3.6, targetLowHp: true, killGoldMul: 0.50 },
        ups: {
          a: { name: 'Коллектор', cost: 85, rate: 10.6, range: 4.0, targetLowHp: true, killGoldMul: 0.70, execute: { below: 0.45, mult: 1.8 }, what: '+70% золота и казнь раненых (<45%)' },
          b: { name: 'Сейф',      cost: 90, rate: 8.4,  range: 3.6, targetLowHp: true, killGoldMul: 0.60, waveGold: 5, what: '+60% за добивание и +5 золота за волну' },
        },
      },
      sniper: {
        tier: 5, name: 'Снайпер', atk: 'blast', cost: 155, cd: 1.10, projKind: 'sniper',
        role: 'огромный урон по одной цели',
        comboHint: 'Прожектор + Снайпер: до +80% по цели',
        base: { rate: 12.5, range: 4.5, crit: { every: 3, mult: 2.0 }, execute: { below: 0.35, mult: 1.5 } },
        ups: {
          a: { name: 'Бронебойка',      cost: 115, rate: 21.5, range: 5.0, crit: { every: 2, mult: 2.2 }, execute: { below: 0.35, mult: 1.5 }, pierceShield: true, what: 'крит через раз и игнорирует щиты' },
          b: { name: 'Лазерный прицел', cost: 120, rate: 18.0, range: 4.8, rampMax: 2.4, rampStep: 0.35, what: 'разгон урона до ×2.4 по одной цели' },
        },
      },
      bomb: {
        tier: 5, name: 'Бомбомёт', atk: 'blast', cost: 155, cd: 1.15, projKind: 'bomb',
        role: 'мощный взрыв по площади',
        comboHint: 'Клей + Бомба: накрывает всю толпу',
        base: { rate: 9.0, range: 3.4, splash: { r: 1.15, k: 0.90 } },
        ups: {
          a: { name: 'Кассетная', cost: 115, rate: 14.5, range: 3.8, splash: { r: 1.55, k: 0.92 }, burn: { dps: 3.2, t: 3.0 }, burnAll: true, what: 'огромный взрыв и поджигает всех' },
          b: { name: 'Фугас',     cost: 120, rate: 16.5, range: 3.6, splash: { r: 1.25, k: 0.90 }, stun: 0.45, what: 'мощный удар и оглушение на 0.45 с' },
        },
      },
      spot: {
        tier: 6, name: 'Прожектор', atk: null, cost: 210, cd: 0.25, projKind: null,
        role: 'светит цель (+45..80% урона)',
        comboHint: 'Прожектор + Снайпер: стирает боссов',
        base: { rate: 0, range: 3.8, spotlight: { maxTargets: 1, amp: 0.45, soloAmp: 0.80, soloR: 1.1 } },
        ups: {
          a: { name: 'Двойной луч', cost: 130, rate: 0, range: 4.4, spotlight: { maxTargets: 2, amp: 0.55, soloAmp: 0.85, soloR: 1.1 }, what: 'подсвечивает сразу 2 цели' },
          b: { name: 'Ослепление',  cost: 135, rate: 0, range: 4.0, spotlight: { maxTargets: 1, amp: 0.65, soloAmp: 1.00, soloR: 1.2, slow: 0.65 }, what: 'замедляет и до +100% по одиночке' },
        },
      },
      gen: {
        tier: 6, name: 'Генератор', atk: null, cost: 210, cd: 0, projKind: null,
        role: 'ускоряет и усиливает соседей',
        comboHint: 'Ставьте в центр плотной связки башен',
        base: { rate: 0, range: 0, aura: { r: 1.8, speed: 0.45, dmg: 0.30 } },
        ups: {
          a: { name: 'Турбина', cost: 130, rate: 0, range: 0, aura: { r: 2.0, speed: 0.80, dmg: 0.35 }, what: '+80% скорости стрельбы соседям' },
          b: { name: 'Реактор', cost: 135, rate: 0, range: 0, aura: { r: 2.0, speed: 0.35, dmg: 0.75, trueDmg: true }, what: '+75% урона без штрафа брони' },
        },
      },
    },

    // desire = здоровье, wallet = награда; serve/drain/penalty — атака на Базу
    buyers: {
      // 6 врагов волн + осколок деления
      grunt:    { name: 'Боец',     plural: 'бойцов',     armor: 'light', desire: 3.2,  speed: 1.05, wallet: 1.3,  serve: 0.85, drain: 0.42, penalty: 2 },
      runner:   { name: 'Бегун',    plural: 'бегунов',    armor: 'light', desire: 3.0,  speed: 1.48, wallet: 1.5,  serve: 0.8,  drain: 0.45, penalty: 2, ability: 'быстрый' },
      splitter: { name: 'Матрёшка', plural: 'матрёшек',   armor: 'light', desire: 6.2,  speed: 0.90, wallet: 2.8,  serve: 1.15, drain: 0.60, penalty: 3, split: { count: 2, hpPct: 0.35 }, ability: 'делится на 2' },
      mini:     { name: 'Осколок',  plural: 'осколков',   armor: 'light', mercOnly: true, desire: 2.2, speed: 1.30, wallet: 0, serve: 0.55, drain: 0.30, penalty: 1 },
      armored:  { name: 'Броневик', plural: 'броневиков', armor: 'armor', desire: 7.4,  speed: 0.80, wallet: 3.0,  serve: 1.30, drain: 0.75, penalty: 3 },
      medic:    { name: 'Медик',    plural: 'медиков',    armor: 'light', desire: 8.8,  speed: 0.84, wallet: 5.5,  serve: 2.0,  drain: 1.1,  penalty: 5, heal: { r: 1.4, hps: 0.95 }, ability: 'лечит рядом' },
      tank:     { name: 'Босс-танк', plural: 'танков',    armor: 'heavy', desire: 22.0, speed: 0.50, wallet: 42.0, serve: 5.2,  drain: 3.2,  penalty: 18, slowFloor: 0.72, regen: 0.005, ability: 'броня, реген' },
      // 6 уникальных наёмников
      booster:    { name: 'Ускоритель', plural: 'ускорителей', armor: 'light', mercOnly: true, desire: 6.0,  speed: 1.08, wallet: 4.0,  serve: 1.4, drain: 0.7, penalty: 3,  haste: { r: 1.8, mul: 1.35 }, ability: 'ускоряет волну' },
      shield:     { name: 'Щитовик',    plural: 'щитовиков',   armor: 'armor', mercOnly: true, desire: 11.5, speed: 0.92, wallet: 6.5,  serve: 2.2, drain: 1.1, penalty: 5,  tauntBullet: { dmgMul: 0.55 }, ability: 'прикрывает от пуль' },
      matryoshka: { name: 'Делитель',   plural: 'делителей',   armor: 'light', mercOnly: true, desire: 10.5, speed: 0.88, wallet: 7.0,  serve: 2.0, drain: 1.0, penalty: 4,  split: { count: 3, hpPct: 0.30 }, ability: 'распадается на 3' },
      jammer:     { name: 'Глушилка',   plural: 'глушилок',    armor: 'armor', mercOnly: true, desire: 8.0,  speed: 1.15, wallet: 8.0,  serve: 1.8, drain: 1.0, penalty: 4,  smoke: { dur: 3.5, atX: 3.0, minDeathX: 1.0 }, ability: 'глушит топ-башню 3.5 с' },
      kamikaze:   { name: 'Камикадзе',  plural: 'камикадзе',   armor: 'light', mercOnly: true, desire: 6.5,  speed: 1.55, wallet: 8.5,  serve: 2.2, drain: 2.8, penalty: 14, ability: '×3 урон по базе' },
      juggernaut: { name: 'Тягач',      plural: 'тягачей',     armor: 'heavy', mercOnly: true, desire: 25.0, speed: 0.62, wallet: 22.0, serve: 4.5, drain: 2.6, penalty: 15, ward: { r: 2.0, dmgMul: 0.72 }, ability: 'защищает волну (-28%)' },
    },

    waves: {
      interval: 1.2, bossInterval: 6, hpMul: 1.0, desireGrowth: 0.33, desireQuad: 0.102, walletGrowth: 0.035,
      days: [
        { name: 'Первые бойцы',     groups: [['grunt', 15]], iv: 0.48, k: 0.88 },
        { name: 'Бегуны',           groups: [['runner', 13]], iv: 0.50, k: 0.88 },
        { name: 'Матрёшки',         groups: [['splitter', 8]], iv: 0.70, k: 0.90 },
        { name: 'Бронеколонна',     groups: [['armored', 9]], iv: 0.65, k: 0.98 },
        { name: 'Шумная толпа',     groups: [['grunt', 28]], iv: 0.28, k: 0.90, tag: 'crowd' },
        { name: 'Санитары',         groups: [['medic', 6], ['grunt', 8]], iv: 0.62, k: 0.92, tag: 'peak' },
        { name: 'Быстрый прорыв',   groups: [['runner', 16], ['splitter', 6]], iv: 0.46, k: 0.94, tag: 'peak' },
        { name: 'Тяжёлый строй',    groups: [['armored', 12]], iv: 0.56, k: 0.98 },
        { name: 'Передышка',        groups: [['grunt', 18], ['runner', 6]], iv: 0.44, k: 0.86, tag: 'rest' },
        { name: 'Босс: Танк',       groups: [['tank', 1]], k: 1.00, tag: 'boss' },
        { name: 'Малые матрёшки',   groups: [['splitter', 10]], iv: 0.60, k: 0.88, tag: 'rest' },
        { name: 'Стальная стена',   groups: [['armored', 18]], iv: 0.44, k: 1.08, tag: 'crowd' },
        { name: 'Медики и бегуны',  groups: [['medic', 7], ['runner', 16]], iv: 0.48, k: 1.00 },
        { name: 'Колонна техники',  groups: [['tank', 1], ['armored', 8]], iv: 0.85, k: 0.94, tag: 'peak' },
        { name: 'Волна деления',    groups: [['splitter', 15]], iv: 0.48, k: 1.00, tag: 'peak' },
        { name: 'Большой забег',    groups: [['grunt', 30], ['runner', 16]], iv: 0.26, k: 0.98, tag: 'crowd' },
        { name: 'Под прикрытием',   groups: [['armored', 14], ['medic', 8]], iv: 0.50, k: 1.04, tag: 'peak' },
        { name: 'Лёгкий дозор',     groups: [['runner', 16]], iv: 0.42, k: 0.90, tag: 'rest' },
        { name: 'Ударная группа',   groups: [['armored', 16], ['splitter', 10]], iv: 0.48, k: 1.04, tag: 'peak' },
        { name: 'Боссы: Три танка', groups: [['tank', 3]], k: 1.05, tag: 'boss' },
        { name: 'Финал: Штурм',     groups: [['tank', 3], ['armored', 12], ['medic', 6], ['splitter', 8], ['runner', 14]], iv: 0.45, k: 1.02, tag: 'boss' },
      ],
    },

    eco: {
      startCoins: 120, baseIncome: 22, cleanBase: 3, cleanPerDay: 1,
      startInfluence: 0, influencePerDay: 2, morningTime: 60,
      connCost: n => 35 + 20 * n,
    },

    intrigues: [
      { id: 'booster',    name: 'Ускоритель', cost: 2,  bonus: 3, groups: [['booster', 1]],    what: 'ускоряет волну вокруг (+35%)' },
      { id: 'shield',     name: 'Щитовик',    cost: 3,  bonus: 4, groups: [['shield', 1]],     what: 'идёт первым, режет пули на 45%' },
      { id: 'matryoshka', name: 'Делитель',   cost: 4,  bonus: 5, groups: [['matryoshka', 1]], what: 'при гибели распадается на 3 осколка' },
      { id: 'jammer',     name: 'Глушилка',   cost: 6,  bonus: 6, groups: [['jammer', 1]],     what: 'глушит самую дорогую башню на 3.5 с' },
      { id: 'kamikaze',   name: 'Камикадзе',  cost: 7,  bonus: 7, groups: [['kamikaze', 1]],   what: 'быстрый, ×3 урон по Базе' },
      { id: 'juggernaut', name: 'Тягач',      cost: 11, bonus: 9, groups: [['juggernaut', 1]], what: 'тяжёлый, снижает урон по волне (-28%)' },
    ],

    council: {
      trust: 100, finalTime: 10,
      upgrades: {
        reception: { name: 'Турель базы', what: 'База быстрее добивает прорвавшихся', bonus: 1, costs: [3, 5, 8], values: [1, 1.4, 1.9, 2.5] },
        authority: { name: 'Броня базы',  what: '+8 к прочности Базы и максимуму',   bonus: 1, costs: [3, 5, 8], values: [0, 8, 16, 24] },
        heralds:   { name: 'Ремонт',      what: 'Чинит Базу каждый вечер (+10/ур.)', bonus: 1, costs: [3, 5, 8], values: [0, 10, 20, 30] },
      },
    },
  };

  return { ARMOR, ATTACK, TILES, TIERS, KITS, COMBOS, BAL };
})();
if (typeof module !== 'undefined') module.exports = Balance;
