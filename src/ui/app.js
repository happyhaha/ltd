{
  'use strict';
  const C = Core;
  const $ = id => document.getElementById(id);
  const cv = $('cv');

  const ICO = {
    gold:   '<svg class="ico" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.8" fill="#e8b83a" stroke="#9a6b0c" stroke-width="1.4"/><path d="M8 4.4v7.2M5.8 6.3h4.4M5.8 9.7h4.4" stroke="#9a6b0c" stroke-width="1.2"/></svg>',
    lumber: '<svg class="ico" viewBox="0 0 16 16"><path d="M8 1.5l5 7H9.5l3 5.5h-9l3-5.5H3z" fill="#4fa647" stroke="#22521e" stroke-width="1.1" stroke-linejoin="round"/></svg>',
    food:   '<svg class="ico" viewBox="0 0 16 16"><circle cx="8" cy="8.5" r="5.5" fill="#e0a96d" stroke="#7d4f22" stroke-width="1.2"/><circle cx="6.2" cy="7.2" r="1" fill="#7d4f22"/><circle cx="9.8" cy="7.2" r="1" fill="#7d4f22"/></svg>',
    inc:    '<svg class="ico" viewBox="0 0 16 16"><path d="M3 12L7 7.5l2.5 2.5L13 4.5M13 4.5h-3M13 4.5v3" fill="none" stroke="#f0c85a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    sndOn:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    sndOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
  };

  const BOT_STYLES = {
    balanced:   { label: 'Баланс',   desc: 'Равномерно качает армию, рабочих и отправляет наёмников.' },
    aggressive: { label: 'Агрессия', desc: 'Больше рабочих, копит дерево и давит тяжёлыми наёмниками.' },
    defensive:  { label: 'Защита',   desc: 'Рано усиливает Короля и строит плотную линию обороны.' },
  };

  const fmt = n => Math.floor(n + 1e-6);
  const fmtMMSS = sec => {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    return m + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  };
  const codeToSeed = code => {
    let h = 2166136261;
    const str = String(code || '1');
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return (h >>> 0) || 12345;
  };

  let g = null;
  let view = 'mine';          // 'mine' | 'rival' | 'both'
  let battleView = 'mine';    // запоминаем выбранный вид боя между волнами
  let autoSwitchedRival = false;
  let swipeStart = null;
  let brushId = null;         // активная карточка-«кисть» для быстрой постановки
  let sel = null;             // выбранная клетка / стоящий воин { col, row }
  let hoverCell = null;       // наведённая клетка (для призрака на ПК/стилусе)
  let drawer = null;          // null | 'merc' | 'king' | 'eco'
  let sellConfirmId = null;
  let rerollConfirm = false;
  let speed = 1;
  let paused = false;
  let acc = 0;
  let last = 0;
  let shownPhase = null;
  let mode = 'bot';
  let gameScale = 1;
  let gameRace = 'prophet';
  let menuPickRace = 'mech';
  let botStyle = 'balanced';
  let drawerState = { open: null, wave: null };

  const modeLabel = rid => rid === 'prophet' ? 'Пророк' : (C.RACE_BY_ID[rid]?.nameRu || rid);
  const needsSellConfirm = u => u.builtWave !== g.wave || (u.spentWave === g.wave && u.spentAmount > C.FIGHTERS[u.typeId].cost.gold);

  function renderMuteBtn() {
    const btn = $('bMute');
    if (!btn) return;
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

  Render.init(cv, () => ({ g, view, sel, brushId, hoverCell, autoSwitched: autoSwitchedRival }));
  MP.init({
    getGame: () => g,
    getMode: () => mode,
    setMode: m => { mode = m; },
    onStart: cfg => {
      closeOv();
      hideWaveBanner();
      gameScale = cfg.scale === 3 ? 3 : 1;
      gameRace = cfg.race === 'prophet' || (cfg.race && C.RACE_BY_ID[cfg.race]) ? cfg.race : 'prophet';
      if (gameRace !== 'prophet') menuPickRace = gameRace;
      g = C.newGame(codeToSeed(cfg.code), { scale: gameScale, race: gameRace, isGuest: cfg.role === 'guest' });
      sel = null; brushId = null; hoverCell = null; drawer = null; sellConfirmId = null; rerollConfirm = false; shownPhase = null;
      view = 'mine'; autoSwitchedRival = false;
      onPhase();
      renderPanel();
      renderDrawer();
      toast(`Соперник на месте (${modeLabel(gameRace)} · ${C.scaleCfg(gameScale).label}). Готовьтесь к 1-й волне!`, false, 3200);
    },
    onRenderPanel: () => { renderPanel(); renderDrawer(); },
    onStartWave: () => startWave(),
    onShowHost: () => showHost(),
    onShowNoRoom: () => showNoRoom(),
    onShowBusy: () => showBusy(),
    onToast: (msg, red, ms) => toast(msg, red, ms),
    getEl: $,
  });

  // ------------------------------------------------------------ старт
  function start() {
    renderMuteBtn();
    const code = (location.hash.match(/^#z-([a-z0-9]{4,8})$/) || [])[1];
    g = C.newGame(12345, { scale: gameScale, race: gameRace });
    view = 'mine';
    if (code) {
      mode = 'mp';
      showJoining(code);
      MP.joinGame(code, 'guest');
    } else {
      showMenu();
    }
    renderPanel();
    renderDrawer();
    shownPhase = g.phase + g.wave;
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ компактная 2-строчная шапка (HUD)
  const hudCache = {};
  function setCache(key, val, apply) {
    if (hudCache[key] !== val) { hudCache[key] = val; apply(); }
  }

  function renderHUD() {
    if (!g) return;
    const me = g.sides[0];
    const cfg = C.scaleCfg(g.scale);
    const isMorning = g.phase === 'morning';

    const appEl = $('app');
    const isBattleBoth = g.phase === 'day' && view === 'both';
    setCache('appCls', isBattleBoth, () => {
      if (appEl && appEl.classList) appEl.classList.toggle('is-battle-both', isBattleBoth);
    });

    setCache('wave', `Волна ${Math.min(g.wave, C.MAX_WAVES)}/${C.MAX_WAVES}`, () => { $('hWave').textContent = hudCache.wave; });
    setCache('scale', cfg.label, () => { $('hScale').textContent = cfg.label; });

    let tTxt = '';
    let tCls = 'chip timer-pill';
    if (isMorning) {
      tTxt = MP.isReady() ? 'ждём…' : fmtMMSS(g.prepLeft);
      if (g.prepLeft < 10 && !MP.isReady()) tCls = 'chip timer-pill hot';
    } else if (g.phase === 'day') {
      const rem = me.arena ? (me.arena.pending.length - me.arena.pi) + me.arena.attackersAlive : 0;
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

    function arenaStatus(side) {
      const ar = side && side.arena;
      if (!ar) return { rem: 0, leaking: false, done: false };
      const rem = (ar.pending.length - ar.pi) + ar.attackersAlive;
      const leaking = !ar.done && (ar.leaks > 0 || ar.units.some(u => u.alive && u.team === 1 && u.y >= C.GRID.kingEngageY));
      return { rem, leaking, done: !!ar.done };
    }

    // Кнопка быстрого взгляда на поле соперника (подготовка + одиночный бой с живым счётчиком)
    let peekCls = 'peek-btn off';
    let peekPressed = false;
    let peekTxt = '👁 Враг';
    if (isMorning) {
      peekPressed = view === 'rival';
      peekCls = 'peek-btn';
      peekTxt = peekPressed ? '← Моё' : '👁 Враг';
    } else if (g.phase === 'day' && view !== 'both') {
      if (view === 'mine') {
        const rvSt = arenaStatus(g.sides[1]);
        peekPressed = false;
        if (rvSt.done) { peekCls = 'peek-btn ok'; peekTxt = 'Враг: ✓'; }
        else if (rvSt.leaking) { peekCls = 'peek-btn alert'; peekTxt = '⚠ Враг: ' + rvSt.rem; }
        else { peekCls = 'peek-btn'; peekTxt = '👁 Враг: ' + rvSt.rem; }
      } else {
        const mySt = arenaStatus(g.sides[0]);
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
      const pW = (Math.max(0, Math.min(1, g.prepLeft / cfg.prepTime)) * 100).toFixed(1) + '%';
      const pCls = g.prepLeft < 10 ? 'hot' : g.prepLeft < 20 ? 'warn' : '';
      setCache('pBar', pW + '|' + pCls, () => {
        $('prepBar').style.width = pW;
        $('prepBar').className = pCls;
      });
    }

    for (const i of [0, 1]) {
      const s = g.sides[i];
      const f = Math.max(0, s.kingHp) / Math.max(1, s.kingMaxHp);
      const w = (f * 100).toFixed(1) + '%';
      const cls = f < 0.3 ? 'bad' : f < 0.6 ? 'warn' : '';
      const txt = String(fmt(Math.max(0, s.kingHp)));
      setCache('kb' + i, w + '|' + cls + '|' + txt, () => {
        $('hBar' + i).style.width = w;
        $('hBar' + i).className = cls;
        $('hTrust' + i).textContent = txt;
      });
    }

    const used = C.foodUsed(me);
    const foodWarn = used >= me.foodCap ? ' class="warn"' : '';
    const resHtml =
      `<span>${ICO.gold}${fmt(me.gold)}</span>` +
      `<span>${ICO.lumber}${fmt(me.lumber)}</span>` +
      `<span${foodWarn}>${ICO.food}${used}/${me.foodCap}</span>` +
      `<span>${ICO.inc}+${me.income}</span>`;
    setCache('res0', resHtml, () => { $('hRes0').innerHTML = resHtml; });
  }

  $('bPeek').addEventListener('click', () => {
    if (!g) return;
    if (g.phase === 'morning') {
      drawer = null;
      sel = null;
      sellConfirmId = null;
      view = view === 'rival' ? 'mine' : 'rival';
      renderPanel();
      renderDrawer();
      renderHUD();
    } else if (g.phase === 'day' && view !== 'both') {
      view = view === 'rival' ? 'mine' : 'rival';
      autoSwitchedRival = true;
      renderPanel();
      renderHUD();
    }
  });

  // ------------------------------------------------------------ выдвижная шторка (Наёмники / Король / Экономика)
  function closeDrawer() {
    if (!drawer) return;
    drawer = null;
    renderDrawer();
    renderPanel();
  }
  function toggleDrawer(k) {
    drawer = drawer === k ? null : k;
    if (drawer && view === 'rival') view = 'mine';
    renderDrawer();
    renderPanel();
  }

  const BEST_ATK_VS_ARMOR = { light: 'pierce', medium: 'normal', heavy: 'magic', fortified: 'siege', unarmored: null, enchanted: null };
  function opponentArmorProfile(game) {
    const units = game && game.snap && game.snap[1] && game.snap[1].units;
    if (!units || !units.length) return { hasUnits: false, mainArmor: null, bestAtk: null };
    const weights = {};
    for (const u of units) {
      const f = C.FIGHTERS[u.typeId];
      if (!f) continue;
      const w = (f.cost.totalGold || f.cost.gold || 50) * (f.stats.range <= 200 ? 1.4 : 1);
      const a = f.stats.armorType;
      weights[a] = (weights[a] || 0) + w;
    }
    let mainArmor = null;
    let bestW = -1;
    for (const [arm, w] of Object.entries(weights)) {
      if (w > bestW) { bestW = w; mainArmor = arm; }
    }
    return {
      hasUnits: mainArmor != null,
      mainArmor,
      bestAtk: mainArmor ? (BEST_ATK_VS_ARMOR[mainArmor] || null) : null,
    };
  }

  function renderDrawer() {
    const D = $('drawer');
    const BG = $('drawerBg');
    if (!D || !BG || !g) return;
    if (!drawer || g.phase !== 'morning' || MP.isReady()) {
      D.className = 'drawer';
      D.setAttribute('aria-hidden', 'true');
      BG.className = 'drawer-bg';
      drawerState = { open: null, wave: g.wave };
      return;
    }

    const keepScroll = drawerState.open === drawer && drawerState.wave === g.wave;
    const prevBody = keepScroll ? D.querySelector('.drawer-body') : null;
    const prevScroll = prevBody ? prevBody.scrollTop : 0;

    const me = g.sides[0];
    const cfg = C.scaleCfg(g.scale);
    const usedFood = C.foodUsed(me);
    let title = '';
    let meta = '';
    let body = '';

    if (drawer === 'merc') {
      title = 'Наёмники';
      meta = `${ICO.lumber}${fmt(me.lumber)} · +${me.income} дох.`;
      const counts = {};
      me.ordered.forEach(id => { counts[id] = (counts[id] || 0) + 1; });
      const wNext = C.waveSummary(g.wave, g.scale);
      const profile = opponentArmorProfile(g);
      const BOSS_MERCS = ['h04T', 'h04V', 'h04Y', 'h05B'];
      const hintTxt = profile.hasUnits && profile.bestAtk
        ? `У соперника преобладает «${C.ARMOR[profile.mainArmor].name}» броня — эффективнее ${C.ATTACK[profile.bestAtk].name} атака.`
        : 'Отправка наёмника сопернику навсегда увеличивает ваш доход золота за волну.';
      const renderGroup = (label, items) =>
        `<div class="sec-lbl">${label}</div><div class="list">` +
        items.map(m => {
          const unlocked = C.mercUnlocked(m, g.wave);
          const s = m.stats;
          const atk = C.ATTACK[s.attackType];
          const arm = C.ARMOR[s.armorType];
          const dis = !unlocked || me.lumber < m.lumberCost;
          const lockTxt = unlocked ? '' : ` · с волны ${m.unlockWave}`;
          const mMult = profile.hasUnits ? C.typeMultiplier(s.attackType, profile.mainArmor) : 1;
          let tag = '';
          if (profile.hasUnits && mMult >= 1.2) {
            tag = `<span class="mtag good">+${Math.round((mMult - 1) * 100)}% врагу</span>`;
          } else if (wNext.isBoss && BOSS_MERCS.includes(m.id)) {
            tag = `<span class="mtag boss">★ под босса</span>`;
          }
          return `<div class="li ${unlocked ? '' : 'locked'}">${Render.unitBadge(m, 30, true)}` +
            `<div class="tx"><b>${m.nameRu}${counts[m.id] ? ` ×${counts[m.id]}` : ''} <small style="display:inline;color:#2f7a2a">+${m.income} дох.</small>${tag}</b>` +
            `<small>ХП ${s.hp} · ${s.damageMin}-${s.damageMax} <i class="dot" style="background:${atk.color}"></i>· ${arm.short}${m.abilityRu ? ' · ' + m.abilityRu : ''}${lockTxt}</small></div>` +
            `<button class="btn sm" data-merc="${m.id}" ${dis ? 'disabled' : ''}>${ICO.lumber}${m.lumberCost}</button></div>`;
        }).join('') + '</div>';
      body = `<p class="hint" style="margin-top:0">${hintTxt}</p>` +
        renderGroup('Базовые бараки', C.MERCS.filter(m => m.barracks === 'basic')) +
        renderGroup('Продвинутые бараки', C.MERCS.filter(m => m.barracks === 'advanced'));
    } else if (drawer === 'king') {
      title = 'Король';
      meta = `${fmt(me.kingHp)}/${me.kingMaxHp} ХП · ${ICO.lumber}${fmt(me.lumber)}`;
      const ks = C.kingState(me, cfg);
      const canHeal = me.healsLeft > 0 && me.kingHp < me.kingMaxHp - 1e-6;
      const healAmt = Math.round(me.kingMaxHp * cfg.healPct);
      const rows = [
        ['hp',    'Здоровье Короля', `+${cfg.kingUpgHpStep} ХП и макс. ХП`],
        ['atk',   'Атака Короля',    `+${cfg.kingUpgAtkStep} урона за удар`],
        ['regen', 'Регенерация',     `+${cfg.kingUpgRegenStep} ХП/с в бою`],
      ];
      body = `<div class="li"><div class="tx"><b>Король: ${fmt(me.kingHp)}/${me.kingMaxHp} ХП</b>` +
        `<small>Урон ${ks.dmgMin}-${ks.dmgMax} · реген ${ks.regen}/с · броня ${ks.armor} · автолечение при ≤25% ХП</small></div>` +
        `<button class="btn sm heal" data-kheal="1" ${canHeal ? '' : 'disabled'}>♥ ${me.healsLeft} (+${healAmt})</button></div>` +
        `<div class="list" style="margin-top:6px">` +
        rows.map(([stat, nm, desc]) => {
          const lv = me.kingUpg[stat];
          const max = lv >= cfg.kingUpgMax;
          return `<div class="li"><div class="tx"><b>${nm} (${lv}/${cfg.kingUpgMax})</b><small>${desc} · +${cfg.kingUpgIncome} дох.</small></div>` +
            `<button class="btn sm" data-kup="${stat}" ${max || me.lumber < cfg.kingUpgLumber ? 'disabled' : ''}>${max ? 'макс.' : ICO.lumber + cfg.kingUpgLumber}</button></div>`;
        }).join('') + '</div>';
    } else {
      title = 'Экономика';
      meta = `${ICO.gold}${fmt(me.gold)} · ${ICO.lumber}${fmt(me.lumber)}`;
      const lu = C.ECONOMY.lumberUpgrades[me.lumberLv];
      const lps = C.lumberPerSec(me);
      const farmMax = me.foodCap >= cfg.maxFoodCap;
      const wispMax = me.wisps >= C.ECONOMY.wispMax;
      const wNext = C.waveSummary(g.wave, g.scale);
      body = `<div class="list">` +
        `<div class="li"><div class="tx"><b>Рабочие (Wisps): ${me.wisps}/${C.ECONOMY.wispMax}</b><small>Добывают дерево в бою: ${lps.toFixed(1)}/с (мин. 20 с за волну)</small></div>` +
        `<button class="btn sm" data-wisp="1" ${wispMax || me.gold < C.ECONOMY.wispCost ? 'disabled' : ''}>${wispMax ? 'макс.' : ICO.gold + C.ECONOMY.wispCost}</button></div>` +
        `<div class="li"><div class="tx"><b>Добыча дерева: ур. ${me.lumberLv}/${C.ECONOMY.lumberUpgrades.length}</b><small>+1 дерева за цикл каждому рабочему</small></div>` +
        `<button class="btn sm" data-lump="1" ${!lu || me.gold < lu.goldCost || me.lumber < lu.lumberCost ? 'disabled' : ''}>${!lu ? 'макс.' : `${ICO.gold}${lu.goldCost} ${ICO.lumber}${lu.lumberCost}`}</button></div>` +
        `<div class="li"><div class="tx"><b>Ферма (еда): ${usedFood}/${me.foodCap}</b><small>Расширяет лимит армии на +${cfg.farmStep}</small></div>` +
        `<button class="btn sm" data-farm="1" ${farmMax || me.gold < cfg.farmGold || me.lumber < cfg.farmLumber ? 'disabled' : ''}>${farmMax ? 'макс.' : `${ICO.gold}${cfg.farmGold} ${ICO.lumber}${cfg.farmLumber}`}</button></div>` +
        `<div class="li"><div class="tx"><b>Доход после волны: +${me.income + wNext.clearBonus} зол.</b><small>Зачистка ${wNext.clearBonus} + наёмники и Король ${me.income}</small></div></div>` +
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
    drawerState = { open: drawer, wave: g.wave };
  }

  $('drawerBg').addEventListener('click', closeDrawer);
  $('drawer').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.closeDrawer) { closeDrawer(); return; }
    let r = null;
    if (d.merc) {
      r = C.act(g, 0, { kind: 'merc', id: d.merc });
      if (r.ok) toast(`Отправлен: ${r.msg.nameRu} (+${r.msg.income} дох.)`);
    } else if (d.kup) {
      r = C.act(g, 0, { kind: 'kingUp', stat: d.kup });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.upgrade(); toast('Король улучшен!'); }
    } else if (d.kheal) {
      r = C.act(g, 0, { kind: 'kingHeal' });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.upgrade(); toast(`Король исцелён: +${r.msg} ХП`); }
    } else if (d.wisp) {
      r = C.act(g, 0, { kind: 'wisp' });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.build(); toast('Новый рабочий!'); }
    } else if (d.lump) {
      r = C.act(g, 0, { kind: 'lumberUp' });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.upgrade(); toast('Добыча дерева улучшена'); }
    } else if (d.farm) {
      r = C.act(g, 0, { kind: 'farm' });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.build(); toast(`Лимит еды: ${r.msg}`); }
    }
    if (r && !r.ok) toast(r.msg, true);
    renderDrawer();
    renderPanel();
    renderHUD();
  });

  // ------------------------------------------------------------ компактный нижний док
  function waveMiniHTML(waveNum) {
    const w = C.waveSummary(waveNum, g.scale);
    const atk = C.ATTACK[w.stats.attackType];
    const arm = C.ARMOR[w.stats.armorType];
    const tags = [];
    if (w.isBoss) tags.push('<span class="wtag boss">БОСС</span>');
    if (w.isAir) tags.push('<span class="wtag air">воздух</span>');
    if (w.isRanged) tags.push('<span class="wtag ranged">дальн.</span>');
    if (w.isEndless) tags.push('<span class="wtag endless">финал</span>');
    return `<div class="wave-mini">` +
      `<b>${w.nameRu} ×${w.count}</b>${tags.join('')}` +
      `<span class="wm-r"><span class="nw"><i class="dot" style="background:${atk.color}"></i>${w.stats.damageMin}-${w.stats.damageMax}</span>` +
      `<span class="nw"><i class="dot" style="background:${arm.color}"></i>${arm.short}</span>` +
      `<span class="nw">ХП ${w.stats.hp}</span></span></div>`;
  }

  function brushInfoHTML(f, wNext, me) {
    const s = f.stats;
    const atk = C.ATTACK[s.attackType];
    const arm = C.ARMOR[s.armorType];
    const raceTag = me.raceId === 'prophet' && C.RACE_BY_ID[f.raceId] ? ` · ${C.RACE_BY_ID[f.raceId].nameRu}` : '';
    const mult = C.typeMultiplier(s.attackType, wNext.stats.armorType);
    let multBadge = '';
    if (mult >= 1.05) multBadge = `<span class="bi-mult good">+${Math.round((mult - 1) * 100)}%</span>`;
    else if (mult <= 0.95) multBadge = `<span class="bi-mult bad">−${Math.round((1 - mult) * 100)}%</span>`;
    const ups = f.upgradesTo.length
      ? ' → ' + f.upgradesTo.map(tid => {
          const nf = C.FIGHTERS[tid];
          return nf ? `${nf.nameRu} ${nf.cost.gold}g` : '';
        }).filter(Boolean).join(' / ')
      : '';
    const desc = (f.abilityRu || f.roleRu || '') + ups;
    return `<div class="brush-info">` +
      `<div class="bi-row">` +
      `<span class="bi-name">T${f.tier} ${f.nameRu}${raceTag}</span>` +
      `<span class="bi-stats">ХП ${s.hp} · ${s.damageMin}-${s.damageMax}<i class="dot" style="background:${atk.color}"></i>· ${arm.short} · д.${s.range}</span>` +
      multBadge +
      `<button type="button" class="bi-x" data-clear-brush="1" aria-label="Снять кисть">×</button>` +
      `</div>` +
      `<div class="bi-sub">${desc}</div>` +
      `</div>`;
  }

  function renderPanel() {
    const P = $('panel');
    if (!g) return;
    const me = g.sides[0];
    const rv = g.sides[1];
    const mpReady = mode === 'mp' && MP.isReady();

    if (g.phase === 'day') {
      const a0 = me.arena, a1 = rv.arena;
      const l0 = a0 ? a0.leaks : 0;
      const l1 = a1 ? a1.leaks : 0;
      P.innerHTML =
        `<div class="battle-dock">` +
        `<div class="bcontrols">` +
        `<nav class="views">${[['mine', 'Моё'], ['rival', 'Враг'], ['both', 'Оба']].map(([k, t]) =>
          `<button data-v="${k}" aria-pressed="${view === k}">${t}</button>`).join('')}</nav>` +
        `<div class="speed">${[['pause', paused ? '▶' : '⏸'], [1, '×1'], [2, '×2'], [4, '×4']].map(([k, t]) =>
          `<button data-s="${k}" aria-pressed="${k === 'pause' ? paused : (!paused && speed === k)}">${t}</button>`).join('')}</div>` +
        `</div>` +
        `<div class="stats">` +
        `<button type="button" class="stat${view === 'mine' ? ' active' : ''}" data-v="mine">Вы · <b id="dD0">${a0 ? a0.defendersAlive : 0}</b> бойц. · убийств <b id="dK0">${a0 ? a0.kills : 0}</b> · прор. <b id="dL0"${l0 > 0 ? ' class="leak"' : ''}>${l0}</b></button>` +
        `<button type="button" class="stat r${view === 'rival' ? ' active' : ''}" data-v="rival">Враг · <b id="dD1">${a1 ? a1.defendersAlive : 0}</b> бойц. · убийств <b id="dK1">${a1 ? a1.kills : 0}</b> · прор. <b id="dL1"${l1 > 0 ? ' class="leak"' : ''}>${l1}</b></button>` +
        `</div></div>`;
      return;
    }

    if (g.phase !== 'morning') {
      P.innerHTML = '<p class="hint" style="text-align:center;margin:10px 0">…</p>';
      return;
    }

    if (mpReady) {
      P.innerHTML = waveMiniHTML(g.wave) +
        `<div class="mp-wait"><p class="hint" id="mpStat" style="text-align:center;margin:2px 0">${MP.mpStatus()}</p>` +
        `<button class="btn alt mp-cancel" data-cancel-ready="1">Отменить готовность</button><div id="mpMenu"></div></div>`;
      return;
    }

    const usedFood = C.foodUsed(me);
    const wNext = C.waveSummary(g.wave, g.scale);
    const selectedUnit = sel ? C.unitAt(me, sel.col, sel.row) : null;
    const brushFighter = !selectedUnit && brushId ? C.FIGHTERS[brushId] : null;
    const headerBar = brushFighter ? brushInfoHTML(brushFighter, wNext, me) : waveMiniHTML(g.wave);

    let topBar = '';
    if (selectedUnit) {
      const f = C.FIGHTERS[selectedUnit.typeId];
      const s = f.stats;
      const atk = C.ATTACK[s.attackType];
      const arm = C.ARMOR[s.armorType];
      const ref = C.refund(g, selectedUnit);
      const confirm = needsSellConfirm(selectedUnit);
      const armed = confirm && sellConfirmId === selectedUnit.id;
      const upsHtml = f.upgradesTo.length
        ? f.upgradesTo.map(tid => {
            const nf = C.FIGHTERS[tid];
            const df = nf.foodCost - f.foodCost;
            const dis = me.gold < nf.cost.gold || usedFood + df > me.foodCap;
            return `<button class="sel-up" data-up="${selectedUnit.id}" data-target="${tid}" ${dis ? 'disabled' : ''}>` +
              `<span>→ ${nf.nameRu}</span>` +
              `<span class="up-c">${ICO.gold}${nf.cost.gold}${df > 0 ? ` +${df}е` : ''}</span></button>`;
          }).join('')
        : '<span class="sel-up-max">МАКС.</span>';
      const raceTag = me.raceId === 'prophet' && C.RACE_BY_ID[f.raceId] ? ` · ${C.RACE_BY_ID[f.raceId].nameRu}` : '';
      topBar = `<div class="sel-bar">` +
        Render.unitBadge(f, 34, false) +
        `<div class="sel-info"><b>T${f.tier} · ${f.nameRu}${raceTag}</b>` +
        `<small>ХП ${s.hp} · ${s.damageMin}-${s.damageMax} <i class="dot" style="background:${atk.color}"></i>· ${arm.short} · д.${s.range}</small>` +
        (f.abilityRu ? `<small class="sel-ab">${f.abilityRu}</small>` : `<small>${f.roleRu}</small>`) +
        `</div>` +
        `<div class="sel-acts">${upsHtml}` +
        `<button class="sel-sell ${armed ? 'danger' : ''}" data-sell="${selectedUnit.id}"><span>${armed ? 'Точно?' : (confirm ? 'Продать' : 'Отмена')}</span><span>+${ref}g</span></button>` +
        `<button class="sel-x" data-clear-sel="1" aria-label="Закрыть">×</button></div></div>`;
    } else {
      topBar = `<div class="brush-bar">` + me.palette.map(fid => {
        const f = C.FIGHTERS[fid];
        const cant = me.gold < f.cost.gold || usedFood + f.foodCost > me.foodCap;
        const active = brushId === fid;
        const shortName = f.nameRu.split(' ')[0];
        const atkMult = C.typeMultiplier(f.stats.attackType, wNext.stats.armorType);
        const cntTag = (atkMult >= 1.2 || (wNext.isAir && f.skill && f.skill.airCrit))
          ? '<span class="cnt good">▲</span>'
          : (atkMult <= 0.8 ? '<span class="cnt bad">▼</span>' : '');
        return `<button class="bcard ${cant ? 'cant' : ''}" data-brush="${fid}" aria-pressed="${active}">` +
          `<span class="tier">T${f.tier}</span>` +
          `<span class="food-pip">${f.foodCost}е</span>` +
          cntTag +
          Render.unitBadge(f, 26, false) +
          `<span class="bname">${shortName}</span>` +
          `<span class="bcost">${ICO.gold}${f.cost.gold}</span></button>`;
      }).join('') + `</div>`;
    }

    const kingDot = me.kingHp < me.kingMaxHp && me.healsLeft > 0 ? '<span class="pip"></span>' : '';
    const ecoDot = usedFood >= me.foodCap ? '<span class="pip amber"></span>' : '';
    const mercBdg = me.ordered.length > 0 ? `<span class="bdg">${me.ordered.length}</span>` : '';
    const showReroll = me.raceId === 'prophet' && (me.rerollsLeft || 0) > 0;
    const rerollBtn = showReroll
      ? `<button class="dact reroll${rerollConfirm ? ' armed' : ''}" data-reroll="1" title="Перебросить 6 бойцов">${rerollConfirm ? 'Точно?' : `🎲 ${me.rerollsLeft}`}</button>`
      : '';

    P.innerHTML = headerBar + topBar +
      `<div class="dock-actions${showReroll ? ' has-reroll' : ''}">` +
      rerollBtn +
      `<button class="dact" data-drawer="merc" aria-pressed="${drawer === 'merc'}">Наёмники${mercBdg}</button>` +
      `<button class="dact" data-drawer="king" aria-pressed="${drawer === 'king'}">Король${kingDot}</button>` +
      `<button class="dact" data-drawer="eco" aria-pressed="${drawer === 'eco'}">Экон.${ecoDot}</button>` +
      `<button class="go" id="bGo">В бой →</button>` +
      `</div>`;
  }

  function updateBattleStats() {
    if (g.phase !== 'day') return;
    const a0 = g.sides[0].arena, a1 = g.sides[1].arena;
    if (!$('dD0')) return;
    const l0 = a0 ? a0.leaks : 0;
    const l1 = a1 ? a1.leaks : 0;
    $('dD0').textContent = a0 ? a0.defendersAlive : 0;
    $('dK0').textContent = a0 ? a0.kills : 0;
    $('dL0').textContent = l0;
    $('dL0').className = l0 > 0 ? 'leak' : '';
    $('dD1').textContent = a1 ? a1.defendersAlive : 0;
    $('dK1').textContent = a1 ? a1.kills : 0;
    $('dL1').textContent = l1;
    $('dL1').className = l1 > 0 ? 'leak' : '';
  }

  $('panel').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.cancelReady) { MP.mpCancelReady(); return; }
    if (d.menu) {
      MP.leaveGame(); mode = 'bot';
      g = C.newGame(12345, { scale: gameScale, race: gameRace });
      view = 'mine'; autoSwitchedRival = false; sel = null; brushId = null; drawer = null; sellConfirmId = null; rerollConfirm = false; shownPhase = null;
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
        rerollConfirm = true;
        renderPanel();
        toast('Нажмите ещё раз, чтобы перебросить 6 бойцов');
        return;
      }
      rerollConfirm = false;
      const res = C.act(g, 0, { kind: 'reroll' });
      if (res.ok) {
        brushId = null;
        sel = null;
        sellConfirmId = null;
        if (typeof SFX !== 'undefined') SFX.upgrade();
        toast('Новые 6 бойцов! Осталось перебросов: ' + g.sides[0].rerollsLeft, false, 2600);
      } else {
        toast(res.msg, true);
      }
      renderPanel();
      renderHUD();
      return;
    }
    rerollConfirm = false;
    if (d.drawer) { toggleDrawer(d.drawer); return; }
    if (d.clearSel) { sel = null; sellConfirmId = null; renderPanel(); return; }
    if (d.clearBrush) { brushId = null; renderPanel(); return; }
    if (b.id === 'bGo') { beginDay(); return; }

    if (d.brush) {
      const fid = d.brush;
      if (view === 'rival') view = 'mine';
      if (drawer) { drawer = null; renderDrawer(); }
      // Если выбрана пустая клетка — сразу строим туда и оставляем кисть активной
      if (sel && !C.unitAt(g.sides[0], sel.col, sel.row)) {
        const res = C.act(g, 0, { kind: 'build', typeId: fid, col: sel.col, row: sel.row });
        if (res.ok) {
          if (typeof SFX !== 'undefined') SFX.build();
          sel = null;
          brushId = fid;
        } else {
          toast(res.msg, true);
        }
      } else {
        sel = null;
        sellConfirmId = null;
        brushId = brushId === fid ? null : fid;
      }
      renderPanel();
      renderHUD();
      return;
    }

    let r = null;
    if (d.up) {
      r = C.act(g, 0, { kind: 'upgrade', id: +d.up, targetId: d.target });
      sellConfirmId = null;
      if (r.ok && typeof SFX !== 'undefined') SFX.upgrade();
    } else if (d.sell) {
      const uid = +d.sell;
      const u = g.sides[0].units.find(x => x.id === uid);
      const confirm = u && needsSellConfirm(u);
      if (confirm && sellConfirmId !== uid) {
        sellConfirmId = uid;
        renderPanel();
        return;
      }
      sellConfirmId = null;
      r = C.act(g, 0, { kind: 'sell', id: uid });
      if (r.ok) {
        sel = null;
        if (typeof SFX !== 'undefined') SFX.sell();
        toast((confirm ? 'Продано: +' : 'Отменено: +') + r.msg + ' зол.');
      }
    }
    if (r && !r.ok) toast(r.msg, true);
    renderPanel();
    renderHUD();
  });

  // Касание / клик по полю: постановка «кистью» или выбор воина для улучшения; свайп влево/вправо в бою переключает линию
  cv.addEventListener('pointerdown', e => {
    if (!g) return;
    if (g.phase === 'day') {
      swipeStart = { x: e.clientX, y: e.clientY, t: performance.now() };
      return;
    }
    if (g.phase !== 'morning' || MP.isReady()) return;
    rerollConfirm = false;
    if (drawer) { closeDrawer(); return; }
    if (view === 'rival') {
      view = 'mine';
      renderPanel();
      renderHUD();
      return;
    }
    const rect = cv.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const R = Render.rects({ g, view, sel, brushId, hoverCell }).find(r => r.si === 0);
    if (!R) return;
    const c = Render.tapCell(R, px, py);
    sellConfirmId = null;
    if (!c) {
      sel = null;
      renderPanel();
      return;
    }
    const existing = C.unitAt(g.sides[0], c.col, c.row);
    if (existing) {
      sel = (sel && sel.col === c.col && sel.row === c.row) ? null : c;
      renderPanel();
      return;
    }
    if (brushId) {
      const res = C.act(g, 0, { kind: 'build', typeId: brushId, col: c.col, row: c.row });
      if (res.ok) {
        if (typeof SFX !== 'undefined') SFX.build();
        sel = null;
      } else {
        toast(res.msg, true);
      }
      renderPanel();
      renderHUD();
    } else {
      sel = c;
      renderPanel();
    }
  });

  cv.addEventListener('pointerup', e => {
    if (!swipeStart) return;
    const s = swipeStart;
    swipeStart = null;
    if (!g || g.phase !== 'day') return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    const dt = performance.now() - s.t;
    if (dt < 600 && Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      if (dx < 0 && view === 'mine') {
        view = 'rival';
        autoSwitchedRival = true;
        renderPanel();
        renderHUD();
      } else if (dx > 0 && view === 'rival') {
        view = 'mine';
        autoSwitchedRival = true;
        renderPanel();
        renderHUD();
      }
    }
  });
  cv.addEventListener('pointercancel', () => { swipeStart = null; });

  cv.addEventListener('pointermove', e => {
    if (!g || g.phase !== 'morning' || view !== 'mine' || e.pointerType === 'touch') {
      hoverCell = null;
      return;
    }
    const rect = cv.getBoundingClientRect();
    const R = Render.rects({ g, view, sel, brushId, hoverCell }).find(r => r.si === 0);
    hoverCell = R ? Render.tapCell(R, e.clientX - rect.left, e.clientY - rect.top) : null;
  });
  cv.addEventListener('pointerleave', () => { hoverCell = null; swipeStart = null; });

  // ------------------------------------------------------------ фазы
  function mercList(ids) {
    const cnt = {};
    for (const id of ids) cnt[id] = (cnt[id] || 0) + 1;
    return Object.entries(cnt).map(([id, n]) => (C.MERC_BY_ID[id]?.nameRu || id) + (n > 1 ? ' ×' + n : '')).join(', ');
  }

  function beginDay() {
    if (g.phase !== 'morning') return;
    drawer = null;
    renderDrawer();
    if (mode === 'mp') { sel = null; brushId = null; sellConfirmId = null; MP.mpReady(); return; }
    startWave();
  }

  function startWave() {
    sel = null; brushId = null; hoverCell = null; drawer = null; sellConfirmId = null; rerollConfirm = false; swipeStart = null;
    hideWaveBanner();
    renderDrawer();
    C.startDay(g);
    acc = 0; paused = false;
    autoSwitchedRival = false;
    view = battleView || 'mine';
    if (typeof SFX !== 'undefined') SFX.waveStart();
    renderPanel();
    renderHUD();
    const inc = g.sides[0].incoming;
    if (inc.length) toast('Соперник прислал: ' + mercList(inc), true, 3500);
    else toast(`Волна ${g.wave} пошла!`);
  }

  function onPhase() {
    if (shownPhase === g.phase + g.wave) return;
    if (g.phase === 'evening') {
      const doneWave = g.wave;
      const ha = g.sides[0].history.at(-1);
      const hb = g.sides[1].history.at(-1);
      C.nextMorning(g);
      sel = null; brushId = null; hoverCell = null; drawer = null; sellConfirmId = null; rerollConfirm = false; swipeStart = null;
      view = 'mine'; autoSwitchedRival = false;
      if (mode === 'bot') C.botMorning(g, 1, botStyle);
      else MP.resetWaveReady(g.wave);
      shownPhase = g.phase + g.wave;
      renderDrawer();
      renderPanel();
      renderHUD();
      if (ha) showWaveBanner(doneWave, ha, hb);
      return;
    }
    shownPhase = g.phase + g.wave;
    if (g.phase === 'over') { hideWaveBanner(); drawer = null; renderDrawer(); showOver(); }
  }

  function startBot() {
    closeOv();
    hideWaveBanner();
    MP.leaveGame();
    mode = 'bot';
    g = C.newGame((Math.random() * 1e9) | 0, { scale: gameScale, race: gameRace });
    C.botMorning(g, 1, botStyle);
    sel = null; brushId = null; hoverCell = null; drawer = null; sellConfirmId = null; rerollConfirm = false; shownPhase = null; swipeStart = null;
    view = 'mine'; autoSwitchedRival = false;
    onPhase();
    renderDrawer();
    renderPanel();
    renderHUD();
  }

  // ------------------------------------------------------------ меню и окна
  function showMenu() {
    const isProphet = gameRace === 'prophet';
    const modeBtns =
      `<button type="button" data-rmode="prophet" aria-pressed="${isProphet}">🎲 Пророк</button>` +
      `<button type="button" data-rmode="race" aria-pressed="${!isProphet}">Своя раса (14)</button>`;
    const raceBlock = isProphet
      ? `<p class="bdesc" id="raceDesc">${C.PROPHET_CFG.styleRu}</p>`
      : `<div class="race-grid" role="group" aria-label="Раса">` +
          C.RACES.map(r => `<button type="button" class="race-btn" data-race="${r.id}" aria-pressed="${gameRace === r.id}">${r.nameRu}</button>`).join('') +
        `</div><p class="bdesc" id="raceDesc">${C.RACE_BY_ID[gameRace]?.styleRu || ''}</p>`;
    const scaleBtns = [1, 3].map(sc => {
      const cfg = C.SCALES[sc];
      return `<button type="button" data-scale="${sc}" aria-pressed="${gameScale === sc}">${cfg.name}</button>`;
    }).join('');
    const styleBtns = Object.entries(BOT_STYLES).map(([k, info]) =>
      `<button type="button" data-bstyle="${k}" aria-pressed="${botStyle === k}">${info.label}</button>`).join('');
    openOv(`<h2>Застава · Legion TD</h2>
    <p class="lead">Живой автобатлер 1 на 1: 14 рас и режим «Пророк» со случайной сборкой T1–T6.</p>
    <div class="sec-lbl" style="margin-top:6px">Режим армии</div>
    <div class="bstyles two" role="group" aria-label="Режим">${modeBtns}</div>
    ${raceBlock}
    <div class="sec-lbl" style="margin-top:6px">Масштаб игры (для бота и для друга)</div>
    <div class="bstyles two" role="group" aria-label="Масштаб">${scaleBtns}</div>
    <p class="bdesc" id="scaleDesc">${C.SCALES[gameScale].desc}</p>
    <div class="sec-lbl">Стиль бота</div>
    <div class="bstyles" role="group" aria-label="Стиль бота">${styleBtns}</div>
    <p class="bdesc" id="botDesc">${BOT_STYLES[botStyle].desc}</p>
    <button class="btn go full" data-a="bot">Играть против бота</button>
    <button class="btn go full" style="margin-top:6px;background:linear-gradient(180deg,#3d8a34,#286422);border-color:#1e4a19" data-a="host">Играть с другом (${modeLabel(gameRace)} · ${C.SCALES[gameScale].label})</button>
    <div class="row" style="margin-top:9px">
      <input id="iCode" maxlength="4" inputmode="numeric" pattern="[0-9]*" placeholder="код из 4 цифр" autocomplete="off" style="flex:1;height:42px;border-radius:10px;border:2px solid var(--line);padding:0 12px;font:15px Rubik;background:var(--paper);user-select:text">
      <button class="btn" data-a="join">Войти</button>
    </div>
    <p class="proto">Нажмите «?» в игре: правила, матрица урона и ваши 6 бойцов.</p>`);
  }

  function showHost() {
    const code = MP.newCode();
    const link = MP.shareUrl() + '#z-' + code;
    const cfg = C.SCALES[gameScale];
    MP.joinGame(code, 'host', { scale: gameScale, race: gameRace });
    openOv(`<h2>Игра с другом · ${modeLabel(gameRace)} · ${cfg.label}</h2>
    <p class="lead">Режим: <b>${modeLabel(gameRace)}</b> · масштаб: <b>${cfg.name}</b>. Отправьте другу ссылку — матч начнётся сразу, как он подключится.</p>
    <input id="iLink" readonly value="${link}" style="width:100%;height:42px;border-radius:10px;border:2px solid var(--line);padding:0 10px;font:13.5px Rubik;background:var(--paper);user-select:text">
    <button class="btn go full" style="margin-top:8px" data-a="copy">Скопировать ссылку</button>
    <p class="lead" style="margin-top:12px">Код игры: <b style="font-size:28px;letter-spacing:.15em">${code}</b><br>Друг вводит его в меню: «Войти».</p>
    <p class="hint">Ждём друга…</p>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">Отмена</button>`);
  }

  function showJoining(code) {
    openOv(`<h2>Подключение</h2><p class="lead">Входим в игру <b>${code}</b>…</p><p class="hint">Режим (Пророк / раса) и масштаб (1× или ×3) автоматически подхватятся от создателя комнаты.</p><button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }
  function showNoRoom() {
    openOv(`<h2>Нет связи</h2><p class="lead">Игра с другом сейчас недоступна.</p><p>Проверьте интернет и попробуйте создать комнату заново.</p><button class="btn go full" data-a="bot">Играть против бота</button><button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }
  function showBusy() {
    openOv(`<h2>Игра уже идёт</h2><p class="lead">К этой комнате уже подключился другой игрок.</p><button class="btn go full" data-a="menu">В меню</button>`);
  }

  function showIntro() {
    const arms = ['unarmored', 'light', 'medium', 'heavy', 'fortified', 'enchanted'];
    const atks = ['pierce', 'normal', 'magic', 'siege', 'chaos'];
    const cell = v => `<td style="text-align:center;font-weight:700;color:${v >= 1.2 ? '#2f7a2a' : v <= 0.8 ? '#b3261e' : 'var(--soft)'}">${Math.round(v * 100)}%</td>`;
    const matrix = `<div class="scroll"><table class="mx"><thead><tr><th></th>${arms.map(k => `<th><i class="dot" style="background:${C.ARMOR[k].color}"></i>${C.ARMOR[k].short}</th>`).join('')}</tr></thead>` +
      `<tbody>${atks.map(k => `<tr><th><i class="dot" style="background:${C.ATTACK[k].color}"></i>${C.ATTACK[k].name}</th>${arms.map(a => cell(C.ATTACK[k].vs[a])).join('')}</tr>`).join('')}</tbody></table></div>`;
    const curSide = g && g.sides[0];
    const pal = (curSide && curSide.palette) || C.RACE_BY_ID.mech.baseFighters;
    const isProphet = curSide ? curSide.raceId === 'prophet' : gameRace === 'prophet';
    const listTitle = isProphet
      ? 'Ваш набор «Пророка» (T1–T6)'
      : `Раса «${modeLabel(curSide ? curSide.raceId : gameRace)}» (T1–T6)`;
    const unitsList = pal.map(id => {
      const f = C.FIGHTERS[id];
      const rName = isProphet && C.RACE_BY_ID[f.raceId] ? ` [${C.RACE_BY_ID[f.raceId].nameRu}]` : '';
      const ups = f.upgradesTo.map(tid => C.FIGHTERS[tid].nameRu + (C.FIGHTERS[tid].upgradesTo.length ? ' → ' + C.FIGHTERS[tid].upgradesTo.map(t2 => C.FIGHTERS[t2].nameRu).join('/') : '')).join(' / ');
      const ab = f.abilityRu ? ` ${f.abilityRu}.` : '';
      return `<li>${Render.unitBadge(f, 28, false)}<span><b>T${f.tier} ${f.nameRu}${rName}</b> (${f.cost.gold}g, еда ${f.foodCost}) — ${f.roleRu}.${ab}${ups ? ' Улучшения: ' + ups + '.' : ''}</span></li>`;
    }).join('');

    openOv(`<h2>Правила · Legion TD</h2>
    <ul>
      <li><b>Быстрая расстановка.</b> Выберите бойца внизу и просто тапайте по клеткам — они ставятся один за другим. Нажмите на стоящего воина, чтобы улучшить или продать его.</li>
      <li><b>Режим «Пророк».</b> В начале матча выпадает 6 случайных бойцов (T1–T6) со всех 14 рас. Кнопка <b>🎲</b> внизу позволяет перебросить набор (2 раза за матч), не теряя уже поставленных воинов.</li>
      <li><b>Тактика.</b> Прижимайте танков к стенам (меньше врагов достаёт их сразу), а стрелков прячьте за их спинами.</li>
      <li><b>Бой крупным планом и соперник.</b> В бою камера следит за вашей линией во всю ширину экрана. Нажмите <b>«👁 Враг»</b> вверху справа (или свайпните влево/вправо по полю), чтобы заглянуть к сопернику — если ваша волна отобьётся раньше, камера переключится на него сама.</li>
      <li><b>Наёмники, Король, Экономика.</b> Открываются шторкой снизу и не занимают место на поле.</li>
    </ul>
    <h3 class="h3">Матрица урона (атака × броня)</h3>${matrix}
    <h3 class="h3">${listTitle}</h3><ul class="sm">${unitsList}</ul>
    <button class="btn go full" data-a="close">Продолжить</button>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">Выйти в меню (сменить режим/масштаб)</button>`);
  }

  function openOv(html) { $('sheet').innerHTML = html; $('ov').classList.add('on'); }
  function closeOv() { $('ov').classList.remove('on'); }

  $('sheet').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.rmode) {
      gameRace = b.dataset.rmode === 'prophet' ? 'prophet' : (menuPickRace || 'mech');
      showMenu();
      return;
    }
    if (b.dataset.race) {
      const rid = b.dataset.race;
      if (C.RACE_BY_ID[rid]) {
        gameRace = rid;
        menuPickRace = rid;
        $('sheet').querySelectorAll('[data-race]').forEach(el => el.setAttribute('aria-pressed', el.dataset.race === rid ? 'true' : 'false'));
        const d = $('raceDesc'); if (d) d.textContent = C.RACE_BY_ID[rid].styleRu || '';
        const hb = $('sheet').querySelector('[data-a="host"]'); if (hb) hb.textContent = `Играть с другом (${modeLabel(gameRace)} · ${C.SCALES[gameScale].label})`;
      }
      return;
    }
    if (b.dataset.scale) {
      gameScale = +b.dataset.scale === 3 ? 3 : 1;
      $('sheet').querySelectorAll('[data-scale]').forEach(el => el.setAttribute('aria-pressed', +el.dataset.scale === gameScale ? 'true' : 'false'));
      const d = $('scaleDesc'); if (d) d.textContent = C.SCALES[gameScale].desc;
      const hb = $('sheet').querySelector('[data-a="host"]'); if (hb) hb.textContent = `Играть с другом (${modeLabel(gameRace)} · ${C.SCALES[gameScale].label})`;
      renderHUD();
      return;
    }
    if (b.dataset.bstyle) {
      const k = b.dataset.bstyle;
      if (BOT_STYLES[k]) {
        botStyle = k;
        $('sheet').querySelectorAll('[data-bstyle]').forEach(el => el.setAttribute('aria-pressed', el.dataset.bstyle === k ? 'true' : 'false'));
        const d = $('botDesc'); if (d) d.textContent = BOT_STYLES[k].desc;
      }
      return;
    }
    const a = b.dataset.a;
    if (a === 'close') closeOv();
    if (a === 'again') { if (mode === 'bot') startBot(); else { MP.leaveGame(); showMenu(); } }
    if (a === 'bot') startBot();
    if (a === 'host') { MP.leaveGame(); showHost(); }
    if (a === 'menu') {
      MP.leaveGame(); mode = 'bot';
      g = C.newGame(12345, { scale: gameScale, race: gameRace });
      view = 'mine'; autoSwitchedRival = false; sel = null; brushId = null; drawer = null; sellConfirmId = null; rerollConfirm = false; shownPhase = null; swipeStart = null;
      hideWaveBanner(); renderDrawer(); renderPanel(); showMenu();
    }
    if (a === 'join') {
      const v = ($('iCode').value || '').replace(/\D/g, '');
      if (!/^[0-9]{4}$/.test(v)) { toast('Код — 4 цифры', true); return; }
      MP.leaveGame(); showJoining(v); MP.joinGame(v, 'guest');
    }
    if (a === 'copy') {
      const t = $('iLink').value;
      try { navigator.clipboard.writeText(t).then(() => toast('Ссылка скопирована'), () => { $('iLink').select(); toast('Скопируйте ссылку вручную'); }); }
      catch (err) { $('iLink').select(); }
    }
  });
  $('bHelp').addEventListener('click', showIntro);

  let wbTimer;
  function hideWaveBanner() { clearTimeout(wbTimer); const el = $('waveBanner'); if (el) el.className = ''; }
  function showWaveBanner(wave, ha, hb) {
    const el = $('waveBanner');
    if (!el) return;
    const clean = ha.leaks === 0;
    const head = clean
      ? `Волна ${wave} отбита чисто!`
      : `Волна ${wave} · прорывов ${ha.leaks} (Король −${fmt(ha.kingDmgTaken)})`;
    const parts = [
      `<span class="wb-val">${ICO.gold}+${fmt(ha.goldEarned + ha.clearBonus + ha.income)}</span>`,
      `<span class="wb-val">${ICO.lumber}+${fmt(ha.lumberEarned)}</span>`,
    ];
    if (ha.healsUsed > 0) parts.push(`<span>лечение ×${ha.healsUsed}</span>`);
    if (hb && hb.leaks > 0) parts.push(`<span>у врага прорвалось: ${hb.leaks}</span>`);
    el.innerHTML = `<div class="wb-top"><span>${head}</span><span>×</span></div><div class="wb-sub">${parts.join(' ')}</div>`;
    el.className = 'on' + (clean ? '' : ' warn');
    clearTimeout(wbTimer);
    wbTimer = setTimeout(hideWaveBanner, 4200);
  }
  $('waveBanner').addEventListener('click', hideWaveBanner);

  function showOver() {
    const w = g.over.winner;
    const t = w === 0 ? 'Победа!' : w === 1 ? 'Поражение' : 'Ничья';
    if (typeof SFX !== 'undefined') { if (w === 0) SFX.win(); else if (w === 1) SFX.lose(); }
    const [a, b] = g.sides;
    const row = (n, x, y) => `<div>${n}</div><div class="me">${x}</div><div class="rv">${y}</div>`;
    openOv(`<div class="big" style="color:${w === 0 ? '#2f6b2a' : w === 1 ? '#9e2a22' : '#2a1d12'}">${t}</div>
    <p class="lead">${g.over.why} · масштаб ${C.SCALES[g.scale].label}.</p>
    <div class="tbl"><div class="h"></div><div class="h">Вы</div><div class="h">Соперник</div>
    ${row('Здоровье Короля', fmt(Math.max(0, a.kingHp)), fmt(Math.max(0, b.kingHp)))}
    ${row('Ценность армии', C.armyValue(a), C.armyValue(b))}
    ${row('Всего золота', fmt(a.earnedTotal), fmt(b.earnedTotal))}
    ${row('Наёмников отправлено', a.sentTotal, b.sentTotal)}</div>
    <button class="btn go full" data-a="again">Сыграть ещё</button>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }

  let tt;
  function toast(msg, red, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'on' + (red ? ' red' : '');
    clearTimeout(tt);
    tt = setTimeout(() => el.className = '', ms || 2000);
  }

  // ------------------------------------------------------------ игровой цикл
  function loop(now) {
    const dtR = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    if (g) {
      if (g.phase === 'morning' && !$('ov').classList.contains('on') && !MP.isReady() && !(mode === 'mp' && !MP.isStarted())) {
        g.prepLeft -= dtR;
        if (g.prepLeft <= 0) beginDay();
      }
      if (g.phase === 'day' && !paused) {
        const a0 = g.sides[0].arena;
        const k0 = a0 ? a0.kills : 0;
        const l0 = a0 ? a0.leaks : 0;
        acc += dtR * speed;
        let n = 0;
        while (acc >= C.DT && g.phase === 'day' && n++ < 400) {
          C.tick(g);
          acc -= C.DT;
        }
        if (typeof SFX !== 'undefined' && a0) {
          if (a0.kills > k0) SFX.kill();
          if (a0.leaks > l0) SFX.leak();
        }
        if (g.phase === 'day' && view === 'mine' && !autoSwitchedRival) {
          const a1 = g.sides[1].arena;
          if (a0 && a0.done && a1 && !a1.done) {
            view = 'rival';
            autoSwitchedRival = true;
            renderPanel();
            renderHUD();
            toast('Твоя волна отбита! Смотрим бой врага…', false, 2200);
          }
        }
        updateBattleStats();
        if (g.phase !== 'day') { onPhase(); renderPanel(); }
      }
      renderHUD();
      Render.draw(now);
    }
    requestAnimationFrame(loop);
  }

  window.__ltd = {
    state: () => g,
    scale: () => gameScale,
    race: () => gameRace,
    palette: () => g?.sides[0]?.palette,
    rerollsLeft: () => g?.sides[0]?.rerollsLeft,
    wave: () => g?.wave,
    phase: () => g?.phase,
    brush: () => brushId,
    drawer: () => drawer,
    view: () => view,
    battleView: () => battleView,
    autoSwitched: () => autoSwitchedRival,
    auto() { if (g && g.phase === 'morning' && mode === 'bot') { C.botMorning(g, 0, 'balanced'); renderPanel(); } },
  };
  start();
}
