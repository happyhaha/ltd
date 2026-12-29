// UI и игровой цикл кооп/соло TD:
// 30-волновая кампания + Овертайм, 3 сложности, капы прокачки башен (Ур.5 / 6 очков),
// выбор реликвий 1 из 3 после боссов, бонус золота за раннюю волну и PeerJS кооп.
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
  let selCell = null;
  let selTowerId = null;
  let sellConfirmId = null;
  let speed = 1;
  let menuMap = 'circle';
  let menuDiff = 'normal';
  let menuLimit = R.CREEP_LIMIT;
  let hostingCode = null;
  let lastTs = 0;
  let snapAcc = 0;
  let panelSyncAcc = 0;
  let toastTimer = null;
  let overShown = false;
  let relicModalKey = '';
  let lastSentEvId = 0;
  let hudCache = {};
  let lastPanelKey = '';
  let lastCountdownSec = -1;
  let lastEarlyBonus = -1;
  let coopPaused = false;
  let netBannerMode = '';

  const EL = {
    hWave: $('hWave'),
    hTimer: $('hTimer'),
    hRoom: $('hRoom'),
    hRelics: $('hRelics'),
    hLimitLbl: $('hLimitLbl'),
    hLimitFill: $('hLimitFill'),
    hMyGoldVal: $('hMyGoldVal'),
    hFrGoldWrap: $('hFrGoldWrap'),
    waveBar: $('waveBar'),
    ov: $('ov'),
    sheet: $('sheet'),
    panel: $('panel'),
    cv: $('cv'),
    netBanner: $('netBanner'),
    toast: $('toast'),
    bMute: $('bMute'),
    bMenu: $('bMenu'),
  };

  function setNetBanner(mode) {
    netBannerMode = mode || '';
    const el = EL.netBanner;
    if (!el) return;
    if (!netBannerMode) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.hidden = false;
    if (netBannerMode === 'host_wait') {
      el.innerHTML = `<span class="nb-tx">Напарник отошёл — игра на паузе. Ждём возврата…</span><button type="button" class="nb-btn" id="nbResume">Играть</button>`;
      const b = $('nbResume');
      if (b) b.addEventListener('click', () => { coopPaused = false; setNetBanner('host_solo'); });
    } else if (netBannerMode === 'host_solo') {
      el.innerHTML = `<span class="nb-tx">Ждём возврата напарника (код ${MP.getCode() || ''})…</span><button type="button" class="nb-btn" id="nbPause">Пауза</button>`;
      const b = $('nbPause');
      if (b) b.addEventListener('click', () => { coopPaused = true; setNetBanner('host_wait'); });
    } else if (netBannerMode === 'guest_reconn') {
      el.innerHTML = `<span class="nb-tx">Связь прервалась — переподключаемся к ${MP.getCode() || ''}…</span><button type="button" class="nb-btn" id="nbRetry">Повторить</button>`;
      const b = $('nbRetry');
      if (b) b.addEventListener('click', () => { MP.revive(true); toast('Пробуем переподключиться…'); });
    }
  }

  const fmtTime = sec => {
    const s = Math.max(0, Math.floor(sec));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  };

  function toast(msg, red, ms) {
    const el = EL.toast;
    if (!el) return;
    el.textContent = msg;
    el.className = 'on' + (red ? ' red' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ''; }, ms || 1600);
  }

  function playSfx(kind, ev) {
    if (typeof SFX === 'undefined') return;
    if (kind === 'build' && SFX.build) SFX.build();
    else if (kind === 'upgrade' && SFX.upgrade) SFX.upgrade();
    else if (kind === 'sell' && SFX.sell) SFX.sell();
    else if (kind === 'wave' && SFX.waveStart) SFX.waveStart();
    else if (kind === 'shoot' && SFX.shoot) SFX.shoot((ev && ev.kind) || 'bolt');
    else if (kind === 'kill' && SFX.kill) SFX.kill();
    else if (kind === 'win' && SFX.win) SFX.win();
    else if (kind === 'lose' && SFX.lose) SFX.lose();
  }

  function sendHostSnap() {
    if (!g || g.mode !== 'coop' || myPlayer !== 0) return;
    MP.sendSnap(C.exportSnapshot(g, lastSentEvId));
    lastSentEvId = g.evSeq || 0;
  }

  // ---------- Рекорды и победы в localStorage ----------
  const recKey = (mapId, mode, diff) => `cooptd_v2_${mode}_${mapId}_${diff || 'normal'}`;
  function getBest(mapId, mode, diff) {
    try {
      return JSON.parse(localStorage.getItem(recKey(mapId, mode, diff))) || { wave: 0, time: 0, won: false };
    } catch (e) { return { wave: 0, time: 0, won: false }; }
  }
  function saveBest(mapId, mode, diff, wave, time, won) {
    const prev = getBest(mapId, mode, diff);
    const nextWon = !!(prev.won || won);
    const isNew = wave > prev.wave || (won && !prev.won) || (wave === prev.wave && time > prev.time);
    const best = {
      wave: Math.max(prev.wave, wave),
      time: wave > prev.wave ? Math.floor(time) : (wave === prev.wave ? Math.max(prev.time, Math.floor(time)) : prev.time),
      won: nextWon,
    };
    if (isNew) {
      try { localStorage.setItem(recKey(mapId, mode, diff), JSON.stringify(best)); } catch (e) {}
    }
    return { isNew, best };
  }

  // ---------- Команды игрока ----------
  function sendAction(act) {
    if (!g) return;
    if (g.over && act.act !== 'overtime') return;
    if (typeof SFX !== 'undefined') SFX.unlock();
    if (g.mode === 'coop' && myPlayer === 1) {
      if (!MP.sendCmd(act)) toast('Нет связи с хостом', true);
      else if (act.act === 'build') { selCell = null; selTowerId = null; sellConfirmId = null; renderPanel(false); }
      return;
    }
    const res = C.applyAction(g, 0, act);
    if (!res.ok) {
      if (res.err === 'no_gold') toast('Недостаточно золота', true);
      else if (res.err === 'need_tier_3') toast('Сначала улучши до 3 уровня', true);
      else if (res.err === 'max_stat') toast('Стат уже на максимуме (Ур.5)', true);
      else if (res.err === 'max_points') toast(`Лимит очков башни (${R.MAX_TOWER_POINTS}/${R.MAX_TOWER_POINTS})`, true);
      else if (res.err === 'need_max_points') toast(`Сначала вложи все ${R.MAX_TOWER_POINTS} очков`, true);
      else if (res.err === 'already_awakened') toast('Аганим уже активирован');
      else if (res.err === 'final_wave') toast('Финальная волна уже идёт!');
      else if (res.err === 'pick_relic_first') toast('Сначала выбери реликвию');
      return;
    }
    if (act.act === 'build') { selTowerId = null; selCell = null; sellConfirmId = null; }
    else if (act.act === 'sell') { selTowerId = null; sellConfirmId = null; toast(`Продано: +${res.refund}g`); }
    else if (act.act === 'share') toast(`Передано другу: +${res.amount}g`);
    else if (act.act === 'upgrade') toast(`Башня улучшена до Ур.${res.tier}`);
    else if (act.act === 'awaken') {
      const tw = g.towers.find(t => t.id === act.id);
      const br = tw && C.getBranchDef(tw.type, tw.branchId);
      toast(br ? `Аганим: ${br.name}!` : 'Скипетр Аганима активирован!');
    } else if (act.act === 'next_wave') {
      toast(res.bonus > 0 ? `Волна ${res.wave}! Бонус +${res.bonus}g` : `Волна ${res.wave}!`);
    } else if (act.act === 'pick_relic') {
      const rel = B.RELIC_MAP[res.relicId];
      relicModalKey = '';
      closeSheet();
      if (rel) toast(`Реликвия: ${rel.name}`);
    } else if (act.act === 'overtime') {
      overShown = false;
      closeSheet();
      toast('Овертайм! Выживай на рекорд');
    } else if (act.act === 'branch') {
      const tw = g.towers.find(t => t.id === act.id);
      const br = tw && C.getBranchDef(tw.type, act.branchId);
      if (br) toast(`Спелл: ${br.name}`);
    }
    sendHostSnap();
    renderPanel(true);
    renderHUD();
  }

  // ---------- HUD ----------
  function renderHUD() {
    if (!g) return;
    const pMe = g.players[myPlayer] || { gold: 0, kills: 0 };
    const pFr = g.players[1 - myPlayer] || { gold: 0, kills: 0 };
    const limit = g.creepLimit || R.CREEP_LIMIT;
    const w = C.creepWeight(g);
    const pct = Math.min(100, (w / limit) * 100);
    const pctRound = Math.round(pct * 2) / 2;

    const waveLbl = g.wave === 0
      ? 'Старт'
      : g.overtime
        ? `Овертайм ${g.wave}`
        : `Волна ${g.wave}/${R.MAX_CAMPAIGN_WAVE}`;
    if (hudCache.waveLbl !== waveLbl) {
      hudCache.waveLbl = waveLbl;
      EL.hWave.textContent = waveLbl;
    }

    const timerSec = Math.max(0, Math.floor(g.time));
    if (hudCache.timerSec !== timerSec) {
      hudCache.timerSec = timerSec;
      EL.hTimer.textContent = fmtTime(timerSec);
    }

    const roomCode = g.mode === 'coop' ? (MP.getCode() || '') : '';
    if (hudCache.roomCode !== roomCode) {
      hudCache.roomCode = roomCode;
      if (roomCode) {
        EL.hRoom.hidden = false;
        EL.hRoom.textContent = 'Код ' + roomCode;
      } else {
        EL.hRoom.hidden = true;
      }
    }

    const relCnt = (g.relics && g.relics.length) || 0;
    if (hudCache.relCnt !== relCnt) {
      hudCache.relCnt = relCnt;
      if (relCnt > 0) {
        EL.hRelics.hidden = false;
        EL.hRelics.textContent = `✦ ${relCnt}`;
      } else {
        EL.hRelics.hidden = true;
      }
    }

    if (hudCache.w !== w || hudCache.limit !== limit) {
      hudCache.w = w;
      hudCache.limit = limit;
      EL.hLimitLbl.textContent = `Крипы: ${w} / ${limit}`;
    }

    if (hudCache.pctRound !== pctRound) {
      hudCache.pctRound = pctRound;
      EL.hLimitFill.style.width = pctRound + '%';
    }

    const fillCls = pct >= 75 ? 'bad' : pct >= 48 ? 'warn' : '';
    if (hudCache.fillCls !== fillCls) {
      hudCache.fillCls = fillCls;
      EL.hLimitFill.className = fillCls;
    }

    const myGold = Math.floor(pMe.gold);
    if (hudCache.myGold !== myGold) {
      hudCache.myGold = myGold;
      if (EL.hMyGoldVal) EL.hMyGoldVal.textContent = myGold;
    }

    const frGold = Math.floor(pFr.gold);
    if (hudCache.mode !== g.mode || (g.mode === 'coop' && hudCache.frGold !== frGold)) {
      hudCache.mode = g.mode;
      hudCache.frGold = frGold;
      if (g.mode === 'coop') {
        EL.hFrGoldWrap.hidden = false;
        EL.hFrGoldWrap.textContent = `Друг: ${frGold}`;
      } else {
        EL.hFrGoldWrap.hidden = true;
      }
    }

    const dur = g.wave === 0 ? R.GRACE_TIME : R.WAVE_INTERVAL;
    const barStep = (g.wave >= R.MAX_CAMPAIGN_WAVE && !g.overtime)
      ? 0
      : Math.round(Math.max(0, Math.min(1, g.waveTimer / dur)) * 200);
    if (hudCache.barStep !== barStep) {
      hudCache.barStep = barStep;
      EL.waveBar.style.transform = `scaleX(${barStep / 200})`;
    }
  }

  // ---------- Нижняя пергаментная панель ----------
  function computePanelKey(pMe, selTower, hasEmptySel) {
    const shareOk = pMe.gold >= R.SHARE_AMOUNT ? 1 : 0;
    const nw = g.nextWaveInfo || {};
    const canEarly = (g.wave < R.MAX_CAMPAIGN_WAVE || g.overtime) && g.waveTimer > 0.5 ? 1 : 0;
    const relStr = (g.relics || []).join(',');
    const base = `${Render.isAtlasReady() ? 1 : 0}:${Render.isSpellReady() ? 1 : 0}:${g.mode}:${myPlayer}:${speed}:${g.wave}:${g.overtime ? 1 : 0}:${nw.label || ''}:${shareOk}:${canEarly}:${relStr}`;
    if (selTower) {
      let afford = '';
      if (selTower.tier < 3) {
        afford = pMe.gold >= C.upgradeCost(selTower, g) ? '1' : '0';
      } else if (!selTower.branchId) {
        afford = pMe.gold >= C.branchCost(selTower, g) ? '1' : '0';
      } else {
        const awCost = C.awakenCost(selTower, g);
        const awAff = selTower.awakened ? 'A' : (C.canAwaken(selTower).ok ? (pMe.gold >= awCost ? `W1:${awCost}` : `W0:${awCost}`) : 'N');
        afford = [0, 1, 2].map(i => {
          const chk = C.canUpgradeStat(selTower, i);
          if (!chk.ok) return 'M';
          return pMe.gold >= C.statCost(selTower, i) ? '1' : '0';
        }).join('') + ':' + awAff;
      }
      return `${base}|T:${selTower.id}:${selTower.tier}:${selTower.branchId || ''}:${selTower.awakened ? 1 : 0}:${selTower.stats.join(',')}:${sellConfirmId === selTower.id ? 1 : 0}:${afford}`;
    }
    const towerBits = B.TOWER_ORDER.map(t => (pMe.gold >= B.TOWERS[t].cost ? '1' : '0')).join('');
    return `${base}|B:${hasEmptySel ? 1 : 0}:${towerBits}`;
  }

  function renderPanel(force) {
    const el = EL.panel;
    if (!g) { el.innerHTML = ''; lastPanelKey = ''; return; }
    const pMe = g.players[myPlayer] || { gold: 0 };
    const selTower = selTowerId ? g.towers.find(t => t.id === selTowerId && t.owner === myPlayer) : null;
    const selGridIdx = selCell && selCell.gridIdx != null ? selCell.gridIdx : myPlayer;
    const hasEmptySel = !!(selCell && !C.towerAt(g, selGridIdx, selCell.col, selCell.row));
    const countdownSec = Math.max(0, Math.ceil(g.waveTimer));
    const earlyBonus = C.earlyWaveBonus(g);
    const key = computePanelKey(pMe, selTower, hasEmptySel);

    if (!force && key === lastPanelKey) {
      if (countdownSec !== lastCountdownSec) {
        lastCountdownSec = countdownSec;
        const wm = $('wmCountdown');
        if (wm) {
          wm.textContent = (g.wave >= R.MAX_CAMPAIGN_WAVE && !g.overtime) ? 'ФИНАЛ' : `через ${countdownSec} с`;
        }
      }
      if (earlyBonus !== lastEarlyBonus) {
        lastEarlyBonus = earlyBonus;
        const nb = $('bNextNow');
        if (nb) nb.textContent = earlyBonus > 0 ? `Волна + (+${earlyBonus}g)` : 'Волна +';
      }
      return;
    }
    lastPanelKey = key;
    lastCountdownSec = countdownSec;
    lastEarlyBonus = earlyBonus;

    const nw = g.nextWaveInfo || {
      label: (B.CREEPS[g.nextWaveKind] || B.CREEPS.normal).name,
      badge: (B.CREEPS[g.nextWaveKind] || B.CREEPS.normal).badge,
      pillCls: (B.CREEPS[g.nextWaveKind] || B.CREEPS.normal).pillCls,
    };
    const isFinalWait = g.wave >= R.MAX_CAMPAIGN_WAVE && !g.overtime;
    const waveStrip = `
      <div class="wave-mini">
        <span class="ab ${nw.pillCls || ''}">${nw.label}</span>
        <b>${nw.badge}</b>
        <span class="wm-r" id="wmCountdown">${isFinalWait ? 'ФИНАЛ' : `через ${countdownSec} с`}</span>
      </div>
    `;

    let middle = '';
    if (selTower) {
      const td = B.TOWERS[selTower.type];
      const br = C.getBranchDef(selTower.type, selTower.branchId);
      const thumb = Render.towerThumb(selTower.type);
      const refund = C.sellValue(selTower, g);
      const confirmSell = sellConfirmId === selTower.id;

      let controlsHtml = '';
      if (selTower.tier < 3) {
        const upCost = C.upgradeCost(selTower, g);
        const st = C.getTowerStats(selTower, g.towers, g.mapId, g);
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
        const brCost = C.branchCost(selTower, g);
        controlsHtml = `
          <div class="sel-head">
            ${thumb ? `<img src="${thumb}" alt="">` : ''}
            <div class="tx"><b>${td.name} · Ур.3</b><small>Выбери магию из Доты</small></div>
            <button type="button" class="sel-sell ${confirmSell ? 'danger' : ''}" id="bSell">${confirmSell ? 'Точно?' : `+${refund}g`}</button>
            <button type="button" class="sel-x" id="bCloseSel" aria-label="Закрыть">×</button>
          </div>
          <div class="sel-grid">
            ${td.branches.map(b => {
              const sIco = Render.spellThumb(b.id);
              return `
                <button type="button" class="sel-up br-btn" data-br="${b.id}" ${pMe.gold < brCost ? 'disabled' : ''}>
                  ${sIco ? `<img class="spell-ico" src="${sIco}" alt="">` : ''}
                  <span class="br-nm">${b.short}</span>
                  <span class="up-c">${ICO.coin}${brCost}</span>
                </button>
              `;
            }).join('')}
          </div>
        `;
      } else {
        const pts = C.towerPointsUsed(selTower);
        const ptsFull = pts >= R.MAX_TOWER_POINTS;
        const sIco = Render.spellThumb(br.id);
        const aghIco = Render.spellThumb('aghanim');
        const awCost = C.awakenCost(selTower, g);
        const headImg = sIco
          ? `<img class="spell-ico ${selTower.awakened ? 'aw' : ''}" src="${sIco}" alt="">`
          : (thumb ? `<img src="${thumb}" alt="">` : '');
        const pillHtml = selTower.awakened
          ? '<span class="pts-pill aw">AGHANIM</span>'
          : `<span class="pts-pill ${ptsFull ? 'full' : ''}">${ptsFull ? 'MAX' : `${pts}/${R.MAX_TOWER_POINTS}`}</span>`;

        let bodyHtml = '';
        if (selTower.awakened) {
          bodyHtml = `
            <div class="agh-banner">
              ${aghIco ? `<img class="spell-ico aw" src="${aghIco}" alt="">` : ''}
              <div>
                <b>Aghanim's Scepter активен</b>
                <small>${br.aghanim || br.desc}</small>
              </div>
            </div>
          `;
        } else if (ptsFull) {
          bodyHtml = `
            <button type="button" class="agh-btn" id="bAwaken" ${pMe.gold < awCost ? 'disabled' : ''}>
              ${aghIco ? `<img class="spell-ico" src="${aghIco}" alt="">` : ''}
              <div class="agh-tx">
                <b>Aghanim's Scepter</b>
                <small>${br.aghanim || 'Супер-усиление башни'}</small>
              </div>
              <span class="agh-cost">${ICO.coin}${awCost}</span>
            </button>
          `;
        } else {
          bodyHtml = `
            <div class="sel-grid">
              ${br.stats.map((sd, idx) => {
                const lv = (selTower.stats && selTower.stats[idx]) || 1;
                const chk = C.canUpgradeStat(selTower, idx);
                const cost = C.statCost(selTower, idx);
                if (!chk.ok) {
                  return `
                    <button type="button" class="sel-up maxed" data-st="${idx}" disabled>
                      <span>${sd.label}</span>
                      <span class="up-c">Ур.${lv} · MAX</span>
                    </button>
                  `;
                }
                return `
                  <button type="button" class="sel-up" data-st="${idx}" ${pMe.gold < cost ? 'disabled' : ''}>
                    <span>${sd.label} ${sd.delta}</span>
                    <span class="up-c">Ур.${lv}/${R.MAX_STAT_LV} · ${ICO.coin}${cost}</span>
                  </button>
                `;
              }).join('')}
            </div>
          `;
        }

        controlsHtml = `
          <div class="sel-head">
            ${headImg}
            <div class="tx">
              <b>${br.name}${pillHtml}</b>
              <small>${br.desc}</small>
            </div>
            <button type="button" class="sel-sell ${confirmSell ? 'danger' : ''}" id="bSell">${confirmSell ? 'Точно?' : `+${refund}g`}</button>
            <button type="button" class="sel-x" id="bCloseSel" aria-label="Закрыть">×</button>
          </div>
          ${bodyHtml}
        `;
      }
      middle = `<div class="sel-bar">${controlsHtml}</div>`;
    } else {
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

    const nextDisabled = isFinalWait || g.waveTimer <= 0.5 || (g.mode === 'coop' && myPlayer === 1);
    const nextLbl = earlyBonus > 0 ? `Волна + (+${earlyBonus}g)` : 'Волна +';

    const actionsRow = `
      <div class="dock-actions">
        <button type="button" class="dact" id="bResetSel" aria-pressed="${!(selTower || selCell)}">${selTower || selCell ? 'Сброс' : 'Башни'}</button>
        <button type="button" class="dact" id="bNextNow" ${nextDisabled ? 'disabled' : ''}>${nextLbl}</button>
        ${thirdBtn}
      </div>
    `;

    el.innerHTML = waveStrip + middle + actionsRow;

    el.querySelectorAll('[data-brush]').forEach(btn => {
      btn.addEventListener('click', () => {
        const gi = selCell && selCell.gridIdx != null ? selCell.gridIdx : myPlayer;
        if (!selCell || C.towerAt(g, gi, selCell.col, selCell.row)) {
          toast('Сначала выбери клетку на поле');
          return;
        }
        sendAction({ act: 'build', gridIdx: gi, col: selCell.col, row: selCell.row, type: btn.dataset.brush });
      });
    });

    const closeBtn = $('bCloseSel');
    if (closeBtn) closeBtn.addEventListener('click', () => { selTowerId = null; selCell = null; sellConfirmId = null; renderPanel(false); });
    const resetSel = $('bResetSel');
    if (resetSel) resetSel.addEventListener('click', () => { selTowerId = null; selCell = null; sellConfirmId = null; renderPanel(false); });
    const upTier = $('bUpTier');
    if (upTier && selTower) upTier.addEventListener('click', () => sendAction({ act: 'upgrade', id: selTower.id }));
    el.querySelectorAll('[data-br]').forEach(btn => {
      btn.addEventListener('click', () => sendAction({ act: 'branch', id: selTower.id, branchId: btn.dataset.br }));
    });
    el.querySelectorAll('[data-st]').forEach(btn => {
      btn.addEventListener('click', () => sendAction({ act: 'stat', id: selTower.id, statIdx: Number(btn.dataset.st) }));
    });
    const awBtn = $('bAwaken');
    if (awBtn && selTower) awBtn.addEventListener('click', () => sendAction({ act: 'awaken', id: selTower.id }));
    const sellBtn = $('bSell');
    if (sellBtn && selTower) {
      sellBtn.addEventListener('click', () => {
        if (sellConfirmId !== selTower.id) {
          sellConfirmId = selTower.id;
          renderPanel(false);
          return;
        }
        sendAction({ act: 'sell', id: selTower.id });
      });
    }
    const shareBtn = $('bShare');
    if (shareBtn) shareBtn.addEventListener('click', () => sendAction({ act: 'share', amount: R.SHARE_AMOUNT }));
    const spdBtn = $('bSpeed');
    if (spdBtn) spdBtn.addEventListener('click', () => { speed = speed === 1 ? 2 : 1; renderPanel(false); });
    const nextBtn = $('bNextNow');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (g.mode === 'coop' && myPlayer === 1) { toast('Волну ускоряет хост'); return; }
        sendAction({ act: 'next_wave' });
      });
    }
  }

  // ---------- Модалки: Меню, Реликвии, Победа, Проигрыш ----------
  function showSheet(html) {
    EL.sheet.innerHTML = html;
    EL.ov.classList.add('on');
  }
  function closeSheet() {
    EL.ov.classList.remove('on');
  }

  function renderRelicTags(relicIds) {
    if (!relicIds || !relicIds.length) return '';
    return `<div class="relic-tags">${relicIds.map(id => {
      const r = B.RELIC_MAP[id];
      if (!r) return '';
      const ico = Render.spellThumb(r.id);
      return `<span class="relic-tag">${ico ? `<img src="${ico}" alt="">` : '✦ '}${r.short}</span>`;
    }).join('')}</div>`;
  }

  function showRelicDraft() {
    if (!g || !g.relicChoices || !g.relicChoices.length) return;
    const key = g.relicChoices.join(',');
    if (key === relicModalKey && EL.ov.classList.contains('on')) return;
    relicModalKey = key;
    showSheet(`
      <span class="rec-badge">Босс повержен!</span>
      <h2>Выбери артефакт</h2>
      <p class="lead">Действует до конца забега на все башни${g.mode === 'coop' ? ' обоих игроков' : ''}.</p>
      <div class="relic-list">
        ${g.relicChoices.map(id => {
          const r = B.RELIC_MAP[id];
          if (!r) return '';
          const ico = Render.spellThumb(r.id);
          return `
            <button type="button" class="relic-card" data-pick-relic="${r.id}">
              ${ico ? `<img class="rel-ico" src="${ico}" alt="">` : ''}
              <div class="rel-tx">
                <b>${r.name}</b>
                <small>${r.desc}</small>
              </div>
            </button>
          `;
        }).join('')}
      </div>
    `);
    EL.sheet.querySelectorAll('[data-pick-relic]').forEach(btn => {
      btn.addEventListener('click', () => sendAction({ act: 'pick_relic', relicId: btn.dataset.pickRelic }));
    });
  }

  function showActiveRelics() {
    if (!g || !g.relics || !g.relics.length) return;
    showSheet(`
      <h2>Артефакты забега</h2>
      <p class="lead">Собрано: ${g.relics.length} из 5 · Сложность: <b>${C.getDifficulty(g).name}</b></p>
      <div class="relic-list">
        ${g.relics.map(id => {
          const r = B.RELIC_MAP[id];
          if (!r) return '';
          const ico = Render.spellThumb(r.id);
          return `<div class="relic-card">${ico ? `<img class="rel-ico" src="${ico}" alt="">` : ''}<div class="rel-tx"><b>${r.name}</b><small>${r.desc}</small></div></div>`;
        }).join('')}
      </div>
      <div class="stack" style="margin-top:12px">
        <button type="button" class="go full" id="bRelClose">Продолжить</button>
      </div>
    `);
    $('bRelClose').addEventListener('click', () => closeSheet());
  }

  function syncMenuLimitUi(val, updateInput) {
    menuLimit = C.clampCreepLimit(val);
    const lead = $('mLimLead');
    if (lead) lead.textContent = menuLimit;
    if (updateInput) {
      const inp = $('mLimitInp');
      if (inp) inp.value = menuLimit;
    }
    EL.sheet.querySelectorAll('[data-ml]').forEach(btn => {
      btn.setAttribute('aria-pressed', Number(btn.dataset.ml) === menuLimit ? 'true' : 'false');
    });
  }

  function showMenu() {
    const dDef = B.DIFFICULTIES[menuDiff] || B.DIFFICULTIES.normal;
    const bestCircle = getBest('circle', 'solo', menuDiff);
    const bestEight = getBest('eight', 'solo', menuDiff);
    const fmtRec = r => r.won ? `★ В.${r.wave}` : `В.${r.wave}`;
    showSheet(`
      <h2>Зелёная Оборона</h2>
      <p class="lead">30 волн, 3 босса и реликвии. Не дай крипам пробить лимит <b id="mLimLead">${menuLimit}</b>!</p>
      <div style="font-size:12px;font-weight:700;margin-bottom:2px">Карта:</div>
      <div class="bstyles">
        <button type="button" data-mm="circle" aria-pressed="${menuMap === 'circle'}">Общий круг</button>
        <button type="button" data-mm="eight" aria-pressed="${menuMap === 'eight'}">Восьмёрка</button>
      </div>
      <div style="font-size:12px;font-weight:700;margin-top:6px">Сложность:</div>
      <div class="diff-grid">
        ${B.DIFFICULTY_ORDER.map(id => `<button type="button" data-md="${id}" aria-pressed="${menuDiff === id}">${B.DIFFICULTIES[id].short}</button>`).join('')}
      </div>
      <div class="diff-hint">${dDef.desc}</div>
      <div style="font-size:12px;font-weight:700;margin-top:4px;margin-bottom:2px">Лимит крипов (20–500):</div>
      <div class="limit-row">
        <div class="limit-presets">
          ${[40, 60, 80, 120].map(v => `<button type="button" data-ml="${v}" aria-pressed="${menuLimit === v}">${v}</button>`).join('')}
        </div>
        <input class="limit-inp" id="mLimitInp" type="number" inputmode="numeric" min="20" max="500" value="${menuLimit}" aria-label="Лимит крипов" />
      </div>
      <div class="stack">
        ${(g && !g.over && (g.wave > 0 || MP.isConnected())) ? '<button type="button" class="btn alt full" id="mResume">Вернуться в игру</button>' : ''}
        <button type="button" class="go full" id="mSolo">Соло (${B.MAPS[menuMap].short} · ${dDef.short})</button>
        <button type="button" class="btn full" id="mHost">Играть с другом (создать код)</button>
        <div class="row-gap">
          <input class="code-inp" id="mJoinInp" type="text" inputmode="numeric" maxlength="4" placeholder="Код друга" />
          <button type="button" class="btn alt" id="mJoin">Войти</button>
        </div>
      </div>
      <p style="font-size:12px;color:var(--soft);margin:10px 0 0;text-align:center">
        Рекорды (${dDef.short}): Круг ${fmtRec(bestCircle)} · 8-ка ${fmtRec(bestEight)}
      </p>
    `);
    const resBtn = $('mResume');
    if (resBtn) resBtn.addEventListener('click', () => closeSheet());
    EL.sheet.querySelectorAll('[data-mm]').forEach(b => {
      b.addEventListener('click', () => { menuMap = b.dataset.mm; showMenu(); });
    });
    EL.sheet.querySelectorAll('[data-md]').forEach(b => {
      b.addEventListener('click', () => { menuDiff = b.dataset.md; showMenu(); });
    });
    EL.sheet.querySelectorAll('[data-ml]').forEach(b => {
      b.addEventListener('click', () => syncMenuLimitUi(b.dataset.ml, true));
    });
    const limInp = $('mLimitInp');
    if (limInp) {
      limInp.addEventListener('input', () => {
        const raw = Number(limInp.value);
        if (Number.isFinite(raw) && raw >= 20 && raw <= 500) syncMenuLimitUi(raw, false);
      });
      limInp.addEventListener('change', () => syncMenuLimitUi(limInp.value, true));
      limInp.addEventListener('blur', () => syncMenuLimitUi(limInp.value, true));
    }
    const readChosenLimit = () => {
      const inp = $('mLimitInp');
      const v = inp ? C.clampCreepLimit(inp.value) : menuLimit;
      menuLimit = v;
      return v;
    };
    $('mSolo').addEventListener('click', () => {
      const lim = readChosenLimit();
      MP.leave();
      startNewGame('solo', menuMap, 0, Math.floor(Math.random() * 900000) + 1, lim, menuDiff);
      closeSheet();
    });
    $('mHost').addEventListener('click', () => {
      const lim = readChosenLimit();
      hostingCode = MP.hostRoom(menuMap, null, lim, menuDiff);
      showHostWaiting(hostingCode, menuMap, lim, menuDiff);
    });
    $('mJoin').addEventListener('click', () => {
      const code = ($('mJoinInp').value || '').replace(/\D/g, '').slice(0, 4);
      if (code.length !== 4) { toast('Введи 4 цифры кода', true); return; }
      showJoining(code);
      MP.joinRoom(code);
    });
  }

  function updateNetDiag(text, ver) {
    const label = `${ver || MP.getNetVer()} · ${text || 'ожидание…'}`;
    const hd = $('hDiag');
    if (hd) {
      hd.textContent = label;
      hd.style.color = MP.isPeerReady() ? '#2f6e1e' : '#8a5a18';
    }
    const jd = $('jDiag');
    if (jd) jd.textContent = label;
  }

  function showHostWaiting(code, mapId, limit, diffId) {
    const lim = C.clampCreepLimit(limit != null ? limit : menuLimit);
    const dDef = B.DIFFICULTIES[diffId || menuDiff] || B.DIFFICULTIES.normal;
    const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    const ready = MP.isPeerReady();
    const diagText = `${MP.getNetVer()} · ${MP.getDiag() || (ready ? 'Комната в сети — ждём друга' : 'Подключаем комнату к серверу…')}`;
    showSheet(`
      <h2>Комната создана</h2>
      <p class="lead">Карта: <b>${B.MAPS[mapId].name}</b> · <b>${dDef.name}</b> · Лимит: <b>${lim}</b>. Можно смело свернуть браузер и скинуть код в WhatsApp — комната сохранится!</p>
      <div class="code-box">
        <div style="font-size:12px;color:var(--soft)">4 цифры для подключения</div>
        <div class="code-big">${code}</div>
        <div id="hDiag" style="font-size:12px;font-weight:700;margin:2px 0 6px;color:${ready ? '#2f6e1e' : '#8a5a18'}">${diagText}</div>
        <div class="stack" style="margin-top:4px">
          ${canShare ? '<button type="button" class="go full" id="hShareNative">Отправить другу (WhatsApp / др.)</button>' : ''}
          <div class="row-gap">
            <button type="button" class="btn full" id="hCopyCode">Скопировать код</button>
            <button type="button" class="btn alt full" id="hCopyLink">Ссылку</button>
          </div>
        </div>
      </div>
      <div class="row-gap">
        <button type="button" class="btn alt full" id="hRefresh">Обновить связь</button>
        <button type="button" class="btn alt full" id="hCancel">Отмена</button>
      </div>
    `);
    const shareNative = $('hShareNative');
    if (shareNative) {
      shareNative.addEventListener('click', () => {
        const url = MP.shareUrl(code);
        navigator.share({
          title: 'Зелёная Оборона — кооп',
          text: `Заходи в комнату ${code}!`,
          url,
        }).catch(() => {});
      });
    }
    $('hCopyCode').addEventListener('click', () => {
      if (navigator.clipboard) navigator.clipboard.writeText(code).catch(() => {});
      toast(`Код ${code} скопирован`);
    });
    $('hCopyLink').addEventListener('click', () => {
      const url = MP.shareUrl(code);
      if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
      toast('Ссылка скопирована');
    });
    $('hRefresh').addEventListener('click', () => { MP.revive(true); toast('Обновляем связь комнаты…'); });
    $('hCancel').addEventListener('click', () => { MP.leave(); showMenu(); });
  }

  function showJoining(code) {
    const diagText = `${MP.getNetVer()} · ${MP.getDiag() || 'Шаг 1/3: подключение к серверу…'}`;
    showSheet(`
      <h2>Подключение...</h2>
      <p class="lead" id="jLead">Ищем комнату <b>${code}</b>. Если друг сейчас отправляет код в мессенджере — просто подожди, игра начнётся автоматически, как только он вернётся в браузер.</p>
      <div id="jDiag" style="font-size:12px;font-weight:700;color:var(--soft);text-align:center;margin:-4px 0 10px;padding:6px 8px;border-radius:8px;background:rgba(42,29,18,.07)">${diagText}</div>
      <div class="stack">
        <button type="button" class="go full" id="jRetry">Попробовать сейчас</button>
        <button type="button" class="btn alt full" id="jCancel">Отмена</button>
      </div>
    `);
    $('jRetry').addEventListener('click', () => { MP.revive(true); toast('Ищем комнату ' + code + '…'); });
    $('jCancel').addEventListener('click', () => { MP.leave(); showMenu(); });
  }

  function showEndModal() {
    if (overShown) return;
    overShown = true;
    const lim = g.creepLimit || R.CREEP_LIMIT;
    const isWin = g.overReason === 'victory';
    const dDef = C.getDifficulty(g);
    const rec = saveBest(g.mapId, g.mode, g.difficulty, g.wave, g.time, isWin);
    const canAct = g.mode === 'solo' || myPlayer === 0;
    showSheet(`
      ${isWin ? '<span class="rec-badge win">Кампания пройдена!</span>' : (rec.isNew ? '<span class="rec-badge">Новый рекорд!</span>' : '')}
      <h2>${isWin ? 'Победа! 30/30' : 'Лимит пробит!'}</h2>
      <p class="lead">${isWin
        ? `Древний Титан повержен на сложности «${dDef.name}»! Можно завершить или пойти в Овертайм на рекорд.`
        : `Крипы заполнили карту (${lim}) · Сложность: ${dDef.name}.`}</p>
      <div class="stack">
        <div class="stat-card"><span>Волна</span><b>${g.overtime ? `Овертайм ${g.wave}` : `${g.wave} / ${R.MAX_CAMPAIGN_WAVE}`}</b></div>
        <div class="stat-card"><span>Время</span><b>${fmtTime(g.time)}</b></div>
        <div class="stat-card"><span>Убийств (Ты)</span><b>${g.players[myPlayer].kills}</b></div>
        ${g.mode === 'coop' ? `<div class="stat-card"><span>Убийств (Друг)</span><b>${g.players[1 - myPlayer].kills}</b></div>` : ''}
        <div class="stat-card"><span>Лучший (${dDef.short})</span><b>${rec.best.won ? '★ ' : ''}Волна ${rec.best.wave} · ${fmtTime(rec.best.time)}</b></div>
      </div>
      ${renderRelicTags(g.relics)}
      <div class="stack" style="margin-top:12px">
        ${isWin && canAct ? '<button type="button" class="go full" id="goOvertime">Овертайм (волна 31+)</button>' : ''}
        ${canAct ? `<button type="button" class="${isWin ? 'btn' : 'go'} full" id="goAgain">Сыграть ещё</button>` : '<p class="lead" style="text-align:center;margin:0">Ожидаем решения хоста...</p>'}
        <button type="button" class="btn alt full" id="goMenu">В меню</button>
      </div>
    `);
    const otBtn = $('goOvertime');
    if (otBtn) {
      otBtn.addEventListener('click', () => sendAction({ act: 'overtime' }));
    }
    const again = $('goAgain');
    if (again) {
      again.addEventListener('click', () => {
        const seed = Math.floor(Math.random() * 900000) + 1;
        if (g.mode === 'coop') MP.sendRestart(g.mapId, seed, lim, g.difficulty);
        startNewGame(g.mode, g.mapId, myPlayer, seed, lim, g.difficulty);
        closeSheet();
      });
    }
    $('goMenu').addEventListener('click', () => { MP.leave(); setNetBanner(''); showMenu(); });
  }

  function startNewGame(mode, mapId, playerIdx, seed, creepLimit, difficulty) {
    myPlayer = playerIdx;
    selCell = null;
    selTowerId = null;
    sellConfirmId = null;
    overShown = false;
    relicModalKey = '';
    coopPaused = false;
    setNetBanner('');
    speed = 1;
    lastSentEvId = 0;
    hudCache = {};
    lastPanelKey = '';
    lastCountdownSec = -1;
    lastEarlyBonus = -1;
    Render.clearVfx();
    g = C.newGame({ mode, mapId, seed, creepLimit, difficulty: difficulty || menuDiff });
    renderHUD();
    renderPanel(true);
  }

  // ---------- Ввод по полю ----------
  EL.cv.addEventListener('pointerdown', e => {
    if (!g || g.over || (g.relicChoices && g.relicChoices.length)) return;
    if (typeof SFX !== 'undefined') SFX.unlock();
    const rect = EL.cv.getBoundingClientRect();
    const cell = Render.screenToCell(e.clientX - rect.left, e.clientY - rect.top, g.mapId, myPlayer, g.mode);
    if (!cell) {
      selTowerId = null;
      selCell = null;
      sellConfirmId = null;
      renderPanel(false);
      return;
    }
    const tw = C.towerAt(g, cell.gridIdx, cell.col, cell.row);
    if (tw) {
      selTowerId = tw.id;
      selCell = cell;
      sellConfirmId = null;
      renderPanel(false);
    } else {
      selTowerId = null;
      selCell = cell;
      sellConfirmId = null;
      renderPanel(false);
    }
  });

  // ---------- Шапка ----------
  function syncMute() {
    const btn = EL.bMute;
    const muted = typeof SFX !== 'undefined' && SFX.isMuted();
    btn.innerHTML = muted ? ICO.sndOff : ICO.sndOn;
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }
  EL.bMute.addEventListener('click', () => {
    if (typeof SFX !== 'undefined') { SFX.unlock(); SFX.toggleMute(); }
    syncMute();
  });
  EL.bMenu.addEventListener('click', () => showMenu());
  if (EL.hRelics) EL.hRelics.addEventListener('click', () => showActiveRelics());

  // ---------- Инициализация PeerJS ----------
  MP.init({
    onHostReady(code, mapId, limit, diffId) { showHostWaiting(code, mapId, limit, diffId); },
    onStart(cfg) {
      closeSheet();
      startNewGame('coop', cfg.mapId, cfg.role === 'guest' ? 1 : 0, cfg.seed, cfg.creepLimit, cfg.difficulty);
      toast(`Напарник в игре! ${B.MAPS[cfg.mapId].name}`);
    },
    getResumeSnap() {
      if (!g) return null;
      lastSentEvId = g.evSeq || 0;
      return C.exportSnapshot(g, null);
    },
    onResume(cfg) {
      closeSheet();
      if (!g || g.mode !== 'coop' || myPlayer !== 1 || !cfg.wasInMatch) {
        startNewGame('coop', cfg.mapId, 1, cfg.seed, cfg.creepLimit, cfg.difficulty);
      }
      coopPaused = false;
      setNetBanner('');
      if (cfg.snap) {
        C.applySnapshot(g, cfg.snap);
        if (g.over) showEndModal();
        else if (g.relicChoices && g.relicChoices.length) showRelicDraft();
      }
      renderHUD();
      renderPanel(true);
      toast(`Связь восстановлена! Волна ${g.wave || 1}`);
    },
    onGuestCmd(act) {
      if (!g || g.mode !== 'coop' || myPlayer !== 0) return;
      const res = C.applyAction(g, 1, act);
      if (res.ok && act.act === 'share') toast(`Друг прислал +${res.amount}g!`);
      if (res.ok && act.act === 'pick_relic') {
        const rel = B.RELIC_MAP[res.relicId];
        relicModalKey = '';
        closeSheet();
        if (rel) toast(`Напарник выбрал: ${rel.name}`);
      }
      if (res.ok) sendHostSnap();
      renderHUD();
      renderPanel(true);
    },
    onSnap(snap) {
      if (!g || myPlayer !== 1) return;
      if (coopPaused || netBannerMode) {
        coopPaused = false;
        setNetBanner('');
      }
      const wasOver = g.over;
      const hadChoices = !!(g.relicChoices && g.relicChoices.length);
      C.applySnapshot(g, snap);
      if (wasOver && !g.over && g.overtime) {
        overShown = false;
        closeSheet();
        toast('Хост запустил Овертайм!');
      } else if (g.over) {
        showEndModal();
      } else if (g.relicChoices && g.relicChoices.length) {
        showRelicDraft();
      } else if (hadChoices && !g.relicChoices) {
        relicModalKey = '';
        closeSheet();
      }
    },
    onRestart(mapId, seed, limit, diffId) {
      closeSheet();
      startNewGame('coop', mapId, 1, seed, limit, diffId);
    },
    onStatus(st) {
      if (st === 'connected' || st === 'reconnected') {
        coopPaused = false;
        setNetBanner('');
        if (st === 'reconnected') toast('Напарник вернулся в игру!');
      } else if (st === 'disconnected') {
        if (g && g.mode === 'coop' && !g.over && MP.isMatchStarted()) {
          if (myPlayer === 0) {
            coopPaused = true;
            setNetBanner('host_wait');
            toast('Напарник отошёл — игра на паузе', false, 2400);
          } else {
            coopPaused = true;
            setNetBanner('guest_reconn');
            toast('Связь прервалась — переподключаемся…', true, 2600);
          }
        }
      } else if (st === 'connecting') {
        const jl = $('jLead');
        if (jl) jl.innerHTML = `Сервер найден — подключаемся к комнате <b>${MP.getCode() || ''}</b>…`;
      } else if (st === 'waiting') {
        const jl = $('jLead');
        if (jl) jl.innerHTML = `Ждём хоста в комнате <b>${MP.getCode() || ''}</b>… Если друг сейчас в мессенджере, игра начнётся сразу после его возврата в браузер.`;
      }
    },
    onDiag(text, ver) {
      updateNetDiag(text, ver);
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

    if (g && !g.over && !coopPaused && !EL.ov.classList.contains('on')) {
      const simDt = dt * (g.mode === 'solo' ? speed : 1);
      if (g.mode === 'solo' || myPlayer === 0) {
        C.step(g, simDt);
        if (g.over) {
          sendHostSnap();
          showEndModal();
        } else if (g.relicChoices && g.relicChoices.length) {
          sendHostSnap();
          showRelicDraft();
        } else if (g.mode === 'coop') {
          snapAcc += dt;
          const snapStep = MP.getTransport && MP.getTransport() === 'relay' ? 0.10 : 0.07;
          if (snapAcc >= snapStep) {
            snapAcc = 0;
            sendHostSnap();
          }
        }
      } else {
        C.predictGuest(g, dt);
      }

      panelSyncAcc += dt;
      if (panelSyncAcc >= 0.12) {
        panelSyncAcc = 0;
        renderPanel(false);
      }
    }

    if (g) {
      Render.draw(g, { myPlayer, selCell, selTowerId }, dt, playSfx);
      renderHUD();
    }
    requestAnimationFrame(loop);
  }

  // ---------- Старт ----------
  Render.init(EL.cv, () => { if (g) renderPanel(false); });
  syncMute();
  startNewGame('solo', 'circle', 0, 12345, menuLimit, menuDiff);

  const hashMatch = location.hash.match(/^#r-(\d{4})$/);
  if (hashMatch) {
    showJoining(hashMatch[1]);
    MP.joinRoom(hashMatch[1]);
  } else {
    showMenu();
  }

  requestAnimationFrame(loop);
})();
