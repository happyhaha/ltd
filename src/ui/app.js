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
    balanced:   { label: 'Баланс',   short: 'Бот · баланс', desc: 'Равномерно качает армию, рабочих и отправляет наёмников.' },
    aggressive: { label: 'Агрессия', short: 'Бот · агресс.', desc: 'Больше рабочих, копит дерево и давит тяжёлыми наёмниками.' },
    defensive:  { label: 'Защита',   short: 'Бот · защит.',  desc: 'Рано усиливает Короля и строит плотную линию обороны.' },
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
  let view = 'both';
  let tab = 'army';
  let sel = null;
  let sellConfirmId = null;
  let speed = 1;
  let paused = false;
  let acc = 0;
  let last = 0;
  let shownPhase = null;
  let mode = 'bot';
  let gameScale = 1;
  let gameRace = C.ENABLED_RACES[0];
  let botStyle = 'balanced';
  let panelState = { phase: null, wave: null, tab: null, mpReady: false };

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

  Render.init(cv, () => ({ g, view, sel }));
  MP.init({
    getGame: () => g,
    getMode: () => mode,
    setMode: m => { mode = m; },
    onStart: cfg => {
      closeOv();
      hideWaveBanner();
      gameScale = cfg.scale === 3 ? 3 : 1;
      gameRace = cfg.race || C.ENABLED_RACES[0];
      g = C.newGame(codeToSeed(cfg.code), { scale: gameScale, race: gameRace });
      sel = null; sellConfirmId = null; tab = 'army'; shownPhase = null;
      setView('both');
      onPhase();
      renderPanel();
      toast(`Соперник на месте (${C.scaleCfg(gameScale).label}). Готовьтесь к 1-й волне!`, false, 3200);
    },
    onRenderPanel: () => renderPanel(),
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
    if (code) {
      mode = 'mp';
      showJoining(code);
      MP.joinGame(code, 'guest');
    } else {
      showMenu();
    }
    setView('both');
    renderPanel();
    shownPhase = g.phase + g.wave;
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ шапка (HUD)
  const hudCache = {};
  function setCache(key, val, apply) {
    if (hudCache[key] !== val) { hudCache[key] = val; apply(); }
  }

  function renderHUD() {
    if (!g) return;
    const me = g.sides[0];
    const rv = g.sides[1];
    const cfg = C.scaleCfg(g.scale);
    const isMorning = g.phase === 'morning';

    setCache('wave', `Волна ${Math.min(g.wave, C.MAX_WAVES)}/${C.MAX_WAVES}`, () => { $('hWave').textContent = hudCache.wave; });
    setCache('scale', cfg.label, () => { $('hScale').textContent = cfg.label; });

    let phTxt = 'Подготовка';
    let phCls = 'chip';
    if (isMorning) {
      phTxt = MP.isReady() ? 'Ждём…' : 'Подготовка';
      if (g.prepLeft < 10 && !MP.isReady()) phCls = 'chip hot';
    } else if (g.phase === 'day') {
      const rem = me.arena ? (me.arena.pending.length - me.arena.pi) + me.arena.attackersAlive : 0;
      phTxt = rem > 0 ? `Бой · ост. ${rem}` : 'Бой';
    } else if (g.phase === 'evening') {
      phTxt = 'Итоги';
    } else {
      phTxt = 'Конец';
    }
    setCache('ph', phTxt + '|' + phCls, () => { $('hPhase').textContent = phTxt; $('hPhase').className = phCls; });

    setCache('prepOn', isMorning, () => { $('prepWrap').className = isMorning ? 'prep-row' : 'prep-row off'; });
    if (isMorning) {
      const pTxt = MP.isReady() ? 'Ожидание соперника' : `Подготовка (${fmtMMSS(g.prepLeft)})`;
      setCache('pTxt', pTxt, () => { $('prepTxt').textContent = pTxt; });
      const pW = (Math.max(0, Math.min(1, g.prepLeft / cfg.prepTime)) * 100).toFixed(1) + '%';
      const pCls = g.prepLeft < 10 ? 'hot' : g.prepLeft < 20 ? 'warn' : '';
      setCache('pBar', pW + '|' + pCls, () => { $('prepBar').style.width = pW; $('prepBar').className = pCls; });
    }

    for (const i of [0, 1]) {
      const s = g.sides[i];
      const f = Math.max(0, s.kingHp) / Math.max(1, s.kingMaxHp);
      const w = (f * 100).toFixed(1) + '%';
      const cls = f < 0.3 ? 'bad' : f < 0.6 ? 'warn' : '';
      const txt = `${fmt(Math.max(0, s.kingHp))}/${s.kingMaxHp}`;
      setCache('kb' + i, w + '|' + cls + '|' + txt, () => {
        $('hBar' + i).style.width = w;
        $('hBar' + i).className = cls;
        $('hTrust' + i).textContent = txt;
      });
    }

    const used = C.foodUsed(me);
    const resHtml =
      `<span>${ICO.gold}${fmt(me.gold)}</span>` +
      `<span>${ICO.lumber}${fmt(me.lumber)}</span>` +
      `<span>${ICO.food}${used}/${me.foodCap}</span>` +
      `<span>${ICO.inc}+${me.income}</span>`;
    setCache('res0', resHtml, () => { $('hRes0').innerHTML = resHtml; });

    const rvName = mode === 'mp' ? 'Соперник' : BOT_STYLES[botStyle].short;
    setCache('rvName', rvName, () => { $('hRivalName').textContent = rvName; });

    const rvSnap = (g.snap && g.snap[1]) || { units: rv.units, foodUsed: C.foodUsed(rv), foodCap: rv.foodCap, income: rv.income };
    const opp = mode === 'mp' ? MP.mpOpp() : null;
    const mpTag = mode === 'mp' ? (opp?.presence?.ready && opp.presence.wave === g.wave ? ' · готов' : ' · ждём') : '';
    const rvInfo = mode === 'mp' && MP.isStarted() && !MP.linkOk()
      ? 'нет связи…'
      : isMorning
        ? `бойцов ${rvSnap.units.length} · еда ${rvSnap.foodUsed}/${rvSnap.foodCap}${mpTag}`
        : `бойцов ${rv.arena ? rv.arena.defendersAlive : rv.units.length} · +${rv.income} дох.`;
    setCache('rvInfo', rvInfo, () => { $('hRival').textContent = rvInfo; });
  }

  // ------------------------------------------------------------ вид (Оба / Моё / Враг)
  function setView(v) { view = v; renderViews(); }
  function renderViews() {
    const opts = [['both', 'Оба'], ['mine', 'Моё'], ['rival', 'Враг']];
    if (!opts.some(o => o[0] === view)) view = 'both';
    $('views').innerHTML = opts.map(([k, t]) => `<button data-v="${k}" aria-pressed="${view === k}">${t}</button>`).join('');
  }
  $('views').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b) setView(b.dataset.v);
  });

  // ------------------------------------------------------------ панель
  function waveBarHTML(waveNum) {
    const w = C.waveSummary(waveNum, g.scale);
    const atk = C.ATTACK[w.stats.attackType];
    const arm = C.ARMOR[w.stats.armorType];
    const tags = [];
    if (w.isBoss) tags.push('<span class="wtag boss">БОСС</span>');
    if (w.isAir) tags.push('<span class="wtag air">воздух</span>');
    if (w.isRanged) tags.push('<span class="wtag ranged">дальний</span>');
    if (w.isEndless) tags.push('<span class="wtag endless">финал</span>');
    return `<div class="wave"><b>Волна ${w.wave}: ${w.nameRu} (${w.count} шт.)</b> ${tags.join(' ')}` +
      `<span class="nw"><i class="dot" style="background:${atk.color}"></i>${w.stats.damageMin}-${w.stats.damageMax} ${atk.name.toLowerCase()}</span>` +
      `<span class="nw"><i class="dot" style="background:${arm.color}"></i>${w.stats.armor} ${arm.short}</span>` +
      `<span class="nw">ХП ${w.stats.hp}</span></div>`;
  }

  function renderPanel() {
    const P = $('panel');
    if (!g) return;
    const me = g.sides[0];
    const rv = g.sides[1];
    const cfg = C.scaleCfg(g.scale);
    const mpReady = mode === 'mp' && MP.isReady();

    if (g.phase === 'day') {
      const a0 = me.arena;
      const a1 = rv.arena;
      P.innerHTML =
        `<div class="speed">${[['pause', paused ? 'Дальше' : 'Пауза'], [1, '×1'], [2, '×2'], [4, '×4']].map(([k, t]) =>
          `<button data-s="${k}" aria-pressed="${k === 'pause' ? paused : (!paused && speed === k)}">${t}</button>`).join('')}</div>` +
        `<div class="stats">` +
        `<div class="stat">Вы · бойцов <b id="dD0">${a0 ? a0.defendersAlive : 0}</b> · убийств <b id="dK0">${a0 ? a0.kills : 0}</b><br>прорывов <b id="dL0">${a0 ? a0.leaks : 0}</b> · дерево <b id="dW0">${fmt(me.lumber)}</b></div>` +
        `<div class="stat r">Соперник · бойцов <b id="dD1">${a1 ? a1.defendersAlive : 0}</b><br>убийств <b id="dK1">${a1 ? a1.kills : 0}</b> · прорывов <b id="dL1">${a1 ? a1.leaks : 0}</b></div>` +
        `</div>`;
      panelState = { phase: g.phase, wave: g.wave, tab, mpReady };
      return;
    }

    if (g.phase !== 'morning') {
      P.innerHTML = '<p class="hint" style="text-align:center">…</p>';
      panelState = { phase: g.phase, wave: g.wave, tab, mpReady };
      return;
    }

    if (mpReady) {
      P.innerHTML = waveBarHTML(g.wave) +
        `<p class="hint" id="mpStat" style="text-align:center;margin:14px 0 8px">${MP.mpStatus()}</p>` +
        `<div class="mp-wait"><button class="btn alt mp-cancel" data-cancel-ready="1">Отменить готовность</button><div id="mpMenu"></div></div>`;
      panelState = { phase: g.phase, wave: g.wave, tab, mpReady };
      return;
    }

    const keepScroll = panelState.phase === 'morning' && !panelState.mpReady && panelState.wave === g.wave && panelState.tab === tab;
    const prevBody = keepScroll ? P.querySelector('.body') : null;
    const prevScroll = prevBody ? prevBody.scrollTop : 0;

    const tabs = [['army', 'Армия'], ['merc', 'Наёмники'], ['king', 'Король'], ['eco', 'Экономика']];
    const usedFood = C.foodUsed(me);
    let body = '';

    if (tab === 'army') {
      const u = sel && C.unitAt(me, sel.col, sel.row);
      if (!sel) {
        const val = C.armyValue(me);
        body = `<p class="hint">Нажмите на клетку своего поля, чтобы поставить или улучшить воина. С началом волны бойцы оживут, столкнутся с врагами и вернутся на свои клетки после боя.</p>` +
          `<p class="hint"><b>Тактика:</b> ставьте танков спереди и у стен (меньше врагов достаёт их сразу), а стрелков — за их спинами.</p>` +
          `<p class="hint">Бойцов: <b>${me.units.length}</b> · ценность армии: <b>${val} зол.</b> · еда: <b>${usedFood}/${me.foodCap}</b></p>`;
      } else if (!u) {
        body = `<div class="opts">${me.palette.map(fid => {
          const f = C.FIGHTERS[fid];
          const s = f.stats;
          const atk = C.ATTACK[s.attackType];
          const arm = C.ARMOR[s.armorType];
          const dis = me.gold < f.cost.gold || usedFood + f.foodCost > me.foodCap;
          return `<button class="opt" data-build="${fid}" ${dis ? 'disabled' : ''}>` +
            Render.unitBadge(f, 30, false) +
            `<span class="tx2"><span class="t">T${f.tier} · ${f.nameRu}</span>` +
            `<small class="c2"><span class="nw">${ICO.gold}${f.cost.gold}</span><span class="nw">${ICO.food}${f.foodCost}</span><span>ХП ${s.hp} · ${s.damageMin}-${s.damageMax}</span></small>` +
            `<small><i class="dot" style="background:${atk.color}"></i>${atk.name.toLowerCase()} · <i class="dot" style="background:${arm.color}"></i>${arm.short}${s.isFlying ? ' · воздух' : ''}</small></span></button>`;
        }).join('')}</div>`;
      } else {
        const f = C.FIGHTERS[u.typeId];
        const s = f.stats;
        const atk = C.ATTACK[s.attackType];
        const arm = C.ARMOR[s.armorType];
        const ref = C.refund(g, u);
        const confirm = needsSellConfirm(u);
        const armed = confirm && sellConfirmId === u.id;
        const sellTxt = !confirm ? `Отменить +${ref}` : armed ? `Точно? +${ref}` : `Продать +${ref}`;
        body = `<div class="li">` +
          Render.unitBadge(f, 34, false) +
          `<div class="tx"><b>${f.nameRu} (T${f.tier})</b>` +
          `<small>ХП ${s.hp} · броня ${s.armor} (${arm.short}) · урон ${s.damageMin}-${s.damageMax} ${atk.name.toLowerCase()} · КД ${s.attackCooldown} · дальн. ${s.range}${s.isFlying ? ' · воздух' : ''}</small>` +
          (f.abilityRu ? `<small style="color:#6d470c"><b>${f.abilityRu}</b></small>` : `<small>${f.roleRu}</small>`) +
          `</div><button class="btn sm ${armed ? 'danger' : 'alt'}" data-sell="${u.id}">${sellTxt}</button></div>`;

        if (f.upgradesTo.length === 0) {
          body += '<p class="hint" style="margin:7px 2px 0">Максимальное улучшение этого бойца.</p>';
        } else {
          body += `<div class="opts" style="margin-top:6px">${f.upgradesTo.map(tid => {
            const nf = C.FIGHTERS[tid];
            const ns = nf.stats;
            const df = nf.foodCost - f.foodCost;
            const dis = me.gold < nf.cost.gold || usedFood + df > me.foodCap;
            return `<button class="opt" data-up="${u.id}" data-target="${tid}" ${dis ? 'disabled' : ''}>` +
              Render.unitBadge(nf, 30, false) +
              `<span class="tx2"><span class="t">→ ${nf.nameRu}</span>` +
              `<small class="c2"><span class="nw">${ICO.gold}${nf.cost.gold}</span>${df > 0 ? `<span class="nw">${ICO.food}+${df}</span>` : ''}<span>ХП ${ns.hp} · ${ns.damageMin}-${ns.damageMax}</span></small>` +
              `<small>${nf.abilityRu || nf.roleRu}</small></span></button>`;
          }).join('')}</div>`;
        }
      }
    } else if (tab === 'merc') {
      const counts = {};
      me.ordered.forEach(id => { counts[id] = (counts[id] || 0) + 1; });
      const renderGroup = (title, items) =>
        `<div class="sec-lbl">${title}</div><div class="list">` +
        items.map(m => {
          const unlocked = C.mercUnlocked(m, g.wave);
          const s = m.stats;
          const atk = C.ATTACK[s.attackType];
          const arm = C.ARMOR[s.armorType];
          const dis = !unlocked || me.lumber < m.lumberCost;
          const lockTxt = unlocked ? '' : ` · откроется на в. ${m.unlockWave}`;
          return `<div class="li ${unlocked ? '' : 'locked'}">${Render.unitBadge(m, 30, true)}` +
            `<div class="tx"><b>${m.nameRu}${counts[m.id] ? ` ×${counts[m.id]}` : ''} <small style="display:inline;color:#3b7a2e">+${m.income} дох.</small></b>` +
            `<small>ХП ${s.hp} · ${s.damageMin}-${s.damageMax} <i class="dot" style="background:${atk.color}"></i>· ${arm.short}${m.abilityRu ? ' · ' + m.abilityRu : ''}${lockTxt}</small></div>` +
            `<button class="btn sm" data-merc="${m.id}" ${dis ? 'disabled' : ''}>${ICO.lumber}${m.lumberCost}</button></div>`;
        }).join('') + '</div>';
      body = renderGroup('Базовые бараки', C.MERCS.filter(m => m.barracks === 'basic')) +
        renderGroup('Продвинутые бараки', C.MERCS.filter(m => m.barracks === 'advanced'));
    } else if (tab === 'king') {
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
        rows.map(([stat, title, desc]) => {
          const lv = me.kingUpg[stat];
          const max = lv >= cfg.kingUpgMax;
          return `<div class="li"><div class="tx"><b>${title} (${lv}/${cfg.kingUpgMax})</b><small>${desc} · +${cfg.kingUpgIncome} к доходу</small></div>` +
            `<button class="btn sm" data-kup="${stat}" ${max || me.lumber < cfg.kingUpgLumber ? 'disabled' : ''}>${max ? 'макс.' : ICO.lumber + cfg.kingUpgLumber}</button></div>`;
        }).join('') + '</div>';
    } else {
      const lu = C.ECONOMY.lumberUpgrades[me.lumberLv];
      const lps = C.lumberPerSec(me);
      const farmMax = me.foodCap >= cfg.maxFoodCap;
      const wispMax = me.wisps >= C.ECONOMY.wispMax;
      const wNext = C.waveSummary(g.wave, g.scale);
      body = `<div class="list">` +
        `<div class="li"><div class="tx"><b>Рабочие (Wisps): ${me.wisps}/${C.ECONOMY.wispMax}</b><small>Добывают дерево во время боя: ${lps.toFixed(1)}/с (мин. 20 с за волну)</small></div>` +
        `<button class="btn sm" data-wisp="1" ${wispMax || me.gold < C.ECONOMY.wispCost ? 'disabled' : ''}>${wispMax ? 'макс.' : ICO.gold + C.ECONOMY.wispCost}</button></div>` +
        `<div class="li"><div class="tx"><b>Добыча дерева: ур. ${me.lumberLv}/${C.ECONOMY.lumberUpgrades.length}</b><small>+1 дерева за цикл каждому рабочему</small></div>` +
        `<button class="btn sm" data-lump="1" ${!lu || me.gold < lu.goldCost || me.lumber < lu.lumberCost ? 'disabled' : ''}>${!lu ? 'макс.' : `${ICO.gold}${lu.goldCost} ${ICO.lumber}${lu.lumberCost}`}</button></div>` +
        `<div class="li"><div class="tx"><b>Ферма (еда): ${usedFood}/${me.foodCap}</b><small>Расширяет лимит армии на +${cfg.farmStep}</small></div>` +
        `<button class="btn sm" data-farm="1" ${farmMax || me.gold < cfg.farmGold || me.lumber < cfg.farmLumber ? 'disabled' : ''}>${farmMax ? 'макс.' : `${ICO.gold}${cfg.farmGold} ${ICO.lumber}${cfg.farmLumber}`}</button></div>` +
        `<div class="li"><div class="tx"><b>Доход после волны: +${me.income + wNext.clearBonus} зол.</b><small>За зачистку ${wNext.clearBonus} + от наёмников и Короля ${me.income}</small></div></div>` +
        `</div>`;
    }

    P.innerHTML = waveBarHTML(g.wave) +
      `<div class="tabs">${tabs.map(([k, t]) => `<button data-tab="${k}" aria-pressed="${tab === k}">${t}${k === 'merc' && me.ordered.length ? ' · ' + me.ordered.length : ''}</button>`).join('')}</div>` +
      `<div class="body">${body}</div>` +
      `<button class="btn go" id="bGo">Начать волну →</button>`;

    if (keepScroll) {
      const nb = P.querySelector('.body');
      if (nb) nb.scrollTop = prevScroll;
    }
    panelState = { phase: g.phase, wave: g.wave, tab, mpReady };
  }

  function updateBattleStats() {
    if (g.phase !== 'day') return;
    const me = g.sides[0], rv = g.sides[1];
    const a0 = me.arena, a1 = rv.arena;
    if (!$('dD0')) return;
    $('dD0').textContent = a0 ? a0.defendersAlive : 0;
    $('dK0').textContent = a0 ? a0.kills : 0;
    $('dL0').textContent = a0 ? a0.leaks : 0;
    $('dW0').textContent = fmt(me.lumber);
    $('dD1').textContent = a1 ? a1.defendersAlive : 0;
    $('dK1').textContent = a1 ? a1.kills : 0;
    $('dL1').textContent = a1 ? a1.leaks : 0;
  }

  $('panel').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.cancelReady) { MP.mpCancelReady(); return; }
    if (d.menu) { MP.leaveGame(); mode = 'bot'; g = C.newGame(12345, { scale: gameScale, race: gameRace }); sel = null; sellConfirmId = null; shownPhase = null; hideWaveBanner(); renderPanel(); showMenu(); return; }
    if (d.tab) { tab = d.tab; sellConfirmId = null; renderPanel(); return; }
    if (d.s) { if (d.s === 'pause') paused = !paused; else { speed = +d.s; paused = false; } renderPanel(); return; }
    if (b.id === 'bGo') { beginDay(); return; }

    let r = null;
    if (d.build && sel) {
      r = C.act(g, 0, { kind: 'build', typeId: d.build, col: sel.col, row: sel.row });
      sellConfirmId = null;
      if (r.ok && typeof SFX !== 'undefined') SFX.build();
    } else if (d.up) {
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
        if (typeof SFX !== 'undefined') SFX.sell();
        toast((confirm ? 'Продано: +' : 'Отменено: +') + r.msg + ' зол.');
      }
    } else if (d.merc) {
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
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.build(); toast('Новый рабочий! (+добыча дерева)'); }
    } else if (d.lump) {
      r = C.act(g, 0, { kind: 'lumberUp' });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.upgrade(); toast('Добыча дерева улучшена'); }
    } else if (d.farm) {
      r = C.act(g, 0, { kind: 'farm' });
      if (r.ok) { if (typeof SFX !== 'undefined') SFX.build(); toast(`Ферма улучшена: лимит еды ${r.msg}`); }
    }
    if (r && !r.ok) toast(r.msg, true);
    renderPanel();
    renderHUD();
  });

  cv.addEventListener('pointerdown', e => {
    if (!g || g.phase !== 'morning' || MP.isReady()) return;
    const rect = cv.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const R = Render.rects({ g, view, sel }).find(r => r.si === 0);
    if (!R) {
      toast('Переключитесь на «Оба» или «Моё», чтобы строить.');
      return;
    }
    const c = Render.tapCell(R, px, py);
    sellConfirmId = null;
    if (!c) sel = null;
    else if (sel && sel.col === c.col && sel.row === c.row) sel = null;
    else sel = c;
    tab = 'army';
    renderPanel();
  });

  // ------------------------------------------------------------ фазы
  function mercList(ids) {
    const cnt = {};
    for (const id of ids) cnt[id] = (cnt[id] || 0) + 1;
    return Object.entries(cnt).map(([id, n]) => (C.MERC_BY_ID[id]?.nameRu || id) + (n > 1 ? ' ×' + n : '')).join(', ');
  }

  function beginDay() {
    if (g.phase !== 'morning') return;
    if (mode === 'mp') { sel = null; sellConfirmId = null; MP.mpReady(); return; }
    startWave();
  }

  function startWave() {
    sel = null; sellConfirmId = null; hideWaveBanner();
    C.startDay(g);
    acc = 0; paused = false;
    if (typeof SFX !== 'undefined') SFX.waveStart();
    setView('both');
    renderPanel();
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
      tab = 'army'; sel = null; sellConfirmId = null;
      if (mode === 'bot') C.botMorning(g, 1, botStyle);
      else MP.resetWaveReady(g.wave);
      shownPhase = g.phase + g.wave;
      renderPanel();
      renderHUD();
      if (ha) showWaveBanner(doneWave, ha, hb);
      return;
    }
    shownPhase = g.phase + g.wave;
    if (g.phase === 'over') { hideWaveBanner(); showOver(); }
    renderViews();
  }

  function startBot() {
    closeOv();
    hideWaveBanner();
    MP.leaveGame();
    mode = 'bot';
    g = C.newGame((Math.random() * 1e9) | 0, { scale: gameScale, race: gameRace });
    C.botMorning(g, 1, botStyle);
    sel = null; sellConfirmId = null; tab = 'army'; shownPhase = null;
    setView('both');
    onPhase();
    renderPanel();
    renderHUD();
  }

  // ------------------------------------------------------------ меню и окна
  function showMenu() {
    const scaleBtns = [1, 3].map(sc => {
      const cfg = C.SCALES[sc];
      return `<button type="button" data-scale="${sc}" aria-pressed="${gameScale === sc}">${cfg.name}</button>`;
    }).join('');
    const styleBtns = Object.entries(BOT_STYLES).map(([k, info]) =>
      `<button type="button" data-bstyle="${k}" aria-pressed="${botStyle === k}">${info.label}</button>`).join('');
    const race = C.RACE_BY_ID[gameRace];
    openOv(`<h2>Застава · Legion TD</h2>
    <p class="lead">Живой автобатлер 1 на 1: воины сражаются, сталкиваются, закрывают стрелков и возвращаются на клетки после каждой волны.</p>
    <div class="race-pill">Раса: ${race.nameRu} (${race.name}) · первая из 14</div>
    <div class="sec-lbl" style="margin-top:8px">Масштаб игры (для бота и для друга)</div>
    <div class="bstyles two" role="group" aria-label="Масштаб">${scaleBtns}</div>
    <p class="bdesc" id="scaleDesc">${C.SCALES[gameScale].desc}</p>
    <div class="sec-lbl">Стиль бота</div>
    <div class="bstyles" role="group" aria-label="Стиль бота">${styleBtns}</div>
    <p class="bdesc" id="botDesc">${BOT_STYLES[botStyle].desc}</p>
    <button class="btn go" data-a="bot">Играть против бота</button>
    <button class="btn go" style="background:linear-gradient(180deg,#3d8a34,#286422);border-color:#1e4a19" data-a="host">Играть с другом (${C.SCALES[gameScale].label})</button>
    <div class="row" style="margin-top:10px">
      <input id="iCode" maxlength="4" inputmode="numeric" pattern="[0-9]*" placeholder="код из 4 цифр" autocomplete="off" style="flex:1;height:42px;border-radius:10px;border:2px solid var(--line);padding:0 12px;font:15px Rubik;background:var(--paper);user-select:text">
      <button class="btn" data-a="join">Войти</button>
    </div>
    <p class="proto">Кнопка «?» вверху открывает правила, таблицу урона и список бойцов.</p>`);
  }

  function showHost() {
    const code = MP.newCode();
    const link = MP.shareUrl() + '#z-' + code;
    const cfg = C.SCALES[gameScale];
    MP.joinGame(code, 'host', { scale: gameScale, race: gameRace });
    openOv(`<h2>Игра с другом · ${cfg.label}</h2>
    <p class="lead">Масштаб матча: <b>${cfg.name}</b>. Отправьте другу ссылку — матч начнётся сразу, как он подключится.</p>
    <input id="iLink" readonly value="${link}" style="width:100%;height:42px;border-radius:10px;border:2px solid var(--line);padding:0 10px;font:13.5px Rubik;background:var(--paper);user-select:text">
    <button class="btn go" data-a="copy">Скопировать ссылку</button>
    <p class="lead" style="margin-top:12px">Код игры: <b style="font-size:28px;letter-spacing:.15em">${code}</b><br>Друг вводит его в меню: «Войти».</p>
    <p class="hint">Ждём друга…</p>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">Отмена</button>`);
  }

  function showJoining(code) {
    openOv(`<h2>Подключение</h2><p class="lead">Входим в игру <b>${code}</b>…</p><p class="hint">Масштаб (1× или ×3) автоматически подхватится от создателя комнаты.</p><button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }
  function showNoRoom() {
    openOv(`<h2>Нет связи</h2><p class="lead">Игра с другом сейчас недоступна.</p><p>Проверьте интернет и попробуйте создать комнату заново.</p><button class="btn go" data-a="bot">Играть против бота</button><button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">В меню</button>`);
  }
  function showBusy() {
    openOv(`<h2>Игра уже идёт</h2><p class="lead">К этой комнате уже подключился другой игрок.</p><button class="btn go" data-a="menu">В меню</button>`);
  }

  function showIntro() {
    const arms = ['unarmored', 'light', 'medium', 'heavy', 'fortified', 'enchanted'];
    const atks = ['pierce', 'normal', 'magic', 'siege', 'chaos'];
    const cell = v => `<td style="text-align:center;font-weight:700;color:${v >= 1.2 ? '#2f7a2a' : v <= 0.8 ? '#b3261e' : 'var(--soft)'}">${Math.round(v * 100)}%</td>`;
    const matrix = `<div class="scroll"><table class="mx"><thead><tr><th></th>${arms.map(k => `<th><i class="dot" style="background:${C.ARMOR[k].color}"></i>${C.ARMOR[k].short}</th>`).join('')}</tr></thead>` +
      `<tbody>${atks.map(k => `<tr><th><i class="dot" style="background:${C.ATTACK[k].color}"></i>${C.ATTACK[k].name}</th>${arms.map(a => cell(C.ATTACK[k].vs[a])).join('')}</tr>`).join('')}</tbody></table></div>`;
    const race = C.RACE_BY_ID[gameRace];
    const unitsList = race.baseFighters.map(id => {
      const f = C.FIGHTERS[id];
      const ups = f.upgradesTo.map(tid => C.FIGHTERS[tid].nameRu + (C.FIGHTERS[tid].upgradesTo.length ? ' → ' + C.FIGHTERS[tid].upgradesTo.map(t2 => C.FIGHTERS[t2].nameRu).join('/') : '')).join(' / ');
      return `<li>${Render.unitBadge(f, 28, false)}<span><b>T${f.tier} ${f.nameRu}</b> (${f.cost.gold}g, еда ${f.foodCost}) — ${f.roleRu}.${ups ? ' Улучшения: ' + ups + '.' : ''}</span></li>`;
    }).join('');

    openOv(`<h2>Правила · Legion TD</h2>
    <ul>
      <li><b>Живые воины.</b> Расставляйте бойцов на сетке 8×10. Когда волна стартует, они оживают, бегут в бой и после раунда полностью восстанавливаются на своих клетках.</li>
      <li><b>Расстановка решает всё.</b> Юниты физически сталкиваются и упираются в стены. Прижим танка к стене снижает число врагов вокруг него; стрелки за спиной танков живут весь бой.</li>
      <li><b>Экономика.</b> Рабочие (Wisps) добывают дерево во время боя. За дерево вы отправляете наёмников сопернику (они навсегда увеличивают доход золота!) или усиливаете Короля.</li>
      <li><b>Фермы.</b> Каждый боец занимает еду. Если лимит заполнен, улучшите ферму во вкладке «Экономика».</li>
      <li><b>Король.</b> Прорвавшиеся враги бьют Короля. Есть 2 заряда лечения (срабатывают вручную или автоматически при ≤25% ХП).</li>
    </ul>
    <h3 class="h3">Матрица урона (атака × броня)</h3>${matrix}
    <h3 class="h3">Раса «${race.nameRu}» (T1–T6)</h3><ul class="sm">${unitsList}</ul>
    <button class="btn go" data-a="close">Продолжить</button>
    <button class="btn alt" style="width:100%;margin-top:8px" data-a="menu">Выйти в меню (сменить масштаб)</button>`);
  }

  function openOv(html) { $('sheet').innerHTML = html; $('ov').classList.add('on'); }
  function closeOv() { $('ov').classList.remove('on'); }

  $('sheet').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.scale) {
      gameScale = +b.dataset.scale === 3 ? 3 : 1;
      $('sheet').querySelectorAll('[data-scale]').forEach(el => el.setAttribute('aria-pressed', +el.dataset.scale === gameScale ? 'true' : 'false'));
      const d = $('scaleDesc'); if (d) d.textContent = C.SCALES[gameScale].desc;
      const hb = $('sheet').querySelector('[data-a="host"]'); if (hb) hb.textContent = `Играть с другом (${C.SCALES[gameScale].label})`;
      renderHUD();
      return;
    }
    if (b.dataset.bstyle) {
      const k = b.dataset.bstyle;
      if (BOT_STYLES[k]) {
        botStyle = k;
        $('sheet').querySelectorAll('[data-bstyle]').forEach(el => el.setAttribute('aria-pressed', el.dataset.bstyle === k ? 'true' : 'false'));
        const d = $('botDesc'); if (d) d.textContent = BOT_STYLES[k].desc;
        renderHUD();
      }
      return;
    }
    const a = b.dataset.a;
    if (a === 'close') closeOv();
    if (a === 'again') { if (mode === 'bot') startBot(); else { MP.leaveGame(); showMenu(); } }
    if (a === 'bot') startBot();
    if (a === 'host') { MP.leaveGame(); showHost(); }
    if (a === 'menu') { MP.leaveGame(); mode = 'bot'; g = C.newGame(12345, { scale: gameScale, race: gameRace }); sel = null; sellConfirmId = null; shownPhase = null; hideWaveBanner(); renderPanel(); showMenu(); }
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
    if (hb && hb.leaks > 0) parts.push(`<span>у соперника прорывов: ${hb.leaks}</span>`);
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
    <button class="btn go" data-a="again">Сыграть ещё</button>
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
    wave: () => g?.wave,
    phase: () => g?.phase,
    auto() { if (g && g.phase === 'morning' && mode === 'bot') { C.botMorning(g, 0, 'balanced'); renderPanel(); } },
  };
  start();
}
