// UI и игровой цикл новой кооп TD:
// стартовое меню с выбором карты и 4-значным кодом, постройка, 2 базовых апгрейда,
// выбор 1 из 3 веток Доты, глубокая прокачка статов, продажа за 70% и кнопка +50 Другу.
(function () {
  'use strict';
  const C = Core, B = C.BAL, R = B.RULES;
  const $ = id => document.getElementById(id);

  const ICO = {
    coin: '<svg class="ico" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#e8b83a" stroke="#9a6b0c" stroke-width="1.5"/><path d="M8 4.5v7M5.8 6.2h4.4M5.8 9.8h4.4" stroke="#9a6b0c" stroke-width="1.3"/></svg>',
    sndOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    sndOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
  };

  let g = null;
  let myPlayer = 0; // 0 = host/solo, 1 = guest
  let selCell = null; // { col, row }
  let selTowerId = null;
  let sellConfirmId = null;
  let speed = 1;
  let menuMap = 'circle';
  let hostingCode = null;
  let lastTs = 0;
  let snapAcc = 0;
  let toastTimer = null;
  let overShown = false;

  const fmtTime = sec => {
    const s = Math.max(0, Math.floor(sec));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  };

  function toast(msg, red, ms) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'on' + (red ? ' red' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ''; }, ms || 1500);
  }

  function playSfx(kind, ev) {
    if (typeof SFX === 'undefined') return;
    if (kind === 'build' && SFX.build) SFX.build();
    else if (kind === 'upgrade' && SFX.upgrade) SFX.upgrade();
    else if (kind === 'sell' && SFX.sell) SFX.sell();
    else if (kind === 'wave' && SFX.waveStart) SFX.waveStart();
    else if (kind === 'shoot' && SFX.shoot) SFX.shoot(ev && ev.kind === 'chain' ? 'mage' : 'crossbow');
    else if (kind === 'kill' && SFX.kill) SFX.kill();
    else if (kind === 'lose' && SFX.lose) SFX.lose();
  }

  // ---------- Рекорды в localStorage ----------
  const recKey = (mapId, mode) => `cooptd_best_${mode}_${mapId}`;
  function getBest(mapId, mode) {
    try {
      return JSON.parse(localStorage.getItem(recKey(mapId, mode))) || { wave: 0, time: 0 };
    } catch (e) { return { wave: 0, time: 0 }; }
  }
  function saveBest(mapId, mode, wave, time) {
    const prev = getBest(mapId, mode);
    const isNew = wave > prev.wave || (wave === prev.wave && time > prev.time);
    if (isNew) {
      try { localStorage.setItem(recKey(mapId, mode), JSON.stringify({ wave, time: Math.floor(time) })); } catch (e) {}
    }
    return { isNew, best: isNew ? { wave, time: Math.floor(time) } : prev };
  }

  // ---------- Команды игрока (локально или через PeerJS хосту) ----------
  function sendAction(act) {
    if (!g || g.over) return;
    if (typeof SFX !== 'undefined') SFX.unlock();
    if (g.mode === 'coop' && myPlayer === 1) {
      if (!MP.sendCmd(act)) toast('Нет связи с хостом', true);
      else if (act.act === 'build') { selCell = null; selTowerId = null; sellConfirmId = null; renderPanel(); }
      return;
    }
    const res = C.applyAction(g, 0, act);
    if (!res.ok) {
      if (res.err === 'no_gold') toast('Недостаточно золота', true);
      else if (res.err === 'need_tier_3') toast('Сначала улучши до 3 уровня', true);
      return;
    }
    if (act.act === 'build') { selTowerId = null; selCell = null; sellConfirmId = null; }
    else if (act.act === 'sell') { selTowerId = null; sellConfirmId = null; toast(`Продано: +${res.refund}g`); }
    else if (act.act === 'share') toast(`Передано другу: +${res.amount}g`);
    else if (act.act === 'upgrade') toast(`Башня улучшена до Ур.${res.tier}`);
    else if (act.act === 'branch') {
      const tw = g.towers.find(t => t.id === act.id);
      const br = tw && C.getBranchDef(tw.type, act.branchId);
      if (br) toast(`Спелл: ${br.name}`);
    }
    if (g.mode === 'coop') MP.sendSnap(C.exportSnapshot(g));
    renderPanel();
    renderHUD();
  }

  // ---------- HUD ----------
  function renderHUD() {
    if (!g) return;
    const pMe = g.players[myPlayer] || { gold: 0, kills: 0 };
    const pFr = g.players[1 - myPlayer] || { gold: 0, kills: 0 };
    const w = C.creepWeight(g);
    const pct = Math.min(100, (w / R.CREEP_LIMIT) * 100);

    $('hWave').textContent = g.wave > 0 ? `Волна ${g.wave}` : 'Старт';
    $('hTimer').textContent = fmtTime(g.time);
    const roomChip = $('hRoom');
    if (g.mode === 'coop' && MP.getCode()) {
      roomChip.hidden = false;
      roomChip.textContent = 'Код ' + MP.getCode();
    } else {
      roomChip.hidden = true;
    }

    $('hLimitLbl').textContent = `Крипы: ${w} / ${R.CREEP_LIMIT}`;
    const fill = $('hLimitFill');
    fill.style.width = pct + '%';
    fill.className = pct >= 75 ? 'bad' : pct >= 48 ? 'warn' : '';

    $('hMyGoldWrap').innerHTML = ICO.coin + Math.floor(pMe.gold);
    const frWrap = $('hFrGoldWrap');
    if (g.mode === 'coop') {
      frWrap.hidden = false;
      frWrap.textContent = `Друг: ${Math.floor(pFr.gold)}`;
    } else {
      frWrap.hidden = true;
    }

    const dur = g.wave === 0 ? R.GRACE_TIME : R.WAVE_INTERVAL;
    $('waveBar').style.width = Math.max(0, Math.min(100, (g.waveTimer / dur) * 100)) + '%';
  }

  // ---------- Нижняя пергаментная панель ----------
  function renderPanel() {
    const el = $('panel');
    if (!g) { el.innerHTML = ''; return; }
    const pMe = g.players[myPlayer] || { gold: 0 };
    const nextDef = B.CREEPS[g.nextWaveKind] || B.CREEPS.normal;
    const selTower = selTowerId ? g.towers.find(t => t.id === selTowerId && t.owner === myPlayer) : null;

    const waveStrip = `
      <div class="wave-mini">
        <span class="ab ${nextDef.pillCls}">${nextDef.name}</span>
        <b>${nextDef.badge}</b>
        <span class="wm-r">через ${Math.max(0, Math.ceil(g.waveTimer))} с</span>
      </div>
    `;

    let middle = '';
    if (selTower) {
      const td = B.TOWERS[selTower.type];
      const br = C.getBranchDef(selTower.type, selTower.branchId);
      const thumb = Render.towerThumb(selTower.type);
      const refund = C.sellValue(selTower);
      const confirmSell = sellConfirmId === selTower.id;

      let controlsHtml = '';
      if (selTower.tier < 3) {
        const upCost = C.upgradeCost(selTower);
        const st = C.getTowerStats(selTower, g.towers, g.mapId);
        const infoTxt = selTower.type === 'aura'
          ? `Ур.${selTower.tier}/3 · Аура +${Math.round(st.dmgAura * 100)}% урон / +${Math.round(st.spdAura * 100)}% скор.`
          : `Ур.${selTower.tier}/3 · Урон ${Math.round(st.dmg)} · Дальн. ${Math.round(st.range)}`;
        controlsHtml = `
          <div class="sel-head">
            ${thumb ? `<img src="${thumb}" alt="">` : ''}
            <div class="tx"><b>${td.name}</b><small>${infoTxt}</small></div>
            <button type="button" class="sel-sell ${confirmSell ? 'danger' : ''}" id="bSell">${confirmSell ? 'Точно?' : `+${refund}g`}</button>
            <button type="button" class="sel-x" id="bCloseSel" aria-label="Закрыть">×</button>
          </div>
          <div class="sel-grid single">
            <button type="button" class="sel-up" id="bUpTier" ${pMe.gold < upCost ? 'disabled' : ''}>
              <span>Улучшить до Ур.${selTower.tier + 1}${selTower.tier === 2 ? ' (откроет спеллы)' : ''}</span>
              <span class="up-c">${ICO.coin}${upCost}</span>
            </button>
          </div>
        `;
      } else if (!br) {
        const brCost = C.branchCost(selTower);
        controlsHtml = `
          <div class="sel-head">
            ${thumb ? `<img src="${thumb}" alt="">` : ''}
            <div class="tx"><b>${td.name} · Ур.3</b><small>Выбери ветку-спелл</small></div>
            <button type="button" class="sel-sell ${confirmSell ? 'danger' : ''}" id="bSell">${confirmSell ? 'Точно?' : `+${refund}g`}</button>
            <button type="button" class="sel-x" id="bCloseSel" aria-label="Закрыть">×</button>
          </div>
          <div class="sel-grid">
            ${td.branches.map(b => `
              <button type="button" class="sel-up" data-br="${b.id}" ${pMe.gold < brCost ? 'disabled' : ''}>
                <span>${b.short}</span>
                <span class="up-c">${ICO.coin}${brCost}</span>
              </button>
            `).join('')}
          </div>
        `;
      } else {
        controlsHtml = `
          <div class="sel-head">
            ${thumb ? `<img src="${thumb}" alt="">` : ''}
            <div class="tx"><b>${br.name}</b><small>${br.desc}</small></div>
            <button type="button" class="sel-sell ${confirmSell ? 'danger' : ''}" id="bSell">${confirmSell ? 'Точно?' : `+${refund}g`}</button>
            <button type="button" class="sel-x" id="bCloseSel" aria-label="Закрыть">×</button>
          </div>
          <div class="sel-grid">
            ${br.stats.map((sd, idx) => {
              const lv = (selTower.stats && selTower.stats[idx]) || 1;
              const cost = C.statCost(selTower, idx);
              return `
                <button type="button" class="sel-up" data-st="${idx}" ${pMe.gold < cost ? 'disabled' : ''}>
                  <span>${sd.label} ${sd.delta}</span>
                  <span class="up-c">Ур.${lv} · ${ICO.coin}${cost}</span>
                </button>
              `;
            }).join('')}
          </div>
        `;
      }
      middle = `<div class="sel-bar">${controlsHtml}</div>`;
    } else {
      const hasEmptySel = !!(selCell && !C.towerAt(g, myPlayer, selCell.col, selCell.row));
      middle = `
        <div class="brush-bar">
          ${B.TOWER_ORDER.map(type => {
            const td = B.TOWERS[type];
            const thumb = Render.towerThumb(type);
            const cant = !hasEmptySel || pMe.gold < td.cost;
            return `
              <button type="button" class="bcard ${cant ? 'cant' : ''}" data-brush="${type}" aria-pressed="false">
                ${thumb ? `<img src="${thumb}" alt="">` : ''}
                <span class="bname">${td.short}</span>
                <span class="bcost">${ICO.coin}${td.cost}</span>
              </button>
            `;
          }).join('')}
        </div>
      `;
    }

    const thirdBtn = g.mode === 'coop'
      ? `<button type="button" class="go" id="bShare" ${pMe.gold < R.SHARE_AMOUNT ? 'disabled' : ''}>${ICO.coin}+${R.SHARE_AMOUNT} Другу</button>`
      : `<button type="button" class="go" id="bSpeed">Скорость: ${speed}×</button>`;

    const actionsRow = `
      <div class="dock-actions">
        <button type="button" class="dact" id="bResetSel" aria-pressed="${!(selTower || selCell)}">${selTower || selCell ? 'Сброс' : 'Башни'}</button>
        <button type="button" class="dact" id="bNextNow">Волна +</button>
        ${thirdBtn}
      </div>
    `;

    el.innerHTML = waveStrip + middle + actionsRow;

    el.querySelectorAll('[data-brush]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!selCell || C.towerAt(g, myPlayer, selCell.col, selCell.row)) {
          toast('Сначала выбери клетку на поле');
          return;
        }
        sendAction({ act: 'build', col: selCell.col, row: selCell.row, type: btn.dataset.brush });
      });
    });

    const closeBtn = $('bCloseSel');
    if (closeBtn) closeBtn.addEventListener('click', () => { selTowerId = null; selCell = null; sellConfirmId = null; renderPanel(); });
    const resetSel = $('bResetSel');
    if (resetSel) resetSel.addEventListener('click', () => { selTowerId = null; selCell = null; sellConfirmId = null; renderPanel(); });
    const upTier = $('bUpTier');
    if (upTier && selTower) upTier.addEventListener('click', () => sendAction({ act: 'upgrade', id: selTower.id }));
    el.querySelectorAll('[data-br]').forEach(btn => {
      btn.addEventListener('click', () => sendAction({ act: 'branch', id: selTower.id, branchId: btn.dataset.br }));
    });
    el.querySelectorAll('[data-st]').forEach(btn => {
      btn.addEventListener('click', () => sendAction({ act: 'stat', id: selTower.id, statIdx: Number(btn.dataset.st) }));
    });
    const sellBtn = $('bSell');
    if (sellBtn && selTower) {
      sellBtn.addEventListener('click', () => {
        if (sellConfirmId !== selTower.id) {
          sellConfirmId = selTower.id;
          renderPanel();
          return;
        }
        sendAction({ act: 'sell', id: selTower.id });
      });
    }
    const shareBtn = $('bShare');
    if (shareBtn) shareBtn.addEventListener('click', () => sendAction({ act: 'share', amount: R.SHARE_AMOUNT }));
    const spdBtn = $('bSpeed');
    if (spdBtn) spdBtn.addEventListener('click', () => { speed = speed === 1 ? 2 : 1; renderPanel(); });
    const nextBtn = $('bNextNow');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (g.mode === 'coop' && myPlayer === 1) { toast('Волну ускоряет хост'); return; }
        g.waveTimer = 0.05;
        toast('Вызываем следующую волну!');
      });
    }
  }

  // ---------- Модалки: Меню, Ожидание друга, Конец игры ----------
  function showSheet(html) {
    $('sheet').innerHTML = html;
    $('ov').classList.add('on');
  }
  function closeSheet() {
    $('ov').classList.remove('on');
  }

  function showMenu() {
    const bestCircle = getBest('circle', 'solo');
    const bestEight = getBest('eight', 'solo');
    showSheet(`
      <h2>Зелёная Оборона</h2>
      <p class="lead">Один бесконечный раунд на двоих. Не дай крипам заполнить лимит ${R.CREEP_LIMIT}!</p>
      <div style="font-size:12px;font-weight:700;margin-bottom:2px">Выбери карту:</div>
      <div class="bstyles">
        <button type="button" data-mm="circle" aria-pressed="${menuMap === 'circle'}">Общий круг</button>
        <button type="button" data-mm="eight" aria-pressed="${menuMap === 'eight'}">Восьмёрка</button>
      </div>
      <div class="stack">
        <button type="button" class="go full" id="mSolo">Соло / Тест (${B.MAPS[menuMap].short})</button>
        <button type="button" class="btn full" id="mHost">Играть с другом (создать код)</button>
        <div class="row-gap">
          <input class="code-inp" id="mJoinInp" type="text" inputmode="numeric" maxlength="4" placeholder="Код друга" />
          <button type="button" class="btn alt" id="mJoin">Войти</button>
        </div>
      </div>
      <p style="font-size:12px;color:var(--soft);margin:10px 0 0;text-align:center">
        Рекорды соло: Круг — В.${bestCircle.wave} · Восьмёрка — В.${bestEight.wave}
      </p>
    `);
    $('sheet').querySelectorAll('[data-mm]').forEach(b => {
      b.addEventListener('click', () => { menuMap = b.dataset.mm; showMenu(); });
    });
    $('mSolo').addEventListener('click', () => {
      MP.leave();
      startNewGame('solo', menuMap, 0, Math.floor(Math.random() * 900000) + 1);
      closeSheet();
    });
    $('mHost').addEventListener('click', () => {
      hostingCode = MP.hostRoom(menuMap);
      showHostWaiting(hostingCode, menuMap);
    });
    $('mJoin').addEventListener('click', () => {
      const code = ($('mJoinInp').value || '').replace(/\D/g, '').slice(0, 4);
      if (code.length !== 4) { toast('Введи 4 цифры кода', true); return; }
      showJoining(code);
      MP.joinRoom(code);
    });
  }

  function showHostWaiting(code, mapId) {
    showSheet(`
      <h2>Комната создана</h2>
      <p class="lead">Карта: <b>${B.MAPS[mapId].name}</b>. Отправь этот код напарнику — игра начнётся сразу после входа.</p>
      <div class="code-box">
        <div style="font-size:12px;color:var(--soft)">4 цифры для подключения</div>
        <div class="code-big">${code}</div>
        <div class="row-gap">
          <button type="button" class="btn full" id="hCopyCode">Скопировать код</button>
          <button type="button" class="btn alt full" id="hCopyLink">Ссылку</button>
        </div>
      </div>
      <button type="button" class="btn alt full" id="hCancel">Отмена</button>
    `);
    $('hCopyCode').addEventListener('click', () => {
      if (navigator.clipboard) navigator.clipboard.writeText(code).catch(() => {});
      toast(`Код ${code} скопирован`);
    });
    $('hCopyLink').addEventListener('click', () => {
      const url = MP.shareUrl(code);
      if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
      toast('Ссылка скопирована');
    });
    $('hCancel').addEventListener('click', () => { MP.leave(); showMenu(); });
  }

  function showJoining(code) {
    showSheet(`
      <h2>Подключение...</h2>
      <p class="lead">Ищем комнату <b>${code}</b>. Подожди пару секунд.</p>
      <button type="button" class="btn alt full" id="jCancel">Отмена</button>
    `);
    $('jCancel').addEventListener('click', () => { MP.leave(); showMenu(); });
  }

  function showGameOver() {
    if (overShown) return;
    overShown = true;
    const rec = saveBest(g.mapId, g.mode, g.wave, g.time);
    const p0 = g.players[0], p1 = g.players[1];
    showSheet(`
      ${rec.isNew ? '<span class="rec-badge">Новый рекорд!</span>' : ''}
      <h2>Лимит пробит!</h2>
      <p class="lead">Крипы заполнили карту (${R.CREEP_LIMIT}). Отличный забег!</p>
      <div class="stack">
        <div class="stat-card"><span>Волна</span><b>${g.wave}</b></div>
        <div class="stat-card"><span>Время</span><b>${fmtTime(g.time)}</b></div>
        <div class="stat-card"><span>Убийств (Ты)</span><b>${g.players[myPlayer].kills}</b></div>
        ${g.mode === 'coop' ? `<div class="stat-card"><span>Убийств (Друг)</span><b>${g.players[1 - myPlayer].kills}</b></div>` : ''}
        <div class="stat-card"><span>Лучший результат</span><b>Волна ${rec.best.wave} · ${fmtTime(rec.best.time)}</b></div>
      </div>
      <div class="stack" style="margin-top:12px">
        ${(g.mode === 'solo' || myPlayer === 0) ? `<button type="button" class="go full" id="goAgain">Сыграть ещё</button>` : `<p class="lead" style="text-align:center;margin:0">Ожидаем перезапуска от хоста...</p>`}
        <button type="button" class="btn alt full" id="goMenu">В меню</button>
      </div>
    `);
    const again = $('goAgain');
    if (again) {
      again.addEventListener('click', () => {
        const seed = Math.floor(Math.random() * 900000) + 1;
        if (g.mode === 'coop') MP.sendRestart(g.mapId, seed);
        startNewGame(g.mode, g.mapId, myPlayer, seed);
        closeSheet();
      });
    }
    $('goMenu').addEventListener('click', () => { MP.leave(); showMenu(); });
  }

  function startNewGame(mode, mapId, playerIdx, seed) {
    myPlayer = playerIdx;
    selCell = null;
    selTowerId = null;
    sellConfirmId = null;
    overShown = false;
    speed = 1;
    Render.clearVfx();
    g = C.newGame({ mode, mapId, seed });
    renderHUD();
    renderPanel();
  }

  // ---------- Ввод по полю ----------
  $('cv').addEventListener('pointerdown', e => {
    if (!g || g.over) return;
    if (typeof SFX !== 'undefined') SFX.unlock();
    const rect = $('cv').getBoundingClientRect();
    const cell = Render.screenToCell(e.clientX - rect.left, e.clientY - rect.top, g.mapId, myPlayer);
    if (!cell) {
      selTowerId = null;
      selCell = null;
      sellConfirmId = null;
      renderPanel();
      return;
    }
    const tw = C.towerAt(g, myPlayer, cell.col, cell.row);
    if (tw) {
      selTowerId = tw.id;
      selCell = cell;
      sellConfirmId = null;
      renderPanel();
    } else {
      selTowerId = null;
      selCell = cell;
      sellConfirmId = null;
      renderPanel();
    }
  });

  // ---------- Шапка ----------
  function syncMute() {
    const btn = $('bMute');
    const muted = typeof SFX !== 'undefined' && SFX.isMuted();
    btn.innerHTML = muted ? ICO.sndOff : ICO.sndOn;
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }
  $('bMute').addEventListener('click', () => {
    if (typeof SFX !== 'undefined') { SFX.unlock(); SFX.toggleMute(); }
    syncMute();
  });
  $('bMenu').addEventListener('click', () => showMenu());

  // ---------- Инициализация PeerJS ----------
  MP.init({
    onHostReady(code, mapId) { showHostWaiting(code, mapId); },
    onStart(cfg) {
      closeSheet();
      startNewGame('coop', cfg.mapId, cfg.role === 'guest' ? 1 : 0, cfg.seed);
      toast(`Напарник в игре! Карта: ${B.MAPS[cfg.mapId].name}`);
    },
    onGuestCmd(act) {
      if (!g || g.mode !== 'coop' || myPlayer !== 0) return;
      const res = C.applyAction(g, 1, act);
      if (res.ok && act.act === 'share') toast(`Друг прислал +${res.amount}g!`);
      if (res.ok) MP.sendSnap(C.exportSnapshot(g));
      renderHUD();
      renderPanel();
    },
    onSnap(snap) {
      if (!g || myPlayer !== 1) return;
      C.applySnapshot(g, snap);
      if (g.over) showGameOver();
    },
    onRestart(mapId, seed) {
      closeSheet();
      startNewGame('coop', mapId, 1, seed);
    },
    onStatus(st) {
      if (st === 'disconnected') toast('Напарник отключился...', true, 3000);
      else if (st === 'waiting') toast('Ждём открытия комнаты...', false, 1800);
    },
    onError(msg) {
      toast(msg, true, 2600);
    },
  });

  // ---------- Главный цикл ----------
  function loop(ts) {
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;

    if (g && !g.over && !$('ov').classList.contains('on')) {
      const simDt = dt * (g.mode === 'solo' ? speed : 1);
      if (g.mode === 'solo' || myPlayer === 0) {
        C.step(g, simDt);
        if (g.over) {
          if (g.mode === 'coop') MP.sendSnap(C.exportSnapshot(g));
          showGameOver();
        } else if (g.mode === 'coop') {
          snapAcc += dt;
          if (snapAcc >= 0.07) {
            snapAcc = 0;
            MP.sendSnap(C.exportSnapshot(g));
          }
        }
      }
    }

    if (g) {
      Render.draw(g, { myPlayer, selCell, selTowerId }, dt, playSfx);
      renderHUD();
    }
    requestAnimationFrame(loop);
  }

  // ---------- Старт ----------
  Render.init($('cv'), () => { if (g) renderPanel(); });
  syncMute();
  startNewGame('solo', 'circle', 0, 12345);

  const hashMatch = location.hash.match(/^#r-(\d{4})$/);
  if (hashMatch) {
    showJoining(hashMatch[1]);
    MP.joinRoom(hashMatch[1]);
  } else {
    showMenu();
  }

  // Фоновое обновление панели (таймер до волны, доступность кнопок по золоту)
  setInterval(() => { if (g && !$('ov').classList.contains('on')) renderPanel(); }, 450);
  requestAnimationFrame(loop);
})();
