// Отрисовка поля, башен, врагов, Короля, снарядов и иконок на canvas.
const Render = (function () {
  'use strict';
  const C = Core, B = C.BAL;
  if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
  }

  const SC = { crossbow: '#2f6f5a', catapult: '#b9472a', stone: '#8a6a44', mage: '#7d4cc0', frost: '#5aa7d6', banner: '#d4a017' };
  const BC = { goblin: '#5a8f24', wolf: '#7d7468', berserk: '#a8582a', shaman: '#3f6b5e', knight: '#8c96a3', warlock: '#5b2c91', ghost: '#bfe3f5', golem: '#7a7062', boss: '#5e7a4a' };
  const SIDEC = ['#2e5aa8', '#b8322a'];
  const SIZE = { goblin: 0.15, wolf: 0.15, berserk: 0.18, shaman: 0.17, knight: 0.19, warlock: 0.19, ghost: 0.17, golem: 0.27, boss: 0.31 };
  const ENEMY_SCALE = { goblin: 0.80, wolf: 0.86, berserk: 0.96, shaman: 0.96, knight: 0.98, warlock: 0.98 };
  const FIRE_CD = { crossbow: 0.42, catapult: 0.95, mage: 0.58, frost: 0.65, stone: 0.72 };
  const fmt = n => Math.floor(n + 1e-6);

  const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const atlasImg = typeof Image !== 'undefined' ? new Image() : null;
  let atlasReady = false;
  let onReadyCb = null;
  const RECTS = (typeof ATLAS_DATA !== 'undefined' && ATLAS_DATA.rects) ? ATLAS_DATA.rects : {};

  let cv = null, cx = null, getState = () => ({ g: null, view: 'mine', sel: null, previewType: null, speed: 1, paused: false });
  const ICONS = {};
  let terrainCache = { key: '', canvas: null, padX: 0, padY: 0 };

  // Визуальное состояние анимации башен, летящих снарядов и вспышек (не влияет на src/core.js)
  const aims = new Map();
  let projs = [];
  let bursts = [];
  let lastNow = 0;
  let lastDayTime = -1;
  let lastDayNum = -1;
  let lastPhase = null;
  let lastGameRef = null;

  function clearVfx() {
    aims.clear();
    projs = [];
    bursts = [];
  }

  function init(canvas, stateFn, onReady) {
    cv = canvas;
    cx = cv.getContext('2d');
    if (typeof stateFn === 'function') getState = stateFn;
    onReadyCb = typeof onReady === 'function' ? onReady : null;
    if (atlasImg && typeof ATLAS_DATA !== 'undefined' && ATLAS_DATA.uri) {
      atlasImg.onload = () => {
        atlasReady = true;
        for (const k in ICONS) delete ICONS[k];
        if (onReadyCb) onReadyCb();
      };
      atlasImg.src = ATLAS_DATA.uri;
      if (atlasImg.complete && atlasImg.naturalWidth > 0 && !atlasReady) {
        atlasReady = true;
        for (const k in ICONS) delete ICONS[k];
        if (onReadyCb) onReadyCb();
      }
    }
    clearVfx();
  }

  function drawSprite(key, ctx, x, y, w, h) {
    const r = RECTS[key];
    if (!r || !atlasReady || !atlasImg) return false;
    ctx.drawImage(atlasImg, r[0], r[1], r[2], r[3], x, y, w, h);
    return true;
  }

  // ------------------------------------------------------------ геометрия поля
  // Улица рисуется в локальных координатах «сверху вниз» (ширина 5 клеток, длина units).
  // На низком экране она поворачивается и идёт слева направо.
  function rects(st) {
    const { g, view } = st || getState();
    const W = cv.clientWidth, H = cv.clientHeight, pad = 6, gap = 10;
    const show = view === 'both' ? [0, 1] : view === 'mine' ? [0] : [1], n = show.length;
    const units = 10 + 0.85 + (g.phase === 'day' ? 2.35 : 1.25);
    const cw = (W - pad * 2 - gap * (n - 1)) / n, ch = (H - pad * 2 - gap * (n - 1)) / n;
    const csV = Math.min(cw / 5, (H - pad * 2) / units), csH = Math.min((W - pad * 2) / units, ch / 5);
    const hor = csH > csV * 1.25;
    return show.map((si, k) => {
      const cs = hor ? csH : csV;
      const sx = hor ? pad + (W - pad * 2 - cs * units) / 2 : pad + k * (cw + gap) + (cw - cs * 5) / 2;
      const sy = hor ? pad + k * (ch + gap) + (ch - cs * 5) / 2 : pad + (H - pad * 2 - cs * units) / 2;
      return { si, cs, hor, sx, sy, ox: 0, oy: 0, units, top: cs * 0.85, cb: cs * 10.85 };
    });
  }
  function toLocal(R, px, py) { return R.hor ? { x: R.sy + R.cs * 5 - py, y: px - R.sx } : { x: px - R.sx, y: py - R.sy }; }
  // текст всегда стоит прямо, даже на повёрнутой улице
  function T(R, str, x, y) { if (!R.hor) { cx.fillText(str, x, y); return; } cx.save(); cx.translate(x, y); cx.rotate(Math.PI / 2); cx.fillText(str, 0, 0); cx.restore(); }
  const colIdx = (side, row) => side < 0 ? 2 - row : 2 + row;
  const cellXY = (R, col, side, row) => ({ x: R.ox + (colIdx(side, row) + 0.5) * R.cs, y: R.top + (col + 0.5) * R.cs });
  function tapCell(R, px, py) {
    const L = toLocal(R, px, py), c = Math.floor((L.x - R.ox) / R.cs), r = Math.floor((L.y - R.top) / R.cs);
    if (c < 0 || c > 4 || c === 2 || r < 0 || r > 9) return null;
    return { col: r, side: c < 2 ? -1 : 1, row: c < 2 ? 2 - c : c - 2 };
  }
  function buyerXY(R, b) { const j = ((b.id * 7) % 3 - 1) * R.cs * 0.2; return { x: R.ox + R.cs * 2.5 + j, y: R.top + b.x * R.cs }; }

  // Нормализованные координаты (в клетках от R.ox, R.top) для независимости снарядов от поворота/ресайза
  const shopGridXY = sh => ({ x: colIdx(sh.side, sh.row) + 0.5, y: sh.col + 0.5 });
  const buyerGridXY = b => ({ x: 2.5 + ((b.id * 7) % 3 - 1) * 0.2, y: b.x });

  // ------------------------------------------------------------ рисование примитивов
  function poly(pts, fill, stroke, lw) { cx.beginPath(); pts.forEach((p, i) => i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1])); cx.closePath(); if (fill) { cx.fillStyle = fill; cx.fill(); } if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); } }
  function rr(x, y, w, h, r, fill, stroke, lw) { cx.beginPath(); cx.roundRect(x, y, w, h, r); if (fill) { cx.fillStyle = fill; cx.fill(); } if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); } }
  function ell(x, y, rx, ry, fill, stroke, lw) { cx.beginPath(); cx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); if (fill) { cx.fillStyle = fill; cx.fill(); } if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); } }
  function shade(hex, f) { const n = parseInt(hex.slice(1), 16); let r = n >> 16, gg = (n >> 8) & 255, b = n & 255; const m = v => Math.max(0, Math.min(255, Math.round(f > 0 ? v + (255 - v) * f : v * (1 + f)))); return `rgb(${m(r)},${m(gg)},${m(b)})`; }
  function hash01(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123; return x - Math.floor(x); }
  function angleLerp(cur, target, t) {
    let diff = (target - cur + Math.PI * 3) % (Math.PI * 2) - Math.PI;
    return cur + diff * Math.min(1, t);
  }

  // Какие башни попадают под ауру знамён (та же метрика расстояния, что и в Core.Street)
  function auraBuffSet(side, extraBanner) {
    const banners = [];
    for (const sh of side.shops) {
      if (sh.type === 'banner') {
        const st = C.stats(sh.type, sh.up), p = C.cellPos(sh.col, sh.row);
        banners.push({ x: p.x, lat: sh.side * p.d, r: st.aura.r });
      }
    }
    if (extraBanner) {
      const st = C.stats('banner', false), p = C.cellPos(extraBanner.col, extraBanner.row);
      banners.push({ x: p.x, lat: extraBanner.side * p.d, r: st.aura.r });
    }
    const set = new Set();
    if (!banners.length) return set;
    for (const sh of side.shops) {
      if (sh.type === 'banner') continue;
      const p = C.cellPos(sh.col, sh.row), lat = sh.side * p.d;
      for (const a of banners) {
        if (Math.hypot(a.x - p.x, a.lat - lat) <= a.r + 1e-6) { set.add(sh.id); break; }
      }
    }
    return set;
  }

  function makeLightningPts(x0, y0, x1, y1, seed) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 0.001;
    const nx = -dy / len, ny = dx / len;
    const segs = Math.max(3, Math.min(7, Math.round(len * 2.2)));
    const pts = [[x0, y0]];
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      const off = (hash01(seed * 17.3 + i * 3.1) - 0.5) * 0.34;
      pts.push([x0 + dx * t + nx * off, y0 + dy * t + ny * off]);
    }
    pts.push([x1, y1]);
    return pts;
  }

  // ------------------------------------------------------------ башни (вид строго сверху)
  function drawStar(sx, sy, sr, fill, stroke, lw) {
    poly(Array.from({ length: 10 }, (_, i) => {
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const rr2 = i % 2 ? sr * 0.45 : sr;
      return [sx + rr2 * Math.cos(a), sy + rr2 * Math.sin(a)];
    }), fill, stroke, lw);
  }

  function drawTowerRim(x, y, s, sh) {
    const br = sh.up[0], lv = C.level(sh.up);
    const uc = br === 'a' ? '#f0bd2e' : '#5ad1ff';
    const rx = s * 0.42, ry = s * 0.32;
    const baseY = y + s * (sh.type === 'banner' ? 0.10 : 0.08);
    // Тёмный мягкий ореол под кольцом для контраста на яркой траве
    ell(x, baseY, rx, ry, null, 'rgba(26, 18, 10, 0.56)', Math.max(3.5, s * 0.088));
    ell(x, baseY, rx, ry, uc + '24', uc, Math.max(2, s * 0.052));
    if (lv === 3) {
      const ox = s * 0.47, oy = s * 0.36;
      ell(x, baseY, ox, oy, null, 'rgba(26, 18, 10, 0.44)', Math.max(2.6, s * 0.064));
      ell(x, baseY, ox, oy, null, uc, Math.max(1.5, s * 0.036));
    }
  }

  function drawTowerBadges(x, y, s, sh) {
    const br = sh.up[0], lv = C.level(sh.up);
    const uc = br === 'a' ? '#f0bd2e' : '#5ad1ff';
    const hi = br === 'a' ? '#fff3a8' : '#d6f6ff';
    // Маленький значок-кристалл ветки в правом верхнем углу
    const gx = x + s * 0.34, gy = y - s * 0.34, gr = Math.max(4, s * 0.105);
    poly([[gx, gy - gr], [gx + gr * 0.85, gy], [gx, gy + gr], [gx - gr * 0.85, gy]], uc, '#2b2118', Math.max(1.3, s * 0.032));
    ell(gx - gr * 0.16, gy - gr * 0.22, Math.max(1, gr * 0.25), Math.max(1, gr * 0.22), hi);
    // Золотая 5-конечная звезда в левом верхнем углу на 3 уровне
    if (lv === 3) {
      drawStar(x - s * 0.34, y - s * 0.34, Math.max(5.5, s * 0.15), '#fff3a8', '#5c3d06', Math.max(1.2, s * 0.03));
    }
  }

  function drawShop(R, sh, live, ico, rm, aim, opts) {
    opts = opts || {};
    const br = sh.up ? sh.up[0] : null, lv = C.level(sh.up);
    const { x, y } = cellXY(R, sh.col, sh.side, sh.row), s = R.cs, col = SC[sh.type], r = s * 0.42;
    const oct = (rad, rot) => Array.from({ length: 8 }, (_, i) => [x + rad * Math.cos(i * Math.PI / 4 + rot), y + rad * Math.sin(i * Math.PI / 4 + rot)]);
    const sKey = 'tower_' + sh.type;
    const useSprite = atlasReady && !!RECTS[sKey];

    // Аура знамени под спрайтом или процедурной моделью
    if (sh.type === 'banner' && !ico && !opts.skipAura) {
      const st = C.stats(sh.type, sh.up);
      cx.beginPath(); cx.arc(x, y, st.aura.r * s, 0, Math.PI * 2);
      cx.fillStyle = opts.selected ? '#f4c55326' : '#f0bd2e14'; cx.fill();
      cx.setLineDash([s * 0.1, s * 0.11]);
      cx.strokeStyle = opts.selected ? '#f4c553cc' : '#f0bd2e66';
      cx.lineWidth = opts.selected ? 2.2 : 1.5;
      cx.stroke(); cx.setLineDash([]);
    }

    if (useSprite) {
      // Кольцо уровня под основанием башни
      if (sh.up) drawTowerRim(x, y, s, sh);
      // Мягкая контактная тень под башней
      const shRy = sh.type === 'banner' ? s * 0.21 : s * 0.25;
      const shRx = sh.type === 'banner' ? s * 0.31 : s * 0.37;
      ell(x + s * 0.025, y + s * (sh.type === 'banner' ? 0.17 : 0.13), shRx, shRy, 'rgba(26, 20, 10, 0.36)');

      const sz = ico ? s * 0.94 : s * 1.12;
      const rec = (aim && !rm && !ico) ? aim.recoil : 0;
      const idleCrossbowA = sh.side > 0 ? (-Math.PI / 2 - 0.46) : (-Math.PI / 2 + 0.46);

      cx.save();
      if (sh.type === 'crossbow') {
        const aimAng = ico ? -Math.PI / 2 : (aim ? aim.angle : idleCrossbowA);
        const rot = ico ? 0 : aimAng + Math.PI / 2;
        const kick = rec * s * 0.085;
        cx.translate(x - Math.cos(aimAng) * kick, y - Math.sin(aimAng) * kick);
        cx.rotate(rot);
      } else if (sh.type === 'catapult') {
        let rot = 0, dx = 0, dy = 0;
        if (!ico && !rm && aim) {
          const diff = ((aim.angle + Math.PI / 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
          rot = Math.max(-0.28, Math.min(0.28, diff));
          const kick = rec * s * 0.065;
          dx = -Math.cos(aim.angle) * kick;
          dy = -Math.sin(aim.angle) * kick;
        }
        cx.translate(x + dx, y + dy);
        cx.rotate(rot);
      } else {
        const punch = 1 + rec * 0.08;
        cx.translate(x, y);
        if (punch !== 1) cx.scale(punch, punch);
      }
      drawSprite(sKey, cx, -sz / 2, -sz / 2, sz, sz);
      cx.restore();

      if (sh.up) drawTowerBadges(x, y, s, sh);
      return;
    }

    const defaultAngle = ico ? -Math.PI / 2 : (sh.side > 0 ? Math.PI : 0);
    const angle = aim ? aim.angle : defaultAngle;
    const recoil = (aim && !rm && !ico) ? aim.recoil * s * 0.085 : 0;

    if (sh.type === 'banner') { // знамя (запасной процедурный вариант)
      // Тень и восьмигранный постамент
      poly(oct(r * 0.62, Math.PI / 8).map(p => [p[0] + s * 0.04, p[1] + s * 0.06]), '#00000038');
      poly(oct(r * 0.62, Math.PI / 8), '#c7beac', '#655c4e', Math.max(1, s * 0.032));
      poly(oct(r * 0.44, Math.PI / 8), '#aba18d', '#7c7261', 1);
      ell(x, y, r * 0.16, r * 0.16, '#8f846f');
      // Древко с навершием
      const wave = rm ? 0 : Math.sin(performance.now() / 240 + sh.col * 1.1) * s * 0.045;
      const poleX = x - s * 0.1;
      cx.strokeStyle = '#4a3518'; cx.lineWidth = Math.max(2, s * 0.062); cx.lineCap = 'round';
      cx.beginPath(); cx.moveTo(poleX, y + s * 0.2); cx.lineTo(poleX, y - s * 0.41); cx.stroke();
      ell(poleX, y - s * 0.43, Math.max(2, s * 0.065), Math.max(2, s * 0.065), '#f5cb4d', '#7d5608', 1);
      // Полотнище
      const fc = br === 'a' ? '#c8352a' : br === 'b' ? '#2e7fc4' : col;
      poly([
        [poleX + s * 0.02, y - s * 0.39],
        [x + s * 0.37, y - s * 0.33 + wave],
        [x + s * 0.27, y - s * 0.21 + wave * 0.7],
        [x + s * 0.34, y - s * 0.09 + wave],
        [poleX + s * 0.02, y - s * 0.06],
      ], fc, shade(fc, -0.42), 1.4);
      // Золотой ромб-эмблема
      poly([
        [x + s * 0.11, y - s * 0.31 + wave * 0.45],
        [x + s * 0.18, y - s * 0.22 + wave * 0.45],
        [x + s * 0.11, y - s * 0.13 + wave * 0.45],
        [x + s * 0.04, y - s * 0.22 + wave * 0.45],
      ], '#fff3c4', shade('#f0bd2e', -0.25), 0.9);
      if (sh.up) {
        const uc = br === 'a' ? '#f0bd2e' : '#5ad1ff';
        poly(oct(r * 0.68, Math.PI / 8), null, uc, Math.max(1.8, s * 0.05));
        if (lv === 3) {
          poly(oct(r * 0.8, Math.PI / 8), null, uc, Math.max(1.3, s * 0.032));
          const sx = x - r * 0.72, sy = y - r * 0.76, sr = s * 0.13;
          poly(Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, rr2 = i % 2 ? sr * 0.45 : sr; return [sx + rr2 * Math.cos(a), sy + rr2 * Math.sin(a)]; }), '#fff3a8', '#8a6a10', 1.1);
        }
      }
      return;
    }

    // Тень, каменное восьмигранное основание, внутренний обод и зубцы
    poly(oct(r, Math.PI / 8).map(p => [p[0] + s * 0.045, p[1] + s * 0.068]), '#00000038');
    poly(oct(r, Math.PI / 8), '#c7beac', '#5e5648', Math.max(1, s * 0.036));
    poly(oct(r * 0.87, Math.PI / 8), '#a99f8c', '#887f6e', 1);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, px = x + r * 0.92 * Math.cos(a), py = y + r * 0.92 * Math.sin(a);
      rr(px - s * 0.046, py - s * 0.046, s * 0.092, s * 0.092, s * 0.015, i % 2 ? '#e3dccb' : '#d5ccba', '#706758', 0.8);
    }

    // Гранёная крыша/площадка цвета башни (немного насыщеннее на 2–3 уровне)
    const roofBase = lv === 3 ? shade(col, 0.1) : lv === 2 ? shade(col, 0.04) : col;
    const roof = oct(r * 0.69, 0);
    for (let i = 0; i < 8; i++) {
      poly([[x, y], roof[i], roof[(i + 1) % 8]], i % 2 ? shade(roofBase, -0.2) : i % 4 === 0 ? shade(roofBase, 0.2) : roofBase);
    }
    poly(roof, null, shade(roofBase, -0.45), Math.max(1, s * 0.024));

    const k = s * 0.12;
    const lw = Math.max(1.4, s * 0.042);

    cx.save();
    cx.translate(x, y);
    cx.lineCap = 'round';
    cx.lineJoin = 'round';

    if (sh.type === 'crossbow') { // арбалет: поворотная деревянная станина, плечи, тетива и болт на рельсе
      cx.rotate(angle + Math.PI / 2);
      cx.translate(0, recoil);
      // Круглое основание турели
      ell(0, 0, k * 1.15, k * 1.15, '#59412b', '#2b1e12', 1.2);
      // Ложа и направляющий жёлоб
      rr(-k * 0.34, -k * 1.1, k * 0.68, k * 2.25, k * 0.18, '#735032', '#2e1f12', 1.2);
      cx.strokeStyle = '#382515'; cx.lineWidth = lw * 0.7;
      cx.beginPath(); cx.moveTo(0, -k * 1.0); cx.lineTo(0, k * 0.9); cx.stroke();
      // Плечи лука и тетива
      const bowCol = br === 'a' ? '#ffd978' : br === 'b' ? '#7ce2ff' : '#efe3c6';
      cx.strokeStyle = '#402c1b'; cx.lineWidth = lw * 1.35;
      cx.beginPath(); cx.arc(0, k * 0.35, k * 1.48, Math.PI * 1.16, Math.PI * 1.84); cx.stroke();
      cx.strokeStyle = bowCol; cx.lineWidth = lw * 0.78;
      cx.beginPath(); cx.arc(0, k * 0.35, k * 1.48, Math.PI * 1.18, Math.PI * 1.82); cx.stroke();
      const bxL = Math.cos(Math.PI * 1.18) * k * 1.48, byL = k * 0.35 + Math.sin(Math.PI * 1.18) * k * 1.48;
      const bxR = Math.cos(Math.PI * 1.82) * k * 1.48, byR = k * 0.35 + Math.sin(Math.PI * 1.82) * k * 1.48;
      cx.strokeStyle = '#fff8ea'; cx.lineWidth = Math.max(1, s * 0.02);
      cx.beginPath(); cx.moveTo(bxL, byL); cx.lineTo(0, k * 0.62); cx.lineTo(bxR, byR); cx.stroke();
      // Болт со стальным наконечником
      cx.strokeStyle = '#e6ecef'; cx.lineWidth = lw * 0.75;
      cx.beginPath(); cx.moveTo(0, k * 0.68); cx.lineTo(0, -k * 1.25); cx.stroke();
      poly([[0, -k * 1.72], [-k * 0.42, -k * 1.02], [k * 0.42, -k * 1.02]], br === 'a' ? '#ffd978' : br === 'b' ? '#7fe8ff' : '#dce3e8', '#334047', 1);
      if (lv >= 2) ell(0, k * 0.05, k * 0.24, k * 0.24, br === 'a' ? '#f0bd2e' : '#5ad1ff', '#2b1e12', 0.8);
    } else if (sh.type === 'catapult') { // катапульта: деревянная рама, поворотный рычаг и ядро
      cx.rotate(angle + Math.PI / 2);
      cx.translate(0, recoil);
      // Деревянные направляющие
      rr(-k * 1.18, -k * 1.05, k * 2.36, k * 2.1, k * 0.22, '#694524', '#2e1d0d', 1.2);
      rr(-k * 0.82, -k * 0.9, k * 0.32, k * 1.8, k * 0.08, '#936236', '#3a2410', 0.9);
      rr(k * 0.5, -k * 0.9, k * 0.32, k * 1.8, k * 0.08, '#936236', '#3a2410', 0.9);
      // Поперечина
      rr(-k * 1.05, -k * 0.16, k * 2.1, k * 0.36, k * 0.1, '#4f3319', '#24160a', 0.9);
      // Метательный рычаг
      cx.strokeStyle = '#3b2410'; cx.lineWidth = lw * 1.75;
      cx.beginPath(); cx.moveTo(0, k * 1.05); cx.lineTo(0, -k * 0.88); cx.stroke();
      cx.strokeStyle = '#b47b43'; cx.lineWidth = lw * 0.9;
      cx.beginPath(); cx.moveTo(0, k * 0.96); cx.lineTo(0, -k * 0.8); cx.stroke();
      // Чаша / снаряд (огненный шар для ветки a, тяжёлое ядро для b/базы)
      const rockR = lv === 3 && br === 'b' ? k * 0.62 : k * 0.5;
      ell(0, -k * 0.9, rockR * 1.16, rockR * 1.16, '#4d3218', '#261708', 1);
      if (br === 'a') {
        const gr = cx.createRadialGradient(0, -k * 0.92, 0, 0, -k * 0.92, rockR * 1.25);
        gr.addColorStop(0, '#fff7a8');
        gr.addColorStop(0.5, '#ff8b22');
        gr.addColorStop(1, '#c8341200');
        cx.fillStyle = gr;
        cx.beginPath(); cx.arc(0, -k * 0.92, rockR * 1.25, 0, Math.PI * 2); cx.fill();
        ell(0, -k * 0.9, rockR * 0.78, rockR * 0.78, '#ff771c', '#7a220a', 0.9);
        ell(-rockR * 0.16, -k * 1.0, rockR * 0.32, rockR * 0.32, '#fff09c');
      } else {
        ell(0, -k * 0.9, rockR * 0.92, rockR * 0.92, br === 'b' ? '#3d4147' : '#575757', '#1f1f1f', 1.1);
        ell(-rockR * 0.25, -k * 1.05, rockR * 0.28, rockR * 0.22, '#9aa2ab');
      }
    } else if (sh.type === 'stone') { // молот: тяжёлый резной рунический молот по площади
      const pulse = (!rm && !ico && live) ? Math.sin(performance.now() / 320 + sh.id) * 0.04 : 0;
      cx.scale(1 + pulse, 1 + pulse);
      // Резное кольцо удара
      const runeCol = br === 'b' ? '#ffe07a' : br === 'a' ? '#f2c179' : '#d6c5a3';
      ell(0, 0, k * 1.48, k * 1.48, null, lv >= 2 ? runeCol + 'cc' : '#4a3d2d88', lv === 3 ? 2 : 1.2);
      // Массивная плита молота
      poly([
        [-k * 1.08, k * 0.18], [-k * 0.62, -k * 0.92], [k * 0.56, -k * 1.02],
        [k * 1.12, -k * 0.1], [k * 0.68, k * 0.94], [-k * 0.6, k * 0.96],
      ], '#8c8376', '#332d25', 1.4);
      // Грани
      poly([[-k * 0.62, -k * 0.92], [k * 0.56, -k * 1.02], [k * 0.18, -k * 0.12], [-k * 0.5, -k * 0.15]], '#bdb4a4');
      poly([[k * 0.56, -k * 1.02], [k * 1.12, -k * 0.1], [k * 0.68, k * 0.94], [k * 0.18, -k * 0.12]], '#6d6558');
      // Руна-трещина в центре
      cx.strokeStyle = lv >= 2 ? runeCol : '#493c2c';
      cx.lineWidth = Math.max(1.2, s * 0.035);
      cx.beginPath();
      cx.moveTo(0, -k * 0.7); cx.lineTo(0, k * 0.7);
      cx.moveTo(-k * 0.55, 0); cx.lineTo(k * 0.55, 0);
      cx.stroke();
      ell(0, 0, k * 0.28, k * 0.28, br === 'b' ? '#fff09c' : br === 'a' ? '#f5b858' : '#b7ad9c', '#3b3328', 1);
    } else if (sh.type === 'mage') { // маг: кристальный шпиль со светящимся ядром
      const coreCol = br === 'a' ? '#ff9d3b' : br === 'b' ? '#5edcff' : '#b57cff';
      const glowCol = br === 'a' ? '#ffb866' : br === 'b' ? '#8ce8ff' : '#d2a8ff';
      cx.rotate(angle + Math.PI / 2);
      // Кристаллические зубцы вокруг ядра
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + Math.PI / 4;
        const px = Math.cos(a) * k * 1.2, py = Math.sin(a) * k * 1.2;
        poly([
          [px, py],
          [Math.cos(a - 0.36) * k * 0.62, Math.sin(a - 0.36) * k * 0.62],
          [Math.cos(a + 0.36) * k * 0.62, Math.sin(a + 0.36) * k * 0.62],
        ], shade(coreCol, -0.25), '#251436', 0.9);
      }
      // Направленный передний кристалл-фокус
      poly([[0, -k * 1.55], [-k * 0.38, -k * 0.5], [k * 0.38, -k * 0.5]], glowCol, '#2e1844', 1);
      // Свечение ядра
      const gr = cx.createRadialGradient(0, 0, 0, 0, 0, k * 1.32);
      gr.addColorStop(0, '#ffffff');
      gr.addColorStop(0.42, glowCol);
      gr.addColorStop(1, coreCol + '00');
      cx.fillStyle = gr;
      cx.beginPath(); cx.arc(0, 0, k * 1.32, 0, Math.PI * 2); cx.fill();
      // Внутренняя гранёная сфера
      poly([[0, -k * 0.68], [k * 0.56, 0], [0, k * 0.68], [-k * 0.56, 0]], coreCol, '#ffffffaa', 1);
      ell(0, 0, k * 0.25, k * 0.25, '#ffffff');
      if (!rm && !ico) {
        const orbA = performance.now() / 420 + sh.id;
        ell(Math.cos(orbA) * k * 1.05, Math.sin(orbA) * k * 1.05, k * 0.17, k * 0.17, '#ffffff');
      }
    } else if (sh.type === 'frost') { // снежная башня: гранёный ледяной кристалл-звезда
      if (!ico) cx.rotate(angle + Math.PI / 2);
      // Грани ледяной глыбы
      for (let i = 0; i < 6; i++) {
        const an = i * Math.PI / 3;
        poly([
          [0, 0],
          [Math.cos(an - 0.26) * k * 0.62, Math.sin(an - 0.26) * k * 0.62],
          [Math.cos(an) * k * 1.35, Math.sin(an) * k * 1.35],
          [Math.cos(an + 0.26) * k * 0.62, Math.sin(an + 0.26) * k * 0.62],
        ], i % 2 ? '#a8e2ff' : '#dff5ff', '#3278a3', 0.9);
      }
      cx.strokeStyle = '#ffffff'; cx.lineWidth = lw * 0.72;
      for (let a = 0; a < 6; a++) {
        const an = a * Math.PI / 3;
        cx.beginPath(); cx.moveTo(0, 0); cx.lineTo(Math.cos(an) * k * 1.15, Math.sin(an) * k * 1.15); cx.stroke();
      }
      ell(0, 0, k * 0.34, k * 0.34, '#ffffff', '#7bcdf5', 1);
      if (br === 'b') {
        cx.beginPath(); cx.arc(0, 0, k * 1.48, 0, Math.PI * 2);
        cx.strokeStyle = '#e5f8ffcc'; cx.lineWidth = 1.6; cx.stroke();
      }
    }
    cx.restore();

    // Кольца улучшений: уровень 2 — кольцо и флажок; уровень 3 — двойное кольцо и звезда
    if (sh.up) {
      const uc = br === 'a' ? '#f0bd2e' : '#5ad1ff';
      poly(oct(r + s * 0.05, Math.PI / 8), null, uc, Math.max(2, s * 0.058));
      if (lv === 3) {
        poly(oct(r + s * 0.125, Math.PI / 8), null, uc, Math.max(1.5, s * 0.034));
        const sx = x - r * 0.74, sy = y - r * 0.78, sr = s * 0.14;
        poly(Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, rr2 = i % 2 ? sr * 0.45 : sr; return [sx + rr2 * Math.cos(a), sy + rr2 * Math.sin(a)]; }), '#fff3a8', '#8a6a10', 1.2);
      }
      cx.strokeStyle = '#4a3a1a'; cx.lineWidth = 1.5; cx.beginPath(); cx.moveTo(x + r * 0.7, y - r * 0.2); cx.lineTo(x + r * 0.7, y - r * 1.05); cx.stroke();
      poly([[x + r * 0.7, y - r * 1.05], [x + r * 1.15, y - r * 0.9], [x + r * 0.7, y - r * 0.75]], uc);
    }
  }

  // ------------------------------------------------------------ кэшированный живописный фон (луг, плиты, дорога)
  function getTerrainCache(s, units, dpr) {
    const sc = Math.min(dpr || 1, 2);
    const key = Math.round(s * 2) + ':' + Math.round(units * 20) + ':' + Math.round(sc * 2);
    if (terrainCache.key === key && terrainCache.canvas) return terrainCache;

    const W = s * 5, top = s * 0.85;
    const padX = s * 0.14, padY = s * 0.06;
    const logW = W + padX * 2, logH = s * units + padY * 2;
    const tcv = document.createElement('canvas');
    tcv.width = Math.max(1, Math.ceil(logW * sc));
    tcv.height = Math.max(1, Math.ceil(logH * sc));
    const tctx = tcv.getContext('2d');
    tctx.scale(sc, sc);
    tctx.translate(padX, padY);

    const prev = cx;
    cx = tctx;
    try {
      const ox = 0, oy = 0;
      const gX = ox - s * 0.12, gY = oy - s * 0.05, gW = W + s * 0.24, gH = s * (units + 0.05);

      // 1. Солнечный луг с мягкой внешней рамкой и диагональными полосами света/тени
      rr(gX, gY, gW, gH, s * 0.26, '#699345', '#3e5a26', Math.max(1.5, s * 0.036));
      cx.save();
      cx.beginPath();
      cx.roundRect(gX + 1, gY + 1, gW - 2, gH - 2, s * 0.25);
      cx.clip();

      // Диагональные мягкие блики солнечного света по лугу
      for (let i = -2; i < 12; i++) {
        const yB = oy + i * s * 1.45;
        cx.fillStyle = i % 2 === 0 ? 'rgba(176, 214, 118, 0.11)' : 'rgba(54, 82, 30, 0.08)';
        cx.beginPath();
        cx.moveTo(gX, yB);
        cx.lineTo(gX + gW, yB - s * 0.85);
        cx.lineTo(gX + gW, yB - s * 0.12);
        cx.lineTo(gX, yB + s * 0.72);
        cx.closePath();
        cx.fill();
      }
      cx.restore();

      rr(gX + s * 0.06, gY + s * 0.06, gW - s * 0.12, gH - s * 0.12, s * 0.21, null, '#85b05988', 1.2);

      // Живые пучки травы и мелкие тёплые цветочки вне центральной дороги
      for (let i = 0; i < 48; i++) {
        const gx = hash01(i * 3.7 + 1.3) * 4.92 + 0.04;
        const gy = 0.2 + hash01(i * 5.9 + 2.7) * (units - 0.5);
        if (gy > 0.78 && gy < 10.9 && gx > 1.88 && gx < 3.12) continue;
        const px = ox + gx * s, py = oy + gy * s;
        const kind = i % 6;
        if (kind < 4) {
          cx.strokeStyle = i % 2 ? '#4d7330' : '#7ead56';
          cx.lineWidth = Math.max(1, s * 0.03);
          cx.lineCap = 'round';
          cx.beginPath();
          cx.moveTo(px - s * 0.055, py + s * 0.035); cx.lineTo(px - s * 0.025, py - s * 0.065);
          cx.moveTo(px, py + s * 0.04); cx.lineTo(px + s * 0.045, py - s * 0.055);
          cx.stroke();
        } else {
          const fc = ['#fff5c4', '#ffd77a', '#f2f7d8'][i % 3];
          cx.fillStyle = fc;
          cx.beginPath(); cx.arc(px, py, Math.max(1.2, s * 0.04), 0, Math.PI * 2); cx.fill();
          cx.fillStyle = '#d49a28';
          cx.beginPath(); cx.arc(px, py, Math.max(0.6, s * 0.016), 0, Math.PI * 2); cx.fill();
        }
      }

      // 2. Тёплые рисованные площадки под башни с мягкой фаской и мшистым краем
      for (let c = 0; c < 10; c++) {
        const ry = top + c * s;
        for (const k of [0, 1, 3, 4]) {
          const x = ox + k * s, near = k === 1 || k === 3;
          const pad = s * 0.052, sz = s * 0.896, rad = s * 0.115;
          // Мягкая тень справа-снизу
          rr(x + pad + s * 0.02, ry + pad + s * 0.026, sz, sz, rad, 'rgba(42, 62, 22, 0.32)');
          // Базовая травяная плита
          const baseCol = near ? '#9ec36d' : '#8db45e';
          rr(x + pad, ry + pad, sz, sz, rad, baseCol, '#5e8238', Math.max(1, s * 0.026));
          // Мягкий верхне-левый солнечный блик
          cx.strokeStyle = 'rgba(255, 252, 220, 0.32)';
          cx.lineWidth = Math.max(1, s * 0.028);
          cx.lineCap = 'round';
          cx.beginPath();
          cx.moveTo(x + pad + rad * 0.9, ry + pad + sz * 0.045);
          cx.lineTo(x + pad + sz - rad * 0.8, ry + pad + sz * 0.045);
          cx.moveTo(x + pad + sz * 0.045, ry + pad + rad * 0.9);
          cx.lineTo(x + pad + sz * 0.045, ry + pad + sz - rad * 0.8);
          cx.stroke();
          // Едва заметная нижне-правая тень фаски
          cx.strokeStyle = 'rgba(48, 72, 24, 0.22)';
          cx.beginPath();
          cx.moveTo(x + pad + rad * 0.85, ry + pad + sz * 0.955);
          cx.lineTo(x + pad + sz - rad * 0.85, ry + pad + sz * 0.955);
          cx.stroke();
          // Лёгкие травинки по углам плиты (без шума в центре)
          const seed = c * 11 + k * 7;
          if (hash01(seed) > 0.35) {
            const tx = x + pad + sz * (hash01(seed + 1) > 0.5 ? 0.16 : 0.82);
            const ty = ry + pad + sz * (hash01(seed + 2) > 0.5 ? 0.18 : 0.82);
            cx.strokeStyle = 'rgba(84, 120, 42, 0.45)';
            cx.lineWidth = Math.max(0.9, s * 0.022);
            cx.beginPath();
            cx.moveTo(tx - s * 0.03, ty + s * 0.02); cx.lineTo(tx - s * 0.01, ty - s * 0.04);
            cx.moveTo(tx + s * 0.01, ty + s * 0.025); cx.lineTo(tx + s * 0.035, ty - s * 0.03);
            cx.stroke();
          }
        }
      }

      // 3. Чистая охристая грунтовая дорога (без серых овальных камней!)
      const rx0 = ox + 2 * s, rH = s * 10;
      const roadGrad = cx.createLinearGradient(rx0, 0, rx0 + s, 0);
      roadGrad.addColorStop(0, '#a6824d');
      roadGrad.addColorStop(0.14, '#caa56d');
      roadGrad.addColorStop(0.5, '#d3af76');
      roadGrad.addColorStop(0.86, '#caa56d');
      roadGrad.addColorStop(1, '#a6824d');
      cx.fillStyle = roadGrad;
      cx.fillRect(rx0, top, s, rH);

      // Мягкие вертикальные колеи от повозок и сапог
      const rutW = s * 0.16;
      const drawRut = rcx => {
        const rg = cx.createLinearGradient(rcx - rutW, 0, rcx + rutW, 0);
        rg.addColorStop(0, 'rgba(184, 145, 88, 0)');
        rg.addColorStop(0.5, 'rgba(166, 124, 68, 0.36)');
        rg.addColorStop(1, 'rgba(184, 145, 88, 0)');
        cx.fillStyle = rg;
        cx.fillRect(rcx - rutW, top, rutW * 2, rH);
      };
      drawRut(rx0 + s * 0.27);
      drawRut(rx0 + s * 0.73);

      // Мягкое земляное затенение по левой и правой кромкам дороги
      const edgeW = s * 0.17;
      const lg = cx.createLinearGradient(rx0, 0, rx0 + edgeW, 0);
      lg.addColorStop(0, 'rgba(92, 68, 34, 0.36)');
      lg.addColorStop(1, 'rgba(125, 97, 54, 0)');
      cx.fillStyle = lg;
      cx.fillRect(rx0, top, edgeW, rH);
      const rg2 = cx.createLinearGradient(rx0 + s - edgeW, 0, rx0 + s, 0);
      rg2.addColorStop(0, 'rgba(125, 97, 54, 0)');
      rg2.addColorStop(1, 'rgba(92, 68, 34, 0.36)');
      cx.fillStyle = rg2;
      cx.fillRect(rx0 + s - edgeW, top, edgeW, rH);

      // Тонкая органичная травяная бровка по бокам дороги
      cx.strokeStyle = 'rgba(72, 98, 38, 0.55)';
      cx.lineWidth = Math.max(1.2, s * 0.03);
      cx.beginPath();
      cx.moveTo(rx0, top); cx.lineTo(rx0, top + rH);
      cx.moveTo(rx0 + s, top); cx.lineTo(rx0 + s, top + rH);
      cx.stroke();

      // Редкие мелкие органичные песчинки и тёплые крапинки
      for (let i = 0; i < 28; i++) {
        const px = rx0 + (0.14 + hash01(i * 8.1 + 7) * 0.72) * s;
        const py = top + (0.15 + hash01(i * 4.3 + 5) * 9.7) * s;
        const rad = Math.max(0.9, s * (0.018 + hash01(i * 2.1 + 3) * 0.022));
        ell(px, py, rad * 1.2, rad, i % 3 === 0 ? 'rgba(240, 214, 162, 0.42)' : 'rgba(138, 102, 54, 0.32)');
      }

      // Чистые светло-кремовые стрелки-шевроны направления вниз по дороге
      cx.lineCap = 'round';
      cx.lineJoin = 'round';
      for (let c = 1; c < 10; c += 2) {
        const ax = rx0 + s * 0.5, ay = top + c * s;
        cx.strokeStyle = 'rgba(84, 62, 30, 0.25)';
        cx.lineWidth = Math.max(2, s * 0.068);
        cx.beginPath();
        cx.moveTo(ax - s * 0.16, ay - s * 0.06); cx.lineTo(ax, ay + s * 0.12); cx.lineTo(ax + s * 0.16, ay - s * 0.06);
        cx.stroke();
        cx.strokeStyle = 'rgba(255, 248, 224, 0.68)';
        cx.lineWidth = Math.max(1.5, s * 0.052);
        cx.beginPath();
        cx.moveTo(ax - s * 0.16, ay - s * 0.08); cx.lineTo(ax, ay + s * 0.1); cx.lineTo(ax + s * 0.16, ay - s * 0.08);
        cx.stroke();
      }
    } finally {
      cx = prev;
    }

    terrainCache = { key, canvas: tcv, padX, padY };
    return terrainCache;
  }

  // ------------------------------------------------------------ поле, дорога, северные врата
  function drawStreet(R, now, state, rm, dtSim) {
    const { g, sel, previewType } = state;
    const s = R.cs, si = R.si, side = g.sides[si], W = s * 5, mine = si === 0;
    const dpr = typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1;

    // 1. Кэшированный живописный фон: луг, площадки под башни, гладкая охристая дорога
    const tc = getTerrainCache(s, R.units, dpr);
    cx.drawImage(tc.canvas, R.ox - tc.padX, R.oy - tc.padY, W + tc.padX * 2, s * R.units + tc.padY * 2);

    // 2. Северные врата появления врагов (R.oy .. R.top) с тёмным контуром #35291e
    const gateY = R.oy + s * 0.08, gateH = R.top - gateY + s * 0.03;
    const outC = '#35291e', outW = Math.max(1.6, s * 0.038);
    // Каменные крылья стены слева и справа от дороги с мягкой тенью и кладкой
    rr(R.ox + s * 0.06, gateY + s * 0.25, s * 1.9, gateH - s * 0.19, s * 0.06, 'rgba(30,22,12,0.32)');
    rr(R.ox + s * 3.04, gateY + s * 0.25, s * 1.9, gateH - s * 0.19, s * 0.06, 'rgba(30,22,12,0.32)');
    rr(R.ox + s * 0.06, gateY + s * 0.2, s * 1.9, gateH - s * 0.19, s * 0.06, '#a99f8e', outC, outW);
    rr(R.ox + s * 3.04, gateY + s * 0.2, s * 1.9, gateH - s * 0.19, s * 0.06, '#a99f8e', outC, outW);
    // Верхняя освещённая фаска и швы кладки
    cx.fillStyle = 'rgba(235, 226, 206, 0.45)';
    cx.fillRect(R.ox + s * 0.11, gateY + s * 0.23, s * 1.8, s * 0.1);
    cx.fillRect(R.ox + s * 3.09, gateY + s * 0.23, s * 1.8, s * 0.1);
    cx.strokeStyle = 'rgba(53, 41, 30, 0.35)';
    cx.lineWidth = Math.max(0.8, s * 0.02);
    for (const bx of [0.55, 1.05, 1.52, 3.52, 4.02, 4.48]) {
      cx.beginPath(); cx.moveTo(R.ox + s * bx, gateY + s * 0.33); cx.lineTo(R.ox + s * bx, R.top + s * 0.01); cx.stroke();
    }
    // Зубцы на крыльях
    for (const mx of [0.16, 0.62, 1.08, 1.54, 3.16, 3.62, 4.08, 4.54]) {
      rr(R.ox + s * mx, gateY + s * 0.12, s * 0.26, s * 0.17, s * 0.03, '#cfc6b5', outC, Math.max(1.1, s * 0.026));
      cx.fillStyle = 'rgba(255,250,235,0.4)';
      cx.fillRect(R.ox + s * (mx + 0.03), gateY + s * 0.145, s * 0.2, s * 0.045);
    }
    // Арочный каменный туннель строго над дорогой (k=2)
    rr(R.ox + s * 1.86, gateY + s * 0.1, s * 1.28, gateH - s * 0.05, s * 0.12, '#968d7d', outC, Math.max(1.8, s * 0.04));
    cx.fillStyle = '#c2b9a7';
    cx.fillRect(R.ox + s * 1.92, gateY + s * 0.13, s * 1.16, s * 0.09);
    // Глубокий тёмный вход арки
    const ax = R.ox + s * 2.5, ay = gateY + gateH - s * 0.04, ar = s * 0.42;
    const archGrad = cx.createLinearGradient(0, ay - ar, 0, R.top + s * 0.03);
    archGrad.addColorStop(0, '#120d08');
    archGrad.addColorStop(1, '#2f2419');
    cx.fillStyle = archGrad;
    cx.beginPath();
    cx.arc(ax, ay, ar, Math.PI, 0, false);
    cx.lineTo(ax + ar, R.top + s * 0.03);
    cx.lineTo(ax - ar, R.top + s * 0.03);
    cx.closePath();
    cx.fill();
    // Поднятая железная решётка (герса) внутри арки
    cx.save();
    cx.clip();
    cx.strokeStyle = 'rgba(92, 98, 108, 0.72)';
    cx.lineWidth = Math.max(1, s * 0.026);
    for (let i = -2; i <= 2; i++) {
      const lx = ax + i * s * 0.14;
      cx.beginPath(); cx.moveTo(lx, ay - ar); cx.lineTo(lx, ay - s * 0.18); cx.stroke();
    }
    cx.beginPath(); cx.moveTo(ax - ar, ay - s * 0.25); cx.lineTo(ax + ar, ay - s * 0.25); cx.stroke();
    cx.restore();
    // Рельефный контур каменной арки
    cx.strokeStyle = '#d4cbb8'; cx.lineWidth = Math.max(1.4, s * 0.046);
    cx.beginPath(); cx.arc(ax, ay, ar + s * 0.02, Math.PI * 1.04, Math.PI * 1.96, false); cx.stroke();
    cx.strokeStyle = outC; cx.lineWidth = Math.max(1.2, s * 0.028);
    cx.beginPath(); cx.arc(ax, ay, ar, Math.PI, 0, false); cx.stroke();

    // Плашка команды на шапке врат
    const ec = SIDEC[si];
    rr(R.ox + s * 1.52, R.oy + s * 0.05, s * 1.96, s * 0.44, s * 0.22, 'rgba(26,18,10,0.32)');
    rr(R.ox + s * 1.52, R.oy + s * 0.03, s * 1.96, s * 0.44, s * 0.22, ec, outC, Math.max(1.3, s * 0.03));
    rr(R.ox + s * 1.58, R.oy + s * 0.07, s * 1.84, s * 0.15, s * 0.08, 'rgba(255,255,255,0.18)');
    cx.fillStyle = '#fff'; cx.font = `700 ${Math.max(9, s * 0.25)}px Rubik`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
    if (!R.hor) T(R, mine ? 'Ваше поле' : 'Соперник', R.ox + s * 2.5, R.oy + s * 0.255);
    else poly([[R.ox + s * 2.32, R.oy + s * 0.16], [R.ox + s * 2.68, R.oy + s * 0.16], [R.ox + s * 2.5, R.oy + s * 0.36]], '#fff');

    // 4. Выделенная клетка, дальность существующей башни и превью постройки
    const selShop = mine && sel && g.phase === 'morning' ? C.shopAt(side, sel.col, sel.side, sel.row) : null;
    if (mine && sel && g.phase === 'morning') {
      const p = cellXY(R, sel.col, sel.side, sel.row);
      rr(p.x - s * 0.47, p.y - s * 0.47, s * 0.94, s * 0.94, s * 0.11, '#ffffff4d', '#1d2a14', Math.max(2, s * 0.06));
    }

    // Определение башен, усиленных знамёнами (включая превью знамени)
    const previewBanner = mine && sel && g.phase === 'morning' && !selShop && previewType === 'banner' ? sel : null;
    const buffedIds = auraBuffSet(side, previewBanner);

    // Превью дальности/ауры для выбранной построенной башни
    if (selShop) {
      const p = cellXY(R, selShop.col, selShop.side, selShop.row), st = C.stats(selShop.type, selShop.up);
      if (st.range > 0) {
        cx.save(); cx.beginPath(); cx.rect(R.ox, R.top, W, s * 10); cx.clip();
        cx.beginPath(); cx.arc(p.x, p.y, st.range * s, 0, Math.PI * 2); cx.fillStyle = '#ffffff30'; cx.fill();
        cx.setLineDash([s * 0.12, s * 0.1]); cx.strokeStyle = '#fff'; cx.lineWidth = 2; cx.stroke(); cx.restore();
      }
    }

    // Превью ауры/дальности для будущей башни (до клика подтверждения)
    if (mine && sel && g.phase === 'morning' && !selShop && previewType) {
      const p = cellXY(R, sel.col, sel.side, sel.row), pst = C.stats(previewType, false);
      if (previewType === 'banner') {
        cx.beginPath(); cx.arc(p.x, p.y, pst.aura.r * s, 0, Math.PI * 2);
        cx.fillStyle = '#f4c55324'; cx.fill();
        cx.setLineDash([s * 0.11, s * 0.09]); cx.strokeStyle = '#f4c553ee'; cx.lineWidth = 2.2; cx.stroke(); cx.setLineDash([]);
      } else if (pst.range > 0) {
        cx.save(); cx.beginPath(); cx.rect(R.ox, R.top, W, s * 10); cx.clip();
        cx.beginPath(); cx.arc(p.x, p.y, pst.range * s, 0, Math.PI * 2); cx.fillStyle = '#ffffff2b'; cx.fill();
        cx.setLineDash([s * 0.12, s * 0.1]); cx.strokeStyle = '#fff'; cx.lineWidth = 2; cx.stroke(); cx.restore();
      }
    }

    // 5. Тёплое золотистое свечение под башнями, усиленными знамёнами
    for (const sh of side.shops) {
      if (!buffedIds.has(sh.id)) continue;
      const p = cellXY(R, sh.col, sh.side, sh.row);
      cx.beginPath(); cx.arc(p.x, p.y, s * 0.48, 0, Math.PI * 2);
      cx.fillStyle = '#f4c5532c'; cx.fill();
      cx.strokeStyle = '#f4c553aa'; cx.lineWidth = Math.max(1.4, s * 0.042); cx.stroke();
    }

    const live = g.phase === 'day' && side.street;

    // Обновление углов наведения и генерация снарядов/SFX для живого боя
    if (live) {
      for (const s2 of side.street.shops) {
        const sh = s2.ref, t = s2.type, S = s2.st;
        if (t === 'banner') continue;
        const key = si + ':' + sh.id;
        let a = aims.get(key);
        const idleA = t === 'crossbow' ? (sh.side > 0 ? -Math.PI / 2 - 0.46 : -Math.PI / 2 + 0.46) : (sh.side > 0 ? Math.PI : 0);
        if (!a) {
          a = { angle: idleA, recoil: 0, cd: hash01(sh.id * 11.7 + si * 3.3) * 0.18, kbSeen: null };
          aims.set(key, a);
        }
        const tg = s2.targets.filter(b => b.state === 'walking');
        const pG = shopGridXY(sh);
        if (tg.length && !S.aoe) {
          const qG = buyerGridXY(tg[0]);
          const tgtA = Math.atan2(qG.y - pG.y, qG.x - pG.x);
          a.angle = dtSim > 0 ? angleLerp(a.angle, tgtA, Math.min(1, dtSim * 14)) : (rm ? tgtA : a.angle);
        } else if (dtSim > 0) {
          a.angle = angleLerp(a.angle, idleA, Math.min(1, dtSim * 5));
        }
        if (dtSim > 0) a.recoil = Math.max(0, a.recoil - dtSim * 5.2);

        // Всплеск отбрасывания громового молота
        if (s2.kbAt != null && s2.kbAt !== a.kbSeen) {
          a.kbSeen = s2.kbAt;
          if (!rm) bursts.push({ si, kind: 'kb', x: pG.x, y: pG.y, r: s2.range, t: 0, dur: 0.42 });
        }

        // Выпуск визуального снаряда/импульса по кулдауну
        if (dtSim > 0 && tg.length) {
          a.cd -= dtSim;
          if (a.cd <= 0) {
            a.cd = FIRE_CD[t] || 0.6;
            a.recoil = 1;
            if (si === 0 && typeof SFX !== 'undefined') SFX.shoot(t);
            const br = (sh.up || '')[0] || null;
            if (!rm) {
              const q0 = buyerGridXY(tg[0]);
              if (S.aoe) {
                bursts.push({ si, kind: t === 'frost' ? 'frostRing' : 'slam', x: pG.x, y: pG.y, r: s2.range, t: 0, dur: t === 'frost' ? 0.55 : 0.4 });
              } else if (t === 'crossbow') {
                const dur = Math.max(0.11, Math.min(0.24, Math.hypot(q0.x - pG.x, q0.y - pG.y) * 0.055));
                projs.push({ si, kind: 'bolt', x0: pG.x, y0: pG.y, x1: q0.x, y1: q0.y, t: 0, dur, br, lineLen: S.line ? S.line.len : 0 });
              } else if (t === 'catapult') {
                const dur = Math.max(0.32, Math.min(0.55, Math.hypot(q0.x - pG.x, q0.y - pG.y) * 0.14));
                projs.push({ si, kind: 'rock', x0: pG.x, y0: pG.y, x1: q0.x, y1: q0.y, t: 0, dur, br, splashR: S.splash ? S.splash.r : 0.9 });
              } else if (t === 'mage' && S.chain) {
                const ptsList = [];
                let fx = pG.x, fy = pG.y;
                tg.forEach((b, idx) => {
                  const qb = buyerGridXY(b);
                  ptsList.push(makeLightningPts(fx, fy, qb.x, qb.y, now * 0.013 + sh.id * 7 + idx * 19));
                  fx = qb.x; fy = qb.y;
                });
                bursts.push({ si, kind: 'chain', segs: ptsList, t: 0, dur: 0.24 });
              } else if (t === 'mage') {
                const dur = Math.max(0.16, Math.min(0.3, Math.hypot(q0.x - pG.x, q0.y - pG.y) * 0.095));
                projs.push({ si, kind: 'orb', x0: pG.x, y0: pG.y, x1: q0.x, y1: q0.y, t: 0, dur, br, splashR: S.splash ? S.splash.r : 0 });
              } else if (t === 'frost') {
                const dur = Math.max(0.16, Math.min(0.3, Math.hypot(q0.x - pG.x, q0.y - pG.y) * 0.09));
                projs.push({ si, kind: 'shard', x0: pG.x, y0: pG.y, x1: q0.x, y1: q0.y, t: 0, dur, br });
              } else if (t === 'stone') {
                bursts.push({ si, kind: 'slam', x: pG.x, y: pG.y, r: s2.range, t: 0, dur: 0.38 });
              }
            }
          }
        }
      }
    }

    // 6. Отрисовка всех башен
    for (const sh of side.shops) {
      const aim = live ? aims.get(si + ':' + sh.id) : null;
      const isSelBanner = selShop && selShop.id === sh.id && sh.type === 'banner';
      drawShop(R, sh, live, false, rm, aim, { selected: isSelBanner });
    }

    // Призрак будущей башни на выбранной клетке
    if (mine && sel && g.phase === 'morning' && !selShop && previewType) {
      cx.save();
      cx.globalAlpha = 0.72;
      drawShop(R, { type: previewType, up: false, col: sel.col, side: sel.side, row: sel.row }, false, false, true, null, { skipAura: true });
      cx.restore();
    }

    drawCouncil(R, side, si, g);
    if (!live) return;

    const st = side.street;
    for (const b of st.active) drawBuyer(R, b, now, false, rm);

    // 7. Визуальные выстрелы / снаряды / вспышки
    cx.lineCap = 'round'; cx.lineJoin = 'round';
    if (rm) {
      // Режим prefers-reduced-motion: спокойные статичные линии и круги без мерцания
      for (const s2 of st.shops) {
        const tg = s2.targets.filter(b => b.state === 'walking');
        if (!tg.length) continue;
        const p = cellXY(R, s2.ref.col, s2.ref.side, s2.ref.row), t = s2.type, S = s2.st;
        if (S.aoe) {
          cx.beginPath(); cx.arc(p.x, p.y, s2.range * s, 0, Math.PI * 2);
          cx.strokeStyle = t === 'frost' ? 'rgba(200,235,255,0.45)' : 'rgba(120,80,40,0.45)';
          cx.lineWidth = Math.max(2, s * (t === 'frost' ? 0.06 : 0.09)); cx.stroke();
          continue;
        }
        let from = p;
        tg.forEach((b, i) => {
          const q = buyerXY(R, b);
          const br = (s2.ref.up || '')[0];
          if (t === 'crossbow') { cx.strokeStyle = '#ece6d4cc'; cx.lineWidth = Math.max(2, s * 0.065); }
          if (t === 'frost') { cx.strokeStyle = '#bfe9ff99'; cx.lineWidth = Math.max(2.5, s * 0.08); }
          if (t === 'catapult') { cx.strokeStyle = br === 'a' ? '#ff8a2acc' : '#333333bb'; cx.lineWidth = Math.max(2.5, s * 0.08); }
          if (t === 'stone') { cx.strokeStyle = '#6b5a44bb'; cx.lineWidth = Math.max(2.5, s * 0.08); }
          if (t === 'mage') { cx.strokeStyle = br === 'a' ? '#ffb366cc' : br === 'b' ? '#7fe8ffcc' : '#c69bffcc'; cx.lineWidth = Math.max(3, s * 0.095); }
          cx.beginPath(); cx.moveTo(from.x, from.y); cx.lineTo(q.x, q.y); cx.stroke();
          if (S.line && i === 0) {
            cx.strokeStyle = '#e8e2d0aa'; cx.lineWidth = Math.max(2, s * 0.055);
            cx.beginPath(); cx.moveTo(q.x, q.y); cx.lineTo(q.x, q.y - S.line.len * s); cx.stroke();
          }
          if (S.splash && i === 0) {
            cx.beginPath(); cx.arc(q.x, q.y, S.splash.r * s * 0.85, 0, Math.PI * 2);
            cx.strokeStyle = '#ff9a3c99'; cx.lineWidth = 2; cx.stroke();
          }
          if (S.chain) from = q;
        });
      }
    } else {
      // Ударные волны, молнии и вспышки попаданий
      for (const b of bursts) {
        if (b.si !== si) continue;
        const p = Math.min(1, b.t / b.dur), inv = 1 - p;
        const bx = R.ox + b.x * s, by = R.top + b.y * s;
        if (b.kind === 'slam') {
          cx.beginPath(); cx.arc(bx, by, b.r * s * (0.2 + 0.8 * p), 0, Math.PI * 2);
          cx.strokeStyle = `rgba(42,28,14,${0.62 * inv})`; cx.lineWidth = Math.max(4, s * 0.17 * inv + 1.5); cx.stroke();
          cx.strokeStyle = `rgba(240,210,148,${0.92 * inv})`; cx.lineWidth = Math.max(2, s * 0.09 * inv + 0.8); cx.stroke();
          cx.beginPath(); cx.arc(bx, by, b.r * s * (0.12 + 0.58 * p), 0, Math.PI * 2);
          cx.strokeStyle = `rgba(255,244,204,${0.75 * inv})`; cx.lineWidth = Math.max(1.5, s * 0.055 * inv); cx.stroke();
        } else if (b.kind === 'kb') {
          cx.beginPath(); cx.arc(bx, by, b.r * s * (0.45 + 0.65 * p), 0, Math.PI * 2);
          cx.strokeStyle = `rgba(92,52,8,${0.55 * inv})`; cx.lineWidth = Math.max(4.5, s * 0.24 * inv + 1.5); cx.stroke();
          cx.strokeStyle = `rgba(255,232,110,${inv})`; cx.lineWidth = Math.max(2.6, s * 0.14 * inv + 0.8); cx.stroke();
        } else if (b.kind === 'frostRing') {
          cx.beginPath(); cx.arc(bx, by, b.r * s * (0.2 + 0.8 * p), 0, Math.PI * 2);
          cx.fillStyle = `rgba(170,232,255,${0.22 * inv})`; cx.fill();
          cx.strokeStyle = `rgba(34,104,150,${0.55 * inv})`; cx.lineWidth = Math.max(3.5, s * 0.13 * inv + 1.2); cx.stroke();
          cx.strokeStyle = `rgba(230,249,255,${0.95 * inv})`; cx.lineWidth = Math.max(1.8, s * 0.07 * inv + 0.8); cx.stroke();
        } else if (b.kind === 'splash') {
          cx.beginPath(); cx.arc(bx, by, b.r * s * (0.25 + 0.75 * p), 0, Math.PI * 2);
          cx.fillStyle = b.fire ? `rgba(255,132,32,${0.38 * inv})` : `rgba(190,150,100,${0.3 * inv})`; cx.fill();
          cx.strokeStyle = b.fire ? `rgba(110,28,8,${0.6 * inv})` : `rgba(54,40,26,${0.55 * inv})`;
          cx.lineWidth = Math.max(3.5, s * 0.125 * inv + 1); cx.stroke();
          cx.strokeStyle = b.fire ? `rgba(255,216,96,${0.96 * inv})` : `rgba(232,216,190,${0.86 * inv})`;
          cx.lineWidth = Math.max(1.8, s * 0.07 * inv); cx.stroke();
          for (let i = 0; i < 6; i++) {
            const an = i * Math.PI / 3 + b.seed;
            const d = b.r * s * (0.15 + 0.85 * p);
            ell(bx + Math.cos(an) * d, by + Math.sin(an) * d, Math.max(1.4, s * 0.072 * inv), Math.max(1.4, s * 0.072 * inv), b.fire ? '#ffe88a' : '#e0d2bc', b.fire ? '#7a2208' : '#3a2d1e', 0.9);
          }
        } else if (b.kind === 'meteor') {
          cx.beginPath(); cx.arc(bx, by, b.r * s * (0.25 + 0.85 * p), 0, Math.PI * 2);
          cx.fillStyle = `rgba(255,148,48,${0.4 * inv})`; cx.fill();
          cx.strokeStyle = `rgba(120,38,8,${0.62 * inv})`; cx.lineWidth = Math.max(3.8, s * 0.145 * inv + 1); cx.stroke();
          cx.strokeStyle = `rgba(255,240,148,${0.98 * inv})`; cx.lineWidth = Math.max(2.2, s * 0.08 * inv); cx.stroke();
        } else if (b.kind === 'pierce') {
          cx.strokeStyle = `rgba(60,48,28,${0.5 * inv})`;
          cx.lineWidth = Math.max(3.2, s * 0.11 * inv + 1.2);
          cx.beginPath(); cx.moveTo(bx, by); cx.lineTo(bx, by - b.len * s); cx.stroke();
          cx.strokeStyle = `rgba(255,248,220,${0.94 * inv})`;
          cx.lineWidth = Math.max(1.6, s * 0.058 * inv + 0.6);
          cx.beginPath(); cx.moveTo(bx, by); cx.lineTo(bx, by - b.len * s); cx.stroke();
        } else if (b.kind === 'chain') {
          for (const seg of b.segs) {
            // Тёмный контрастный ореол под молнией
            cx.strokeStyle = `rgba(16,44,86,${0.65 * inv})`;
            cx.lineWidth = Math.max(4.8, s * 0.2 * inv + 2);
            cx.beginPath();
            seg.forEach(([px, py], idx) => idx ? cx.lineTo(R.ox + px * s, R.top + py * s) : cx.moveTo(R.ox + px * s, R.top + py * s));
            cx.stroke();
            // Внешнее циановое свечение
            cx.strokeStyle = `rgba(82,222,255,${0.92 * inv})`;
            cx.lineWidth = Math.max(2.8, s * 0.125 * inv + 1.2);
            cx.beginPath();
            seg.forEach(([px, py], idx) => idx ? cx.lineTo(R.ox + px * s, R.top + py * s) : cx.moveTo(R.ox + px * s, R.top + py * s));
            cx.stroke();
            // Белая сердцевина разряда
            cx.strokeStyle = `rgba(255,255,255,${inv})`;
            cx.lineWidth = Math.max(1.3, s * 0.048 * inv + 0.5);
            cx.beginPath();
            seg.forEach(([px, py], idx) => idx ? cx.lineTo(R.ox + px * s, R.top + py * s) : cx.moveTo(R.ox + px * s, R.top + py * s));
            cx.stroke();
          }
        }
      }

      // Летящие снаряды (поверх спрайтов башен и врагов)
      for (const pr of projs) {
        if (pr.si !== si) continue;
        const p = Math.min(1, pr.t / pr.dur);
        const gx = pr.x0 + (pr.x1 - pr.x0) * p, gy = pr.y0 + (pr.y1 - pr.y0) * p;
        const px = R.ox + gx * s, py = R.top + gy * s;
        const dx = pr.x1 - pr.x0, dy = pr.y1 - pr.y0;
        const ang = Math.atan2(dy, dx);

        if (pr.kind === 'bolt') {
          const tailP = Math.max(0, p - 0.38);
          const tx = R.ox + (pr.x0 + dx * tailP) * s, ty = R.top + (pr.y0 + dy * tailP) * s;
          cx.strokeStyle = 'rgba(38,28,16,0.55)';
          cx.lineWidth = Math.max(3.6, s * 0.11);
          cx.beginPath(); cx.moveTo(tx, ty); cx.lineTo(px, py); cx.stroke();
          cx.strokeStyle = pr.br === 'a' ? '#ffe47a' : pr.br === 'b' ? '#8ce8ff' : '#fff9e6';
          cx.lineWidth = Math.max(2, s * 0.062);
          cx.beginPath(); cx.moveTo(tx, ty); cx.lineTo(px, py); cx.stroke();
          cx.save(); cx.translate(px, py); cx.rotate(ang);
          poly([[s * 0.14, 0], [-s * 0.09, -s * 0.062], [-s * 0.09, s * 0.062]], '#ffffff', '#2b2118', 1.1);
          cx.restore();
        } else if (pr.kind === 'rock') {
          const arc = Math.sin(Math.PI * p);
          const scale = 1 + 0.55 * arc;
          const elev = arc * s * 0.38;
          // Тень на земле
          ell(px, py + s * 0.05, s * 0.11, s * 0.065, `rgba(0,0,0,${0.3 - 0.12 * arc})`);
          // Хвост дыма или пламени
          const tailP = Math.max(0, p - 0.14);
          const tailP2 = Math.max(0, p - 0.24);
          const tx = R.ox + (pr.x0 + dx * tailP) * s, ty = R.top + (pr.y0 + dy * tailP) * s - Math.sin(Math.PI * tailP) * s * 0.38;
          const tx2 = R.ox + (pr.x0 + dx * tailP2) * s, ty2 = R.top + (pr.y0 + dy * tailP2) * s - Math.sin(Math.PI * tailP2) * s * 0.38;
          if (pr.br === 'a') {
            ell(tx2, ty2, s * 0.075, s * 0.075, 'rgba(255,104,24,0.42)');
            ell(tx, ty, s * 0.11, s * 0.11, 'rgba(255,158,44,0.68)');
            ell(px, py - elev, s * 0.135 * scale, s * 0.135 * scale, '#ff6d1a', '#4a1608', 1.4);
            ell(px - s * 0.02, py - elev - s * 0.02, s * 0.07 * scale, s * 0.07 * scale, '#fff4a8');
          } else {
            ell(tx2, ty2, s * 0.055, s * 0.055, 'rgba(110,104,96,0.28)');
            ell(tx, ty, s * 0.08, s * 0.08, 'rgba(255,148,54,0.45)');
            ell(px, py - elev, s * 0.125 * scale, s * 0.125 * scale, pr.br === 'b' ? '#3d4147' : '#635d55', '#211b15', 1.5);
            ell(px - s * 0.03 * scale, py - elev - s * 0.03 * scale, s * 0.044 * scale, s * 0.034 * scale, '#c2c6cc');
          }
        } else if (pr.kind === 'orb') {
          const isFire = pr.br === 'a';
          const cCore = isFire ? '#ff8b24' : '#9c5cff';
          const cGlow = isFire ? '#ffd27a' : '#e0b8ff';
          const rad = s * (pr.splashR > 0 ? 0.19 : 0.15);
          const gr = cx.createRadialGradient(px, py, 0, px, py, rad * 1.75);
          gr.addColorStop(0, '#ffffff');
          gr.addColorStop(0.42, cGlow);
          gr.addColorStop(0.76, cCore + 'bb');
          gr.addColorStop(1, cCore + '00');
          cx.fillStyle = gr;
          cx.beginPath(); cx.arc(px, py, rad * 1.75, 0, Math.PI * 2); cx.fill();
          ell(px, py, rad * 0.56, rad * 0.56, '#ffffff', isFire ? '#8a3208' : '#3a1a66', 0.9);
        } else if (pr.kind === 'shard') {
          const tailP = Math.max(0, p - 0.25);
          const tx = R.ox + (pr.x0 + dx * tailP) * s, ty = R.top + (pr.y0 + dy * tailP) * s;
          cx.strokeStyle = 'rgba(180,236,255,0.6)';
          cx.lineWidth = Math.max(2, s * 0.055);
          cx.beginPath(); cx.moveTo(tx, ty); cx.lineTo(px, py); cx.stroke();
          cx.save(); cx.translate(px, py); cx.rotate(ang);
          poly([[s * 0.16, 0], [0, -s * 0.075], [-s * 0.14, 0], [0, s * 0.075]], '#eefbff', '#1c5c85', 1.3);
          cx.restore();
        }
      }
    }

    // 8. Эффекты: монеты, гибель врага, прорыв
    for (const f of g.fx) if (f.side === si) {
      const a = 1 - f.t / 1.6;
      const y = R.top + Math.min(f.x, 10) * s - (rm ? s * 0.3 : f.t * s * 0.9);
      const x = R.ox + s * 2.5 + s * 0.6;
      if (!rm && f.kind === 'coin' && f.t < 0.5) { // облачко на месте гибели
        const k = f.t / 0.5, cy0 = R.top + Math.min(f.x, 10) * s, c0 = BC[f.type] || '#888';
        cx.globalAlpha = 1 - k;
        for (let i = 0; i < 6; i++) { const an = i * Math.PI / 3 + f.id; cx.beginPath(); cx.arc(R.ox + s * 2.5 + Math.cos(an) * s * 0.35 * k, cy0 + Math.sin(an) * s * 0.35 * k, s * 0.08 * (1 - k * 0.5), 0, Math.PI * 2); cx.fillStyle = i % 2 ? c0 : '#fff3c4'; cx.fill(); }
        cx.globalAlpha = 1;
      }
      cx.globalAlpha = rm ? (f.t < 1.2 ? 1 : Math.max(0, a * 4)) : Math.max(0, a);
      cx.font = `700 ${Math.max(11, s * 0.34)}px Rubik`; cx.textAlign = 'left';
      if (f.kind === 'coin') { cx.fillStyle = '#5a3a00'; T(R, '+' + fmt(f.v), x + 1, y + 1); cx.fillStyle = '#ffd34d'; T(R, '+' + fmt(f.v), x, y); }
      else { cx.fillStyle = '#ffdfd9'; cx.textAlign = 'center'; T(R, 'прорыв!', R.ox + s * 2.5, R.cb - (rm ? s * 0.25 : f.t * s * 0.5)); }
      cx.globalAlpha = 1;
    }
  }

  // Враги: смотрят вниз (по ходу движения). ph — фаза шага, привязана к пройденному пути.
  function drawBuyer(R, b, now, ico, rm) {
    const { x, y } = buyerXY(R, b), s = R.cs, t = b.type, r = s * SIZE[t], c = BC[t], dk = '#2b2118';
    const ph = b.x * 9 + b.id, sw = rm ? 0 : Math.sin(ph), bob = rm ? 0 : Math.abs(Math.cos(ph)) * r * 0.08;
    const eKey = 'enemy_' + t;
    const useSprite = atlasReady && !!RECTS[eKey];

    if (useSprite) {
      const sz = ico ? s * 0.92 : s * (ENEMY_SCALE[t] || 0.90);
      const walkBob = (rm || ico) ? 0 : Math.abs(Math.cos(ph)) * s * 0.045;
      const walkTilt = (rm || ico) ? 0 : Math.sin(ph) * 0.075;
      const Y = y - walkBob;

      cx.save(); cx.lineCap = 'round'; cx.lineJoin = 'round';
      // 1. Контактная тень на земле
      ell(x + s * 0.02, y + sz * 0.29, sz * 0.29, sz * 0.13, 'rgba(24, 18, 10, 0.38)');
      // 2. Кольца состояний позади спрайта
      if (b.slow < 1 && !B.buyers[t].unslowable) ell(x, y, sz * 0.43, sz * 0.36, 'rgba(159, 216, 255, 0.28)', 'rgba(191, 233, 255, 0.78)', 1.7);
      if (t === 'berserk' && b.left < b.desire * 0.5) ell(x, Y, sz * 0.46, sz * 0.41, '#ff3a2a44', '#ff5a3a99', 1.6);
      if (t === 'shaman' && !ico) {
        const pr = rm ? 0.6 : (now / 900 + b.id * 0.13) % 1;
        const hr = B.buyers.shaman.heal.r * s * (0.5 + 0.5 * pr);
        ell(x, Y, hr, hr, null, `rgba(120,235,120,${rm ? 0.32 : 0.55 * (1 - pr)})`, 2);
      }

      // 3. Рисованный спрайт с живым шагом и наклоном
      cx.save();
      cx.translate(x, Y);
      if (walkTilt) cx.rotate(walkTilt);
      drawSprite(eKey, cx, -sz / 2, -sz / 2, sz, sz);
      cx.restore();

      // 4. Мягкая радиальная вспышка попадания (без квадратного блика)
      if (b.hit) {
        const hr = sz * 0.40;
        const hg = cx.createRadialGradient(x, Y, 0, x, Y, hr);
        hg.addColorStop(0, 'rgba(255,255,255,0.62)');
        hg.addColorStop(0.55, 'rgba(255,255,255,0.22)');
        hg.addColorStop(1, 'rgba(255,255,255,0)');
        cx.fillStyle = hg;
        cx.beginPath(); cx.arc(x, Y, hr, 0, Math.PI * 2); cx.fill();
      }
      // 5. Языки пламени при горении
      if (b.burnT > 0) for (let i = 0; i < 3; i++) {
        const fl = rm ? 0.25 : (now / 120 + i * 1.7 + b.id) % 1;
        ell(x + (i - 1) * sz * 0.18, Y - sz * 0.12 - fl * sz * 0.34, sz * 0.065 * (1 - fl * 0.65), sz * 0.1 * (1 - fl * 0.65), i % 2 ? '#ffb82a' : '#ff5a1a');
      }
      cx.restore();

      if (ico) {
        const ac = C.ARMOR[B.buyers[t].armor].color, sx = x + sz * 0.20, sy = y + sz * 0.18, sh = sz * 0.24;
        poly([[sx, sy], [sx + sh * 0.9, sy], [sx + sh * 0.9, sy + sh * 0.55], [sx + sh * 0.45, sy + sh], [sx, sy + sh * 0.55]], ac, '#1a120c', 2);
        return;
      }

      // Полоса здоровья, щит брони и метка наёмника
      const f = Math.max(0, b.left / b.desire), bw = Math.max(sz * 0.64, s * 0.46), bh = Math.max(3, s * 0.08);
      const by = y - Math.max(r * 1.25, sz * 0.50) - bh - s * 0.03;
      cx.fillStyle = '#2a0f0b'; cx.fillRect(x - bw / 2 - 1, by - 1, bw + 2, bh + 2);
      cx.fillStyle = f > 0.5 ? '#6ad35a' : f > 0.25 ? '#f0c23a' : '#ef5a3c'; cx.fillRect(x - bw / 2, by, bw * f, bh);
      const ac = C.ARMOR[B.buyers[t].armor].color, sx = x - bw / 2 - bh * 1.6, sy = by - bh * 0.4, sh = bh * 1.9;
      poly([[sx, sy], [sx + sh * 0.9, sy], [sx + sh * 0.9, sy + sh * 0.55], [sx + sh * 0.45, sy + sh], [sx, sy + sh * 0.55]], ac, '#1a120c', 1);
      if (b.from != null) {
        cx.setLineDash([3, 3]); cx.beginPath(); cx.arc(x, y, Math.max(r * 1.35, sz * 0.42) + s * 0.05, 0, Math.PI * 2); cx.strokeStyle = '#ff4a3a'; cx.lineWidth = 2; cx.stroke(); cx.setLineDash([]);
        const dx = x + bw / 2 + bh * 0.9, dy = by + bh * 0.45, dr = Math.max(3.2, bh * 1.05);
        poly([[dx, dy - dr], [dx + dr, dy], [dx, dy + dr], [dx - dr, dy]], '#ff4a3a', '#4a0d08', 1);
      }
      return;
    }

    // Запасная отрисовка для врагов вне атласа (ghost, golem, boss) + fallback если атлас ещё не загружен
    cx.save(); cx.lineCap = 'round'; cx.lineJoin = 'round';
    ell(x + s * 0.03, y + r * 0.62, r * 1.02, r * 0.44, 'rgba(24, 18, 10, 0.38)');
    if (b.slow < 1 && !B.buyers[t].unslowable) ell(x, y, r * 1.45, r * 1.45, '#9fd8ff40', '#bfe9ffaa', 1.5);
    const leg = (dx, k) => ell(x + dx, y + r * 0.56 + sw * r * 0.34 * k, r * 0.22, r * 0.29, '#4a3d31', dk, Math.max(1.4, r * 0.09));
    const Y = y - bob;
    const lwOut = Math.max(1.8, r * 0.11);

    if (t === 'goblin') {
      leg(-r * 0.4, 1); leg(r * 0.4, -1);
      poly([[x - r * 0.75, Y - r * 0.35], [x - r * 1.55, Y - r * 0.95], [x - r * 0.45, Y - r * 0.75]], shade(c, 0.15), dk, 1.4);
      poly([[x + r * 0.75, Y - r * 0.35], [x + r * 1.55, Y - r * 0.95], [x + r * 0.45, Y - r * 0.75]], shade(c, 0.15), dk, 1.4);
      ell(x, Y, r * 0.85, r * 0.9, c, dk, 1.6);
      ell(x - r * 0.3, Y + r * 0.05, r * 0.14, r * 0.16, '#ffe66b'); ell(x + r * 0.3, Y + r * 0.05, r * 0.14, r * 0.16, '#ffe66b');
      cx.strokeStyle = '#cfd6db'; cx.lineWidth = Math.max(1.5, r * 0.18); cx.beginPath(); cx.moveTo(x + r * 0.8, Y + r * 0.2); cx.lineTo(x + r * 1.15, Y + r * 0.9 + sw * r * 0.2); cx.stroke();
    } else if (t === 'wolf') {
      const wag = rm ? 0 : Math.sin(now / 90 + b.id) * r * 0.35;
      cx.strokeStyle = shade(c, -0.2); cx.lineWidth = r * 0.35; cx.beginPath(); cx.moveTo(x, Y - r * 0.9); cx.quadraticCurveTo(x + wag, Y - r * 1.4, x + wag * 1.3, Y - r * 1.7); cx.stroke();
      for (const [dx, dy, k] of [[-0.45, -0.5, 1], [0.45, -0.5, -1], [-0.45, 0.4, -1], [0.45, 0.4, 1]]) ell(x + dx * r, Y + dy * r + sw * r * 0.3 * k, r * 0.17, r * 0.24, dk);
      ell(x, Y - r * 0.1, r * 0.62, r * 1.0, c, dk, 1.6);
      poly([[x - r * 0.5, Y + r * 0.5], [x + r * 0.5, Y + r * 0.5], [x, Y + r * 1.35]], shade(c, 0.12), dk, 1.3);
      poly([[x - r * 0.45, Y + r * 0.55], [x - r * 0.6, Y + r * 0.15], [x - r * 0.15, Y + r * 0.45]], dk);
      poly([[x + r * 0.45, Y + r * 0.55], [x + r * 0.6, Y + r * 0.15], [x + r * 0.15, Y + r * 0.45]], dk);
      ell(x - r * 0.18, Y + r * 0.8, r * 0.09, r * 0.09, '#ffd84a'); ell(x + r * 0.18, Y + r * 0.8, r * 0.09, r * 0.09, '#ffd84a');
    } else if (t === 'berserk') {
      const rage = b.left < b.desire * 0.5;
      if (rage) ell(x, Y, r * 1.5, r * 1.5, '#ff3a2a33');
      leg(-r * 0.4, 1); leg(r * 0.4, -1);
      rr(x - r * 0.8, Y - r * 0.75, r * 1.6, r * 1.5, r * 0.35, rage ? '#c23a22' : c, dk, 1.6);
      poly([[x - r * 0.55, Y - r * 0.6], [x - r * 1.1, Y - r * 1.25], [x - r * 0.3, Y - r * 0.8]], '#efe3c8', dk, 1.1);
      poly([[x + r * 0.55, Y - r * 0.6], [x + r * 1.1, Y - r * 1.25], [x + r * 0.3, Y - r * 0.8]], '#efe3c8', dk, 1.1);
      ell(x - r * 0.28, Y, r * 0.12, r * 0.12, rage ? '#fff04a' : '#ffffff'); ell(x + r * 0.28, Y, r * 0.12, r * 0.12, rage ? '#fff04a' : '#ffffff');
      const ax = x + r * 0.95, ay = Y + sw * r * 0.3;
      cx.strokeStyle = '#6b4a24'; cx.lineWidth = Math.max(1.5, r * 0.16); cx.beginPath(); cx.moveTo(ax, ay - r * 0.7); cx.lineTo(ax, ay + r * 0.7); cx.stroke();
      poly([[ax, ay + r * 0.6], [ax + r * 0.55, ay + r * 0.35], [ax + r * 0.55, ay + r * 0.95]], '#cfd6db', dk, 1.1);
    } else if (t === 'shaman') {
      if (!ico) {
        const pr = rm ? 0.6 : (now / 900 + b.id * 0.13) % 1;
        ell(x, Y, B.buyers.shaman.heal.r * s * (0.5 + 0.5 * pr), B.buyers.shaman.heal.r * s * (0.5 + 0.5 * pr), null, `rgba(120,230,120,${rm ? 0.3 : 0.5 * (1 - pr)})`, 2);
      }
      poly([[x, Y - r * 1.0], [x + r * 0.95, Y + r * 0.85], [x - r * 0.95, Y + r * 0.85]], c, dk, 1.6);
      ell(x, Y - r * 0.15, r * 0.42, r * 0.42, '#e8d6b0', dk, 1.1);
      cx.fillStyle = '#2a1a10'; cx.fillRect(x - r * 0.25, Y - r * 0.2, r * 0.5, r * 0.1);
      cx.strokeStyle = '#6b4a24'; cx.lineWidth = Math.max(1.5, r * 0.15); cx.beginPath(); cx.moveTo(x - r * 1.0, Y + r * 0.9); cx.lineTo(x - r * 1.0, Y - r * 0.9); cx.stroke();
      ell(x - r * 1.0, Y - r * 1.0, r * 0.28, r * 0.28, '#7cf07c', '#2f7a2f', 1.1);
    } else if (t === 'knight') {
      leg(-r * 0.38, 1); leg(r * 0.38, -1);
      rr(x - r * 0.8, Y - r * 0.8, r * 1.6, r * 1.6, r * 0.3, '#a8b0ba', dk, 1.6);
      rr(x - r * 0.55, Y - r * 0.6, r * 1.1, r * 0.95, r * 0.25, '#c9d0d8', dk, 1.6);
      cx.fillStyle = '#1f2328'; cx.fillRect(x - r * 0.42, Y - r * 0.1, r * 0.84, r * 0.14);
      const sx = x - r * 0.95;
      poly([[sx - r * 0.35, Y - r * 0.2], [sx + r * 0.35, Y - r * 0.2], [sx + r * 0.3, Y + r * 0.5], [sx, Y + r * 0.85], [sx - r * 0.3, Y + r * 0.5]], c, dk, 1.3);
    } else if (t === 'warlock') {
      const orb = rm ? b.id : now / 300 + b.id;
      poly([[x, Y - r * 1.15], [x + r * 0.95, Y + r * 0.9], [x - r * 0.95, Y + r * 0.9]], c, dk, 1.6);
      poly([[x, Y - r * 1.15], [x + r * 0.95, Y + r * 0.9], [x, Y + r * 0.9]], shade(c, -0.15));
      ell(x, Y + r * 0.05, r * 0.45, r * 0.4, '#1a0f24');
      ell(x - r * 0.17, Y + r * 0.05, r * 0.09, r * 0.09, '#e8b6ff'); ell(x + r * 0.17, Y + r * 0.05, r * 0.09, r * 0.09, '#e8b6ff');
      const ox = x + Math.cos(orb) * r * 1.2, oy = Y + Math.sin(orb) * r * 0.6;
      const gr = cx.createRadialGradient(ox, oy, 0, ox, oy, r * 0.45); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.5, '#c58cff'); gr.addColorStop(1, '#c58cff00');
      cx.fillStyle = gr; cx.beginPath(); cx.arc(ox, oy, r * 0.45, 0, Math.PI * 2); cx.fill();
    } else if (t === 'ghost') {
      // Светящийся призрак с рваным краем, капюшоном и блуждающими огоньками
      const fl = rm ? 0 : Math.sin(now / 220 + b.id) * r * 0.14;
      const gy = Y + fl;
      // Внешнее холодное свечение
      const aura = cx.createRadialGradient(x, gy, r * 0.2, x, gy, r * 1.42);
      aura.addColorStop(0, 'rgba(170, 240, 255, 0.46)');
      aura.addColorStop(1, 'rgba(120, 210, 255, 0)');
      cx.fillStyle = aura;
      cx.beginPath(); cx.arc(x, gy, r * 1.42, 0, Math.PI * 2); cx.fill();
      // Блуждающие огоньки
      for (const sd of [-1, 1]) {
        const wx = x + sd * r * 1.15, wy = gy - r * 0.15 + (rm ? 0 : Math.sin(now / 190 + sd * 2 + b.id) * r * 0.24);
        ell(wx, wy, r * 0.18, r * 0.18, 'rgba(166, 246, 255, 0.65)');
        ell(wx, wy, r * 0.08, r * 0.08, '#ffffff');
      }
      // Тёмный рваный подол + бледно-голубой силуэт капюшона
      cx.beginPath();
      cx.moveTo(x - r * 0.92, gy + r * 0.24);
      cx.bezierCurveTo(x - r * 0.98, gy - r * 0.96, x + r * 0.98, gy - r * 0.96, x + r * 0.92, gy + r * 0.24);
      const hem = [];
      for (let i = 0; i <= 4; i++) {
        const hx = x + r * 0.92 - i * r * 0.46;
        const hy = gy + r * (i % 2 ? 1.05 : 0.62) + (rm ? 0 : Math.sin(now / 160 + i * 1.5 + b.id) * r * 0.12);
        hem.push([hx, hy]);
      }
      hem.forEach(([hx, hy]) => cx.lineTo(hx, hy));
      cx.closePath();
      const bodyG = cx.createLinearGradient(x, gy - r * 0.9, x, gy + r * 1.05);
      bodyG.addColorStop(0, '#eefaff');
      bodyG.addColorStop(0.55, '#a8dff5');
      bodyG.addColorStop(1, '#366078');
      cx.fillStyle = bodyG;
      cx.fill();
      cx.strokeStyle = dk; cx.lineWidth = lwOut; cx.stroke();
      // Светлая внутренняя драпировка (цел-блик сверху-слева)
      poly([
        [x - r * 0.56, gy - r * 0.44], [x + r * 0.12, gy - r * 0.66],
        [x - r * 0.18, gy + r * 0.46], [x - r * 0.62, gy + r * 0.18],
      ], 'rgba(255,255,255,0.42)');
      // Тёмный проём капюшона и сияющие циановые глаза
      ell(x, gy + r * 0.12, r * 0.44, r * 0.36, '#142633', dk, Math.max(1.2, r * 0.08));
      ell(x - r * 0.18, gy + r * 0.12, r * 0.12, r * 0.14, '#6cf4ff');
      ell(x + r * 0.18, gy + r * 0.12, r * 0.12, r * 0.14, '#6cf4ff');
      ell(x - r * 0.18, gy + r * 0.12, r * 0.05, r * 0.06, '#ffffff');
      ell(x + r * 0.18, gy + r * 0.12, r * 0.05, r * 0.06, '#ffffff');
    } else if (t === 'golem') {
      // Массивный базальтовый голем с магмовыми рунами и чёткими гранями
      leg(-r * 0.46, 1); leg(r * 0.46, -1);
      // Массивные каменные кулаки
      const fL = Y + r * 0.22 + sw * r * 0.18, fR = Y + r * 0.22 - sw * r * 0.18;
      poly([[x - r * 1.24, fL - r * 0.2], [x - r * 0.78, fL - r * 0.34], [x - r * 0.66, fL + r * 0.28], [x - r * 1.08, fL + r * 0.36]], '#6b655c', dk, lwOut);
      poly([[x - r * 1.24, fL - r * 0.2], [x - r * 0.78, fL - r * 0.34], [x - r * 0.9, fL + r * 0.04]], '#9d9589');
      poly([[x + r * 1.24, fR - r * 0.2], [x + r * 0.78, fR - r * 0.34], [x + r * 0.66, fR + r * 0.28], [x + r * 1.08, fR + r * 0.36]], '#5d574f', dk, lwOut);
      poly([[x + r * 1.24, fR - r * 0.2], [x + r * 0.78, fR - r * 0.34], [x + r * 0.9, fR + r * 0.04]], '#8c8478');
      // Главная базальтовая глыба торса
      poly([
        [x - r * 0.96, Y - r * 0.32], [x - r * 0.56, Y - r * 0.98], [x + r * 0.54, Y - r * 0.94],
        [x + r * 0.98, Y - r * 0.22], [x + r * 0.74, Y + r * 0.76], [x - r * 0.68, Y + r * 0.78],
      ], '#736c62', dk, lwOut);
      // Тёплая освещённая верхняя грань
      poly([[x - r * 0.56, Y - r * 0.98], [x + r * 0.54, Y - r * 0.94], [x + r * 0.14, Y - r * 0.24], [x - r * 0.68, Y - r * 0.22]], '#a69c8b', dk, Math.max(1.2, r * 0.05));
      // Тёмная тень справа-снизу
      poly([[x + r * 0.98, Y - r * 0.22], [x + r * 0.74, Y + r * 0.76], [x + r * 0.12, Y + r * 0.56], [x + r * 0.14, Y - r * 0.24]], '#4d4740');
      // Горящие магмовые трещины и руны
      cx.strokeStyle = 'rgba(255, 166, 46, 0.92)';
      cx.lineWidth = Math.max(1.6, r * 0.085);
      cx.beginPath();
      cx.moveTo(x - r * 0.18, Y - r * 0.64); cx.lineTo(x + r * 0.06, Y - r * 0.32); cx.lineTo(x - r * 0.12, Y + r * 0.02); cx.lineTo(x + r * 0.18, Y + r * 0.42);
      cx.moveTo(x - r * 0.46, Y - r * 0.08); cx.lineTo(x - r * 0.12, Y + r * 0.02);
      cx.stroke();
      cx.strokeStyle = '#fff0a8';
      cx.lineWidth = Math.max(0.8, r * 0.032);
      cx.stroke();
      // Светящиеся янтарные глаза
      ell(x - r * 0.32, Y + r * 0.26, r * 0.15, r * 0.12, '#ff8d1e', dk, 0.9);
      ell(x + r * 0.32, Y + r * 0.26, r * 0.15, r * 0.12, '#ff8d1e', dk, 0.9);
      ell(x - r * 0.32, Y + r * 0.26, r * 0.07, r * 0.06, '#fff3a8');
      ell(x + r * 0.32, Y + r * 0.26, r * 0.07, r * 0.06, '#fff3a8');
    } else { // тролль-вожак (boss)
      // Массивные ноги
      ell(x - r * 0.48, y + r * 0.66 + sw * r * 0.24, r * 0.28, r * 0.24, '#3e5232', dk, lwOut);
      ell(x + r * 0.48, y + r * 0.66 - sw * r * 0.24, r * 0.28, r * 0.24, '#3e5232', dk, lwOut);
      // Дубина с железными обручами и шипами справа
      const cxl = x + r * 1.04, cyl = Y + sw * r * 0.22;
      cx.save(); cx.translate(cxl, cyl); cx.rotate(-0.18 + sw * 0.12);
      rr(-r * 0.14, -r * 0.65, r * 0.28, r * 1.4, r * 0.1, '#6b4724', dk, Math.max(1.6, r * 0.08));
      ell(0, r * 0.72, r * 0.34, r * 0.42, '#5c3c1e', dk, lwOut);
      rr(-r * 0.34, r * 0.54, r * 0.68, r * 0.14, r * 0.04, '#5a636e', dk, 1.1);
      rr(-r * 0.28, r * 0.84, r * 0.56, r * 0.12, r * 0.04, '#5a636e', dk, 1.1);
      poly([[-r * 0.32, r * 0.6], [-r * 0.52, r * 0.54], [-r * 0.3, r * 0.72]], '#d8e0e6', dk, 0.9);
      poly([[r * 0.32, r * 0.6], [r * 0.52, r * 0.54], [r * 0.3, r * 0.72]], '#d8e0e6', dk, 0.9);
      cx.restore();
      // Могучее мускулистое тело тролля
      ell(x, Y, r * 0.98, r * 0.92, '#5d7d47', dk, Math.max(2, r * 0.1));
      ell(x - r * 0.14, Y - r * 0.16, r * 0.68, r * 0.54, '#799c5e');
      // Стальные наплечники с заклёпками
      for (const sd of [-1, 1]) {
        poly([
          [x + sd * r * 0.42, Y - r * 0.62], [x + sd * r * 1.06, Y - r * 0.42],
          [x + sd * r * 1.12, Y + r * 0.16], [x + sd * r * 0.62, Y + r * 0.06],
        ], '#7c858f', dk, lwOut);
        ell(x + sd * r * 0.78, Y - r * 0.24, r * 0.08, r * 0.08, '#c8d0d8', dk, 0.8);
      }
      // Брюшко-доспех / кожаный ремень
      rr(x - r * 0.58, Y + r * 0.26, r * 1.16, r * 0.26, r * 0.08, '#6e4926', dk, 1.3);
      ell(x, Y + r * 0.39, r * 0.14, r * 0.12, '#d9b24c', dk, 1);
      // Грозная морда с бровной дугой, горящими глазами и бивнями
      ell(x, Y + r * 0.12, r * 0.58, r * 0.46, '#6e8f55', dk, 1.4);
      cx.strokeStyle = dk; cx.lineWidth = Math.max(2, r * 0.12);
      cx.beginPath(); cx.moveTo(x - r * 0.42, Y - r * 0.04); cx.lineTo(x, Y + r * 0.08); cx.lineTo(x + r * 0.42, Y - r * 0.04); cx.stroke();
      ell(x - r * 0.26, Y + r * 0.12, r * 0.11, r * 0.1, '#ffef7a', dk, 0.8);
      ell(x + r * 0.26, Y + r * 0.12, r * 0.11, r * 0.1, '#ffef7a', dk, 0.8);
      // Изогнутые клыки из нижней челюсти
      poly([[x - r * 0.38, Y + r * 0.46], [x - r * 0.28, Y + r * 0.94], [x - r * 0.14, Y + r * 0.48]], '#f5edd6', dk, 1.2);
      poly([[x + r * 0.38, Y + r * 0.46], [x + r * 0.28, Y + r * 0.94], [x + r * 0.14, Y + r * 0.48]], '#f5edd6', dk, 1.2);
      // Сферы регенерации, если ранен
      if (b.left < b.desire) for (let i = 0; i < 3; i++) {
        const an = (rm ? 0 : now / 400) + i * 2.1;
        const ox = x + Math.cos(an) * r * 1.16, oy = Y + Math.sin(an) * r * 1.08;
        ell(ox, oy, r * 0.14, r * 0.14, 'rgba(130,255,120,0.45)');
        ell(ox, oy, r * 0.08, r * 0.08, '#9cff8a', '#1e5c1a', 0.8);
      }
    }
    if (b.burnT > 0) for (let i = 0; i < 3; i++) { const fl = rm ? 0.25 : (now / 120 + i * 1.7 + b.id) % 1; ell(x + (i - 1) * r * 0.5, Y - r * 0.3 - fl * r, r * 0.16 * (1 - fl * 0.7), r * 0.24 * (1 - fl * 0.7), i % 2 ? '#ffb02a' : '#ff5a1a'); }
    if (b.hit) {
      const hg = cx.createRadialGradient(x, Y, 0, x, Y, r * 1.05);
      hg.addColorStop(0, 'rgba(255,255,255,0.55)');
      hg.addColorStop(1, 'rgba(255,255,255,0)');
      cx.fillStyle = hg;
      cx.beginPath(); cx.arc(x, Y, r * 1.05, 0, Math.PI * 2); cx.fill();
    }
    cx.restore();
    if (ico) { // иконка: только значок брони в углу
      const ac = C.ARMOR[B.buyers[t].armor].color, sx = x + r * 0.55, sy = y + r * 0.45, sh = r * 0.75;
      poly([[sx, sy], [sx + sh * 0.9, sy], [sx + sh * 0.9, sy + sh * 0.55], [sx + sh * 0.45, sy + sh], [sx, sy + sh * 0.55]], ac, '#1a120c', 1.6);
      return;
    }
    // значок брони и полоса здоровья
    const f = Math.max(0, b.left / b.desire), bw = Math.max(r * 2.4, s * 0.45), bh = Math.max(3, s * 0.08), by = y - r * 1.25 - bh - s * 0.04;
    cx.fillStyle = '#2a0f0b'; cx.fillRect(x - bw / 2 - 1, by - 1, bw + 2, bh + 2);
    cx.fillStyle = f > 0.5 ? '#6ad35a' : f > 0.25 ? '#f0c23a' : '#ef5a3c'; cx.fillRect(x - bw / 2, by, bw * f, bh);
    const ac = C.ARMOR[B.buyers[t].armor].color, sx = x - bw / 2 - bh * 1.6, sy = by - bh * 0.4, sh = bh * 1.9;
    poly([[sx, sy], [sx + sh * 0.9, sy], [sx + sh * 0.9, sy + sh * 0.55], [sx + sh * 0.45, sy + sh], [sx, sy + sh * 0.55]], ac, '#1a120c', 1);
    if (b.from != null) {
      cx.setLineDash([3, 3]); cx.beginPath(); cx.arc(x, y, r * 1.35 + s * 0.06, 0, Math.PI * 2); cx.strokeStyle = '#ff4a3a'; cx.lineWidth = 2; cx.stroke(); cx.setLineDash([]);
      const dx = x + bw / 2 + bh * 0.9, dy = by + bh * 0.45, dr = Math.max(3.2, bh * 1.05);
      poly([[dx, dy - dr], [dx + dr, dy], [dx, dy + dr], [dx - dr, dy]], '#ff4a3a', '#4a0d08', 1);
    }
  }

  // Плашка-бейдж внутри двора замка (не перекрывает ворота и не вылезает за нижний край)
  function drawStatusPill(R, text, px, py, s, fill, border, textCol) {
    cx.save();
    cx.translate(px, py);
    if (R.hor) cx.rotate(Math.PI / 2);
    const fs = Math.max(9.5, s * 0.235);
    cx.font = `700 ${fs}px Rubik`;
    cx.textAlign = 'center';
    cx.textBaseline = 'middle';
    const tw = cx.measureText(text).width;
    const pw = tw + s * 0.38;
    const ph = Math.max(fs * 1.5, s * 0.34);
    rr(-pw / 2, -ph / 2, pw, ph, ph / 2, fill, border, 1.35);
    cx.fillStyle = textCol;
    cx.fillText(text, 0, 0.5);
    cx.restore();
  }

  // ------------------------------------------------------------ замок Короля с визуальными улучшениями
  function drawCouncil(R, side, si, g) {
    const s = R.cs, y0 = R.cb + s * 0.12, c = SIDEC[si], comp = g.phase !== 'day', h = comp ? s * 0.95 : s * 2.0;
    const upg = side.upg || { authority: 0, reception: 0, heralds: 0 };
    const authLv = upg.authority || 0, recLv = upg.reception || 0, herLv = upg.heralds || 0;
    const wx = R.ox + s * 0.55, wy = y0 + s * 0.12, ww = s * 3.9;
    const outC = '#35291e', outW = Math.max(1.8, s * 0.044);

    // 1. Укреплённая стена с тёмным контуром, тенью и кладкой
    rr(wx + s * 0.04, wy + s * 0.06, ww, h, s * 0.1, 'rgba(26,18,10,0.34)');
    rr(wx, wy, ww, h, s * 0.1, '#b8ae9b', authLv >= 2 ? '#e0b848' : outC, authLv >= 3 ? 2.8 : outW);
    // Внутренний двор (чуть светлее камня)
    rr(wx + s * 0.09, wy + s * 0.09, ww - s * 0.18, h - s * 0.18, s * 0.06, '#c4baa6', authLv >= 1 ? (authLv === 3 ? '#f4cc5a' : '#e3c063aa') : '#8f8574', authLv >= 3 ? 1.8 : 1);

    // Горизонтальные и вертикальные швы каменной кладки
    cx.strokeStyle = 'rgba(53, 41, 30, 0.22)'; cx.lineWidth = Math.max(0.8, s * 0.018);
    const rows = comp ? 2 : 4;
    for (let r = 1; r <= rows; r++) {
      const ly = wy + (h * r) / (rows + 1);
      cx.beginPath(); cx.moveTo(wx + s * 0.1, ly); cx.lineTo(wx + ww - s * 0.1, ly); cx.stroke();
      const segs = 5;
      for (let b = 1; b < segs; b++) {
        const bx = wx + ((b + (r % 2 ? 0.3 : -0.15)) * ww) / segs;
        if (bx > wx + s * 0.2 && bx < wx + ww - s * 0.2) {
          cx.beginPath(); cx.moveTo(bx, ly - h / (rows + 1)); cx.lineTo(bx, ly); cx.stroke();
        }
      }
    }
    // Зубцы вдоль верха стены с фаской
    for (let k = 0; k < 9; k++) {
      const mx = R.ox + s * (0.66 + k * 0.415);
      rr(mx, y0 + s * 0.01, s * 0.22, s * 0.17, s * 0.03, authLv >= 2 && k % 2 === 0 ? '#f0da9a' : '#ded7c6', outC, Math.max(1.1, s * 0.026));
      cx.fillStyle = 'rgba(255,252,238,0.45)';
      cx.fillRect(mx + s * 0.03, y0 + s * 0.03, s * 0.16, s * 0.045);
    }

    // 2. Деревянные арочные ворота с железными петлями внизу по центру
    const kx = R.ox + s * 2.5, ky = y0 + s * 0.42;
    const gateW = s * 0.68, gateH = comp ? s * 0.34 : s * 0.44, gateBot = wy + h, gateTop = gateBot - gateH;
    cx.fillStyle = '#5e3c20';
    cx.beginPath();
    cx.arc(kx, gateTop + s * 0.2, gateW / 2, Math.PI, 0, false);
    cx.lineTo(kx + gateW / 2, gateBot);
    cx.lineTo(kx - gateW / 2, gateBot);
    cx.closePath();
    cx.fill();
    cx.save(); cx.clip();
    // Вертикальные доски ворот
    cx.strokeStyle = 'rgba(34,20,10,0.65)'; cx.lineWidth = Math.max(0.9, s * 0.02);
    for (const dx of [-0.17, 0, 0.17]) {
      cx.beginPath(); cx.moveTo(kx + s * dx, gateTop - s * 0.12); cx.lineTo(kx + s * dx, gateBot); cx.stroke();
    }
    // Железные петли-скобы
    cx.fillStyle = '#3a3f46';
    cx.fillRect(kx - gateW / 2, gateBot - gateH * 0.35, gateW * 0.34, Math.max(2, s * 0.045));
    cx.fillRect(kx + gateW * 0.16, gateBot - gateH * 0.35, gateW * 0.34, Math.max(2, s * 0.045));
    cx.restore();
    cx.strokeStyle = outC; cx.lineWidth = Math.max(1.5, s * 0.036);
    cx.beginPath();
    cx.arc(kx, gateTop + s * 0.2, gateW / 2, Math.PI, 0, false);
    cx.lineTo(kx + gateW / 2, gateBot);
    cx.lineTo(kx - gateW / 2, gateBot);
    cx.closePath();
    cx.stroke();
    // Кольца-ручки на створках
    ell(kx - s * 0.09, gateBot - gateH * 0.26, Math.max(1.1, s * 0.026), Math.max(1.1, s * 0.026), null, '#c8d0d8', 0.9);
    ell(kx + s * 0.09, gateBot - gateH * 0.26, Math.max(1.1, s * 0.026), Math.max(1.1, s * 0.026), null, '#c8d0d8', 0.9);

    // 3. Угловые башенки с куполами цвета команды и золотым навершием
    for (const tx of [0.55, 4.45]) {
      const bx = R.ox + s * tx, by = y0 + s * 0.36;
      ell(bx + s * 0.03, by + s * 0.05, s * 0.39, s * 0.39, 'rgba(26,18,10,0.34)');
      ell(bx, by, s * 0.38, s * 0.38, authLv >= 2 ? '#d6ccb8' : '#aba18e', authLv >= 3 ? '#f4cc5a' : outC, authLv >= 3 ? 2.5 : outW);
      ell(bx, by, s * 0.24, s * 0.24, c, outC, Math.max(1.2, s * 0.028));
      ell(bx - s * 0.06, by - s * 0.06, s * 0.075, s * 0.075, 'rgba(255,255,255,0.42)');
      ell(bx, by, Math.max(1.8, s * 0.055), Math.max(1.8, s * 0.055), '#f6cb48', '#5c3d06', 0.9);
    }

    // 4. Небольшие флажки команды по бокам от короны
    for (const dx of [-0.95, 0.95]) {
      const fx = kx + s * dx, fy = y0 + s * 0.38;
      cx.strokeStyle = outC; cx.lineWidth = Math.max(1.3, s * 0.035);
      cx.beginPath(); cx.moveTo(fx, fy + s * 0.16); cx.lineTo(fx, fy - s * 0.18); cx.stroke();
      poly([[fx, fy - s * 0.18], [fx + (dx < 0 ? -s * 0.24 : s * 0.24), fy - s * 0.1], [fx, fy - s * 0.02]], c, outC, 1);
    }

    // 5. Изумрудные кристаллы от «Лекари» (heralds 1–3)
    if (herLv > 0) {
      for (let i = 0; i < herLv; i++) {
        const off = (i - (herLv - 1) / 2) * s * 0.26;
        const gx = kx + s * 1.48 + off * 0.3, gy = y0 + s * (comp ? 0.68 : 0.72) + (i % 2) * s * 0.08;
        const gr = s * 0.12;
        ell(gx, gy, gr * 1.5, gr * 1.5, '#59f29833');
        poly([[gx, gy - gr], [gx + gr * 0.72, gy], [gx, gy + gr], [gx - gr * 0.72, gy]], '#5bf59c', '#1a4f30', 1.1);
        const lx = kx - s * 1.48 - off * 0.3;
        ell(lx, gy, gr * 1.5, gr * 1.5, '#59f29833');
        poly([[lx, gy - gr], [lx + gr * 0.72, gy], [lx, gy + gr], [lx - gr * 0.72, gy]], '#5bf59c', '#1a4f30', 1.1);
      }
    }

    // 6. Сияющий золотой меч/ореол от «Меч короля» (reception 1–3)
    if (recLv > 0) {
      const hr = s * (0.42 + recLv * 0.07);
      const gr = cx.createRadialGradient(kx, ky - s * 0.02, 0, kx, ky - s * 0.02, hr);
      gr.addColorStop(0, `rgba(255,244,180,${0.42 + recLv * 0.12})`);
      gr.addColorStop(1, 'rgba(244,197,83,0)');
      cx.fillStyle = gr;
      cx.beginPath(); cx.arc(kx, ky - s * 0.02, hr, 0, Math.PI * 2); cx.fill();
      cx.strokeStyle = outC; cx.lineWidth = Math.max(2.6, s * 0.08);
      cx.beginPath(); cx.moveTo(kx, ky - s * 0.34); cx.lineTo(kx, ky + s * 0.18); cx.stroke();
      cx.strokeStyle = recLv >= 3 ? '#fff3a8' : '#e8eef2'; cx.lineWidth = Math.max(1.5, s * 0.046);
      cx.beginPath(); cx.moveTo(kx, ky - s * 0.34); cx.lineTo(kx, ky + s * 0.18); cx.stroke();
      cx.strokeStyle = '#f0bd2e'; cx.lineWidth = Math.max(1.6, s * 0.048);
      cx.beginPath(); cx.moveTo(kx - s * 0.18, ky + s * 0.06); cx.lineTo(kx + s * 0.18, ky + s * 0.06); cx.stroke();
    }

    // 7. Детализированная золотая корона с камнями
    poly([
      [kx - s * 0.5, ky + s * 0.1], [kx - s * 0.52, ky - s * 0.16], [kx - s * 0.25, ky - s * 0.01],
      [kx, ky - s * 0.25], [kx + s * 0.25, ky - s * 0.01], [kx + s * 0.52, ky - s * 0.16],
      [kx + s * 0.5, ky + s * 0.1],
    ], '#f3c33a', outC, Math.max(1.5, s * 0.035));
    rr(kx - s * 0.5, ky + s * 0.04, s * 1.0, s * 0.09, s * 0.03, '#d7a11c', outC, Math.max(1, s * 0.025));
    ell(kx, ky - s * 0.03, Math.max(1.5, s * 0.055), Math.max(1.5, s * 0.055), '#ff5247', '#4a0d08', 0.9);
    ell(kx - s * 0.28, ky + s * 0.03, Math.max(1.2, s * 0.04), Math.max(1.2, s * 0.04), '#4bd2ff', '#1a3d52', 0.7);
    ell(kx + s * 0.28, ky + s * 0.03, Math.max(1.2, s * 0.04), Math.max(1.2, s * 0.04), '#4bd2ff', '#1a3d52', 0.7);

    cx.fillStyle = '#2a1d12'; cx.font = `700 ${Math.max(10, s * 0.24)}px Rubik`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
    if (!comp || !R.hor) T(R, 'Король', kx, ky + s * 0.34);

    const cn = side.council;
    if (g.phase !== 'day' || !cn) return;
    // Прорвавшиеся враги: размещаем компактно между подписью «Король» и нижними воротами
    const q = (cn.serving ? [cn.serving] : []).concat(cn.queue), rad = s * 0.115;
    q.slice(0, 14).forEach((b, i) => {
      const col = i % 7, row = Math.floor(i / 7), x = R.ox + s * (1.24 + col * 0.42), y = y0 + s * (1.06 + row * 0.30);
      cx.beginPath(); cx.arc(x, y, rad, 0, Math.PI * 2); cx.fillStyle = BC[b.type]; cx.fill(); cx.strokeStyle = '#ff4a3a'; cx.lineWidth = 1.8; cx.stroke();
      if (i === 0 && cn.serving) { cx.beginPath(); cx.arc(x, y, rad + 3.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - cn.left / cn.total)); cx.strokeStyle = '#f0bd2e'; cx.lineWidth = 2.6; cx.stroke(); }
    });
    if (q.length > 14) { cx.fillStyle = '#2a1d12'; cx.font = `700 ${Math.max(10, s * 0.24)}px Rubik`; T(R, '+' + (q.length - 14), R.ox + s * 4.25, y0 + s * 1.24); }
    // Аккуратные плашки-бейджи строго внутри двора замка (y0 + h * 0.68), не перекрывают ворота!
    const badgeY = y0 + h * 0.68;
    if (cn.final != null && !cn.done) {
      drawStatusPill(R, 'Последний бой: ' + Math.ceil(cn.final) + ' с', kx, badgeY, s, '#2a1414e6', '#ff8a7aaa', '#ffd9d2');
    } else if (cn.done) {
      drawStatusPill(R, 'Волна отбита', kx, badgeY, s, '#1d2a14e6', '#7ccf6aaa', '#e9ffd9');
    }
  }

  // Иконки для меню рисуются тем же кодом, что и поле, в маленький холст, и кэшируются.
  function icon(kind, type, up) {
    const key = kind + ':' + type + ':' + (up || '');
    if (ICONS[key]) return ICONS[key];
    const N = 96, c = document.createElement('canvas'); c.width = c.height = N;
    const prev = cx; cx = c.getContext('2d');
    try {
      if (kind === 't') {
        const cs = N / 1.08;
        const yOff = atlasReady && RECTS['tower_' + type] ? 0 : N * 0.03;
        drawShop({ cs, ox: N / 2 - 3.5 * cs, top: N / 2 - 0.5 * cs + yOff, oy: 0 }, { type, up: up || false, col: 0, side: 1, row: 1 }, false, true, true);
      } else {
        const d = B.buyers[type].desire;
        if (atlasReady && RECTS['enemy_' + type]) {
          const cs = N;
          drawBuyer({ cs, ox: N / 2 - 2.5 * cs, top: N / 2 - 0.5 * cs, oy: 0 }, { type, id: 1, x: 0.5, left: d, desire: d, slow: 1, hit: false, burnT: 0, from: null, state: 'walking' }, 0, true, true);
        } else {
          const cs = N * 0.26 / SIZE[type];
          drawBuyer({ cs, ox: N / 2 - 2.5 * cs, top: N / 2 - 0.5 * cs + N * 0.04, oy: 0 }, { type, id: 1, x: 0.5, left: d, desire: d, slow: 1, hit: false, burnT: 0, from: null, state: 'walking' }, 0, true, true);
        }
      }
    } finally { cx = prev; }
    return ICONS[key] = c.toDataURL();
  }
  const img = (kind, type, up, size) => `<img class="ic" src="${icon(kind, type, up)}" width="${size}" height="${size}" alt="">`;

  function advanceVfx(dtSim, rm) {
    if (dtSim <= 0) return;
    if (rm) { clearVfx(); return; }
    const keptP = [];
    for (const pr of projs) {
      pr.t += dtSim;
      if (pr.t >= pr.dur) {
        if (pr.kind === 'rock') {
          bursts.push({ si: pr.si, kind: 'splash', x: pr.x1, y: pr.y1, r: pr.splashR || 0.9, fire: pr.br === 'a', t: 0, dur: 0.38, seed: pr.x1 * 3 + pr.y1 });
        } else if (pr.kind === 'orb' && pr.splashR > 0) {
          bursts.push({ si: pr.si, kind: 'meteor', x: pr.x1, y: pr.y1, r: pr.splashR, t: 0, dur: 0.36 });
        } else if (pr.kind === 'bolt' && pr.lineLen > 0) {
          bursts.push({ si: pr.si, kind: 'pierce', x: pr.x1, y: pr.y1, len: pr.lineLen, t: 0, dur: 0.22 });
        }
      } else {
        keptP.push(pr);
      }
    }
    projs = keptP;

    const keptB = [];
    for (const b of bursts) {
      b.t += dtSim;
      if (b.t < b.dur) keptB.push(b);
    }
    bursts = keptB;
  }

  function draw(now) {
    if (!cv || !cx) return;
    const state = getState();
    const g = state.g;
    if (!g) return;

    const dtRaw = Math.min(0.12, Math.max(0, (now - (lastNow || now)) / 1000));
    lastNow = now;
    const dtSim = (g.phase === 'day' && !state.paused) ? dtRaw * (state.speed || 1) : 0;

    // Сброс визуальных эффектов при смене игры, фазы, номера волны или откате времени
    if (g !== lastGameRef || g.phase !== lastPhase || g.day !== lastDayNum || g.phase !== 'day' || g.dayTime < lastDayTime) {
      clearVfx();
    }
    lastGameRef = g;
    lastPhase = g.phase;
    lastDayNum = g.day;
    lastDayTime = g.phase === 'day' ? g.dayTime : -1;

    const rm = reducedMotion();
    advanceVfx(dtSim, rm);

    const dpr = Math.min(devicePixelRatio || 1, 2.5), W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, H);

    for (const R of rects(state)) {
      cx.save();
      if (R.hor) { cx.translate(R.sx, R.sy + R.cs * 5); cx.rotate(-Math.PI / 2); } else cx.translate(R.sx, R.sy);
      drawStreet(R, now, state, rm, dtSim); cx.restore();
    }
  }

  return { SC, BC, SIDEC, SIZE, init, rects, toLocal, T, colIdx, cellXY, tapCell, buyerXY, icon, img, draw };
})();
