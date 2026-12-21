// Данные баланса «Заставы»: типы атаки и брони, башни, враги, волны, экономика, наёмники, Король.
// Работает и в браузере (глобальный Balance), и в Node (module.exports).
const Balance = (function () {
  'use strict';

  // ---------------------------------------------------------------- типы атаки и брони
  // Каждая атака бьёт ×1.5 «свою» броню и ×0.6 одну «чужую». Получается цикл, где нет лучшей атаки.
  const ARMOR = {
    light:  { name: 'Лёгкая',      color: '#5fa83a' },
    medium: { name: 'Средняя',     color: '#d07a2a' },
    heavy:  { name: 'Тяжёлая',     color: '#8c96a3' },
    magic:  { name: 'Магическая',  color: '#8a5cd6' },
    fort:   { name: 'Укреплённая', color: '#6b6158' },
  };
  const ATTACK = {
    pierce: { name: 'Колющий', color: '#4caf50', vs: { light: 1.5, medium: 1.0, heavy: 0.6, magic: 1.0, fort: 0.85 } },
    impact: { name: 'Дробящий', color: '#d9822b', vs: { light: 1.0, medium: 1.5, heavy: 1.0, magic: 0.6, fort: 1.0 } },
    siege:  { name: 'Осадный', color: '#d0452e', vs: { light: 0.6, medium: 1.0, heavy: 1.5, magic: 1.0, fort: 1.4 } },
    magic:  { name: 'Магия',   color: '#8a5cd6', vs: { light: 1.0, medium: 0.6, heavy: 1.0, magic: 1.5, fort: 1.0 } },
  };

  // ---------------------------------------------------------------- баланс (черновик)
  // rate = урон в секунду, range = дальность в клетках. Три уровня: база → ветка a или b → a2 или b2.
  const BAL = {
    street: { length: 10, rows: 2, road: 1 },
    dt: 0.05,
    shops: {
      crossbow: { name: 'Арбалетчики', atk: 'pierce', cost: 40, role: 'бьют очень далеко',
        base: { rate: 2.2, range: 3.6 },
        ups: { a: { name: 'Бронебойные болты', cost: 40, rate: 3.0, range: 3.6, pierceArmor: 'half', what: 'броня режет урон вдвое меньше' },
               b: { name: 'Пробивные болты', cost: 45, rate: 2.6, range: 4.0, line: { len: 2, k: 1 }, what: 'болт пробивает колонну врагов насквозь' },
               a2: { name: 'Осадные болты', cost: 85, rate: 6.0, range: 3.8, pierceArmor: 'full', what: 'броня не спасает, урон вдвое выше' },
               b2: { name: 'Скорпион', cost: 90, rate: 4.6, range: 4.8, line: { len: 4, k: 1 }, what: 'болт прошивает полдороги' } } },
      catapult: { name: 'Катапульта', atk: 'siege', cost: 50, role: 'взрыв по площади',
        base: { rate: 2.4, range: 3.0, splash: { r: 0.9, k: 0.85 } },
        ups: { a: { name: 'Огненные снаряды', cost: 45, rate: 2.6, range: 3.0, splash: { r: 0.9, k: 0.85 }, burn: { dps: 1.5, t: 3 }, what: 'поджигает: урон ещё 3 с' },
               b: { name: 'Тяжёлые ядра', cost: 45, rate: 3.4, range: 3.2, splash: { r: 1.1, k: 0.9 }, what: 'сильнее, взрыв шире' },
               a2: { name: 'Напалм', cost: 85, rate: 3.6, range: 3.2, splash: { r: 1.1, k: 0.9 }, burn: { dps: 4, t: 4 }, burnAll: true, what: 'поджигает всех во взрыве' },
               b2: { name: 'Требушет', cost: 90, rate: 6.0, range: 3.8, splash: { r: 1.5, k: 1 }, what: 'огромный взрыв, урон вдвое выше' } } },
      stone: { name: 'Молот', atk: 'impact', cost: 45, role: 'бьёт всех вокруг',
        base: { rate: 2.6, range: 1.9, aoe: true },
        ups: { a: { name: 'Землетрясение', cost: 40, rate: 3.2, range: 2.3, aoe: true, what: 'зона удара шире' },
               b: { name: 'Сокрушитель', cost: 40, rate: 4.2, range: 1.9, aoe: true, what: 'удар намного сильнее' },
               a2: { name: 'Разлом', cost: 80, rate: 6.0, range: 2.7, aoe: true, what: 'огромная зона и урон вдвое выше' },
               b2: { name: 'Громовой молот', cost: 85, rate: 6.5, range: 2.0, aoe: true, kb: { every: 2.5, dist: 0.6 }, what: 'отбрасывает врагов назад' } } },
      mage: { name: 'Маг', atk: 'magic', cost: 50, role: 'сильный удар магией',
        base: { rate: 3.6, range: 2.7 },
        ups: { a: { name: 'Архимаг', cost: 45, rate: 5.6, range: 2.9, what: 'намного сильнее' },
               b: { name: 'Цепная молния', cost: 45, rate: 3.8, range: 2.9, chain: { n: 3, r: 1.6, k: 0.8 }, what: 'молния бьёт ещё 2 соседних врагов' },
               a2: { name: 'Метеор', cost: 85, rate: 8.2, range: 3.1, splash: { r: 0.9, k: 0.65 }, what: 'огромный урон, задевает соседей' },
               b2: { name: 'Буря', cost: 85, rate: 5.8, range: 3.1, chain: { n: 5, r: 2.0, k: 0.9 }, what: 'молния бьёт ещё 4 врагов' } } },
      frost: { name: 'Снежная башня', atk: 'magic', cost: 40, role: 'замедляет врагов',
        base: { rate: 0.6, range: 2.4, slow: 0.65 },
        ups: { a: { name: 'Лёд', cost: 35, rate: 0.8, range: 2.5, slow: 0.5, what: 'замедляет сильнее' },
               b: { name: 'Метель', cost: 40, rate: 0.5, range: 2.2, aoe: true, slow: 0.75, what: 'замедляет всех в зоне' },
               a2: { name: 'Вечная мерзлота', cost: 75, rate: 1.0, range: 2.7, slow: 0.4, brittle: 0.35, what: 'цель почти стоит и получает +35% урона' },
               b2: { name: 'Буран', cost: 80, rate: 1.0, range: 2.6, aoe: true, slow: 0.6, brittle: 0.15, what: 'все в зоне медленнее и получают +15% урона' } } },
      banner: { name: 'Знамя', atk: null, cost: 40, role: 'усиливает соседние башни',
        base: { rate: 0, range: 0, aura: { r: 1.6, dmg: 0.3, range: 0 } },
        ups: { a: { name: 'Знамя ярости', cost: 40, rate: 0, range: 0, aura: { r: 1.6, dmg: 0.55, range: 0 }, what: '+55% урона соседям' },
               b: { name: 'Знамя дозора', cost: 35, rate: 0, range: 0, aura: { r: 1.6, dmg: 0.3, range: 0.6 }, what: '+30% урона и +0.6 дальности соседям' },
               a2: { name: 'Боевой штандарт', cost: 75, rate: 0, range: 0, aura: { r: 1.6, dmg: 0.7, range: 0 }, what: '+70% урона соседям' },
               b2: { name: 'Штандарт дозора', cost: 70, rate: 0, range: 0, aura: { r: 1.9, dmg: 0.4, range: 0.8 }, what: '+40% урона и +0.8 дальности, радиус больше' } } },
    },
    // desire = здоровье, wallet = награда; serve/drain/penalty — бой с Королём (см. tick)
    buyers: {
      goblin:  { name: 'Гоблин',  plural: 'гоблинов', armor: 'light',  desire: 2.5,  speed: 1.05, wallet: 1.15, serve: 0.85, drain: 0.42, penalty: 2 },
      wolf:    { name: 'Волк',    plural: 'волков',   armor: 'light',  desire: 2.5,  speed: 1.55, wallet: 1.4,  serve: 0.8,  drain: 0.45, penalty: 2, ability: 'очень быстрый' },
      berserk: { name: 'Берсерк', plural: 'берсерков', armor: 'medium', desire: 4.5, speed: 0.95, wallet: 2.0,  serve: 1.1,  drain: 0.65, penalty: 3, rage: 1.55, ability: 'раненый бежит быстрее' },
      shaman:  { name: 'Шаман',   plural: 'шаманов',  armor: 'medium', desire: 8.5,  speed: 0.85, wallet: 5.5,  serve: 2.0,  drain: 1.1,  penalty: 5, heal: { r: 1.2, hps: 0.85 }, ability: 'лечит соседей' },
      knight:  { name: 'Латник',  plural: 'латников', armor: 'heavy',  desire: 5.0,  speed: 0.80, wallet: 2.6,  serve: 1.2,  drain: 0.7,  penalty: 3 },
      warlock: { name: 'Колдун',  plural: 'колдунов', armor: 'magic',  desire: 11.5, speed: 0.78, wallet: 8,    serve: 2.8,  drain: 1.6,  penalty: 7 },
      ghost:   { name: 'Призрак', plural: 'призраков', armor: 'magic', desire: 6.5,  speed: 1.15, wallet: 6,    serve: 2.0,  drain: 1.3,  penalty: 5, unslowable: true, ability: 'не замедляется' },
      golem:   { name: 'Голем',   plural: 'големов',  armor: 'fort',   desire: 15,   speed: 0.55, wallet: 14,   serve: 4.2,  drain: 2.2,  penalty: 12, unslowable: true, ability: 'не замедляется' },
      boss:    { name: 'Тролль-вожак', plural: 'троллей', armor: 'fort', desire: 32, speed: 0.50, wallet: 42,   serve: 5.2,  drain: 3.2,  penalty: 18, regen: 0.004, ability: 'восстанавливает здоровье' },
    },
    waves: {
      interval: 1.2, bossInterval: 6, hpMul: 1.0, desireGrowth: 0.34, desireQuad: 0.115, walletGrowth: 0.05,
      // k — сила волны (1 = обычная), iv — интервал между врагами (меньше = плотнее),
      // tag: rest — передышка, peak — сильная волна, crowd — толпа (много мелких плотной колонной), boss — вожаки
      days: [
        { name: 'Разведка гоблинов', groups: [['goblin', 20]], k: 0.85, iv: 0.42 },
        { name: 'Стая волков', groups: [['wolf', 18]], k: 0.85, iv: 0.42 },
        { name: 'Ярость берсерков', groups: [['berserk', 14]], k: 0.82, iv: 0.50 },
        { name: 'Железный строй', groups: [['knight', 12]], k: 0.85, iv: 0.56 },
        { name: 'Нашествие гоблинов', groups: [['goblin', 36]], k: 0.82, tag: 'crowd', iv: 0.25 },
        { name: 'Круг колдунов', groups: [['warlock', 4]], k: 0.95, tag: 'peak' },
        { name: 'Кровавый ритуал', groups: [['berserk', 12], ['shaman', 2]], k: 0.85, iv: 0.62 },
        { name: 'Призрачный налёт', groups: [['ghost', 7]], k: 0.95, tag: 'peak' },
        { name: 'Каменный авангард', groups: [['knight', 10], ['golem', 2]], k: 0.95, iv: 0.65 },
        { name: 'Босс: Тролль-вожак', groups: [['boss', 1], ['goblin', 14]], k: 0.95, tag: 'boss', iv: 0.55 },
        { name: 'Волчья облава', groups: [['wolf', 20]], k: 0.78, tag: 'rest', iv: 0.42 },
        { name: 'Фаланга латников', groups: [['knight', 22]], k: 0.80, tag: 'crowd', iv: 0.36 },
        { name: 'Племя шаманов', groups: [['berserk', 14], ['shaman', 4]], k: 0.75, tag: 'peak', iv: 0.72 },
        { name: 'Арканный шторм', groups: [['ghost', 7], ['warlock', 4]], k: 1.1 },
        { name: 'Осадные големы', groups: [['golem', 4], ['knight', 8]], k: 1.05, tag: 'peak', iv: 0.68 },
        { name: 'Дикая орда', groups: [['goblin', 36], ['wolf', 18]], k: 0.85, tag: 'crowd', iv: 0.24 },
        { name: 'Мрачный ковен', groups: [['warlock', 6], ['ghost', 6], ['shaman', 3]], k: 1.0, tag: 'peak' },
        { name: 'Лазутчики', groups: [['berserk', 12], ['shaman', 2]], k: 0.72, tag: 'rest', iv: 0.55 },
        { name: 'Стальной легион', groups: [['knight', 18], ['golem', 4]], k: 1.1, tag: 'peak', iv: 0.48 },
        { name: 'Боссы: Братья-тролли', groups: [['boss', 2], ['knight', 8]], k: 1.05, tag: 'boss', iv: 0.65 },
        { name: 'Финал: Судный час', groups: [['boss', 3], ['golem', 3], ['warlock', 4], ['wolf', 16]], k: 1.1, tag: 'boss', iv: 0.52 },
      ],
    },
    eco: { startCoins: 130, baseIncome: 22, cleanBase: 5, cleanPerDay: 1, startInfluence: 0, influencePerDay: 2, morningTime: 60,
           connCost: n => 35 + 20 * n },
    intrigues: [
      { id: 'pack',    name: 'Стая волков',     cost: 2,  bonus: 4,  groups: [['wolf', 6]], what: '6 волков' },
      { id: 'squad',   name: 'Отряд латников',  cost: 3,  bonus: 5,  groups: [['knight', 6]], what: '6 латников' },
      { id: 'shaman',  name: 'Шаман с охраной', cost: 4,  bonus: 6,  groups: [['shaman', 1], ['berserk', 6]], what: 'шаман и 6 берсерков' },
      { id: 'ghosts',  name: 'Призраки',        cost: 5,  bonus: 7,  groups: [['ghost', 4]], what: '4 призрака' },
      { id: 'horde',   name: 'Орда',            cost: 6,  bonus: 8,  groups: [['goblin', 24]], what: '24 гоблина' },
      { id: 'golem',   name: 'Голем-таран',     cost: 8,  bonus: 10, groups: [['golem', 1]], mul: 1.35, what: 'голем, очень крепкий' },
      { id: 'troll',   name: 'Тролль-вожак',    cost: 10, bonus: 11, groups: [['boss', 1]], mul: 0.85, what: 'тролль-вожак' },
      { id: 'warband', name: 'Осадный владыка', cost: 14, bonus: 14, groups: [['boss', 1], ['shaman', 2]], mul: 0.9, what: 'тролль и 2 шамана' },
    ],
    council: {
      trust: 100, finalTime: 10,
      upgrades: {
        reception: { name: 'Меч короля', what: 'Король быстрее добивает прорвавшихся', bonus: 2, costs: [3, 5, 8], values: [1, 1.4, 1.9, 2.5] },
        authority: { name: 'Стены',      what: '+12 к здоровью Короля и его максимуму', bonus: 2, costs: [3, 5, 8], values: [0, 12, 24, 36] },
        heralds:   { name: 'Лекари',     what: 'Каждый вечер лечат Короля',            bonus: 2, costs: [3, 5, 8], values: [0, 2, 4, 6] },
      },
    },
  };

  return { ARMOR, ATTACK, BAL };
})();
if (typeof module !== 'undefined') module.exports = Balance;
