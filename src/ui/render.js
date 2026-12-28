// Отрисовка поля, настоящих спрайтов башен (atlas.webp), лесного фона (forest_bg.webp),
// солнечного зелёного луга, песчаной дороги, 10 живых крипов-персонажей и эффектов спеллов.
const Render = (function () {
  'use strict';
  const C = Core, B = C.BAL;
  const LW = B.LOGICAL_W;
  const LH = B.LOGICAL_H;

  if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
  }

  const atlasImg = typeof Image !== 'undefined' ? new Image() : null;
  let atlasReady = false;
  const bgImg = typeof Image !== 'undefined' ? new Image() : null;
  let bgReady = false;
  const spellImg = typeof Image !== 'undefined' ? new Image() : null;
  let spellReady = false;
  let onReadyCb = null;
  const RECTS = (typeof ATLAS_DATA !== 'undefined' && ATLAS_DATA.rects) ? ATLAS_DATA.rects : {};
  const SPELL_RECTS = (typeof ATLAS_DATA !== 'undefined' && ATLAS_DATA.spellRects) ? ATLAS_DATA.spellRects : {};
  const SPRITE_CROPS = {
    north_gate: [4, 8, 353, 75],
  };
  const ICONS = {};
  const SPELL_ICONS = {};

  let cv = null, cx = null, mainCx = null;
  let cssW = 0, cssH = 0, curDpr = 1;
  let resizeObs = null;
  let terrainCache = { key: '', cv: null, ctx: null };
  const CREEP_SPRITES = {};
  let viewBox = { sx: 1, ox: 0, oy: 0, W: 360, H: 520 };
  let shots = [];
  let bursts = [];
  let floats = [];
  let seenEvId = 0;

  function clearVfx() {
    shots = [];
    bursts = [];
    floats = [];
    seenEvId = 0;
  }

  function syncCanvasSize() {
    if (!cv) return;
    const W = cv.clientWidth || 360;
    const H = cv.clientHeight || 520;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(W * dpr);
    const ph = Math.round(H * dpr);
    if (W !== cssW || H !== cssH || dpr !== curDpr || cv.width !== pw || cv.height !== ph) {
      cssW = W;
      cssH = H;
      curDpr = dpr;
      cv.width = pw;
      cv.height = ph;
      terrainCache.key = '';
    }
  }

  function init(canvas, onReady) {
    cv = canvas;
    mainCx = cv.getContext('2d', { alpha: false }) || cv.getContext('2d');
    cx = mainCx;
    onReadyCb = typeof onReady === 'function' ? onReady : null;
    syncCanvasSize();
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', syncCanvasSize);
    }
    if (typeof ResizeObserver !== 'undefined') {
      try {
        if (resizeObs) resizeObs.disconnect();
        resizeObs = new ResizeObserver(syncCanvasSize);
        resizeObs.observe(cv.parentElement || cv);
      } catch (e) {}
    }
    if (atlasImg && typeof ATLAS_DATA !== 'undefined' && ATLAS_DATA.uri) {
      atlasImg.onload = () => {
        atlasReady = true;
        terrainCache.key = '';
        for (const k in ICONS) delete ICONS[k];
        if (onReadyCb) onReadyCb();
      };
      atlasImg.src = ATLAS_DATA.uri;
      if (atlasImg.complete && atlasImg.naturalWidth > 0 && !atlasReady) {
        atlasReady = true;
        terrainCache.key = '';
        if (onReadyCb) onReadyCb();
      }
    }
    if (spellImg && typeof ATLAS_DATA !== 'undefined' && ATLAS_DATA.spellUri) {
      spellImg.onload = () => {
        spellReady = true;
        for (const k in SPELL_ICONS) delete SPELL_ICONS[k];
        if (onReadyCb) onReadyCb();
      };
      spellImg.src = ATLAS_DATA.spellUri;
      if (spellImg.complete && spellImg.naturalWidth > 0 && !spellReady) {
        spellReady = true;
        if (onReadyCb) onReadyCb();
      }
    }
    if (bgImg && typeof ATLAS_DATA !== 'undefined' && ATLAS_DATA.bgUri) {
      bgImg.onload = () => { bgReady = true; terrainCache.key = ''; };
      bgImg.src = ATLAS_DATA.bgUri;
      if (bgImg.complete && bgImg.naturalWidth > 0) { bgReady = true; terrainCache.key = ''; }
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

  function towerThumb(type) {
    const td = B.TOWERS[type];
    if (!td) return '';
    if (ICONS[type]) return ICONS[type];
    if (!atlasReady || typeof document === 'undefined') return '';
    const c = document.createElement('canvas');
    c.width = c.height = 80;
    const cctx = c.getContext('2d');
    drawSprite(td.sprite, cctx, 4, 4, 72, 72);
    return ICONS[type] = c.toDataURL();
  }

  function spellThumb(id) {
    if (!id) return '';
    if (SPELL_ICONS[id]) return SPELL_ICONS[id];
    const r = SPELL_RECTS[id];
    if (!r || !spellReady || !spellImg || typeof document === 'undefined') return '';
    const c = document.createElement('canvas');
    c.width = c.height = 72;
    const cctx = c.getContext('2d');
    cctx.drawImage(spellImg, r[0], r[1], r[2], r[3], 0, 0, 72, 72);
    return SPELL_ICONS[id] = c.toDataURL();
  }

  // ---------- Примитивы ----------
  function poly(pts, fill, stroke, lw) {
    cx.beginPath();
    pts.forEach((p, i) => i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1]));
    cx.closePath();
    if (fill) { cx.fillStyle = fill; cx.fill(); }
    if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); }
  }
  function rr(x, y, w, h, r, fill, stroke, lw) {
    cx.beginPath();
    cx.roundRect(x, y, w, h, r);
    if (fill) { cx.fillStyle = fill; cx.fill(); }
    if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); }
  }
  function ell(x, y, rx, ry, fill, stroke, lw) {
    cx.beginPath();
    cx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    if (fill) { cx.fillStyle = fill; cx.fill(); }
    if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); }
  }
  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const r = n >> 16, gg = (n >> 8) & 255, b = n & 255;
    const m = v => Math.max(0, Math.min(255, Math.round(f > 0 ? v + (255 - v) * f : v * (1 + f))));
    return `rgb(${m(r)},${m(gg)},${m(b)})`;
  }
  function hash01(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123; return x - Math.floor(x); }
  function drawStar(sx, sy, sr, fill, stroke, lw) {
    poly(Array.from({ length: 10 }, (_, i) => {
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const r2 = i % 2 ? sr * 0.45 : sr;
      return [sx + r2 * Math.cos(a), sy + r2 * Math.sin(a)];
    }), fill, stroke, lw);
  }
  function drawGrassTuft(px, py, s, col, lw) {
    cx.strokeStyle = col;
    cx.lineWidth = lw;
    cx.lineCap = 'round';
    cx.beginPath();
    cx.moveTo(px - s * 0.03, py + s * 0.04); cx.lineTo(px - s * 0.09, py - s * 0.06);
    cx.moveTo(px, py + s * 0.045); cx.lineTo(px + s * 0.005, py - s * 0.09);
    cx.moveTo(px + s * 0.03, py + s * 0.04); cx.lineTo(px + s * 0.09, py - s * 0.055);
    cx.stroke();
  }
  function drawWildflower(px, py, s) {
    const pr = Math.max(1.1, s * 0.045), dist = pr * 1.05;
    cx.fillStyle = '#fff9d6';
    for (let p = 0; p < 5; p++) {
      const a = -Math.PI / 2 + p * Math.PI * 2 / 5;
      cx.beginPath(); cx.arc(px + Math.cos(a) * dist, py + Math.sin(a) * dist, pr * 0.78, 0, Math.PI * 2); cx.fill();
    }
    cx.fillStyle = '#f2b938';
    cx.beginPath(); cx.arc(px, py, pr * 0.72, 0, Math.PI * 2); cx.fill();
  }

  // Перевод мировых координат с учётом разворота поля для гостя (myPlayer === 1 всегда снизу!)
  function toView(wx, wy, flip) {
    return flip ? { x: LW - wx, y: LH - wy } : { x: wx, y: wy };
  }

  function screenToCell(px, py, mapId, myPlayer, mode) {
    const wxRaw = (px - viewBox.ox) / viewBox.sx;
    const wyRaw = (py - viewBox.oy) / viewBox.sx;
    const flip = myPlayer === 1;
    const wx = flip ? LW - wxRaw : wxRaw;
    const wy = flip ? LH - wyRaw : wyRaw;
    const allowed = mode === 'solo' ? [0, 1] : [myPlayer];
    for (const gi of allowed) {
      const grid = B.MAPS[mapId].grids[gi];
      if (!grid) continue;
      if (wx >= grid.x && wx <= grid.x + grid.w && wy >= grid.y && wy <= grid.y + grid.h) {
        const col = Math.min(grid.cols - 1, Math.max(0, Math.floor(((wx - grid.x) / grid.w) * grid.cols)));
        const row = Math.min(grid.rows - 1, Math.max(0, Math.floor(((wy - grid.y) / grid.h) * grid.rows)));
        return { gridIdx: gi, col, row };
      }
    }
    return null;
  }

  // ---------- Дорога и зелёный луг ----------
  function traceRoad(path, flip) {
    cx.beginPath();
    path.pts.forEach((p, i) => {
      const q = toView(p.x, p.y, flip);
      if (i === 0) cx.moveTo(q.x, q.y);
      else cx.lineTo(q.x, q.y);
    });
    cx.closePath();
  }

  function drawSandRoad(path, roadW, flip) {
    cx.lineCap = 'round';
    cx.lineJoin = 'round';
    traceRoad(path, flip);
    cx.strokeStyle = 'rgba(72, 102, 38, 0.52)';
    cx.lineWidth = roadW + 5;
    cx.stroke();

    traceRoad(path, flip);
    cx.strokeStyle = '#ae8a54';
    cx.lineWidth = roadW + 2.4;
    cx.stroke();

    traceRoad(path, flip);
    cx.strokeStyle = '#cda971';
    cx.lineWidth = roadW - 0.8;
    cx.stroke();

    traceRoad(path, flip);
    cx.strokeStyle = 'rgba(232, 200, 142, 0.55)';
    cx.lineWidth = roadW * 0.44;
    cx.stroke();

    const peb = Math.round(path.total / 26);
    for (let i = 0; i < peb; i++) {
      const p = C.samplePath(path, i * 26 + 8);
      const q = toView(p.x, p.y, flip);
      const nx = -Math.sin(p.angle) * (flip ? -1 : 1);
      const ny = Math.cos(p.angle) * (flip ? -1 : 1);
      const side = i % 2 === 0 ? 1 : -1;
      ell(q.x + nx * side * (roadW * 0.46), q.y + ny * side * (roadW * 0.46), 2.1, 1.5, 'rgba(154, 121, 74, 0.52)');
    }

    for (let i = 0; i < 10; i++) {
      const p = C.samplePath(path, (i / 10) * path.total + 16);
      if (Math.hypot(p.x - 130, p.y - 150) < 22) continue;
      const q = toView(p.x, p.y, flip);
      const ang = p.angle + (flip ? Math.PI : 0);
      cx.save();
      cx.translate(q.x, q.y);
      cx.rotate(ang);
      cx.strokeStyle = 'rgba(84, 62, 30, 0.25)';
      cx.lineWidth = 2.4;
      cx.beginPath(); cx.moveTo(-3.2, -3.6); cx.lineTo(2, 0); cx.lineTo(-3.2, 3.6); cx.stroke();
      cx.strokeStyle = 'rgba(255, 249, 228, 0.78)';
      cx.lineWidth = 1.6;
      cx.beginPath(); cx.moveTo(-3.2, -4); cx.lineTo(2, -0.4); cx.lineTo(-3.2, 3.2); cx.stroke();
      cx.restore();
    }
  }

  function drawGrid(grid, label, ribbonCol, ribbonY, flip, sel) {
    const cw = grid.w / grid.cols, ch = grid.h / grid.rows;
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const wx = grid.x + (c + 0.5) * cw;
        const wy = grid.y + (r + 0.5) * ch;
        const q = toView(wx, wy, flip);
        const pad = 1.8, szW = cw - pad * 2, szH = ch - pad * 2;
        const x0 = q.x - szW / 2, y0 = q.y - szH / 2;
        rr(x0 + 0.7, y0 + 1, szW, szH, 5, 'rgba(64, 96, 36, 0.26)');
        const tg = cx.createLinearGradient(x0, y0, x0 + szW, y0 + szH);
        const bright = (r + c) % 2 === 0;
        tg.addColorStop(0, bright ? '#9fc870' : '#94be66');
        tg.addColorStop(1, bright ? '#82ab55' : '#78a14d');
        rr(x0, y0, szW, szH, 5, tg, 'rgba(72, 108, 40, 0.28)', 0.9);
        cx.strokeStyle = 'rgba(205, 232, 152, 0.34)';
        cx.lineWidth = 1;
        cx.beginPath(); cx.moveTo(x0 + 4, y0 + 1.4); cx.lineTo(x0 + szW - 4, y0 + 1.4); cx.stroke();

        if (sel && sel.col === c && sel.row === r) {
          rr(x0 - 0.5, y0 - 0.5, szW + 1, szH + 1, 5, 'rgba(255, 252, 224, 0.32)', '#1d2a14', 2);
        }
      }
    }
    if (label) {
      cx.save();
      cx.font = '700 11px system-ui,sans-serif';
      const tw = cx.measureText(label).width + 14;
      const bh = 16;
      rr(LW / 2 - tw / 2, ribbonY - bh / 2, tw, bh, bh / 2, ribbonCol, '#261d14', 1.2);
      cx.fillStyle = '#fffaf0';
      cx.textAlign = 'center';
      cx.textBaseline = 'middle';
      cx.fillText(label, LW / 2, ribbonY + 0.5);
      cx.restore();
    }
  }

  // ---------- Башни (реальные спрайты из atlas.webp) ----------
  function drawTower(tw, mapId, s, flip, t) {
    const td = B.TOWERS[tw.type];
    const br = C.getBranchDef(tw.type, tw.branchId);
    const wp = C.cellCenter(mapId, C.towerGrid(tw), tw.col, tw.row);
    const q = toView(wp.x, wp.y, flip);
    const x = q.x, y = q.y;

    // Свечение Скипетра Аганима под пробуждённой башней
    if (tw.awakened) {
      const pulse = 1 + Math.sin((t || 0) * 4.2 + tw.id) * 0.08;
      const by = y + s * 0.08;
      ell(x, by, s * 0.58 * pulse, s * 0.45 * pulse, 'rgba(56, 208, 255, 0.24)', '#5ee7ff', Math.max(1.8, s * 0.06));
      ell(x, by, s * 0.64 * pulse, s * 0.50 * pulse, null, 'rgba(255, 224, 102, 0.72)', Math.max(1.1, s * 0.032));
    }

    // Кольцо уровня / ветки (drawTowerRim)
    if (tw.tier >= 2 || br) {
      const uc = tw.awakened ? '#5ee7ff' : (br ? br.ring : (tw.tier === 3 ? '#f0bd2e' : '#dfe8f0'));
      const rx = s * 0.44, ry = s * 0.34, by = y + s * 0.08;
      ell(x, by, rx, ry, null, 'rgba(26,18,10,0.52)', Math.max(2.6, s * 0.08));
      ell(x, by, rx, ry, uc + '24', uc, Math.max(1.6, s * 0.05));
      if (br) {
        ell(x, by, s * 0.49, s * 0.38, null, uc, Math.max(1.2, s * 0.032));
      }
    }

    // Контактная тень
    ell(x + 1, y + s * 0.14, s * 0.36, s * 0.24, 'rgba(26,20,10,0.36)');

    const sz = s * (tw.awakened ? 1.22 : tw.tier === 3 ? 1.15 : tw.tier === 2 ? 1.07 : 0.98);
    cx.save();
    cx.translate(x, y);
    if (tw.type === 'sniper' || tw.type === 'catapult') {
      const ang = (tw.angle || -Math.PI / 2) + (flip ? Math.PI : 0) + Math.PI / 2;
      if (tw.type === 'sniper') cx.rotate(ang);
      else cx.rotate(Math.max(-0.28, Math.min(0.28, ((ang + Math.PI) % (Math.PI * 2)) - Math.PI)));
    }
    drawSprite(td.sprite, cx, -sz / 2, -sz / 2, sz, sz);
    cx.restore();

    // Значки уровня, ветки и Аганима
    if (br) {
      const gx = x + s * 0.33, gy = y - s * 0.31, gr = Math.max(3.8, s * 0.11);
      poly([[gx, gy - gr], [gx + gr * 0.85, gy], [gx, gy + gr], [gx - gr * 0.85, gy]], tw.awakened ? '#47d9ff' : br.ring, '#182436', 1.1);
      ell(gx - gr * 0.15, gy - gr * 0.2, Math.max(1, gr * 0.24), Math.max(1, gr * 0.2), tw.awakened ? '#e8fbff' : br.hi);
      const totalLv = C.towerPointsUsed ? C.towerPointsUsed(tw) : ((tw.stats[0] || 1) + (tw.stats[1] || 1) + (tw.stats[2] || 1) - 3);
      if (tw.awakened) {
        drawStar(x - s * 0.33, y - s * 0.31, Math.max(6.0, s * 0.19), '#68ebff', '#0b385c', 1.2);
      } else if (totalLv >= B.RULES.MAX_TOWER_POINTS) {
        drawStar(x - s * 0.33, y - s * 0.31, Math.max(5.4, s * 0.16), '#ffe052', '#5c3d06', 1.1);
      } else if (totalLv >= 3) {
        drawStar(x - s * 0.33, y - s * 0.31, Math.max(4.4, s * 0.13), '#fff3a8', '#5c3d06', 0.9);
      }
    } else if (tw.tier >= 2) {
      for (let i = 0; i < tw.tier; i++) {
        ell(x - (tw.tier - 1) * 3.2 + i * 6.4, y + s * 0.36, 2.2, 2.2, tw.tier === 3 ? '#f0bd2e' : '#e6eef2', '#261d14', 0.8);
      }
    }
  }

  // ---------- Живые крипы и уникальные боссы ----------
  function drawGoblinChar(x, y, r, c, dk, lwOut, lwThin, goldVar) {
    ell(x - r * 0.38, y + r * 0.58, r * 0.22, r * 0.25, '#46372a', dk, lwThin);
    ell(x + r * 0.38, y + r * 0.58, r * 0.22, r * 0.25, '#46372a', dk, lwThin);
    poly([[x - r * 0.68, y - r * 0.22], [x - r * 1.45, y - r * 0.78], [x - r * 0.42, y - r * 0.68]], c, dk, lwOut);
    poly([[x + r * 0.68, y - r * 0.22], [x + r * 1.45, y - r * 0.78], [x + r * 0.42, y - r * 0.68]], c, dk, lwOut);
    poly([[x + r * 0.8, y + r * 0.08], [x + r * 1.28, y + r * 0.76], [x + r * 0.66, y + r * 0.52]], goldVar ? '#ffe875' : '#dde5eb', dk, lwThin);
    rr(x + r * 0.62, y + r * 0.04, r * 0.32, r * 0.14, r * 0.04, '#6b4724', dk, lwThin * 0.8);
    ell(x, y, r * 0.82, r * 0.84, c, dk, lwOut);
    ell(x - r * 0.18, y - r * 0.28, r * 0.42, r * 0.26, shade(c, goldVar ? 0.42 : 0.28));
    ell(x - r * 0.28, y + r * 0.08, r * 0.16, r * 0.17, goldVar ? '#fff8d6' : '#ffe852', dk, lwThin * 0.6);
    ell(x + r * 0.28, y + r * 0.08, r * 0.16, r * 0.17, goldVar ? '#fff8d6' : '#ffe852', dk, lwThin * 0.6);
  }

  function renderCreepBody(type, x, y, r, dk, lwOut, lwThin) {
    if (type === 'normal' || type === 'swarm') {
      drawGoblinChar(x, y, r, type === 'swarm' ? '#68b832' : '#59a628', dk, lwOut, lwThin, false);
    } else if (type === 'goblin') {
      drawGoblinChar(x, y, r, '#e6b422', '#5c3d06', lwOut, lwThin, true);
    } else if (type === 'sprinter') {
      const col = '#7c7265';
      for (const [dx, dy] of [[-0.44, -0.45], [0.44, -0.45], [-0.42, 0.42], [0.42, 0.42]]) ell(x + dx * r, y + dy * r, r * 0.18, r * 0.22, '#4a4239', dk, lwThin * 0.8);
      ell(x, y - r * 0.08, r * 0.58, r * 0.92, col, dk, lwOut);
      ell(x - r * 0.12, y - r * 0.34, r * 0.26, r * 0.42, shade(col, 0.24));
      poly([[x - r * 0.5, y + r * 0.46], [x + r * 0.5, y + r * 0.46], [x, y + r * 1.32]], shade(col, 0.18), dk, lwOut);
      ell(x - r * 0.2, y + r * 0.72, r * 0.11, r * 0.11, '#ffc83d');
      ell(x + r * 0.2, y + r * 0.72, r * 0.11, r * 0.11, '#ffc83d');
    } else if (type === 'tank' || type === 'boss_colossus') {
      const isColossus = type === 'boss_colossus';
      const col = isColossus ? '#5d574e' : '#6e665b';
      poly([[x - r * 1.2, y - r * 0.1], [x - r * 0.8, y - r * 0.26], [x - r * 0.72, y + r * 0.34], [x - r * 1.1, y + r * 0.42]], shade(col, -0.06), dk, lwOut);
      poly([[x + r * 1.2, y - r * 0.1], [x + r * 0.8, y - r * 0.26], [x + r * 0.72, y + r * 0.34], [x + r * 1.1, y + r * 0.42]], shade(col, -0.06), dk, lwOut);
      const body = [[x - r * 0.92, y - r * 0.32], [x - r * 0.54, y - r * 0.94], [x + r * 0.54, y - r * 0.92], [x + r * 0.94, y - r * 0.24], [x + r * 0.7, y + r * 0.74], [x - r * 0.68, y + r * 0.74]];
      poly(body, col, dk, lwOut);
      poly([[x - r * 0.54, y - r * 0.94], [x + r * 0.54, y - r * 0.92], [x + r * 0.16, y - r * 0.24], [x - r * 0.68, y - r * 0.22]], isColossus ? '#b3a792' : '#9b9285');
      poly(body, null, dk, lwOut);
      cx.strokeStyle = isColossus ? '#ffd447' : '#ff7b1a'; cx.lineWidth = Math.max(1.2, r * 0.12);
      cx.beginPath(); cx.moveTo(x - r * 0.14, y - r * 0.62); cx.lineTo(x + r * 0.08, y - r * 0.28); cx.lineTo(x - r * 0.1, y + r * 0.06); cx.lineTo(x + r * 0.16, y + r * 0.42); cx.stroke();
      ell(x - r * 0.32, y + r * 0.22, r * 0.14, r * 0.12, isColossus ? '#78d5ff' : '#ff8f1f', dk, lwThin * 0.7);
      ell(x + r * 0.32, y + r * 0.22, r * 0.14, r * 0.12, isColossus ? '#78d5ff' : '#ff8f1f', dk, lwThin * 0.7);
      if (isColossus) {
        poly([[x - r * 0.42, y - r * 0.76], [x - r * 0.26, y - r * 1.16], [x, y - r * 0.88], [x + r * 0.26, y - r * 1.16], [x + r * 0.42, y - r * 0.76]], '#f2c138', dk, lwThin);
      }
    } else if (type === 'shielded') {
      const col = '#4f6f94';
      rr(x - r * 0.78, y - r * 0.72, r * 1.56, r * 1.08, r * 0.28, shade(col, -0.18), dk, lwOut);
      rr(x - r * 0.5, y - r * 0.84, r, r * 0.72, r * 0.22, shade(col, 0.18), dk, lwOut);
      poly([[x - r * 1.12, y - r * 0.18], [x + r * 1.12, y - r * 0.18], [x + r * 1.04, y + r * 0.66], [x, y + r * 0.98], [x - r * 1.04, y + r * 0.66]], '#6b85a3', dk, lwOut);
      poly([[x - r * 0.9, y - r * 0.02], [x + r * 0.9, y - r * 0.02], [x + r * 0.84, y + r * 0.54], [x, y + r * 0.8], [x - r * 0.84, y + r * 0.54]], col, '#c8d6e6', lwThin);
      ell(x, y + r * 0.34, r * 0.2, r * 0.22, '#d9b148', dk, lwThin);
    } else if (type === 'regen') {
      const col = '#2e8564';
      cx.strokeStyle = dk; cx.lineWidth = Math.max(1.8, r * 0.24);
      cx.beginPath(); cx.moveTo(x - r * 0.92, y + r * 0.82); cx.lineTo(x - r * 0.92, y - r * 0.68); cx.stroke();
      ell(x - r * 0.92, y - r * 0.84, r * 0.3, r * 0.3, '#6ef77b', dk, lwThin);
      poly([[x, y - r * 1.08], [x + r * 0.9, y + r * 0.82], [x - r * 0.9, y + r * 0.82]], col, dk, lwOut);
      ell(x, y + r * 0.14, r * 0.4, r * 0.3, '#13261d', dk, lwThin);
      ell(x - r * 0.15, y + r * 0.14, r * 0.09, r * 0.09, '#7eff85');
      ell(x + r * 0.15, y + r * 0.14, r * 0.09, r * 0.09, '#7eff85');
    } else if (type === 'unstoppable') {
      const col = '#c85a26';
      poly([[x + r * 0.96, y + r * 0.14], [x + r * 1.44, y], [x + r * 1.44, y + r * 0.66], [x + r * 0.96, y + r * 0.52]], '#dce3e8', dk, lwThin);
      rr(x - r * 0.78, y - r * 0.68, r * 1.56, r * 1.4, r * 0.34, col, dk, lwOut);
      poly([[x - r * 0.54, y - r * 0.52], [x - r * 1.1, y - r * 1.2], [x - r * 0.22, y - r * 0.68]], '#f5edd6', dk, lwThin);
      poly([[x + r * 0.54, y - r * 0.52], [x + r * 1.1, y - r * 1.2], [x + r * 0.22, y - r * 0.68]], '#f5edd6', dk, lwThin);
      ell(x - r * 0.26, y + r * 0.06, r * 0.13, r * 0.13, '#fff252', dk, lwThin * 0.5);
      ell(x + r * 0.26, y + r * 0.06, r * 0.13, r * 0.13, '#fff252', dk, lwThin * 0.5);
    } else if (type === 'matryoshka' || type === 'boss_brood') {
      const isBrood = type === 'boss_brood';
      const col = isBrood ? '#68218a' : '#7238ba';
      poly([[x, y - r * 1.12], [x + r * 0.96, y + r * 0.84], [x - r * 0.96, y + r * 0.84]], col, dk, lwOut);
      ell(x, y + r * 0.14, r * 0.44, r * 0.34, '#1b0d29', dk, lwThin);
      ell(x - r * 0.16, y + r * 0.14, r * 0.1, r * 0.1, isBrood ? '#8eff75' : '#ff94f0');
      ell(x + r * 0.16, y + r * 0.14, r * 0.1, r * 0.1, isBrood ? '#8eff75' : '#ff94f0');
      ell(x + r, y - r * 0.2, r * 0.24, r * 0.24, isBrood ? '#75ff66' : '#e04cff', dk, lwThin);
      if (isBrood) {
        ell(x - r, y - r * 0.2, r * 0.24, r * 0.24, '#75ff66', dk, lwThin);
        poly([[x - r * 0.36, y - r * 0.82], [x, y - r * 1.28], [x + r * 0.36, y - r * 0.82]], '#f2c138', dk, lwThin);
      }
    } else if (type === 'boss_titan') {
      const col = '#8c1f1b';
      poly([[x - r * 0.62, y - r * 0.58], [x - r * 1.32, y - r * 1.26], [x - r * 0.24, y - r * 0.78]], '#f7e5c1', dk, lwOut);
      poly([[x + r * 0.62, y - r * 0.58], [x + r * 1.32, y - r * 1.26], [x + r * 0.24, y - r * 0.78]], '#f7e5c1', dk, lwOut);
      ell(x, y, r * 0.98, r * 0.92, col, dk, lwOut);
      ell(x - r * 0.18, y - r * 0.24, r * 0.54, r * 0.34, '#c73a28');
      poly([[x - r * 0.45, y - r * 0.68], [x - r * 0.28, y - r * 1.12], [x, y - r * 0.82], [x + r * 0.28, y - r * 1.12], [x + r * 0.45, y - r * 0.68]], '#ffcf40', dk, lwThin);
      ell(x - r * 0.28, y + r * 0.12, r * 0.15, r * 0.14, '#fff066', dk, lwThin * 0.6);
      ell(x + r * 0.28, y + r * 0.12, r * 0.15, r * 0.14, '#fff066', dk, lwThin * 0.6);
      poly([[x - r * 0.36, y + r * 0.44], [x - r * 0.24, y + r * 0.94], [x - r * 0.1, y + r * 0.46]], '#faf3de', dk, lwThin);
      poly([[x + r * 0.36, y + r * 0.44], [x + r * 0.24, y + r * 0.94], [x + r * 0.1, y + r * 0.46]], '#faf3de', dk, lwThin);
    } else if (type === 'boss' || type === 'miniboss') {
      const col = type === 'miniboss' ? '#7a5a26' : '#4c7a38';
      cx.save(); cx.translate(x + r * 0.98, y + r * 0.04); cx.rotate(-0.14);
      rr(-r * 0.13, -r * 0.62, r * 0.26, r * 1.32, r * 0.09, '#573a1e', dk, lwOut);
      ell(0, r * 0.64, r * 0.3, r * 0.36, '#4a3118', dk, lwOut);
      cx.restore();
      ell(x, y, r * 0.94, r * 0.88, col, dk, lwOut);
      ell(x - r * 0.18, y - r * 0.24, r * 0.54, r * 0.34, shade(col, 0.24));
      poly([[x - r * 0.42, y - r * 0.66], [x - r * 0.34, y - r * 1.04], [x - r * 0.12, y - r * 0.76], [x, y - r * 1.12], [x + r * 0.12, y - r * 0.76], [x + r * 0.34, y - r * 1.04], [x + r * 0.42, y - r * 0.66]], '#f2c138', dk, lwThin);
      ell(x - r * 0.26, y + r * 0.14, r * 0.13, r * 0.12, '#ffef70', dk, lwThin * 0.6);
      ell(x + r * 0.26, y + r * 0.14, r * 0.13, r * 0.12, '#ffef70', dk, lwThin * 0.6);
      poly([[x - r * 0.4, y + r * 0.42], [x - r * 0.28, y + r * 0.96], [x - r * 0.12, y + r * 0.44]], '#faf3de', dk, lwThin);
      poly([[x + r * 0.4, y + r * 0.42], [x + r * 0.28, y + r * 0.96], [x + r * 0.12, y + r * 0.44]], '#faf3de', dk, lwThin);
    }
  }

  function getCreepSprite(type) {
    if (CREEP_SPRITES[type]) return CREEP_SPRITES[type];
    const SPR_SCALE = 3;
    const r = type === 'boss_titan' ? 10.2
      : (type === 'boss_colossus' || type === 'boss_brood' || type === 'boss') ? 9.4
      : type === 'miniboss' ? 8.0
      : type === 'swarm' ? 5.2
      : 6.4;
    const sizeL = Math.ceil(r * 3.4);
    const halfL = sizeL / 2;
    const off = document.createElement('canvas');
    off.width = Math.ceil(sizeL * SPR_SCALE);
    off.height = Math.ceil(sizeL * SPR_SCALE);
    const sctx = off.getContext('2d');
    const prevCx = cx;
    try {
      cx = sctx;
      cx.setTransform(SPR_SCALE, 0, 0, SPR_SCALE, 0, 0);
      cx.lineCap = 'round';
      cx.lineJoin = 'round';
      ell(halfL + 0.5, halfL + r * 0.62, r * 0.94, r * 0.36, 'rgba(24,18,10,0.34)');
      renderCreepBody(type, halfL, halfL, r, '#261d14', Math.max(1.1, r * 0.13), Math.max(0.75, r * 0.08));
    } finally {
      cx = prevCx;
    }
    return CREEP_SPRITES[type] = { cv: off, sizeL, halfL, r };
  }

  function drawCreep(c, t, flip) {
    const wx = c.rx != null ? c.rx : c.x;
    const wy = c.ry != null ? c.ry : c.y;
    const q = toView(wx, wy, flip);
    const x = q.x, y = q.y;
    const type = c.type;
    const def = B.CREEPS[type] || B.CREEPS.normal;
    const spr = getCreepSprite(type);
    const r = spr.r;

    if (c.enraged) {
      const rp = 1 + Math.sin(t * 10) * 0.12;
      ell(x, y, r * 1.65 * rp, r * 1.6 * rp, 'rgba(255,56,36,0.28)', '#ff5938', 1.7);
    }
    if (c.slowT > 0 && !def.unslowable) {
      ell(x, y, r * 1.42, r * 1.4, 'rgba(159,216,255,0.28)', 'rgba(191,233,255,0.85)', 1.2);
    }
    if (c.acidT > 0 || c.causticT > 0) {
      ell(x, y, r * 1.38, r * 1.35, 'rgba(140,235,56,0.22)', '#8be838', 1.1);
    }
    if (type === 'unstoppable') {
      ell(x, y, r * 1.4, r * 1.34, 'rgba(255,198,56,0.2)', 'rgba(255,208,72,0.88)', 1.2);
    } else if (def.regenPct > 0 && !(c.burnT > 0 || c.acidT > 0 || c.causticT > 0)) {
      const pr = (t * 0.8 + c.id * 0.17) % 1;
      ell(x, y, r * (1.05 + pr * 0.45), r * (1.0 + pr * 0.4), null, `rgba(120,235,120,${0.55 * (1 - pr)})`, 1.1);
    }

    cx.drawImage(spr.cv, x - spr.halfL, y - spr.halfL, spr.sizeL, spr.sizeL);

    if (type === 'goblin') {
      drawStar(x - r * 0.95, y - r * 0.72, r * 0.35 * (0.7 + 0.3 * Math.sin(t * 7)), '#fff5a8', '#8c5d04', 0.7);
    }
    if (c.shields > 0) {
      const pips = Math.min(6, c.shields);
      for (let i = 0; i < pips; i++) {
        const a = t * 2.6 + i * ((Math.PI * 2) / pips);
        ell(x + Math.cos(a) * r * 1.34, y + Math.sin(a) * r * 1.16, r * 0.2, r * 0.2, '#78c9ff', '#ffffff', 0.7);
      }
    }

    if (c.burnT > 0) {
      ell(x + r * 0.45, y - r * 0.45, r * 0.26, r * 0.34, '#ff7d24');
    }
    if (c.stunT > 0) {
      ell(x, y - r * 1.05, r * 0.22, r * 0.22, '#fff080', '#693c06', 0.9);
    }
    if (c.hitT > 0) {
      ell(x, y, r * 0.9, r * 0.9, 'rgba(255,255,255,0.45)');
    }

    // Полоска HP и щиток брони
    const f = Math.max(0, Math.min(1, c.hp / Math.max(1, c.maxHp)));
    const bw = Math.max(14, r * 2.35), bh = Math.max(2.6, r * 0.28);
    const bx = x - bw / 2, by = y - r * 1.25 - bh - 1.5;
    cx.fillStyle = '#2a0f0b'; cx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    cx.fillStyle = f > 0.5 ? '#6ad35a' : f > 0.25 ? '#f0c23a' : '#ef5a3c'; cx.fillRect(bx, by, bw * f, bh);
    const sx = bx - bh * 1.6, sy = by - bh * 0.35, sh = bh * 1.85;
    poly([[sx, sy], [sx + sh * 0.9, sy], [sx + sh * 0.9, sy + sh * 0.55], [sx + sh * 0.45, sy + sh], [sx, sy + sh * 0.55]], def.armorColor, '#1a120c', 0.9);
  }

  // ---------- Потребление событий из симуляции ----------
  function consumeEvents(g, myPlayer, onSfx) {
    if (!g || !g.events) return;
    for (const ev of g.events) {
      if (ev.id <= seenEvId) continue;
      seenEvId = ev.id;
      if (ev.kind === 'bolt' || ev.kind === 'rock' || ev.kind === 'orb' || ev.kind === 'chain' || ev.kind === 'spike') {
        shots.push({ ...ev, age: 0, life: ev.kind === 'rock' ? 0.38 : ev.kind === 'chain' ? 0.26 : ev.lina ? 0.32 : 0.22 });
        if (onSfx && ev.kind !== 'spike') onSfx('shoot', ev);
      } else if (ev.kind === 'crit') {
        bursts.push({ kind: 'crit', x: ev.x, y: ev.y, r: ev.r || 12, age: 0, life: 0.34 });
        floats.push({ text: 'КРИТ!', x: ev.x, y: ev.y - 11, color: '#ffe44d', age: 0, life: 0.72 });
      } else if (ev.kind === 'enrage') {
        bursts.push({ kind: 'splash', x: ev.x, y: ev.y, r: 34, age: 0, life: 0.6 });
        floats.push({ text: 'ЯРОСТЬ!', x: ev.x, y: ev.y - 14, color: '#ff6448', age: 0, life: 1.0 });
        if (onSfx) onSfx('wave', ev);
      } else if (ev.kind === 'burst') {
        bursts.push({ kind: ev.bkind || 'splash', x: ev.x, y: ev.y, r: ev.r || 18, age: 0, life: 0.42 });
      } else if (ev.kind === 'gold') {
        floats.push({
          text: '+' + ev.v,
          x: ev.x,
          y: ev.y - 8,
          color: ev.owner === myPlayer ? '#ffd34d' : '#c8f0be',
          age: 0,
          life: 0.85,
        });
        if (onSfx) onSfx('kill', ev);
      } else if (ev.kind === 'build' && onSfx) onSfx('build', ev);
      else if ((ev.kind === 'upgrade' || ev.kind === 'branch' || ev.kind === 'stat' || ev.kind === 'relic' || ev.kind === 'awaken') && onSfx) onSfx('upgrade', ev);
      else if (ev.kind === 'sell' && onSfx) onSfx('sell', ev);
      else if (ev.kind === 'wave' && onSfx) onSfx('wave', ev);
      else if (ev.kind === 'victory' && onSfx) onSfx('upgrade', ev);
      else if (ev.kind === 'gameover' && onSfx) onSfx('lose', ev);
    }
    if (shots.length > 45) shots.splice(0, shots.length - 45);
    if (bursts.length > 30) bursts.splice(0, bursts.length - 30);
    if (floats.length > 25) floats.splice(0, floats.length - 25);
  }

  function advanceVfx(dt) {
    for (let i = shots.length - 1; i >= 0; i--) { shots[i].age += dt; if (shots[i].age >= shots[i].life) shots.splice(i, 1); }
    for (let i = bursts.length - 1; i >= 0; i--) { bursts[i].age += dt; if (bursts[i].age >= bursts[i].life) bursts.splice(i, 1); }
    for (let i = floats.length - 1; i >= 0; i--) { floats[i].age += dt; floats[i].y -= dt * 15; if (floats[i].age >= floats[i].life) floats.splice(i, 1); }
  }

  function lightningPts(x0, y0, x1, y1, seed) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const pts = [[x0, y0]];
    for (let i = 1; i < 5; i++) {
      const k = i / 5, off = (hash01(seed * 17.3 + i * 3.1) - 0.5) * 10;
      pts.push([x0 + dx * k + nx * off, y0 + dy * k + ny * off]);
    }
    pts.push([x1, y1]);
    return pts;
  }

  function getTerrainCanvas(g, map, path, flip, W, H, dpr, sx, ox, oy) {
    const key = `${g.mapId}:${flip ? 1 : 0}:${g.mode}:${W}:${H}:${dpr}:${bgReady ? 1 : 0}:${atlasReady ? 1 : 0}`;
    if (terrainCache.cv && terrainCache.key === key) return terrainCache.cv;

    if (!terrainCache.cv) {
      terrainCache.cv = document.createElement('canvas');
      terrainCache.ctx = terrainCache.cv.getContext('2d', { alpha: false }) || terrainCache.cv.getContext('2d');
    }
    const pw = Math.round(W * dpr);
    const ph = Math.round(H * dpr);
    if (terrainCache.cv.width !== pw || terrainCache.cv.height !== ph) {
      terrainCache.cv.width = pw;
      terrainCache.cv.height = ph;
    }

    const prevCx = cx;
    try {
      cx = terrainCache.ctx;
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Лесной фон forest_bg.webp на весь этап
      cx.fillStyle = '#1b2615';
      cx.fillRect(0, 0, W, H);
      if (bgReady) {
        const iw = bgImg.naturalWidth || 420, ih = bgImg.naturalHeight || 460;
        const scBg = Math.max(W / iw, H / ih);
        cx.drawImage(bgImg, (W - iw * scBg) / 2, (H - ih * scBg) / 2, iw * scBg, ih * scBg);
      }

      cx.save();
      cx.translate(ox, oy);
      cx.scale(sx, sx);

      // 2. Зелёный луг-остров
      rr(4, 8, LW - 8, LH - 14, 20, '#4c3e26');
      const gGrad = cx.createLinearGradient(4, 6, LW - 4, LH - 8);
      gGrad.addColorStop(0, '#85b156');
      gGrad.addColorStop(0.5, '#7ba74f');
      gGrad.addColorStop(1, '#6f9845');
      rr(4, 6, LW - 8, LH - 14, 18, gGrad, '#4c6e2f', 2);

      // Травинки и белые цветочки
      drawGrassTuft(15, 92, 22, '#5c8437', 1.1);
      drawGrassTuft(LW - 15, 204, 22, '#5c8437', 1.1);
      drawWildflower(42, 150, 18);
      drawWildflower(LW - 42, 150, 18);
      drawWildflower(44, 44, 16);
      drawWildflower(LW - 44, 256, 16);

      // 3. Песчаная дорога
      drawSandRoad(path, map.roadW, flip);

      // Каменные ворота спавна
      const gatePos = toView(map.spawnPos.x, map.spawnPos.y, flip);
      drawSprite('north_gate', cx, gatePos.x - 42, gatePos.y - 12, 84, 20);

      // 4. Поля игроков (без подсветки selCell — она рисуется поверх динамически)
      const myIdx = flip ? 1 : 0;
      const otherIdx = 1 - myIdx;
      const gMy = map.grids[myIdx];
      const gOther = map.grids[otherIdx];
      const myLabel = g.mode === 'coop' ? 'Ты' : 'Нижнее поле';
      const otherLabel = g.mode === 'coop' ? 'Друг' : 'Верхнее поле';
      const otherColor = g.mode === 'coop' ? '#3d7a36' : '#2e5aa8';
      drawGrid(gOther, otherLabel, otherColor, g.mapId === 'circle' ? 46 : 44, flip, null);
      drawGrid(gMy, myLabel, '#2e5aa8', g.mapId === 'circle' ? 254 : 256, flip, null);

      // Линия стыка для карты «Общий круг»
      if (g.mapId === 'circle') {
        cx.save();
        cx.setLineDash([5, 4]);
        cx.strokeStyle = 'rgba(240, 198, 86, 0.9)';
        cx.lineWidth = 1.6;
        cx.beginPath(); cx.moveTo(46, 150); cx.lineTo(214, 150); cx.stroke();
        cx.restore();
      }

      cx.restore();
    } finally {
      cx = prevCx;
    }

    terrainCache.key = key;
    return terrainCache.cv;
  }

  // ---------- Главный кадр ----------
  function draw(g, state, dt, onSfx) {
    if (!cv || !cx || !g) return;
    consumeEvents(g, state.myPlayer, onSfx);
    advanceVfx(dt);

    if (cssW <= 0 || cssH <= 0) syncCanvasSize();
    const dpr = curDpr;
    const W = cssW || 360;
    const H = cssH || 520;

    // Масштаб игрового мира 260×300 по центру экрана
    const sx = Math.min((W - 8) / LW, (H - 8) / LH);
    const ox = (W - LW * sx) / 2;
    const oy = (H - LH * sx) / 2;
    viewBox = { sx, ox, oy, W, H };

    const map = B.MAPS[g.mapId] || B.MAPS.circle;
    const path = C.getPath(g.mapId);
    const flip = state.myPlayer === 1;
    const myIdx = state.myPlayer;
    const gMy = map.grids[myIdx];

    // 1. Блитим закэшированный фон, луг, дорогу, ворота и сетки одним drawImage
    const tCv = getTerrainCanvas(g, map, path, flip, W, H, dpr, sx, ox, oy);
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.drawImage(tCv, 0, 0);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);

    cx.save();
    cx.translate(ox, oy);
    cx.scale(sx, sx);

    // Динамическая подсветка выбранной клетки
    if (state.selCell) {
      const selGrid = map.grids[state.selCell.gridIdx != null ? state.selCell.gridIdx : myIdx];
      const cw = selGrid.w / selGrid.cols, ch = selGrid.h / selGrid.rows;
      const wx = selGrid.x + (state.selCell.col + 0.5) * cw;
      const wy = selGrid.y + (state.selCell.row + 0.5) * ch;
      const q = toView(wx, wy, flip);
      const pad = 1.8, szW = cw - pad * 2, szH = ch - pad * 2;
      rr(q.x - szW / 2 - 0.5, q.y - szH / 2 - 0.5, szW + 1, szH + 1, 5, 'rgba(255, 252, 224, 0.32)', '#1d2a14', 2);
    }

    // Пульсирующий значок ×2 в центре «Восьмёрки»
    if (g.mapId !== 'circle') {
      const cp = toView(130, 150, flip);
      const kp = 1 + Math.sin(g.time * 3.4) * 0.08;
      ell(cp.x, cp.y, 19 * kp, 19 * kp, 'rgba(240,189,46,0.24)', '#fff3a8', 1.4);
      cx.font = '800 12px system-ui,sans-serif';
      cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillStyle = '#261d14'; cx.fillText('×2', cp.x + 0.8, cp.y + 0.8);
      cx.fillStyle = '#fffaf0'; cx.fillText('×2', cp.x, cp.y);
    }

    // 5. Зоны на дороге (Macropyre, Acid Spray, Black Hole)
    for (const z of g.zones) {
      const q = toView(z.x, z.y, flip);
      const inv = Math.max(0.15, 1 - z.t / z.dur);
      if (z.kind === 'fire') {
        ell(q.x, q.y, z.r * 0.88, z.r * 0.56, `rgba(255,112,32,${0.36 * inv})`, `rgba(255,224,80,${0.6 * inv})`, 1.4);
      } else if (z.kind === 'acid') {
        ell(q.x, q.y, z.r * 0.88, z.r * 0.62, `rgba(140,235,56,${0.30 * inv})`, `rgba(220,255,160,${0.6 * inv})`, 1.4);
      } else if (z.kind === 'vortex') {
        ell(q.x, q.y, z.r * 0.9, z.r * 0.9, `rgba(60,20,100,${0.38 * inv})`, '#c084fc', 1.8);
        ell(q.x, q.y, z.r * 0.34, z.r * 0.34, 'rgba(10,4,18,0.85)', '#e5d4ff', 1.2);
      }
    }

    // 6. Радиус выбранной башни и ауры
    const cellSize = gMy.w / gMy.cols;
    for (const tw of g.towers) {
      if (tw.type === 'aura') {
        const aSpec = C.getAuraSpec(tw, g);
        const wp = C.cellCenter(g.mapId, C.towerGrid(tw), tw.col, tw.row);
        const q = toView(wp.x, wp.y, flip);
        const sel = state.selTowerId === tw.id;
        cx.save();
        cx.beginPath(); cx.arc(q.x, q.y, aSpec.auraR, 0, Math.PI * 2);
        cx.fillStyle = sel ? 'rgba(240,189,46,0.16)' : 'rgba(240,189,46,0.08)';
        cx.fill();
        cx.setLineDash([4, 4]);
        cx.strokeStyle = sel ? '#f4c553' : 'rgba(240,189,46,0.52)';
        cx.lineWidth = sel ? 1.8 : 1.1;
        cx.stroke();
        cx.restore();
      } else if (state.selTowerId === tw.id) {
        const st = C.getTowerStats(tw, g.towers, g.mapId, g);
        const wp = C.cellCenter(g.mapId, C.towerGrid(tw), tw.col, tw.row);
        const q = toView(wp.x, wp.y, flip);
        cx.save();
        cx.beginPath(); cx.arc(q.x, q.y, st.range, 0, Math.PI * 2);
        cx.fillStyle = 'rgba(255,255,255,0.12)'; cx.fill();
        cx.setLineDash([5, 4]);
        cx.strokeStyle = 'rgba(255,250,235,0.82)'; cx.lineWidth = 1.4;
        cx.stroke();
        cx.restore();
      }
    }

    // 7. Крипы (закэшированные спрайты + лёгкие оверлеи)
    for (const c of g.creeps) drawCreep(c, g.time, flip);

    // 8. Вспышки
    for (const b of bursts) {
      const p = b.age / b.life, inv = 1 - p;
      const q = toView(b.x, b.y, flip);
      if (b.kind === 'crit') {
        ell(q.x, q.y, b.r * (0.45 + 0.65 * p), b.r * (0.45 + 0.65 * p), null, `rgba(255,222,74,${inv})`, 2.2);
        cx.save(); cx.globalAlpha = inv;
        drawStar(q.x, q.y, b.r * (0.85 - 0.3 * p), '#ffe96b', '#693c06', 1.1);
        cx.restore();
      } else if (b.kind === 'acid') {
        ell(q.x, q.y, b.r * (0.3 + 0.7 * p), b.r * (0.3 + 0.7 * p), `rgba(140,235,56,${0.36 * inv})`, `rgba(220,255,160,${0.9 * inv})`, 1.6);
      } else if (b.kind === 'ice') {
        ell(q.x, q.y, b.r * (0.3 + 0.7 * p), b.r * (0.3 + 0.7 * p), `rgba(159,216,255,${0.35 * inv})`, `rgba(255,255,255,${0.8 * inv})`, 1.6);
      } else if (b.kind === 'vortex') {
        ell(q.x, q.y, b.r * (0.4 + 0.6 * p), b.r * (0.4 + 0.6 * p), `rgba(192,132,252,${0.35 * inv})`, `rgba(229,212,255,${0.9 * inv})`, 1.8);
      } else {
        ell(q.x, q.y, b.r * (0.3 + 0.7 * p), b.r * (0.3 + 0.7 * p), `rgba(255,132,32,${0.38 * inv})`, `rgba(255,216,96,${0.92 * inv})`, 1.6);
      }
    }

    // 9. Снаряды
    for (const s of shots) {
      const p = Math.min(1, s.age / s.life), inv = 1 - p;
      if (s.kind === 'bolt') {
        const a = toView(s.x1, s.y1, flip), b = toView(s.x2, s.y2, flip);
        cx.strokeStyle = s.lina ? `rgba(255,104,24,${inv})` : s.crit ? `rgba(92,50,6,${0.7 * inv})` : `rgba(38,28,16,${0.52 * inv})`;
        cx.lineWidth = s.lina ? 5.2 : s.crit ? 4.2 : 3.0;
        cx.beginPath(); cx.moveTo(a.x, a.y); cx.lineTo(b.x, b.y); cx.stroke();
        cx.strokeStyle = s.lina ? `rgba(255,244,160,${inv})` : s.crit ? `rgba(255,228,77,${inv})` : `rgba(255,249,230,${inv})`;
        cx.lineWidth = s.lina ? 2.6 : s.crit ? 2.2 : 1.6;
        cx.stroke();
      } else if (s.kind === 'rock') {
        const a = toView(s.x1, s.y1, flip), b = toView(s.x2, s.y2, flip);
        const arc = Math.sin(Math.PI * p);
        const bx = a.x + (b.x - a.x) * p, by = a.y + (b.y - a.y) * p, elev = arc * 16;
        ell(bx, by + 2, 3.2, 2, `rgba(0,0,0,${0.28 - 0.1 * arc})`);
        ell(bx, by - elev, 4.2, 4.2, s.br === 'acidspray' ? '#8be838' : '#ff6d1a', '#4a1608', 1.1);
      } else if (s.kind === 'orb') {
        const a = toView(s.x1, s.y1, flip), b = toView(s.x2, s.y2, flip);
        const bx = a.x + (b.x - a.x) * p, by = a.y + (b.y - a.y) * p;
        ell(bx, by, 4.2, 4.2, s.col || '#a78bfa', '#261d14', 0.9);
      } else if (s.kind === 'spike') {
        const a = toView(s.x1, s.y1, flip), b = toView(s.x2, s.y2, flip);
        cx.strokeStyle = `rgba(240,189,46,${inv})`;
        cx.lineWidth = 4.2 * inv + 1;
        cx.beginPath(); cx.moveTo(a.x, a.y); cx.lineTo(b.x, b.y); cx.stroke();
        ell(b.x, b.y, (s.r || 24) * 0.45 * (0.4 + 0.6 * p), (s.r || 24) * 0.45 * (0.4 + 0.6 * p), `rgba(240,189,46,${0.28 * inv})`, `rgba(255,243,168,${inv})`, 1.4);
      } else if (s.kind === 'chain' && s.pts && s.pts.length >= 2) {
        for (let i = 0; i < s.pts.length - 1; i++) {
          const a = toView(s.pts[i].x, s.pts[i].y, flip);
          const b = toView(s.pts[i + 1].x, s.pts[i + 1].y, flip);
          const seg = lightningPts(a.x, a.y, b.x, b.y, i + p * 3);
          const line = (col, lw) => {
            cx.strokeStyle = col; cx.lineWidth = lw;
            cx.beginPath(); seg.forEach(([px, py], k) => k ? cx.lineTo(px, py) : cx.moveTo(px, py)); cx.stroke();
          };
          line(`rgba(16,44,86,${0.6 * inv})`, 4.6 * inv + 1);
          line(`rgba(82,222,255,${0.92 * inv})`, 2.5 * inv + 0.8);
          line(`rgba(255,255,255,${inv})`, 1.1);
        }
      }
    }

    // 10. Башни (настоящие спрайты)
    const towerSz = Math.min(31, cellSize * 0.84);
    for (const tw of g.towers) {
      drawTower(tw, g.mapId, towerSz, flip, g.time);
    }

    // 11. Всплывающие +золото / КРИТ!
    for (const f of floats) {
      const q = toView(f.x, f.y, flip);
      const inv = Math.max(0, 1 - f.age / f.life);
      cx.save();
      cx.globalAlpha = inv;
      cx.font = '800 12px system-ui,sans-serif';
      cx.textAlign = 'center';
      cx.fillStyle = '#4a3000'; cx.fillText(f.text, q.x + 1, q.y + 1);
      cx.fillStyle = f.color; cx.fillText(f.text, q.x, q.y);
      cx.restore();
    }

    cx.restore();
  }

  return { init, clearVfx, towerThumb, spellThumb, isAtlasReady: () => atlasReady, isSpellReady: () => spellReady, screenToCell, draw };
})();
