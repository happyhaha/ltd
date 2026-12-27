{
  'use strict';
  const C = Core, B = C.BAL;
  const $ = id => document.getElementById(id);
  const cv = $('cv');
  const ICO = {
    coin: '<svg class="ico" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#e8b83a" stroke="#9a6b0c" stroke-width="1.5"/><path d="M8 4.5v7M5.8 6.2h4.4M5.8 9.8h4.4" stroke="#9a6b0c" stroke-width="1.3"/></svg>',
    infl: '<svg class="ico" viewBox="0 0 16 16"><path d="M8 1l5 4.5-5 9.5-5-9.5z" fill="#9fd8f0" stroke="#22607a" stroke-width="1.1" stroke-linejoin="round"/><path d="M8 1l5 4.5H3z" fill="#d6f2fb"/></svg>',
    sndOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    sndOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
  };
  const BOT_STYLES = {
    balanced:   { label: 'Баланс',   short: 'Бот · баланс', desc: 'Равномерно строит оборону, ставит 3 шахты и умеренно шлёт наёмников.' },
    aggressive: { label: 'Агрессия', short: 'Бот · агресс.', desc: 'Ставит до 4 шахт, копит кристаллы 2–3 волны и бьёт тяжёлыми наёмниками.' },
    defensive:  { label: 'Защита',   short: 'Бот · защит.',  desc: 'Рано укрепляет Короля и тянет матч в поздние волны с максимумом HP.' },
  };
  const fmt = n => Math.floor(n + 1e-6);

  let g, view = 'mine', tab = 'street', sel = null, previewType = null, sellConfirmId = null, speed = 1, paused = false, acc = 0, last = 0, lastSafe = null, shownPhase = null;
  let mode = 'bot', botStyle = 'balanced';
  let panelState = { phase: null, day: null, tab: null, mpReady: false };
  const needsSellConfirm = sh => sh.builtDay !== g.day || !!sh.up;

  function renderMuteBtn() {
    const btn = $('bMute'); if (!btn) return;
    const muted = typeof SFX !== 'undefined' && SFX.isMuted();
    btn.innerHTML = muted ? ICO.sndOff : ICO.sndOn;
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btn.title = muted ? 'Включить звук' : 'Выключить звук';
  }
  document.addEventListener('pointerdown', () => { if (typeof SFX !== 'undefined') SFX.unlock(); }, { once: true, passive: true });
  $('bMute').addEventListener('click', () => {
    if (typeof SFX === 'undefined') return;
    SFX.unlock();
    SFX.toggleMute();
    renderMuteBtn();
  });

  Render.init(cv, () => ({ g, view, sel, previewType, speed, paused }), () => { if (g) renderPanel(); });
  MP.init({
    getGame: () => g,
    getMode: () => mode,
    setMode: m => { mode = m; },
    onStart: () => {
      closeOv(); hideWaveBanner();
      g = C.newGame(1);
      sel = null; previewType = null; sellConfirmId = null; tab = 'street'; shownPhase = null;
      onPhase(); renderPanel();
      toast('Соперник на месте. Готовьтесь к первой волне!', false, 3000);
    },
    onRenderPanel: () => renderPanel(),
    onStartWave: () => startWave(),
    onShowHost: () => showHost(),
    onShowNoRoom: () => showNoRoom(),
    onShowBusy: () => showBusy(),
    onToast: (msg, red, ms) => toast(msg, red, ms),
    getEl: $,
  });

  // ------------------------------------------------------------ старт и сохранение
  function start(data) {
    renderMuteBtn();
    try { if (data && data.g) { g = JSON.parse(data.g); } } catch (e) { g = null; }
    const code = (location.hash.match(/^#z-([a-z0-9]{4,8})$/) || [])[1];
    if (code) { g = C.newGame(1); mode = 'mp'; showJoining(code); MP.joinGame(code, 'guest'); }
    else if (!g || g.phase === 'day') { g = C.newGame(1); showMenu(); }
    saveSafe(); setView(g.phase === 'day' ? 'both' : 'mine'); renderPanel();
    if (!code && g.phase !== 'morning') onPhase(); else shownPhase = g.phase + g.day;
    requestAnimationFrame(loop);
  }
  function saveSafe() { if (g.phase !== 'day' && mode === 'bot') lastSafe = JSON.stringify(g, (k, v) => k === 'street' ? null : v); }

  // ------------------------------------------------------------ шапка (с кэшем для исключения лишних DOM-перезаписей)
  const hudCache = {
    day: null, phase: null, phaseCls: null, morning: null,
    prepOn: null, prepTxt: null, prepW: null, prepCls: null,
    bar0w: null, bar0c: null, trust0: null,
    bar1w: null, bar1c: null, trust1: null,
    coins: null, infl: null, rival: null, rivalName: null,
  };
  function fmtMMSS(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60), r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }
  function trustBar(i) {
    const s = g.sides[i], f = Math.max(0, s.trust) / s.trustMax;
    const w = (f * 100).toFixed(1) + '%';
    const cls = f < 0.3 ? 'bad' : f < 0.6 ? 'warn' : '';
    const txt = fmt(Math.max(0, s.trust)) + '/' + s.trustMax;
    const bk = 'bar' + i + 'w', ck = 'bar' + i + 'c', tk = 'trust' + i;
    if (hudCache[bk] !== w) { hudCache[bk] = w; $('hBar' + i).style.width = w; }
    if (hudCache[ck] !== cls) { hudCache[ck] = cls; $('hBar' + i).className = cls; }
    if (hudCache[tk] !== txt) { hudCache[tk] = txt; $('hTrust' + i).textContent = txt; }
  }
  function sentBy(i) { const o = g.sides[1 - i]; return o.history.reduce((a, h) => a + h.incoming.length, 0) + (g.phase === 'day' ? o.incoming.length : 0); }
  function renderHUD() {
    const me = g.sides[0], rv = g.sides[1];
    const dayTxt = 'Волна ' + Math.min(g.day, C.DAYS) + '/' + C.DAYS;
    if (hudCache.day !== dayTxt) { hudCache.day = dayTxt; $('hDay').textContent = dayTxt; }

    const isMorning = g.phase === 'morning';
    if (hudCache.morning !== isMorning) {
      hudCache.morning = isMorning;
      const hdr = $('hdr');
      if (hdr) hdr.className = isMorning ? 'is-morning' : '';
    }

    let phTxt, phCls = 'chip';
    if (isMorning) {
      phTxt = MP.isReady() ? 'ждём' : 'Утро';
      if (g.morningLeft < 10 && !MP.isReady()) phCls = 'chip hot';
    } else if (g.phase === 'day') {
      const base = { rest: 'отд.', peak: 'пик', crowd: 'толпа', boss: 'босс' }[C.waveSummary(g.day).tag] || '';
      const rem = me.street
        ? (me.street.pending.length - me.street.pi) + me.street.active.length + (me.council ? (me.council.serving ? 1 : 0) + me.council.queue.length : 0)
        : 0;
      phTxt = rem > 0 ? (base ? `${base} · ${rem}` : `ост. ${rem}`) : (base || 'бой');
    } else if (g.phase === 'evening') {
      phTxt = 'Итоги';
    } else {
      phTxt = 'Конец матча';
    }
    if (hudCache.phase !== phTxt || hudCache.phaseCls !== phCls) {
      const ph = $('hPhase');
      if (hudCache.phase !== phTxt) { hudCache.phase = phTxt; ph.textContent = phTxt; }
      if (hudCache.phaseCls !== phCls) { hudCache.phaseCls = phCls; ph.className = phCls; }
    }

    // Золотая полоса таймера подготовки
    const prepOn = isMorning;
    if (hudCache.prepOn !== prepOn) {
      hudCache.prepOn = prepOn;
      $('prepWrap').className = prepOn ? 'prep-row' : 'prep-row off';
    }
    if (prepOn) {
      const pTxt = MP.isReady() ? 'Ожидание соперника' : `Подготовка (${fmtMMSS(g.morningLeft)})`;
      if (hudCache.prepTxt !== pTxt) { hudCache.prepTxt = pTxt; $('prepTxt').textContent = pTxt; }
      const prepW = (Math.max(0, Math.min(1, g.morningLeft / B.eco.morningTime)) * 100).toFixed(1) + '%';
      const prepCls = g.morningLeft < 10 ? 'hot' : g.morningLeft < 20 ? 'warn' : '';
      if (hudCache.prepW !== prepW) { hudCache.prepW = prepW; $('prepBar').style.width = prepW; }
      if (hudCache.prepCls !== prepCls) { hudCache.prepCls = prepCls; $('prepBar').className = prepCls; }
    }

    trustBar(0); trustBar(1);

    const coinsVal = fmt(me.coins);
    if (hudCache.coins !== coinsVal) { hudCache.coins = coinsVal; $('hCoins').innerHTML = ICO.coin + coinsVal; }
    const inflVal = me.influence;
    if (hudCache.infl !== inflVal) { hudCache.infl = inflVal; $('hInfl').innerHTML = ICO.infl + inflVal; }

    const rvName = mode === 'mp' ? 'Соперник' : BOT_STYLES[botStyle].short;
    if (hudCache.rivalName !== rvName) { hudCache.rivalName = rvName; $('hRivalName').textContent = rvName; }

    const opp = mode === 'mp' ? MP.mpOpp() : null;
    const rvSnap = (g.snap && g.snap[1]) || rv;
    const mpReadyTxt = mode === 'mp'
      ? (opp?.presence?.ready && opp.presence.day === g.day ? ' · готов' : ' · ждём')
      : '';
    const rivalHTML = mode === 'mp' && MP.isStarted() && !MP.linkOk()
      ? 'нет связи…'
      : g.phase === 'morning'
        ? `башен ${rvSnap.shops.length}${mpReadyTxt}`
        : `башен ${rv.shops.length} · наёмников ${sentBy(1)}`;
    if (hudCache.rival !== rivalHTML) { hudCache.rival = rivalHTML; $('hRival').innerHTML = rivalHTML; }
  }

  // ------------------------------------------------------------ переключатель вида
  function setView(v) { view = v; renderViews(); }
  function renderViews() {
    const opts = g.phase === 'day' ? [['both', 'Оба'], ['mine', 'Моё'], ['rival', 'Враг']] : [['mine', 'Моё поле']];
    if (!opts.some(o => o[0] === view)) view = opts[0][0];
    $('views').innerHTML = opts.map(([k, t]) => `<button data-v="${k}" aria-pressed="${view === k}">${t}</button>`).join('');
  }
  $('views').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setView(b.dataset.v); });

  // ------------------------------------------------------------ нижняя панель
  const TAGTXT = { rest: 'передышка', peak: 'сильная', crowd: 'толпа!', boss: 'вожаки!' };
  const ABILITY_SHORT = {
    wolf: 'быстрый', golem: 'не замедл.', boss: 'реген',
    drummer: 'ускоряет', shielder: 'щит от стрел', priest: 'лечит', smoker: 'дым 3 с', raider: '×3 по Королю', commander: 'укрепляет',
  };
  const ABILITY_CLS = {
    wolf: 'fast', golem: 'unslow', boss: 'regen',
    drummer: 'haste', shielder: 'shield', priest: 'heal', smoker: 'smoke', raider: 'raider', commander: 'ward',
  };
  function armorLabel(armorKey) {
    return armorKey === 'unarmored' ? 'без брони' : C.ARMOR[armorKey].name.toLowerCase() + ' броня';
  }
  function abilityBadge(type, fallback) {
    const ab = ABILITY_SHORT[type] || fallback;
    if (!ab) return '';
    const abCls = ABILITY_CLS[type] ? ' ' + ABILITY_CLS[type] : '';
    return ` <span class="ab${abCls}">${ab}</span>`;
  }
  function waveHTML(day, label) {
    const w = C.waveSummary(day);
    const title = label.startsWith('Следующая') ? `Следующая: ${w.name}` : `Волна ${day}: ${w.name}`;
    const tagBadge = w.tag ? ` <span class="wtag ${w.tag}">${TAGTXT[w.tag] || w.tag}</span>` : '';
    return `<div class="wave"><b>${title}${tagBadge}</b>` + w.groups.map(gr => {
      const abBadge = abilityBadge(gr.type, B.buyers[gr.type].ability);
      return `<span class="nw">${Render.img('e', gr.type, '', 26)}${gr.count} × ${B.buyers[gr.type].name.toLowerCase()} <small>(${armorLabel(B.buyers[gr.type].armor)}, здоровье ${fmt(gr.desire)})</small>${abBadge}</span>`;
    }).join('') + '</div>';
  }
  // против какой брони атака сильна и слаба
  function armorTxt(atk) {
    if (!atk) return '';
    const v = C.ATTACK[atk].vs, nm = k => C.ARMOR[k].name.toLowerCase();
    const sorted = Object.keys(v).sort((a, b) => v[b] - v[a]);
    const good = sorted.filter(k => v[k] >= 1.3).map(nm);
    const bad = sorted.filter(k => v[k] <= 0.75).map(nm);
    return `сильна: ${good.join(', ')} · слаба: ${bad.join(', ')}`;
  }
  function shopLine(t, up, short) {
    const st = C.stats(t, up);
    if (st.aura) {
      const p = [];
      if (st.aura.dmg) p.push(`+${Math.round(st.aura.dmg * 100)}% урона`);
      if (st.aura.speed) p.push(`+${Math.round(st.aura.speed * 100)}% скорости стрельбы`);
      return 'аура: ' + p.join(', ');
    }
    return short ? `урон ${st.rate} · дальн. ${st.range}` : `${C.ATTACK[st.atk].name.toLowerCase()} · урон ${st.rate}/с · дальность ${st.range}`;
  }
  const atkDot = t => B.shops[t].atk ? `<i class="dot" style="background:${C.ATTACK[B.shops[t].atk].color}"></i>` : `<i class="dot" style="background:${Render.SC.banner}"></i>`;

  function renderPanel() {
    const P = $('panel'), me = g.sides[0];
    const mpReady = mode === 'mp' && MP.isReady();
    if (g.phase === 'day') {
      const st = me.stats, rs = g.sides[1].stats;
      P.innerHTML = `<div class="speed" id="spd">${[['pause', paused ? 'Дальше' : 'Пауза'], [1, '×1'], [2, '×2'], [4, '×4']].map(([k, t]) =>
        `<button data-s="${k}" aria-pressed="${k === 'pause' ? paused : (!paused && speed === k)}">${t}</button>`).join('')}</div>
        <div class="stats"><div class="stat">Вы · золото <b id="dE0">${fmt(st.earned)}</b><br>убито <b id="dS0">${st.sat}</b> · прорвалось <b id="dC0">${st.comp}</b></div>
        <div class="stat r">Соперник<br>убито <b id="dS1">${rs.sat}</b> · прорвалось <b id="dC1">${rs.comp}</b></div></div>`;
      panelState = { phase: g.phase, day: g.day, tab, mpReady };
      return;
    }
    if (g.phase !== 'morning') {
      P.innerHTML = '<p class="hint" style="text-align:center">…</p>';
      panelState = { phase: g.phase, day: g.day, tab, mpReady };
      return;
    }
    if (mpReady) {
      P.innerHTML = waveHTML(g.day, 'Волна: ') +
        `<p class="hint" id="mpStat" style="text-align:center;margin:14px 0 8px">${MP.mpStatus()}</p>` +
        `<div class="mp-wait"><button class="btn alt mp-cancel" data-cancel-ready="1">Отменить готовность</button><div id="mpMenu"></div></div>`;
      panelState = { phase: g.phase, day: g.day, tab, mpReady };
      return;
    }

    const keepScroll = panelState.phase === 'morning' && !panelState.mpReady && panelState.day === g.day && panelState.tab === tab;
    const prevBody = keepScroll ? P.querySelector('.body') : null;
    const prevScroll = prevBody ? prevBody.scrollTop : 0;

    const tabs = [['street', 'Поле'], ['intr', 'Наёмники'], ['council', 'Король'], ['conn', 'Шахта']];
    let body = '';
    if (tab === 'street') {
      const shop = sel && C.shopAt(me, sel.col, sel.side, sel.row);
      if (!sel) body = `<p class="hint">Нажмите на клетку своего поля, чтобы поставить башню. Башня бьёт врагов на дороге в пределах своей дальности: чем ближе к дороге, тем дольше она их достаёт.</p><p class="hint">Башен: <b>${me.shops.length}</b> · доход за волну: <b>${B.eco.baseIncome + me.bonus}</b></p>`;
      else if (!shop) body = `<div class="opts o2">${C.TYPES.map(t => {
        const S = B.shops[t];
        const sub = `<span class="nw">${atkDot(t)}${S.atk ? C.ATTACK[S.atk].name : 'Аура'}</span><span class="nw">${ICO.coin}${S.cost}</span>`;
        return `<button class="opt io" data-build="${t}" ${me.coins < S.cost ? 'disabled' : ''}>
        ${Render.img('t', t, false, 30)}<span class="tx2"><span class="t">${S.name}</span><small class="c2">${sub}</small></span></button>`;
      }).join('')}</div>`;
      else {
        const S = B.shops[shop.type], r = C.refund(g, shop);
        const confirm = needsSellConfirm(shop);
        const armedSell = confirm && sellConfirmId === shop.id;
        const sellLabel = !confirm ? `Отменить +${r}` : armedSell ? `Точно? +${r}` : `Продать +${r}`;
        const sellCls = armedSell ? 'btn sm danger' : 'btn sm alt';
        body = `<div class="li" style="padding:4px 6px">${Render.img('t', shop.type, shop.up, 36)}<div class="tx"><b>${S.name}${shop.up ? ' · ' + S.ups[shop.up].name : ''} · ур. ${C.level(shop.up)}</b><small>${shopLine(shop.type, shop.up)}${S.atk ? ' · ' + armorTxt(S.atk) : ''}</small></div>
          <button class="${sellCls}" data-sell="${shop.id}">${sellLabel}</button></div>
        ${C.level(shop.up) === 3 ? '<p class="hint" style="margin:8px 2px 0;font-size:13px">Башня на максимальном, третьем уровне.</p>' : `<div class="opts o2" style="margin-top:6px">${(shop.up ? [shop.up] : ['a', 'b']).map(br => { const nx = C.nextUp(shop.up, br), u = S.ups[nx]; return `<button class="opt io" data-up="${shop.id}" data-br="${br}" ${me.coins < u.cost ? 'disabled' : ''}>
          ${Render.img('t', shop.type, nx, 34)}<span class="tx2"><span class="t">${u.name} · ур. ${C.level(nx)}</span><small class="c2"><span class="nw">${ICO.coin}${u.cost}</span><span>${u.what}</span></small></span></button>`; }).join('')}</div>`}`;
      }
    } else if (tab === 'intr') {
      const counts = {}; me.ordered.forEach(id => counts[id] = (counts[id] || 0) + 1);
      const intrHint = g.day === 1 && me.influence === 0
        ? `На 1-й волне кристаллов нет — сфокусируйтесь на защите. Первые +${B.eco.influencePerDay + me.conn} кристалла появятся после волны. Этих наёмников нет в обычных волнах — каждый ломает защиту по-своему.`
        : 'Этих наёмников нет в обычных волнах — каждый ломает защиту соперника по-своему и даёт доход.';
      body = `<p class="hint" style="margin:0 0 6px;font-size:13px">${intrHint}</p><div class="list">` +
        B.intrigues.map(I => `<div class="li"><span class="ics">${I.groups.map(([t]) => Render.img('e', t, '', 32)).join('')}</span><div class="tx"><b>${I.name}${counts[I.id] ? ` · нанято ×${counts[I.id]}` : ''}${abilityBadge(I.groups[0][0])}</b><small>${I.what} · +${I.bonus} к доходу</small></div>
        <button class="btn sm" data-intr="${I.id}" ${me.influence < I.cost ? 'disabled' : ''}>${ICO.infl}${I.cost}</button></div>`).join('') + '</div>';
    } else if (tab === 'council') {
      const couHint = g.day === 1 && me.influence === 0
        ? `Кристаллы появятся после 1-й волны (+${B.eco.influencePerDay + me.conn}). Улучшения Короля усиливают защиту и навсегда дают доход.`
        : 'Прорвавшиеся враги бьются с Королём по одному, остальные бьют по стенам. Каждое улучшение Короля навсегда добавляет доход.';
      body = `<p class="hint" style="margin-top:0">${couHint}</p><div class="list">` +
        Object.entries(B.council.upgrades).map(([id, U]) => { const lv = me.upg[id], max = lv >= U.costs.length;
          return `<div class="li"><div class="tx"><b>${U.name}<span class="lv">${U.costs.map((_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('')}</span></b><small>${U.what} · +${U.bonus} к доходу</small></div>
          <button class="btn sm" data-cou="${id}" ${max || me.influence < U.costs[lv] ? 'disabled' : ''}>${max ? 'макс.' : ICO.infl + U.costs[lv]}</button></div>`; }).join('') + '</div>';
    } else {
      const c = B.eco.connCost(me.conn);
      body = `<div class="list"><div class="li"><div class="tx"><b>Шахты: ${me.conn}</b><small>Каждая шахта даёт +1 кристалл за волну. Следующая дороже.</small><small>Сейчас за волну: +${B.eco.influencePerDay + me.conn} кристаллов</small></div>
        <button class="btn sm" data-conn="1" ${me.coins < c ? 'disabled' : ''}>${ICO.coin}${c}</button></div>
        <div class="li"><div class="tx"><b>Доход золота за волну: ${B.eco.baseIncome + me.bonus}</b><small>База ${B.eco.baseIncome} + наёмники и улучшения Короля ${me.bonus}</small></div></div></div>`;
    }
    P.innerHTML = waveHTML(g.day, 'Волна: ') +
      `<div class="tabs">${tabs.map(([k, t]) => `<button data-tab="${k}" aria-pressed="${tab === k}">${t}${k === 'intr' && me.ordered.length ? ' · ' + me.ordered.length : ''}</button>`).join('')}</div>
      <div class="body">${body}</div><button class="btn go" id="bGo">Начать волну →</button>`;
    if (keepScroll) {
      const nextBody = P.querySelector('.body');
      if (nextBody) nextBody.scrollTop = prevScroll;
    }
    panelState = { phase: g.phase, day: g.day, tab, mpReady };
  }
  function updateDayStats() {
    if (g.phase !== 'day') return;
    for (const i of [0, 1]) {
      const st = g.sides[i].stats, a = $('dS' + i);
      if (!a) return;
      a.textContent = st.sat;
      $('dC' + i).textContent = st.comp;
      const e = $('dE' + i); if (e) e.textContent = fmt(st.earned);
    }
  }

  $('panel').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.cancelReady) { MP.mpCancelReady(); return; }
    if (d.menu) { MP.leaveGame(); mode = 'bot'; g = C.newGame(1); sel = null; previewType = null; sellConfirmId = null; shownPhase = null; hideWaveBanner(); renderPanel(); showMenu(); return; }
    if (d.tab) { tab = d.tab; previewType = null; sellConfirmId = null; renderPanel(); return; }
    if (d.s) { if (d.s === 'pause') paused = !paused; else { speed = +d.s; paused = false; } renderPanel(); return; }
    if (b.id === 'bGo') { beginDay(); return; }
    let r;
    if (d.build) {
      r = C.act(g, 0, { kind: 'build', type: d.build, col: sel.col, side: sel.side, row: sel.row });
      previewType = null; sellConfirmId = null;
      if (r.ok && typeof SFX !== 'undefined') SFX.build();
    } else if (d.up) {
      r = C.act(g, 0, { kind: 'upgrade', id: +d.up, branch: d.br });
      sellConfirmId = null;
      if (r.ok && typeof SFX !== 'undefined') SFX.upgrade();
    } else if (d.sell) {
      const sid = +d.sell;
      const shop = g.sides[0].shops.find(x => x.id === sid);
      const confirm = shop && needsSellConfirm(shop);
      if (confirm && sellConfirmId !== sid) {
        sellConfirmId = sid;
        renderPanel();
        return;
      }
      sellConfirmId = null;
      r = C.act(g, 0, { kind: 'sell', id: sid });
      if (r.ok) {
        if (typeof SFX !== 'undefined') SFX.sell();
        toast((confirm ? 'Продано: +' : 'Отменено: +') + r.msg + ' золота');
      }
    } else if (d.intr) {
      r = C.act(g, 0, { kind: 'intrigue', id: d.intr });
      if (r.ok) toast('Нанято: ' + C.INTR[d.intr].name);
    } else if (d.cou) {
      r = C.act(g, 0, { kind: 'council', id: d.cou });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.upgrade(); toast(B.council.upgrades[d.cou].name + ': улучшено'); }
    } else if (d.conn) {
      r = C.act(g, 0, { kind: 'conn' });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.upgrade(); toast('Новая шахта: +1 кристалл за волну'); }
    }
    if (r && !r.ok) toast(r.msg, true);
    saveSafe(); renderPanel(); renderHUD();
  });

  cv.addEventListener('pointerdown', e => {
    if (g.phase !== 'morning' || MP.isReady()) return;
    const rect = cv.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    const R = Render.rects().find(r => r.si === 0);
    if (!R) { if (view === 'rival') toast('Это поле соперника. Строить можно только на своём.'); return; }
    const c = Render.tapCell(R, px, py);
    previewType = null; sellConfirmId = null;
    if (!c) { sel = null; } else if (sel && sel.col === c.col && sel.side === c.side && sel.row === c.row) sel = null; else sel = c;
    tab = 'street'; renderPanel();
  });

  // ------------------------------------------------------------ фазы
  // «Стая волков ×3, Орда» вместо повторов
  function mercList(ids) {
    const n = {}; for (const id of ids) n[id] = (n[id] || 0) + 1;
    return Object.entries(n).map(([id, k]) => C.INTR[id].name + (k > 1 ? ' ×' + k : '')).join(', ');
  }
  function beginDay() {
    if (g.phase !== 'morning') return;
    if (mode === 'mp') { sel = null; previewType = null; sellConfirmId = null; MP.mpReady(); return; }
    startWave();
  }
  function startWave() {
    sel = null; previewType = null; sellConfirmId = null; hideWaveBanner(); C.startDay(g); acc = 0; paused = false;
    if (typeof SFX !== 'undefined') SFX.waveStart();
    setView('both'); renderPanel();
    const inc = g.sides[0].incoming;
    if (inc.length) toast('Соперник прислал: ' + mercList(inc), true, 3500);
    else toast('Волна пошла');
  }
  function onPhase() {
    if (shownPhase === g.phase + g.day) return;
    if (g.phase === 'evening') {
      const finishedDay = g.day;
      const ha = g.sides[0].history.at(-1), hb = g.sides[1].history.at(-1);
      C.nextMorning(g);
      tab = 'street'; sel = null; previewType = null; sellConfirmId = null;
      if (mode === 'bot') C.botMorning(g, 1, botStyle);
      else MP.resetDayReady(g.day);
      shownPhase = g.phase + g.day;
      saveSafe(); setView('mine'); renderPanel(); renderViews(); renderHUD();
      if (ha) showWaveBanner(finishedDay, ha, hb);
      return;
    }
    shownPhase = g.phase + g.day;
    if (g.phase === 'over') { hideWaveBanner(); showOver(); }
    if (g.phase === 'morning') { setView('mine'); renderPanel(); }
    renderViews();
  }
  function startBot() {
    closeOv(); hideWaveBanner(); MP.leaveGame(); mode = 'bot'; g = C.newGame((Math.random() * 1e9) | 0); C.botMorning(g, 1, botStyle);
    sel = null; previewType = null; sellConfirmId = null; tab = 'street'; shownPhase = null; saveSafe(); onPhase(); renderPanel();
  }
  function newMatch() { if (mode === 'bot') startBot(); else { MP.leaveGame(); showMenu(); } }

  // ------------------------------------------------------------ меню
  function showMenu() {
    const styleBtns = Object.entries(BOT_STYLES).map(([k, info]) =>
      `<button type="button" data-bstyle="${k}" aria-pressed="${botStyle === k}">${info.label}</button>`).join('');
    openOv(`<h2>Застава</h2><p class="lead">Дуэль башен: у каждого своё поле и свой Король, 21 волна.</p>
    <div class="bstyles" role="group" aria-label="Стиль бота">${styleBtns}</div>
    <p class="bdesc" id="botDesc">${BOT_STYLES[botStyle].desc}</p>
    <button class="btn go" data-a="bot">Играть против бота</button>
    <button class="btn go" style="background:#2f6b2a" data-a="host">Играть с другом</button>
    <div class="row" style="margin-top:10px"><input id="iCode" maxlength="4" inputmode="numeric" pattern="[0-9]*" placeholder="код из 4 цифр" autocomplete="off" style="flex:1;height:44px;border-radius:11px;border:2px solid var(--line);padding:0 12px;font:16px Rubik;background:var(--paper);user-select:text">
    <button class="btn" data-a="join">Войти</button></div>
    <p class="proto">Нажмите «?» в игре: там правила, башни, враги и таблица урона по броне.</p>`);
  }
  function showHost() {
    const code = MP.newCode(), link = MP.shareUrl() + '#z-' + code;
    MP.joinGame(code, 'host');
    openOv(`<h2>Игра с другом</h2><p class="lead">Отправьте другу эту ссылку. Игра начнётся, как только он её откроет.</p>
    <input id="iLink" readonly value="${link}" style="width:100%;height:44px;border-radius:11px;border:2px solid var(--line);padding:0 10px;font:14px Rubik;background:var(--paper);user-select:text">
    <button class="btn go" data-a="copy">Скопировать ссылку</button>
    <p class="lead" style="margin-top:12px">Код игры: <b style="font-size:28px;letter-spacing:.15em">${code}</b><br>Друг вводит его в меню: «Войти».</p>
    <p class="hint">Ждём друга…</p>
    <p class="proto">Не закрывайте эту страницу, пока друг подключается.</p>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">Отмена</button>`);
  }
  function showJoining(code) {
    openOv(`<h2>Подключение</h2><p class="lead">Входим в игру <b>${code}</b>…</p><p class="hint">Если ничего не происходит, попросите друга проверить, что он ждёт вас на экране «Игра с другом».</p>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }
  function showNoRoom() {
    openOv(`<h2>Нет связи</h2><p class="lead">Игра с другом сейчас недоступна.</p>
    <p>Не удалось связаться с сервером соединений или код игры уже занят. Проверьте интернет и попробуйте создать игру заново.</p>
    <button class="btn go" data-a="bot">Играть против бота</button><button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }
  function showBusy() {
    openOv(`<h2>Игра уже идёт</h2><p class="lead">К этой игре уже подключился другой игрок.</p><button class="btn go" data-a="menu">В меню</button>`);
  }

  // ------------------------------------------------------------ окна
  function openOv(html) { $('sheet').innerHTML = html; $('ov').classList.add('on'); }
  function closeOv() { $('ov').classList.remove('on'); }
  $('sheet').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.bstyle) {
      const k = b.dataset.bstyle;
      if (BOT_STYLES[k]) {
        botStyle = k;
        $('sheet').querySelectorAll('[data-bstyle]').forEach(el => el.setAttribute('aria-pressed', el.dataset.bstyle === k ? 'true' : 'false'));
        const desc = $('botDesc'); if (desc) desc.textContent = BOT_STYLES[k].desc;
        renderHUD();
      }
      return;
    }
    const a = b.dataset.a;
    if (a === 'close') closeOv(); if (a === 'again') newMatch();
    if (a === 'bot') startBot(); if (a === 'host') { MP.leaveGame(); showHost(); }
    if (a === 'menu') { MP.leaveGame(); mode = 'bot'; g = C.newGame(1); sel = null; previewType = null; sellConfirmId = null; shownPhase = null; hideWaveBanner(); renderPanel(); showMenu(); }
    if (a === 'join') { const v = ($('iCode').value || '').replace(/\D/g, ''); if (!/^[0-9]{4}$/.test(v)) { toast('Код — 4 цифры', true); return; } MP.leaveGame(); showJoining(v); MP.joinGame(v, 'guest'); }
    if (a === 'copy') { const t = $('iLink').value; try { navigator.clipboard.writeText(t).then(() => toast('Ссылка скопирована'), () => { $('iLink').select(); toast('Выделите ссылку и скопируйте её'); }); } catch (err) { $('iLink').select(); } }
  });
  $('bHelp').addEventListener('click', showIntro);

  function showIntro() {
    const arm = Object.keys(C.ARMOR), atk = Object.keys(C.ATTACK);
    const cell = v => `<td style="text-align:center;font-weight:700;color:${v >= 1.3 ? '#2f7a2a' : v <= 0.75 ? '#b3261e' : 'var(--soft)'}">${Math.round(v * 100)}%</td>`;
    const matrix = `<div class="scroll"><table class="mx"><thead><tr><th></th>${arm.map(k => `<th><i class="dot" style="background:${C.ARMOR[k].color}"></i>${C.ARMOR[k].name}</th>`).join('')}</tr></thead>
      <tbody>${atk.map(k => `<tr><th><i class="dot" style="background:${C.ATTACK[k].color}"></i>${C.ATTACK[k].name}</th>${arm.map(a => cell(C.ATTACK[k].vs[a])).join('')}</tr>`).join('')}</tbody></table></div>`;
    const towers = C.TYPES.map(t => { const S = B.shops[t]; return `<li>${Render.img('t', t, false, 44)}<span><b>${S.name}</b> (${S.atk ? C.ATTACK[S.atk].name.toLowerCase() : 'поддержка'}, ${S.cost} золота) — ${S.role}.<br>${Render.img('t', t, 'a', 26)} «${S.ups.a.name}» → ${Render.img('t', t, 'a2', 26)} «${S.ups.a2.name}» — ${S.ups.a2.what}<br>${Render.img('t', t, 'b', 26)} «${S.ups.b.name}» → ${Render.img('t', t, 'b2', 26)} «${S.ups.b2.name}» — ${S.ups.b2.what}</span></li>`; }).join('');
    const foes = Object.entries(B.buyers).filter(([, U]) => !U.mercOnly)
      .map(([k, U]) => `<li>${Render.img('e', k, '', 40)}<span><b>${U.name}</b>${abilityBadge(k, U.ability)} — ${armorLabel(U.armor)}${U.ability ? ', ' + U.ability : ''}.</span></li>`).join('');
    const mercs = B.intrigues.map(I => {
      const t = I.groups[0][0], U = B.buyers[t];
      return `<li>${Render.img('e', t, '', 40)}<span><b>${I.name}</b>${abilityBadge(t, U.ability)} <small>(<span class="nw">${ICO.infl}${I.cost}</span>, +${I.bonus} к доходу)</small> — ${armorLabel(U.armor)}, ${I.what}.</span></li>`;
    }).join('');
    openOv(`<h2>Застава</h2><p class="lead">Дуэль башен: у каждого своё поле и свой Король, 21 волна.</p>
    <ul><li><b>Подготовка.</b> Видно, какие враги идут. Ставьте башни у дороги: каждая бьёт врагов в пределах дальности. За каждого убитого — золото, а чистая защита без прорывов даёт бонусное золото.</li>
    <li><b>Атака и броня.</b> У каждой башни свой тип атаки, у каждого врага — своя броня. Цветной значок рядом с полосой здоровья врага — его броня. Подбирайте башни под волну.</li>
    <li><b>Башни и улучшения.</b> В распоряжении 6 башен: Стрелок, Казарма, Мортира, Маг, Снежная башня и Знамя. У каждой три уровня: нажмите на свою башню, чтобы на втором выбрать одну из двух веток, а на третьем усилить её.</li>
    <li><b>Ритм волн.</b> После сильной волны обычно идёт передышка со слабыми врагами — время развиться. Сильные волны бьют по однообразной обороне, а толпы лучше всего останавливают Мортира, Казарма и Маг с цепной молнией. На 10-й и 20-й волнах приходят боссы (тролли-вожаки), а на 21-й — финал.</li>
    <li><b>Король.</b> Прорвавшиеся враги бьются с Королём по одному, остальные бьют по стенам, пока ждут.</li>
    <li><b>Наёмники.</b> За кристаллы отправляйте на поле соперника 6 уникальных наёмников-подлянок, которых нет в обычных волнах. Каждый ломает защиту по-своему и навсегда увеличивает ваш доход.</li>
    <li><b>Победа.</b> Король соперника пал, или после 21 волны ваш Король здоровее.</li></ul>
    <h3 class="h3">Урон атаки по броне</h3>${matrix}
    <h3 class="h3">Башни</h3><ul class="sm icl">${towers}</ul>
    <h3 class="h3">Враги волн</h3><ul class="sm icl">${foes}</ul>
    <h3 class="h3">Наёмники</h3><ul class="sm icl">${mercs}</ul>
    <button class="btn go" data-a="close">Продолжить</button><button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">Выйти в меню</button><p class="proto">Прототип: черновые цифры баланса.</p>`);
  }
  let wbTimer;
  function hideWaveBanner() {
    clearTimeout(wbTimer);
    const el = $('waveBanner');
    if (el) el.className = '';
  }
  function showWaveBanner(day, ha, hb) {
    const el = $('waveBanner'); if (!el) return;
    const clean = ha.comp === 0;
    const head = clean
      ? `Волна ${day} отбита!`
      : `Волна ${day} · прорвалось ${ha.comp} (Король −${fmt(ha.trustLost)})`;
    const parts = [];
    parts.push(`<span class="wb-val">${ICO.coin}+${fmt(ha.income)}</span>`);
    if (ha.cleanBonus > 0) parts.push(`<span class="wb-tag">чистая +${ha.cleanBonus}</span>`);
    parts.push(`<span class="wb-val">${ICO.infl}+${ha.infl}</span>`);
    if (ha.rewards > 0) parts.push(`<span>наёмники +${fmt(ha.rewards)}</span>`);
    if (hb && hb.comp > 0) parts.push(`<span>у врага прорвалось ${hb.comp}</span>`);
    el.innerHTML = `<div class="wb-top"><span>${head}</span><span class="wb-x">×</span></div><div class="wb-sub">${parts.join(' ')}</div>`;
    el.className = 'on' + (clean ? '' : ' warn');
    clearTimeout(wbTimer);
    wbTimer = setTimeout(hideWaveBanner, 4200);
  }
  $('waveBanner').addEventListener('click', hideWaveBanner);
  function showOver() {
    const w = g.over.winner, t = w === 0 ? 'Победа!' : w === 1 ? 'Поражение' : 'Ничья';
    if (typeof SFX !== 'undefined') { if (w === 0) SFX.win(); else if (w === 1) SFX.lose(); }
    const [a, b] = g.sides, row = (n, x, y) => `<div>${n}</div><div class="me">${x}</div><div class="rv">${y}</div>`;
    openOv(`<div class="big" style="color:${w === 0 ? '#2f6b2a' : w === 1 ? '#9e2a22' : '#2a1d12'}">${t}</div><p class="lead">${g.over.why}.</p>
    <div class="tbl"><div class="h"></div><div class="h">Вы</div><div class="h">Соперник</div>
    ${row('Здоровье Короля', fmt(Math.max(0, a.trust)), fmt(Math.max(0, b.trust)))}${row('Всего золота', fmt(a.earnedTotal), fmt(b.earnedTotal))}
    ${row('Башен', a.shops.length, b.shops.length)}${row('Наёмников нанято', sentBy(0), sentBy(1))}</div>
    <button class="btn go" data-a="again">Сыграть ещё</button>`);
  }
  let tt;
  function toast(msg, red, ms) { const el = $('toast'); el.textContent = msg; el.className = 'on' + (red ? ' red' : ''); clearTimeout(tt); tt = setTimeout(() => el.className = '', ms || 1800); }

  // ------------------------------------------------------------ цикл
  function loop(now) {
    const dtR = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    if (g.phase === 'morning' && !$('ov').classList.contains('on') && !MP.isReady() && !(mode === 'mp' && !MP.isStarted())) {
      g.morningLeft -= dtR;
      if (g.morningLeft <= 0) beginDay();
    }
    if (g.phase === 'day' && !paused) {
      const meSt = g.sides[0].stats;
      const sat0 = meSt ? meSt.sat : 0, comp0 = meSt ? meSt.comp : 0;
      acc += dtR * speed; let n = 0;
      while (acc >= B.dt && g.phase === 'day' && n++ < 400) { C.tick(g); acc -= B.dt; }
      if (typeof SFX !== 'undefined' && meSt) {
        if (meSt.sat > sat0) SFX.kill();
        if (meSt.comp > comp0) SFX.leak();
      }
      updateDayStats();
      if (g.phase !== 'day') { saveSafe(); onPhase(); renderPanel(); }
    }
    renderHUD(); Render.draw(now);
    requestAnimationFrame(loop);
  }
  // точка клетки на экране (для автотестов)
  window.__bz = {
    cell(col, side, row) {
      const R = Render.rects().find(r => r.si === 0); if (!R) return null;
      const p = Render.cellXY(R, col, side, row), r = cv.getBoundingClientRect();
      return R.hor ? { x: r.left + R.sx + p.y, y: r.top + R.sy + R.cs * 5 - p.x, hor: true, cs: R.cs } : { x: r.left + R.sx + p.x, y: r.top + R.sy + p.y, hor: false, cs: R.cs };
    },
    drop() { MP.dropConnection(); },
    auto() { if (g.phase === 'morning' && mode === 'bot') { C.botMorning(g, 0, 'balanced'); renderPanel(); } },
    day: () => g.day,
    phase: () => g.phase,
    preview: () => previewType,
    botStyle: () => botStyle,
    shops: () => g.sides[0].shops.map(s => ({ col: s.col, side: s.side, row: s.row, up: s.up })),
  };
  start();
}
