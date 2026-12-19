// Застава — ядро игры 1×1 в духе lane tower defense (без графики). Работает в браузере и в Node.
// Внутренние имена исторические: shops = башни, buyers = враги, desire = здоровье, wallet = награда,
// council/trust = Король и его здоровье, intrigues = наёмники, influence = кристаллы, conn = шахты.
const Core = (function () {
  'use strict';
  const EPS = 1e-9;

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
      archer: { name: 'Лучники', atk: 'pierce', cost: 30, role: 'дёшево и быстро',
        base: { rate: 1.6, range: 2.2 },
        ups: { a: { name: 'Меткие стрелки', cost: 30, rate: 3.0, range: 2.7, what: 'больше урона и дальности' },
               b: { name: 'Залп', cost: 35, rate: 1.9, range: 2.3, targets: 2, what: 'стреляют сразу по 2 врагам' },
               a2: { name: 'Снайперы', cost: 70, rate: 5.5, range: 3.2, execute: 0.2, what: 'сильный выстрел и добивают врагов с 20% здоровья' },
               b2: { name: 'Шквал стрел', cost: 75, rate: 3.4, range: 2.6, targets: 4, what: 'стреляют сразу по 4 врагам' } } },
      ballista: { name: 'Баллиста', atk: 'pierce', cost: 50, role: 'болт пробивает колонну',
        base: { rate: 2.4, range: 3.6, line: { len: 1.5, k: 1 } },
        ups: { a: { name: 'Бронебойные болты', cost: 45, rate: 3.0, range: 3.6, line: { len: 1.5, k: 1 }, pierceArmor: 'half', what: 'броня режет урон вдвое меньше' },
               b: { name: 'Длинные болты', cost: 45, rate: 2.8, range: 4.0, line: { len: 2.5, k: 1 }, what: 'болт пробивает колонну длиннее' },
               a2: { name: 'Осадные болты', cost: 90, rate: 6.0, range: 3.8, line: { len: 1.5, k: 1 }, pierceArmor: 'full', what: 'броня не спасает, урон вдвое выше' },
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
      mage: { name: 'Маг', atk: 'magic', cost: 55, role: 'сильный удар магией',
        base: { rate: 3.2, range: 2.4 },
        ups: { a: { name: 'Архимаг', cost: 50, rate: 5.0, range: 2.6, what: 'намного сильнее' },
               b: { name: 'Цепная молния', cost: 50, rate: 3.4, range: 2.6, chain: { n: 3, r: 1.4, k: 0.75 }, what: 'молния бьёт ещё 2 соседних врагов' },
               a2: { name: 'Метеор', cost: 90, rate: 7.5, range: 2.8, splash: { r: 0.8, k: 0.6 }, what: 'огромный урон, задевает соседей' },
               b2: { name: 'Буря', cost: 90, rate: 5.2, range: 2.8, chain: { n: 5, r: 1.8, k: 0.9 }, what: 'молния бьёт ещё 4 врагов' } } },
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
      goblin:  { name: 'Гоблин',  plural: 'гоблинов', armor: 'light',  desire: 6,  speed: 1.05, wallet: 2.5, serve: 1.6, drain: 0.8, penalty: 3 },
      wolf:    { name: 'Волк',    plural: 'волков',   armor: 'light',  desire: 5,  speed: 1.6,  wallet: 2.5, serve: 1.4, drain: 0.8, penalty: 3, ability: 'очень быстрый' },
      berserk: { name: 'Берсерк', plural: 'берсерков', armor: 'medium', desire: 9, speed: 0.95, wallet: 4.5, serve: 2.0, drain: 0.9, penalty: 4, rage: 1.6, ability: 'раненый бежит быстрее' },
      shaman:  { name: 'Шаман',   plural: 'шаманов',  armor: 'medium', desire: 9,  speed: 0.85, wallet: 5,   serve: 2.0, drain: 0.8, penalty: 4, heal: { r: 1.2, hps: 1.0 }, ability: 'лечит соседей' },
      knight:  { name: 'Латник',  plural: 'латников', armor: 'heavy',  desire: 10, speed: 0.8,  wallet: 5,   serve: 2.2, drain: 0.9, penalty: 4 },
      warlock: { name: 'Колдун',  plural: 'колдунов', armor: 'magic',  desire: 16, speed: 0.75, wallet: 8,   serve: 3.0, drain: 1.2, penalty: 6 },
      ghost:   { name: 'Призрак', plural: 'призраков', armor: 'magic', desire: 8,  speed: 1.25, wallet: 5,   serve: 2.0, drain: 1.0, penalty: 4, unslowable: true, ability: 'не замедляется' },
      golem:   { name: 'Голем',   plural: 'големов',  armor: 'fort',   desire: 20, speed: 0.55, wallet: 14,  serve: 4.5, drain: 1.8, penalty: 10, unslowable: true, ability: 'не замедляется' },
      boss:    { name: 'Тролль-вожак', plural: 'троллей', armor: 'fort', desire: 50, speed: 0.5, wallet: 40, serve: 5.5, drain: 2.5, penalty: 14, regen: 0.006, ability: 'восстанавливает здоровье' },
    },
    waves: {
      interval: 1.2, bossInterval: 6, hpMul: 1.0, desireGrowth: 0.35, desireQuad: 0.05, walletGrowth: 0.02,
      // k — сила волны (1 = обычная), iv — интервал между врагами (меньше = плотнее),
      // tag: rest — передышка, peak — сильная волна, crowd — толпа (много мелких плотной колонной), boss — вожаки
      days: [
        { groups: [['goblin', 7]], k: 0.9 },
        { groups: [['berserk', 4]] },
        { groups: [['goblin', 16]], k: 0.6, tag: 'crowd', iv: 0.5 },
        { groups: [['knight', 4]], k: 0.9 },
        { groups: [['warlock', 3], ['shaman', 2]], k: 1.1, tag: 'peak' },
        { groups: [['goblin', 6]], k: 0.6, tag: 'rest' },
        { groups: [['berserk', 6], ['shaman', 2]] },
        { groups: [['goblin', 22]], k: 0.6, tag: 'crowd', iv: 0.45 },
        { groups: [['ghost', 6], ['warlock', 2]], k: 1.15, tag: 'peak' },
        { groups: [['boss', 1], ['goblin', 6]], tag: 'boss', fair: true },
        { groups: [['wolf', 6]], k: 0.6, tag: 'rest' },
        { groups: [['knight', 14]], k: 0.55, tag: 'crowd', iv: 0.5 },
        { groups: [['berserk', 8], ['shaman', 3]] },
        { groups: [['knight', 8], ['golem', 2]], k: 1.15, tag: 'peak' },
        { groups: [['goblin', 10]], k: 0.55, tag: 'rest' },
        { groups: [['goblin', 18], ['wolf', 10]], tag: 'peak', iv: 0.5 },
        { groups: [['berserk', 18], ['shaman', 2]], k: 0.6, tag: 'crowd', iv: 0.45 },
        { groups: [['berserk', 5]], k: 0.6, tag: 'rest' },
        { groups: [['berserk', 10], ['shaman', 5]], k: 1.15, tag: 'peak' },
        { groups: [['boss', 2], ['knight', 4]], tag: 'boss', fair: true },
        { groups: [['wolf', 8]], k: 0.55, tag: 'rest' },
        { groups: [['goblin', 16], ['berserk', 14]], k: 0.65, tag: 'crowd', iv: 0.4 },
        { groups: [['ghost', 10], ['warlock', 6]], k: 1.15, tag: 'peak' },
        { groups: [['knight', 8], ['warlock', 4], ['shaman', 3]] },
        { groups: [['goblin', 12]], k: 0.5, tag: 'rest' },
        { groups: [['golem', 5], ['knight', 8]], k: 1.2, tag: 'peak' },
        { groups: [['wolf', 16], ['goblin', 20]], tag: 'peak', iv: 0.4 },
        { groups: [['shaman', 4], ['berserk', 4]], k: 0.6, tag: 'rest' },
        { groups: [['warlock', 6], ['knight', 6], ['berserk', 6], ['ghost', 4]], k: 1.2, tag: 'peak' },
        { groups: [['boss', 3], ['golem', 3], ['warlock', 4], ['wolf', 8]], k: 1.15, tag: 'boss', fair: true },
      ],
    },
    eco: { startCoins: 130, baseIncome: 20, startInfluence: 2, influencePerDay: 2, morningTime: 60,
           connCost: n => 30 + 20 * n },
    intrigues: [
      { id: 'pack',   name: 'Стая волков',      cost: 2, bonus: 3,  groups: [['wolf', 3]], what: '3 волка' },
      { id: 'squad',  name: 'Отряд латников',   cost: 3, bonus: 4,  groups: [['knight', 3]], what: '3 латника' },
      { id: 'shaman', name: 'Шаман с охраной',  cost: 4, bonus: 5,  groups: [['shaman', 1], ['berserk', 3]], what: 'шаман и 3 берсерка' },
      { id: 'ghosts', name: 'Призраки',         cost: 4, bonus: 5,  groups: [['ghost', 3]], what: '3 призрака' },
      { id: 'horde',  name: 'Орда',             cost: 6, bonus: 8,  groups: [['goblin', 10]], what: '10 гоблинов' },
      { id: 'golem',  name: 'Голем',            cost: 7, bonus: 9,  groups: [['golem', 1]], mul: 1.3, what: 'голем, очень крепкий' },
      { id: 'troll',  name: 'Тролль',           cost: 9, bonus: 11, groups: [['boss', 1]], mul: 0.75, what: 'тролль-вожак' },
    ],
    council: {
      trust: 100, finalTime: 10,
      upgrades: {
        reception: { name: 'Меч короля', what: 'Король быстрее добивает прорвавшихся', bonus: 2, costs: [3, 5, 8], values: [1, 1.4, 1.9, 2.5] },
        authority: { name: 'Стены',      what: '+15 к здоровью Короля и его максимуму', bonus: 2, costs: [3, 5, 8], values: [0, 15, 30, 45] },
        heralds:   { name: 'Лекари',     what: 'Каждый вечер лечат Короля',            bonus: 2, costs: [3, 5, 8], values: [0, 3, 6, 9] },
      },
    },
  };
  const TYPES = Object.keys(BAL.shops);
  const INTR = Object.fromEntries(BAL.intrigues.map(i => [i.id, i]));
  const DAYS = BAL.waves.days.length;

  // ---------------------------------------------------------------- утилиты
  function rand(g) { // mulberry32, состояние хранится в g.rs (сериализуемо)
    g.rs = (g.rs + 0x6D2B79F5) | 0; let t = g.rs;
    t = Math.imul(t ^ (t >>> 15), 1 | t); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  // Характеристики башни с учётом выбранного улучшения (up: false | 'a' | 'b')
  function stats(type, up) {
    const S = BAL.shops[type];
    return up && S.ups[up] ? Object.assign({ atk: S.atk }, S.ups[up]) : Object.assign({ atk: S.atk }, S.base);
  }
  const cellPos = (col, row) => ({ x: col + 0.5, d: BAL.street.road / 2 + row - 0.5 });
  // множитель урона атаки по броне врага
  const vsArmor = (atk, bt) => ATTACK[atk].vs[BAL.buyers[bt].armor];
  const mult = (bt, shopType) => BAL.shops[shopType].atk ? vsArmor(BAL.shops[shopType].atk, bt) : 0;
  function allCells() {
    const r = [];
    for (let c = 0; c < BAL.street.length; c++) for (const s of [-1, 1]) for (let w = 1; w <= BAL.street.rows; w++) r.push({ col: c, side: s, row: w });
    return r;
  }
  // здоровье врагов растёт всё быстрее: линейно плюс квадрат, чтобы поздние волны догоняли экономику
  // hpMul — общий множитель здоровья всех врагов (0.7 = на 30% слабее)
  const dayScale = d => (BAL.waves.hpMul || 1) * (1 + BAL.waves.desireGrowth * (d - 1) + (BAL.waves.desireQuad || 0) * (d - 1) * (d - 1));
  const walletScale = d => 1 + BAL.waves.walletGrowth * (d - 1);

  // groups: [{type,count,mul,intr}] -> пропорциональное чередование
  function interleave(groups) {
    const total = groups.reduce((a, g) => a + g.count, 0), taken = groups.map(() => 0), out = [];
    for (let k = 0; k < total; k++) {
      let best = -1, bv = Infinity;
      groups.forEach((g, i) => { if (taken[i] < g.count) { const v = (taken[i] + 0.5) / g.count; if (v < bv) { bv = v; best = i; } } });
      out.push(groups[best]); taken[best]++;
    }
    return out;
  }
  function makeBuyers(groups, day, interval, offset, from, k) {
    const ds = dayScale(day) * (k || 1), ws = walletScale(day);
    let t = offset;
    return interleave(groups).map(g => {
      const B = BAL.buyers[g.type], m = g.mul || 1;
      const b = { type: g.type, spawn: t, speed: B.speed, desire: B.desire * ds * m, wallet: B.wallet * ws * m, from, intr: g.intr || null };
      if (B.heal) b.heal = B.heal.hps * ds;
      t += g.type === 'boss' ? BAL.waves.bossInterval : interval;
      return b;
    });
  }
  // Враги волны: обычная волна + наёмники соперника (from = индекс заказчика)
  function dayBuyers(day, incoming, from, margin) {
    const w = BAL.waves.days[day - 1];
    let list = makeBuyers(w.groups.map(([type, count]) => ({ type, count })), day, w.iv || BAL.waves.interval, 0, null, w.k);
    if (incoming && incoming.length) {
      const gs = [];
      for (const id of incoming) for (const [type, count] of INTR[id].groups) gs.push({ type, count, mul: INTR[id].mul || 1, intr: id });
      list = list.concat(makeBuyers(gs, day, BAL.waves.interval, 0.6, from));
    }
    list.sort((a, b) => a.spawn - b.spawn);
    list.forEach((b, i) => { b.id = i; if (margin) b.desire *= margin; });
    return list;
  }
  function waveSummary(day) {
    const w = BAL.waves.days[day - 1];
    return { fair: !!w.fair, tag: w.tag || null, iv: w.iv || BAL.waves.interval, k: w.k || 1, groups: w.groups.map(([t, n]) => ({ type: t, count: n, desire: BAL.buyers[t].desire * dayScale(day) * (w.k || 1) })) };
  }

  // ---------------------------------------------------------------- симуляция поля
  // Башня бьёт врага, который ближе всех к выходу и в зоне её дальности, и держит его,
  // пока он не погибнет или не выйдет из зоны. Урон = rate × множитель атаки по броне × бонус знамён.
  class Street {
    constructor(shops, buyers, dt, live) {
      this.dt = dt; this.L = BAL.street.length; this.t = 0; this.live = live;
      this.shops = shops.map(sh => {
        const st = stats(sh.type, sh.up), p = cellPos(sh.col, sh.row);
        return { ref: sh, type: sh.type, st, x: p.x, lat: sh.side * p.d, d: p.d, rate: st.rate, range: st.range, dmgMul: 1, target: null, targets: [], dealt: 0, xin: 1, xout: -1 };
      });
      // знамёна не складываются: на башню действует самое сильное знамя рядом
      for (const o of this.shops) {
        if (o.st.aura) continue;
        let dmg = 0, rng = 0;
        for (const a of this.shops) if (a.st.aura && Math.sqrt((a.x - o.x) * (a.x - o.x) + (a.lat - o.lat) * (a.lat - o.lat)) <= a.st.aura.r + EPS) { dmg = Math.max(dmg, a.st.aura.dmg); rng = Math.max(rng, a.st.aura.range); }
        o.dmgMul += dmg; o.range += rng;
      }
      for (const s of this.shops) if (s.rate > 0 && s.range > s.d) { const h = Math.sqrt(s.range * s.range - s.d * s.d); s.xin = s.x - h; s.xout = s.x + h; }
      this.pending = buyers.slice().sort((a, b) => a.spawn - b.spawn || a.id - b.id);
      this.pi = 0; this.active = []; this.income = 0; this.unmet = 0; this.comp = 0; this.sat = 0;
    }
    finished() { return this.pi >= this.pending.length && this.active.length === 0; }
    // бронебойные болты вдвое уменьшают штраф брони (×0.6 становится ×0.8)
    hitMul(s, b) { const m = vsArmor(s.st.atk, b.type); if (m >= 1 || !s.st.pierceArmor) return m; return s.st.pierceArmor === 'full' ? 1 : 1 - (1 - m) / 2; }
    // brittle — «хрупкость» от снежной башни: цель получает больше урона от всех
    hurt(s, b, dmg) { if (b.left <= EPS) return; dmg *= 1 + (b.brittle || 0); b.left -= dmg; b.hit = true; s.dealt += dmg; }
    step() {
      const dt = this.dt, ev = [], act = this.active;
      while (this.pi < this.pending.length && this.pending[this.pi].spawn <= this.t + EPS) {
        const b = this.pending[this.pi++];
        b.x = b.speed * (this.t - b.spawn); b.left = b.desire; b.state = 'walking'; b.burnT = 0; b.burnDps = 0; act.push(b);
      }
      for (const b of act) { b.slow = 1; b.hit = false; b.brittle = b.brittleNext || 0; b.brittleNext = 0; }
      for (const s of this.shops) {
        s.targets = [];
        if (s.rate <= 0) continue;
        const inR = b => b.left > EPS && b.x >= s.xin && b.x <= s.xout;
        const st = s.st, dmg0 = s.rate * s.dmgMul * dt;
        if (st.aoe) { // бьёт всех в зоне
          for (const b of act) if (inR(b)) {
            this.hurt(s, b, dmg0 * this.hitMul(s, b)); s.targets.push(b);
            if (st.slow) b.slow = Math.min(b.slow, st.slow);
            if (st.brittle) b.brittleNext = Math.max(b.brittleNext, st.brittle);
          }
          if (st.kb) { // громовой молот: раз в несколько секунд отбрасывает всех назад (кроме вожаков)
            s.kbT = (s.kbT || 0) + dt;
            if (s.targets.length && s.kbT >= st.kb.every) {
              s.kbT = 0; s.kbAt = this.t;
              for (const b of s.targets) if (b.type !== 'boss' && b.type !== 'golem' && (b.kbN || 0) < 3) { b.kbN = (b.kbN || 0) + 1; b.x = Math.max(0, b.x - st.kb.dist); }
            }
          }
          continue;
        }
        const n = st.targets || 1;
        if (n === 1) {
          let tg = s.target;
          if (tg && !(tg.state === 'walking' && inR(tg))) tg = null;
          if (!tg) for (const b of act) if (inR(b) && (!tg || b.x > tg.x || (b.x === tg.x && b.id < tg.id))) tg = b;
          s.target = tg; if (tg) s.targets.push(tg);
        } else {
          s.targets = act.filter(inR).sort((a, b) => b.x - a.x || a.id - b.id).slice(0, n);
          s.target = s.targets[0] || null;
        }
        for (const tg of s.targets.slice()) {
          this.hurt(s, tg, dmg0 * this.hitMul(s, tg));
          if (st.execute && tg.left > EPS && tg.left < st.execute * tg.desire && tg.type !== 'boss') { s.dealt += tg.left; tg.left = 0; }
          if (st.slow) tg.slow = Math.min(tg.slow, st.slow);
          if (st.brittle) tg.brittleNext = Math.max(tg.brittleNext, st.brittle);
          if (st.burn) { tg.burnT = st.burn.t; tg.burnDps = Math.max(tg.burnDps, st.burn.dps * s.dmgMul); }
          if (st.splash) for (const o of act) if (o !== tg && o.left > EPS && Math.abs(o.x - tg.x) <= st.splash.r) {
            this.hurt(s, o, dmg0 * st.splash.k * this.hitMul(s, o));
            if (st.burn && st.burnAll) { o.burnT = st.burn.t; o.burnDps = Math.max(o.burnDps, st.burn.dps * s.dmgMul); }
          }
          if (st.line) for (const o of act) if (o !== tg && o.left > EPS && o.x < tg.x && o.x >= tg.x - st.line.len) this.hurt(s, o, dmg0 * st.line.k * this.hitMul(s, o)); // болт баллисты прошивает колонну
          if (st.chain) {
            const near = act.filter(o => o !== tg && o.left > EPS && Math.abs(o.x - tg.x) <= st.chain.r).sort((a, b) => Math.abs(a.x - tg.x) - Math.abs(b.x - tg.x) || a.id - b.id).slice(0, st.chain.n - 1);
            for (const o of near) { this.hurt(s, o, dmg0 * st.chain.k * this.hitMul(s, o)); s.targets.push(o); }
          }
        }
      }
      for (const b of act) if (b.burnT > 0 && b.left > EPS) { b.left -= b.burnDps * vsArmor('siege', b.type) * dt; b.burnT -= dt; }
      for (const b of act) { // способности врагов
        if (b.left <= EPS) continue;
        const B = BAL.buyers[b.type];
        if (B.regen) b.left = Math.min(b.desire, b.left + B.regen * b.desire * dt);
        if (b.heal) for (const o of act) if (o !== b && o.left > EPS && Math.abs(o.x - b.x) <= B.heal.r) o.left = Math.min(o.desire, o.left + b.heal * dt);
      }
      const still = [];
      for (const b of act) {
        if (b.left <= EPS) { b.left = 0; b.state = 'satisfied'; this.income += b.wallet; this.sat++; ev.push({ k: 'sat', b }); continue; }
        const B = BAL.buyers[b.type];
        // защита от бесконечной волны: после 4 минут враги бегут вперёд, не замедляясь
        const rush = this.t > 240;
        const sp = b.speed * (B.unslowable || rush ? 1 : b.slow) * (B.rage && b.left < b.desire * 0.5 ? B.rage : 1) * (rush ? 2 : 1);
        b.x += sp * dt;
        if (b.x >= this.L - EPS) { b.state = 'complainer'; this.comp++; this.unmet += b.left; ev.push({ k: 'comp', b }); continue; }
        still.push(b);
      }
      this.active = still;
      this.t += dt;
      return ev;
    }
    run(maxT = 600) { while (!this.finished() && this.t < maxT) this.step(); return this; }
  }

  // ---------------------------------------------------------------- состояние матча
  function newSide(name, isBot) {
    return {
      name, isBot, coins: BAL.eco.startCoins, influence: BAL.eco.startInfluence, conn: 0, bonus: 0,
      trust: BAL.council.trust, trustMax: BAL.council.trust, upg: { reception: 0, authority: 0, heralds: 0 },
      shops: [], nextId: 1, ordered: [], incoming: [], earnedTotal: 0, history: [],
      street: null, council: null, stats: null,
    };
  }
  function newGame(seed) {
    const g = { day: 1, phase: 'morning', rs: (seed >>> 0) || 12345, morningLeft: BAL.eco.morningTime, dayTime: 0,
             sides: [newSide('Вы', false), newSide('Бот', true)], zeroAt: [null, null], over: null, fx: [] };
    snapMorning(g); return g;
  }
  // Что видно о сопернике в начале подготовки: его кристаллы и башни после прошлой волны
  function snapMorning(g) { g.snap = g.sides.map(s => ({ influence: s.influence, shops: s.shops.map(x => Object.assign({}, x)) })); }
  const shopAt = (s, col, side, row) => s.shops.find(x => x.col === col && x.side === side && x.row === row);
  const ok = (msg) => ({ ok: true, msg }), no = (msg) => ({ ok: false, msg });
  // Уровни башни: false (1) → 'a' или 'b' (2) → 'a2' или 'b2' (3)
  const level = up => !up ? 1 : up.length === 1 ? 2 : 3;
  function nextUp(up, branch) {
    if (!up) return branch === 'a' || branch === 'b' ? branch : null;
    return up === 'a' || up === 'b' ? up + '2' : null;
  }
  const refund = (g, sh) => sh.builtDay === g.day ? sh.invested : Math.floor(sh.invested / 2);

  function act(g, si, a) {
    if (g.phase !== 'morning') return no('Строить можно только во время подготовки');
    const s = g.sides[si];
    switch (a.kind) {
      case 'build': {
        const S = BAL.shops[a.type]; if (!S) return no('Нет такой башни');
        if (a.row < 1 || a.row > BAL.street.rows || a.col < 0 || a.col >= BAL.street.length) return no('Нет такой клетки');
        if (shopAt(s, a.col, a.side, a.row)) return no('Клетка занята');
        if (s.coins < S.cost) return no('Не хватает золота');
        s.coins -= S.cost;
        const sh = { id: s.nextId++, type: a.type, up: false, col: a.col, side: a.side, row: a.row, builtDay: g.day, invested: S.cost };
        s.shops.push(sh); return ok(sh);
      }
      case 'upgrade': {
        const sh = s.shops.find(x => x.id === a.id); if (!sh) return no('Нет башни');
        const next = nextUp(sh.up, a.branch);
        if (!next) return no(sh.up ? 'Башня уже на третьем уровне' : 'Выберите улучшение');
        const U = BAL.shops[sh.type].ups[next];
        if (s.coins < U.cost) return no('Не хватает золота');
        s.coins -= U.cost; sh.up = next; sh.invested += U.cost; return ok(sh);
      }
      case 'sell': {
        const i = s.shops.findIndex(x => x.id === a.id); if (i < 0) return no('Нет башни');
        const r = refund(g, s.shops[i]); s.coins += r; s.shops.splice(i, 1); return ok(r);
      }
      case 'conn': {
        const c = BAL.eco.connCost(s.conn); if (s.coins < c) return no('Не хватает золота');
        s.coins -= c; s.conn++; return ok();
      }
      case 'intrigue': {
        const I = INTR[a.id]; if (!I) return no('Нет такого наёмника');
        if (s.influence < I.cost) return no('Не хватает кристаллов');
        s.influence -= I.cost; s.ordered.push(I.id); s.bonus += I.bonus; return ok();
      }
      case 'council': {
        const U = BAL.council.upgrades[a.id], lv = s.upg[a.id];
        if (!U || lv >= U.costs.length) return no('Максимальный уровень');
        if (s.influence < U.costs[lv]) return no('Не хватает кристаллов');
        s.influence -= U.costs[lv]; s.upg[a.id]++; s.bonus += U.bonus || 0; // как в Legion TD: улучшение Короля тоже даёт доход
        if (a.id === 'authority') { const d = U.values[lv + 1] - U.values[lv]; s.trustMax += d; s.trust += d; }
        return ok();
      }
    }
    return no('Неизвестное действие');
  }

  function startDay(g) {
    g.sides.forEach((s, i) => {
      const o = g.sides[1 - i];
      s.incoming = o.ordered.slice();
      s.street = new Street(s.shops, dayBuyers(g.day, s.incoming, 1 - i), BAL.dt, true);
      s.council = { queue: [], serving: null, left: 0, total: 0, final: null, done: false };
      s.stats = { earned: 0, sat: 0, comp: 0, trustLost: 0, rewards: 0, left: 0, buyers: s.street.pending.length, spawnT: {}, leakT: {} };
      for (const b of s.street.pending) s.stats.spawnT[b.type] = (s.stats.spawnT[b.type] || 0) + 1;
    });
    g.sides.forEach(s => { s.ordered = []; });
    g.phase = 'day'; g.dayTime = 0; g.zeroAt = [null, null]; g.fx = [];
  }

  function tick(g) {
    if (g.phase !== 'day') return;
    const dt = BAL.dt;
    g.sides.forEach((s, i) => {
      const c = s.council; if (c.done) return;
      if (!s.street.finished()) {
        for (const e of s.street.step()) {
          const b = e.b;
          if (e.k === 'sat') {
            s.coins += b.wallet; s.earnedTotal += b.wallet; s.stats.earned += b.wallet; s.stats.sat++;
            g.fx.push({ side: i, kind: 'coin', x: b.x, v: b.wallet, t: 0, id: b.id, type: b.type });
          } else {
            s.stats.comp++; c.queue.push(b); s.stats.leakT[b.type] = (s.stats.leakT[b.type] || 0) + 1;
            g.fx.push({ side: i, kind: 'comp', x: b.x, t: 0, id: b.id });
            if (b.from != null) { // награду за прорвавшегося наёмника получает тот, кто его нанял
              const o = g.sides[b.from]; o.coins += b.wallet; o.earnedTotal += b.wallet; o.stats.rewards += b.wallet;
            }
          }
        }
      }
      if (!c.serving && c.queue.length) { c.serving = c.queue.shift(); c.total = c.left = BAL.buyers[c.serving.type].serve / BAL.council.upgrades.reception.values[s.upg.reception]; }
      let loss = 0;
      if (c.serving) loss += BAL.buyers[c.serving.type].drain;
      for (const b of c.queue) loss += BAL.buyers[b.type].drain;
      loss *= dt; s.trust -= loss; s.stats.trustLost += loss;
      if (c.serving) { c.left -= dt; if (c.left <= 0) c.serving = null; }
      if (s.street.finished()) {
        if (!c.serving && !c.queue.length) c.done = true;
        else {
          if (c.final == null) c.final = BAL.council.finalTime;
          c.final -= dt;
          if (c.final <= 0) {
            const rest = (c.serving ? [c.serving] : []).concat(c.queue);
            const pen = rest.reduce((a, b) => a + BAL.buyers[b.type].penalty, 0);
            s.trust -= pen; s.stats.trustLost += pen; s.stats.left = rest.length;
            c.queue = []; c.serving = null; c.done = true; c.final = 0;
          }
        }
      }
      if (s.trust <= 0 && g.zeroAt[i] == null) g.zeroAt[i] = g.dayTime;
    });
    g.dayTime += dt;
    for (const f of g.fx) f.t += dt;
    g.fx = g.fx.filter(f => f.t < 1.6);
    const z = g.zeroAt;
    if (z[0] != null || z[1] != null) {
      g.sides.forEach(s => { s.trust = Math.max(0, s.trust); });
      if (z[0] != null && z[1] != null) return finish(g, null, 'Оба Короля пали одновременно');
      const loser = z[0] != null ? 0 : 1;
      return finish(g, 1 - loser, loser === 0 ? 'Ваш Король пал' : 'Король соперника пал');
    }
    if (g.sides.every(s => s.council.done)) evening(g);
  }

  function evening(g) {
    g.sides.forEach(s => {
      const inc = BAL.eco.baseIncome + s.bonus, infl = BAL.eco.influencePerDay + s.conn;
      s.coins += inc; s.earnedTotal += inc; s.influence += infl;
      const regen = Math.min(BAL.council.upgrades.heralds.values[s.upg.heralds], s.trustMax - s.trust);
      s.trust += Math.max(0, regen);
      s.history.push(Object.assign({ day: g.day, income: inc, infl, regen: Math.max(0, regen), incoming: s.incoming.slice() }, s.stats));
      s.street = null;
    });
    g.phase = 'evening';
    if (g.day >= DAYS) {
      const [a, b] = g.sides, ta = Math.round(a.trust * 10), tb = Math.round(b.trust * 10);
      if (ta !== tb) return finish(g, ta > tb ? 0 : 1, 'Все волны отбиты: ' + (ta > tb ? 'ваш Король' : 'Король соперника') + ' здоровее');
      const ea = Math.round(a.earnedTotal), eb = Math.round(b.earnedTotal);
      if (ea !== eb) return finish(g, ea > eb ? 0 : 1, 'Здоровье Королей равное, решило золото');
      return finish(g, null, 'Здоровье и золото равны');
    }
  }
  function nextMorning(g) {
    if (g.phase !== 'evening' || g.over) return;
    g.day++; g.phase = 'morning'; g.morningLeft = BAL.eco.morningTime; snapMorning(g);
  }
  function finish(g, winner, why) { g.phase = 'over'; g.over = { winner, why }; }

  // ---------------------------------------------------------------- бот
  // Бот видит ту же волну, что и игрок, и подбирает башни перебором с симуляцией этой волны.
  function evalShops(shops, day, margin, threat) {
    const st = new Street(shops, dayBuyers(day, threat || [], 0, margin), 0.1, false).run();
    return st.income - 2.5 * st.unmet - 3 * st.comp;
  }
  function candidateCells(s) {
    const free = allCells().filter(c => !shopAt(s, c.col, c.side, c.row));
    free.sort((a, b) => (a.row - b.row) * 3 + Math.abs(a.col - 4.5) - Math.abs(b.col - 4.5) || a.side - b.side);
    return free.filter(c => c.row === 1).slice(0, 3).concat(free.filter(c => c.row === 2).slice(0, 2));
  }
  function capacity(s) { // урон в секунду по каждому виду врага
    const cap = {};
    for (const bt of Object.keys(BAL.buyers)) cap[bt] = s.shops.reduce((a, sh) => { const st = stats(sh.type, sh.up); return a + (st.atk ? st.rate * vsArmor(st.atk, bt) : 0); }, 0);
    return cap;
  }
  // opts.types — какие башни боту можно строить (для анализа стратегий), opts.noMercs — не нанимать наёмников
  function botMorning(g, si, style, opts) {
    style = style || 'balanced'; opts = opts || {};
    const allowed = opts.types || TYPES;
    const s = g.sides[si], o = (g.snap && g.snap[1 - si]) || g.sides[1 - si], day = g.day, U = BAL.council.upgrades;
    const aggro = style === 'aggressive' ? 1 : style === 'defensive' ? 0.35 : 0.7;
    // 1. Защита Короля (кристаллы)
    const low = s.trust < s.trustMax * (style === 'defensive' ? 0.9 : 0.7);
    if (low) {
      for (const id of ['reception', 'heralds', 'authority']) {
        const lv = s.upg[id]; if (lv < 3 && s.influence >= U[id].costs[lv]) { act(g, si, { kind: 'council', id }); break; }
      }
    }
    // 2. Башни под эту волну (жадный перебор с симуляцией)
    const margin = 1.15;
    const can = BAL.intrigues.filter(I => I.cost <= o.influence).pop();
    const threat = can && day <= 3 ? [can.id] : [];
    for (let iter = 0; iter < 7; iter++) {
      const base = evalShops(s.shops, day, margin, threat);
      let best = null;
      const consider = (a, cost, shops) => {
        if (cost > s.coins) return;
        const gain = evalShops(shops, day, margin, threat) - base;
        const v = gain / cost;
        if (gain > 1 && (!best || v > best.v)) best = { a, v };
      };
      for (const c of candidateCells(s)) for (const t of allowed) {
        const st = stats(t, false);
        if (c.row === 2 && !st.aura && st.range < 3) continue;
        consider({ kind: 'build', type: t, col: c.col, side: c.side, row: c.row }, BAL.shops[t].cost,
          s.shops.concat([{ type: t, up: false, col: c.col, side: c.side, row: c.row }]));
      }
      for (const sh of s.shops) for (const br of (sh.up ? [null] : ['a', 'b'])) {
        const nx = nextUp(sh.up, br); if (!nx) continue;
        consider({ kind: 'upgrade', id: sh.id, branch: br }, BAL.shops[sh.type].ups[nx].cost, s.shops.map(x => x === sh ? Object.assign({}, x, { up: nx }) : x));
      }
      if (!best) break;
      act(g, si, best.a);
    }
    // 3. Шахты — вложение в будущее
    const want = style === 'aggressive' ? 4 : 3;
    if (day <= 6 && s.conn < want && s.coins >= BAL.eco.connCost(s.conn) + 25) act(g, si, { kind: 'conn' });
    // 4. Много золота: строим универсальные башни про запас
    for (let k = 0; k < 4 && s.coins > 150; k++) {
      const up = s.shops.find(x => nextUp(x.up, 'a') && BAL.shops[x.type].ups[nextUp(x.up, 'a')].cost < s.coins - 60);
      if (up && (k % 2 || !candidateCells(s).length)) {
        // ветку выбираем по пользе против этой волны; при равенстве — по номеру башни, чтобы были обе
        let br = 'a';
        if (!up.up) {
          const sc = b => evalShops(s.shops.map(x => x === up ? Object.assign({}, x, { up: b }) : x), day, margin, threat);
          const va = sc('a'), vb = sc('b');
          br = va > vb + 1 ? 'a' : vb > va + 1 ? 'b' : (up.id % 2 ? 'a' : 'b');
        }
        act(g, si, { kind: 'upgrade', id: up.id, branch: br }); continue;
      }
      const c = candidateCells(s)[0]; if (!c) break;
      const pref = (c.row === 2 ? ['ballista', 'catapult', 'banner'] : ['catapult', 'mage', 'stone', 'archer', 'frost', 'ballista']).filter(t => allowed.includes(t));
      const t = pref.length ? pref[s.shops.length % pref.length] : allowed[0];
      if (c.row === 2 && !stats(t, false).aura && stats(t, false).range < 3) break;
      if (s.coins - BAL.shops[t].cost > 60) act(g, si, { kind: 'build', type: t, col: c.col, side: c.side, row: c.row }); else break;
    }
    // 5. Наёмники: бьём туда, где у соперника мало урона по этой броне
    if (day >= 2 && !opts.noMercs && rand(g) < aggro) {
      const reserve = low ? 3 : 0, cap = capacity(o);
      for (let k = 0; k < 2; k++) {
        const opts = BAL.intrigues.filter(I => I.cost <= s.influence - reserve);
        if (!opts.length) break;
        let best = null, bv = -1;
        for (const I of opts) {
          const bt = I.groups[I.groups.length - 1][0], v = I.cost * (1 + 6 / (1 + cap[bt])) * (0.85 + 0.3 * rand(g));
          if (v > bv) { bv = v; best = I; }
        }
        act(g, si, { kind: 'intrigue', id: best.id });
        if (rand(g) > aggro) break;
      }
    }
    // 6. Остаток кристаллов — Королю
    for (const id of ['reception', 'heralds', 'authority']) {
      const lv = s.upg[id];
      if (lv < 3 && s.influence >= U[id].costs[lv] + (style === 'aggressive' ? 6 : 2)) act(g, si, { kind: 'council', id });
    }
  }

  return { BAL, ARMOR, ATTACK, TYPES, INTR, DAYS, Street, newGame, act, startDay, tick, evening, nextMorning, botMorning,
           waveSummary, dayBuyers, stats, cellPos, mult, vsArmor, allCells, shopAt, refund, capacity, rand, level, nextUp };
})();
if (typeof module !== 'undefined') module.exports = Core;
