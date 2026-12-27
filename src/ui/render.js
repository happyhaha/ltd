// Процедурная отрисовка «Заставы · Мастерской»:
// бетонный двор, асфальтовая дорога с разметкой, 4 особые клетки, 12 уникальных башен,
// 13 видов техники/врагов, прожектор, генератор, снаряды и яркие вспышки комбо.
const Render = (function () {
  'use strict';
  const C = Core, B = C.BAL;
  if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
  }

  const SC = {
    mg:     '#4c6b50',
    water:  '#2e86c9',
    glue:   '#d4a824',
    oil:    '#4b4238',
    flame:  '#d95326',
    shock:  '#3a7de0',
    acid:   '#68b82e',
    bank:   '#c99618',
    sniper: '#40505c',
    bomb:   '#5c4a3e',
    spot:   '#e8df9e',
    gen:    '#2ea89c',
  };
  const BC = {
    grunt:      '#5b8c42',
    runner:     '#e0842c',
    splitter:   '#d4588a',
    mini:       '#f08cb8',
    armored:    '#7a8796',
    medic:      '#e6eef2',
    tank:       '#4c545c',
    booster:    '#f0b228',
    shield:     '#3f6b99',
    matryoshka: '#b8429e',
    jammer:     '#493b6b',
    kamikaze:   '#d9382e',
    juggernaut: '#8a6b3e',
  };
  const SIDEC = ['#2e6eb8', '#c23a32'];
  const SIZE = {
    grunt: 0.145, runner: 0.138, splitter: 0.165, mini: 0.095,
    armored: 0.185, medic: 0.155, tank: 0.255,
    booster: 0.16, shield: 0.18, matryoshka: 0.185, jammer: 0.165, kamikaze: 0.15, juggernaut: 0.225,
  };
  const fmt = n => Math.floor(n + 1e-6);
  const reducedMotion = () => !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  let cv = null, cx = null;
  let getState = () => ({ g: null, view: 'mine', sel: null, previewType: null, brushId: null, hoverCell: null, speed: 1, paused: false });
  const ICONS = {};
  const aims = new Map();
  let seenImpact = [0, 0];
  let bursts = [];
  let lastNow = 0, lastDayTime = -1, lastDayNum = -1, lastPhase = null, lastGameRef = null;

  function clearVfx() {
    aims.clear();
    seenImpact = [0, 0];
    bursts = [];
  }

  function init(canvas, stateFn) {
    cv = canvas;
    cx = cv.getContext('2d');
    if (typeof stateFn === 'function') getState = stateFn;
    clearVfx();
  }

  // ------------------------------------------------------------ геометрия поля (идентична старой)
  function rects(st) {
    const { g, view } = st || getState();
    const W = cv.clientWidth || 390, H = cv.clientHeight || 550;
    const pad = 8, gap = view === 'both' ? 12 : 10;
    const show = view === 'both' ? [0, 1] : view === 'mine' ? [0] : [1], n = show.length;
    const units = 10 + 0.85 + (g.phase === 'day' ? 2.15 : 1.55);
    const cw = (W - pad * 2 - gap * (n - 1)) / n, ch = (H - pad * 2 - gap * (n - 1)) / n;
    const csV = Math.min(cw / 5, (H - pad * 2) / units), csH = Math.min((W - pad * 2) / units, ch / 5);
    const hor = csH > csV * 1.25;
    return show.map((si, k) => {
      const cs = Math.max(12, hor ? csH : csV);
      const sx = hor ? pad + (W - pad * 2 - cs * units) / 2 : pad + k * (cw + gap) + (cw - cs * 5) / 2;
      const sy = hor ? pad + k * (ch + gap) + (ch - cs * 5) / 2 : pad + (H - pad * 2 - cs * units) / 2;
      return { si, cs, hor, sx, sy, ox: 0, oy: 0, units, top: cs * 0.85, cb: cs * 10.85 };
    });
  }
  function toLocal(R, px, py) { return R.hor ? { x: R.sy + R.cs * 5 - py, y: px - R.sx } : { x: px - R.sx, y: py - R.sy }; }
  function T(R, str, x, y) {
    if (!R.hor) { cx.fillText(str, x, y); return; }
    cx.save(); cx.translate(x, y); cx.rotate(Math.PI / 2); cx.fillText(str, 0, 0); cx.restore();
  }
  const colIdx = (side, row) => side < 0 ? 2 - row : 2 + row;
  const cellXY = (R, col, side, row) => ({ x: R.ox + (colIdx(side, row) + 0.5) * R.cs, y: R.top + (col + 0.5) * R.cs });
  function tapCell(R, px, py) {
    const L = toLocal(R, px, py), c = Math.floor((L.x - R.ox) / R.cs), r = Math.floor((L.y - R.top) / R.cs);
    if (c < 0 || c > 4 || c === 2 || r < 0 || r > 9) return null;
    return { col: r, side: c < 2 ? -1 : 1, row: c < 2 ? 2 - c : c - 2 };
  }
  function buyerXY(R, b) {
    const j = ((b.id * 7) % 3 - 1) * R.cs * 0.2;
    return { x: R.ox + R.cs * 2.5 + j, y: R.top + b.x * R.cs };
  }
  const shopGridXY = sh => ({ x: colIdx(sh.side, sh.row) + 0.5, y: sh.col + 0.5 });
  const buyerGridXY = b => ({ x: 2.5 + ((b.id * 7) % 3 - 1) * 0.2, y: b.x });

  // ------------------------------------------------------------ примитивы
  function poly(pts, fill, stroke, lw) {
    cx.beginPath();
    pts.forEach((p, i) => i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1]));
    cx.closePath();
    if (fill) { cx.fillStyle = fill; cx.fill(); }
    if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); }
  }
  function rr(x, y, w, h, r, fill, stroke, lw) {
    cx.beginPath(); cx.roundRect(x, y, w, h, r);
    if (fill) { cx.fillStyle = fill; cx.fill(); }
    if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); }
  }
  function ell(x, y, rx, ry, fill, stroke, lw) {
    cx.beginPath(); cx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    if (fill) { cx.fillStyle = fill; cx.fill(); }
    if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); }
  }
  function hash01(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123; return x - Math.floor(x); }
  function angleLerp(cur, target, t) {
    const diff = (target - cur + Math.PI * 3) % (Math.PI * 2) - Math.PI;
    return cur + diff * Math.min(1, t);
  }
  function makeLightningPts(x0, y0, x1, y1, seed) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 0.001;
    const nx = -dy / len, ny = dx / len;
    const segs = Math.max(3, Math.min(6, Math.round(len * 2.1)));
    const pts = [[x0, y0]];
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      const off = (hash01(seed * 17.3 + i * 3.1) - 0.5) * 0.3;
      pts.push([x0 + dx * t + nx * off, y0 + dy * t + ny * off]);
    }
    pts.push([x1, y1]);
    return pts;
  }

  function auraBuffSet(shops, extraGen) {
    const gens = [];
    for (const sh of shops) {
      if (sh.type === 'gen') {
        const st = C.stats(sh.type, sh.up), p = C.cellPos(sh.col, sh.row);
        gens.push({ x: p.x, lat: sh.side * p.d, r: st.aura.r });
      }
    }
    if (extraGen) {
      const st = C.stats('gen', false), p = C.cellPos(extraGen.col, extraGen.row);
      gens.push({ x: p.x, lat: extraGen.side * p.d, r: st.aura.r });
    }
    const set = new Set();
    if (!gens.length) return set;
    for (const sh of shops) {
      if (sh.type === 'gen') continue;
      const p = C.cellPos(sh.col, sh.row), lat = sh.side * p.d;
      for (const a of gens) {
        if (Math.hypot(a.x - p.x, a.lat - lat) <= a.r + 1e-6) { set.add(sh.id); break; }
      }
    }
    return set;
  }

  // ------------------------------------------------------------ 12 процедурных башен Мастерской
  function drawTowerBase(x, y, s, sh) {
    const out = '#23272c';
    const isUp = !!sh.up;
    const brCol = sh.up === 'a' ? '#f5b82e' : sh.up === 'b' ? '#4ad4ff' : null;
    if (brCol) {
      ell(x, y + s * 0.04, s * 0.44, s * 0.38, brCol + '30', brCol, Math.max(2, s * 0.05));
    }
    ell(x + s * 0.02, y + s * 0.08, s * 0.39, s * 0.33, 'rgba(15,18,22,0.34)');
    rr(x - s * 0.36, y - s * 0.33, s * 0.72, s * 0.66, s * 0.14, isUp ? '#66707a' : '#58626b', out, Math.max(1.4, s * 0.036));
    rr(x - s * 0.30, y - s * 0.27, s * 0.60, s * 0.54, s * 0.1, '#7a8591', '#3b4249', Math.max(0.9, s * 0.022));
    // Болты по углам платформы
    for (const dx of [-0.23, 0.23]) for (const dy of [-0.20, 0.20]) {
      ell(x + s * dx, y + s * dy, Math.max(1.1, s * 0.032), Math.max(1.1, s * 0.032), '#3c434a');
    }
  }

  function drawShop(R, sh, live, ico, rm, aim, opts) {
    opts = opts || {};
    const { x, y } = cellXY(R, sh.col, sh.side, sh.row);
    const s = R.cs;
    const out = '#1f2328';
    const ang = aim ? aim.angle : (sh.side > 0 ? Math.PI : 0);
    const rec = aim ? aim.recoil : 0;

    if (sh.type === 'gen' && !ico && !opts.skipAura) {
      const st = C.stats(sh.type, sh.up);
      cx.save();
      cx.beginPath(); cx.arc(x, y, st.aura.r * s, 0, Math.PI * 2);
      cx.fillStyle = opts.selected ? 'rgba(56,214,196,0.16)' : 'rgba(56,214,196,0.08)';
      cx.fill();
      cx.setLineDash([s * 0.1, s * 0.1]);
      cx.strokeStyle = opts.selected ? '#58f0de' : 'rgba(56,214,196,0.58)';
      cx.lineWidth = opts.selected ? 2.2 : 1.4;
      cx.stroke();
      cx.restore();
    }

    drawTowerBase(x, y, s, sh);

    cx.save();
    cx.translate(x, y);
    const lw = Math.max(1.1, s * 0.03);

    switch (sh.type) {
      case 'mg': {
        cx.rotate(ang);
        const rx = -rec * s * 0.1;
        ell(0, 0, s * 0.22, s * 0.22, '#4c6b50', out, lw);
        rr(rx + s * 0.02, -s * 0.11, s * 0.36, s * 0.07, s * 0.02, '#343a40', out, lw * 0.85);
        rr(rx + s * 0.02,  s * 0.04, s * 0.36, s * 0.07, s * 0.02, '#343a40', out, lw * 0.85);
        if (sh.up === 'b') {
          rr(rx + s * 0.02, -s * 0.055, s * 0.42, s * 0.11, s * 0.02, '#2d3338', out, lw);
        }
        ell(0, 0, s * 0.10, s * 0.10, '#8ba37c', out, lw * 0.8);
        break;
      }
      case 'water': {
        cx.rotate(ang);
        const rx = -rec * s * 0.08;
        rr(-s * 0.22, -s * 0.20, s * 0.34, s * 0.40, s * 0.12, '#2e86c9', out, lw);
        ell(-s * 0.05, -s * 0.04, s * 0.09, s * 0.14, '#7cc6ff');
        rr(rx + s * 0.06, -s * 0.08, s * 0.30, s * 0.16, s * 0.05, '#dceaf5', out, lw);
        rr(rx + s * 0.28, -s * 0.11, s * 0.10, s * 0.22, s * 0.04, '#1b5f94', out, lw * 0.9);
        break;
      }
      case 'glue': {
        ell(0, 0, s * 0.24, s * 0.24, '#d9ab20', out, lw);
        ell(0, 0, s * 0.16, s * 0.16, '#fff080', '#8c6908', lw * 0.8);
        cx.rotate(ang);
        rr(s * 0.08, -s * 0.10, s * 0.26, s * 0.20, s * 0.06, '#f0d040', out, lw * 0.9);
        ell(s * 0.32, 0, s * 0.06, s * 0.10, '#fff7b0', out, lw * 0.7);
        break;
      }
      case 'oil': {
        ell(0, 0, s * 0.24, s * 0.24, '#36302a', out, lw);
        ell(-s * 0.04, -s * 0.04, s * 0.14, s * 0.14, '#544a40');
        cx.rotate(ang);
        rr(s * 0.04, -s * 0.08, s * 0.30, s * 0.16, s * 0.04, '#d96a1c', out, lw * 0.9);
        ell(s * 0.33, 0, s * 0.045, s * 0.075, '#ffb35c', out, lw * 0.7);
        break;
      }
      case 'flame': {
        rr(-s * 0.24, -s * 0.22, s * 0.28, s * 0.44, s * 0.10, '#cc3a20', out, lw);
        rr(-s * 0.16, -s * 0.14, s * 0.12, s * 0.28, s * 0.05, '#ff8e3a');
        cx.rotate(ang);
        rr(s * 0.02, -s * 0.09, s * 0.32, s * 0.18, s * 0.05, '#8c6b3a', out, lw);
        ell(s * 0.35, 0, s * 0.07, s * 0.10, '#ffd24d', '#8c3208', lw * 0.8);
        break;
      }
      case 'shock': {
        ell(0, 0, s * 0.25, s * 0.25, '#2b4775', out, lw);
        ell(0, 0, s * 0.18, s * 0.18, '#4682d9', '#192b4a', lw * 0.8);
        ell(0, 0, s * 0.10, s * 0.10, '#b8f2ff', '#1e4fa3', lw * 0.8);
        // 3 электрода
        for (let i = 0; i < 3; i++) {
          const an = i * (Math.PI * 2 / 3) - Math.PI / 2;
          ell(Math.cos(an) * s * 0.22, Math.sin(an) * s * 0.22, s * 0.05, s * 0.05, '#7de6ff', out, lw * 0.7);
        }
        break;
      }
      case 'acid': {
        ell(0, 0, s * 0.25, s * 0.25, '#466e22', out, lw);
        ell(0, 0, s * 0.18, s * 0.18, '#8be838', '#2d4a14', lw * 0.8);
        ell(-s * 0.05, -s * 0.05, s * 0.06, s * 0.06, '#d9ff9e');
        ell(s * 0.07, s * 0.06, s * 0.04, s * 0.04, '#d9ff9e');
        cx.rotate(ang);
        rr(s * 0.10, -s * 0.07, s * 0.23, s * 0.14, s * 0.04, '#60b822', out, lw * 0.8);
        break;
      }
      case 'bank': {
        rr(-s * 0.24, -s * 0.24, s * 0.48, s * 0.48, s * 0.10, '#d4a017', out, lw);
        rr(-s * 0.17, -s * 0.17, s * 0.34, s * 0.34, s * 0.06, '#ffe066', '#7d5708', lw * 0.8);
        cx.fillStyle = '#5c3d04';
        cx.font = `700 ${Math.max(10, Math.round(s * 0.30))}px Rubik,system-ui,sans-serif`;
        cx.textAlign = 'center'; cx.textBaseline = 'middle';
        cx.fillText('$', 0, 1);
        break;
      }
      case 'sniper': {
        cx.rotate(ang);
        const rx = -rec * s * 0.13;
        ell(0, 0, s * 0.20, s * 0.20, '#3e4d59', out, lw);
        rr(rx - s * 0.04, -s * 0.06, s * 0.50, s * 0.12, s * 0.03, '#252d36', out, lw);
        rr(rx + s * 0.34, -s * 0.08, s * 0.12, s * 0.16, s * 0.02, '#e85a3a', out, lw * 0.8);
        rr(rx + s * 0.02, -s * 0.13, s * 0.18, s * 0.07, s * 0.02, '#78c9ff', out, lw * 0.7);
        break;
      }
      case 'bomb': {
        cx.rotate(ang);
        const rx = -rec * s * 0.11;
        ell(0, 0, s * 0.25, s * 0.25, '#594a3d', out, lw);
        rr(rx - s * 0.06, -s * 0.16, s * 0.42, s * 0.32, s * 0.07, '#3a342f', out, lw);
        rr(rx + s * 0.18, -s * 0.15, s * 0.09, s * 0.30, 0, '#f0b828', out, lw * 0.6);
        ell(rx + s * 0.34, 0, s * 0.06, s * 0.12, '#1a1a1a', out, lw * 0.7);
        break;
      }
      case 'spot': {
        cx.rotate(ang);
        ell(0, 0, s * 0.22, s * 0.22, '#4a4e54', out, lw);
        poly([[s * 0.02, -s * 0.18], [s * 0.30, -s * 0.24], [s * 0.30, s * 0.24], [s * 0.02, s * 0.18]], '#f5e88e', out, lw);
        ell(s * 0.28, 0, s * 0.06, s * 0.20, '#ffffff', '#bfa830', lw * 0.7);
        break;
      }
      case 'gen': {
        ell(0, 0, s * 0.28, s * 0.28, '#286e68', out, lw);
        const rot = live && !rm ? (Date.now() / 420) % (Math.PI * 2) : 0.4;
        cx.rotate(rot);
        for (let i = 0; i < 4; i++) {
          cx.rotate(Math.PI / 2);
          rr(-s * 0.05, -s * 0.24, s * 0.10, s * 0.18, s * 0.03, '#4ef0dc', out, lw * 0.7);
        }
        ell(0, 0, s * 0.10, s * 0.10, '#fff078', out, lw * 0.8);
        break;
      }
    }
    cx.restore();

    // Компактный значок ветки на 2-м уровне
    if (sh.up) {
      const gx = x + s * 0.28, gy = y - s * 0.26, gr = Math.max(4.5, s * 0.11);
      const col = sh.up === 'a' ? '#f5b82e' : '#4ad4ff';
      ell(gx, gy, gr, gr, col, out, Math.max(1.1, s * 0.026));
      cx.fillStyle = '#1d1e20';
      cx.font = `800 ${Math.max(7, Math.round(gr * 1.4))}px Rubik,system-ui,sans-serif`;
      cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText(sh.up.toUpperCase(), gx, gy + 0.5);
    }
  }

  // ------------------------------------------------------------ двор и дорога (Мастерская)
  function drawSpecialTile(R, tile) {
    const spec = C.TILES[tile.kind];
    if (!spec) return;
    const s = R.cs;
    const p = cellXY(R, tile.col, tile.side, tile.row);
    const x0 = p.x - s * 0.47, y0 = p.y - s * 0.47, sz = s * 0.94;
    cx.save();
    rr(x0, y0, sz, sz, s * 0.12, spec.color + '2c', spec.color, Math.max(1.8, s * 0.045));
    cx.fillStyle = spec.color;
    cx.font = `800 ${Math.max(9.5, Math.round(s * 0.28))}px Rubik,system-ui,sans-serif`;
    cx.textAlign = 'center'; cx.textBaseline = 'middle';
    T(R, spec.icon, p.x, p.y);
    cx.restore();
  }

  function drawTeamRibbon(R, text, px, py, s, col, outC) {
    cx.save();
    cx.font = `700 ${Math.max(9.5, Math.round(s * 0.25))}px Rubik,system-ui,sans-serif`;
    const tw = cx.measureText(text).width + 14;
    const bh = Math.max(16, s * 0.42);
    if (R.hor) {
      cx.translate(px, py + bh * 0.25);
      cx.rotate(Math.PI / 2);
      rr(-tw / 2, -bh / 2, tw, bh, bh / 2, col, outC, 1.3);
      cx.fillStyle = '#fffaf0';
      cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText(text, 0, 0.5);
    } else {
      rr(px - tw / 2, py, tw, bh, bh / 2, col, outC, 1.3);
      cx.fillStyle = '#fffaf0';
      cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText(text, px, py + bh / 2 + 0.5);
    }
    cx.restore();
  }

  function drawWorkshopLane(R, g, si) {
    const s = R.cs, W = s * 5, H = s * R.units;
    const isBattle = g.phase === 'day';
    const out = '#23282e';

    // Бетонный двор (внешняя плита)
    rr(R.ox, R.oy, W, H, s * 0.24, '#8d969e', '#3a4147', 2);

    // Плитки площадок под башни (2 слева + 2 справа)
    for (let r = 0; r < 10; r++) {
      for (const c of [0, 1, 3, 4]) {
        const light = (r + c) % 2 === 0;
        const px = R.ox + c * s, py = R.top + r * s;
        cx.fillStyle = light ? '#b4bcc2' : '#a4adb5';
        cx.fillRect(px + 1, py + 1, s - 2, s - 2);
        cx.strokeStyle = 'rgba(42,48,54,0.22)';
        cx.lineWidth = 0.8;
        cx.strokeRect(px + 0.5, py + 0.5, s - 1, s - 1);
      }
    }

    // Асфальтовая дорога в центре
    const rx = R.ox + s * 2, ry = R.top, rw = s, rh = s * 10;
    cx.fillStyle = '#3b4147';
    cx.fillRect(rx, ry, rw, rh);
    // Бордюры
    cx.fillStyle = '#d4aa30';
    for (let k = 0; k < 20; k++) {
      if (k % 2 === 0) {
        cx.fillRect(rx - 1, ry + k * s * 0.5, 3, s * 0.35);
        cx.fillRect(rx + rw - 2, ry + k * s * 0.5, 3, s * 0.35);
      }
    }
    // Пунктирная разметка
    cx.save();
    cx.strokeStyle = '#f2d36b';
    cx.lineWidth = Math.max(1.2, s * 0.045);
    cx.setLineDash([s * 0.28, s * 0.28]);
    cx.beginPath(); cx.moveTo(rx + rw / 2, ry); cx.lineTo(rx + rw / 2, ry + rh); cx.stroke();
    cx.restore();

    // Северный въезд (металлические ворота)
    rr(rx - s * 0.25, R.oy + s * 0.14, rw + s * 0.5, s * 0.62, s * 0.08, '#4a5259', out, 1.5);
    cx.fillStyle = '#f0c440';
    for (let i = 0; i < 4; i++) {
      cx.fillRect(rx - s * 0.15 + i * s * 0.36, R.oy + s * 0.62, s * 0.22, s * 0.1);
    }
    if (isBattle) {
      drawTeamRibbon(R, si === 0 ? 'Ваша линия' : 'Соперник', R.ox + s * 2.5, R.oy + s * 0.04, s, SIDEC[si], out);
    } else {
      drawTeamRibbon(R, si === 0 ? 'Ваше поле' : 'Соперник (прошлая волна)', R.ox + s * 2.5, R.oy + s * 0.04, s, SIDEC[si], out);
    }

    // Особые клетки карты
    for (const tile of (g.tiles || [])) drawSpecialTile(R, tile);
  }

  // ------------------------------------------------------------ 13 процедурных врагов
  function drawBuyer(R, b, now, ico, rm) {
    const p = ico ? { x: R.ox + R.cs * 2.5, y: R.top + b.x * R.cs } : buyerXY(R, b);
    const s = R.cs;
    const rad = Math.max(4.5, SIZE[b.type] * s);
    const col = BC[b.type] || '#6b7780';
    const out = '#1a1e22';
    const lw = Math.max(1.1, s * 0.032);
    const isMerc = !!B.buyers[b.type].mercOnly && b.type !== 'mini';

    // Тень
    ell(p.x, p.y + rad * 0.28, rad * 0.92, rad * 0.65, 'rgba(0,0,0,0.3)');

    // Ореолы статусов под юнитом
    if (!ico) {
      if (b.wetT > 0) ell(p.x, p.y, rad * 1.24, rad * 1.15, 'rgba(56,168,232,0.28)', '#38a8e8', 1.2);
      if (b.oilT > 0) ell(p.x, p.y, rad * 1.22, rad * 1.12, 'rgba(30,24,18,0.45)', '#f08c28', 1.1);
      if (b.spotted) ell(p.x, p.y, rad * 1.42, rad * 1.32, 'rgba(255,248,160,0.28)', '#fff79e', 1.8);
    }

    cx.save();
    cx.translate(p.x, p.y);
    const fill = b.hit ? '#fff5dc' : col;

    if (b.type === 'tank' || b.type === 'juggernaut') {
      rr(-rad * 0.95, -rad * 0.85, rad * 0.34, rad * 1.7, rad * 0.12, '#22262a', out, lw);
      rr(rad * 0.61, -rad * 0.85, rad * 0.34, rad * 1.7, rad * 0.12, '#22262a', out, lw);
      rr(-rad * 0.72, -rad * 0.82, rad * 1.44, rad * 1.64, rad * 0.2, fill, isMerc ? '#ffd14a' : out, isMerc ? lw * 1.4 : lw);
      ell(0, -rad * 0.08, rad * 0.48, rad * 0.48, b.type === 'tank' ? '#6b7580' : '#b8945a', out, lw);
      rr(-rad * 0.13, rad * 0.1, rad * 0.26, rad * 0.86, rad * 0.06, '#2f343a', out, lw);
    } else if (b.type === 'armored' || b.type === 'shield') {
      rr(-rad * 0.82, -rad * 0.82, rad * 1.64, rad * 1.64, rad * 0.22, fill, isMerc ? '#ffd14a' : out, isMerc ? lw * 1.4 : lw);
      rr(-rad * 0.55, -rad * 0.42, rad * 1.1, rad * 0.45, rad * 0.08, '#9eb4c9', out, lw * 0.7);
      if (b.type === 'shield') {
        rr(-rad * 0.95, rad * 0.45, rad * 1.9, rad * 0.38, rad * 0.1, '#78c9ff', '#1b3d5c', lw);
      }
    } else if (b.type === 'medic') {
      ell(0, 0, rad, rad, fill, out, lw);
      rr(-rad * 0.22, -rad * 0.58, rad * 0.44, rad * 1.16, 0, '#d9382e');
      rr(-rad * 0.58, -rad * 0.22, rad * 1.16, rad * 0.44, 0, '#d9382e');
    } else if (b.type === 'splitter' || b.type === 'matryoshka') {
      ell(0, 0, rad, rad, fill, isMerc ? '#ffd14a' : out, lw * 1.2);
      cx.strokeStyle = '#fff5f9';
      cx.lineWidth = Math.max(1.2, rad * 0.18);
      cx.beginPath(); cx.moveTo(-rad * 0.78, 0); cx.lineTo(rad * 0.78, 0); cx.stroke();
      ell(0, -rad * 0.38, rad * 0.32, rad * 0.22, '#ffd6ec');
    } else if (b.type === 'jammer') {
      ell(0, 0, rad, rad, fill, '#b88cff', lw * 1.4);
      cx.strokeStyle = '#dfbdff';
      cx.lineWidth = Math.max(1.2, rad * 0.15);
      cx.beginPath(); cx.arc(0, 0, rad * 0.55, 0, Math.PI * 2); cx.stroke();
      ell(0, 0, rad * 0.22, rad * 0.22, '#fff');
    } else if (b.type === 'kamikaze') {
      poly([[0, rad * 1.05], [-rad * 0.85, -rad * 0.75], [rad * 0.85, -rad * 0.75]], fill, '#ffd14a', lw * 1.3);
      ell(0, -rad * 0.1, rad * 0.28, rad * 0.28, '#fff080');
    } else {
      ell(0, 0, rad, rad, fill, isMerc ? '#ffd14a' : out, isMerc ? lw * 1.3 : lw);
      if (b.type === 'runner' || b.type === 'booster') {
        poly([[0, rad * 0.5], [-rad * 0.45, -rad * 0.35], [rad * 0.45, -rad * 0.35]], '#fff3c4');
      }
    }
    cx.restore();

    if (ico) return;

    // Статусные мини-метки на враге
    if (b.burnT > 0 && !rm) {
      ell(p.x + rad * 0.55, p.y - rad * 0.55, rad * 0.32, rad * 0.42, '#ff7d24');
    }
    if (b.poisonT > 0 || b.corrode > 0) {
      ell(p.x - rad * 0.55, p.y - rad * 0.55, rad * 0.26, rad * 0.26, '#96f23d', '#2d4a14', 0.8);
    }
    if (b.stunT > 0) {
      cx.fillStyle = '#8ef0ff';
      cx.font = `700 ${Math.max(8, Math.round(rad * 0.9))}px system-ui,sans-serif`;
      cx.textAlign = 'center'; cx.textBaseline = 'bottom';
      cx.fillText('⚡', p.x, p.y - rad - 3);
    }

    // Полоска здоровья + точка брони
    const bw = Math.max(12, rad * 2.15), bh = Math.max(2.6, s * 0.085);
    const bx = p.x - bw / 2, by = p.y - rad - bh - 2.5;
    const f = Math.max(0, Math.min(1, b.left / Math.max(0.01, b.desire)));
    cx.fillStyle = 'rgba(12,14,16,0.8)';
    cx.fillRect(bx - 0.5, by - 0.5, bw + 1, bh + 1);
    cx.fillStyle = f < 0.3 ? '#eb4c3c' : f < 0.6 ? '#f2b838' : '#5cd64c';
    cx.fillRect(bx, by, bw * f, bh);
    const armCol = (C.ARMOR[B.buyers[b.type].armor] || {}).color || '#888';
    ell(bx - 2.5, by + bh / 2, 2.2, 2.2, armCol, '#111', 0.6);
  }

  // ------------------------------------------------------------ База (снизу линии)
  function drawCouncil(R, side, si, g) {
    const s = R.cs, W = s * 5, y0 = R.cb + s * 0.1;
    const comp = R.units < 12;
    const h = comp ? s * 1.15 : s * 1.75;
    const out = '#1f2328', ec = SIDEC[si];
    const armLv = side.upg.authority || 0;
    const turLv = side.upg.reception || 0;
    const repLv = side.upg.heralds || 0;

    rr(R.ox + s * 0.45, y0, s * 4.1, h, s * 0.18, '#535d66', armLv > 0 ? '#f0c440' : out, armLv >= 2 ? 2.6 : 1.8);
    rr(R.ox + s * 0.62, y0 + s * 0.14, s * 3.76, h - s * 0.28, s * 0.12, '#6d7882', ec, 2);

    // Детали апгрейдов Базы
    const kx = R.ox + s * 2.5;
    ell(kx, y0 + h * 0.42, s * 0.32, s * 0.32, ec, out, 1.5);
    if (turLv > 0) ell(kx, y0 + h * 0.42, s * 0.16, s * 0.16, '#ffd24d', out, 1);
    if (repLv > 0) {
      cx.fillStyle = '#5bf59c';
      cx.fillRect(R.ox + s * 0.85, y0 + h * 0.42 - s * 0.06, s * 0.32, s * 0.12);
      cx.fillRect(R.ox + s * 0.95, y0 + h * 0.42 - s * 0.16, s * 0.12, s * 0.32);
    }
    cx.fillStyle = '#fffaf0';
    cx.font = `700 ${Math.max(9.5, Math.round(s * 0.26))}px Rubik,system-ui,sans-serif`;
    cx.textAlign = 'center'; cx.textBaseline = 'middle';
    if (!comp || !R.hor) T(R, 'БАЗА', kx, y0 + h * 0.42);

    const cn = side.council;
    if (g.phase !== 'day' || !cn) return;
    const q = (cn.serving ? [cn.serving] : []).concat(cn.queue), rad = s * 0.11;
    q.slice(0, 12).forEach((b, i) => {
      const col = i % 6, row = Math.floor(i / 6);
      const qx = R.ox + s * (1.35 + col * 0.44);
      const qy = y0 + h * 0.78 + row * s * 0.22;
      ell(qx, qy, rad, rad, BC[b.type] || '#888', '#ff4a3a', 1.4);
    });
    if (cn.final != null && !cn.done) {
      drawTeamRibbon(R, 'Штурм: ' + Math.ceil(cn.final) + ' с', kx, y0 + h - s * 0.46, s, '#8a241b', '#ff8a7a');
    } else if (cn.done) {
      drawTeamRibbon(R, 'Отбито', kx, y0 + h - s * 0.46, s, '#224a24', '#6cc464');
    }
  }

  // ------------------------------------------------------------ дым / глушилка
  function drawSmokeCloud(x, y, s, now, seed, rm) {
    const puffs = [[-0.22, -0.14, 0.26], [0.22, -0.16, 0.24], [0, -0.22, 0.28], [-0.24, 0.12, 0.24], [0.22, 0.12, 0.26], [0, 0.04, 0.32]];
    for (let i = 0; i < puffs.length; i++) {
      const [ox, oy, rr2] = puffs[i];
      const wobble = rm ? 0 : Math.sin(now / 260 + seed * 3 + i) * s * 0.03;
      ell(x + ox * s + wobble, y + oy * s, rr2 * s, rr2 * s * 0.9, 'rgba(62,48,92,0.58)');
    }
    cx.fillStyle = '#e5d4ff';
    cx.font = `700 ${Math.max(10, Math.round(s * 0.28))}px Rubik,system-ui,sans-serif`;
    cx.textAlign = 'center'; cx.textBaseline = 'middle';
    cx.fillText('ЭМИ', x, y);
  }

  // ------------------------------------------------------------ отрисовка линии целиком
  function drawStreet(R, now, state, rm, dtSim) {
    const { g, sel, previewType } = state;
    const s = R.cs, si = R.si, side = g.sides[si], mine = si === 0;
    const W = s * 5;
    drawWorkshopLane(R, g, si);

    const displayShops = (g.phase === 'morning' && si === 1 && g.snap && g.snap[1]) ? g.snap[1].shops : side.shops;
    const selShop = mine && sel && g.phase === 'morning' ? C.shopAt(side, sel.col, sel.side, sel.row) : null;
    if (mine && sel && g.phase === 'morning') {
      const p = cellXY(R, sel.col, sel.side, sel.row);
      rr(p.x - s * 0.47, p.y - s * 0.47, s * 0.94, s * 0.94, s * 0.11, 'rgba(255,255,255,0.28)', '#1d2a14', Math.max(2, s * 0.055));
    }

    const hoverEmpty = mine && g.phase === 'morning' && state.brushId && state.hoverCell &&
      !C.shopAt(side, state.hoverCell.col, state.hoverCell.side, state.hoverCell.row);
    const ghostCell = hoverEmpty ? state.hoverCell : (mine && sel && g.phase === 'morning' && !selShop && previewType ? sel : null);
    const ghostType = hoverEmpty ? state.brushId : (ghostCell ? previewType : null);

    if (hoverEmpty) {
      const p = cellXY(R, state.hoverCell.col, state.hoverCell.side, state.hoverCell.row);
      const canBuy = side.coins >= B.shops[ghostType].cost;
      rr(p.x - s * 0.47, p.y - s * 0.47, s * 0.94, s * 0.94, s * 0.11,
        canBuy ? 'rgba(90,220,120,0.26)' : 'rgba(235,85,72,0.26)',
        canBuy ? '#66f28a' : '#ff7b6b', Math.max(2, s * 0.055));
    }

    const previewGen = ghostCell && ghostType === 'gen' ? ghostCell : null;
    const buffedIds = auraBuffSet(displayShops, previewGen);

    if (selShop) {
      const p = cellXY(R, selShop.col, selShop.side, selShop.row);
      const st = C.stats(selShop.type, selShop.up);
      const tile = C.tileAt(g.tiles, selShop.col, selShop.side, selShop.row);
      const rMul = tile && C.TILES[tile.kind].rangeMul ? C.TILES[tile.kind].rangeMul : 1;
      if (st.range > 0) {
        cx.save(); cx.beginPath(); cx.rect(R.ox, R.top, W, s * 10); cx.clip();
        cx.beginPath(); cx.arc(p.x, p.y, st.range * rMul * s, 0, Math.PI * 2);
        cx.fillStyle = 'rgba(255,255,255,0.18)'; cx.fill();
        cx.setLineDash([s * 0.12, s * 0.1]); cx.strokeStyle = '#fff'; cx.lineWidth = 2; cx.stroke(); cx.restore();
      }
    }
    if (ghostCell && ghostType) {
      const p = cellXY(R, ghostCell.col, ghostCell.side, ghostCell.row);
      const pst = C.stats(ghostType, false);
      const tile = C.tileAt(g.tiles, ghostCell.col, ghostCell.side, ghostCell.row);
      const tSpec = tile ? C.TILES[tile.kind] : null;
      if (ghostType === 'gen') {
        cx.beginPath(); cx.arc(p.x, p.y, (pst.aura.r + ((tSpec && tSpec.auraAdd) || 0)) * s, 0, Math.PI * 2);
        cx.fillStyle = 'rgba(56,214,196,0.16)'; cx.fill();
        cx.setLineDash([s * 0.11, s * 0.09]); cx.strokeStyle = '#58f0de'; cx.lineWidth = 2.1; cx.stroke(); cx.setLineDash([]);
      } else if (pst.range > 0) {
        cx.save(); cx.beginPath(); cx.rect(R.ox, R.top, W, s * 10); cx.clip();
        cx.beginPath(); cx.arc(p.x, p.y, pst.range * ((tSpec && tSpec.rangeMul) || 1) * s, 0, Math.PI * 2);
        cx.fillStyle = 'rgba(255,255,255,0.16)'; cx.fill();
        cx.setLineDash([s * 0.12, s * 0.1]); cx.strokeStyle = '#fff'; cx.lineWidth = 2; cx.stroke(); cx.restore();
      }
    }

    for (const sh of displayShops) {
      if (!buffedIds.has(sh.id)) continue;
      const p = cellXY(R, sh.col, sh.side, sh.row);
      ell(p.x, p.y, s * 0.46, s * 0.46, 'rgba(78,240,220,0.2)', '#4ef0dc', 1.5);
    }

    const live = g.phase === 'day' && side.street;
    const rtById = live ? new Map() : null;
    if (live) {
      for (const s2 of side.street.shops) {
        const sh = s2.ref;
        rtById.set(sh.id, s2);
        if (s2.type === 'gen') continue;
        const key = si + ':' + sh.id;
        let a = aims.get(key);
        const idleA = sh.side > 0 ? Math.PI : 0;
        if (!a) { a = { angle: idleA, recoil: 0, fireSeen: 0 }; aims.set(key, a); }
        const tg = s2.targets.filter(b => b.state === 'walking');
        if (tg.length && s2.smokeT <= 0) {
          const p0 = cellXY(R, sh.col, sh.side, sh.row), p1 = buyerXY(R, tg[0]);
          a.angle = angleLerp(a.angle, Math.atan2(p1.y - p0.y, p1.x - p0.x), Math.min(1, dtSim * 14));
        }
        if (s2.fireSeq > a.fireSeen) {
          a.fireSeen = s2.fireSeq;
          a.recoil = 1;
          if (mine && typeof SFX !== 'undefined') SFX.shoot(s2.type);
          const p0 = shopGridXY(sh);
          if (s2.lastFireKind === 'chain' && s2.lastTargets.length) {
            const segs = [];
            let prev = p0;
            for (const bt of s2.lastTargets) {
              const pt = buyerGridXY(bt);
              segs.push(makeLightningPts(prev.x, prev.y, pt.x, pt.y, s2.fireSeq + bt.id));
              prev = pt;
            }
            bursts.push({ si, kind: 'chain', segs, t: 0, dur: 0.24 });
          } else if (s2.lastFireKind === 'flame' || s2.lastFireKind === 'glue' || s2.lastFireKind === 'water') {
            bursts.push({ si, kind: s2.lastFireKind, x: p0.x, y: p0.y, r: s2.range, t: 0, dur: 0.28 });
          }
        }
        a.recoil = Math.max(0, a.recoil - dtSim * 6);
      }

      for (const imp of side.street.impacts) {
        if (imp.id <= seenImpact[si]) continue;
        seenImpact[si] = imp.id;
        const gx = 2.5 + ((imp.tgId * 7) % 3 - 1) * 0.2;
        if (imp.kind === 'comboFire' || imp.kind === 'comboBlast') {
          bursts.push({ si, kind: 'comboFire', x: gx, y: imp.x, r: imp.r || 0.85, t: 0, dur: 0.36 });
        } else if (imp.kind === 'comboShock') {
          bursts.push({ si, kind: 'comboShock', x: gx, y: imp.x, r: imp.r || 0.78, t: 0, dur: 0.30 });
        } else if (imp.r > 0) {
          bursts.push({ si, kind: imp.kind, x: gx, y: imp.x, r: imp.r, t: 0, dur: 0.26 });
        }
      }
    }

    // Лучи Прожектора (под башнями)
    if (live) {
      for (const s2 of side.street.shops) {
        if (!s2.st.spotlight || s2.smokeT > 0 || !s2.targets.length) continue;
        const p0 = cellXY(R, s2.ref.col, s2.ref.side, s2.ref.row);
        for (const tg of s2.targets) {
          const p1 = buyerXY(R, tg);
          cx.save();
          cx.strokeStyle = 'rgba(255,248,150,0.45)';
          cx.lineWidth = Math.max(5, s * 0.22);
          cx.beginPath(); cx.moveTo(p0.x, p0.y); cx.lineTo(p1.x, p1.y); cx.stroke();
          cx.strokeStyle = 'rgba(255,255,230,0.85)';
          cx.lineWidth = Math.max(2, s * 0.08);
          cx.beginPath(); cx.moveTo(p0.x, p0.y); cx.lineTo(p1.x, p1.y); cx.stroke();
          cx.restore();
        }
      }
    }

    for (const sh of displayShops) {
      const aim = live ? aims.get(si + ':' + sh.id) : null;
      const isSelGen = selShop && selShop.id === sh.id && sh.type === 'gen';
      drawShop(R, sh, live, false, rm, aim, { selected: isSelGen });
      const s2 = rtById ? rtById.get(sh.id) : null;
      if (s2 && s2.smokeT > 0) {
        const p = cellXY(R, sh.col, sh.side, sh.row);
        drawSmokeCloud(p.x, p.y, s, now, sh.id, rm);
      }
    }

    if (ghostCell && ghostType) {
      cx.save();
      cx.globalAlpha = 0.68;
      drawShop(R, { type: ghostType, up: false, col: ghostCell.col, side: ghostCell.side, row: ghostCell.row }, false, false, true, null, { skipAura: true });
      cx.restore();
    }

    drawCouncil(R, side, si, g);
    if (!live) return;

    const st = side.street;
    for (const b of st.active) drawBuyer(R, b, now, false, rm);

    // Вспышки и комбо-взрывы
    cx.lineCap = 'round'; cx.lineJoin = 'round';
    if (!rm) {
      for (const b of bursts) {
        if (b.si !== si) continue;
        const p = Math.min(1, b.t / b.dur), inv = 1 - p;
        if (b.kind === 'chain') {
          for (const seg of b.segs) {
            cx.strokeStyle = `rgba(56,168,232,${0.92 * inv})`;
            cx.lineWidth = Math.max(2.6, s * 0.12 * inv + 1);
            cx.beginPath();
            seg.forEach(([px, py], i) => i ? cx.lineTo(R.ox + px * s, R.top + py * s) : cx.moveTo(R.ox + px * s, R.top + py * s));
            cx.stroke();
            cx.strokeStyle = `rgba(255,255,255,${inv})`;
            cx.lineWidth = Math.max(1.2, s * 0.045 * inv);
            cx.stroke();
          }
        } else {
          const bx = R.ox + b.x * s, by = R.top + b.y * s;
          const rCur = b.r * s * (0.28 + 0.72 * p);
          const colMap = {
            flame: `rgba(255,112,32,${0.32 * inv})`,
            glue: `rgba(240,210,50,${0.32 * inv})`,
            water: `rgba(72,186,255,${0.28 * inv})`,
            oil: `rgba(54,42,32,${0.38 * inv})`,
            acid: `rgba(140,235,56,${0.34 * inv})`,
            bomb: `rgba(255,132,38,${0.4 * inv})`,
            comboFire: `rgba(255,88,20,${0.55 * inv})`,
            comboShock: `rgba(72,226,255,${0.52 * inv})`,
          };
          cx.beginPath(); cx.arc(bx, by, rCur, 0, Math.PI * 2);
          cx.fillStyle = colMap[b.kind] || `rgba(255,200,120,${0.3 * inv})`;
          cx.fill();
          cx.strokeStyle = b.kind === 'comboFire' ? `rgba(255,232,96,${inv})` : b.kind === 'comboShock' ? `rgba(220,252,255,${inv})` : `rgba(255,255,255,${0.55 * inv})`;
          cx.lineWidth = Math.max(1.6, s * (b.kind.startsWith('combo') ? 0.1 : 0.055) * inv);
          cx.stroke();
        }
      }

      // Снаряды
      for (const pr of st.projs || []) {
        const p = Math.max(0, Math.min(1, pr.t / pr.dur));
        const p0 = shopGridXY(pr.shop.ref);
        const p1 = (pr.tg && pr.tg.state === 'walking') ? buyerGridXY(pr.tg) : { x: 2.5, y: pr.hitX };
        const gx = p0.x + (p1.x - p0.x) * p, gy = p0.y + (p1.y - p0.y) * p;
        const px = R.ox + gx * s, py = R.top + gy * s;
        if (pr.kind === 'bomb') {
          const elev = Math.sin(Math.PI * p) * s * 0.36;
          ell(px, py + s * 0.04, s * 0.09, s * 0.05, 'rgba(0,0,0,0.28)');
          ell(px, py - elev, s * 0.12, s * 0.12, '#2d3136', '#f0b828', 1.3);
        } else if (pr.kind === 'sniper') {
          const tx = R.ox + (p0.x + (p1.x - p0.x) * Math.max(0, p - 0.5)) * s;
          const ty = R.top + (p0.y + (p1.y - p0.y) * Math.max(0, p - 0.5)) * s;
          cx.strokeStyle = pr.isCrit ? '#ffe44d' : '#ff7b52';
          cx.lineWidth = Math.max(2.4, s * 0.09);
          cx.beginPath(); cx.moveTo(tx, ty); cx.lineTo(px, py); cx.stroke();
        } else if (pr.kind === 'coin') {
          ell(px, py, s * 0.08, s * 0.08, '#ffd43b', '#8c5d04', 1);
        } else {
          const dotCol = { water: '#4db8ff', glue: '#f5dc42', oil: '#3b3026', acid: '#8ef03c', bullet: '#fff4c2' }[pr.kind] || '#fff';
          ell(px, py, s * 0.075, s * 0.075, dotCol, '#1d2226', 0.9);
        }
      }
    }

    // Всплывающие +золото / прорыв
    for (const f of g.fx) if (f.side === si) {
      const a = Math.max(0, 1 - f.t / 1.6);
      const y = R.top + Math.min(f.x, 10) * s - (rm ? s * 0.3 : f.t * s * 0.9);
      const x = R.ox + s * 2.5 + s * 0.6;
      cx.globalAlpha = a;
      cx.font = `700 ${Math.max(11, s * 0.32)}px Rubik,system-ui,sans-serif`;
      if (f.kind === 'coin') {
        cx.textAlign = 'left';
        cx.fillStyle = '#4a3000'; T(R, '+' + fmt(f.v), x + 1, y + 1);
        cx.fillStyle = '#ffd34d'; T(R, '+' + fmt(f.v), x, y);
      } else {
        cx.textAlign = 'center';
        cx.fillStyle = '#ffdfd9'; T(R, 'прорыв!', R.ox + s * 2.5, R.cb - f.t * s * 0.45);
      }
      cx.globalAlpha = 1;
    }
  }

  // Мини-иконки для карточек, шторок и справки
  function icon(kind, type, up) {
    const key = kind + ':' + type + ':' + (up || '');
    if (ICONS[key]) return ICONS[key];
    const N = 84, c = document.createElement('canvas'); c.width = c.height = N;
    const prev = cx; cx = c.getContext('2d');
    try {
      if (kind === 't') {
        const cs = N / 1.05;
        drawShop({ cs, ox: N / 2 - 3.5 * cs, top: N / 2 - 0.5 * cs, oy: 0 }, { type, up: up || false, col: 0, side: 1, row: 1 }, false, true, true);
      } else {
        const d = B.buyers[type].desire;
        const cs = N * 0.25 / (SIZE[type] || 0.16);
        drawBuyer({ cs, ox: N / 2 - 2.5 * cs, top: N / 2 - 0.5 * cs, oy: 0 }, { type, id: 1, x: 0.5, left: d, desire: d, slow: 1, hit: false, burnT: 0, poisonT: 0, corrode: 0, wetT: 0, oilT: 0, stunT: 0, spotted: false }, 0, true, true);
      }
    } finally { cx = prev; }
    return ICONS[key] = c.toDataURL();
  }
  const img = (kind, type, up, size) => `<img class="ic" src="${icon(kind, type, up)}" width="${size}" height="${size}" alt="">`;

  function advanceVfx(dtSim, rm) {
    if (dtSim <= 0) return;
    if (rm) { clearVfx(); return; }
    bursts = bursts.filter(b => { b.t += dtSim; return b.t < b.dur; });
  }

  function draw(now) {
    if (!cv || !cx) return;
    const state = getState();
    const g = state.g;
    if (!g) return;
    const dtRaw = Math.min(0.12, Math.max(0, (now - (lastNow || now)) / 1000));
    lastNow = now;
    const dtSim = (g.phase === 'day' && !state.paused) ? dtRaw * (state.speed || 1) : 0;
    if (g !== lastGameRef || g.phase !== lastPhase || g.day !== lastDayNum || g.phase !== 'day' || g.dayTime < lastDayTime) {
      clearVfx();
    }
    lastGameRef = g; lastPhase = g.phase; lastDayNum = g.day;
    lastDayTime = g.phase === 'day' ? g.dayTime : -1;

    const rm = reducedMotion();
    advanceVfx(dtSim, rm);

    const dpr = Math.min(devicePixelRatio || 1, 2), W = cv.clientWidth || 390, H = cv.clientHeight || 550;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx.clearRect(0, 0, W, H);
    cx.fillStyle = '#1b2228';
    cx.fillRect(0, 0, W, H);

    for (const R of rects(state)) {
      cx.save();
      if (R.hor) { cx.translate(R.sx, R.sy + R.cs * 5); cx.rotate(-Math.PI / 2); }
      else cx.translate(R.sx, R.sy);
      drawStreet(R, now, state, rm, dtSim);
      cx.restore();
    }
  }

  return { SC, BC, SIDEC, SIZE, init, rects, toLocal, T, colIdx, cellXY, tapCell, buyerXY, icon, img, draw };
})();
