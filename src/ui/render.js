// Отрисовка поля, башен, врагов, Короля и иконок на canvas.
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
  const fmt = n => Math.floor(n + 1e-6);

  const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  let cv = null, cx = null, getState = () => ({ g: null, view: 'mine', sel: null });
  const ICONS = {};

  function init(canvas, stateFn) {
    cv = canvas;
    cx = cv.getContext('2d');
    if (typeof stateFn === 'function') getState = stateFn;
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

  // ------------------------------------------------------------ рисование
  function poly(pts, fill, stroke, lw) { cx.beginPath(); pts.forEach((p, i) => i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1])); cx.closePath(); if (fill) { cx.fillStyle = fill; cx.fill(); } if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); } }
  function rr(x, y, w, h, r, fill, stroke, lw) { cx.beginPath(); cx.roundRect(x, y, w, h, r); if (fill) { cx.fillStyle = fill; cx.fill(); } if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); } }
  function ell(x, y, rx, ry, fill, stroke, lw) { cx.beginPath(); cx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); if (fill) { cx.fillStyle = fill; cx.fill(); } if (stroke) { cx.strokeStyle = stroke; cx.lineWidth = lw || 1; cx.stroke(); } }
  function shade(hex, f) { const n = parseInt(hex.slice(1), 16); let r = n >> 16, gg = (n >> 8) & 255, b = n & 255; const m = v => Math.max(0, Math.min(255, Math.round(f > 0 ? v + (255 - v) * f : v * (1 + f)))); return `rgb(${m(r)},${m(gg)},${m(b)})`; }

  function drawShop(R, sh, live, ico, rm) {
    const br = sh.up ? sh.up[0] : null, lv = C.level(sh.up);
    const { x, y } = cellXY(R, sh.col, sh.side, sh.row), s = R.cs, col = SC[sh.type], r = s * 0.42;
    const oct = (rad, rot) => Array.from({ length: 8 }, (_, i) => [x + rad * Math.cos(i * Math.PI / 4 + rot), y + rad * Math.sin(i * Math.PI / 4 + rot)]);
    if (sh.type === 'banner') { // знамя: древко с полотнищем и мягкий круг ауры
      const st = C.stats(sh.type, sh.up);
      if (!ico) {
        cx.beginPath(); cx.arc(x, y, st.aura.r * s, 0, Math.PI * 2); cx.fillStyle = '#f0bd2e14'; cx.fill();
        cx.setLineDash([s * 0.1, s * 0.12]); cx.strokeStyle = '#f0bd2e66'; cx.lineWidth = 1.5; cx.stroke(); cx.setLineDash([]);
      }
      poly(oct(r * 0.55, Math.PI / 8).map(p => [p[0] + s * 0.04, p[1] + s * 0.06]), '#00000033');
      poly(oct(r * 0.55, Math.PI / 8), '#c4bcab', '#6a6253', Math.max(1, s * 0.03));
      const wave = rm ? 0 : Math.sin(performance.now() / 260 + sh.col) * s * 0.04;
      cx.strokeStyle = '#4a3a1a'; cx.lineWidth = Math.max(2, s * 0.06); cx.beginPath(); cx.moveTo(x - s * 0.1, y + s * 0.18); cx.lineTo(x - s * 0.1, y - s * 0.42); cx.stroke();
      const fc = br === 'a' ? '#c8352a' : br === 'b' ? '#2e7fc4' : col;
      poly([[x - s * 0.08, y - s * 0.4], [x + s * 0.36, y - s * 0.33 + wave], [x + s * 0.3, y - s * 0.12 + wave], [x - s * 0.08, y - s * 0.06]], fc, shade(fc, -0.4), 1.5);
      poly([[x + s * 0.11, y - s * 0.3 + wave / 2], [x + s * 0.17, y - s * 0.22 + wave / 2], [x + s * 0.11, y - s * 0.14 + wave / 2], [x + s * 0.05, y - s * 0.22 + wave / 2]], '#fff3c4');
      return;
    }
    // тень, каменное основание, зубцы
    poly(oct(r, Math.PI / 8).map(p => [p[0] + s * 0.05, p[1] + s * 0.07]), '#00000033');
    poly(oct(r, Math.PI / 8), '#c4bcab', '#6a6253', Math.max(1, s * 0.035));
    poly(oct(r * 0.86, Math.PI / 8), '#a9a08e');
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, px = x + r * 0.93 * Math.cos(a), py = y + r * 0.93 * Math.sin(a); cx.fillStyle = '#ddd5c4'; cx.fillRect(px - s * 0.045, py - s * 0.045, s * 0.09, s * 0.09); }
    // граненая крыша цвета башни
    const roof = oct(r * 0.68, 0);
    for (let i = 0; i < 8; i++) poly([[x, y], roof[i], roof[(i + 1) % 8]], i % 2 ? shade(col, -0.18) : i % 4 === 0 ? shade(col, 0.18) : col);
    const k = s * 0.12;
    cx.save(); cx.translate(x, y); cx.lineCap = 'round'; cx.lineJoin = 'round';
    const lw = Math.max(1.5, s * 0.045), light = '#fff6dc';
    if (sh.type === 'crossbow') { // арбалет: лук на станине и тяжёлый болт
      cx.strokeStyle = '#3a2a1a'; cx.lineWidth = lw * 1.6; cx.beginPath(); cx.moveTo(0, k * 1.2); cx.lineTo(0, -k * 0.9); cx.stroke();
      cx.strokeStyle = light; cx.lineWidth = lw * 1.2; cx.beginPath(); cx.arc(0, k * 0.35, k * 1.15, Math.PI * 1.12, Math.PI * 1.88); cx.stroke();
      cx.strokeStyle = '#cfd6db'; cx.lineWidth = lw; cx.beginPath(); cx.moveTo(0, k * 0.9); cx.lineTo(0, -k * 1.3); cx.stroke();
      poly([[0, -k * 1.5], [-k * 0.38, -k * 0.95], [k * 0.38, -k * 0.95]], '#cfd6db', '#4a555c', 1); }
    if (sh.type === 'frost') { // снежинка
      cx.strokeStyle = '#ffffff'; cx.lineWidth = lw;
      for (let a = 0; a < 6; a++) { const an = a * Math.PI / 3, ex = Math.cos(an) * k * 1.1, ey = Math.sin(an) * k * 1.1;
        cx.beginPath(); cx.moveTo(0, 0); cx.lineTo(ex, ey); cx.stroke();
        cx.beginPath(); cx.moveTo(ex * 0.6, ey * 0.6); cx.lineTo(ex * 0.6 + Math.cos(an + 0.8) * k * 0.35, ey * 0.6 + Math.sin(an + 0.8) * k * 0.35); cx.stroke();
        cx.beginPath(); cx.moveTo(ex * 0.6, ey * 0.6); cx.lineTo(ex * 0.6 + Math.cos(an - 0.8) * k * 0.35, ey * 0.6 + Math.sin(an - 0.8) * k * 0.35); cx.stroke(); }
      if (br === 'b') { cx.beginPath(); cx.arc(0, 0, k * 1.3, 0, Math.PI * 2); cx.strokeStyle = '#dff4ff99'; cx.stroke(); } }
    if (sh.type === 'catapult') { cx.strokeStyle = '#6b4a24'; cx.lineWidth = lw * 1.4; cx.beginPath(); cx.moveTo(-k * 0.9, k * 0.7); cx.lineTo(k * 0.6, -k * 0.7); cx.stroke(); cx.beginPath(); cx.arc(k * 0.7, -k * 0.8, k * 0.45, 0, Math.PI * 2); cx.fillStyle = br === 'a' ? '#ff8a2a' : '#4a4a4a'; cx.fill(); }
    if (sh.type === 'stone') { poly([[-k, k * 0.2], [-k * 0.5, -k * 0.8], [k * 0.4, -k * 0.95], [k * 1.0, -k * 0.1], [k * 0.6, k * 0.8], [-k * 0.5, k * 0.85]], '#8d8678', '#3f3a33', 1.2); poly([[-k * 0.5, -k * 0.8], [k * 0.4, -k * 0.95], [k * 0.1, -k * 0.1]], '#b0a898'); }
    if (sh.type === 'mage') { const gr = cx.createRadialGradient(0, 0, 0, 0, 0, k * 1.1); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.45, br === 'a' ? '#ffc38a' : br === 'b' ? '#bfe0ff' : '#d6b8ff'); gr.addColorStop(1, '#d6b8ff00'); cx.fillStyle = gr; cx.beginPath(); cx.arc(0, 0, k * 1.1, 0, Math.PI * 2); cx.fill(); }
    cx.restore();
    if (sh.up) { // улучшена: кольцо и флажок цвета ветки; на 3 уровне двойное кольцо и звезда
      const uc = br === 'a' ? '#f0bd2e' : '#5ad1ff';
      poly(oct(r + s * 0.05, Math.PI / 8), null, uc, Math.max(2, s * 0.06));
      if (lv === 3) {
        poly(oct(r + s * 0.13, Math.PI / 8), null, uc, Math.max(1.5, s * 0.035));
        const sx = x - r * 0.75, sy = y - r * 0.8, sr = s * 0.14;
        poly(Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, rr2 = i % 2 ? sr * 0.45 : sr; return [sx + rr2 * Math.cos(a), sy + rr2 * Math.sin(a)]; }), '#fff3a8', '#8a6a10', 1.2);
      }
      cx.strokeStyle = '#4a3a1a'; cx.lineWidth = 1.5; cx.beginPath(); cx.moveTo(x + r * 0.7, y - r * 0.2); cx.lineTo(x + r * 0.7, y - r * 1.05); cx.stroke();
      poly([[x + r * 0.7, y - r * 1.05], [x + r * 1.15, y - r * 0.9], [x + r * 0.7, y - r * 0.75]], uc);
    }
  }

  function drawStreet(R, now, state, rm) {
    const { g, sel } = state;
    const s = R.cs, si = R.si, side = g.sides[si], W = s * 5, mine = si === 0;
    // трава
    rr(R.ox - s * 0.12, R.oy - s * 0.05, W + s * 0.24, s * (R.units + 0.05), s * 0.25, '#6f9a4a');
    cx.fillStyle = '#5f8a3e';
    for (let i = 0; i < 26; i++) { const px = R.ox + ((i * 37) % 50) / 10 * s, py = R.oy + ((i * 53) % 121) / 10 * s; cx.beginPath(); cx.arc(px, py, s * 0.06, 0, Math.PI * 2); cx.fill(); }
    // вход
    const ec = SIDEC[si];
    rr(R.ox + s * 1.55, R.oy + s * 0.08, s * 1.9, s * 0.62, s * 0.3, ec);
    cx.fillStyle = '#fff'; cx.font = `700 ${Math.max(10, s * 0.3)}px Rubik`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
    if (!R.hor) T(R, mine ? 'Ваше поле' : 'Соперник', R.ox + s * 2.5, R.oy + s * 0.4);
    else poly([[R.ox + s * 2.25, R.oy + s * 0.25], [R.ox + s * 2.75, R.oy + s * 0.25], [R.ox + s * 2.5, R.oy + s * 0.6]], '#fff');
    // клетки и дорога
    for (let c = 0; c < 10; c++) for (let k = 0; k < 5; k++) {
      const x = R.ox + k * s, y = R.top + c * s;
      if (k === 2) { cx.fillStyle = (c % 2) ? '#c9a46c' : '#d2ae76'; cx.fillRect(x, y, s, s); continue; }
      const near = k === 1 || k === 3;
      rr(x + s * 0.06, y + s * 0.06, s * 0.88, s * 0.88, s * 0.1, near ? '#a3c776' : '#94ba68', '#7da558', 1);
    }
    cx.strokeStyle = '#ffffff80'; cx.lineWidth = Math.max(1.5, s * 0.06); cx.lineCap = 'round';
    for (let c = 1; c < 10; c += 2) { const x = R.ox + s * 2.5, y = R.top + c * s; cx.beginPath(); cx.moveTo(x - s * 0.16, y - s * 0.08); cx.lineTo(x, y + s * 0.1); cx.lineTo(x + s * 0.16, y - s * 0.08); cx.stroke(); }
    // выделенная клетка и дальность выбранной башни
    if (mine && sel && g.phase === 'morning') {
      const p = cellXY(R, sel.col, sel.side, sel.row);
      rr(p.x - s * 0.47, p.y - s * 0.47, s * 0.94, s * 0.94, s * 0.1, '#ffffff55', '#1d2a14', Math.max(2, s * 0.06));
    }
    const selShop = mine && sel && g.phase === 'morning' ? C.shopAt(side, sel.col, sel.side, sel.row) : null;
    if (selShop && C.stats(selShop.type, selShop.up).range > 0) {
      const p = cellXY(R, selShop.col, selShop.side, selShop.row), st = C.stats(selShop.type, selShop.up);
      cx.save(); cx.beginPath(); cx.rect(R.ox, R.top, W, s * 10); cx.clip();
      cx.beginPath(); cx.arc(p.x, p.y, st.range * s, 0, Math.PI * 2); cx.fillStyle = '#ffffff30'; cx.fill();
      cx.setLineDash([s * 0.12, s * 0.1]); cx.strokeStyle = '#fff'; cx.lineWidth = 2; cx.stroke(); cx.restore();
    }
    const live = g.phase === 'day' && side.street;
    for (const sh of side.shops) drawShop(R, sh, live, false, rm);
    drawCouncil(R, side, si, g);
    if (!live) return;
    const st = side.street;
    for (const b of st.active) drawBuyer(R, b, now, false, rm);
    // выстрелы: у каждого типа атаки свой
    cx.lineCap = 'round';
    for (const s2 of st.shops) {
      const tg = s2.targets.filter(b => b.state === 'walking');
      if (!tg.length) continue;
      const p = cellXY(R, s2.ref.col, s2.ref.side, s2.ref.row), t = s2.type, S = s2.st;
      if (S.aoe) { // волна удара по площади: молот — каменная, снежная башня — ледяная
        const rg = s2.range;
        if (rm) {
          cx.beginPath(); cx.arc(p.x, p.y, rg * s, 0, Math.PI * 2);
          cx.strokeStyle = t === 'frost' ? 'rgba(200,235,255,0.45)' : 'rgba(120,80,40,0.45)';
          cx.lineWidth = Math.max(2, s * (t === 'frost' ? 0.06 : 0.09)); cx.stroke();
        } else {
          const pulse = (now / (t === 'frost' ? 900 : 450)) % 1;
          cx.beginPath(); cx.arc(p.x, p.y, rg * s * pulse, 0, Math.PI * 2);
          cx.strokeStyle = t === 'frost' ? `rgba(200,235,255,${0.8 * (1 - pulse)})` : `rgba(120,80,40,${0.85 * (1 - pulse)})`;
          cx.lineWidth = Math.max(3, s * (t === 'frost' ? 0.08 : 0.13)); cx.stroke();
          if (s2.kbAt != null && st.t - s2.kbAt < 0.4) { const kk = (st.t - s2.kbAt) / 0.4; cx.beginPath(); cx.arc(p.x, p.y, rg * s * (0.6 + 0.5 * kk), 0, Math.PI * 2); cx.strokeStyle = `rgba(255,230,120,${1 - kk})`; cx.lineWidth = Math.max(4, s * 0.18); cx.stroke(); }
        }
        continue;
      }
      let from = p;
      tg.forEach((b, i) => {
        const q = buyerXY(R, b);
        if (t === 'crossbow') { cx.setLineDash([s * 0.3, s * 0.25]); cx.lineDashOffset = rm ? 0 : -now * 0.08; cx.strokeStyle = '#e8e2d0'; cx.lineWidth = Math.max(2.5, s * 0.09); }
        if (t === 'frost') { cx.setLineDash([]); cx.strokeStyle = '#bfe9ff88'; cx.lineWidth = Math.max(3, s * 0.1); cx.beginPath(); cx.moveTo(from.x, from.y); cx.lineTo(q.x, q.y); cx.stroke(); cx.strokeStyle = '#ffffff'; cx.lineWidth = Math.max(1, s * 0.03); }
        if (t === 'catapult') { cx.setLineDash([s * 0.08, s * 0.34]); cx.lineDashOffset = rm ? 0 : -now * 0.04; cx.strokeStyle = (s2.ref.up || '')[0] === 'a' ? '#ff7a1a' : '#1f1f1f'; cx.lineWidth = Math.max(2.5, s * 0.09); }
        if (t === 'stone') { cx.setLineDash([s * 0.18, s * 0.2]); cx.lineDashOffset = rm ? 0 : -now * 0.05; cx.strokeStyle = '#6b5a44'; cx.lineWidth = Math.max(3, s * 0.1); }
        if (t === 'mage') {
          cx.setLineDash([]);
          const br = (s2.ref.up || '')[0];
          const c1 = br === 'a' ? '#ffb36666' : br === 'b' ? '#8fd8ff66' : '#b48cff66';
          cx.strokeStyle = c1; cx.lineWidth = Math.max(4, s * 0.14); cx.beginPath(); cx.moveTo(from.x, from.y); cx.lineTo(q.x, q.y); cx.stroke();
          cx.strokeStyle = '#efe4ff'; cx.lineWidth = Math.max(1.5, s * 0.04);
        }
        cx.beginPath(); cx.moveTo(from.x, from.y); cx.lineTo(q.x, q.y); cx.stroke(); cx.setLineDash([]);
        if (S.line && i === 0) { const ex = { x: q.x, y: q.y - S.line.len * s }; cx.strokeStyle = '#e8e2d0aa'; cx.lineWidth = Math.max(2, s * 0.06); cx.setLineDash([]); cx.beginPath(); cx.moveTo(q.x, q.y); cx.lineTo(ex.x, ex.y); cx.stroke(); }
        if (S.splash && i === 0) {
          const pulse = rm ? 0.85 : 0.6 + 0.4 * Math.sin(now / 90);
          cx.beginPath(); cx.arc(q.x, q.y, S.splash.r * s * pulse, 0, Math.PI * 2); cx.strokeStyle = '#ff9a3c99'; cx.lineWidth = 2; cx.stroke();
        }
        if (S.chain) from = q;
      });
    }
    // эффекты: монеты, гибель врага, прорыв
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
    const { x, y } = buyerXY(R, b), s = R.cs, t = b.type, r = s * SIZE[t], c = BC[t], dk = shade(c, -0.45);
    const ph = b.x * 9 + b.id, sw = rm ? 0 : Math.sin(ph), bob = rm ? 0 : Math.abs(Math.cos(ph)) * r * 0.08;
    cx.save(); cx.lineCap = 'round'; cx.lineJoin = 'round';
    ell(x + s * 0.03, y + r * 0.6, r * 1.0, r * 0.45, '#00000035');
    if (b.slow < 1 && !B.buyers[t].unslowable) ell(x, y, r * 1.45, r * 1.45, '#9fd8ff40', '#bfe9ffaa', 1.5);
    const leg = (dx, k) => ell(x + dx, y + r * 0.55 + sw * r * 0.35 * k, r * 0.2, r * 0.28, dk);
    const Y = y - bob;
    if (t === 'goblin') {
      leg(-r * 0.4, 1); leg(r * 0.4, -1);
      poly([[x - r * 0.75, Y - r * 0.35], [x - r * 1.55, Y - r * 0.95], [x - r * 0.45, Y - r * 0.75]], shade(c, 0.15), dk, 1);
      poly([[x + r * 0.75, Y - r * 0.35], [x + r * 1.55, Y - r * 0.95], [x + r * 0.45, Y - r * 0.75]], shade(c, 0.15), dk, 1);
      ell(x, Y, r * 0.85, r * 0.9, c, dk, 1.5);
      ell(x - r * 0.3, Y + r * 0.05, r * 0.14, r * 0.16, '#ffe66b'); ell(x + r * 0.3, Y + r * 0.05, r * 0.14, r * 0.16, '#ffe66b');
      cx.strokeStyle = '#cfd6db'; cx.lineWidth = Math.max(1.5, r * 0.18); cx.beginPath(); cx.moveTo(x + r * 0.8, Y + r * 0.2); cx.lineTo(x + r * 1.15, Y + r * 0.9 + sw * r * 0.2); cx.stroke();
    } else if (t === 'wolf') {
      const wag = rm ? 0 : Math.sin(now / 90 + b.id) * r * 0.35;
      cx.strokeStyle = shade(c, -0.2); cx.lineWidth = r * 0.35; cx.beginPath(); cx.moveTo(x, Y - r * 0.9); cx.quadraticCurveTo(x + wag, Y - r * 1.4, x + wag * 1.3, Y - r * 1.7); cx.stroke();
      for (const [dx, dy, k] of [[-0.45, -0.5, 1], [0.45, -0.5, -1], [-0.45, 0.4, -1], [0.45, 0.4, 1]]) ell(x + dx * r, Y + dy * r + sw * r * 0.3 * k, r * 0.17, r * 0.24, dk);
      ell(x, Y - r * 0.1, r * 0.62, r * 1.0, c, dk, 1.5);
      poly([[x - r * 0.5, Y + r * 0.5], [x + r * 0.5, Y + r * 0.5], [x, Y + r * 1.35]], shade(c, 0.12), dk, 1.2);
      poly([[x - r * 0.45, Y + r * 0.55], [x - r * 0.6, Y + r * 0.15], [x - r * 0.15, Y + r * 0.45]], dk);
      poly([[x + r * 0.45, Y + r * 0.55], [x + r * 0.6, Y + r * 0.15], [x + r * 0.15, Y + r * 0.45]], dk);
      ell(x - r * 0.18, Y + r * 0.8, r * 0.09, r * 0.09, '#ffd84a'); ell(x + r * 0.18, Y + r * 0.8, r * 0.09, r * 0.09, '#ffd84a');
    } else if (t === 'berserk') {
      const rage = b.left < b.desire * 0.5;
      if (rage) ell(x, Y, r * 1.5, r * 1.5, '#ff3a2a33');
      leg(-r * 0.4, 1); leg(r * 0.4, -1);
      rr(x - r * 0.8, Y - r * 0.75, r * 1.6, r * 1.5, r * 0.35, rage ? '#c23a22' : c, dk, 1.5);
      poly([[x - r * 0.55, Y - r * 0.6], [x - r * 1.1, Y - r * 1.25], [x - r * 0.3, Y - r * 0.8]], '#efe3c8', '#5a4a3a', 1);
      poly([[x + r * 0.55, Y - r * 0.6], [x + r * 1.1, Y - r * 1.25], [x + r * 0.3, Y - r * 0.8]], '#efe3c8', '#5a4a3a', 1);
      ell(x - r * 0.28, Y, r * 0.12, r * 0.12, rage ? '#fff04a' : '#ffffff'); ell(x + r * 0.28, Y, r * 0.12, r * 0.12, rage ? '#fff04a' : '#ffffff');
      const ax = x + r * 0.95, ay = Y + sw * r * 0.3;
      cx.strokeStyle = '#6b4a24'; cx.lineWidth = Math.max(1.5, r * 0.16); cx.beginPath(); cx.moveTo(ax, ay - r * 0.7); cx.lineTo(ax, ay + r * 0.7); cx.stroke();
      poly([[ax, ay + r * 0.6], [ax + r * 0.55, ay + r * 0.35], [ax + r * 0.55, ay + r * 0.95]], '#cfd6db', '#4a555c', 1);
    } else if (t === 'shaman') {
      if (!ico) {
        const pr = rm ? 0.6 : (now / 900 + b.id * 0.13) % 1;
        ell(x, Y, B.buyers.shaman.heal.r * s * (0.5 + 0.5 * pr), B.buyers.shaman.heal.r * s * (0.5 + 0.5 * pr), null, `rgba(120,230,120,${rm ? 0.3 : 0.5 * (1 - pr)})`, 2);
      }
      poly([[x, Y - r * 1.0], [x + r * 0.95, Y + r * 0.85], [x - r * 0.95, Y + r * 0.85]], c, dk, 1.5);
      ell(x, Y - r * 0.15, r * 0.42, r * 0.42, '#e8d6b0', dk, 1);
      cx.fillStyle = '#2a1a10'; cx.fillRect(x - r * 0.25, Y - r * 0.2, r * 0.5, r * 0.1);
      cx.strokeStyle = '#6b4a24'; cx.lineWidth = Math.max(1.5, r * 0.15); cx.beginPath(); cx.moveTo(x - r * 1.0, Y + r * 0.9); cx.lineTo(x - r * 1.0, Y - r * 0.9); cx.stroke();
      ell(x - r * 1.0, Y - r * 1.0, r * 0.28, r * 0.28, '#7cf07c', '#2f7a2f', 1);
    } else if (t === 'knight') {
      leg(-r * 0.38, 1); leg(r * 0.38, -1);
      rr(x - r * 0.8, Y - r * 0.8, r * 1.6, r * 1.6, r * 0.3, '#a8b0ba', '#4a525c', 1.5);
      rr(x - r * 0.55, Y - r * 0.6, r * 1.1, r * 0.95, r * 0.25, '#c9d0d8', '#4a525c', 1);
      cx.fillStyle = '#1f2328'; cx.fillRect(x - r * 0.42, Y - r * 0.1, r * 0.84, r * 0.14);
      const sx = x - r * 0.95;
      poly([[sx - r * 0.35, Y - r * 0.2], [sx + r * 0.35, Y - r * 0.2], [sx + r * 0.3, Y + r * 0.5], [sx, Y + r * 0.85], [sx - r * 0.3, Y + r * 0.5]], c, dk, 1.2);
    } else if (t === 'warlock') {
      const orb = rm ? b.id : now / 300 + b.id;
      poly([[x, Y - r * 1.15], [x + r * 0.95, Y + r * 0.9], [x - r * 0.95, Y + r * 0.9]], c, dk, 1.5);
      poly([[x, Y - r * 1.15], [x + r * 0.95, Y + r * 0.9], [x, Y + r * 0.9]], shade(c, -0.15));
      ell(x, Y + r * 0.05, r * 0.45, r * 0.4, '#1a0f24');
      ell(x - r * 0.17, Y + r * 0.05, r * 0.09, r * 0.09, '#e8b6ff'); ell(x + r * 0.17, Y + r * 0.05, r * 0.09, r * 0.09, '#e8b6ff');
      const ox = x + Math.cos(orb) * r * 1.2, oy = Y + Math.sin(orb) * r * 0.6;
      const gr = cx.createRadialGradient(ox, oy, 0, ox, oy, r * 0.45); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.5, '#c58cff'); gr.addColorStop(1, '#c58cff00');
      cx.fillStyle = gr; cx.beginPath(); cx.arc(ox, oy, r * 0.45, 0, Math.PI * 2); cx.fill();
    } else if (t === 'ghost') {
      const fl = rm ? 0 : Math.sin(now / 200 + b.id) * r * 0.15;
      cx.globalAlpha = 0.8;
      cx.beginPath(); cx.moveTo(x - r * 0.85, Y + r * 0.3 + fl);
      cx.arc(x, Y + r * 0.3 + fl, r * 0.85, Math.PI, 0, true);
      for (let i = 0; i <= 4; i++) { const xx = x + r * 0.85 - i * r * 0.425; cx.lineTo(xx, Y - r * 0.6 + fl - ((i % 2) ? r * 0.55 : 0) + (rm ? 0 : Math.sin(now / 150 + i) * r * 0.1)); }
      cx.closePath(); cx.fillStyle = '#dff4ff'; cx.fill(); cx.strokeStyle = '#7fb3d6'; cx.lineWidth = 1.2; cx.stroke();
      cx.globalAlpha = 1;
      ell(x - r * 0.3, Y + r * 0.45 + fl, r * 0.14, r * 0.2, '#2a3d55'); ell(x + r * 0.3, Y + r * 0.45 + fl, r * 0.14, r * 0.2, '#2a3d55');
    } else if (t === 'golem') {
      leg(-r * 0.45, 1); leg(r * 0.45, -1);
      poly([[x - r * 0.9, Y - r * 0.3], [x - r * 0.5, Y - r * 0.95], [x + r * 0.45, Y - r * 0.9], [x + r * 0.95, Y - r * 0.2], [x + r * 0.7, Y + r * 0.7], [x - r * 0.6, Y + r * 0.75]], c, '#2e2a25', 1.5);
      poly([[x - r * 0.5, Y - r * 0.95], [x + r * 0.45, Y - r * 0.9], [x, Y - r * 0.2]], shade(c, 0.2));
      poly([[x + r * 0.95, Y - r * 0.2], [x + r * 0.7, Y + r * 0.7], [x + r * 0.2, Y + r * 0.1]], shade(c, -0.25));
      ell(x - r * 1.05, Y + r * 0.15 + sw * r * 0.15, r * 0.32, r * 0.3, shade(c, -0.1), '#2e2a25', 1); ell(x + r * 1.05, Y + r * 0.15 - sw * r * 0.15, r * 0.32, r * 0.3, shade(c, -0.1), '#2e2a25', 1);
      ell(x - r * 0.28, Y + r * 0.2, r * 0.11, r * 0.09, '#ffb03a'); ell(x + r * 0.28, Y + r * 0.2, r * 0.11, r * 0.09, '#ffb03a');
      cx.strokeStyle = '#ffb03a88'; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(x - r * 0.1, Y - r * 0.6); cx.lineTo(x + r * 0.1, Y - r * 0.2); cx.lineTo(x - r * 0.05, Y + r * 0.05); cx.stroke();
    } else { // тролль-вожак
      leg(-r * 0.45, 1); leg(r * 0.45, -1);
      ell(x, Y, r * 0.95, r * 0.9, c, dk, 2);
      ell(x, Y + r * 0.2, r * 0.55, r * 0.45, shade(c, 0.15));
      poly([[x - r * 0.35, Y + r * 0.45], [x - r * 0.25, Y + r * 0.85], [x - r * 0.15, Y + r * 0.45]], '#f2ead6');
      poly([[x + r * 0.35, Y + r * 0.45], [x + r * 0.25, Y + r * 0.85], [x + r * 0.15, Y + r * 0.45]], '#f2ead6');
      ell(x - r * 0.3, Y + r * 0.05, r * 0.1, r * 0.1, '#ffef7a'); ell(x + r * 0.3, Y + r * 0.05, r * 0.1, r * 0.1, '#ffef7a');
      const cxl = x + r * 1.05, cyl = Y + sw * r * 0.25;
      cx.strokeStyle = '#5a3d1e'; cx.lineWidth = r * 0.3; cx.beginPath(); cx.moveTo(cxl, cyl - r * 0.6); cx.lineTo(cxl + r * 0.15, cyl + r * 0.8); cx.stroke();
      ell(cxl + r * 0.15, cyl + r * 0.85, r * 0.28, r * 0.3, '#6b4a24');
      if (b.left < b.desire) for (let i = 0; i < 3; i++) { const an = (rm ? 0 : now / 400) + i * 2.1; ell(x + Math.cos(an) * r * 1.1, Y + Math.sin(an) * r * 1.1, r * 0.07, r * 0.07, '#9cff8a'); }
    }
    if (b.burnT > 0) for (let i = 0; i < 3; i++) { const fl = rm ? 0.25 : (now / 120 + i * 1.7 + b.id) % 1; ell(x + (i - 1) * r * 0.5, Y - r * 0.3 - fl * r, r * 0.16 * (1 - fl * 0.7), r * 0.24 * (1 - fl * 0.7), i % 2 ? '#ffb02a' : '#ff5a1a'); }
    if (b.hit) ell(x, Y, r * 1.0, r * 1.0, '#ffffff38');
    cx.restore();
    if (ico) { // иконка: только значок брони в углу
      const ac = C.ARMOR[B.buyers[t].armor].color, sx = x + r * 0.55, sy = y + r * 0.45, sh = r * 0.75;
      poly([[sx, sy], [sx + sh * 0.9, sy], [sx + sh * 0.9, sy + sh * 0.55], [sx + sh * 0.45, sy + sh], [sx, sy + sh * 0.55]], ac, '#1a120c', 1.5);
      return;
    }
    // значок брони и полоса здоровья
    const f = Math.max(0, b.left / b.desire), bw = Math.max(r * 2.4, s * 0.45), bh = Math.max(3, s * 0.08), by = y - r * 1.25 - bh - s * 0.04;
    cx.fillStyle = '#2a0f0b'; cx.fillRect(x - bw / 2 - 1, by - 1, bw + 2, bh + 2);
    cx.fillStyle = f > 0.5 ? '#6ad35a' : f > 0.25 ? '#f0c23a' : '#ef5a3c'; cx.fillRect(x - bw / 2, by, bw * f, bh);
    const ac = C.ARMOR[B.buyers[t].armor].color, sx = x - bw / 2 - bh * 1.6, sy = by - bh * 0.4, sh = bh * 1.9;
    poly([[sx, sy], [sx + sh * 0.9, sy], [sx + sh * 0.9, sy + sh * 0.55], [sx + sh * 0.45, sy + sh], [sx, sy + sh * 0.55]], ac, '#1a120c', 1);
    if (b.from != null) { cx.setLineDash([3, 3]); cx.beginPath(); cx.arc(x, y, r * 1.35 + s * 0.06, 0, Math.PI * 2); cx.strokeStyle = '#ff4a3a'; cx.lineWidth = 2; cx.stroke(); cx.setLineDash([]); }
  }

  function drawCouncil(R, side, si, g) {
    const s = R.cs, y0 = R.cb + s * 0.12, c = SIDEC[si], comp = g.phase !== 'day', h = comp ? s * 0.95 : s * 2.0;
    // крепостная стена с зубцами и двумя башнями
    rr(R.ox + s * 0.55, y0 + s * 0.12, s * 3.9, h, s * 0.08, '#b7ae9c', '#5f584b', 2);
    for (let k = 0; k < 9; k++) { cx.fillStyle = '#d6cfbf'; cx.fillRect(R.ox + s * (0.65 + k * 0.42), y0 + s * 0.02, s * 0.22, s * 0.16); }
    for (const tx of [0.55, 4.45]) { cx.beginPath(); cx.arc(R.ox + s * tx, y0 + s * 0.35, s * 0.36, 0, Math.PI * 2); cx.fillStyle = '#a39a88'; cx.fill(); cx.strokeStyle = '#5f584b'; cx.lineWidth = 2; cx.stroke();
      cx.beginPath(); cx.arc(R.ox + s * tx, y0 + s * 0.35, s * 0.2, 0, Math.PI * 2); cx.fillStyle = c; cx.fill(); }
    // корона и надпись
    const kx = R.ox + s * 2.5, ky = y0 + s * 0.42;
    poly([[kx - s * 0.5, ky + s * 0.08], [kx - s * 0.5, ky - s * 0.16], [kx - s * 0.25, ky - s * 0.02], [kx, ky - s * 0.24], [kx + s * 0.25, ky - s * 0.02], [kx + s * 0.5, ky - s * 0.16], [kx + s * 0.5, ky + s * 0.08]], '#f0bd2e', '#7a5a10', 1.5);
    cx.fillStyle = '#2a1d12'; cx.font = `700 ${Math.max(10, s * 0.26)}px Rubik`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
    if (!comp || !R.hor) T(R, 'Король', kx, ky + s * 0.36);
    const cn = side.council;
    if (g.phase !== 'day' || !cn) return;
    // прорвавшиеся враги: первый бьётся с Королём, остальные бьют стены
    const q = (cn.serving ? [cn.serving] : []).concat(cn.queue), rad = s * 0.13;
    q.slice(0, 14).forEach((b, i) => {
      const col = i % 7, row = Math.floor(i / 7), x = R.ox + s * (1.25 + col * 0.42), y = y0 + s * (1.25 + row * 0.38);
      cx.beginPath(); cx.arc(x, y, rad, 0, Math.PI * 2); cx.fillStyle = BC[b.type]; cx.fill(); cx.strokeStyle = '#ff4a3a'; cx.lineWidth = 2; cx.stroke();
      if (i === 0 && cn.serving) { cx.beginPath(); cx.arc(x, y, rad + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - cn.left / cn.total)); cx.strokeStyle = '#f0bd2e'; cx.lineWidth = 3; cx.stroke(); }
    });
    if (q.length > 14) { cx.fillStyle = '#2a1d12'; cx.font = `700 ${Math.max(10, s * 0.26)}px Rubik`; T(R, '+' + (q.length - 14), R.ox + s * 4.3, y0 + s * 1.45); }
    cx.font = `700 ${Math.max(10, s * 0.26)}px Rubik`;
    if (cn.final != null && !cn.done) { cx.fillStyle = '#ffd9d2'; T(R, 'Последний бой: ' + Math.ceil(cn.final) + ' с', R.ox + s * 2.5, y0 + s * 2.12); }
    if (cn.done) { cx.fillStyle = '#e9ffd9'; T(R, 'Волна отбита', R.ox + s * 2.5, y0 + s * 2.12); }
  }

  // Иконки для меню рисуются тем же кодом, что и поле, в маленький холст, и кэшируются.
  function icon(kind, type, up) {
    const key = kind + ':' + type + ':' + (up || '');
    if (ICONS[key]) return ICONS[key];
    const N = 96, c = document.createElement('canvas'); c.width = c.height = N;
    const prev = cx; cx = c.getContext('2d');
    try {
      if (kind === 't') { const cs = N / 1.08; drawShop({ cs, ox: N / 2 - 3.5 * cs, top: N / 2 - 0.5 * cs + N * 0.03, oy: 0 }, { type, up: up || false, col: 0, side: 1, row: 1 }, false, true, true); }
      else { const cs = N * 0.26 / SIZE[type], d = B.buyers[type].desire;
        drawBuyer({ cs, ox: N / 2 - 2.5 * cs, top: N / 2 - 0.5 * cs + N * 0.04, oy: 0 }, { type, id: 1, x: 0.5, left: d, desire: d, slow: 1, hit: false, burnT: 0, from: null, state: 'walking' }, 0, true, true); }
    } finally { cx = prev; }
    return ICONS[key] = c.toDataURL();
  }
  const img = (kind, type, up, size) => `<img class="ic" src="${icon(kind, type, up)}" width="${size}" height="${size}" alt="">`;

  function draw(now) {
    if (!cv || !cx) return;
    const state = getState();
    const dpr = Math.min(devicePixelRatio || 1, 2.5), W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, H);
    const rm = reducedMotion();
    for (const R of rects(state)) {
      cx.save();
      if (R.hor) { cx.translate(R.sx, R.sy + R.cs * 5); cx.rotate(-Math.PI / 2); } else cx.translate(R.sx, R.sy);
      drawStreet(R, now, state, rm); cx.restore();
    }
  }

  return { SC, BC, SIDEC, SIZE, init, rects, toLocal, T, colIdx, cellXY, tapCell, buyerXY, icon, img, draw };
})();
