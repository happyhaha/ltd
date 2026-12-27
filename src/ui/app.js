{
  'use strict';
  const C = Core, B = C.BAL;
  const $ = id => document.getElementById(id);
  const cv = $('cv');
  const ICO = {
    coin:   '<svg class="ico" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#e8b83a" stroke="#9a6b0c" stroke-width="1.5"/><path d="M8 4.5v7M5.8 6.2h4.4M5.8 9.8h4.4" stroke="#9a6b0c" stroke-width="1.3"/></svg>',
    energy: '<svg class="ico" viewBox="0 0 16 16"><path d="M9.5 1L3 9h4.5L6.5 15 13 7H8.5z" fill="#5ad2ff" stroke="#1e5f8a" stroke-width="1.1" stroke-linejoin="round"/></svg>',
    inc:    '<svg class="ico" viewBox="0 0 16 16"><path d="M3 12L7 7.5l2.5 2.5L13 4.5M13 4.5h-3M13 4.5v3" fill="none" stroke="#f0c85a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    sndOn:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    sndOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
  };
  const BOT_STYLES = {
    balanced:   { label: 'Баланс',   short: 'Бот · баланс', desc: 'Собирает связку из выпавших башен, строит до 3 заводов и шлёт наёмников.' },
    aggressive: { label: 'Агрессия', short: 'Бот · агресс.', desc: 'До 4 заводов, копит энергию и бьёт тяжёлыми наёмниками перед боссами.' },
    defensive:  { label: 'Защита',   short: 'Бот · защит.',  desc: 'Рано укрепляет Базу и делает ставку на прочность в поздних волнах.' },
  };
  const fmt = n => Math.floor(n + 1e-6);
  const fmtMMSS = sec => {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60), r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  };
  const codeToSeed = code => {
    let h = 2166136261;
    const str = String(code || '1');
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return (h >>> 0) || 12345;
  };
  const modeLabel = m => m === 'prophet' ? 'Пророк' : (C.KITS[m]?.name || m);

  let g, view = 'mine', battleView = 'mine', autoSwitchedRival = false, swipeStart = null;
  let sel = null, previewType = null, brushId = null, hoverCell = null, sellConfirmId = null, rerollConfirm = false;
  let drawer = null, drawerState = { open: null, day: null };
  let speed = 1, paused = false, acc = 0, last = 0, lastSafe = null, shownPhase = null;
  let mode = 'bot', gameMode = 'prophet', botStyle = 'balanced';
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

  Render.init(
    cv,
    () => ({ g, view, sel, previewType, brushId, hoverCell, speed, paused }),
    () => { if (g) { renderPanel(); renderDrawer(); } }
  );
  MP.init({
    getGame: () => g,
    getMode: () => mode,
    setMode: m => { mode = m; },
    onStart: cfg => {
      closeOv(); hideWaveBanner();
      gameMode = cfg.mode === 'prophet' || (cfg.mode && C.KITS[cfg.mode]) ? cfg.mode : 'prophet';
      g = C.newGame(codeToSeed(cfg.code), { mode: gameMode, isGuest: cfg.role === 'guest' });
      sel = null; previewType = null; brushId = null; hoverCell = null; sellConfirmId = null; rerollConfirm = false; drawer = null;
      view = 'mine'; autoSwitchedRival = false; shownPhase = null;
      onPhase(); renderPanel(); renderDrawer(); renderHUD();
      toast(`Соперник на месте (${modeLabel(gameMode)}). Готовьтесь к 1-й волне!`, false, 3000);
    },
    onRenderPanel: () => { renderPanel(); renderDrawer(); },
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
    if (code) {
      g = C.newGame(codeToSeed(code), { mode: gameMode });
      mode = 'mp'; showJoining(code); MP.joinGame(code, 'guest');
    } else if (!g || g.phase === 'day') {
      g = C.newGame(12345, { mode: gameMode });
      showMenu();
    }
    saveSafe();
    view = g.phase === 'day' ? battleView : 'mine';
    renderPanel();
    renderDrawer();
    renderHUD();
    if (!code && g.phase !== 'morning') onPhase(); else shownPhase = g.phase + g.day;
    requestAnimationFrame(loop);
  }
  function saveSafe() { if (g && g.phase !== 'day' && mode === 'bot') lastSafe = JSON.stringify(g, (k, v) => k === 'street' ? null : v); }

  // ------------------------------------------------------------ компактная 2-строчная шапка (HUD)
  const hudCache = {};
  function setCache(key, val, apply) {
    if (hudCache[key] !== val) { hudCache[key] = val; apply(); }
  }
  function sentBy(i) {
    const o = g.sides[1 - i];
    return o.history.reduce((a, h) => a + h.incoming.length, 0) + (g.phase === 'day' ? o.incoming.length : 0);
  }
  function laneStatus(side) {
    const st = side && side.street;
    const cn = side && side.council;
    if (!st) return { rem: 0, leaking: false, done: false };
    const rem = (st.pending.length - st.pi) + st.active.length + (cn ? (cn.serving ? 1 : 0) + cn.queue.length : 0);
    const done = !!(st.done && (!cn || cn.done));
    const leaking = !done && ((side.stats && side.stats.comp > 0) || !!(cn && (cn.serving || cn.queue.length > 0)));
    return { rem, leaking, done };
  }
  function renderHUD() {
    if (!g) return;
    const me = g.sides[0];
    const isMorning = g.phase === 'morning';

    const appEl = $('app');
    const isBattleBoth = g.phase === 'day' && view === 'both';
    setCache('appCls', isBattleBoth, () => {
      if (appEl && appEl.classList) appEl.classList.toggle('is-battle-both', isBattleBoth);
    });

    setCache('day', `Волна ${Math.min(g.day, C.DAYS)}/${C.DAYS}`, () => { $('hDay').textContent = hudCache.day; });

    let tTxt = '';
    let tCls = 'chip timer-pill';
    if (isMorning) {
      tTxt = MP.isReady() ? 'ждём…' : fmtMMSS(g.morningLeft);
      if (g.morningLeft < 10 && !MP.isReady()) tCls = 'chip timer-pill hot';
    } else if (g.phase === 'day') {
      const rem = laneStatus(me).rem;
      tTxt = rem > 0 ? `ост. ${rem}` : 'бой';
    } else if (g.phase === 'evening') {
      tTxt = 'итоги';
    } else {
      tTxt = 'конец';
    }
    setCache('timer', tTxt + '|' + tCls, () => {
      $('hTimer').textContent = tTxt;
      $('hTimer').className = tCls;
    });

    let peekCls = 'peek-btn off';
    let peekPressed = false;
    let peekTxt = '👁 Враг';
    if (isMorning) {
      peekPressed = view === 'rival';
      peekCls = 'peek-btn';
      peekTxt = peekPressed ? '← Моё' : '👁 Враг';
    } else if (g.phase === 'day' && view !== 'both') {
      if (view === 'mine') {
        const rvSt = laneStatus(g.sides[1]);
        peekPressed = false;
        if (rvSt.done) { peekCls = 'peek-btn ok'; peekTxt = 'Враг: ✓'; }
        else if (rvSt.leaking) { peekCls = 'peek-btn alert'; peekTxt = '⚠ Враг: ' + rvSt.rem; }
        else { peekCls = 'peek-btn'; peekTxt = '👁 Враг: ' + rvSt.rem; }
      } else {
        const mySt = laneStatus(g.sides[0]);
        peekPressed = true;
        if (mySt.done) { peekCls = 'peek-btn ok'; peekTxt = '← Моё: ✓'; }
        else if (mySt.leaking) { peekCls = 'peek-btn alert'; peekTxt = '⚠ Моё: ' + mySt.rem; }
        else { peekCls = 'peek-btn'; peekTxt = '← Моё: ' + mySt.rem; }
      }
    }
    setCache('peek', peekCls + '|' + peekPressed + '|' + peekTxt, () => {
      const pb = $('bPeek');
      if (!pb) return;
      pb.className = peekCls;
      pb.setAttribute('aria-pressed', peekPressed ? 'true' : 'false');
      pb.textContent = peekTxt;
    });

    setCache('prepOn', isMorning, () => { $('prepWrap').className = isMorning ? 'pbar-thin' : 'pbar-thin off'; });
    if (isMorning) {
      const pW = (Math.max(0, Math.min(1, g.morningLeft / B.eco.morningTime)) * 100).toFixed(1) + '%';
      const pCls = g.morningLeft < 10 ? 'hot' : g.morningLeft < 20 ? 'warn' : '';
      setCache('pBar', pW + '|' + pCls, () => {
        $('prepBar').style.width = pW;
        $('prepBar').className = pCls;
      });
    }

    for (const i of [0, 1]) {
      const s = g.sides[i];
      const f = Math.max(0, s.trust) / Math.max(1, s.trustMax);
      const w = (f * 100).toFixed(1) + '%';
      const cls = f < 0.3 ? 'bad' : f < 0.6 ? 'warn' : '';
      const txt = String(fmt(Math.max(0, s.trust)));
      setCache('kb' + i, w + '|' + cls + '|' + txt, () => {
        $('hBar' + i).style.width = w;
        $('hBar' + i).className = cls;
        $('hTrust' + i).textContent = txt;
      });
    }

    const bankWave = me.shops.reduce((a, sh) => a + (C.stats(sh.type, sh.up).waveGold || 0), 0);
    const resHtml =
      `<span>${ICO.coin}${fmt(me.coins)}</span>` +
      `<span>${ICO.energy}${me.influence}</span>` +
      `<span>${ICO.inc}+${B.eco.baseIncome + me.bonus + bankWave}</span>` +
      `<span>⛨${me.shops.length}</span>`;
    setCache('res0', resHtml, () => { $('hRes0').innerHTML = resHtml; });
  }

  $('bPeek').addEventListener('click', () => {
    if (!g) return;
    if (g.phase === 'morning') {
      drawer = null; sel = null; previewType = null; sellConfirmId = null; rerollConfirm = false;
      view = view === 'rival' ? 'mine' : 'rival';
      renderPanel(); renderDrawer(); renderHUD();
    } else if (g.phase === 'day' && view !== 'both') {
      view = view === 'rival' ? 'mine' : 'rival';
      autoSwitchedRival = true;
      renderPanel(); renderHUD();
    }
  });

  // ------------------------------------------------------------ хелперы волн, башен и комбо
  const TAGTXT = { rest: 'передышка', peak: 'сильная', crowd: 'толпа!', boss: 'босс!' };
  const ABILITY_SHORT = {
    runner: 'быстрый', splitter: 'делится ×2', medic: 'лечит', tank: 'броня, реген',
    booster: 'ускоряет', shield: 'режет пули', matryoshka: 'делится ×3',
    jammer: 'глушит 3.5 с', kamikaze: '×3 по Базе', juggernaut: 'щит волны',
  };
  const ABILITY_CLS = {
    runner: 'fast', splitter: 'rage', medic: 'heal', tank: 'unslow',
    booster: 'haste', shield: 'shield', matryoshka: 'rage',
    jammer: 'smoke', kamikaze: 'raider', juggernaut: 'ward',
  };
  function armorLabel(armorKey) {
    return (C.ARMOR[armorKey]?.name || armorKey).toLowerCase();
  }
  function abilityBadge(type, fallback) {
    const ab = ABILITY_SHORT[type] || fallback;
    if (!ab) return '';
    const abCls = ABILITY_CLS[type] ? ' ' + ABILITY_CLS[type] : '';
    return ` <span class="ab${abCls}">${ab}</span>`;
  }
  function hasComboPartner(type, palette) {
    return C.COMBOS.some(([a, b]) => (a === type && palette.includes(b)) || (b === type && palette.includes(a)));
  }
  function dominantWaveArmor(day) {
    const w = C.waveSummary(day);
    const weights = {};
    for (const gr of w.groups) {
      const arm = B.buyers[gr.type].armor;
      weights[arm] = (weights[arm] || 0) + gr.count * gr.desire;
    }
    let best = null, bestW = -1;
    for (const [arm, wt] of Object.entries(weights)) {
      if (wt > bestW) { bestW = wt; best = arm; }
    }
    return best;
  }
  function waveMiniHTML(day) {
    const w = C.waveSummary(day);
    const total = w.groups.reduce((a, gr) => a + gr.count, 0);
    const domArm = dominantWaveArmor(day);
    const arm = domArm ? C.ARMOR[domArm] : null;
    const hps = w.groups.map(gr => fmt(gr.desire));
    const minHp = Math.min(...hps), maxHp = Math.max(...hps);
    const hpTxt = minHp === maxHp ? String(minHp) : `${minHp}-${maxHp}`;
    const tagBadge = w.tag ? `<span class="wtag ${w.tag}">${TAGTXT[w.tag] || w.tag}</span>` : '';
    return `<div class="wave-mini">` +
      `<b>Волна ${day}: ${w.name}</b>${tagBadge}` +
      `<span class="wm-r">` +
      `<span class="nw">×${total}</span>` +
      (arm ? `<span class="nw"><i class="dot" style="background:${arm.color}"></i>${arm.short}</span>` : '') +
      `<span class="nw">ХП ${hpTxt}</span>` +
      `</span></div>`;
  }
  function brushInfoHTML(t, day, me) {
    const S = B.shops[t], st = C.stats(t, false);
    const domArm = dominantWaveArmor(day);
    let statsTxt = '';
    let multBadge = '';
    if (st.aura) {
      statsTxt = `аура +${Math.round(st.aura.speed * 100)}% ск. +${Math.round(st.aura.dmg * 100)}% ур.`;
    } else if (st.spotlight) {
      statsTxt = `луч +${Math.round(st.spotlight.amp * 100)}..${Math.round(st.spotlight.soloAmp * 100)}% · д.${st.range}`;
    } else {
      const atk = C.ATTACK[st.atk];
      statsTxt = `${st.rate}/с<i class="dot" style="background:${atk.color}"></i>· д.${st.range}`;
      if (domArm && atk && atk.vs[domArm] != null) {
        const mult = atk.vs[domArm];
        if (mult >= 1.05) multBadge = `<span class="bi-mult good">+${Math.round((mult - 1) * 100)}%</span>`;
        else if (mult <= 0.95) multBadge = `<span class="bi-mult bad">−${Math.round((1 - mult) * 100)}%</span>`;
      }
    }
    const activeCell = hoverCell || sel;
    const tile = activeCell ? C.tileAt(g.tiles, activeCell.col, activeCell.side, activeCell.row) : null;
    const tileTxt = tile ? ` · [${C.TILES[tile.kind].icon} ${C.TILES[tile.kind].name}]` : '';
    const comboTxt = S.comboHint ? `Комбо: ${S.comboHint} · ` : '';
    const ups = `→ ${S.ups.a.name} ${S.ups.a.cost}g / ${S.ups.b.name} ${S.ups.b.cost}g`;
    return `<div class="brush-info">` +
      `<div class="bi-row">` +
      `<span class="bi-name">T${S.tier} ${S.name} · ${S.cost}g${tileTxt}</span>` +
      `<span class="bi-stats">${statsTxt}</span>` +
      multBadge +
      `<button type="button" class="bi-x" data-clear-brush="1" aria-label="Снять кисть">×</button>` +
      `</div>` +
      `<div class="bi-sub">${comboTxt}${ups}</div>` +
      `</div>`;
  }
  function shopLine(t, up) {
    const st = C.stats(t, up);
    if (st.aura) return `аура: +${Math.round(st.aura.speed * 100)}% ск., +${Math.round(st.aura.dmg * 100)}% ур.${st.aura.trueDmg ? ', без штрафа' : ''}`;
    if (st.spotlight) return `луч +${Math.round(st.spotlight.amp * 100)}..${Math.round(st.spotlight.soloAmp * 100)}% · д.${st.range}`;
    return `${C.ATTACK[st.atk].name.toLowerCase()} · ${st.rate}/с · д.${st.range}`;
  }

  // ------------------------------------------------------------ выдвижная шторка (Наёмники / База / Завод)
  function closeDrawer() {
    if (!drawer) return;
    drawer = null; renderDrawer(); renderPanel();
  }
  function toggleDrawer(k) {
    drawer = drawer === k ? null : k;
    if (drawer && view === 'rival') view = 'mine';
    renderDrawer(); renderPanel();
  }
  function renderDrawer() {
    const D = $('drawer'), BG = $('drawerBg');
    if (!D || !BG || !g) return;
    if (!drawer || g.phase !== 'morning' || MP.isReady()) {
      D.className = 'drawer'; D.setAttribute('aria-hidden', 'true');
      BG.className = 'drawer-bg';
      drawerState = { open: null, day: g.day };
      return;
    }

    const keepScroll = drawerState.open === drawer && drawerState.day === g.day;
    const prevBody = keepScroll ? D.querySelector('.drawer-body') : null;
    const prevScroll = prevBody ? prevBody.scrollTop : 0;

    const me = g.sides[0];
    const rvSnap = (g.snap && g.snap[1]) || g.sides[1];
    let title = '', meta = '', body = '';

    if (drawer === 'merc') {
      title = 'Наёмники';
      meta = `${ICO.energy}${me.influence} · +${B.eco.baseIncome + me.bonus} дох.`;
      const counts = {};
      me.ordered.forEach(id => { counts[id] = (counts[id] || 0) + 1; });
      const intrHint = g.day === 1 && me.influence === 0
        ? `У соперника башен: ${rvSnap.shops.length}. Первые +${B.eco.influencePerDay + me.conn} энергии появятся после 1-й волны.`
        : `У соперника башен: ${rvSnap.shops.length}. Каждый наёмник ломает чужую связку и навсегда повышает ваш доход.`;
      body = `<p class="hint" style="margin-top:0">${intrHint}</p><div class="list">` +
        B.intrigues.map(I =>
          `<div class="li"><span class="ics">${I.groups.map(([t]) => Render.img('e', t, '', 32)).join('')}</span>` +
          `<div class="tx"><b>${I.name}${counts[I.id] ? ` ×${counts[I.id]}` : ''}${abilityBadge(I.groups[0][0])}</b>` +
          `<small>${I.what} · +${I.bonus} к доходу</small></div>` +
          `<button class="btn sm" data-intr="${I.id}" ${me.influence < I.cost ? 'disabled' : ''}>${ICO.energy}${I.cost}</button></div>`
        ).join('') + '</div>';
    } else if (drawer === 'king') {
      title = 'База';
      meta = `${fmt(me.trust)}/${me.trustMax} ХП · ${ICO.energy}${me.influence}`;
      const couHint = g.day === 1 && me.influence === 0
        ? `Энергия появится после 1-й волны (+${B.eco.influencePerDay + me.conn}). Улучшения Базы усиливают защиту и дают доход.`
        : 'Прорвавшиеся враги бьют по Базе. Каждое улучшение навсегда добавляет доход золота.';
      body = `<div class="li" style="margin-bottom:6px"><div class="tx"><b>Прочность Базы: ${fmt(Math.max(0, me.trust))}/${me.trustMax}</b><small>${couHint}</small></div></div>` +
        `<div class="list">` +
        Object.entries(B.council.upgrades).map(([id, U]) => {
          const lv = me.upg[id], max = lv >= U.costs.length;
          return `<div class="li"><div class="tx"><b>${U.name}<span class="lv">${U.costs.map((_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('')}</span></b>` +
            `<small>${U.what} · +${U.bonus} к доходу</small></div>` +
            `<button class="btn sm" data-cou="${id}" ${max || me.influence < U.costs[lv] ? 'disabled' : ''}>${max ? 'макс.' : ICO.energy + U.costs[lv]}</button></div>`;
        }).join('') + '</div>';
    } else {
      title = 'Завод';
      meta = `${ICO.coin}${fmt(me.coins)} · ${ICO.energy}${me.influence}`;
      const c = B.eco.connCost(me.conn);
      const bankWave = me.shops.reduce((a, sh) => a + (C.stats(sh.type, sh.up).waveGold || 0), 0);
      body = `<div class="list">` +
        `<div class="li"><div class="tx"><b>Заводы: ${me.conn}</b><small>Каждый завод даёт +1 энергию за волну. Следующий дороже.</small><small>Сейчас за волну: +${B.eco.influencePerDay + me.conn} энергии</small></div>` +
        `<button class="btn sm" data-conn="1" ${me.coins < c ? 'disabled' : ''}>${ICO.coin}${c}</button></div>` +
        `<div class="li"><div class="tx"><b>Доход золота за волну: ${B.eco.baseIncome + me.bonus + bankWave}</b><small>База ${B.eco.baseIncome} + наёмники и База ${me.bonus}${bankWave ? ` + Сейфы ${bankWave}` : ''}</small></div></div>` +
        `</div>`;
    }

    D.innerHTML =
      `<div class="drawer-hdr"><b>${title}</b><span class="drawer-meta">${meta}</span><button class="drawer-x" data-close-drawer="1" aria-label="Закрыть">×</button></div>` +
      `<div class="drawer-body">${body}</div>`;
    D.className = 'drawer on';
    D.setAttribute('aria-hidden', 'false');
    BG.className = 'drawer-bg on';
    if (keepScroll) {
      const nb = D.querySelector('.drawer-body');
      if (nb) nb.scrollTop = prevScroll;
    }
    drawerState = { open: drawer, day: g.day };
  }

  $('drawerBg').addEventListener('click', closeDrawer);
  $('drawer').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.closeDrawer) { closeDrawer(); return; }
    let r = null;
    if (d.intr) {
      r = C.act(g, 0, { kind: 'intrigue', id: d.intr });
      if (r.ok) toast('Отправлен: ' + C.INTR[d.intr].name);
    } else if (d.cou) {
      r = C.act(g, 0, { kind: 'council', id: d.cou });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.upgrade(); toast(B.council.upgrades[d.cou].name + ': улучшено'); }
    } else if (d.conn) {
      r = C.act(g, 0, { kind: 'conn' });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.upgrade(); toast('Новый завод: +1 энергия за волну'); }
    }
    if (r && !r.ok) toast(r.msg, true);
    saveSafe(); renderDrawer(); renderPanel(); renderHUD();
  });

  // ------------------------------------------------------------ компактный нижний док
  function renderPanel() {
    const P = $('panel'); if (!g) return;
    const me = g.sides[0], rv = g.sides[1];
    const mpReady = mode === 'mp' && MP.isReady();

    if (g.phase === 'day') {
      const st = me.stats || { earned: 0, sat: 0, comp: 0 };
      const rs = rv.stats || { earned: 0, sat: 0, comp: 0 };
      P.innerHTML =
        `<div class="battle-dock">` +
        `<div class="bcontrols">` +
        `<nav class="views">${[['mine', 'Моё'], ['rival', 'Враг'], ['both', 'Оба']].map(([k, t]) =>
          `<button data-v="${k}" aria-pressed="${view === k}">${t}</button>`).join('')}</nav>` +
        `<div class="speed">${[['pause', paused ? '▶' : '⏸'], [1, '×1'], [2, '×2'], [4, '×4']].map(([k, t]) =>
          `<button data-s="${k}" aria-pressed="${k === 'pause' ? paused : (!paused && speed === k)}">${t}</button>`).join('')}</div>` +
        `</div>` +
        `<div class="stats">` +
        `<button type="button" class="stat${view === 'mine' ? ' active' : ''}" data-v="mine">Вы · <b id="dE0">${fmt(st.earned)}</b>g · уб. <b id="dS0">${st.sat}</b> · прор. <b id="dC0"${st.comp > 0 ? ' class="leak"' : ''}>${st.comp}</b></button>` +
        `<button type="button" class="stat r${view === 'rival' ? ' active' : ''}" data-v="rival">Враг · уб. <b id="dS1">${rs.sat}</b> · прор. <b id="dC1"${rs.comp > 0 ? ' class="leak"' : ''}>${rs.comp}</b></button>` +
        `</div></div>`;
      return;
    }

    if (g.phase !== 'morning') {
      P.innerHTML = '<p class="hint" style="text-align:center;margin:10px 0">…</p>';
      return;
    }

    if (mpReady) {
      P.innerHTML = waveMiniHTML(g.day) +
        `<div class="mp-wait"><p class="hint" id="mpStat" style="text-align:center;margin:2px 0">${MP.mpStatus()}</p>` +
        `<button class="btn alt mp-cancel" data-cancel-ready="1">Отменить готовность</button><div id="mpMenu"></div></div>`;
      return;
    }

    const selectedShop = sel ? C.shopAt(me, sel.col, sel.side, sel.row) : null;
    const headerBar = (!selectedShop && brushId) ? brushInfoHTML(brushId, g.day, me) : waveMiniHTML(g.day);
    const domArm = dominantWaveArmor(g.day);
    const palette = me.palette || C.TYPES.slice(0, 6);

    let topBar = '';
    if (selectedShop) {
      const S = B.shops[selectedShop.type];
      const r = C.refund(g, selectedShop);
      const confirm = needsSellConfirm(selectedShop);
      const armedSell = confirm && sellConfirmId === selectedShop.id;
      const tile = C.tileAt(g.tiles, selectedShop.col, selectedShop.side, selectedShop.row);
      const tilePill = tile
        ? `<span class="tile-pill" style="background:${C.TILES[tile.kind].color}">${C.TILES[tile.kind].icon} ${C.TILES[tile.kind].name}</span>`
        : '';
      const upsHtml = selectedShop.up
        ? '<span class="sel-up-max">МАКС.</span>'
        : ['a', 'b'].map(br => {
            const u = S.ups[br];
            return `<button class="sel-up" data-up="${selectedShop.id}" data-br="${br}" ${me.coins < u.cost ? 'disabled' : ''}>` +
              `<span>→ ${u.name}</span><span class="up-c">${ICO.coin}${u.cost}</span></button>`;
          }).join('');
      topBar = `<div class="sel-bar">` +
        Render.img('t', selectedShop.type, selectedShop.up, 34) +
        `<div class="sel-info"><b>${S.name}${selectedShop.up ? ' · ' + S.ups[selectedShop.up].name : ''}${tilePill}</b>` +
        `<small>${shopLine(selectedShop.type, selectedShop.up)}</small>` +
        `<small class="sel-ab">${selectedShop.up ? S.ups[selectedShop.up].what : (S.comboHint || S.role)}</small>` +
        `</div>` +
        `<div class="sel-acts">${upsHtml}` +
        `<button class="sel-sell ${armedSell ? 'danger' : ''}" data-sell="${selectedShop.id}"><span>${armedSell ? 'Точно?' : (confirm ? 'Продать' : 'Отмена')}</span><span>+${r}g</span></button>` +
        `<button class="sel-x" data-clear-sel="1" aria-label="Закрыть">×</button></div></div>`;
    } else {
      topBar = `<div class="brush-bar">` + palette.map(t => {
        const S = B.shops[t];
        const cant = me.coins < S.cost;
        const active = brushId === t;
        const shortName = S.name.split(' ')[0];
        const atkCol = S.atk ? C.ATTACK[S.atk].color : (t === 'spot' ? '#f0d85c' : '#2ea89c');
        let cntTag = '';
        if (S.atk && domArm && C.ATTACK[S.atk].vs[domArm] != null) {
          const mult = C.ATTACK[S.atk].vs[domArm];
          if (mult >= 1.2) cntTag = '<span class="cnt good">▲</span>';
          else if (mult <= 0.8) cntTag = '<span class="cnt bad">▼</span>';
        }
        const comboPip = hasComboPartner(t, palette) ? '<span class="combo-pip" title="Есть комбо в наборе">✦</span>' : '';
        return `<button class="bcard ${cant ? 'cant' : ''}" data-brush="${t}" aria-pressed="${active}">` +
          cntTag +
          `<i class="bdot" style="background:${atkCol}"></i>` +
          comboPip +
          Render.img('t', t, false, 28) +
          `<span class="bname">${shortName}</span>` +
          `<span class="bcost">${ICO.coin}${S.cost}</span></button>`;
      }).join('') + `</div>`;
    }

    const kingDot = me.trust < me.trustMax * 0.7 ? '<span class="pip"></span>' : '';
    const mercBdg = me.ordered.length > 0 ? `<span class="bdg">${me.ordered.length}</span>` : '';
    const showReroll = me.mode === 'prophet' && (me.rerollsLeft || 0) > 0;
    const rerollBtn = showReroll
      ? `<button class="dact reroll${rerollConfirm ? ' armed' : ''}" data-reroll="1" title="Перебросить 6 башен">${rerollConfirm ? 'Точно?' : `🎲 ${me.rerollsLeft}`}</button>`
      : '';

    P.innerHTML = headerBar + topBar +
      `<div class="dock-actions${showReroll ? ' has-reroll' : ''}">` +
      rerollBtn +
      `<button class="dact" data-drawer="merc" aria-pressed="${drawer === 'merc'}">Наёмники${mercBdg}</button>` +
      `<button class="dact" data-drawer="king" aria-pressed="${drawer === 'king'}">База${kingDot}</button>` +
      `<button class="dact" data-drawer="eco" aria-pressed="${drawer === 'eco'}">Завод</button>` +
      `<button class="go" id="bGo">В бой →</button>` +
      `</div>`;
  }

  function updateDayStats() {
    if (g.phase !== 'day') return;
    for (const i of [0, 1]) {
      const st = g.sides[i].stats, a = $('dS' + i);
      if (!a || !st) return;
      a.textContent = st.sat;
      const cEl = $('dC' + i);
      if (cEl) { cEl.textContent = st.comp; cEl.className = st.comp > 0 ? 'leak' : ''; }
      const e = $('dE' + i); if (e) e.textContent = fmt(st.earned);
    }
  }

  $('panel').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.cancelReady) { MP.mpCancelReady(); return; }
    if (d.menu) {
      MP.leaveGame(); mode = 'bot';
      g = C.newGame(12345, { mode: gameMode });
      view = 'mine'; autoSwitchedRival = false; sel = null; previewType = null; brushId = null; hoverCell = null; drawer = null; sellConfirmId = null; rerollConfirm = false; shownPhase = null;
      hideWaveBanner(); renderDrawer(); renderPanel(); showMenu(); return;
    }
    if (d.v) {
      view = d.v;
      if (g.phase === 'day') {
        autoSwitchedRival = true;
        if (d.v === 'mine' || d.v === 'both') battleView = d.v;
      }
      renderPanel(); renderHUD(); return;
    }
    if (d.s) {
      if (d.s === 'pause') paused = !paused; else { speed = +d.s; paused = false; }
      renderPanel(); return;
    }
    if (d.reroll) {
      if (!rerollConfirm) {
        rerollConfirm = true; renderPanel();
        toast('Нажмите ещё раз, чтобы перебросить 6 башен');
        return;
      }
      rerollConfirm = false;
      const res = C.act(g, 0, { kind: 'reroll' });
      if (res.ok) {
        brushId = null; previewType = null; sel = null; sellConfirmId = null;
        if (typeof SFX !== 'undefined') SFX.upgrade();
        toast('Новые 6 башен! Осталось перебросов: ' + g.sides[0].rerollsLeft, false, 2400);
      } else {
        toast(res.msg, true);
      }
      saveSafe(); renderPanel(); renderHUD(); return;
    }
    rerollConfirm = false;
    if (d.drawer) { toggleDrawer(d.drawer); return; }
    if (d.clearSel) { sel = null; previewType = null; sellConfirmId = null; renderPanel(); return; }
    if (d.clearBrush) { brushId = null; previewType = null; renderPanel(); return; }
    if (b.id === 'bGo') { beginDay(); return; }

    if (d.brush) {
      const t = d.brush;
      if (view === 'rival') view = 'mine';
      if (drawer) { drawer = null; renderDrawer(); }
      if (sel && !C.shopAt(g.sides[0], sel.col, sel.side, sel.row)) {
        const res = C.act(g, 0, { kind: 'build', type: t, col: sel.col, side: sel.side, row: sel.row });
        if (res.ok) {
          if (typeof SFX !== 'undefined') SFX.build();
          sel = null; brushId = t; previewType = null;
        } else {
          toast(res.msg, true);
        }
      } else {
        sel = null; sellConfirmId = null;
        brushId = brushId === t ? null : t;
        previewType = brushId;
      }
      saveSafe(); renderPanel(); renderHUD(); return;
    }

    let r;
    if (d.up) {
      r = C.act(g, 0, { kind: 'upgrade', id: +d.up, branch: d.br });
      sellConfirmId = null;
      if (r.ok && typeof SFX !== 'undefined') SFX.upgrade();
    } else if (d.sell) {
      const sid = +d.sell;
      const shop = g.sides[0].shops.find(x => x.id === sid);
      const confirm = shop && needsSellConfirm(shop);
      if (confirm && sellConfirmId !== sid) { sellConfirmId = sid; renderPanel(); return; }
      sellConfirmId = null;
      r = C.act(g, 0, { kind: 'sell', id: sid });
      if (r.ok) {
        sel = null;
        if (typeof SFX !== 'undefined') SFX.sell();
        toast((confirm ? 'Продано: +' : 'Отменено: +') + r.msg + ' золота');
      }
    }
    if (r && !r.ok) toast(r.msg, true);
    saveSafe(); renderPanel(); renderHUD();
  });

  cv.addEventListener('pointerdown', e => {
    if (!g) return;
    if (g.phase === 'day') { swipeStart = { x: e.clientX, y: e.clientY, t: performance.now() }; return; }
    if (g.phase !== 'morning' || MP.isReady()) return;
    rerollConfirm = false;
    if (drawer) { closeDrawer(); return; }
    if (view === 'rival') { view = 'mine'; renderPanel(); renderHUD(); return; }
    const rect = cv.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    const R = Render.rects({ g, view, sel, previewType, brushId, hoverCell }).find(r => r.si === 0);
    if (!R) return;
    const c = Render.tapCell(R, px, py);
    sellConfirmId = null;
    if (!c) { sel = null; previewType = null; renderPanel(); return; }
    const existing = C.shopAt(g.sides[0], c.col, c.side, c.row);
    if (existing) {
      sel = (sel && sel.col === c.col && sel.side === c.side && sel.row === c.row) ? null : c;
      previewType = null; renderPanel(); return;
    }
    if (brushId) {
      const res = C.act(g, 0, { kind: 'build', type: brushId, col: c.col, side: c.side, row: c.row });
      if (res.ok) { if (typeof SFX !== 'undefined') SFX.build(); sel = null; }
      else toast(res.msg, true);
      saveSafe(); renderPanel(); renderHUD();
    } else {
      sel = c; previewType = null; renderPanel();
    }
  });

  cv.addEventListener('pointerup', e => {
    if (!swipeStart) return;
    const s = swipeStart; swipeStart = null;
    if (!g || g.phase !== 'day') return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y, dt = performance.now() - s.t;
    if (dt < 600 && Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      if (dx < 0 && view === 'mine') { view = 'rival'; autoSwitchedRival = true; renderPanel(); renderHUD(); }
      else if (dx > 0 && view === 'rival') { view = 'mine'; autoSwitchedRival = true; renderPanel(); renderHUD(); }
    }
  });
  cv.addEventListener('pointercancel', () => { swipeStart = null; });
  cv.addEventListener('pointermove', e => {
    if (!g || g.phase !== 'morning' || view !== 'mine' || e.pointerType === 'touch') { hoverCell = null; return; }
    const rect = cv.getBoundingClientRect();
    const R = Render.rects({ g, view, sel, previewType, brushId, hoverCell }).find(r => r.si === 0);
    hoverCell = R ? Render.tapCell(R, e.clientX - rect.left, e.clientY - rect.top) : null;
  });
  cv.addEventListener('pointerleave', () => { hoverCell = null; swipeStart = null; });

  // ------------------------------------------------------------ фазы
  function mercList(ids) {
    const n = {}; for (const id of ids) n[id] = (n[id] || 0) + 1;
    return Object.entries(n).map(([id, k]) => C.INTR[id].name + (k > 1 ? ' ×' + k : '')).join(', ');
  }
  function beginDay() {
    if (g.phase !== 'morning') return;
    drawer = null; renderDrawer();
    if (mode === 'mp') { sel = null; previewType = null; brushId = null; sellConfirmId = null; rerollConfirm = false; MP.mpReady(); return; }
    startWave();
  }
  function startWave() {
    sel = null; previewType = null; brushId = null; hoverCell = null; drawer = null; sellConfirmId = null; rerollConfirm = false; swipeStart = null;
    hideWaveBanner(); renderDrawer();
    C.startDay(g);
    acc = 0; paused = false; autoSwitchedRival = false;
    view = battleView || 'mine';
    if (typeof SFX !== 'undefined') SFX.waveStart();
    renderPanel(); renderHUD();
    const inc = g.sides[0].incoming;
    if (inc.length) toast('Соперник прислал: ' + mercList(inc), true, 3500);
    else toast(`Волна ${g.day} пошла`);
  }
  function onPhase() {
    if (shownPhase === g.phase + g.day) return;
    if (g.phase === 'evening') {
      const finishedDay = g.day;
      const ha = g.sides[0].history.at(-1), hb = g.sides[1].history.at(-1);
      C.nextMorning(g);
      sel = null; previewType = null; brushId = null; hoverCell = null; drawer = null; sellConfirmId = null; rerollConfirm = false; swipeStart = null;
      view = 'mine'; autoSwitchedRival = false;
      if (mode === 'bot') C.botMorning(g, 1, botStyle);
      else MP.resetDayReady(g.day);
      shownPhase = g.phase + g.day;
      saveSafe(); renderDrawer(); renderPanel(); renderHUD();
      if (ha) showWaveBanner(finishedDay, ha, hb);
      return;
    }
    shownPhase = g.phase + g.day;
    if (g.phase === 'over') { hideWaveBanner(); drawer = null; renderDrawer(); showOver(); }
    if (g.phase === 'morning') { view = 'mine'; renderDrawer(); renderPanel(); }
    renderHUD();
  }
  function startBot() {
    closeOv(); hideWaveBanner(); MP.leaveGame(); mode = 'bot';
    g = C.newGame((Math.random() * 1e9) | 0, { mode: gameMode });
    C.botMorning(g, 1, botStyle);
    sel = null; previewType = null; brushId = null; hoverCell = null; drawer = null; sellConfirmId = null; rerollConfirm = false; swipeStart = null; shownPhase = null;
    view = 'mine'; autoSwitchedRival = false;
    saveSafe(); onPhase(); renderDrawer(); renderPanel(); renderHUD();
  }
  function newMatch() { if (mode === 'bot') startBot(); else { MP.leaveGame(); showMenu(); } }

  // ------------------------------------------------------------ меню и окна
  function showMenu() {
    const modeBtns =
      `<button type="button" data-gmode="prophet" aria-pressed="${gameMode === 'prophet'}">🎲 Пророк</button>` +
      Object.entries(C.KITS).map(([k, info]) =>
        `<button type="button" data-gmode="${k}" aria-pressed="${gameMode === k}">${info.name}</button>`).join('');
    const modeDesc = gameMode === 'prophet'
      ? 'Каждую игру выпадают 6 случайных башен (от дешёвых к дорогим) + 2 переброса 🎲.'
      : C.KITS[gameMode].desc;
    const styleBtns = Object.entries(BOT_STYLES).map(([k, info]) =>
      `<button type="button" data-bstyle="${k}" aria-pressed="${botStyle === k}">${info.label}</button>`).join('');
    openOv(`<h2>Застава · Мастерская</h2>
    <p class="lead">Бытовая физика вместо заумных таблиц: Масло + Огонь, Вода + Ток, Кислота + Пули.</p>
    <div class="sec-lbl" style="margin-top:6px">Набор башен</div>
    <div class="bstyles four" role="group" aria-label="Набор башен">${modeBtns}</div>
    <p class="bdesc" id="modeDesc">${modeDesc}</p>
    <div class="sec-lbl">Стиль бота</div>
    <div class="bstyles" role="group" aria-label="Стиль бота">${styleBtns}</div>
    <p class="bdesc" id="botDesc">${BOT_STYLES[botStyle].desc}</p>
    <button class="btn go full" data-a="bot">Играть против бота</button>
    <button class="btn go full" style="margin-top:6px;background:linear-gradient(180deg,#3d8a34,#286422);border-color:#1e4a19" data-a="host">Играть с другом (${modeLabel(gameMode)})</button>
    <div class="row" style="margin-top:9px"><input id="iCode" maxlength="4" inputmode="numeric" pattern="[0-9]*" placeholder="код из 4 цифр" autocomplete="off" style="flex:1;height:42px;border-radius:10px;border:2px solid var(--line);padding:0 12px;font:15px Rubik;background:var(--paper);user-select:text">
    <button class="btn" data-a="join">Войти</button></div>
    <p class="proto">Нажмите «?» в игре: подсказка по комбо, особым клеткам и вашим 6 башням.</p>`);
  }
  function showHost() {
    const code = MP.newCode(), link = MP.shareUrl() + '#z-' + code;
    MP.joinGame(code, 'host', { mode: gameMode });
    openOv(`<h2>Игра с другом · ${modeLabel(gameMode)}</h2>
    <p class="lead">Отправьте другу ссылку — матч начнётся сразу, как он откроет её.</p>
    <input id="iLink" readonly value="${link}" style="width:100%;height:42px;border-radius:10px;border:2px solid var(--line);padding:0 10px;font:13.5px Rubik;background:var(--paper);user-select:text">
    <button class="btn go full" style="margin-top:8px" data-a="copy">Скопировать ссылку</button>
    <p class="lead" style="margin-top:12px">Код игры: <b style="font-size:28px;letter-spacing:.15em">${code}</b><br>Друг вводит его в меню: «Войти».</p>
    <p class="hint">Ждём друга…</p>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">Отмена</button>`);
  }
  function showJoining(code) {
    openOv(`<h2>Подключение</h2><p class="lead">Входим в игру <b>${code}</b>…</p><p class="hint">Набор башен и особые клетки автоматически синхронизируются с создателем комнаты.</p><button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }
  function showNoRoom() {
    openOv(`<h2>Нет связи</h2><p class="lead">Игра с другом сейчас недоступна.</p><button class="btn go full" data-a="bot">Играть против бота</button><button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }
  function showBusy() {
    openOv(`<h2>Игра уже идёт</h2><p class="lead">К этой комнате уже подключился другой игрок.</p><button class="btn go full" data-a="menu">В меню</button>`);
  }

  function openOv(html) { $('sheet').innerHTML = html; $('ov').classList.add('on'); }
  function closeOv() { $('ov').classList.remove('on'); }
  $('sheet').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.gmode) {
      const m = b.dataset.gmode;
      if (m === 'prophet' || C.KITS[m]) {
        gameMode = m;
        $('sheet').querySelectorAll('[data-gmode]').forEach(el => el.setAttribute('aria-pressed', el.dataset.gmode === m ? 'true' : 'false'));
        const d = $('modeDesc');
        if (d) d.textContent = m === 'prophet' ? 'Каждую игру выпадают 6 случайных башен (от дешёвых к дорогим) + 2 переброса 🎲.' : C.KITS[m].desc;
        const hb = $('sheet').querySelector('[data-a="host"]');
        if (hb) hb.textContent = `Играть с другом (${modeLabel(gameMode)})`;
      }
      return;
    }
    if (b.dataset.bstyle) {
      const k = b.dataset.bstyle;
      if (BOT_STYLES[k]) {
        botStyle = k;
        $('sheet').querySelectorAll('[data-bstyle]').forEach(el => el.setAttribute('aria-pressed', el.dataset.bstyle === k ? 'true' : 'false'));
        const desc = $('botDesc'); if (desc) desc.textContent = BOT_STYLES[k].desc;
      }
      return;
    }
    const a = b.dataset.a;
    if (a === 'close') closeOv(); if (a === 'again') newMatch();
    if (a === 'bot') startBot(); if (a === 'host') { MP.leaveGame(); showHost(); }
    if (a === 'menu') {
      MP.leaveGame(); mode = 'bot';
      g = C.newGame(12345, { mode: gameMode });
      view = 'mine'; autoSwitchedRival = false; sel = null; previewType = null; brushId = null; hoverCell = null; drawer = null; sellConfirmId = null; rerollConfirm = false; shownPhase = null; swipeStart = null;
      hideWaveBanner(); renderDrawer(); renderPanel(); showMenu();
    }
    if (a === 'join') { const v = ($('iCode').value || '').replace(/\D/g, ''); if (!/^[0-9]{4}$/.test(v)) { toast('Код — 4 цифры', true); return; } MP.leaveGame(); showJoining(v); MP.joinGame(v, 'guest'); }
    if (a === 'copy') { const t = $('iLink').value; try { navigator.clipboard.writeText(t).then(() => toast('Ссылка скопирована'), () => { $('iLink').select(); toast('Скопируйте ссылку вручную'); }); } catch (err) { $('iLink').select(); } }
  });
  $('bHelp').addEventListener('click', showIntro);

  function showIntro() {
    const pal = (g && g.sides[0] && g.sides[0].palette) || C.KITS.furnace.palette;
    const combos = C.COMBOS.map(([, , txt]) => `<li><b>${txt}</b></li>`).join('');
    const tiles = Object.values(C.TILES).map(T => `<li><span class="tile-pill" style="background:${T.color};margin:0">${T.icon} ${T.name}</span> — ${T.what}</li>`).join('');
    const towers = pal.map(t => {
      const S = B.shops[t];
      return `<li>${Render.img('t', t, false, 40)}<span><b>T${S.tier} ${S.name}</b> (${S.cost}g) — ${S.role}.<br>${Render.img('t', t, 'a', 22)} «${S.ups.a.name}» (${S.ups.a.cost}g): ${S.ups.a.what}<br>${Render.img('t', t, 'b', 22)} «${S.ups.b.name}» (${S.ups.b.cost}g): ${S.ups.b.what}</span></li>`;
    }).join('');
    const foes = Object.entries(B.buyers).filter(([, U]) => !U.mercOnly)
      .map(([k, U]) => `<li>${Render.img('e', k, '', 36)}<span><b>${U.name}</b>${abilityBadge(k, U.ability)} — ${armorLabel(U.armor)}.</span></li>`).join('');
    const mercs = B.intrigues.map(I => {
      const t = I.groups[0][0];
      return `<li>${Render.img('e', t, '', 36)}<span><b>${I.name}</b> (${ICO.energy}${I.cost}, +${I.bonus} дох.) — ${I.what}.</span></li>`;
    }).join('');
    openOv(`<h2>Застава · Мастерская</h2>
    <p class="lead">Каждый матч — новые 6 башен и новые особые клетки на дороге. Собирайте связки по здравому смыслу.</p>
    <h3 class="h3">5 физических комбо</h3><ul>${combos}</ul>
    <h3 class="h3">4 особые клетки (одинаковые у обоих)</h3><ul style="list-style:none;padding-left:0">${tiles}</ul>
    <h3 class="h3">Ваши 6 башен (${modeLabel(g?.sides[0]?.mode || gameMode)})</h3><ul class="sm icl">${towers}</ul>
    <h3 class="h3">Враги волн</h3><ul class="sm icl">${foes}</ul>
    <h3 class="h3">Наёмники</h3><ul class="sm icl">${mercs}</ul>
    <button class="btn go full" data-a="close">Продолжить</button>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">Выйти в меню</button>`);
  }

  let wbTimer;
  function hideWaveBanner() { clearTimeout(wbTimer); const el = $('waveBanner'); if (el) el.className = ''; }
  function showWaveBanner(day, ha, hb) {
    const el = $('waveBanner'); if (!el) return;
    const clean = ha.comp === 0;
    const head = clean
      ? `Волна ${day} отбита!`
      : `Волна ${day} · прорвалось ${ha.comp} (База −${fmt(ha.trustLost)})`;
    const parts = [
      `<span class="wb-val">${ICO.coin}+${fmt(ha.income)}</span>`,
      ha.cleanBonus > 0 ? `<span class="wb-tag">чистая +${ha.cleanBonus}</span>` : '',
      `<span class="wb-val">${ICO.energy}+${ha.infl}</span>`,
      ha.rewards > 0 ? `<span>наёмники +${fmt(ha.rewards)}</span>` : '',
      hb && hb.comp > 0 ? `<span>у врага прорвалось ${hb.comp}</span>` : '',
    ].filter(Boolean);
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
    ${row('Прочность Базы', fmt(Math.max(0, a.trust)), fmt(Math.max(0, b.trust)))}
    ${row('Всего золота', fmt(a.earnedTotal), fmt(b.earnedTotal))}
    ${row('Башен', a.shops.length, b.shops.length)}
    ${row('Наёмников', sentBy(0), sentBy(1))}</div>
    <button class="btn go full" data-a="again">Сыграть ещё</button>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }

  let tt;
  function toast(msg, red, ms) {
    const el = $('toast'); el.textContent = msg; el.className = 'on' + (red ? ' red' : '');
    clearTimeout(tt); tt = setTimeout(() => el.className = '', ms || 1900);
  }

  // ------------------------------------------------------------ игровой цикл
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
      if (g.phase === 'day' && view === 'mine' && !autoSwitchedRival) {
        if (laneStatus(g.sides[0]).done && !laneStatus(g.sides[1]).done) {
          view = 'rival'; autoSwitchedRival = true;
          renderPanel(); renderHUD();
          toast('Ваша волна отбита! Смотрим бой врага…', false, 2200);
        }
      }
      updateDayStats();
      if (g.phase !== 'day') { saveSafe(); onPhase(); renderPanel(); }
    }
    renderHUD(); Render.draw(now);
    requestAnimationFrame(loop);
  }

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
    mode: () => gameMode,
    palette: () => g?.sides[0]?.palette,
    rerollsLeft: () => g?.sides[0]?.rerollsLeft,
    tiles: () => g?.tiles,
    preview: () => previewType,
    brush: () => brushId,
    drawer: () => drawer,
    view: () => view,
    botStyle: () => botStyle,
    shops: () => g.sides[0].shops.map(s => ({ col: s.col, side: s.side, row: s.row, up: s.up, type: s.type })),
  };
  start();
}
