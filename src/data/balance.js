// Данные баланса «Заставы»: типы атаки и брони, башни, враги, волны, экономика, наёмники, Король.
// Работает и в браузере (глобальный Balance), и в Node (module.exports).
const Balance = (function () {
  'use strict';

  // ---------------------------------------------------------------- типы атаки и брони
  // Система брони и атаки по мотивам Warcraft III: The Frozen Throne (4 типа атаки × 4 типа брони).
  const ARMOR = {
    unarmored: { name: 'Без брони',   color: '#5fa83a' },
    medium:    { name: 'Средняя',     color: '#d07a2a' },
    heavy:     { name: 'Тяжёлая',     color: '#8c96a3' },
    fort:      { name: 'Укреплённая', color: '#6b6158' },
  };
  const ATTACK = {
    pierce: { name: 'Колющая', color: '#4caf50', vs: { unarmored: 1.5, heavy: 0.9, medium: 0.75, fort: 0.35 } },
    normal: { name: 'Обычная', color: '#d9822b', vs: { medium: 1.5, heavy: 1.0, unarmored: 1.0, fort: 0.7 } },
    siege:  { name: 'Осадная', color: '#d0452e', vs: { fort: 1.5, unarmored: 1.5, heavy: 1.0, medium: 0.5 } },
    magic:  { name: 'Магия',   color: '#8a5cd6', vs: { heavy: 2.0, unarmored: 1.0, medium: 0.75, fort: 0.35 } },
  };

  // ---------------------------------------------------------------- баланс (черновик)
  // rate = урон в секунду, range = дальность в клетках. Три уровня: база → ветка a или b → a2 или b2.
  const BAL = {
    street: { length: 10, rows: 2, road: 1 },
    dt: 0.05,
    shops: {
      crossbow: { name: 'Стрелок', atk: 'pierce', cost: 40, role: 'дальний снайпер',
        base: { rate: 2.4, range: 3.2 },
        ups: { a: { name: 'Длинное ружьё', cost: 40, rate: 3.4, range: 3.8, what: 'дальше и быстрее стреляет' },
               b: { name: 'Прицельный выстрел', cost: 45, rate: 2.8, range: 3.3, crit: { every: 3, mult: 2.0, period: 0.5 }, what: 'каждый 3-й выстрел наносит двойной урон' },
               a2: { name: 'Гвардейский стрелок', cost: 85, rate: 5.8, range: 4.3, slow: 0.82, what: 'макс. дальность, быстрее и слегка сбивает шаг' },
               b2: { name: 'Охотник', cost: 90, rate: 4.5, range: 3.5, crit: { every: 3, mult: 2.4, period: 0.5 }, execute: { below: 0.4, mult: 1.5 }, what: 'мощный крит и +50% урона по раненым (<40% HP)' } } },
      catapult: { name: 'Мортира', atk: 'siege', cost: 55, role: 'взрыв по площади',
        base: { rate: 2.1, range: 3.0, splash: { r: 0.9, k: 0.85 } },
        ups: { a: { name: 'Огненные снаряды', cost: 45, rate: 2.4, range: 3.0, splash: { r: 0.95, k: 0.85 }, burn: { dps: 1.6, t: 3 }, what: 'поджигает цель: урон ещё 3 с' },
               b: { name: 'Тяжёлые ядра', cost: 45, rate: 3.0, range: 3.3, splash: { r: 1.05, k: 0.85 }, what: 'сильнее, дальше и взрыв шире' },
               a2: { name: 'Напалм', cost: 85, rate: 3.4, range: 3.2, splash: { r: 1.15, k: 0.85 }, burn: { dps: 4.2, t: 4 }, burnAll: true, what: 'поджигает всех во взрыве' },
               b2: { name: 'Требушет', cost: 90, rate: 5.0, range: 3.8, splash: { r: 1.4, k: 0.85 }, what: 'колоссальный урон и огромный взрыв по великанам' } } },
      stone: { name: 'Казарма', atk: 'normal', cost: 45, role: 'ближний бой по кругу',
        base: { rate: 2.0, range: 1.9, aoe: true },
        ups: { a: { name: 'Удар по земле', cost: 40, rate: 2.5, range: 2.3, aoe: true, what: 'зона удара шире' },
               b: { name: 'Рыцарь', cost: 40, rate: 3.1, range: 1.9, aoe: true, what: 'удар в упор намного сильнее' },
               a2: { name: 'Громовой удар', cost: 80, rate: 4.0, range: 2.7, aoe: true, slow: 0.78, what: 'крупная зона, сильный удар и замедление от сотрясения' },
               b2: { name: 'Молот правосудия', cost: 85, rate: 4.4, range: 2.0, aoe: true, kb: { every: 2.5, dist: 0.6 }, what: 'огромный урон и отбрасывает врагов назад' } } },
      mage: { name: 'Маг', atk: 'magic', cost: 45, role: 'плавит тяжёлую броню',
        base: { rate: 3.5, range: 2.9 },
        ups: { a: { name: 'Архимаг', cost: 45, rate: 5.4, range: 3.0, what: 'намного сильнее удар магией' },
               b: { name: 'Цепная молния', cost: 45, rate: 3.8, range: 3.0, chain: { n: 3, r: 1.8, k: 0.82 }, what: 'молния бьёт ещё 2 соседних врагов' },
               a2: { name: 'Метеор', cost: 85, rate: 8.0, range: 3.2, splash: { r: 1.0, k: 0.7 }, what: 'огромный урон и огненный всплеск' },
               b2: { name: 'Буря', cost: 85, rate: 5.9, range: 3.2, chain: { n: 5, r: 2.1, k: 0.9 }, what: 'молния бьёт сразу по 5 врагам' } } },
      frost: { name: 'Снежная башня', atk: 'magic', cost: 40, role: 'замедляет врагов',
        base: { rate: 0.6, range: 2.4, slow: 0.65 },
        ups: { a: { name: 'Глубокий лёд', cost: 35, rate: 0.8, range: 2.5, slow: 0.5, what: 'замедляет сильнее' },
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
      // 7 базовых воинов волн
      goblin:    { name: 'Гоблин',           plural: 'гоблинов',    armor: 'unarmored', desire: 3.0,  speed: 1.05, wallet: 1.25, serve: 0.85, drain: 0.42, penalty: 2 },
      wolf:      { name: 'Волк',             plural: 'волков',      armor: 'unarmored', desire: 3.0,  speed: 1.55, wallet: 1.5,  serve: 0.8,  drain: 0.45, penalty: 2, ability: 'очень быстрый' },
      warlock:   { name: 'Колдун',           plural: 'колдунов',    armor: 'unarmored', desire: 10.0, speed: 0.80, wallet: 6.5,  serve: 2.6,  drain: 1.5,  penalty: 7 },
      berserk:   { name: 'Берсерк',          plural: 'берсерков',   armor: 'medium',    desire: 5.5,  speed: 0.95, wallet: 2.3,  serve: 1.1,  drain: 0.65, penalty: 3, rage: 1.55, ability: 'раненый бежит быстрее' },
      knight:    { name: 'Латник',           plural: 'латников',    armor: 'heavy',     desire: 7.0,  speed: 0.80, wallet: 2.8,  serve: 1.25, drain: 0.75, penalty: 3 },
      golem:     { name: 'Голем',            plural: 'големов',     armor: 'fort',      desire: 15.0, speed: 0.55, wallet: 13.0, serve: 4.2,  drain: 2.2,  penalty: 12, unslowable: true, ability: 'не замедляется' },
      boss:      { name: 'Тролль-вожак',     plural: 'троллей',     armor: 'fort',      desire: 30.0, speed: 0.50, wallet: 42.0, serve: 5.2,  drain: 3.2,  penalty: 18, regen: 0.005, ability: 'восстанавливает здоровье' },
      // 6 уникальных наёмников
      drummer:   { name: 'Барабанщик',       plural: 'барабанщиков', armor: 'unarmored', mercOnly: true, desire: 6.0,  speed: 1.05, wallet: 4.0,  serve: 1.4, drain: 0.7, penalty: 3,  haste: { r: 1.8, mul: 1.32 }, ability: 'ускоряет волну вокруг' },
      shielder:  { name: 'Щитоносец',        plural: 'щитоносцев',   armor: 'heavy',     mercOnly: true, desire: 11.0, speed: 0.92, wallet: 6.5,  serve: 2.2, drain: 1.1, penalty: 5,  tauntPierce: { r: 2.2, dmgMul: 0.65 }, ability: 'идёт первым и закрывает волну от стрел' },
      priest:    { name: 'Жрец',             plural: 'жрецов',       armor: 'unarmored', mercOnly: true, desire: 8.5,  speed: 0.85, wallet: 5.5,  serve: 2.0, drain: 1.1, penalty: 5,  heal: { r: 1.6, hps: 1.15 }, ability: 'лечит волну и боссов' },
      smoker:    { name: 'Дымовик',          plural: 'дымовиков',    armor: 'medium',    mercOnly: true, desire: 7.5,  speed: 1.18, wallet: 7.5,  serve: 1.8, drain: 1.0, penalty: 4,  smoke: { dur: 3.0, atX: 3.0, minDeathX: 1.0 }, ability: 'выключает самую дорогую башню на 3 с' },
      raider:    { name: 'Лазутчик',         plural: 'лазутчиков',   armor: 'unarmored', mercOnly: true, desire: 6.5,  speed: 1.50, wallet: 8.0,  serve: 2.2, drain: 2.8, penalty: 14, ability: 'быстрый, бьёт Короля в 3 раза больнее' },
      commander: { name: 'Осадный командир', plural: 'командиров',   armor: 'fort',      mercOnly: true, desire: 24.0, speed: 0.62, wallet: 22.0, serve: 4.5, drain: 2.6, penalty: 15, ward: { r: 2.0, dmgMul: 0.72 }, ability: 'укрепляет всех врагов вокруг' },
    },
    waves: {
      interval: 1.2, bossInterval: 6, hpMul: 1.0, desireGrowth: 0.34, desireQuad: 0.108, walletGrowth: 0.035,
      // k — сила волны (1 = обычная), iv — интервал между врагами (меньше = плотнее),
      // tag: rest — передышка, peak — сильная волна, crowd — толпа (много мелких плотной колонной), boss — вожаки
      days: [
        { name: 'Разведка гоблинов', groups: [['goblin', 16]], iv: 0.45, k: 0.90 },
        { name: 'Стая волков', groups: [['wolf', 14]], iv: 0.48, k: 0.90 },
        { name: 'Ярость берсерков', groups: [['berserk', 10]], iv: 0.60, k: 0.90 },
        { name: 'Железный строй', groups: [['knight', 10]], iv: 0.62, k: 1.00 },
        { name: 'Нашествие гоблинов', groups: [['goblin', 32]], iv: 0.28, k: 0.92, tag: 'crowd' },
        { name: 'Круг колдунов', groups: [['warlock', 6]], iv: 1.35, k: 0.95, tag: 'peak' },
        { name: 'Неистовая орда', groups: [['berserk', 14]], iv: 0.58, k: 0.95, tag: 'peak' },
        { name: 'Каменный авангард', groups: [['golem', 3], ['knight', 6]], iv: 0.80, k: 0.90 },
        { name: 'Волчья облава', groups: [['wolf', 18]], iv: 0.45, k: 0.88, tag: 'rest' },
        { name: 'Босс: Тролль-вожак', groups: [['boss', 1]], k: 1.00, tag: 'boss' },
        { name: 'Разведка берсерков', groups: [['berserk', 12]], iv: 0.60, k: 0.88, tag: 'rest' },
        { name: 'Фаланга латников', groups: [['knight', 20]], iv: 0.42, k: 1.12, tag: 'crowd' },
        { name: 'Ковен и звери', groups: [['warlock', 8], ['wolf', 16]], iv: 0.52, k: 1.02 },
        { name: 'Осадные големы', groups: [['golem', 5]], iv: 1.25, k: 1.00, tag: 'peak' },
        { name: 'Племя берсерков', groups: [['berserk', 20]], iv: 0.50, k: 1.05, tag: 'peak' },
        { name: 'Дикая орда', groups: [['goblin', 36], ['wolf', 18]], iv: 0.26, k: 1.00, tag: 'crowd' },
        { name: 'Стальной кулак', groups: [['knight', 16], ['berserk', 10]], iv: 0.52, k: 1.12, tag: 'peak' },
        { name: 'Дозор колдунов', groups: [['warlock', 8]], iv: 1.15, k: 0.95, tag: 'rest' },
        { name: 'Каменный легион', groups: [['golem', 6], ['knight', 14]], iv: 0.58, k: 1.05, tag: 'peak' },
        { name: 'Боссы: Три вожака', groups: [['boss', 3]], k: 1.10, tag: 'boss' },
        { name: 'Финал: Судный час', groups: [['boss', 3], ['golem', 4], ['knight', 10], ['berserk', 10], ['wolf', 16]], iv: 0.48, k: 1.05, tag: 'boss' },
      ],
    },
    eco: { startCoins: 130, baseIncome: 20, cleanBase: 3, cleanPerDay: 1, startInfluence: 0, influencePerDay: 2, morningTime: 60,
           connCost: n => 35 + 20 * n },
    intrigues: [
      { id: 'drummer',   name: 'Барабанщик',       cost: 2,  bonus: 3, groups: [['drummer', 1]],   what: 'ускоряет волну вокруг (+32%)' },
      { id: 'shielder',  name: 'Щитоносец',        cost: 3,  bonus: 4, groups: [['shielder', 1]],  what: 'идёт первым и закрывает волну от стрел' },
      { id: 'priest',    name: 'Жрец',             cost: 4,  bonus: 5, groups: [['priest', 1]],    what: 'лечит раненых врагов и боссов' },
      { id: 'smoker',    name: 'Дымовик',          cost: 6,  bonus: 6, groups: [['smoker', 1]],    what: 'выключает самую дорогую башню на 3 с' },
      { id: 'raider',    name: 'Лазутчик',         cost: 7,  bonus: 7, groups: [['raider', 1]],    what: 'быстрый, бьёт Короля в 3 раза больнее' },
      { id: 'commander', name: 'Осадный командир', cost: 11, bonus: 9, groups: [['commander', 1]], what: 'жирный танк, укрепляет всех врагов вокруг' },
    ],
    council: {
      trust: 100, finalTime: 10,
      upgrades: {
        reception: { name: 'Меч короля', what: 'Король быстрее добивает прорвавшихся', bonus: 1, costs: [3, 5, 8], values: [1, 1.4, 1.9, 2.5] },
        authority: { name: 'Стены',      what: '+8 к здоровью Короля и его максимуму', bonus: 1, costs: [3, 5, 8], values: [0, 8, 16, 24] },
        heralds:   { name: 'Лекари',     what: 'Каждый вечер лечат Короля',            bonus: 1, costs: [3, 5, 8], values: [0, 1, 2, 3] },
      },
    },
  };

  return { ARMOR, ATTACK, BAL };
})();
if (typeof module !== 'undefined') module.exports = Balance;
