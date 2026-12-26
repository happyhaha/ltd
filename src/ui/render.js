// Отрисовка двух параллельных линий WC3 Legion TD (8×16 клеток), живых воинов,
// снарядов, эффектов, Короля и SVG-бейджей для интерфейса.
const Render = (function () {
  'use strict';
  const C = Core;
  const G = C.GRID;

  if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
  }

  let cv = null;
  let cx = null;
  let getState = () => ({ g: null, view: 'both', sel: null });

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

  // Геометрия 1 или 2 параллельных линий 1024×2048 (1:2)
  function rects(st) {
    const s = st || getState();
    const g = s.g;
    if (!cv || !g) return [];
    const W = cv.clientWidth || 320;
    const H = cv.clientHeight || 480;
    const padX = 10;
    const padY = 18;
    const gap = 14;
    const show = s.view === 'both' ? [0, 1] : s.view === 'rival' ? [1] : [0];
    const n = show.length;
    const availW = (W - padX * 2 - gap * (n - 1)) / n;
    const availH = H - padY * 2;
    const scale = Math.max(0.08, Math.min(availW / G.width, availH / G.height));
    const lw = G.width * scale;
    const lh = G.height * scale;
    const totalW = lw * n + gap * (n - 1);
    const x0 = (W - totalW) / 2;
    const y0 = (H - lh) / 2 + 4;
    return show.map((si, idx) => ({
      si,
      scale,
      x: x0 + idx * (lw + gap),
      y: y0,
      w: lw,
      h: lh,
      cell: G.cell * scale,
    }));
  }

  function tapCell(R, px, py) {
    const wx = (px - R.x) / R.scale;
    const wy = (py - R.y) / R.scale;
    if (wx < 0 || wx >= G.width) return null;
    if (wy < G.buildY0 || wy >= G.buildY0 + G.buildRows * G.cell) return null;
    const col = Math.floor(wx / G.cell);
    const row = Math.floor((wy - G.buildY0) / G.cell);
    if (col < 0 || col >= G.cols || row < 0 || row >= G.buildRows) return null;
    return { col, row };
  }

  // Компактные цвета ролей/юнитов (работает для всех рас по типу атаки/дальности)
  function unitFillColor(typeId, team, kind, atkType) {
    if (kind === 'king') return '#d4a017';
    if (team === 0) {
      if (typeId === 'h00M' || typeId === 'h00T') return '#4d82b8'; // новобранец/ветеран
      if (typeId === 'h00O' || typeId === 'h00X') return '#2f966e'; // стрелок/зевс
      if (typeId === 'h00Y' || typeId === 'h11Y') return '#c95628'; // пиро/разрушитель
      if (typeId === 'h00P' || typeId === 'h00Z') return '#c99b26'; // капитан/адмирал
      if (typeId === 'h00N' || typeId === 'h00U') return '#6675bd'; // шторм/левиафан
      if (typeId === 'h00Q' || typeId === 'h00W') return '#5c6e7f'; // киборг/крогот
      if (typeId === 'h00S' || typeId === 'h00V') return '#8c4440'; // неотанк/машина
      return (C.ATTACK[atkType] && C.ATTACK[atkType].color) || '#4b7eb3';
    }
    if (kind === 'merc') return '#b36b19';
    return (C.ATTACK[atkType] && C.ATTACK[atkType].color) || '#b83c32';
  }

  function unitGlyph(info) {
    if (info.isKing) return 'K';
    if (info.isBoss) return 'B';
    if (info.isAura) return '★';
    if (info.isFlying) return '▲';
    if (info.isRanged) return '◎';
    return '■';
  }

  // Мини-бейдж для карточек и кнопок UI (без внешних файлов)
  function unitBadge(entity, size, isMerc) {
    const s = size || 30;
    const st = entity.stats || {};
    const atkCol = (C.ATTACK[st.attackType] && C.ATTACK[st.attackType].color) || '#888';
    const armCol = (C.ARMOR[st.armorType] && C.ARMOR[st.armorType].color) || '#666';
    const fill = isMerc ? '#9c5b14' : unitFillColor(entity.id, 0, 'fighter', st.attackType);
    const isAura = entity.id === 'h00P' || entity.id === 'h00Z' || entity.id === 'h04V';
    const glyph = entity.isBoss ? '♛' : isAura ? '★' : st.isFlying ? '▲' : st.range > 200 ? '◎' : '🛡';
    const glyphSvg = glyph === '🛡'
      ? `<path d="M12 6l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4V8l5-2z" fill="#fff7e2" fill-opacity=".92"/>`
      : `<text x="12" y="16" text-anchor="middle" font-size="11" font-weight="700" fill="#fff7e2" font-family="system-ui,sans-serif">${glyph}</text>`;
    return `<svg class="ubadge" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true">` +
      `<circle cx="12" cy="12" r="10.5" fill="${fill}" stroke="${armCol}" stroke-width="2.4"/>` +
      `<circle cx="19" cy="5" r="3.4" fill="${atkCol}" stroke="#1f1710" stroke-width="1"/>` +
      glyphSvg + `</svg>`;
  }

  function drawLaneBackground(R, g, sideIdx, sel) {
    const sc = R.scale;
    const isMine = sideIdx === 0;
    const x = R.x;
    const y = R.y;
    const w = R.w;
    const h = R.h;
    const wallW = Math.max(4, 16 * sc);

    // Тень под линией
    cx.save();
    cx.fillStyle = 'rgba(0,0,0,0.42)';
    cx.beginPath();
    cx.roundRect(x - wallW + 2, y + 3, w + wallW * 2, h + 4, 8);
    cx.fill();
    cx.restore();

    // Базовое поле (тёплый мох/луг)
    const bg = cx.createLinearGradient(x, y, x, y + h);
    bg.addColorStop(0, '#5a6345');
    bg.addColorStop(0.18, '#668749');
    bg.addColorStop(0.82, '#5a7a40');
    bg.addColorStop(1, '#4f5246');
    cx.fillStyle = bg;
    cx.fillRect(x, y, w, h);

    // Зона спавна (север)
    const spawnH = G.buildY0 * sc;
    cx.fillStyle = 'rgba(130, 38, 30, 0.25)';
    cx.fillRect(x, y, w, spawnH);
    // Стрелки направления волны
    cx.strokeStyle = 'rgba(255, 224, 184, 0.32)';
    cx.lineWidth = Math.max(1.2, 5 * sc);
    cx.lineCap = 'round';
    cx.lineJoin = 'round';
    for (const fx of [0.25, 0.5, 0.75]) {
      const ax = x + w * fx;
      const ay = y + spawnH * 0.55;
      const ar = Math.max(4, 24 * sc);
      cx.beginPath();
      cx.moveTo(ax - ar, ay - ar * 0.45);
      cx.lineTo(ax, ay + ar * 0.45);
      cx.lineTo(ax + ar, ay - ar * 0.45);
      cx.stroke();
    }

    // Строительная сетка 8×10
    const gy0 = y + G.buildY0 * sc;
    const gh = G.buildRows * G.cell * sc;
    const cs = G.cell * sc;
    for (let r = 0; r < G.buildRows; r++) {
      for (let c = 0; c < G.cols; c++) {
        const light = (r + c) % 2 === 0;
        if (g.phase === 'morning' && isMine) {
          cx.fillStyle = light ? 'rgba(235, 246, 188, 0.14)' : 'rgba(40, 62, 24, 0.10)';
        } else {
          cx.fillStyle = light ? 'rgba(220, 236, 170, 0.06)' : 'rgba(30, 48, 20, 0.07)';
        }
        cx.fillRect(x + c * cs, gy0 + r * cs, cs, cs);
      }
    }
    // Тонкая сетка
    cx.strokeStyle = g.phase === 'morning' && isMine ? 'rgba(244, 232, 192, 0.24)' : 'rgba(20, 32, 12, 0.18)';
    cx.lineWidth = Math.max(0.5, 1.5 * sc);
    for (let c = 1; c < G.cols; c++) {
      cx.beginPath(); cx.moveTo(x + c * cs, gy0); cx.lineTo(x + c * cs, gy0 + gh); cx.stroke();
    }
    for (let r = 0; r <= G.buildRows; r++) {
      cx.beginPath(); cx.moveTo(x, gy0 + r * cs); cx.lineTo(x + w, gy0 + r * cs); cx.stroke();
    }
    // Подсветка передней линии (ряд 0)
    cx.strokeStyle = 'rgba(244, 197, 83, 0.38)';
    cx.lineWidth = Math.max(1, 3 * sc);
    cx.beginPath(); cx.moveTo(x, gy0); cx.lineTo(x + w, gy0); cx.stroke();

    // Зона Короля (юг)
    const kingZoneY = gy0 + gh;
    const kingZoneH = h - (kingZoneY - y);
    cx.fillStyle = isMine ? 'rgba(36, 76, 122, 0.32)' : 'rgba(130, 36, 32, 0.30)';
    cx.fillRect(x, kingZoneY, w, kingZoneH);
    // Линия перехвата Короля
    const engY = y + G.kingEngageY * sc;
    cx.save();
    cx.setLineDash([4, 4]);
    cx.strokeStyle = 'rgba(244, 210, 120, 0.26)';
    cx.lineWidth = 1;
    cx.beginPath(); cx.moveTo(x, engY); cx.lineTo(x + w, engY); cx.stroke();
    cx.restore();

    // Каменные стены слева и справа (физические границы коллизий!)
    const drawWall = (wx) => {
      const wg = cx.createLinearGradient(wx, 0, wx + wallW, 0);
      wg.addColorStop(0, '#5a5248');
      wg.addColorStop(0.5, '#8c8173');
      wg.addColorStop(1, '#474038');
      cx.fillStyle = wg;
      cx.fillRect(wx, y, wallW, h);
      cx.strokeStyle = 'rgba(30, 24, 18, 0.45)';
      cx.lineWidth = 0.8;
      for (let sy = y + cs * 0.5; sy < y + h; sy += cs * 0.7) {
        cx.beginPath(); cx.moveTo(wx, sy); cx.lineTo(wx + wallW, sy); cx.stroke();
      }
    };
    drawWall(x - wallW);
    drawWall(x + w);

    // Заголовок над линией
    cx.save();
    cx.font = `700 ${Math.max(10, Math.min(13, Math.round(R.w * 0.068)))}px Rubik, system-ui, sans-serif`;
    cx.textAlign = 'center';
    cx.textBaseline = 'bottom';
    cx.fillStyle = isMine ? '#8ec8ff' : '#ff9b91';
    const label = isMine ? 'ВЫ' : (g.sides[1].isBot ? 'БОТ' : 'СОПЕРНИК');
    cx.fillText(label, x + w / 2, y - 3);
    cx.restore();

    // Подсветка выбранной клетки и радиуса атаки/ауры на фазе подготовки
    if (g.phase === 'morning' && isMine && sel) {
      const sx = x + sel.col * cs;
      const sy = gy0 + sel.row * cs;
      cx.fillStyle = 'rgba(244, 210, 90, 0.25)';
      cx.fillRect(sx, sy, cs, cs);
      cx.strokeStyle = '#ffd85a';
      cx.lineWidth = 2;
      cx.strokeRect(sx + 1, sy + 1, cs - 2, cs - 2);

      const u = C.unitAt(g.sides[0], sel.col, sel.row);
      if (u) {
        const f = C.FIGHTERS[u.typeId];
        const cxu = sx + cs / 2;
        const cyu = sy + cs / 2;
        // Радиус атаки
        const rng = (f.stats.range > 200 ? f.stats.range : (f.stats.range <= 128 ? f.radius + 36 : f.radius + 78)) * sc;
        cx.save();
        cx.beginPath();
        cx.arc(cxu, cyu, rng, 0, Math.PI * 2);
        cx.fillStyle = 'rgba(255, 240, 190, 0.07)';
        cx.fill();
        cx.strokeStyle = 'rgba(255, 232, 160, 0.55)';
        cx.lineWidth = 1.3;
        cx.setLineDash([4, 4]);
        cx.stroke();
        // Радиус ауры для Капитана/Адмирала
        if (f.id === 'h00P' || f.id === 'h00Z') {
          cx.beginPath();
          cx.arc(cxu, cyu, 500 * sc, 0, Math.PI * 2);
          cx.fillStyle = 'rgba(240, 195, 50, 0.08)';
          cx.fill();
          cx.strokeStyle = 'rgba(245, 200, 66, 0.7)';
          cx.lineWidth = 1.5;
          cx.setLineDash([6, 4]);
          cx.stroke();
        }
        cx.restore();
      }
    }
  }

  function drawUnit(R, u, now) {
    const sc = R.scale;
    const px = R.x + u.x * sc;
    const py = R.y + u.y * sc;
    const pr = Math.max(4.5, u.r * sc);
    const armCol = (C.ARMOR[u.armorType] && C.ARMOR[u.armorType].color) || '#666';
    const atkCol = (C.ATTACK[u.attackType] && C.ATTACK[u.attackType].color) || '#ccc';
    const fill = unitFillColor(u.typeId, u.team, u.kind, u.attackType);
    const isAura = u.typeId === 'h00P' || u.typeId === 'h00Z' || u.typeId === 'h04V';

    // Аура-кольцо под юнитом
    if (isAura && u.kind !== 'king') {
      const auraR = (u.typeId === 'h04V' ? 300 : 500) * sc;
      cx.save();
      cx.beginPath();
      cx.arc(px, py, auraR, 0, Math.PI * 2);
      cx.strokeStyle = u.team === 0 ? 'rgba(245, 205, 70, 0.16)' : 'rgba(255, 130, 60, 0.18)';
      cx.lineWidth = 1;
      cx.stroke();
      cx.restore();
    }

    // Контактная тень (у летунов — смещённая вниз, показывая высоту)
    const shOff = u.isFlying ? pr * 0.55 : pr * 0.18;
    cx.fillStyle = u.isFlying ? 'rgba(0, 0, 0, 0.25)' : 'rgba(0, 0, 0, 0.34)';
    cx.beginPath();
    cx.ellipse(px, py + shOff, pr * 0.92, pr * 0.55, 0, 0, Math.PI * 2);
    cx.fill();

    // Положение тела (у летунов лёгкое покачивание вверх-вниз)
    const bob = u.isFlying ? Math.sin(now / 260 + u.id) * Math.max(1, pr * 0.12) : 0;
    const by = py - (u.isFlying ? pr * 0.28 : 0) + bob;

    // Неуязвимость Withdraw (Doomsday Machine)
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
    }

    // Тело юнита
    cx.beginPath();
    cx.arc(px, by, pr, 0, Math.PI * 2);
    cx.fillStyle = u.hitT > 0 ? '#fff6dc' : fill;
    cx.fill();
    cx.lineWidth = Math.max(1.2, u.isBoss || u.kind === 'king' ? 2.6 : u.fromMerc ? 2.2 : 1.6);
    cx.strokeStyle = u.fromMerc ? '#ffd14a' : (u.isBoss ? '#ff6eff' : armCol);
    cx.stroke();

    // Внутренний значок роли
    cx.save();
    cx.fillStyle = 'rgba(255, 248, 228, 0.92)';
    cx.strokeStyle = '#1f1710';
    cx.lineWidth = Math.max(0.6, pr * 0.08);
    if (u.kind === 'king') {
      // Корона Короля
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
      cx.arc(px, by, Math.max(1, pr * 0.14), 0, Math.PI * 2);
      cx.fillStyle = atkCol;
      cx.fill();
    } else {
      // Щит/пластина для ближнего боя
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

    // Полоска ХП (и маны для Зевса / Разрушителя)
    if (u.hp != null && u.maxHp > 0) {
      const showHp = u.kind === 'king' || u.isBoss || u.hp < u.maxHp || u.team === 0;
      if (showHp) {
        const bw = Math.max(10, pr * 2.15);
        const bh = Math.max(2.2, u.kind === 'king' ? 4.5 : u.isBoss ? 3.8 : 2.6);
        const bx = px - bw / 2;
        const hpY = by - pr - bh - 2.5;
        const frac = Math.max(0, Math.min(1, u.hp / u.maxHp));
        cx.fillStyle = 'rgba(12, 12, 10, 0.78)';
        cx.fillRect(bx - 0.5, hpY - 0.5, bw + 1, bh + 1);
        cx.fillStyle = u.team === 0
          ? (frac < 0.3 ? '#e8483c' : frac < 0.6 ? '#f2b632' : '#58cf4d')
          : (u.fromMerc ? '#f5b833' : (u.isBoss ? '#c860f5' : '#e0483f'));
        cx.fillRect(bx, hpY, bw * frac, bh);

        if (u.maxMana > 0 && (u.typeId === 'h00X' || u.typeId === 'h11Y')) {
          const mf = Math.max(0, Math.min(1, (u.mana || 0) / u.maxMana));
          cx.fillStyle = 'rgba(12, 12, 10, 0.75)';
          cx.fillRect(bx, hpY + bh + 0.5, bw, 1.5);
          cx.fillStyle = u.typeId === 'h00X' ? '#58c9ff' : '#ff8c3a';
          cx.fillRect(bx, hpY + bh + 0.5, bw * mf, 1.5);
        }
      }
    }
  }

  function drawArenaContents(R, ar, now) {
    const sc = R.scale;
    // Сначала наземные, потом летающие (чтобы воздух читался сверху)
    const ground = [];
    const air = [];
    for (const u of ar.units) {
      if (!u.alive) continue;
      if (u.isFlying) air.push(u); else ground.push(u);
    }
    for (const u of ground) drawUnit(R, u, now);
    for (const u of air) drawUnit(R, u, now);

    // Снаряды
    for (const p of ar.projs) {
      const px = R.x + p.x * sc;
      const py = R.y + p.y * sc;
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

    // Эффекты (удары, молнии, всплеск, криты, золото)
    for (const f of ar.fx) {
      const age = ar.t - f.t;
      if (f.kind === 'slash') {
        const a = Math.max(0, 1 - age / 0.22);
        if (a <= 0) continue;
        cx.strokeStyle = f.isCrit ? `rgba(255,232,96,${a})` : `rgba(255,250,235,${a * 0.7})`;
        cx.lineWidth = f.isCrit ? 2.4 : 1.3;
        cx.beginPath();
        cx.moveTo(R.x + f.x0 * sc, R.y + f.y0 * sc);
        cx.lineTo(R.x + f.x1 * sc, R.y + f.y1 * sc);
        cx.stroke();
      } else if (f.kind === 'lightning') {
        const a = Math.max(0, 1 - age / 0.28);
        if (a <= 0) continue;
        const x0 = R.x + f.x0 * sc, y0 = R.y + f.y0 * sc;
        const x1 = R.x + f.x1 * sc, y1 = R.y + f.y1 * sc;
        cx.strokeStyle = `rgba(120, 224, 255, ${a})`;
        cx.lineWidth = 2.4;
        cx.beginPath();
        cx.moveTo(x0, y0);
        cx.lineTo((x0 + x1) / 2 + 5, (y0 + y1) / 2 - 4);
        cx.lineTo(x1, y1);
        cx.stroke();
      } else if (f.kind === 'splash' || f.kind === 'heal' || f.kind === 'withdraw') {
        const dur = 0.35;
        const a = Math.max(0, 1 - age / dur);
        if (a <= 0) continue;
        const rad = (f.r || 120) * sc * (0.65 + (age / dur) * 0.45);
        cx.strokeStyle = f.kind === 'heal'
          ? `rgba(110, 240, 120, ${a})`
          : f.kind === 'withdraw'
            ? `rgba(255, 224, 100, ${a})`
            : `rgba(255, 130, 60, ${a})`;
        cx.lineWidth = 2;
        cx.beginPath();
        cx.arc(R.x + f.x * sc, R.y + f.y * sc, rad, 0, Math.PI * 2);
        cx.stroke();
      } else if (f.kind === 'gold' || f.kind === 'crit') {
        const dur = 0.9;
        const a = Math.max(0, 1 - age / dur);
        if (a <= 0) continue;
        const fy = R.y + f.y * sc - age * 26;
        cx.save();
        cx.font = f.kind === 'crit' ? '700 10px Rubik,sans-serif' : '700 9px Rubik,sans-serif';
        cx.textAlign = 'center';
        cx.fillStyle = f.kind === 'crit' ? `rgba(255,220,70,${a})` : `rgba(255,235,130,${a})`;
        cx.fillText(f.kind === 'crit' ? `КРИТ ${f.v}!` : `+${f.v}g`, R.x + f.x * sc, fy);
        cx.restore();
      }
    }
  }

  function drawPrepUnits(R, g, side, now) {
    // Бойцы, стоящие на своих исходных клетках
    for (const pu of side.units) {
      const f = C.FIGHTERS[pu.typeId];
      if (!f) continue;
      const pos = C.cellCenter(pu.col, pu.row);
      drawUnit(R, {
        id: pu.id,
        team: 0,
        kind: 'fighter',
        typeId: f.id,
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
        hitT: 0,
        mana: 0,
        maxMana: 0,
      }, now);
    }
    // Король в южной цитадели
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

  function draw(now) {
    const st = getState();
    const g = st.g;
    if (!cv || !cx || !g) return;
    const { W, H } = resize();

    // Тёплый тёмно-лесной фон вокруг арен
    const bg = cx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#1f2b18');
    bg.addColorStop(1, '#141c10');
    cx.fillStyle = bg;
    cx.fillRect(0, 0, W, H);

    const rs = rects(st);
    for (const R of rs) {
      drawLaneBackground(R, g, R.si, st.sel);
      const side = g.sides[R.si];
      if (g.phase === 'day' && side.arena) {
        drawArenaContents(R, side.arena, now);
      } else {
        // Во время подготовки соперник показан по снимку snapMorning
        const viewSide = (g.phase === 'morning' && R.si === 1 && g.snap && g.snap[1])
          ? { units: g.snap[1].units, kingHp: side.kingHp, kingMaxHp: side.kingMaxHp }
          : side;
        drawPrepUnits(R, g, viewSide, now);
      }
    }
  }

  return {
    init,
    rects,
    tapCell,
    draw,
    unitBadge,
  };
})();
