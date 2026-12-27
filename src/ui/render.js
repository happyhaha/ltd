// Отрисовка поля, башен, врагов, Короля, снарядов и иконок на canvas.
const Render = (function () {
  'use strict';
  const C = Core, B = C.BAL;
  if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
  }

  const SC = { crossbow: '#2f6f5a', catapult: '#b9472a', stone: '#8a6a44', mage: '#7d4cc0', frost: '#5aa7d6', banner: '#d4a017' };
  const BC = {
    goblin:    '#59a628', // bright lime green
    wolf:      '#7c7265', // tawny-grey sleek wolf
    warlock:   '#7238ba', // vivid royal purple
    berserk:   '#c85a26', // vivid rust-orange
    knight:    '#aeb8c4', // bright steel-silver
    golem:     '#6e665b', // chunky stone
    boss:      '#4c7a38', // olive-moss troll
    drummer:   '#e69a24', // bright warm amber/ochre
    shielder:  '#4f6f94', // heavy steel-blue
    priest:    '#2e8564', // teal-emerald hood
    smoker:    '#3f3a47', // charcoal-graphite with smoky violet tint
    raider:    '#9e222e', // dark crimson
    commander: '#c8962e', // bronze-gold heavy tank
  };
  const SIDEC = ['#2e5aa8', '#b8322a'];
  const SIZE = {
    goblin: 0.14, wolf: 0.14, warlock: 0.17, berserk: 0.16, knight: 0.165, golem: 0.215, boss: 0.255,
    drummer: 0.16, shielder: 0.175, priest: 0.155, smoker: 0.16, raider: 0.155, commander: 0.22,
  };
  const fmt = n => Math.floor(n + 1e-6);

  const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const atlasImg = typeof Image !== 'undefined' ? new Image() : null;
  let atlasReady = false;
  const bgImg = typeof Image !== 'undefined' ? new Image() : null;
  let bgReady = false;
  let onReadyCb = null;
  const RECTS = (typeof ATLAS_DATA !== 'undefined' && ATLAS_DATA.rects) ? ATLAS_DATA.rects : {};
  // Чистые внутренние рамки архитектурных спрайтов (убирают тонкие краевые артефакты обрезки)
  const SPRITE_CROPS = {
    north_gate:  [4, 8, 353, 75],
    castle_blue: [16, 10, 328, 140],
    castle_red:  [16, 10, 328, 140],
    castle_prep: [34, 26, 312, 101],
  };

  let cv = null, cx = null, getState = () => ({ g: null, view: 'mine', sel: null, previewType: null, brushId: null, hoverCell: null, speed: 1, paused: false });
  const ICONS = {};
  let terrainCache = { key: '', canvas: null, padX: 0, padY: 0 };

  // Визуальное состояние анимации башен и вспышек (снаряды и попадания берутся из side.street)
  const aims = new Map();
  let seenImpact = [0, 0];
  let bursts = [];
  let lastNow = 0;
  let lastDayTime = -1;
  let lastDayNum = -1;
  let lastPhase = null;
  let lastGameRef = null;

  function clearVfx() {
    aims.clear();
    seenImpact = [0, 0];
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
    if (bgImg && typeof ATLAS_DATA !== 'undefined' && ATLAS_DATA.bgUri) {
      bgImg.onload = () => { bgReady = true; };
      bgImg.src = ATLAS_DATA.bgUri;
      if (bgImg.complete && bgImg.naturalWidth > 0) bgReady = true;
    }
    clearVfx();
  }

  function drawSprite(key, ctx, x, y, w, h) {
    const r = RECTS[key];
    if (!r || !atlasReady || !atlasImg) return false;
    const c = SPRITE_CROPS[key];
    if (c) ctx.drawImage(atlasImg, r[0] + c[0], r[1] + c[1], c[2], c[3], x, y, w, h);
    else ctx.drawImage(atlasImg, r[0], r[1], r[2], r[3], x, y, w, h);
    return true;
  }

  // ------------------------------------------------------------ геометрия поля
  // Улица рисуется в локальных координатах «сверху вниз» (ширина 5 клеток, длина units).
  // На низком экране она поворачивается и идёт слева направо.
  function rects(st) {
    const { g, view } = st || getState();
    const W = cv.clientWidth, H = cv.clientHeight, pad = 8, gap = view === 'both' ? 12 : 10;
    const show = view === 'both' ? [0, 1] : view === 'mine' ? [0] : [1], n = show.length;
    const units = 10 + 0.85 + (g.phase === 'day' ? 2.25 : 1.68);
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
  function auraBuffSet(sideOrShops, extraBanner) {
    const shops = Array.isArray(sideOrShops) ? sideOrShops : sideOrShops.shops;
    const banners = [];
    for (const sh of shops) {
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
    for (const sh of shops) {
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

  // ------------------------------------------------------------ мелкие детали луга: травинки и полевые цветы
  function drawGrassTuft(px, py, s, col, lw) {
    cx.strokeStyle = col;
    cx.lineWidth = lw;
    cx.lineCap = 'round';
    cx.beginPath();
    cx.moveTo(px - s * 0.025, py + s * 0.032); cx.lineTo(px - s * 0.072, py - s * 0.048);
    cx.moveTo(px, py + s * 0.036); cx.lineTo(px + s * 0.004, py - s * 0.072);
    cx.moveTo(px + s * 0.026, py + s * 0.032); cx.lineTo(px + s * 0.074, py - s * 0.044);
    cx.stroke();
  }
  function drawWildflower(px, py, s) {
    const pr = Math.max(1.2, s * 0.036);
    const dist = pr * 1.05;
    cx.fillStyle = '#fff9d6';
    for (let p = 0; p < 5; p++) {
      const a = -Math.PI / 2 + p * Math.PI * 2 / 5;
      cx.beginPath();
      cx.arc(px + Math.cos(a) * dist, py + Math.sin(a) * dist, pr * 0.78, 0, Math.PI * 2);
      cx.fill();
    }
    cx.fillStyle = '#f2b938';
    cx.beginPath();
    cx.arc(px, py, pr * 0.72, 0, Math.PI * 2);
    cx.fill();
  }

  // ------------------------------------------------------------ кэшированный живописный фон (луг, плиты, дорога)
  function getTerrainCache(s, units, dpr, isBattle) {
    const sc = Math.min(dpr || 1, 2);
    const key = Math.round(s * 2) + ':' + Math.round(units * 20) + ':' + Math.round(sc * 2) + ':' + (isBattle ? 1 : 0);
    if (terrainCache.key === key && terrainCache.canvas) return terrainCache;

    const W = s * 5, top = s * 0.85;
    const margin = Math.ceil(s * 0.22);
    const padX = margin, padY = margin;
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
      const gX = ox - s * 0.08, gY = oy + (isBattle ? s * 0.14 : -s * 0.02);
      const gW = W + s * 0.16, gH = s * units - (isBattle ? s * 0.16 : 0.0);
      const rimR = s * 0.22;

      // 1. Мягкая тёмная тень под всем полем и тёплая земляная/травяная кромка
      cx.save();
      cx.shadowColor = 'rgba(10, 16, 7, 0.55)';
      cx.shadowBlur = Math.max(8, s * 0.32);
      cx.shadowOffsetY = Math.max(3, s * 0.12);
      rr(gX, gY, gW, gH, rimR, '#4a3d28');
      cx.restore();

      // Тёплый земляной бортик снизу для ощущения приподнятой площадки
      rr(gX - s * 0.015, gY + s * 0.035, gW + s * 0.03, gH + s * 0.025, rimR, '#4c3e26');

      // Внешние органичные скруглённые фестоны травы по всем 4 сторонам
      const rimGrass = '#4c6e2f', midGrass = '#6f9b47';
      const drawEdgeLobe = (lx, ly, rx, ry, ang) => {
        cx.save(); cx.translate(lx, ly); cx.rotate(ang);
        cx.fillStyle = rimGrass;
        cx.beginPath(); cx.ellipse(0, 0, rx + Math.max(1, s * 0.03), ry + Math.max(1, s * 0.03), 0, 0, Math.PI * 2); cx.fill();
        cx.restore();
      };
      const stepV = Math.max(0.32, Math.min(0.46, 0.38));
      for (let y = gY + s * 0.24; y < gY + gH - s * 0.2; y += s * stepV) {
        const i = Math.round(y * 10);
        const rx = s * (0.075 + hash01(i * 3.1) * 0.045);
        const ry = s * (0.14 + hash01(i * 5.3) * 0.08);
        drawEdgeLobe(gX + s * 0.02, y, rx, ry, (hash01(i * 2.1) - 0.5) * 0.18);
        drawEdgeLobe(gX + gW - s * 0.02, y, rx, ry, (hash01(i * 4.7) - 0.5) * 0.18);
      }
      for (let x = gX + s * 0.26; x < gX + gW - s * 0.22; x += s * 0.42) {
        const i = Math.round(x * 10);
        const rx = s * (0.14 + hash01(i * 4.1) * 0.07);
        const ry = s * (0.068 + hash01(i * 6.7) * 0.036);
        if (!isBattle) drawEdgeLobe(x, gY + s * 0.02, rx, ry, (hash01(i * 1.9) - 0.5) * 0.14);
        drawEdgeLobe(x, gY + gH - s * 0.02, rx, ry, (hash01(i * 3.3) - 0.5) * 0.14);
      }

      // Основное солнечное травяное основание
      rr(gX, gY, gW, gH, rimR, midGrass, rimGrass, Math.max(1.5, s * 0.038));

      // Мягкие внутренние акварельные переливы луга
      cx.save();
      cx.beginPath();
      cx.roundRect(gX + 1, gY + 1, gW - 2, gH - 2, Math.max(2, rimR - 1));
      cx.clip();
      const baseGrad = cx.createLinearGradient(gX, gY, gX + gW, gY + gH);
      baseGrad.addColorStop(0, '#85b156');
      baseGrad.addColorStop(0.5, '#7ba74f');
      baseGrad.addColorStop(1, '#6f9845');
      cx.fillStyle = baseGrad;
      cx.fillRect(gX, gY, gW, gH);
      // Лёгкие солнечные полосы
      for (let i = -2; i < 12; i++) {
        const yB = oy + i * s * 1.6;
        cx.fillStyle = i % 2 === 0 ? 'rgba(206, 234, 152, 0.10)' : 'rgba(54, 82, 30, 0.05)';
        cx.beginPath();
        cx.moveTo(gX, yB);
        cx.lineTo(gX + gW, yB - s * 0.9);
        cx.lineTo(gX + gW, yB - s * 0.16);
        cx.lineTo(gX, yB + s * 0.72);
        cx.closePath();
        cx.fill();
      }
      cx.restore();

      // Перекрытие внутренней светлой кромкой поверх швов фестонов
      for (let y = gY + s * 0.24; y < gY + gH - s * 0.2; y += s * stepV) {
        const i = Math.round(y * 10);
        const rx = s * (0.06 + hash01(i * 3.1) * 0.038);
        const ry = s * (0.125 + hash01(i * 5.3) * 0.072);
        cx.fillStyle = hash01(i * 7.7) > 0.45 ? '#7ca850' : '#739f49';
        cx.beginPath(); cx.ellipse(gX + s * 0.02, y, rx, ry, 0, 0, Math.PI * 2); cx.fill();
        cx.beginPath(); cx.ellipse(gX + gW - s * 0.02, y, rx, ry, 0, 0, Math.PI * 2); cx.fill();
      }
      for (let x = gX + s * 0.26; x < gX + gW - s * 0.22; x += s * 0.42) {
        const i = Math.round(x * 10);
        const rx = s * (0.125 + hash01(i * 4.1) * 0.064);
        const ry = s * (0.054 + hash01(i * 6.7) * 0.03);
        cx.fillStyle = hash01(i * 9.1) > 0.45 ? '#84b156' : '#6c9544';
        if (!isBattle) { cx.beginPath(); cx.ellipse(x, gY + s * 0.02, rx, ry, 0, 0, Math.PI * 2); cx.fill(); }
        cx.beginPath(); cx.ellipse(x, gY + gH - s * 0.02, rx, ry, 0, 0, Math.PI * 2); cx.fill();
      }

      // Маленькие острые 2–3-листовые пучки травы, торчащие наружу по периметру
      const tuftLw = Math.max(0.9, s * 0.026);
      for (let i = 0; i < 14; i++) {
        const ty = gY + s * (0.45 + (i / 13) * (units - 1.0));
        if (i % 2 === 0) drawGrassTuft(gX - s * 0.035, ty, s * 0.85, i % 4 === 0 ? '#5c8437' : '#85b357', tuftLw);
        if (i % 2 === 1) drawGrassTuft(gX + gW + s * 0.035, ty, s * 0.85, i % 3 === 0 ? '#5c8437' : '#85b357', tuftLw);
      }
      for (let i = 0; i < 7; i++) {
        const tx = gX + s * (0.4 + (i / 6) * 4.2);
        if (!isBattle && Math.abs(tx - 2.5 * s) > s * 0.8) drawGrassTuft(tx, gY - s * 0.02, s * 0.82, '#7da951', tuftLw);
        drawGrassTuft(tx, gY + gH + s * 0.01, s * 0.78, '#537732', tuftLw);
      }

      // 2. Мягкие акварельные плитки под башни (без жёстких контуров)
      for (let c = 0; c < 10; c++) {
        const ry = top + c * s;
        for (const k of [0, 1, 3, 4]) {
          const x = ox + k * s, near = k === 1 || k === 3;
          const pad = s * 0.056, sz = s * 0.888, rad = s * 0.125;
          const baseCol = near ? '#92bc64' : '#86b059';
          // Едва заметная моховая тень справа-снизу
          rr(x + pad + s * 0.016, ry + pad + s * 0.02, sz, sz, rad, 'rgba(64, 96, 36, 0.24)');
          // Акварельная травяная плитка с мягким градиентом
          const tg = cx.createLinearGradient(x + pad, ry + pad, x + pad + sz, ry + pad + sz);
          tg.addColorStop(0, near ? '#9fc870' : '#92bb64');
          tg.addColorStop(0.55, baseCol);
          tg.addColorStop(1, near ? '#82ab55' : '#769f4b');
          rr(x + pad, ry + pad, sz, sz, rad, tg, 'rgba(72, 108, 40, 0.24)', Math.max(0.75, s * 0.018));
          // Мягкий верхне-левый солнечный блик
          cx.strokeStyle = 'rgba(205, 232, 152, 0.34)';
          cx.lineWidth = Math.max(1, s * 0.03);
          cx.lineCap = 'round';
          cx.beginPath();
          cx.moveTo(x + pad + rad * 0.9, ry + pad + sz * 0.048);
          cx.lineTo(x + pad + sz - rad * 0.85, ry + pad + sz * 0.048);
          cx.moveTo(x + pad + sz * 0.048, ry + pad + rad * 0.9);
          cx.lineTo(x + pad + sz * 0.048, ry + pad + sz - rad * 0.85);
          cx.stroke();
          // Мягкое нижне-правое мшистое затенение
          cx.strokeStyle = 'rgba(72, 108, 40, 0.28)';
          cx.beginPath();
          cx.moveTo(x + pad + rad * 0.85, ry + pad + sz * 0.952);
          cx.lineTo(x + pad + sz - rad * 0.85, ry + pad + sz * 0.952);
          cx.moveTo(x + pad + sz * 0.952, ry + pad + rad * 0.85);
          cx.lineTo(x + pad + sz * 0.952, ry + pad + sz - rad * 0.85);
          cx.stroke();
        }
      }

      // 3. Деликатные 3-листовые пучки травы (\|/) и 5-лепестковые кремовые цветочки
      const decoSeeds = [
        [0.14, 1.15, 't'], [4.86, 1.45, 't'], [0.22, 3.05, 'f'], [4.76, 3.65, 't'],
        [0.18, 5.25, 't'], [4.82, 5.85, 'f'], [0.16, 7.65, 'f'], [4.78, 7.25, 't'],
        [0.24, 9.45, 't'], [4.74, 9.15, 't'], [1.15, 2.22, 't'], [3.85, 2.75, 'f'],
        [1.18, 4.78, 'f'], [3.78, 4.22, 't'], [1.12, 6.72, 't'], [3.82, 6.32, 'f'],
        [1.16, 8.74, 'f'], [3.84, 8.28, 't'], [0.58, 0.45, 'f'], [4.42, 0.48, 't'],
        [0.82, 0.56, 't'], [4.12, 0.42, 'f'], [1.55, 0.52, 't'], [3.48, 0.54, 't'],
        [0.32, 6.12, 't'], [4.62, 2.22, 'f'], [0.42, 8.28, 'f'], [4.54, 4.82, 't'],
      ];
      for (let i = 0; i < decoSeeds.length; i++) {
        const [gx, gy, kind] = decoSeeds[i];
        if (isBattle && gy < 0.88) continue;
        const px = ox + gx * s, py = oy + gy * s;
        if (kind === 't') {
          drawGrassTuft(px, py, s * 0.72, i % 2 ? 'rgba(72, 108, 40, 0.56)' : 'rgba(98, 138, 54, 0.54)', Math.max(0.85, s * 0.022));
        } else {
          drawWildflower(px, py, s * 0.92);
        }
      }

      // 4. Тёплая песчано-охристая мощёная дорога (#cda971 / #c39e66)
      const rx0 = ox + 2 * s;
      const roadTop = isBattle ? oy + s * 0.16 : oy + s * 0.04;
      const roadBot = top + s * 10.22;
      const rH = roadBot - roadTop;

      const roadGrad = cx.createLinearGradient(rx0, 0, rx0 + s, 0);
      roadGrad.addColorStop(0, '#ae8a54');
      roadGrad.addColorStop(0.14, '#c39e66');
      roadGrad.addColorStop(0.5, '#cda971');
      roadGrad.addColorStop(0.86, '#c39e66');
      roadGrad.addColorStop(1, '#ae8a54');
      cx.fillStyle = roadGrad;
      cx.fillRect(rx0, roadTop, s, rH);

      // Мягкие органичные колеи
      const rutW = s * 0.16;
      const drawRut = rcx => {
        const rg = cx.createLinearGradient(rcx - rutW, 0, rcx + rutW, 0);
        rg.addColorStop(0, 'rgba(184, 145, 88, 0)');
        rg.addColorStop(0.5, 'rgba(160, 120, 66, 0.30)');
        rg.addColorStop(1, 'rgba(184, 145, 88, 0)');
        cx.fillStyle = rg;
        cx.fillRect(rcx - rutW, roadTop, rutW * 2, rH);
      };
      drawRut(rx0 + s * 0.27);
      drawRut(rx0 + s * 0.73);

      // Мягкие неправильные тёплые бордюрные камешки, органично вплавленные в край травы
      for (let i = 0; i < 44; i++) {
        const side = i % 2 === 0 ? 0 : 1;
        const row = Math.floor(i / 2);
        const py = roadTop + (row + 0.3 + hash01(i * 4.7) * 0.45) * (rH / 22);
        if (py > roadBot - s * 0.12) continue;
        const px = side === 0 ? rx0 + s * (0.04 + hash01(i * 3.1) * 0.08) : rx0 + s * (0.96 - hash01(i * 2.9) * 0.08);
        const rrx = s * (0.065 + hash01(i * 5.1) * 0.048);
        const rry = s * (0.095 + hash01(i * 6.3) * 0.075);
        cx.save();
        cx.translate(px, py);
        cx.rotate((hash01(i * 8.1) - 0.5) * 0.45);
        ell(0, 0, rrx, rry, i % 3 === 0 ? 'rgba(176, 141, 88, 0.55)' : 'rgba(154, 121, 74, 0.48)', 'rgba(104, 78, 42, 0.22)', Math.max(0.6, s * 0.015));
        cx.restore();
      }

      // Лёгкие светлые песчинки и гладкая галька внутри дороги
      for (let i = 0; i < 36; i++) {
        const px = rx0 + (0.16 + hash01(i * 7.3 + 4) * 0.68) * s;
        const py = roadTop + (0.12 + hash01(i * 4.1 + 9) * (rH / s - 0.24)) * s;
        const rad = Math.max(1.0, s * (0.02 + hash01(i * 2.7 + 1) * 0.028));
        ell(px, py, rad * 1.35, rad * 0.9, i % 3 === 0 ? 'rgba(244, 222, 174, 0.48)' : i % 3 === 1 ? 'rgba(176, 138, 84, 0.34)' : 'rgba(146, 110, 62, 0.26)');
      }

      // Мягкая тонкая тень по границам дороги
      const edgeW = s * 0.12;
      const lg = cx.createLinearGradient(rx0, 0, rx0 + edgeW, 0);
      lg.addColorStop(0, 'rgba(84, 62, 30, 0.30)');
      lg.addColorStop(1, 'rgba(125, 97, 54, 0)');
      cx.fillStyle = lg;
      cx.fillRect(rx0, roadTop, edgeW, rH);
      const rg2 = cx.createLinearGradient(rx0 + s - edgeW, 0, rx0 + s, 0);
      rg2.addColorStop(0, 'rgba(125, 97, 54, 0)');
      rg2.addColorStop(1, 'rgba(84, 62, 30, 0.30)');
      cx.fillStyle = rg2;
      cx.fillRect(rx0 + s - edgeW, roadTop, edgeW, rH);

      // Чёткие светло-кремовые стрелки-шевроны направления вниз по дороге
      cx.lineCap = 'round';
      cx.lineJoin = 'round';
      for (let c = 1; c < 10; c += 2) {
        const ax = rx0 + s * 0.5, ay = top + c * s;
        cx.strokeStyle = 'rgba(84, 62, 30, 0.24)';
        cx.lineWidth = Math.max(2, s * 0.068);
        cx.beginPath();
        cx.moveTo(ax - s * 0.16, ay - s * 0.06); cx.lineTo(ax, ay + s * 0.12); cx.lineTo(ax + s * 0.16, ay - s * 0.06);
        cx.stroke();
        cx.strokeStyle = 'rgba(255, 249, 228, 0.72)';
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

  // Чёткая гранёная плашка-лента команды («Ваше поле» / «Соперник»)
  function drawTeamRibbon(R, text, px, py, s, col, outC) {
    const rw = s * 2.18, rh = s * 0.44, ch = s * 0.14;
    const x0 = px - rw / 2, x1 = px + rw / 2, y0 = py - rh / 2, y1 = py + rh / 2;
    const ribbonPts = (dy) => [
      [x0 + ch, y0 + dy], [x1 - ch, y0 + dy], [x1, py + dy],
      [x1 - ch, y1 + dy], [x0 + ch, y1 + dy], [x0, py + dy],
    ];
    poly(ribbonPts(s * 0.04), 'rgba(18, 22, 12, 0.42)');
    poly(ribbonPts(0), col, outC, Math.max(1.3, s * 0.03));
    // Светлая верхняя фаска
    cx.save();
    cx.beginPath();
    ribbonPts(0).forEach((p, i) => i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1]));
    cx.closePath();
    cx.clip();
    cx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    cx.fillRect(x0, y0, rw, rh * 0.44);
    cx.restore();
    cx.fillStyle = '#fffaf0';
    cx.font = `700 ${Math.max(9.5, s * 0.25)}px Rubik`;
    cx.textAlign = 'center';
    cx.textBaseline = 'middle';
    if (!R.hor) T(R, text, px, py + 0.5);
    else poly([[px - s * 0.16, py - s * 0.08], [px + s * 0.16, py - s * 0.08], [px, py + s * 0.12]], '#fffaf0');
  }

  // ------------------------------------------------------------ поле, дорога, северные врата
  function drawStreet(R, now, state, rm, dtSim) {
    const { g, sel, previewType } = state;
    const s = R.cs, si = R.si, side = g.sides[si], W = s * 5, mine = si === 0;
    const isBattle = g.phase === 'day';
    const dpr = typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1;

    // 1. Кэшированный живописный фон: луг с фестонами, цветами, акварельными плитками и охристой дорогой
    const tc = getTerrainCache(s, R.units, dpr, isBattle);
    cx.drawImage(tc.canvas, R.ox - tc.padX, R.oy - tc.padY, W + tc.padX * 2, s * R.units + tc.padY * 2);

    const outC = '#35291e', ec = SIDEC[si];
    if (isBattle) {
      if (atlasReady && RECTS.north_gate) {
        // Мягкая тень под аркой ворот на входе дороги
        const ax = R.ox + s * 2.5, ay = R.top + s * 0.04;
        const archG = cx.createLinearGradient(0, R.oy + s * 0.12, 0, R.top + s * 0.28);
        archG.addColorStop(0, 'rgba(32, 24, 14, 0.34)');
        archG.addColorStop(1, 'rgba(32, 24, 14, 0)');
        cx.fillStyle = archG;
        cx.fillRect(ax - s * 0.52, R.oy + s * 0.12, s * 1.04, s * 0.92);

        // Реальный спрайт северных врат, обрезанный по чистой стене без краевых артефактов
        const gateH = W * (75 / 353);
        const gateTop = R.top + s * 0.14 - gateH;
        drawSprite('north_gate', cx, R.ox - s * 0.04, gateTop, W + s * 0.08, gateH);
      } else {
        // Запасной процедурный вариант, если атлас ещё не загружен
        const gateY = R.oy + s * 0.08, gateH = R.top - gateY + s * 0.03;
        const outW = Math.max(1.6, s * 0.038);
        rr(R.ox + s * 0.06, gateY + s * 0.25, s * 1.9, gateH - s * 0.19, s * 0.06, 'rgba(30,22,12,0.32)');
        rr(R.ox + s * 3.04, gateY + s * 0.25, s * 1.9, gateH - s * 0.19, s * 0.06, 'rgba(30,22,12,0.32)');
        rr(R.ox + s * 0.06, gateY + s * 0.2, s * 1.9, gateH - s * 0.19, s * 0.06, '#a99f8e', outC, outW);
        rr(R.ox + s * 3.04, gateY + s * 0.2, s * 1.9, gateH - s * 0.19, s * 0.06, '#a99f8e', outC, outW);
        for (const mx of [0.16, 0.62, 1.08, 1.54, 3.16, 3.62, 4.08, 4.54]) {
          rr(R.ox + s * mx, gateY + s * 0.12, s * 0.26, s * 0.17, s * 0.03, '#cfc6b5', outC, Math.max(1.1, s * 0.026));
        }
        rr(R.ox + s * 1.86, gateY + s * 0.1, s * 1.28, gateH - s * 0.05, s * 0.12, '#968d7d', outC, Math.max(1.8, s * 0.04));
        const ax = R.ox + s * 2.5, ay = gateY + gateH - s * 0.04, ar = s * 0.42;
        cx.fillStyle = '#1f1710';
        cx.beginPath(); cx.arc(ax, ay, ar, Math.PI, 0, false); cx.lineTo(ax + ar, R.top + s * 0.03); cx.lineTo(ax - ar, R.top + s * 0.03); cx.closePath(); cx.fill();
        cx.strokeStyle = outC; cx.lineWidth = Math.max(1.2, s * 0.028);
        cx.beginPath(); cx.arc(ax, ay, ar, Math.PI, 0, false); cx.stroke();
      }
      // Гранёная плашка команды над аркой врат
      drawTeamRibbon(R, mine ? 'Ваше поле' : 'Соперник', R.ox + s * 2.5, R.oy + s * 0.05, s, ec, outC);
    } else {
      // Утренняя подготовка: без тяжёлой стены, аккуратная синяя лента на верхнем краю луга
      drawTeamRibbon(R, mine ? 'Ваше поле' : 'Соперник (прошлая волна)', R.ox + s * 2.5, R.oy + s * 0.03, s, ec, outC);
    }

    const displayShops = (g.phase === 'morning' && si === 1 && g.snap && g.snap[1]) ? g.snap[1].shops : side.shops;

    // 4. Выделенная клетка, дальность существующей башни и превью постройки/кисти
    const selShop = mine && sel && g.phase === 'morning' ? C.shopAt(side, sel.col, sel.side, sel.row) : null;
    if (mine && sel && g.phase === 'morning') {
      const p = cellXY(R, sel.col, sel.side, sel.row);
      rr(p.x - s * 0.47, p.y - s * 0.47, s * 0.94, s * 0.94, s * 0.11, '#ffffff4d', '#1d2a14', Math.max(2, s * 0.06));
    }

    const hoverEmpty = mine && g.phase === 'morning' && state.brushId && state.hoverCell &&
      !C.shopAt(side, state.hoverCell.col, state.hoverCell.side, state.hoverCell.row);
    const ghostCell = hoverEmpty ? state.hoverCell : (mine && sel && g.phase === 'morning' && !selShop && previewType ? sel : null);
    const ghostType = hoverEmpty ? state.brushId : (ghostCell ? previewType : null);

    if (hoverEmpty) {
      const p = cellXY(R, state.hoverCell.col, state.hoverCell.side, state.hoverCell.row);
      const canBuy = side.coins >= B.shops[ghostType].cost;
      rr(p.x - s * 0.47, p.y - s * 0.47, s * 0.94, s * 0.94, s * 0.11, canBuy ? 'rgba(130, 230, 140, 0.25)' : 'rgba(235, 95, 80, 0.25)', canBuy ? '#90f29a' : '#ff8c7a', Math.max(2, s * 0.055));
    }

    // Определение башен, усиленных знамёнами (включая превью знамени)
    const previewBanner = ghostCell && ghostType === 'banner' ? ghostCell : null;
    const buffedIds = auraBuffSet(displayShops, previewBanner);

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
    if (ghostCell && ghostType) {
      const p = cellXY(R, ghostCell.col, ghostCell.side, ghostCell.row), pst = C.stats(ghostType, false);
      if (ghostType === 'banner') {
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
    for (const sh of displayShops) {
      if (!buffedIds.has(sh.id)) continue;
      const p = cellXY(R, sh.col, sh.side, sh.row);
      cx.beginPath(); cx.arc(p.x, p.y, s * 0.48, 0, Math.PI * 2);
      cx.fillStyle = '#f4c5532c'; cx.fill();
      cx.strokeStyle = '#f4c553aa'; cx.lineWidth = Math.max(1.4, s * 0.042); cx.stroke();
    }

    const live = g.phase === 'day' && side.street;

    // Обновление углов наведения, отдачи, SFX и вспышек по реальным событиям боя
    const rtById = live ? new Map() : null;
    if (live) {
      for (const s2 of side.street.shops) {
        const sh = s2.ref, t = s2.type, S = s2.st;
        rtById.set(sh.id, s2);
        if (t === 'banner') continue;
        const key = si + ':' + sh.id;
        let a = aims.get(key);
        const idleA = t === 'crossbow' ? (sh.side > 0 ? -Math.PI / 2 - 0.46 : -Math.PI / 2 + 0.46) : (sh.side > 0 ? Math.PI : 0);
        if (!a) {
          a = { angle: idleA, recoil: 0, fireSeen: 0, kbSeen: null };
          aims.set(key, a);
        }
        const tg = s2.targets.filter(b => b.state === 'walking');
        const pG = shopGridXY(sh);
        const smoked = s2.smokeT > 0;

        if (dtSim > 0) a.recoil = Math.max(0, a.recoil - dtSim * 5.2);

        // Если башня в дыму — не наводится, не стреляет и не делает отдачу
        if (smoked) continue;

        if (tg.length && !S.aoe) {
          const qG = buyerGridXY(tg[0]);
          const tgtA = Math.atan2(qG.y - pG.y, qG.x - pG.x);
          a.angle = dtSim > 0 ? angleLerp(a.angle, tgtA, Math.min(1, dtSim * 14)) : (rm ? tgtA : a.angle);
        } else if (dtSim > 0) {
          a.angle = angleLerp(a.angle, idleA, Math.min(1, dtSim * 5));
        }

        // Всплеск отбрасывания громового молота
        if (s2.kbAt != null && s2.kbAt !== a.kbSeen) {
          a.kbSeen = s2.kbAt;
          if (!rm) bursts.push({ si, kind: 'kb', x: pG.x, y: pG.y, r: s2.range, t: 0, dur: 0.42 });
        }

        // Реакция на реальный выстрел башни из Core.Street
        if (s2.fireSeq !== a.fireSeen) {
          a.fireSeen = s2.fireSeq;
          a.recoil = 1;
          if (si === 0 && typeof SFX !== 'undefined') SFX.shoot(t);
          if (!rm) {
            if (s2.lastFireKind === 'frostRing') {
              bursts.push({ si, kind: 'frostRing', x: pG.x, y: pG.y, r: s2.range, t: 0, dur: 0.55 });
            } else if (s2.lastFireKind === 'slam') {
              bursts.push({ si, kind: 'slam', x: pG.x, y: pG.y, r: s2.range, t: 0, dur: 0.4 });
            } else if (s2.lastFireKind === 'chain') {
              const ptsList = [];
              let fx = pG.x, fy = pG.y;
              const list = Array.isArray(s2.lastTargets) ? s2.lastTargets : [];
              list.forEach((b, idx) => {
                if (!b || !Number.isFinite(b.x)) return;
                const qb = buyerGridXY(b);
                ptsList.push(makeLightningPts(fx, fy, qb.x, qb.y, now * 0.013 + sh.id * 7 + idx * 19));
                fx = qb.x; fy = qb.y;
              });
              if (ptsList.length) bursts.push({ si, kind: 'chain', segs: ptsList, t: 0, dur: 0.24 });
            }
          }
        }
      }

      // Обработка реальных попаданий снарядов из side.street.impacts
      for (const imp of side.street.impacts || []) {
        if (imp.id <= seenImpact[si]) continue;
        seenImpact[si] = imp.id;
        if (rm) continue;
        const gx = 2.5 + (((imp.tgId || 0) * 7) % 3 - 1) * 0.2, gy = imp.x;
        if (imp.kind === 'rock') {
          bursts.push({ si, kind: 'splash', x: gx, y: gy, r: imp.r || 0.9, fire: !!imp.fire, t: 0, dur: 0.38, seed: gx * 3 + gy });
        } else if (imp.kind === 'orb' && imp.r > 0) {
          bursts.push({ si, kind: 'meteor', x: gx, y: gy, r: imp.r, t: 0, dur: 0.36 });
        }
        if (imp.isCrit) {
          bursts.push({ si, kind: 'crit', x: gx, y: gy, r: 0.48, t: 0, dur: 0.28 });
        }
      }
    }

    // 6. Отрисовка всех башен
    for (const sh of displayShops) {
      const aim = live ? aims.get(si + ':' + sh.id) : null;
      const isSelBanner = selShop && selShop.id === sh.id && sh.type === 'banner';
      drawShop(R, sh, live, false, rm, aim, { selected: isSelBanner });
      const s2 = rtById ? rtById.get(sh.id) : null;
      if (s2 && s2.smokeT > 0) {
        const p = cellXY(R, sh.col, sh.side, sh.row);
        drawSmokeCloud(p.x, p.y, s, now, sh.id, rm);
      }
    }

    // Призрак будущей башни на наведённой или выбранной клетке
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

    // 7. Визуальные выстрелы / снаряды / вспышки
    cx.lineCap = 'round'; cx.lineJoin = 'round';
    if (rm) {
      // Режим prefers-reduced-motion: спокойные статичные линии и круги без мерцания
      for (const s2 of st.shops) {
        if (s2.smokeT > 0) continue;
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
        } else if (b.kind === 'crit') {
          const cr = b.r * s * (0.45 + 0.65 * p);
          cx.beginPath(); cx.arc(bx, by, cr, 0, Math.PI * 2);
          cx.strokeStyle = `rgba(92,50,6,${0.62 * inv})`; cx.lineWidth = Math.max(3.2, s * 0.12 * inv + 1); cx.stroke();
          cx.strokeStyle = `rgba(255,222,74,${0.98 * inv})`; cx.lineWidth = Math.max(1.8, s * 0.068 * inv + 0.6); cx.stroke();
          const sr = b.r * s * (0.88 - 0.3 * p);
          const pts = [];
          for (let i = 0; i < 8; i++) {
            const an = -Math.PI / 2 + i * Math.PI / 4;
            const rr2 = i % 2 ? sr * 0.36 : sr;
            pts.push([bx + Math.cos(an) * rr2, by + Math.sin(an) * rr2]);
          }
          cx.save();
          cx.globalAlpha = Math.max(0, inv);
          poly(pts, '#ffe96b', '#693c06', Math.max(1.2, s * 0.036));
          ell(bx, by, Math.max(1.5, sr * 0.24), Math.max(1.5, sr * 0.24), '#fffdf0');
          cx.restore();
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

      // Летящие снаряды из симуляции (поверх спрайтов башен и врагов)
      for (const pr of st.projs || []) {
        const p = Math.max(0, Math.min(1, pr.t / pr.dur));
        const p0 = shopGridXY(pr.shop.ref);
        const p1 = (pr.tg && pr.tg.state === 'walking')
          ? buyerGridXY(pr.tg)
          : { x: 2.5 + (((pr.tg ? pr.tg.id : 0) * 7) % 3 - 1) * 0.2, y: pr.hitX };
        const x0 = p0.x, y0 = p0.y;
        const dx = p1.x - x0, dy = p1.y - y0;
        const gx = x0 + dx * p, gy = y0 + dy * p;
        const px = R.ox + gx * s, py = R.top + gy * s;
        const ang = Math.atan2(dy, dx);

        if (pr.kind === 'bolt') {
          const tailP = Math.max(0, p - (pr.isCrit ? 0.45 : 0.38));
          const tx = R.ox + (x0 + dx * tailP) * s, ty = R.top + (y0 + dy * tailP) * s;
          if (pr.isCrit) {
            cx.strokeStyle = 'rgba(255,212,56,0.46)';
            cx.lineWidth = Math.max(6, s * 0.2);
            cx.beginPath(); cx.moveTo(tx, ty); cx.lineTo(px, py); cx.stroke();
            const gr = cx.createRadialGradient(px, py, 0, px, py, s * 0.28);
            gr.addColorStop(0, 'rgba(255,248,180,0.95)');
            gr.addColorStop(0.5, 'rgba(255,204,40,0.55)');
            gr.addColorStop(1, 'rgba(255,180,20,0)');
            cx.fillStyle = gr;
            cx.beginPath(); cx.arc(px, py, s * 0.28, 0, Math.PI * 2); cx.fill();
          }
          cx.strokeStyle = pr.isCrit ? 'rgba(92,50,6,0.72)' : 'rgba(38,28,16,0.55)';
          cx.lineWidth = Math.max(pr.isCrit ? 4.4 : 3.6, s * (pr.isCrit ? 0.13 : 0.11));
          cx.beginPath(); cx.moveTo(tx, ty); cx.lineTo(px, py); cx.stroke();
          cx.strokeStyle = pr.isCrit ? '#ffe44d' : (pr.br === 'a' ? '#ffe47a' : pr.br === 'b' ? '#8ce8ff' : '#fff9e6');
          cx.lineWidth = Math.max(pr.isCrit ? 2.6 : 2, s * (pr.isCrit ? 0.08 : 0.062));
          cx.beginPath(); cx.moveTo(tx, ty); cx.lineTo(px, py); cx.stroke();
          cx.save(); cx.translate(px, py); cx.rotate(ang);
          const ts = pr.isCrit ? 1.25 : 1;
          poly([[s * 0.14 * ts, 0], [-s * 0.09 * ts, -s * 0.062 * ts], [-s * 0.09 * ts, s * 0.062 * ts]], pr.isCrit ? '#ffd83d' : '#ffffff', pr.isCrit ? '#5c3206' : '#2b2118', pr.isCrit ? 1.3 : 1.1);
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
          const tx = R.ox + (x0 + dx * tailP) * s, ty = R.top + (y0 + dy * tailP) * s - Math.sin(Math.PI * tailP) * s * 0.38;
          const tx2 = R.ox + (x0 + dx * tailP2) * s, ty2 = R.top + (y0 + dy * tailP2) * s - Math.sin(Math.PI * tailP2) * s * 0.38;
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
          const tx = R.ox + (x0 + dx * tailP) * s, ty = R.top + (y0 + dy * tailP) * s;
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

  // Полупрозрачное облако клубящегося тёмного дыма поверх выключенной башни
  function drawSmokeCloud(x, y, s, now, seed, rm) {
    const puffs = [
      [-0.24, -0.14, 0.28], [0.22, -0.18, 0.26], [0.0, -0.26, 0.3],
      [-0.28, 0.14, 0.25], [0.24, 0.12, 0.27], [0.0, 0.04, 0.34],
    ];
    cx.save();
    // Тёмный дымно-графитовый внешний слой
    for (let i = 0; i < puffs.length; i++) {
      const [ox, oy, rr0] = puffs[i];
      const ph = now * 0.0022 + seed * 1.9 + i * 1.15;
      const dx = rm ? 0 : Math.cos(ph) * s * 0.055;
      const dy = rm ? 0 : Math.sin(ph * 1.2) * s * 0.045;
      const rad = s * rr0 * (rm ? 1 : 0.94 + 0.09 * Math.sin(ph * 1.4));
      ell(x + ox * s + dx, y + oy * s + dy, rad, rad * 0.88, 'rgba(34, 28, 42, 0.62)');
    }
    // Внутренние светлее клубящиеся дымно-фиолетовые завитки
    for (let i = 0; i < 4; i++) {
      const ph = now * 0.0028 + seed * 2.7 + i * 1.65;
      const dx = rm ? (i - 1.5) * s * 0.12 : Math.sin(ph) * s * 0.16;
      const dy = rm ? ((i % 2) - 0.5) * s * 0.1 : Math.cos(ph * 0.9) * s * 0.12 - s * 0.06;
      const rad = s * (0.17 + (i % 2) * 0.05);
      ell(x + dx, y + dy, rad, rad * 0.84, 'rgba(92, 78, 110, 0.42)');
    }
    // Тонкий дымчатый блик сверху-слева для читаемости объёма
    ell(x - s * 0.08, y - s * 0.16, s * 0.2, s * 0.12, 'rgba(164, 150, 184, 0.24)');
    cx.restore();
  }

  // Враги: смотрят вниз (по ходу движения). Единый чистый стилизованный вектор без подпрыгивания и раскачки.
  function drawBuyer(R, b, now, ico, rm) {
    const { x, y } = buyerXY(R, b), s = R.cs, t = b.type, r = s * SIZE[t], c = BC[t], dk = '#261d14';
    const sw = 0, bob = 0;
    const Y = y - bob;
    const lwOut = Math.max(1.6, r * 0.13);
    const lwThin = Math.max(1.0, r * 0.08);

    cx.save(); cx.lineCap = 'round'; cx.lineJoin = 'round';

    // 1. Контактная тень и статусные кольца / ауры позади силуэта
    ell(x + s * 0.015, y + r * 0.62, r * 0.94, r * 0.36, 'rgba(24, 18, 10, 0.34)');
    if (b.slow < 1 && !B.buyers[t].unslowable) {
      ell(x, y, r * 1.42, r * 1.42, 'rgba(159, 216, 255, 0.28)', 'rgba(191, 233, 255, 0.85)', Math.max(1.4, r * 0.1));
    }
    if (!ico && (b.haste || 1) > 1) {
      ell(x, Y, r * 1.24, r * 1.24, 'rgba(255, 178, 48, 0.18)', 'rgba(255, 188, 66, 0.55)', Math.max(1.2, r * 0.08));
    }
    if (!ico && (b.wardMul || 1) < 1) {
      ell(x, Y, r * 1.32, r * 1.32, null, 'rgba(245, 204, 72, 0.88)', Math.max(1.4, r * 0.1));
    }
    if (B.buyers[t].rage && b.left < b.desire * 0.5) {
      ell(x, Y, r * 1.46, r * 1.46, 'rgba(255, 58, 42, 0.24)', 'rgba(255, 96, 58, 0.78)', Math.max(1.3, r * 0.09));
    }
    if (t === 'drummer' && !ico) {
      const pr = rm ? 0.55 : (now / 900 + b.id * 0.17) % 1;
      const hr = B.buyers.drummer.haste.r * s * (0.45 + 0.55 * pr);
      ell(x, Y, hr, hr, null, `rgba(255,176,48,${rm ? 0.32 : 0.52 * (1 - pr)})`, 1.8);
    }
    if (t === 'priest' && !ico) {
      const pr = rm ? 0.6 : (now / 950 + b.id * 0.13) % 1;
      const hr = B.buyers.priest.heal.r * s * (0.5 + 0.5 * pr);
      ell(x, Y, hr, hr, null, `rgba(120,235,120,${rm ? 0.32 : 0.5 * (1 - pr)})`, 1.8);
    }
    if (t === 'commander' && !ico) {
      const pr = rm ? 0.55 : (now / 1100 + b.id * 0.11) % 1;
      const wr = B.buyers.commander.ward.r * s;
      ell(x, Y, wr, wr, `rgba(245,200,66,${rm ? 0.08 : 0.04 + 0.04 * Math.sin(pr * Math.PI * 2)})`, `rgba(245,200,66,${rm ? 0.45 : 0.56 - 0.18 * pr})`, 2.0);
    }

    const foot = (dx, dy) => ell(x + dx, y + dy, r * 0.22, r * 0.25, '#46372a', dk, lwThin);

    if (t === 'goblin') {
      foot(-r * 0.38, r * 0.58); foot(r * 0.38, r * 0.58);
      // Острые уши
      poly([[x - r * 0.68, Y - r * 0.22], [x - r * 1.45, Y - r * 0.78], [x - r * 0.42, Y - r * 0.68]], c, dk, lwOut);
      poly([[x + r * 0.68, Y - r * 0.22], [x + r * 1.45, Y - r * 0.78], [x + r * 0.42, Y - r * 0.68]], c, dk, lwOut);
      // Кинжал справа
      poly([[x + r * 0.8, Y + r * 0.08], [x + r * 1.28, Y + r * 0.76], [x + r * 0.66, Y + r * 0.52]], '#dde5eb', dk, lwThin);
      rr(x + r * 0.62, Y + r * 0.04, r * 0.32, r * 0.14, r * 0.04, '#6b4724', dk, lwThin * 0.8);
      // Тело/голова + единый верхний блик
      ell(x, Y, r * 0.82, r * 0.84, c, dk, lwOut);
      ell(x - r * 0.18, Y - r * 0.28, r * 0.42, r * 0.26, shade(c, 0.28));
      // Ярко-жёлтые глаза
      ell(x - r * 0.28, Y + r * 0.08, r * 0.16, r * 0.17, '#ffe852', dk, lwThin * 0.6);
      ell(x + r * 0.28, Y + r * 0.08, r * 0.16, r * 0.17, '#ffe852', dk, lwThin * 0.6);
    } else if (t === 'wolf') {
      // Аккуратный хвост без виляния
      cx.strokeStyle = dk; cx.lineWidth = r * 0.5;
      cx.beginPath(); cx.moveTo(x, Y - r * 0.78); cx.quadraticCurveTo(x + r * 0.12, Y - r * 1.22, x, Y - r * 1.48); cx.stroke();
      cx.strokeStyle = shade(c, -0.18); cx.lineWidth = r * 0.28;
      cx.beginPath(); cx.moveTo(x, Y - r * 0.78); cx.quadraticCurveTo(x + r * 0.12, Y - r * 1.22, x, Y - r * 1.48); cx.stroke();
      // Лапы (спокойная ровная стойка)
      for (const [dx, dy] of [[-0.44, -0.45], [0.44, -0.45], [-0.42, 0.42], [0.42, 0.42]]) {
        ell(x + dx * r, Y + dy * r, r * 0.18, r * 0.22, '#4a4239', dk, lwThin * 0.8);
      }
      // Стройное тело + единый блик спины
      ell(x, Y - r * 0.08, r * 0.58, r * 0.92, c, dk, lwOut);
      ell(x - r * 0.12, Y - r * 0.34, r * 0.26, r * 0.42, shade(c, 0.24));
      // Острые уши
      poly([[x - r * 0.52, Y + r * 0.52], [x - r * 0.68, Y + r * 0.04], [x - r * 0.16, Y + r * 0.36]], shade(c, -0.14), dk, lwThin);
      poly([[x + r * 0.52, Y + r * 0.52], [x + r * 0.68, Y + r * 0.04], [x + r * 0.16, Y + r * 0.36]], shade(c, -0.14), dk, lwThin);
      // Морда, нос и янтарные глаза
      poly([[x - r * 0.5, Y + r * 0.46], [x + r * 0.5, Y + r * 0.46], [x, Y + r * 1.32]], shade(c, 0.18), dk, lwOut);
      ell(x, Y + r * 1.2, r * 0.11, r * 0.09, dk);
      ell(x - r * 0.2, Y + r * 0.72, r * 0.11, r * 0.11, '#ffc83d');
      ell(x + r * 0.2, Y + r * 0.72, r * 0.11, r * 0.11, '#ffc83d');
    } else if (t === 'berserk') {
      const rage = B.buyers[t].rage && b.left < b.desire * 0.5;
      foot(-r * 0.38, r * 0.62); foot(r * 0.38, r * 0.62);
      // Простой топор справа (статичный)
      cx.strokeStyle = dk; cx.lineWidth = Math.max(2.6, r * 0.28);
      cx.beginPath(); cx.moveTo(x + r * 0.96, Y - r * 0.58); cx.lineTo(x + r * 0.96, Y + r * 0.72); cx.stroke();
      cx.strokeStyle = '#6f4b28'; cx.lineWidth = Math.max(1.3, r * 0.14);
      cx.beginPath(); cx.moveTo(x + r * 0.96, Y - r * 0.56); cx.lineTo(x + r * 0.96, Y + r * 0.7); cx.stroke();
      poly([[x + r * 0.98, Y + r * 0.18], [x + r * 1.46, Y + r * 0.04], [x + r * 1.46, Y + r * 0.68], [x + r * 0.98, Y + r * 0.54]], '#dce3e8', dk, lwThin);
      // Торс + единый блик
      const bodyCol = rage ? '#d93824' : c;
      rr(x - r * 0.78, Y - r * 0.68, r * 1.56, r * 1.4, r * 0.34, bodyCol, dk, lwOut);
      rr(x - r * 0.58, Y - r * 0.54, r * 0.92, r * 0.42, r * 0.2, shade(bodyCol, 0.24));
      // Чёткие рога цвета слоновой кости
      poly([[x - r * 0.54, Y - r * 0.52], [x - r * 1.1, Y - r * 1.2], [x - r * 0.22, Y - r * 0.68]], '#f5edd6', dk, lwThin);
      poly([[x + r * 0.54, Y - r * 0.52], [x + r * 1.1, Y - r * 1.2], [x + r * 0.22, Y - r * 0.68]], '#f5edd6', dk, lwThin);
      // Глаза
      ell(x - r * 0.26, Y + r * 0.06, r * 0.13, r * 0.13, rage ? '#fff252' : '#fff8e6', dk, lwThin * 0.5);
      ell(x + r * 0.26, Y + r * 0.06, r * 0.13, r * 0.13, rage ? '#fff252' : '#fff8e6', dk, lwThin * 0.5);
    } else if (t === 'knight') {
      foot(-r * 0.36, r * 0.62); foot(r * 0.36, r * 0.62);
      // Плечи / корпус
      rr(x - r * 0.78, Y - r * 0.68, r * 1.56, r * 1.42, r * 0.28, shade(c, -0.14), dk, lwOut);
      // Квадратный стальной шлем с бликом и тёмной щелью забрала
      rr(x - r * 0.54, Y - r * 0.62, r * 1.08, r * 0.98, r * 0.18, c, dk, lwOut);
      rr(x - r * 0.42, Y - r * 0.52, r * 0.72, r * 0.28, r * 0.08, '#e3eaf2');
      rr(x - r * 0.4, Y - r * 0.1, r * 0.8, r * 0.16, r * 0.04, dk);
      // Каплевидный щит слева
      const sx = x - r * 0.96;
      poly([[sx - r * 0.36, Y - r * 0.24], [sx + r * 0.36, Y - r * 0.24], [sx + r * 0.32, Y + r * 0.48], [sx, Y + r * 0.86], [sx - r * 0.32, Y + r * 0.48]], '#8596ab', dk, lwOut);
      poly([[sx - r * 0.22, Y - r * 0.12], [sx + r * 0.04, Y - r * 0.12], [sx, Y + r * 0.62], [sx - r * 0.2, Y + r * 0.4]], '#cfd8e3');
    } else if (t === 'warlock') {
      // Королевско-фиолетовая остроконечная мантия
      poly([[x, Y - r * 1.12], [x + r * 0.92, Y + r * 0.84], [x - r * 0.92, Y + r * 0.84]], c, dk, lwOut);
      poly([[x, Y - r * 1.06], [x - r * 0.05, Y + r * 0.8], [x - r * 0.84, Y + r * 0.8]], shade(c, 0.2));
      poly([[x, Y - r * 1.12], [x + r * 0.92, Y + r * 0.84], [x - r * 0.92, Y + r * 0.84]], null, dk, lwOut);
      // Глубокий капюшон и светящиеся пурпурные глаза
      ell(x, Y + r * 0.14, r * 0.44, r * 0.34, '#1b0d29', dk, lwThin);
      ell(x - r * 0.17, Y + r * 0.14, r * 0.1, r * 0.1, '#ff94f0');
      ell(x + r * 0.17, Y + r * 0.14, r * 0.1, r * 0.1, '#ff94f0');
      // Яркая магента-фиолетовая сфера сбоку (статично парит рядом)
      const ox = x + r * 1.02, oy = Y - r * 0.24;
      ell(ox, oy, r * 0.34, r * 0.34, 'rgba(224, 102, 255, 0.35)');
      ell(ox, oy, r * 0.22, r * 0.22, '#e04cff', dk, lwThin);
      ell(ox - r * 0.06, oy - r * 0.06, r * 0.08, r * 0.08, '#fff0ff');
    } else if (t === 'golem') {
      foot(-r * 0.44, r * 0.64); foot(r * 0.44, r * 0.64);
      // Массивные каменные кулаки
      poly([[x - r * 1.24, Y - r * 0.1], [x - r * 0.8, Y - r * 0.26], [x - r * 0.72, Y + r * 0.34], [x - r * 1.12, Y + r * 0.42]], shade(c, -0.06), dk, lwOut);
      poly([[x + r * 1.24, Y - r * 0.1], [x + r * 0.8, Y - r * 0.26], [x + r * 0.72, Y + r * 0.34], [x + r * 1.12, Y + r * 0.42]], shade(c, -0.06), dk, lwOut);
      // Гранёная каменная глыба
      poly([
        [x - r * 0.92, Y - r * 0.32], [x - r * 0.54, Y - r * 0.94], [x + r * 0.54, Y - r * 0.92],
        [x + r * 0.94, Y - r * 0.24], [x + r * 0.7, Y + r * 0.74], [x - r * 0.68, Y + r * 0.74],
      ], c, dk, lwOut);
      // Одна светлая верхняя грань
      poly([[x - r * 0.54, Y - r * 0.94], [x + r * 0.54, Y - r * 0.92], [x + r * 0.16, Y - r * 0.24], [x - r * 0.68, Y - r * 0.22]], '#9b9285');
      // Повторный контур поверх блика для чёткости
      poly([
        [x - r * 0.92, Y - r * 0.32], [x - r * 0.54, Y - r * 0.94], [x + r * 0.54, Y - r * 0.92],
        [x + r * 0.94, Y - r * 0.24], [x + r * 0.7, Y + r * 0.74], [x - r * 0.68, Y + r * 0.74],
      ], null, dk, lwOut);
      // Яркая оранжевая магмовая трещина и глаза
      cx.strokeStyle = '#ff7b1a'; cx.lineWidth = Math.max(1.8, r * 0.1);
      cx.beginPath();
      cx.moveTo(x - r * 0.14, Y - r * 0.62); cx.lineTo(x + r * 0.08, Y - r * 0.28); cx.lineTo(x - r * 0.1, Y + r * 0.06); cx.lineTo(x + r * 0.16, Y + r * 0.42);
      cx.stroke();
      ell(x - r * 0.32, Y + r * 0.22, r * 0.14, r * 0.12, '#ff8f1f', dk, lwThin * 0.7);
      ell(x + r * 0.32, Y + r * 0.22, r * 0.14, r * 0.12, '#ff8f1f', dk, lwThin * 0.7);
    } else if (t === 'boss') { // тролль-вожак (boss)
      foot(-r * 0.46, r * 0.68); foot(r * 0.46, r * 0.68);
      // Тяжёлая тёмная дубина справа
      cx.save();
      cx.translate(x + r * 1.0, Y + r * 0.04);
      cx.rotate(-0.14);
      rr(-r * 0.13, -r * 0.62, r * 0.26, r * 1.32, r * 0.09, '#573a1e', dk, lwOut);
      ell(0, r * 0.64, r * 0.3, r * 0.36, '#4a3118', dk, lwOut);
      rr(-r * 0.3, r * 0.5, r * 0.6, r * 0.13, r * 0.03, '#7b8591', dk, lwThin * 0.8);
      cx.restore();
      // Внушительный торс тролля + единый блик
      ell(x, Y, r * 0.94, r * 0.88, c, dk, lwOut);
      ell(x - r * 0.18, Y - r * 0.24, r * 0.54, r * 0.34, shade(c, 0.24));
      // Золотой рог/корона-акцент сверху
      poly([[x - r * 0.42, Y - r * 0.66], [x - r * 0.34, Y - r * 1.04], [x - r * 0.12, Y - r * 0.76], [x, Y - r * 1.12], [x + r * 0.12, Y - r * 0.76], [x + r * 0.34, Y - r * 1.04], [x + r * 0.42, Y - r * 0.66]], '#f2c138', dk, lwThin);
      // Бровь и жёлтые глаза
      cx.strokeStyle = dk; cx.lineWidth = Math.max(1.8, r * 0.11);
      cx.beginPath(); cx.moveTo(x - r * 0.44, Y - r * 0.08); cx.lineTo(x, Y + r * 0.06); cx.lineTo(x + r * 0.44, Y - r * 0.08); cx.stroke();
      ell(x - r * 0.26, Y + r * 0.14, r * 0.13, r * 0.12, '#ffef70', dk, lwThin * 0.6);
      ell(x + r * 0.26, Y + r * 0.14, r * 0.13, r * 0.12, '#ffef70', dk, lwThin * 0.6);
      // Яркие клыки цвета слоновой кости
      poly([[x - r * 0.4, Y + r * 0.42], [x - r * 0.28, Y + r * 0.96], [x - r * 0.12, Y + r * 0.44]], '#faf3de', dk, lwThin);
      poly([[x + r * 0.4, Y + r * 0.42], [x + r * 0.28, Y + r * 0.96], [x + r * 0.12, Y + r * 0.44]], '#faf3de', dk, lwThin);
      // Аккуратные точки регенерации, если ранен
      if (b.left < b.desire && !ico) for (let i = 0; i < 3; i++) {
        const an = (rm ? 0 : now / 850) + i * 2.1;
        const ox = x + Math.cos(an) * r * 1.18, oy = Y + Math.sin(an) * r * 1.06;
        ell(ox, oy, r * 0.11, r * 0.11, '#8fff7a', dk, lwThin * 0.6);
      }
    } else if (t === 'drummer') {
      foot(-r * 0.36, r * 0.64); foot(r * 0.36, r * 0.64);
      // Янтарный корпус / туника с тёплым бликом
      rr(x - r * 0.72, Y - r * 0.66, r * 1.44, r * 1.18, r * 0.32, c, dk, lwOut);
      rr(x - r * 0.52, Y - r * 0.54, r * 0.86, r * 0.38, r * 0.18, shade(c, 0.3));
      // Перо/лента сверху
      poly([[x - r * 0.12, Y - r * 0.64], [x + r * 0.24, Y - r * 1.18], [x + r * 0.36, Y - r * 0.98], [x + r * 0.08, Y - r * 0.62]], '#d64526', dk, lwThin);
      // Глаза
      ell(x - r * 0.26, Y - r * 0.16, r * 0.12, r * 0.12, '#fff8dc', dk, lwThin * 0.5);
      ell(x + r * 0.26, Y - r * 0.16, r * 0.12, r * 0.12, '#fff8dc', dk, lwThin * 0.5);
      // Две барабанные палочки
      cx.strokeStyle = dk; cx.lineWidth = Math.max(2.4, r * 0.22);
      cx.beginPath();
      cx.moveTo(x - r * 0.92, Y - r * 0.22); cx.lineTo(x - r * 0.22, Y + r * 0.34);
      cx.moveTo(x + r * 0.92, Y - r * 0.22); cx.lineTo(x + r * 0.22, Y + r * 0.34);
      cx.stroke();
      cx.strokeStyle = '#754b22'; cx.lineWidth = Math.max(1.2, r * 0.11);
      cx.beginPath();
      cx.moveTo(x - r * 0.92, Y - r * 0.22); cx.lineTo(x - r * 0.22, Y + r * 0.34);
      cx.moveTo(x + r * 0.92, Y - r * 0.22); cx.lineTo(x + r * 0.22, Y + r * 0.34);
      cx.stroke();
      // Круглый боевой барабан спереди
      ell(x, Y + r * 0.44, r * 0.68, r * 0.5, '#7a2f16', dk, lwOut);
      ell(x, Y + r * 0.36, r * 0.62, r * 0.4, '#f7e6bf', dk, lwThin);
      // Кончики палочек поверх кожи барабана
      ell(x - r * 0.22, Y + r * 0.34, r * 0.12, r * 0.12, '#fff5d6', dk, lwThin * 0.7);
      ell(x + r * 0.22, Y + r * 0.34, r * 0.12, r * 0.12, '#fff5d6', dk, lwThin * 0.7);
      // Зигзаг шнуровки спереди на ободе
      cx.strokeStyle = '#f2be42'; cx.lineWidth = Math.max(1.0, r * 0.08);
      cx.beginPath();
      cx.moveTo(x - r * 0.42, Y + r * 0.64); cx.lineTo(x - r * 0.22, Y + r * 0.84);
      cx.lineTo(x, Y + r * 0.68); cx.lineTo(x + r * 0.22, Y + r * 0.84); cx.lineTo(x + r * 0.42, Y + r * 0.64);
      cx.stroke();
    } else if (t === 'shielder') {
      foot(-r * 0.42, r * 0.66); foot(r * 0.42, r * 0.66);
      // Плечи / тяжёлая броня позади щита
      rr(x - r * 0.78, Y - r * 0.72, r * 1.56, r * 1.08, r * 0.28, shade(c, -0.18), dk, lwOut);
      // Шлем с гребнем и бликом
      rr(x - r * 0.5, Y - r * 0.84, r * 1.0, r * 0.72, r * 0.22, shade(c, 0.18), dk, lwOut);
      rr(x - r * 0.14, Y - r * 1.02, r * 0.28, r * 0.3, r * 0.08, '#d9b148', dk, lwThin);
      rr(x - r * 0.34, Y - r * 0.44, r * 0.68, r * 0.14, r * 0.04, dk);
      // Массивный широкий стальной башенный щит спереди (заметно шире корпуса)
      poly([
        [x - r * 1.18, Y - r * 0.2], [x + r * 1.18, Y - r * 0.2],
        [x + r * 1.1, Y + r * 0.68], [x, Y + r * 1.02], [x - r * 1.1, Y + r * 0.68],
      ], '#6b85a3', dk, lwOut * 1.08);
      // Внутренняя металлическая пластина и диагональный блик
      poly([
        [x - r * 0.96, Y - r * 0.04], [x + r * 0.96, Y - r * 0.04],
        [x + r * 0.9, Y + r * 0.56], [x, Y + r * 0.84], [x - r * 0.9, Y + r * 0.56],
      ], c, '#c8d6e6', lwThin);
      poly([
        [x - r * 0.88, Y + r * 0.02], [x - r * 0.14, Y + r * 0.02],
        [x - r * 0.46, Y + r * 0.66], [x - r * 0.82, Y + r * 0.5],
      ], 'rgba(226, 238, 250, 0.48)');
      // Центральный умбон-застёжка и заклёпки
      ell(x, Y + r * 0.34, r * 0.22, r * 0.24, '#d9b148', dk, lwThin);
      ell(x - r * 0.06, Y + r * 0.28, r * 0.07, r * 0.07, '#fff2b8');
      ell(x - r * 0.8, Y + r * 0.12, r * 0.07, r * 0.07, '#dce7f2', dk, lwThin * 0.5);
      ell(x + r * 0.8, Y + r * 0.12, r * 0.07, r * 0.07, '#dce7f2', dk, lwThin * 0.5);
    } else if (t === 'priest') {
      // Посох с яркой зелёной сферой слева
      cx.strokeStyle = dk; cx.lineWidth = Math.max(2.6, r * 0.26);
      cx.beginPath(); cx.moveTo(x - r * 0.96, Y + r * 0.84); cx.lineTo(x - r * 0.96, Y - r * 0.68); cx.stroke();
      cx.strokeStyle = '#6f4b28'; cx.lineWidth = Math.max(1.2, r * 0.12);
      cx.beginPath(); cx.moveTo(x - r * 0.96, Y + r * 0.82); cx.lineTo(x - r * 0.96, Y - r * 0.66); cx.stroke();
      ell(x - r * 0.96, Y - r * 0.86, r * 0.42, r * 0.42, 'rgba(110, 247, 123, 0.28)');
      ell(x - r * 0.96, Y - r * 0.86, r * 0.3, r * 0.3, '#6ef77b', dk, lwThin);
      ell(x - r * 1.04, Y - r * 0.94, r * 0.1, r * 0.1, '#e8ffe6');
      // Бирюзово-изумрудный остроконечный капюшон/мантия
      poly([[x, Y - r * 1.08], [x + r * 0.9, Y + r * 0.82], [x - r * 0.9, Y + r * 0.82]], c, dk, lwOut);
      poly([[x, Y - r * 1.02], [x - r * 0.08, Y + r * 0.78], [x - r * 0.82, Y + r * 0.78]], shade(c, 0.2));
      // Золотая окантовка ворота/мантии
      cx.strokeStyle = '#e5c65c'; cx.lineWidth = Math.max(1.0, r * 0.08);
      cx.beginPath(); cx.moveTo(x - r * 0.66, Y + r * 0.76); cx.lineTo(x, Y - r * 0.84); cx.lineTo(x + r * 0.66, Y + r * 0.76); cx.stroke();
      poly([[x, Y - r * 1.08], [x + r * 0.9, Y + r * 0.82], [x - r * 0.9, Y + r * 0.82]], null, dk, lwOut);
      // Тень капюшона и спокойные зелёные глаза
      ell(x, Y + r * 0.14, r * 0.42, r * 0.32, '#13261d', dk, lwThin);
      ell(x - r * 0.16, Y + r * 0.14, r * 0.09, r * 0.09, '#7eff85');
      ell(x + r * 0.16, Y + r * 0.14, r * 0.09, r * 0.09, '#7eff85');
    } else if (t === 'smoker') {
      foot(-r * 0.36, r * 0.62); foot(r * 0.36, r * 0.62);
      // Тёмный капюшон и плащ
      poly([[x, Y - r * 1.04], [x + r * 0.84, Y + r * 0.66], [x - r * 0.84, Y + r * 0.66]], c, dk, lwOut);
      poly([[x, Y - r * 0.98], [x - r * 0.08, Y + r * 0.6], [x - r * 0.76, Y + r * 0.6]], shade(c, 0.18));
      poly([[x, Y - r * 1.04], [x + r * 0.84, Y + r * 0.66], [x - r * 0.84, Y + r * 0.66]], null, dk, lwOut);
      // Лицо в тени капюшона и прищуренные дымно-фиолетовые глаза
      ell(x, Y - r * 0.04, r * 0.42, r * 0.28, '#17131d', dk, lwThin);
      ell(x - r * 0.16, Y - r * 0.04, r * 0.1, r * 0.075, '#c79dff');
      ell(x + r * 0.16, Y - r * 0.04, r * 0.1, r * 0.075, '#c79dff');
      // Дымно-фиолетовый шарф через плечи и нижнюю часть лица
      rr(x - r * 0.68, Y + r * 0.08, r * 1.36, r * 0.44, r * 0.2, '#6b4991', dk, lwOut * 0.9);
      rr(x - r * 0.54, Y + r * 0.15, r * 0.82, r * 0.15, r * 0.07, '#9a78c2');
      // Дымовая бомба справа с тлеющим фитилём
      const bx = x + r * 0.96, by = Y + r * 0.26;
      cx.strokeStyle = '#d6c3a1'; cx.lineWidth = Math.max(1.4, r * 0.11);
      cx.beginPath(); cx.moveTo(bx, by - r * 0.28); cx.quadraticCurveTo(bx + r * 0.16, by - r * 0.62, bx + r * 0.34, by - r * 0.52); cx.stroke();
      ell(bx + r * 0.36, by - r * 0.52, r * 0.16, r * 0.16, 'rgba(255, 138, 36, 0.45)');
      ell(bx + r * 0.36, by - r * 0.52, r * 0.09, r * 0.09, '#fff08a');
      ell(bx, by, r * 0.38, r * 0.38, '#2b2733', dk, lwOut);
      rr(bx - r * 0.16, by - r * 0.42, r * 0.32, r * 0.16, r * 0.04, '#8d7f9e', dk, lwThin * 0.8);
      ell(bx - r * 0.12, by - r * 0.08, r * 0.12, r * 0.1, '#7f62a3');
    } else if (t === 'raider') {
      foot(-r * 0.34, r * 0.62); foot(r * 0.34, r * 0.62);
      // Два хищных кинжала по бокам, направленные вперёд
      poly([[x - r * 0.66, Y + r * 0.06], [x - r * 1.38, Y + r * 0.86], [x - r * 0.54, Y + r * 0.52]], '#e3eaf0', dk, lwThin);
      poly([[x + r * 0.66, Y + r * 0.06], [x + r * 1.38, Y + r * 0.86], [x + r * 0.54, Y + r * 0.52]], '#e3eaf0', dk, lwThin);
      rr(x - r * 0.88, Y + r * 0.02, r * 0.32, r * 0.14, r * 0.04, '#6b4724', dk, lwThin * 0.8);
      rr(x + r * 0.56, Y + r * 0.02, r * 0.32, r * 0.14, r * 0.04, '#6b4724', dk, lwThin * 0.8);
      // Хищный угловатый тёмно-алый плащ
      poly([
        [x, Y - r * 1.06], [x + r * 0.94, Y - r * 0.24], [x + r * 0.56, Y + r * 0.88],
        [x, Y + r * 0.62], [x - r * 0.56, Y + r * 0.88], [x - r * 0.94, Y - r * 0.24],
      ], c, dk, lwOut);
      // Светлая алая грань слева
      poly([
        [x, Y - r * 0.98], [x - r * 0.06, Y + r * 0.58], [x - r * 0.5, Y + r * 0.78], [x - r * 0.84, Y - r * 0.2],
      ], shade(c, 0.22));
      poly([
        [x, Y - r * 1.06], [x + r * 0.94, Y - r * 0.24], [x + r * 0.56, Y + r * 0.88],
        [x, Y + r * 0.62], [x - r * 0.56, Y + r * 0.88], [x - r * 0.94, Y - r * 0.24],
      ], null, dk, lwOut);
      // Острый капюшон и злые золотистые глаза
      poly([[x - r * 0.42, Y + r * 0.02], [x, Y - r * 0.32], [x + r * 0.42, Y + r * 0.02], [x, Y + r * 0.26]], '#1f0b0e', dk, lwThin);
      poly([[x - r * 0.3, Y + r * 0.02], [x - r * 0.1, Y + r * 0.08], [x - r * 0.22, Y + r * 0.15]], '#ffcb3d');
      poly([[x + r * 0.3, Y + r * 0.02], [x + r * 0.1, Y + r * 0.08], [x + r * 0.22, Y + r * 0.15]], '#ffcb3d');
    } else if (t === 'commander') {
      foot(-r * 0.48, r * 0.68); foot(r * 0.48, r * 0.68);
      // Боевой штандарт справа
      const px = x + r * 1.06;
      cx.strokeStyle = dk; cx.lineWidth = Math.max(2.6, r * 0.22);
      cx.beginPath(); cx.moveTo(px, Y + r * 0.72); cx.lineTo(px, Y - r * 1.18); cx.stroke();
      cx.strokeStyle = '#6f4b28'; cx.lineWidth = Math.max(1.2, r * 0.11);
      cx.beginPath(); cx.moveTo(px, Y + r * 0.7); cx.lineTo(px, Y - r * 1.16); cx.stroke();
      poly([[px, Y - r * 1.14], [px + r * 0.62, Y - r * 0.92], [px + r * 0.44, Y - r * 0.74], [px + r * 0.62, Y - r * 0.56], [px, Y - r * 0.46]], '#b82924', dk, lwThin);
      ell(px + r * 0.24, Y - r * 0.78, r * 0.1, r * 0.1, '#ffd966');
      // Тяжёлые золотые наплечники
      ell(x - r * 0.86, Y - r * 0.12, r * 0.42, r * 0.46, '#e0ac34', dk, lwOut);
      ell(x + r * 0.86, Y - r * 0.12, r * 0.42, r * 0.46, '#e0ac34', dk, lwOut);
      ell(x - r * 0.92, Y - r * 0.24, r * 0.2, r * 0.16, '#fff0a6');
      // Мощный бронзово-золотой нагрудник
      rr(x - r * 0.78, Y - r * 0.68, r * 1.56, r * 1.44, r * 0.28, shade(c, -0.18), dk, lwOut);
      poly([[x - r * 0.58, Y + r * 0.12], [x, Y + r * 0.64], [x + r * 0.58, Y + r * 0.12], [x + r * 0.46, Y - r * 0.04], [x, Y + r * 0.36], [x - r * 0.46, Y - r * 0.04]], '#f2c84b', dk, lwThin * 0.8);
      // Бронзовый шлем с рогами и золотой прорезью забрала
      rr(x - r * 0.52, Y - r * 0.76, r * 1.04, r * 0.82, r * 0.22, c, dk, lwOut);
      rr(x - r * 0.38, Y - r * 0.66, r * 0.64, r * 0.22, r * 0.08, '#ffe696');
      poly([[x - r * 0.46, Y - r * 0.62], [x - r * 1.04, Y - r * 1.12], [x - r * 0.18, Y - r * 0.76]], '#f5edd6', dk, lwThin);
      poly([[x + r * 0.46, Y - r * 0.62], [x + r * 1.04, Y - r * 1.12], [x + r * 0.18, Y - r * 0.76]], '#f5edd6', dk, lwThin);
      rr(x - r * 0.38, Y - r * 0.22, r * 0.76, r * 0.14, r * 0.04, dk);
      ell(x - r * 0.18, Y - r * 0.15, r * 0.08, r * 0.055, '#ffe875');
      ell(x + r * 0.18, Y - r * 0.15, r * 0.08, r * 0.055, '#ffe875');
    }

    // Огонь горения и мягкая вспышка попадания
    if (b.burnT > 0) for (let i = 0; i < 3; i++) {
      const fl = rm ? 0.25 : (now / 120 + i * 1.7 + b.id) % 1;
      ell(x + (i - 1) * r * 0.48, Y - r * 0.3 - fl * r, r * 0.16 * (1 - fl * 0.7), r * 0.24 * (1 - fl * 0.7), i % 2 ? '#ffb02a' : '#ff5a1a');
    }
    if (b.hit) {
      const hg = cx.createRadialGradient(x, Y, 0, x, Y, r * 1.08);
      hg.addColorStop(0, 'rgba(255,255,255,0.58)');
      hg.addColorStop(1, 'rgba(255,255,255,0)');
      cx.fillStyle = hg;
      cx.beginPath(); cx.arc(x, Y, r * 1.08, 0, Math.PI * 2); cx.fill();
    }
    // Двойной янтарный шеврон ускорения (когда враг ускорен барабанщиком)
    if (!ico && (b.haste || 1) > 1) {
      const cx0 = x + r * 0.92, cy0 = y + r * 0.52, cw = Math.max(3, r * 0.34), ch = Math.max(2, r * 0.22);
      cx.strokeStyle = '#5c3204'; cx.lineWidth = Math.max(2.4, r * 0.16);
      cx.beginPath();
      cx.moveTo(cx0 - cw, cy0 - ch); cx.lineTo(cx0, cy0); cx.lineTo(cx0 + cw, cy0 - ch);
      cx.moveTo(cx0 - cw, cy0 + ch * 0.45); cx.lineTo(cx0, cy0 + ch * 1.45); cx.lineTo(cx0 + cw, cy0 + ch * 0.45);
      cx.stroke();
      cx.strokeStyle = '#ffd147'; cx.lineWidth = Math.max(1.2, r * 0.085);
      cx.beginPath();
      cx.moveTo(cx0 - cw, cy0 - ch); cx.lineTo(cx0, cy0); cx.lineTo(cx0 + cw, cy0 - ch);
      cx.moveTo(cx0 - cw, cy0 + ch * 0.45); cx.lineTo(cx0, cy0 + ch * 1.45); cx.lineTo(cx0 + cw, cy0 + ch * 0.45);
      cx.stroke();
    }
    cx.restore();

    if (ico) { // иконка: только значок брони в правом нижнем углу
      const ac = C.ARMOR[B.buyers[t].armor].color, sx = x + r * 0.56, sy = y + r * 0.46, sh = r * 0.72;
      poly([[sx, sy], [sx + sh * 0.9, sy], [sx + sh * 0.9, sy + sh * 0.55], [sx + sh * 0.45, sy + sh], [sx, sy + sh * 0.55]], ac, '#1a120c', 1.8);
      return;
    }

    // Значок брони и полоса здоровья
    const f = Math.max(0, b.left / b.desire), bw = Math.max(r * 2.4, s * 0.44), bh = Math.max(3, s * 0.08), by = y - r * 1.25 - bh - s * 0.04;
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
    const s = R.cs, c = SIDEC[si], comp = g.phase !== 'day', W = s * 5;
    const upg = side.upg || { authority: 0, reception: 0, heralds: 0 };
    const authLv = upg.authority || 0, recLv = upg.reception || 0, herLv = upg.heralds || 0;
    const castleKey = comp ? 'castle_prep' : (si === 0 ? 'castle_blue' : 'castle_red');
    const useSprite = atlasReady && !!RECTS[castleKey];

    if (useSprite) {
      const y0 = R.cb - s * (comp ? 0.08 : 0.06);
      const cw = W;
      const ch = comp ? cw * (101 / 312) : cw * (140 / 328);
      const kx = R.ox + s * 2.5;

      // Мягкая контактная тень под основанием замка
      rr(R.ox + s * 0.08, y0 + ch - s * 0.16, W - s * 0.16, s * 0.22, s * 0.1, 'rgba(14, 18, 8, 0.36)');

      // Реальный спрайт замка (без краевых артефактов обрезки)
      drawSprite(castleKey, cx, R.ox, y0, cw, ch);

      // Аккуратные акценты улучшений Короля (не перекрывают надпись «Король» и деревянную дверь)
      if (!comp) {
        // authority 1–3: мягкие золотые блики / кайма вдоль зубцов стены
        if (authLv > 0) {
          cx.save();
          const glints = [
            [0.21, 0.17], [0.27, 0.17], [0.73, 0.17], [0.79, 0.17],
            [0.40, 0.09], [0.60, 0.09], [0.33, 0.17], [0.67, 0.17],
          ];
          const count = authLv === 1 ? 4 : authLv === 2 ? 6 : 8;
          cx.strokeStyle = authLv >= 3 ? 'rgba(255, 224, 108, 0.85)' : 'rgba(244, 198, 72, 0.62)';
          cx.lineWidth = Math.max(1.2, s * 0.032);
          cx.beginPath();
          cx.moveTo(R.ox + cw * 0.37, y0 + ch * 0.095);
          cx.lineTo(R.ox + cw * 0.63, y0 + ch * 0.095);
          cx.stroke();
          for (let i = 0; i < count; i++) {
            const [gx, gy] = glints[i];
            const px = R.ox + cw * gx, py = y0 + ch * gy;
            const gr = Math.max(1.6, s * (0.042 + authLv * 0.008));
            ell(px, py, gr * 1.9, gr * 1.9, 'rgba(255, 224, 112, 0.28)');
            ell(px, py, gr * 0.72, gr * 0.72, '#fff5be');
          }
          cx.restore();
        }
        // reception 1–3: тёплое золотистое сияние вокруг короны
        if (recLv > 0) {
          const cy = y0 + ch * 0.285;
          const hr = s * (0.36 + recLv * 0.09);
          const gr = cx.createRadialGradient(kx, cy, s * 0.04, kx, cy, hr);
          gr.addColorStop(0, `rgba(255, 245, 186, ${0.28 + recLv * 0.1})`);
          gr.addColorStop(0.55, `rgba(245, 198, 72, ${0.14 + recLv * 0.05})`);
          gr.addColorStop(1, 'rgba(245, 198, 72, 0)');
          cx.fillStyle = gr;
          cx.beginPath(); cx.arc(kx, cy, hr, 0, Math.PI * 2); cx.fill();
        }
        // heralds 1–3: светящиеся изумрудные кристаллы у внутренних оснований башенок
        if (herLv > 0) {
          for (let i = 0; i < herLv; i++) {
            const gy = y0 + ch * (0.72 + i * 0.09);
            const gxL = R.ox + cw * (0.19 + (i % 2) * 0.032);
            const gxR = R.ox + cw * (0.81 - (i % 2) * 0.032);
            const gr = Math.max(2.6, s * 0.082);
            for (const gx of [gxL, gxR]) {
              ell(gx, gy, gr * 1.65, gr * 1.65, 'rgba(89, 242, 152, 0.28)');
              poly([[gx, gy - gr], [gx + gr * 0.72, gy], [gx, gy + gr], [gx - gr * 0.72, gy]], '#5bf59c', '#184a2d', 1);
            }
          }
        }
      } else {
        // Утренние ненавязчивые акценты улучшений Короля
        if (recLv > 0) {
          const cy = y0 + ch * 0.36;
          const hr = s * (0.34 + recLv * 0.08);
          const gr = cx.createRadialGradient(kx, cy, s * 0.04, kx, cy, hr);
          gr.addColorStop(0, `rgba(255, 245, 186, ${0.26 + recLv * 0.1})`);
          gr.addColorStop(1, 'rgba(245, 198, 72, 0)');
          cx.fillStyle = gr;
          cx.beginPath(); cx.arc(kx, cy, hr, 0, Math.PI * 2); cx.fill();
        }
        if (herLv > 0) {
          for (let i = 0; i < herLv; i++) {
            const gy = y0 + ch * (0.58 + i * 0.11);
            const gr = Math.max(2.4, s * 0.075);
            for (const gx of [R.ox + cw * 0.22, R.ox + cw * 0.78]) {
              ell(gx, gy, gr * 1.5, gr * 1.5, 'rgba(89, 242, 152, 0.24)');
              poly([[gx, gy - gr], [gx + gr * 0.7, gy], [gx, gy + gr], [gx - gr * 0.7, gy]], '#5bf59c', '#184a2d', 0.9);
            }
          }
        }
      }

      const cn = side.council;
      if (comp || !cn) return;

      // Прорвавшиеся враги: аккуратная полоса выше деревянной двери и ниже подписи «Король»
      const q = (cn.serving ? [cn.serving] : []).concat(cn.queue), rad = s * 0.1;
      q.slice(0, 14).forEach((b, i) => {
        const col = i % 7, row = Math.floor(i / 7);
        const x = R.ox + s * (1.36 + col * 0.38);
        const y = y0 + ch * (0.60 + row * 0.105);
        cx.beginPath(); cx.arc(x, y, rad, 0, Math.PI * 2); cx.fillStyle = BC[b.type]; cx.fill(); cx.strokeStyle = '#ff4a3a'; cx.lineWidth = 1.6; cx.stroke();
        if (i === 0 && cn.serving) { cx.beginPath(); cx.arc(x, y, rad + 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - cn.left / cn.total)); cx.strokeStyle = '#f0bd2e'; cx.lineWidth = 2.4; cx.stroke(); }
      });
      if (q.length > 14) { cx.fillStyle = '#2a1d12'; cx.font = `700 ${Math.max(9.5, s * 0.22)}px Rubik`; T(R, '+' + (q.length - 14), R.ox + s * 4.18, y0 + ch * 0.65); }

      // Статусная плашка по центру между «Король» и дверью
      const badgeY = y0 + ch * 0.64;
      if (cn.final != null && !cn.done) {
        drawStatusPill(R, 'Последний бой: ' + Math.ceil(cn.final) + ' с', kx, badgeY, s, '#2a1414e8', '#ff8a7aaa', '#ffd9d2');
      } else if (cn.done) {
        drawStatusPill(R, 'Волна отбита', kx, badgeY, s, '#1d2a14e8', '#7ccf6aaa', '#e9ffd9');
      }
      return;
    }

    // Запасной процедурный замок (если атлас ещё не загрузился)
    const y0 = R.cb + s * 0.12, h = comp ? s * 1.12 : s * 2.0;
    const wx = R.ox + s * 0.55, wy = y0 + s * 0.12, ww = s * 3.9;
    const outC = '#35291e', outW = Math.max(1.8, s * 0.044);

    rr(wx + s * 0.04, wy + s * 0.06, ww, h, s * 0.1, 'rgba(26,18,10,0.34)');
    rr(wx, wy, ww, h, s * 0.1, '#b8ae9b', authLv >= 2 ? '#e0b848' : outC, authLv >= 3 ? 2.8 : outW);
    rr(wx + s * 0.09, wy + s * 0.09, ww - s * 0.18, h - s * 0.18, s * 0.06, '#c4baa6', authLv >= 1 ? (authLv === 3 ? '#f4cc5a' : '#e3c063aa') : '#8f8574', authLv >= 3 ? 1.8 : 1);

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
    for (let k = 0; k < 9; k++) {
      const mx = R.ox + s * (0.66 + k * 0.415);
      rr(mx, y0 + s * 0.01, s * 0.22, s * 0.17, s * 0.03, authLv >= 2 && k % 2 === 0 ? '#f0da9a' : '#ded7c6', outC, Math.max(1.1, s * 0.026));
      cx.fillStyle = 'rgba(255,252,238,0.45)';
      cx.fillRect(mx + s * 0.03, y0 + s * 0.03, s * 0.16, s * 0.045);
    }

    const kx = R.ox + s * 2.5, ky = y0 + s * 0.42;
    if (!comp) {
      const gateW = s * 0.68, gateH = s * 0.44, gateBot = wy + h, gateTop = gateBot - gateH;
      cx.fillStyle = '#5e3c20';
      cx.beginPath();
      cx.arc(kx, gateTop + s * 0.2, gateW / 2, Math.PI, 0, false);
      cx.lineTo(kx + gateW / 2, gateBot);
      cx.lineTo(kx - gateW / 2, gateBot);
      cx.closePath();
      cx.fill();
      cx.strokeStyle = outC; cx.lineWidth = Math.max(1.5, s * 0.036);
      cx.stroke();
    }
    for (const tx of [0.55, 4.45]) {
      const bx = R.ox + s * tx, by = y0 + s * 0.36;
      ell(bx + s * 0.03, by + s * 0.05, s * 0.39, s * 0.39, 'rgba(26,18,10,0.34)');
      ell(bx, by, s * 0.38, s * 0.38, authLv >= 2 ? '#d6ccb8' : '#aba18e', authLv >= 3 ? '#f4cc5a' : outC, authLv >= 3 ? 2.5 : outW);
      ell(bx, by, s * 0.24, s * 0.24, c, outC, Math.max(1.2, s * 0.028));
      ell(bx, by, Math.max(1.8, s * 0.055), Math.max(1.8, s * 0.055), '#f6cb48', '#5c3d06', 0.9);
    }
    poly([
      [kx - s * 0.5, ky + s * 0.1], [kx - s * 0.52, ky - s * 0.16], [kx - s * 0.25, ky - s * 0.01],
      [kx, ky - s * 0.25], [kx + s * 0.25, ky - s * 0.01], [kx + s * 0.52, ky - s * 0.16],
      [kx + s * 0.5, ky + s * 0.1],
    ], '#f3c33a', outC, Math.max(1.5, s * 0.035));
    rr(kx - s * 0.5, ky + s * 0.04, s * 1.0, s * 0.09, s * 0.03, '#d7a11c', outC, Math.max(1, s * 0.025));
    cx.fillStyle = '#2a1d12'; cx.font = `700 ${Math.max(10, s * 0.24)}px Rubik`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
    if (!comp || !R.hor) T(R, 'Король', kx, ky + s * 0.34);

    const cn = side.council;
    if (g.phase !== 'day' || !cn) return;
    const q = (cn.serving ? [cn.serving] : []).concat(cn.queue), rad = s * 0.115;
    q.slice(0, 14).forEach((b, i) => {
      const col = i % 7, row = Math.floor(i / 7), x = R.ox + s * (1.24 + col * 0.42), y = y0 + s * (1.06 + row * 0.30);
      cx.beginPath(); cx.arc(x, y, rad, 0, Math.PI * 2); cx.fillStyle = BC[b.type]; cx.fill(); cx.strokeStyle = '#ff4a3a'; cx.lineWidth = 1.8; cx.stroke();
      if (i === 0 && cn.serving) { cx.beginPath(); cx.arc(x, y, rad + 3.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - cn.left / cn.total)); cx.strokeStyle = '#f0bd2e'; cx.lineWidth = 2.6; cx.stroke(); }
    });
    if (q.length > 14) { cx.fillStyle = '#2a1d12'; cx.font = `700 ${Math.max(10, s * 0.24)}px Rubik`; T(R, '+' + (q.length - 14), R.ox + s * 4.25, y0 + s * 1.24); }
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
        const cs = N * 0.25 / SIZE[type];
        drawBuyer({ cs, ox: N / 2 - 2.5 * cs, top: N / 2 - 0.5 * cs + N * 0.02, oy: 0 }, { type, id: 1, x: 0.5, left: d, desire: d, slow: 1, hit: false, burnT: 0, from: null, state: 'walking' }, 0, true, true);
      }
    } finally { cx = prev; }
    return ICONS[key] = c.toDataURL();
  }
  const img = (kind, type, up, size) => `<img class="ic" src="${icon(kind, type, up)}" width="${size}" height="${size}" alt="">`;

  function advanceVfx(dtSim, rm) {
    if (dtSim <= 0) return;
    if (rm) { clearVfx(); return; }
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

    // Фон сцены: живописный лес в режиме одного поля, мягкая тёмно-оливковая виньетка в бою на 2 полосы
    const singleView = state.view === 'mine' || state.view === 'rival';
    if (singleView && bgReady && bgImg && bgImg.naturalWidth > 0) {
      const iw = bgImg.naturalWidth, ih = bgImg.naturalHeight;
      const sc = Math.max(W / iw, H / ih);
      const dw = iw * sc, dh = ih * sc;
      cx.drawImage(bgImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    } else {
      const vg = cx.createRadialGradient(W * 0.5, H * 0.45, Math.min(W, H) * 0.1, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
      vg.addColorStop(0, '#212f19');
      vg.addColorStop(1, '#162011');
      cx.fillStyle = vg;
      cx.fillRect(0, 0, W, H);
    }

    for (const R of rects(state)) {
      cx.save();
      if (R.hor) { cx.translate(R.sx, R.sy + R.cs * 5); cx.rotate(-Math.PI / 2); } else cx.translate(R.sx, R.sy);
      drawStreet(R, now, state, rm, dtSim); cx.restore();
    }
  }

  return { SC, BC, SIDEC, SIZE, init, rects, toLocal, T, colIdx, cellXY, tapCell, buyerXY, icon, img, draw };
})();
