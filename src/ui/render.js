// Отрисовка линий WC3 Legion TD:
// - На фазе подготовки камера крупно приближает сетку 8×10 (44–64 px на клетку даже на телефоне).
// - В бою (или в режиме «Оба») плавно показывает полное поле 8×16 и обе параллельные линии рядом.
// - Поддерживает призрак бойца в режиме «кисти» и подсветку дальности / ауры.
const Render = (function () {
  'use strict';
  const C = Core;
  const G = C.GRID;

  const ICONS = typeof WC3_ICONS !== 'undefined' ? WC3_ICONS : null;
  let atlasImg = null;
  let atlasReady = false;
  if (ICONS && ICONS.src && typeof Image !== 'undefined') {
    atlasImg = new Image();
    atlasImg.onload = () => { atlasReady = true; };
    atlasImg.src = ICONS.src;
  }

  if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
  }

  let cv = null;
  let cx = null;
  let getState = () => ({ g: null, view: 'mine', sel: null, brushId: null, hoverCell: null, autoSwitched: false });
  const camY = [0, 0];
  let camWave = -1;
  let camLastNow = 0;

  function init(canvas, stateFn) {
    cv = canvas;
    cx = cv.getContext('2d');
    if (typeof stateFn === 'function') getState = stateFn;
  }

  function resize() {
    if (!cv) return { W: 0, H: 0, dpr: 1 };
    const W = cv.clientWidth || 320;
    const H = cv.clientHeight || 480;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rw = Math.round(W * dpr);
    const rh = Math.round(H * dpr);
    if (cv.width !== rw || cv.height !== rh) {
      cv.width = rw;
      cv.height = rh;
    }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { W, H, dpr };
  }

  // Единое преобразование мировых координат в экранные с учётом обрезки камеры (vy0)
  const sx = (R, wx) => R.x + wx * R.scale;
  const sy = (R, wy) => R.y + (wy - R.vy0) * R.scale;

  function computeBattleTargetVy0(ar, visH, curVy0) {
    const maxVy0 = Math.max(0, G.height - visH);
    if (maxVy0 <= 1) return 0;
    if (!ar) return Math.min(maxVy0, Math.max(0, G.buildY0 - 52));
    if (ar.done) return Math.max(0, Math.min(maxVy0, curVy0));

    let eCount = 0;
    let eSum = 0;
    let leadE = -Infinity;
    let dCount = 0;
    let dSum = 0;
    let minD = Infinity;
    for (const u of ar.units) {
      if (!u.alive) continue;
      if (u.team === 1) {
        eCount++;
        eSum += u.y;
        if (u.y > leadE) leadE = u.y;
      } else if (u.team === 0 && u.kind === 'fighter') {
        dCount++;
        dSum += u.y;
        if (u.y < minD) minD = u.y;
      }
    }

    if (eCount === 0) return Math.min(maxVy0, Math.max(0, G.buildY0 - 140));
    const avgE = eSum / eCount;
    let target;
    if (dCount === 0 || leadE >= G.kingEngageY - 80) {
      const focusY = Math.max(avgE, (leadE + G.kingY) * 0.55);
      target = Math.max(focusY - visH * 0.48, G.kingY + 110 - visH);
    } else {
      const avgD = dSum / dCount;
      const focusY = avgE * 0.5 + avgD * 0.35 + Math.min(leadE, minD + 220) * 0.15;
      target = focusY - visH * 0.48;
    }
    return Math.max(0, Math.min(maxVy0, target));
  }

  function updateBattleCamera(st, dt, W, H) {
    if (!st || !st.g || st.g.phase !== 'day') {
      camWave = -1;
      return;
    }
    const minVisH = 1150;
    const scale = Math.max(0.08, Math.min((W - 18) / G.width, (H - 10) / minVisH));
    const visH = Math.min(G.height, (H - 10) / scale);
    const maxVy0 = Math.max(0, G.height - visH);
    if (camWave !== st.g.wave) {
      camWave = st.g.wave;
      const initVy = Math.min(maxVy0, Math.max(0, G.buildY0 - 52));
      camY[0] = initVy;
      camY[1] = initVy;
    }
    const k = 1 - Math.exp(-5.5 * Math.max(0, dt));
    for (const si of [0, 1]) {
      const target = computeBattleTargetVy0(st.g.sides[si] && st.g.sides[si].arena, visH, camY[si]);
      camY[si] = Math.max(0, Math.min(maxVy0, camY[si] + (target - camY[si]) * k));
    }
  }

  // Геометрия 1 или 2 линий. На подготовке и в одиночном бою камера держит крупный масштаб одной линии.
  function rects(st) {
    const s = st || getState();
    const g = s.g;
    if (!cv || !g) return [];
    const W = cv.clientWidth || 320;
    const H = cv.clientHeight || 480;

    const isZoomedPrep = g.phase === 'morning' && s.view !== 'both';
    if (isZoomedPrep) {
      const vy0 = G.buildY0 - 52; // 332
      const vy1 = G.buildY0 + G.buildRows * G.cell + 44; // 1708
      const vw = G.width; // 1024
      const vh = vy1 - vy0; // 1376
      const scale = Math.max(0.08, Math.min((W - 18) / vw, (H - 12) / vh));
      const lw = vw * scale;
      const lh = vh * scale;
      return [{
        si: s.view === 'rival' ? 1 : 0,
        scale,
        x: (W - lw) / 2,
        y: (H - lh) / 2,
        w: lw,
        h: lh,
        vy0,
        vh,
        cell: G.cell * scale,
        zoomed: true,
        battleFollow: false,
      }];
    }

    const isBattleFollow = g.phase === 'day' && s.view !== 'both';
    if (isBattleFollow) {
      const minVisH = 1150;
      const scale = Math.max(0.08, Math.min((W - 18) / G.width, (H - 10) / minVisH));
      const visH = Math.min(G.height, (H - 10) / scale);
      const maxVy0 = Math.max(0, G.height - visH);
      const si = s.view === 'rival' ? 1 : 0;
      const initVy = Math.min(maxVy0, Math.max(0, G.buildY0 - 52));
      const vy0 = Math.max(0, Math.min(maxVy0, camWave === g.wave ? camY[si] : initVy));
      const lw = G.width * scale;
      const lh = visH * scale;
      return [{
        si,
        scale,
        x: (W - lw) / 2,
        y: (H - lh) / 2,
        w: lw,
        h: lh,
        vy0,
        vh: visH,
        cell: G.cell * scale,
        zoomed: false,
        battleFollow: true,
      }];
    }

    const padX = 8;
    const padY = 16;
    const gap = 12;
    const show = s.view === 'both' ? [0, 1] : s.view === 'rival' ? [1] : [0];
    const n = show.length;
    const availW = (W - padX * 2 - gap * (n - 1)) / n;
    const availH = H - padY * 2;
    const scale = Math.max(0.08, Math.min(availW / G.width, availH / G.height));
    const lw = G.width * scale;
    const lh = G.height * scale;
    const totalW = lw * n + gap * (n - 1);
    const x0 = (W - totalW) / 2;
    const y0 = (H - lh) / 2 + 5;
    return show.map((si, idx) => ({
      si,
      scale,
      x: x0 + idx * (lw + gap),
      y: y0,
      w: lw,
      h: lh,
      vy0: 0,
      vh: G.height,
      cell: G.cell * scale,
      zoomed: false,
      battleFollow: false,
    }));
  }

  function tapCell(R, px, py) {
    const wx = (px - R.x) / R.scale;
    const wy = (py - R.y) / R.scale + R.vy0;
    if (wx < 0 || wx >= G.width) return null;
    if (wy < G.buildY0 || wy >= G.buildY0 + G.buildRows * G.cell) return null;
    const col = Math.floor(wx / G.cell);
    const row = Math.floor((wy - G.buildY0) / G.cell);
    if (col < 0 || col >= G.cols || row < 0 || row >= G.buildRows) return null;
    return { col, row };
  }

  const RACE_COLORS = {
    mech:       '#4d82b8',
    beast:      '#a86832',
    shadow:     '#68438f',
    nature:     '#3a8c45',
    element:    '#2b8ca8',
    ghost:      '#5b7382',
    demi_human: '#a67b46',
    marine:     '#227d91',
    arctic:     '#4a9bc7',
    elf:        '#38967c',
    goblin:     '#a87c20',
    paladin:    '#c9a238',
    orc:        '#a63f2e',
    undead:     '#5e4b70',
  };

  function unitRole(sk, typeId) {
    if (sk && sk.mine) return 'mine';
    if (sk && (sk.singleHeal || sk.aoeHeal || sk.chainHeal)) return 'heal';
    if (sk && (sk.summon || sk.mirage)) return 'summon';
    if ((sk && sk.aura) || typeId === 'h04V') return 'aura';
    return null;
  }

  function unitFillColor(typeId, team, kind, atkType, raceId) {
    if (kind === 'king') return '#d4a017';
    if (kind === 'summon') return '#5d9aa6';
    if (team === 0) {
      if (typeId === 'h00M' || typeId === 'h00T') return '#4d82b8'; // новобранец/ветеран
      if (typeId === 'h00O' || typeId === 'h00X') return '#2f966e'; // стрелок/зевс
      if (typeId === 'h00Y' || typeId === 'h11Y') return '#c95628'; // пиро/разрушитель
      if (typeId === 'h00P' || typeId === 'h00Z') return '#c99b26'; // капитан/адмирал
      if (typeId === 'h00N' || typeId === 'h00U') return '#6675bd'; // шторм/левиафан
      if (typeId === 'h00Q' || typeId === 'h00W') return '#5c6e7f'; // киборг/крогот
      if (typeId === 'h00S' || typeId === 'h00V') return '#8c4440'; // неотанк/машина
      if (raceId && RACE_COLORS[raceId]) return RACE_COLORS[raceId];
      return (C.ATTACK[atkType] && C.ATTACK[atkType].color) || '#4b7eb3';
    }
    if (kind === 'merc') return '#b36b19';
    return (C.ATTACK[atkType] && C.ATTACK[atkType].color) || '#b83c32';
  }

  function unitBadge(entity, size, isMerc) {
    const s = size || 30;
    const st = entity.stats || {};
    const atkCol = (C.ATTACK[st.attackType] && C.ATTACK[st.attackType].color) || '#888';
    const armCol = (C.ARMOR[st.armorType] && C.ARMOR[st.armorType].color) || '#666';
    const iconKey = entity.id || entity.unitId;
    const idx = ICONS && ICONS.map && iconKey != null ? ICONS.map[iconKey] : undefined;
    if (idx != null) {
      const cols = ICONS.cols;
      const rows = ICONS.rows;
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const px = cols > 1 ? (col / (cols - 1)) * 100 : 0;
      const py = rows > 1 ? (row / (rows - 1)) * 100 : 0;
      return `<span class="ubadge-img${isMerc ? ' merc' : ''}" style="width:${s}px;height:${s}px;border-color:${isMerc ? '#d49a17' : armCol}">` +
        `<i style="background-image:url(${ICONS.src});background-size:${cols * 100}% ${rows * 100}%;background-position:${px}% ${py}%"></i>` +
        `<em style="background:${atkCol}"></em></span>`;
    }
    const fill = isMerc ? '#9c5b14' : unitFillColor(entity.id, 0, 'fighter', st.attackType, entity.raceId);
    const role = unitRole(entity.skill, entity.id);
    const glyphSvg = role === 'heal'
      ? `<text x="12" y="16.2" text-anchor="middle" font-size="14" font-weight="700" fill="#e8ffe6" font-family="system-ui,sans-serif">+</text>`
      : role === 'summon'
        ? `<text x="12" y="16" text-anchor="middle" font-size="11.5" font-weight="700" fill="#f7e6ff" font-family="system-ui,sans-serif">✦</text>`
        : role === 'mine'
          ? `<text x="12" y="16" text-anchor="middle" font-size="11.5" font-weight="700" fill="#ffe6a8" font-family="system-ui,sans-serif">✹</text>`
          : role === 'aura'
            ? `<text x="12" y="16" text-anchor="middle" font-size="11" font-weight="700" fill="#fff7e2" font-family="system-ui,sans-serif">★</text>`
            : st.isFlying
              ? `<path d="M12 6.5l5.5 9-5.5-2.5-5.5 2.5z" fill="#fff7e2" fill-opacity=".92"/>`
              : st.range > 200
                ? `<circle cx="12" cy="12" r="4.2" fill="none" stroke="#fff7e2" stroke-width="2"/><circle cx="12" cy="12" r="1.6" fill="#fff7e2"/>`
                : `<path d="M12 6l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4V8l5-2z" fill="#fff7e2" fill-opacity=".92"/>`;
    return `<svg class="ubadge" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true">` +
      `<circle cx="12" cy="12" r="10.5" fill="${fill}" stroke="${armCol}" stroke-width="2.4"/>` +
      `<circle cx="19" cy="5" r="3.4" fill="${atkCol}" stroke="#1f1710" stroke-width="1"/>` +
      glyphSvg + `</svg>`;
  }

  function drawRangeAndAura(R, f, cxu, cyu, sc, isGhost) {
    const rng = (f.stats.range > 200 ? f.stats.range : (f.stats.range <= 128 ? f.radius + 36 : f.radius + 78)) * sc;
    cx.save();
    cx.beginPath();
    cx.arc(cxu, cyu, rng, 0, Math.PI * 2);
    cx.fillStyle = isGhost ? 'rgba(130, 230, 140, 0.08)' : 'rgba(255, 240, 190, 0.07)';
    cx.fill();
    cx.strokeStyle = isGhost ? 'rgba(155, 245, 165, 0.6)' : 'rgba(255, 232, 160, 0.62)';
    cx.lineWidth = 1.4;
    cx.setLineDash([4, 4]);
    cx.stroke();

    if (f.skill && f.skill.aura) {
      const ar = (f.skill.aura.r || 450) * sc;
      cx.beginPath();
      cx.arc(cxu, cyu, ar, 0, Math.PI * 2);
      cx.fillStyle = 'rgba(240, 195, 50, 0.08)';
      cx.fill();
      cx.strokeStyle = 'rgba(245, 200, 66, 0.72)';
      cx.lineWidth = 1.6;
      cx.setLineDash([6, 4]);
      cx.stroke();
    }
    cx.restore();
  }

  function drawLaneBackground(R, g, sideIdx, st) {
    const sc = R.scale;
    const isMine = sideIdx === 0;
    const x = R.x;
    const y = R.y;
    const w = R.w;
    const h = R.h;
    const wallW = Math.max(5, Math.min(14, 18 * sc));

    // Тень под линией
    cx.save();
    cx.fillStyle = 'rgba(0,0,0,0.44)';
    cx.beginPath();
    cx.roundRect(x - wallW + 2, y + 3, w + wallW * 2, h + 4, 8);
    cx.fill();
    cx.restore();

    // Внутреннее содержимое линии клипуется по [x, y, w, h], чтобы при движении камеры ничего не выходило за рамку
    cx.save();
    cx.beginPath();
    cx.rect(x, y, w, h);
    cx.clip();

    // Базовое поле (тёплый мох/луг)
    const bg = cx.createLinearGradient(x, y, x, y + h);
    bg.addColorStop(0, '#5a6345');
    bg.addColorStop(0.14, '#67894a');
    bg.addColorStop(0.86, '#5a7a40');
    bg.addColorStop(1, '#4f5246');
    cx.fillStyle = bg;
    cx.fillRect(x, y, w, h);

    // Строительная сетка 8×10
    const gy0 = sy(R, G.buildY0);
    const gh = G.buildRows * G.cell * sc;
    const cs = R.cell;

    // Зона спавна (север) в мировых координатах
    const spawnTopY = sy(R, 0);
    const spawnH = Math.max(0, gy0 - spawnTopY);
    if (spawnH > 0) {
      cx.fillStyle = R.si === 1 && R.zoomed ? 'rgba(130, 38, 30, 0.42)' : 'rgba(130, 38, 30, 0.28)';
      cx.fillRect(x, spawnTopY, w, spawnH);
      cx.save();
      cx.font = `700 ${Math.max(9.5, Math.min(12, Math.round(spawnH * 0.48)))}px Rubik,system-ui,sans-serif`;
      cx.textAlign = 'center';
      cx.textBaseline = 'middle';
      if (R.zoomed) {
        const visTop = Math.max(spawnTopY, y);
        const visBot = Math.min(gy0, y + h);
        const visH = Math.max(0, visBot - visTop);
        if (visH > 10) {
          cx.fillStyle = R.si === 1 ? '#ffc9bd' : 'rgba(255, 232, 198, 0.85)';
          cx.fillText(
            R.si === 1 ? 'ПОЛЕ СОПЕРНИКА (снимок прошлой волны)' : '↓ ВОЛНА ИДЁТ СВЕРХУ ↓',
            x + w / 2,
            visTop + visH / 2
          );
        }
      } else {
        cx.strokeStyle = 'rgba(255, 224, 184, 0.34)';
        cx.lineWidth = Math.max(1.2, 5 * sc);
        cx.lineCap = 'round';
        cx.lineJoin = 'round';
        for (const fx of [0.25, 0.5, 0.75]) {
          const ax = x + w * fx;
          const ay = spawnTopY + spawnH * 0.55;
          const ar = Math.max(4, 24 * sc);
          cx.beginPath();
          cx.moveTo(ax - ar, ay - ar * 0.45);
          cx.lineTo(ax, ay + ar * 0.45);
          cx.lineTo(ax + ar, ay - ar * 0.45);
          cx.stroke();
        }
      }
      cx.restore();
    }

    // Клетки 8×10
    for (let r = 0; r < G.buildRows; r++) {
      const isFront = r < 3;
      for (let c = 0; c < G.cols; c++) {
        const light = (r + c) % 2 === 0;
        const isWallCol = c === 0 || c === G.cols - 1;
        if (g.phase === 'morning' && isMine) {
          if (isFront && isWallCol) cx.fillStyle = light ? 'rgba(248, 228, 152, 0.22)' : 'rgba(220, 198, 120, 0.14)';
          else if (isFront) cx.fillStyle = light ? 'rgba(235, 246, 188, 0.17)' : 'rgba(42, 66, 26, 0.11)';
          else cx.fillStyle = light ? 'rgba(235, 246, 188, 0.12)' : 'rgba(36, 56, 22, 0.10)';
        } else {
          cx.fillStyle = light ? 'rgba(220, 236, 170, 0.06)' : 'rgba(30, 48, 20, 0.07)';
        }
        cx.fillRect(x + c * cs, gy0 + r * cs, cs, cs);
      }
    }

    // Линии сетки
    cx.strokeStyle = g.phase === 'morning' && isMine ? 'rgba(244, 232, 192, 0.28)' : 'rgba(20, 32, 12, 0.18)';
    cx.lineWidth = Math.max(0.6, R.zoomed ? 1 : 1.5 * sc);
    for (let c = 1; c < G.cols; c++) {
      cx.beginPath(); cx.moveTo(x + c * cs, gy0); cx.lineTo(x + c * cs, gy0 + gh); cx.stroke();
    }
    for (let r = 0; r <= G.buildRows; r++) {
      cx.beginPath(); cx.moveTo(x, gy0 + r * cs); cx.lineTo(x + w, gy0 + r * cs); cx.stroke();
    }

    // Тонкий вертикальный разделитель по центру (помогает строить симметрию и сплит)
    if (R.zoomed) {
      cx.save();
      cx.strokeStyle = 'rgba(255, 244, 200, 0.34)';
      cx.lineWidth = 1.4;
      cx.setLineDash([4, 4]);
      cx.beginPath(); cx.moveTo(x + 4 * cs, gy0); cx.lineTo(x + 4 * cs, gy0 + gh); cx.stroke();
      cx.restore();
    }

    // Золотая черта передней линии (ряд 0)
    cx.strokeStyle = 'rgba(244, 197, 83, 0.52)';
    cx.lineWidth = Math.max(1.5, 3 * sc);
    cx.beginPath(); cx.moveTo(x, gy0); cx.lineTo(x + w, gy0); cx.stroke();

    // Зона Короля (юг) в мировых координатах
    const kingZoneY = gy0 + gh;
    const kingZoneH = Math.max(0, sy(R, G.height) - kingZoneY);
    if (kingZoneH > 0) {
      cx.fillStyle = isMine ? 'rgba(36, 76, 122, 0.34)' : 'rgba(130, 36, 32, 0.32)';
      cx.fillRect(x, kingZoneY, w, kingZoneH);
      if (R.zoomed) {
        const visTop = Math.max(kingZoneY, y);
        const visBot = Math.min(sy(R, G.height), y + h);
        const visH = Math.max(0, visBot - visTop);
        if (visH > 10) {
          cx.save();
          cx.font = `700 ${Math.max(9.5, Math.min(11.5, Math.round(visH * 0.52)))}px Rubik,system-ui,sans-serif`;
          cx.textAlign = 'center';
          cx.textBaseline = 'middle';
          cx.fillStyle = isMine ? 'rgba(182, 220, 255, 0.85)' : 'rgba(255, 196, 188, 0.85)';
          cx.fillText('♛ ЗАЩИТА КОРОЛЯ', x + w / 2, visTop + visH / 2);
          cx.restore();
        }
      } else {
        const engY = sy(R, G.kingEngageY);
        cx.save();
        cx.setLineDash([4, 4]);
        cx.strokeStyle = 'rgba(244, 210, 120, 0.28)';
        cx.lineWidth = 1;
        cx.beginPath(); cx.moveTo(x, engY); cx.lineTo(x + w, engY); cx.stroke();
        cx.restore();
      }
    }

    cx.restore(); // конец клипа внутреннего поля

    // Каменные стены слева и справа (чёткий визуал границ коллизий)
    const drawWall = (wx) => {
      const wg = cx.createLinearGradient(wx, 0, wx + wallW, 0);
      wg.addColorStop(0, '#5a5248');
      wg.addColorStop(0.5, '#918575');
      wg.addColorStop(1, '#474038');
      cx.fillStyle = wg;
      cx.fillRect(wx, y, wallW, h);
      cx.strokeStyle = 'rgba(28, 22, 16, 0.5)';
      cx.lineWidth = 0.8;
      for (let sy2 = y + cs * 0.5; sy2 < y + h; sy2 += cs * 0.65) {
        cx.beginPath(); cx.moveTo(wx, sy2); cx.lineTo(wx + wallW, sy2); cx.stroke();
      }
    };
    drawWall(x - wallW);
    drawWall(x + w);

    // Заголовок над линиями в режиме «Оба» / плашка внутри линии в режиме battleFollow
    if (!R.zoomed && !R.battleFollow) {
      cx.save();
      cx.font = `700 ${Math.max(10, Math.min(13, Math.round(R.w * 0.068)))}px Rubik, system-ui, sans-serif`;
      cx.textAlign = 'center';
      cx.textBaseline = 'bottom';
      cx.fillStyle = isMine ? '#8ec8ff' : '#ff9b91';
      const label = isMine ? 'ВЫ' : (g.sides[1].isBot ? 'БОТ' : 'СОПЕРНИК');
      cx.fillText(label, x + w / 2, y - 3);
      cx.restore();
    } else if (R.battleFollow) {
      let badgeText;
      let badgeBg;
      let badgeBorder;
      let badgeCol;
      if (st.autoSwitched && R.si === 1) {
        badgeText = 'Твоя волна отбита · смотрим врага';
        badgeBg = 'rgba(72, 34, 16, 0.82)';
        badgeBorder = 'rgba(244, 192, 92, 0.72)';
        badgeCol = '#ffe8b0';
      } else if (R.si === 0) {
        badgeText = 'ТВОЯ ЛИНИЯ';
        badgeBg = 'rgba(18, 38, 62, 0.78)';
        badgeBorder = 'rgba(110, 178, 240, 0.58)';
        badgeCol = '#cce6ff';
      } else {
        badgeText = g.sides[1].isBot ? 'ЛИНИЯ БОТА' : 'ЛИНИЯ СОПЕРНИКА';
        badgeBg = 'rgba(66, 24, 22, 0.8)';
        badgeBorder = 'rgba(235, 118, 102, 0.62)';
        badgeCol = '#ffcdc6';
      }
      cx.save();
      cx.font = '700 11px Rubik, system-ui, sans-serif';
      const tw = cx.measureText(badgeText).width + 16;
      const bh = 20;
      const bx = x + (w - tw) / 2;
      const by = y + 8;
      cx.fillStyle = badgeBg;
      cx.strokeStyle = badgeBorder;
      cx.lineWidth = 1;
      cx.beginPath();
      cx.roundRect(bx, by, tw, bh, 999);
      cx.fill();
      cx.stroke();
      cx.fillStyle = badgeCol;
      cx.textAlign = 'center';
      cx.textBaseline = 'middle';
      cx.fillText(badgeText, x + w / 2, by + bh / 2 + 0.5);

      const ar = g.sides[R.si] && g.sides[R.si].arena;
      if (ar) {
        let enemyAbove = false;
        let enemyBelow = false;
        for (const u of ar.units) {
          if (!u.alive || u.team !== 1) continue;
          if (u.y < R.vy0 + 20) enemyAbove = true;
          if (u.y > R.vy0 + R.vh - 20) enemyBelow = true;
        }
        const drawHint = (txt, hy, bgc, col) => {
          cx.font = '700 10.5px Rubik, system-ui, sans-serif';
          const htw = cx.measureText(txt).width + 14;
          const hh = 18;
          const hx = x + (w - htw) / 2;
          cx.fillStyle = bgc;
          cx.beginPath();
          cx.roundRect(hx, hy, htw, hh, 999);
          cx.fill();
          cx.fillStyle = col;
          cx.textAlign = 'center';
          cx.textBaseline = 'middle';
          cx.fillText(txt, x + w / 2, hy + hh / 2 + 0.5);
        };
        if (R.vy0 > 12 && enemyAbove) {
          drawHint('▲ враги сверху', by + bh + 5, 'rgba(92, 26, 20, 0.85)', '#ffd4c7');
        }
        if (R.vy0 + R.vh < G.height - 12 && enemyBelow) {
          drawHint('▼ бой у Короля', y + h - 25, 'rgba(110, 28, 22, 0.88)', '#ffe0b5');
        }
      }
      cx.restore();
    }

    // Подсветка выбранной клетки/воина и призрака кисти (клип внутри полосы)
    if (g.phase === 'morning' && isMine) {
      cx.save();
      cx.beginPath();
      cx.rect(x, y, w, h);
      cx.clip();

      const sel = st.sel;
      if (sel) {
        const px = x + sel.col * cs;
        const py = gy0 + sel.row * cs;
        cx.fillStyle = 'rgba(244, 210, 90, 0.25)';
        cx.fillRect(px, py, cs, cs);
        cx.strokeStyle = '#ffd85a';
        cx.lineWidth = 2.2;
        cx.strokeRect(px + 1, py + 1, cs - 2, cs - 2);
        const u = C.unitAt(g.sides[0], sel.col, sel.row);
        if (u) {
          const f = C.FIGHTERS[u.typeId];
          drawRangeAndAura(R, f, px + cs / 2, py + cs / 2, sc, false);
        }
      }

      const brushId = st.brushId;
      const hc = st.hoverCell;
      if (brushId && hc && !C.unitAt(g.sides[0], hc.col, hc.row)) {
        const f = C.FIGHTERS[brushId];
        if (f) {
          const px = x + hc.col * cs;
          const py = gy0 + hc.row * cs;
          const cxu = px + cs / 2;
          const cyu = py + cs / 2;
          const canBuy = g.sides[0].gold >= f.cost.gold && C.foodUsed(g.sides[0]) + f.foodCost <= g.sides[0].foodCap;
          cx.fillStyle = canBuy ? 'rgba(130, 230, 140, 0.22)' : 'rgba(235, 95, 80, 0.22)';
          cx.fillRect(px, py, cs, cs);
          cx.strokeStyle = canBuy ? '#90f29a' : '#ff8c7a';
          cx.lineWidth = 2;
          cx.strokeRect(px + 1, py + 1, cs - 2, cs - 2);
          drawRangeAndAura(R, f, cxu, cyu, sc, true);
          cx.globalAlpha = 0.65;
          const gr = Math.max(5, f.radius * sc);
          const gIdx = ICONS && ICONS.map ? ICONS.map[f.id] : undefined;
          if (atlasReady && gIdx != null) {
            const tile = ICONS.tile;
            const col = gIdx % ICONS.cols;
            const row = Math.floor(gIdx / ICONS.cols);
            cx.save();
            cx.beginPath();
            cx.arc(cxu, cyu, gr, 0, Math.PI * 2);
            cx.clip();
            cx.drawImage(atlasImg, col * tile, row * tile, tile, tile, cxu - gr, cyu - gr, gr * 2, gr * 2);
            cx.restore();
            cx.beginPath();
            cx.arc(cxu, cyu, gr, 0, Math.PI * 2);
          } else {
            cx.beginPath();
            cx.arc(cxu, cyu, gr, 0, Math.PI * 2);
            cx.fillStyle = unitFillColor(f.id, 0, 'fighter', f.stats.attackType, f.raceId);
            cx.fill();
          }
          cx.strokeStyle = '#fff6dc';
          cx.lineWidth = 1.5;
          cx.stroke();
        }
      }
      cx.restore();
    }
  }

  function drawUnit(R, u, now) {
    const sc = R.scale;
    const px = sx(R, u.x);
    const py = sy(R, u.y);
    const isLarge = R.zoomed || R.battleFollow;
    const pr = Math.max(isLarge ? 8.5 : 4.5, u.r * sc * (R.zoomed ? 1.15 : R.battleFollow ? 1.06 : 1));
    const armCol = (C.ARMOR[u.armorType] && C.ARMOR[u.armorType].color) || '#666';
    const atkCol = (C.ATTACK[u.attackType] && C.ATTACK[u.attackType].color) || '#ccc';
    const fill = unitFillColor(u.typeId, u.team, u.kind, u.attackType, u.raceId);
    const role = unitRole(u.skill, u.typeId);
    const isAura = role === 'aura';

    if (isAura && u.kind !== 'king' && !R.zoomed) {
      const auraWorldR = (u.skill && u.skill.aura && u.skill.aura.r) || (u.typeId === 'h04V' ? 300 : 500);
      const auraR = auraWorldR * sc;
      cx.save();
      cx.beginPath();
      cx.arc(px, py, auraR, 0, Math.PI * 2);
      cx.strokeStyle = u.team === 0 ? 'rgba(245, 205, 70, 0.16)' : 'rgba(255, 130, 60, 0.18)';
      cx.lineWidth = 1;
      cx.stroke();
      cx.restore();
    }

    const shOff = u.isFlying ? pr * 0.55 : pr * 0.18;
    cx.fillStyle = u.isFlying ? 'rgba(0, 0, 0, 0.25)' : 'rgba(0, 0, 0, 0.34)';
    cx.beginPath();
    cx.ellipse(px, py + shOff, pr * 0.92, pr * 0.55, 0, 0, Math.PI * 2);
    cx.fill();

    const bob = u.isFlying ? Math.sin(now / 260 + u.id) * Math.max(1, pr * 0.12) : 0;
    const by = py - (u.isFlying ? pr * 0.28 : 0) + bob;

    if (u.withdrawT > 0) {
      cx.save();
      cx.beginPath();
      cx.arc(px, by, pr * 1.38, 0, Math.PI * 2);
      cx.fillStyle = 'rgba(255, 232, 120, 0.28)';
      cx.fill();
      cx.strokeStyle = '#ffe169';
      cx.lineWidth = 2;
      cx.stroke();
      cx.restore();
    } else if (u.chillShieldT > 0 || (u.skill && u.skill.manaShield && u.mana > 20)) {
      cx.save();
      cx.beginPath();
      cx.arc(px, by, pr * 1.24, 0, Math.PI * 2);
      cx.strokeStyle = u.chillShieldT > 0 ? 'rgba(110, 215, 255, 0.78)' : 'rgba(165, 145, 255, 0.65)';
      cx.lineWidth = 1.8;
      cx.stroke();
      cx.restore();
    }

    const iconKey = (u.kind === 'king' || u.typeId === 'king')
      ? 'king'
      : (u.typeId && u.typeId.startsWith('sum_') ? u.typeId.slice(4) : u.typeId);
    const atlasIdx = atlasReady && ICONS && ICONS.map && iconKey != null ? ICONS.map[iconKey] : undefined;

    if (atlasIdx != null) {
      if (!R.zoomed) {
        cx.save();
        cx.beginPath();
        cx.arc(px, by, pr + 2.4, 0, Math.PI * 2);
        cx.fillStyle = u.team === 0 ? 'rgba(92, 168, 255, 0.34)' : 'rgba(235, 82, 70, 0.34)';
        cx.fill();
        cx.restore();
      }
      const tile = ICONS.tile;
      const col = atlasIdx % ICONS.cols;
      const row = Math.floor(atlasIdx / ICONS.cols);
      cx.save();
      cx.beginPath();
      cx.arc(px, by, pr, 0, Math.PI * 2);
      cx.clip();
      cx.drawImage(atlasImg, col * tile, row * tile, tile, tile, px - pr, by - pr, pr * 2, pr * 2);
      if (u.kind === 'summon') {
        cx.fillStyle = 'rgba(110, 225, 255, 0.2)';
        cx.fillRect(px - pr, by - pr, pr * 2, pr * 2);
      }
      if (u.hitT > 0) {
        cx.fillStyle = 'rgba(255, 246, 220, 0.52)';
        cx.fillRect(px - pr, by - pr, pr * 2, pr * 2);
      }
      cx.restore();
      cx.beginPath();
      cx.arc(px, by, pr, 0, Math.PI * 2);
      cx.lineWidth = u.isBoss || u.kind === 'king' ? 2.8 : u.fromMerc ? 2.4 : 2.2;
      cx.strokeStyle = u.fromMerc
        ? '#ffd14a'
        : u.isBoss
          ? '#ff6eff'
          : u.kind === 'king'
            ? '#ffe169'
            : u.team === 1
              ? '#e85046'
              : armCol;
      cx.stroke();
    } else {
      cx.beginPath();
      cx.arc(px, by, pr, 0, Math.PI * 2);
      cx.fillStyle = u.hitT > 0 ? '#fff6dc' : fill;
      cx.fill();
      cx.lineWidth = Math.max(1.2, u.isBoss || u.kind === 'king' ? 2.6 : u.fromMerc ? 2.2 : u.kind === 'summon' ? 1.4 : 1.8);
      cx.strokeStyle = u.fromMerc ? '#ffd14a' : (u.isBoss ? '#ff6eff' : u.kind === 'summon' ? '#a6f2ff' : armCol);
      cx.stroke();

      // Значок роли (фолбэк до загрузки атласа)
      cx.save();
      cx.fillStyle = 'rgba(255, 248, 228, 0.92)';
      cx.strokeStyle = '#1f1710';
      cx.lineWidth = Math.max(0.6, pr * 0.08);
      if (u.kind === 'king') {
        const k = pr * 0.56;
        cx.beginPath();
        cx.moveTo(px - k, by + k * 0.55);
        cx.lineTo(px - k * 1.05, by - k * 0.45);
        cx.lineTo(px - k * 0.35, by + k * 0.05);
        cx.lineTo(px, by - k * 0.72);
        cx.lineTo(px + k * 0.35, by + k * 0.05);
        cx.lineTo(px + k * 1.05, by - k * 0.45);
        cx.lineTo(px + k, by + k * 0.55);
        cx.closePath();
        cx.fillStyle = '#fff1a6';
        cx.fill();
        cx.stroke();
      } else if (u.isBoss) {
        cx.font = `700 ${Math.max(8, Math.round(pr * 1.15))}px system-ui,sans-serif`;
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.fillText('♛', px, by + 0.5);
      } else if (role === 'heal') {
        cx.font = `700 ${Math.max(9, Math.round(pr * 1.35))}px system-ui,sans-serif`;
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.fillStyle = '#e8ffe6';
        cx.fillText('+', px, by + 0.5);
      } else if (role === 'summon') {
        cx.font = `700 ${Math.max(8, Math.round(pr * 1.15))}px system-ui,sans-serif`;
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.fillStyle = '#f7e6ff';
        cx.fillText('✦', px, by + 0.5);
      } else if (role === 'mine') {
        cx.font = `700 ${Math.max(8, Math.round(pr * 1.15))}px system-ui,sans-serif`;
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.fillStyle = '#ffe6a8';
        cx.fillText('✹', px, by + 0.5);
      } else if (isAura) {
        cx.font = `700 ${Math.max(7, Math.round(pr * 1.1))}px system-ui,sans-serif`;
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.fillText('★', px, by + 0.5);
      } else if (u.isFlying) {
        const k = pr * 0.55;
        cx.beginPath();
        cx.moveTo(px, by - k * 0.8);
        cx.lineTo(px + k * 0.9, by + k * 0.55);
        cx.lineTo(px, by + k * 0.15);
        cx.lineTo(px - k * 0.9, by + k * 0.55);
        cx.closePath();
        cx.fill();
      } else if (u.isRanged) {
        cx.beginPath();
        cx.arc(px, by, pr * 0.36, 0, Math.PI * 2);
        cx.strokeStyle = '#fff7e2';
        cx.lineWidth = Math.max(1, pr * 0.16);
        cx.stroke();
        cx.beginPath();
        cx.arc(px, by, Math.max(1.2, pr * 0.15), 0, Math.PI * 2);
        cx.fillStyle = atkCol;
        cx.fill();
      } else {
        const k = pr * 0.45;
        cx.beginPath();
        cx.moveTo(px, by - k * 0.95);
        cx.lineTo(px + k * 0.85, by - k * 0.55);
        cx.lineTo(px + k * 0.72, by + k * 0.3);
        cx.lineTo(px, by + k);
        cx.lineTo(px - k * 0.72, by + k * 0.3);
        cx.lineTo(px - k * 0.85, by - k * 0.55);
        cx.closePath();
        cx.fill();
      }
      cx.restore();
    }

    // Подпись тира в приближенном режиме подготовки (легко различать базу и грейды)
    if (R.zoomed && u.tier && R.cell >= 34) {
      cx.save();
      const label = u.isBase ? `T${u.tier}` : `T${u.tier}★`;
      cx.font = `700 ${Math.max(8, Math.min(10, Math.round(R.cell * 0.19)))}px Rubik,system-ui,sans-serif`;
      const tw = cx.measureText(label).width + 6;
      const lx = px - tw / 2;
      const ly = by + pr - 5;
      cx.fillStyle = u.isBase ? 'rgba(24, 20, 14, 0.82)' : 'rgba(130, 86, 12, 0.92)';
      cx.beginPath();
      cx.roundRect(lx, ly, tw, 11, 4);
      cx.fill();
      cx.fillStyle = '#fff8e2';
      cx.textAlign = 'center';
      cx.textBaseline = 'middle';
      cx.fillText(label, px, ly + 5.7);
      cx.restore();
    }

    // Полоска ХП (и маны для Зевса / Разрушителя)
    if (u.hp != null && u.maxHp > 0) {
      const showHp = !R.zoomed && (u.kind === 'king' || u.isBoss || u.hp < u.maxHp || u.team === 0);
      if (showHp) {
        const bw = Math.max(10, pr * 2.15);
        const bh = Math.max(2.2, R.battleFollow
          ? (u.kind === 'king' ? 5.5 : u.isBoss ? 4.5 : 3.4)
          : (u.kind === 'king' ? 4.5 : u.isBoss ? 3.8 : 2.6));
        const bx = px - bw / 2;
        const hpY = by - pr - bh - 2.5;
        const frac = Math.max(0, Math.min(1, u.hp / u.maxHp));
        cx.fillStyle = 'rgba(12, 12, 10, 0.78)';
        cx.fillRect(bx - 0.5, hpY - 0.5, bw + 1, bh + 1);
        cx.fillStyle = u.team === 0
          ? (frac < 0.3 ? '#e8483c' : frac < 0.6 ? '#f2b632' : '#58cf4d')
          : (u.fromMerc ? '#f5b833' : (u.isBoss ? '#c860f5' : '#e0483f'));
        cx.fillRect(bx, hpY, bw * frac, bh);

        if (u.maxMana > 0 && (u.typeId === 'h00X' || u.typeId === 'h11Y' || (u.skill && (u.skill.manaShield || u.skill.manaBonus)))) {
          const mf = Math.max(0, Math.min(1, (u.mana || 0) / u.maxMana));
          cx.fillStyle = 'rgba(12, 12, 10, 0.75)';
          cx.fillRect(bx, hpY + bh + 0.5, bw, 1.5);
          cx.fillStyle = u.typeId === 'h11Y' ? '#ff8c3a' : '#58c9ff';
          cx.fillRect(bx, hpY + bh + 0.5, bw * mf, 1.5);
        }
        if (u.stunT > 0) {
          cx.save();
          cx.font = `700 ${Math.max(9, Math.round(pr * 0.9))}px system-ui,sans-serif`;
          cx.textAlign = 'center';
          cx.textBaseline = 'bottom';
          cx.fillStyle = '#ffe55c';
          cx.fillText('✦', px, hpY - 1);
          cx.restore();
        }
      }
    }
  }

  function drawArenaContents(R, ar, now) {
    const sc = R.scale;
    if (R.battleFollow) {
      cx.save();
      cx.beginPath();
      cx.rect(R.x - 12, R.y, R.w + 24, R.h);
      cx.clip();
    }
    const ground = [];
    const air = [];
    for (const u of ar.units) {
      if (!u.alive) continue;
      if (u.isFlying) air.push(u); else ground.push(u);
    }
    for (const u of ground) drawUnit(R, u, now);
    for (const u of air) drawUnit(R, u, now);

    for (const p of ar.projs) {
      const px = sx(R, p.x);
      const py = sy(R, p.y);
      const col = (C.ATTACK[p.atkType] && C.ATTACK[p.atkType].color) || '#fff';
      const pr = Math.max(2, (p.atkType === 'siege' ? 14 : 9) * sc);
      cx.beginPath();
      cx.arc(px, py, pr, 0, Math.PI * 2);
      cx.fillStyle = p.isCrit ? '#fff28a' : col;
      cx.fill();
      cx.strokeStyle = '#1f1710';
      cx.lineWidth = 0.8;
      cx.stroke();
    }

    for (const f of ar.fx) {
      const age = ar.t - f.t;
      if (f.kind === 'slash') {
        const a = Math.max(0, 1 - age / 0.22);
        if (a <= 0) continue;
        cx.strokeStyle = f.isCrit ? `rgba(255,232,96,${a})` : `rgba(255,250,235,${a * 0.7})`;
        cx.lineWidth = f.isCrit ? 2.4 : 1.3;
        cx.beginPath();
        cx.moveTo(sx(R, f.x0), sy(R, f.y0));
        cx.lineTo(sx(R, f.x1), sy(R, f.y1));
        cx.stroke();
      } else if (f.kind === 'lightning' || f.kind === 'chain') {
        const a = Math.max(0, 1 - age / 0.28);
        if (a <= 0) continue;
        const x0 = sx(R, f.x0), y0 = sy(R, f.y0);
        const x1 = sx(R, f.x1), y1 = sy(R, f.y1);
        cx.strokeStyle = f.kind === 'chain' ? `rgba(128, 255, 192, ${a})` : `rgba(120, 224, 255, ${a})`;
        cx.lineWidth = f.kind === 'chain' ? 2.0 : 2.4;
        cx.beginPath();
        cx.moveTo(x0, y0);
        cx.lineTo((x0 + x1) / 2 + 5, (y0 + y1) / 2 - 4);
        cx.lineTo(x1, y1);
        cx.stroke();
      } else if (f.kind === 'splash' || f.kind === 'heal' || f.kind === 'withdraw' || f.kind === 'shield') {
        const dur = 0.35;
        const a = Math.max(0, 1 - age / dur);
        if (a <= 0) continue;
        const rad = (f.r || 120) * sc * (0.65 + (age / dur) * 0.45);
        cx.strokeStyle = f.kind === 'heal'
          ? `rgba(110, 240, 120, ${a})`
          : f.kind === 'withdraw'
            ? `rgba(255, 224, 100, ${a})`
            : f.kind === 'shield'
              ? `rgba(105, 225, 255, ${a})`
              : `rgba(255, 130, 60, ${a})`;
        cx.lineWidth = 2;
        cx.beginPath();
        cx.arc(sx(R, f.x), sy(R, f.y), rad, 0, Math.PI * 2);
        cx.stroke();
      } else if (f.kind === 'gold' || f.kind === 'crit') {
        const dur = 0.9;
        const a = Math.max(0, 1 - age / dur);
        if (a <= 0) continue;
        const fy = sy(R, f.y) - age * 26;
        cx.save();
        cx.font = R.battleFollow
          ? (f.kind === 'crit' ? '700 11.5px Rubik,sans-serif' : '700 10.5px Rubik,sans-serif')
          : (f.kind === 'crit' ? '700 10px Rubik,sans-serif' : '700 9px Rubik,sans-serif');
        cx.textAlign = 'center';
        cx.fillStyle = f.kind === 'crit' ? `rgba(255,220,70,${a})` : `rgba(255,235,130,${a})`;
        cx.fillText(f.kind === 'crit' ? `КРИТ ${f.v}!` : `+${f.v}g`, sx(R, f.x), fy);
        cx.restore();
      }
    }
    if (R.battleFollow) cx.restore();
  }

  function drawPrepUnits(R, side, now) {
    for (const pu of side.units) {
      const f = C.FIGHTERS[pu.typeId];
      if (!f) continue;
      const pos = C.cellCenter(pu.col, pu.row);
      drawUnit(R, {
        id: pu.id,
        team: 0,
        kind: 'fighter',
        typeId: f.id,
        raceId: f.raceId,
        skill: f.skill,
        tier: f.tier,
        isBase: f.isBase,
        x: pos.x,
        y: pos.y,
        r: f.radius,
        hp: f.stats.hp,
        maxHp: f.stats.hp,
        armorType: f.stats.armorType,
        attackType: f.stats.attackType,
        isRanged: f.stats.range > 200,
        isFlying: !!f.stats.isFlying,
        isBoss: false,
        fromMerc: false,
        withdrawT: 0,
        chillShieldT: 0,
        stunT: 0,
        hitT: 0,
        mana: 0,
        maxMana: 0,
      }, now);
    }

    if (!R.zoomed) {
      drawUnit(R, {
        id: 0,
        team: 0,
        kind: 'king',
        typeId: 'king',
        x: G.kingX,
        y: G.kingY,
        r: G.kingRadius,
        hp: side.kingHp,
        maxHp: side.kingMaxHp,
        armorType: 'hero',
        attackType: 'hero',
        isRanged: true,
        isFlying: false,
        isBoss: false,
        fromMerc: false,
        withdrawT: 0,
        hitT: 0,
        mana: 0,
        maxMana: 0,
      }, now);
    }
  }

  function draw(now) {
    const st = getState();
    const g = st.g;
    if (!cv || !cx || !g) return;
    const { W, H } = resize();

    const dt = camLastNow ? Math.min(0.1, Math.max(0, (now - camLastNow) / 1000)) : 0.016;
    camLastNow = now;
    updateBattleCamera(st, dt, W, H);

    const bg = cx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#1f2b18');
    bg.addColorStop(1, '#141c10');
    cx.fillStyle = bg;
    cx.fillRect(0, 0, W, H);

    const rs = rects(st);
    for (const R of rs) {
      drawLaneBackground(R, g, R.si, st);
      const side = g.sides[R.si];
      if (g.phase === 'day' && side.arena) {
        drawArenaContents(R, side.arena, now);
      } else {
        const viewSide = (g.phase === 'morning' && R.si === 1 && g.snap && g.snap[1])
          ? { units: g.snap[1].units, kingHp: side.kingHp, kingMaxHp: side.kingMaxHp }
          : side;
        drawPrepUnits(R, viewSide, now);
      }
    }
  }

  return {
    init,
    rects,
    tapCell,
    draw,
    unitBadge,
    updateCamera: (st, dt) => {
      if (!cv) return;
      updateBattleCamera(st || getState(), dt == null ? 0.05 : dt, cv.clientWidth || 320, cv.clientHeight || 480);
    },
  };
})();
