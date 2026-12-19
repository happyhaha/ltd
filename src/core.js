// Застава — ядро игры 1×1 в духе lane TD (без графики). Работает в браузере и в Node.
const Core = (function () {
  'use strict';
  const TYPES = ['archer', 'cannon', 'mage'];
  const EPS = 1e-9;
  const INF = 1e9; // у башен нет запаса: стреляют сколько угодно

  // ---------------------------------------------------------------- баланс (черновик)
  // rate = урон в секунду, range = дальность в клетках.
  const BAL = {
    street: { length: 10, rows: 2, road: 1 },
    dt: 0.05,
    mult: { fast: 1.5, normal: 1.0, slightly_slower: 0.75, slow: 0.5 },
    shops: {
      archer: { name: 'Лучники', what: 'дешёвая, быстрая, бьёт недалеко', cost: 30, up: 25, base: { rate: 1.6, range: 2.1, stock: INF }, upg: { rate: 2.4, range: 2.3, stock: INF } },
      cannon: { name: 'Пушка',   what: 'бьёт далеко и задевает соседних врагов', cost: 40, up: 35, base: { rate: 1.5, range: 3.0, stock: INF }, upg: { rate: 2.2, range: 3.6, stock: INF },
                splash: { r: 0.8, k: 0.35 } },
      mage:   { name: 'Маг',     what: 'сильный урон, замедляет цель', cost: 70, up: 55, base: { rate: 2.8, range: 2.4, stock: INF }, upg: { rate: 4.0, range: 2.7, stock: INF },
                slow: 0.75 },
    },
    // desire = здоровье, wallet = награда за убийство, serve = сколько Король бьётся с прорвавшимся,
    // drain = урон Королю в секунду, пока враг ждёт, penalty = урон, если враг остался к концу волны
    buyers: {
      goblin:  { name: 'Гоблин',  plural: 'гоблинов', armor: 'лёгкая броня',     desire: 6,  speed: 1.0,  wallet: 2.5, serve: 1.6, drain: 0.8, penalty: 3,
                 prefs: { archer: 'fast', cannon: 'slightly_slower', mage: 'slow' } },
      knight:  { name: 'Латник',  plural: 'латников', armor: 'тяжёлая броня',    desire: 10, speed: 0.9,  wallet: 4.5, serve: 2.0, drain: 0.8, penalty: 4,
                 prefs: { cannon: 'fast', archer: 'normal', mage: 'slightly_slower' } },
      warlock: { name: 'Колдун',  plural: 'колдунов', armor: 'магическая защита', desire: 18, speed: 0.75, wallet: 9, serve: 3.0, drain: 1.2, penalty: 6,
                 prefs: { mage: 'fast', cannon: 'normal', archer: 'slow' } },
      boss:    { name: 'Тролль-вожак', plural: 'троллей', armor: 'без слабостей', desire: 80, speed: 0.5, wallet: 45, serve: 5.5, drain: 2.5, penalty: 14,
                 prefs: { archer: 'normal', cannon: 'normal', mage: 'normal' } },
    },
    waves: {
      interval: 1.2, fairInterval: 6, desireGrowth: 0.38, walletGrowth: 0.12,
      days: [
        { groups: [['goblin', 8]] },
        { groups: [['knight', 7]] },
        { groups: [['goblin', 10], ['knight', 4]] },
        { groups: [['warlock', 4]] },
        { groups: [['boss', 1]], fair: true },
        { groups: [['goblin', 20]] },
        { groups: [['knight', 9], ['warlock', 4]] },
        { groups: [['warlock', 9]] },
        { groups: [['goblin', 24], ['knight', 6]] },
        { groups: [['boss', 2]], fair: true },
      ],
    },
    // coins = золото, influence = кристаллы, conn = шахты
    eco: { startCoins: 120, baseIncome: 20, startInfluence: 2, influencePerDay: 2, morningTime: 60,
           connCost: n => 30 + 20 * n },
    intrigues: [
      { id: 'pack',    name: 'Стая гоблинов',  cost: 2, bonus: 3,  groups: [['goblin', 4]], what: '4 гоблина' },
      { id: 'squad',   name: 'Отряд латников', cost: 3, bonus: 4,  groups: [['knight', 3]], what: '3 латника' },
      { id: 'elder',   name: 'Старый колдун',  cost: 4, bonus: 5,  groups: [['warlock', 1]], mul: 2, what: '1 колдун, вдвое крепче обычного' },
      { id: 'horde',   name: 'Орда',           cost: 6, bonus: 8,  groups: [['goblin', 10]], what: '10 гоблинов' },
      { id: 'troll',   name: 'Тролль',         cost: 8, bonus: 10, groups: [['boss', 1]], mul: 0.75, what: '1 тролль, очень крепкий' },
    ],
    council: {
      trust: 100, finalTime: 10,
      upgrades: {
        reception: { name: 'Меч короля', what: 'Король быстрее добивает прорвавшихся', costs: [3, 5, 8], values: [1, 1.4, 1.9, 2.5] },
        authority: { name: 'Стены',      what: '+15 к здоровью Короля и его максимуму', costs: [3, 5, 8], values: [0, 15, 30, 45] },
        heralds:   { name: 'Лекари',     what: 'Каждый вечер лечат Короля',            costs: [3, 5, 8], values: [0, 3, 6, 9] },
      },
    },
  };
  const INTR = Object.fromEntries(BAL.intrigues.map(i => [i.id, i]));
  const DAYS = BAL.waves.days.length;

  // ---------------------------------------------------------------- утилиты
  function rand(g) { // mulberry32, состояние хранится в g.rs (сериализуемо)
    g.rs = (g.rs + 0x6D2B79F5) | 0; let t = g.rs;
    t = Math.imul(t ^ (t >>> 15), 1 | t); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const stats = (type, up) => up ? BAL.shops[type].upg : BAL.shops[type].base;
  const cellPos = (col, row) => ({ x: col + 0.5, d: BAL.street.road / 2 + row - 0.5 });
  const mult = (bt, st) => BAL.mult[BAL.buyers[bt].prefs[st]];
  function allCells() {
    const r = [];
    for (let c = 0; c < BAL.street.length; c++) for (const s of [-1, 1]) for (let w = 1; w <= BAL.street.rows; w++) r.push({ col: c, side: s, row: w });
    return r;
  }
  const dayScale = d => 1 + BAL.waves.desireGrowth * (d - 1);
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
  function makeBuyers(groups, day, interval, offset, from) {
    const ds = dayScale(day), ws = walletScale(day);
    return interleave(groups).map((g, i) => {
      const B = BAL.buyers[g.type], m = g.mul || 1;
      return { type: g.type, spawn: offset + i * interval, speed: B.speed, desire: B.desire * ds * m, wallet: B.wallet * ws * m, from, intr: g.intr || null };
    });
  }
  // Покупатели дня: обычная волна + подосланные соперником (from = индекс заказчика)
  function dayBuyers(day, incoming, from, margin) {
    const w = BAL.waves.days[day - 1];
    let list = makeBuyers(w.groups.map(([type, count]) => ({ type, count })), day, w.fair ? BAL.waves.fairInterval : BAL.waves.interval, 0, null);
    if (incoming && incoming.length) {
      const gs = [];
      for (const id of incoming) for (const [type, count] of INTR[id].groups) gs.push({ type, count, mul: INTR[id].mul || 1, intr: id });
      list = list.concat(makeBuyers(gs, day, BAL.waves.interval, 0.6, from));
    }
    list.sort((a, b) => a.spawn - b.spawn);
    list.forEach((b, i) => { b.id = i; if (margin) { b.desire *= margin; } });
    return list;
  }
  function waveSummary(day) {
    const w = BAL.waves.days[day - 1];
    return { fair: !!w.fair, groups: w.groups.map(([t, n]) => ({ type: t, count: n, desire: BAL.buyers[t].desire * dayScale(day) })) };
  }

  // ---------------------------------------------------------------- симуляция улицы (раздел 5 правил)
  class Street {
    constructor(shops, buyers, dt, live) {
      this.dt = dt; this.L = BAL.street.length; this.t = 0; this.live = live;
      this.shops = shops.map(sh => {
        const st = stats(sh.type, sh.up), p = cellPos(sh.col, sh.row);
        let xin = 1, xout = -1;
        if (st.range > p.d) { const h = Math.sqrt(st.range * st.range - p.d * p.d); xin = p.x - h; xout = p.x + h; }
        return { ref: sh, type: sh.type, rate: st.rate, xin, xout, stock: sh.stock, target: null, sold: 0 };
      });
      this.pending = buyers.slice().sort((a, b) => a.spawn - b.spawn || a.id - b.id);
      this.pi = 0; this.active = []; this.income = 0; this.unmet = 0; this.comp = 0; this.sat = 0;
    }
    finished() { return this.pi >= this.pending.length && this.active.length === 0; }
    step() {
      const dt = this.dt, ev = [];
      while (this.pi < this.pending.length && this.pending[this.pi].spawn <= this.t + EPS) {
        const b = this.pending[this.pi++];
        b.x = b.speed * (this.t - b.spawn); b.left = b.desire; b.state = 'walking'; this.active.push(b);
      }
      const groups = new Map();
      for (const s of this.shops) {
        if (s.stock <= EPS) { s.target = null; continue; }
        let tg = s.target;
        if (tg && !(tg.state === 'walking' && tg.left > EPS && tg.x >= s.xin && tg.x <= s.xout)) tg = null;
        if (!tg) {
          for (const b of this.active) if (b.x >= s.xin && b.x <= s.xout && b.left > EPS && (!tg || b.x > tg.x || (b.x === tg.x && b.id < tg.id))) tg = b;
        }
        s.target = tg;
        if (tg) { if (!groups.has(tg)) groups.set(tg, []); groups.get(tg).push(s); }
      }
      for (const b of this.active) b.slowed = false;
      for (const s of this.shops) s.splashAt = null;
      for (const [b, shops] of groups) {
        for (const s of shops) {
          const S = BAL.shops[s.type];
          if (S.slow) b.slowed = true;
          if (S.splash) { // пушка задевает соседних врагов
            s.splashAt = b.x;
            for (const o of this.active) if (o !== b && o.left > EPS && Math.abs(o.x - b.x) <= S.splash.r)
              o.left = Math.max(0, o.left - s.rate * mult(o.type, s.type) * S.splash.k * dt);
          }
        }
        const contrib = shops.map(s => Math.min(s.rate * mult(b.type, s.type) * dt, s.stock));
        const total = contrib.reduce((a, c) => a + c, 0);
        if (total <= 0) continue;
        const k = total > b.left ? b.left / total : 1;
        shops.forEach((s, i) => { const g = contrib[i] * k; s.stock -= g; s.sold += g; });
        b.left = k < 1 ? 0 : b.left - total;
        if (b.left <= EPS) b.left = 0;
      }
      const still = [];
      for (const b of this.active) {
        if (b.left <= 0) { b.state = 'satisfied'; this.income += b.wallet; this.sat++; ev.push({ k: 'sat', b }); continue; }
        b.x += b.speed * (b.slowed ? BAL.shops.mage.slow : 1) * dt;
        if (b.x >= this.L - EPS) { b.state = 'complainer'; this.comp++; this.unmet += b.left; ev.push({ k: 'comp', b }); continue; }
        still.push(b);
      }
      this.active = still;
      for (const s of this.shops) { if (s.stock <= EPS) s.stock = 0; if (this.live) s.ref.stock = s.stock; }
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
    return { day: 1, phase: 'morning', rs: (seed >>> 0) || 12345, morningLeft: BAL.eco.morningTime, dayTime: 0,
             sides: [newSide('Вы', false), newSide('Бот', true)], zeroAt: [null, null], over: null, fx: [] };
  }
  const shopAt = (s, col, side, row) => s.shops.find(x => x.col === col && x.side === side && x.row === row);
  const ok = (msg) => ({ ok: true, msg }), no = (msg) => ({ ok: false, msg });
  const refund = (g, sh) => sh.builtDay === g.day ? sh.invested : Math.floor(sh.invested / 2);

  function act(g, si, a) {
    if (g.phase !== 'morning') return no('Строить можно только во время подготовки');
    const s = g.sides[si];
    switch (a.kind) {
      case 'build': {
        const S = BAL.shops[a.type];
        if (a.row < 1 || a.row > BAL.street.rows || a.col < 0 || a.col >= BAL.street.length) return no('Нет такой клетки');
        if (shopAt(s, a.col, a.side, a.row)) return no('Клетка занята');
        if (s.coins < S.cost) return no('Не хватает золота');
        s.coins -= S.cost;
        const sh = { id: s.nextId++, type: a.type, up: false, col: a.col, side: a.side, row: a.row, builtDay: g.day, invested: S.cost, stock: S.base.stock };
        s.shops.push(sh); return ok(sh);
      }
      case 'upgrade': {
        const sh = s.shops.find(x => x.id === a.id); if (!sh) return no('Нет башни');
        if (sh.up) return no('Башню можно улучшить только один раз');
        const c = BAL.shops[sh.type].up; if (s.coins < c) return no('Не хватает золота');
        s.coins -= c; sh.up = true; sh.invested += c; sh.stock = BAL.shops[sh.type].upg.stock; return ok(sh);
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
        s.influence -= U.costs[lv]; s.upg[a.id]++;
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
      s.stats = { earned: 0, sat: 0, comp: 0, trustLost: 0, rewards: 0, left: 0, buyers: s.street.pending.length };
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
            g.fx.push({ side: i, kind: 'coin', x: b.x, v: b.wallet, t: 0, id: b.id });
          } else {
            s.stats.comp++; c.queue.push(b);
            g.fx.push({ side: i, kind: 'comp', x: b.x, t: 0, id: b.id });
            if (b.from != null) { // награду за подосланного жалобщика получает заказчик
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
      for (const sh of s.shops) sh.stock = stats(sh.type, sh.up).stock;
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
    g.day++; g.phase = 'morning'; g.morningLeft = BAL.eco.morningTime;
  }
  function finish(g, winner, why) { g.phase = 'over'; g.over = { winner, why }; }

  // ---------------------------------------------------------------- бот
  function evalShops(shops, day, margin, threat) {
    const st = new Street(shops.map(s => Object.assign({}, s, { stock: stats(s.type, s.up).stock })), dayBuyers(day, threat || [], 0, margin), 0.1, false).run();
    return st.income - 2.5 * st.unmet - 3 * st.comp;
  }
  function candidateCells(s) {
    const free = allCells().filter(c => !shopAt(s, c.col, c.side, c.row));
    free.sort((a, b) => (a.row - b.row) * 3 + Math.abs(a.col - 4.5) - Math.abs(b.col - 4.5));
    const near = free.filter(c => c.row === 1).slice(0, 4), far = free.filter(c => c.row === 2).slice(0, 2);
    return near.concat(far);
  }
  function capacity(s) { // скорость обслуживания по видам покупателей
    const cap = {};
    for (const bt of Object.keys(BAL.buyers)) cap[bt] = s.shops.reduce((a, sh) => a + stats(sh.type, sh.up).rate * mult(bt, sh.type), 0);
    return cap;
  }
  function botMorning(g, si, style) {
    style = style || 'balanced';
    const s = g.sides[si], o = g.sides[1 - si], day = g.day, U = BAL.council.upgrades;
    const aggro = style === 'aggressive' ? 1 : style === 'defensive' ? 0.35 : 0.7;
    // 1. Защита Совета (влияние)
    const low = s.trust < s.trustMax * (style === 'defensive' ? 0.9 : 0.7);
    if (low) {
      for (const id of ['reception', 'heralds', 'authority']) {
        const lv = s.upg[id]; if (lv < 3 && s.influence >= U[id].costs[lv]) { act(g, si, { kind: 'council', id }); break; }
      }
    }
    // 2. Лавки под завтрашнюю волну (жадный перебор с симуляцией)
    const margin = 1.15;
    // бот ждёт самую дорогую интригу, на которую у соперника хватает влияния
    const can = BAL.intrigues.filter(I => I.cost <= o.influence).pop();
    const threat = can && day <= 3 ? [can.id] : [];
    for (let iter = 0; iter < 8; iter++) {
      const base = evalShops(s.shops, day, margin, threat);
      let best = null;
      const consider = (a, cost, shops) => {
        if (cost > s.coins) return;
        const gain = evalShops(shops, day, margin, threat) - base;
        const v = gain / cost;
        if (gain > 1 && (!best || v > best.v)) best = { a, v };
      };
      for (const c of candidateCells(s)) for (const t of TYPES) {
        if (c.row === 2 && t !== 'cannon') continue;
        const S = BAL.shops[t];
        consider({ kind: 'build', type: t, col: c.col, side: c.side, row: c.row }, S.cost,
          s.shops.concat([{ type: t, up: false, col: c.col, side: c.side, row: c.row }]));
      }
      for (const sh of s.shops) if (!sh.up) consider({ kind: 'upgrade', id: sh.id }, BAL.shops[sh.type].up,
        s.shops.map(x => x === sh ? Object.assign({}, x, { up: true }) : x));
      if (!best) break;
      act(g, si, best.a);
    }
    // 3. Связи — вложение в будущее
    const want = style === 'aggressive' ? 4 : 3;
    if (day <= 6 && s.conn < want && s.coins >= BAL.eco.connCost(s.conn) + 25) act(g, si, { kind: 'conn' });
    // 4. Запас монет: если денег много, строим универсальные лавки на будущее
    for (let k = 0; k < 3 && s.coins > 150; k++) {
      const up = s.shops.filter(x => !x.up).sort((a, b) => BAL.shops[a.type].up - BAL.shops[b.type].up)[0];
      if (up && s.coins - BAL.shops[up.type].up > 60) { act(g, si, { kind: 'upgrade', id: up.id }); continue; }
      const c = candidateCells(s)[0]; if (!c) break;
      const t = c.row === 2 ? 'cannon' : ['cannon', 'mage', 'archer'][(s.shops.length) % 3];
      if (s.coins - BAL.shops[t].cost > 60) act(g, si, { kind: 'build', type: t, col: c.col, side: c.side, row: c.row }); else break;
    }
    // 5. Интриги против соперника (бьём туда, где у него слабое обслуживание)
    if (day >= 2 && rand(g) < aggro) {
      const reserve = low ? 3 : 0, cap = capacity(o);
      for (let k = 0; k < 2; k++) {
        const opts = BAL.intrigues.filter(I => I.cost <= s.influence - reserve);
        if (!opts.length) break;
        let best = null, bv = -1;
        for (const I of opts) {
          const bt = I.groups[0][0], v = I.cost * (1 + 6 / (1 + cap[bt])) * (0.85 + 0.3 * rand(g));
          if (v > bv) { bv = v; best = I; }
        }
        act(g, si, { kind: 'intrigue', id: best.id });
        if (rand(g) > aggro) break;
      }
    }
    // 6. Остаток влияния — в Совет
    for (const id of ['reception', 'heralds', 'authority']) {
      const lv = s.upg[id];
      if (lv < 3 && s.influence >= U[id].costs[lv] + (style === 'aggressive' ? 6 : 2)) act(g, si, { kind: 'council', id });
    }
  }

  return { BAL, TYPES, INTR, DAYS, Street, newGame, act, startDay, tick, evening, nextMorning, botMorning,
           waveSummary, dayBuyers, stats, cellPos, mult, allCells, shopAt, refund, capacity, rand };
})();
if (typeof module !== 'undefined') module.exports = Core;
