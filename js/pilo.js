/* Pilo, the balance bot: drawn procedurally so he stays crisp at any size.
   Local units, origin = centre of the physics core body, y down. Height about 140 units.
   Every part has a material that follows its upgrade tier:
   wood (start) > brass (Martin's design) > steel > ultra (neon robot). */
(function (root) {
  'use strict';
  const CYAN = '#3ef0ff', INK = '#1a1410';

  // Ten evolution stages, after Martin's evolution sheet. Every purchase moves Pilo along.
  const mk = o => Object.assign({ grain: null, neon: null, eyeKind: 'lens', eye: '#1fb7c9', rivets: false }, o);
  const STAGES = [
    mk({ name: 'Ruw gesneden hout', main: '#a8743f', dark: '#5e3a1a', light: '#d9a873', shell: '#c99a62', shellD: '#8a5f33', body: '#b07a45', bodyD: '#6e4522', hose: '#8a6a4a', spring: '#8a6a4a', orb: '#a8743f', orbGlow: null, grain: 'rgba(60,30,10,0.4)', eyeKind: 'hole' }),
    mk({ name: 'Hardhout & ijzer', main: '#4a4f57', dark: '#24272c', light: '#8a9099', shell: '#8a5530', shellD: '#4e2c14', body: '#7a4524', bodyD: '#4a2810', hose: '#5a5f68', spring: '#6a6f78', orb: '#3a3d44', orbGlow: null, grain: 'rgba(30,12,0,0.35)', eye: '#3a2a1a', rivets: true }),
    mk({ name: 'Vintage messing & tandwielen', main: '#b8923a', dark: '#6e5418', light: '#e8c870', shell: '#c9a24a', shellD: '#7e5e1e', body: '#9c7a2a', bodyD: '#5e4614', hose: '#8a8f96', spring: '#8a8f96', orb: '#b8923a', orbGlow: '#e8c870', eye: '#6b8f3a' }),
    mk({ name: 'Industrieel koper', main: '#a8582e', dark: '#5e2e14', light: '#e08a5a', shell: '#7f6f64', shellD: '#4a3f38', body: '#8a4a26', bodyD: '#4e2810', hose: '#b0683a', spring: '#9aa3ad', orb: '#6a6a6a', orbGlow: '#ff9a3c', eye: '#ff8a2a', rivets: true }),
    mk({ name: 'Gefreesd staal', main: '#8f9aa6', dark: '#4c5560', light: '#e3e9ef', shell: '#d6dde4', shellD: '#8a96a2', body: '#aab4be', bodyD: '#66717c', hose: '#c3ccd5', spring: '#c3ccd5', orb: '#b9c2cc', orbGlow: '#bff4ff', eye: '#7fe6ff' }),
    mk({ name: 'Moderne robot', main: '#c8893a', dark: '#7a4b1c', light: '#f0bf6a', shell: '#efe6d2', shellD: '#b9ad94', body: '#2f7f86', bodyD: '#1b4c52', hose: '#9aa3ad', spring: '#9aa3ad', orb: '#c8893a', orbGlow: '#3ef0ff', eye: '#1fb7c9' }),
    mk({ name: 'Carbon composiet', main: '#2a2d33', dark: '#0e0f12', light: '#5a606b', shell: '#f2f4f7', shellD: '#aab2bd', body: '#e9edf2', bodyD: '#9aa3ae', hose: '#2a2d33', spring: '#5a606b', orb: '#bff9ff', orbGlow: '#3ef0ff', eye: '#3ef0ff', eyeKind: 'pixel', neon: '#3ef0ff' }),
    mk({ name: 'Quantum titanium', main: '#a9b3bf', dark: '#5d6773', light: '#e6ecf2', shell: '#c9d1da', shellD: '#7d8792', body: '#b9c2cc', bodyD: '#6d7783', hose: '#8d97a3', spring: '#c3ccd5', orb: '#cfefff', orbGlow: '#3ef0ff', eye: '#3ef0ff', eyeKind: 'visor', neon: '#3ef0ff' }),
    mk({ name: 'Luxe goud & keramiek', main: '#d4a83a', dark: '#8a6414', light: '#f6dc8a', shell: '#f6f1e6', shellD: '#c9bfa8', body: '#f6f1e6', bodyD: '#c9bfa8', hose: '#d4a83a', spring: '#d4a83a', orb: '#e8f0ff', orbGlow: '#bcd6ff', eye: '#3f7fe0' }),
    mk({ name: 'Ultramodern exclusief goud', main: '#e0b23a', dark: '#7a5a10', light: '#ffe9a0', shell: '#e8be4a', shellD: '#9a7420', body: '#1a1612', bodyD: '#0a0806', hose: '#e0b23a', spring: '#ffd34a', orb: '#ffe9a0', orbGlow: '#ffd34a', eye: '#ffd34a', eyeKind: 'pixel', neon: '#ffd34a' }),
  ];
  const PAL = { wood: STAGES[0], brass: STAGES[5] };
  const CATS = ['counterweight', 'arm', 'joint', 'foot', 'aero', 'core'];
  const MAX_TOTAL = 18; // 6 categories x 3 purchasable tiers

  function materials(up) {
    up = up || {};
    const tier = k => Math.max(0, Math.min(3, up[k] || 0));
    const total = CATS.reduce((t, k) => t + tier(k), 0);
    const stage = Math.min(10, 1 + Math.round(total * 9 / MAX_TOTAL));
    const P = STAGES[stage - 1];
    return {
      stage, name: P.name, total,
      body: P, wheel: P, arms: P, prop: P, head: P,
      gyroRings: 1 + tier('core'), propBlades: 2 + Math.min(2, tier('aero')),
    };
  }
  // Fewest total upgrades needed to reach each stage.
  function totalForStage(n) { for (let t = 0; t <= MAX_TOTAL; t++) if (1 + Math.round(t * 9 / MAX_TOTAL) >= n) return t; return MAX_TOTAL; }
  const DEFAULT_MAT = materials({ counterweight: 1, arm: 2, joint: 2, foot: 2, aero: 2, core: 1 });

  const LAYOUT = {
    wheel: { x: 0, y: 26 }, body: { x: 0, y: -14 }, head: { x: 0, y: -62 },
    prop: { x: 0, y: -99 }, armL: { x: -22, y: -22 }, armR: { x: 22, y: -22 },
  };

  function M(o) { return o.mat || DEFAULT_MAT; }
  function spring(c, x, y0, y1, w, turns, col) {
    c.beginPath(); c.moveTo(x, y0);
    for (let i = 1; i <= turns * 2; i++) c.lineTo(x + (i % 2 ? w : -w), y0 + (y1 - y0) * i / (turns * 2 + 1));
    c.lineTo(x, y1);
    c.strokeStyle = col || '#9aa3ad'; c.lineWidth = 2.2; c.stroke();
  }
  function outline(c) { c.strokeStyle = INK; c.lineWidth = 2.4; c.stroke(); }
  function neonLine(c, p, o, w) {
    if (!p.neon) return;
    c.save(); c.strokeStyle = p.neon; c.lineWidth = w || 1.6; c.shadowColor = p.neon; c.shadowBlur = 8 * (o.fx || 1); c.stroke(); c.restore();
  }
  function grain(c, p, x0, y0, x1, y1) {
    if (!p.grain) return;
    c.save(); c.clip(); c.strokeStyle = p.grain; c.lineWidth = 1;
    for (let y = y0; y < y1; y += 5) { c.beginPath(); c.moveTo(x0, y); c.bezierCurveTo(x0 + (x1 - x0) * 0.3, y + 2, x0 + (x1 - x0) * 0.6, y - 2, x1, y + 1); c.stroke(); }
    c.restore();
  }

  function wheel(c, o) {
    const p = M(o).wheel;
    c.beginPath(); c.arc(0, 0, 11, 0, Math.PI * 2); c.fillStyle = p.grain ? p.dark : '#222831'; c.fill(); outline(c);
    if (p.neon) { c.beginPath(); c.arc(0, 0, 9, 0, Math.PI * 2); neonLine(c, p, o, 1.4); }
    c.beginPath(); c.arc(0, 0, 5, 0, Math.PI * 2); c.fillStyle = p.main; c.fill();
    c.save(); c.rotate(o.spin || 0); c.strokeStyle = p.dark; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(-4, 0); c.lineTo(4, 0); c.moveTo(0, -4); c.lineTo(0, 4); c.stroke(); c.restore();
    c.beginPath(); c.moveTo(-12, -6); c.quadraticCurveTo(0, -18, 12, -6); c.lineWidth = 4; c.strokeStyle = p.main; c.stroke();
  }

  function body(c, o) {
    const m = M(o), p = m.body;
    c.beginPath(); c.ellipse(0, 0, 25, 22, 0, 0, Math.PI * 2); c.fillStyle = p.body; c.fill();
    c.save(); c.clip();
    c.fillStyle = p.main; c.fillRect(-30, 6, 60, 30);
    c.fillStyle = p.light; c.globalAlpha = 0.5; c.fillRect(-30, 6, 60, 2.5); c.globalAlpha = 1;
    c.restore();
    c.beginPath(); c.ellipse(0, 0, 25, 22, 0, 0, Math.PI * 2); grain(c, p, -26, -22, 26, 22);
    c.beginPath(); c.ellipse(0, 0, 25, 22, 0, 0, Math.PI * 2); outline(c);
    if (p.neon) { c.beginPath(); c.moveTo(-24, 6); c.lineTo(24, 6); neonLine(c, p, o, 1.5); }
    // gyro window
    const r = 11;
    c.beginPath(); c.roundRect ? c.roundRect(-13, -12, 26, 22, 5) : c.rect(-13, -12, 26, 22);
    c.fillStyle = '#0b1a22'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = p.main; c.stroke();
    const g = c.createRadialGradient(0, -1, 0, 0, -1, r);
    const glow = o.coreColor || CYAN;
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, glow); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.beginPath(); c.arc(0, -1, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = glow; c.lineWidth = 1.4;
    const t = o.time || 0;
    for (let i = 0; i < m.gyroRings; i++) {
      const ph = i * 0.8;
      c.beginPath();
      if (i % 2 === 0) c.ellipse(0, -1, 8, 8 * Math.abs(Math.cos(t * (3 + i) + ph)), i * 0.4, 0, Math.PI * 2);
      else c.ellipse(0, -1, 8 * Math.abs(Math.sin(t * (2.2 + i) + ph)), 8, i * 0.3, 0, Math.PI * 2);
      c.stroke();
    }
  }

  function arm(c, side, o) {
    const p = M(o).arms;
    const sw = o.armSwing || 0;
    const ex = side * 27, ey = 30 + sw * side * 14;
    const col = side < 0 ? o.armColL : o.armColR;
    c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(side * 26, -8, ex, ey - 9);
    if (col) { c.save(); c.strokeStyle = col; c.lineWidth = 11; c.globalAlpha = 0.55; c.shadowColor = col; c.shadowBlur = 12 * (o.fx || 1); c.stroke(); c.restore(); }
    c.strokeStyle = INK; c.lineWidth = 6.5; c.stroke();
    c.strokeStyle = col || p.hose; c.lineWidth = 4; c.stroke();
    if (p.grain && !col) { // wooden arm: segmented dowel look
      c.save(); c.setLineDash([3, 4]); c.strokeStyle = p.dark; c.lineWidth = 4; c.stroke(); c.restore();
    }
    c.beginPath(); c.arc(ex, ey, 9, 0, Math.PI * 2);
    const g = c.createLinearGradient(0, ey - 9, 0, ey + 9);
    g.addColorStop(0, p.orb); g.addColorStop(0.5, p.orb); g.addColorStop(0.51, p.orbGlow || p.light); g.addColorStop(1, p.orbGlow ? '#fff6e6' : p.light);
    c.fillStyle = g; c.fill(); outline(c);
    if (p.orbGlow) {
      c.save(); c.globalAlpha = 0.5; c.shadowColor = p.orbGlow; c.shadowBlur = 10 * (o.fx || 1);
      c.beginPath(); c.arc(ex, ey + 3, 5, 0, Math.PI); c.fillStyle = p.orbGlow; c.fill(); c.restore();
    }
    c.beginPath(); c.arc(0, 0, 5, 0, Math.PI * 2); c.fillStyle = p.main; c.fill(); outline(c);
    if (o.held) o.held(c, side, ex, ey);
  }

  function head(c, o) {
    const p = M(o).head;
    for (const s of [-1, 1]) {
      c.beginPath(); c.ellipse(s * 27, 2, 5, 8, 0, 0, Math.PI * 2); c.fillStyle = p.main; c.fill(); outline(c);
      if (p.neon) { c.beginPath(); c.ellipse(s * 27, 2, 2, 5, 0, 0, Math.PI * 2); neonLine(c, p, o, 1.4); }
    }
    const dome = () => { c.beginPath(); c.arc(0, 0, 27, Math.PI * 0.95, Math.PI * 2.05); c.lineTo(24, 18); c.quadraticCurveTo(0, 24, -24, 18); c.closePath(); };
    dome();
    const g = c.createRadialGradient(-8, -10, 4, 0, 0, 32);
    g.addColorStop(0, p.grain ? p.light : '#fffaf0'); g.addColorStop(1, p.shellD);
    c.fillStyle = g; c.fill();
    dome(); grain(c, p, -28, -26, 28, 22);
    dome(); outline(c);
    c.beginPath(); c.moveTo(-24, 14); c.quadraticCurveTo(0, 21, 24, 14); c.lineWidth = 4; c.strokeStyle = p.main; c.stroke();
    if (p.neon) { c.beginPath(); c.moveTo(-22, 12); c.quadraticCurveTo(0, 18, 22, 12); neonLine(c, p, o, 1.5); }
    if (p.rivets) { c.fillStyle = p.dark; for (const [x, y] of [[-20, -12], [-8, -22], [8, -22], [20, -12], [-23, 4], [23, 4]]) { c.beginPath(); c.arc(x, y, 1.6, 0, Math.PI * 2); c.fill(); } }
    c.beginPath(); c.arc(0, -26, 6, Math.PI, 0); c.fillStyle = p.main; c.fill(); outline(c);
    face(c, o, p);
    level(c, o, p);
  }

  function face(c, o, p) {
    const mood = o.mood || 'calm';
    if (p.eyeKind === 'visor') {
      c.beginPath(); c.roundRect ? c.roundRect(-20, -6, 40, 15, 7) : c.rect(-20, -6, 40, 15);
      c.fillStyle = '#0b1420'; c.fill(); outline(c);
    }
    for (const s of [-1, 1]) {
      const ex = s * 11, ey = 2;
      if (p.eyeKind === 'hole') {
        c.beginPath(); c.arc(ex, ey, 6.5, 0, Math.PI * 2); c.fillStyle = '#2a1608'; c.fill();
        c.beginPath(); c.arc(ex, ey, 6.5, 0, Math.PI * 2); c.strokeStyle = p.dark; c.lineWidth = 1.5; c.stroke();
        if (mood === 'happy') { c.beginPath(); c.moveTo(ex - 4, ey + 1); c.lineTo(ex, ey - 3); c.lineTo(ex + 4, ey + 1); c.lineWidth = 2; c.strokeStyle = p.light; c.stroke(); }
        else { const lx = (o.look || 0) * 1.5; c.beginPath(); c.arc(ex + lx, ey, mood === 'panic' ? 2.6 : 1.8, 0, Math.PI * 2); c.fillStyle = '#f3d9a8'; c.fill(); }
        continue;
      }
      if (p.eyeKind === 'pixel' || p.eyeKind === 'visor') {
        if (p.eyeKind === 'pixel') { c.beginPath(); c.arc(ex, ey, 8.5, 0, Math.PI * 2); c.fillStyle = '#0b0f18'; c.fill(); outline(c); }
        c.save(); c.shadowColor = p.eye; c.shadowBlur = 8 * (o.fx || 1); c.fillStyle = p.eye;
        const lx = (o.look || 0) * 1.5;
        if (mood === 'happy') { c.beginPath(); c.moveTo(ex - 4, ey + 1); c.lineTo(ex, ey - 3); c.lineTo(ex + 4, ey + 1); c.lineWidth = 2; c.strokeStyle = p.eye; c.stroke(); }
        else if (mood === 'dizzy') { c.font = '700 9px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('@', ex, ey); }
        else { const w = mood === 'panic' ? 7 : 5, h = mood === 'panic' ? 7 : mood === 'worried' ? 4 : 6; c.fillRect(ex + lx - w / 2, ey - h / 2, w, h); }
        c.restore();
        continue;
      }
      c.beginPath(); c.arc(ex, ey, 8.5, 0, Math.PI * 2); c.fillStyle = p.main; c.fill(); outline(c);
      c.beginPath(); c.arc(ex, ey, 6.2, 0, Math.PI * 2); c.fillStyle = '#e8fbff'; c.fill();
      if (mood === 'happy') {
        c.beginPath(); c.moveTo(ex - 4, ey + 1); c.lineTo(ex, ey - 3); c.lineTo(ex + 4, ey + 1); c.lineWidth = 2; c.strokeStyle = INK; c.stroke();
      } else if (mood === 'dizzy') {
        c.beginPath(); for (let a = 0; a < 12; a += 0.4) { const r = a * 0.45; c.lineTo(ex + Math.cos(a) * r, ey + Math.sin(a) * r); }
        c.strokeStyle = p.eye; c.lineWidth = 1.3; c.stroke();
      } else {
        const big = mood === 'panic' ? 5 : mood === 'worried' ? 4.4 : 4;
        const lx = (o.look || 0) * 1.5;
        c.beginPath(); c.arc(ex + lx, ey, big, 0, Math.PI * 2); c.fillStyle = p.eye; c.fill();
        c.beginPath(); c.arc(ex + lx, ey, big * 0.45, 0, Math.PI * 2); c.fillStyle = INK; c.fill();
        c.beginPath(); c.arc(ex + lx - 1.5, ey - 1.8, 1.3, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill();
      }
    }
    c.strokeStyle = INK; c.lineWidth = 2; c.fillStyle = '#7a2a2a';
    if (mood === 'calm' || mood === 'happy') {
      c.beginPath(); c.arc(0, 11, 6, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
      if (mood === 'calm') { c.beginPath(); c.ellipse(2, 16.5, 2.6, 2.2, 0, 0, Math.PI * 2); c.fillStyle = '#e46a7a'; c.fill(); }
    } else if (mood === 'worried') {
      c.beginPath(); c.moveTo(-5, 15); c.quadraticCurveTo(0, 11, 5, 15); c.stroke();
    } else if (mood === 'panic') {
      c.beginPath(); c.ellipse(0, 15, 5, 4.5, 0, 0, Math.PI * 2); c.fill(); c.stroke();
      c.fillStyle = 'rgba(140,230,255,0.9)';
      for (const [x, y] of [[-30, -12], [31, -8]]) { c.beginPath(); c.moveTo(x, y - 5); c.quadraticCurveTo(x + 3, y, x, y + 2); c.quadraticCurveTo(x - 3, y, x, y - 5); c.fill(); }
    } else {
      c.beginPath(); c.moveTo(-5, 15); for (let i = 0; i <= 4; i++) c.lineTo(-5 + i * 2.5, 15 + (i % 2 ? -2 : 1)); c.stroke();
    }
  }

  // Spirit level on the head: the bubble shows the real tilt.
  function level(c, o) {
    c.save(); c.translate(13, -21); c.rotate(-0.35);
    c.beginPath(); c.roundRect ? c.roundRect(-11, -4.5, 22, 9, 4.5) : c.rect(-11, -4.5, 22, 9);
    const col = o.levelColor || '#7dff9a';
    c.fillStyle = col; c.globalAlpha = 0.85; c.fill(); c.globalAlpha = 1; outline(c);
    c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(-3, -4); c.lineTo(-3, 4); c.moveTo(3, -4); c.lineTo(3, 4); c.stroke();
    const bx = Math.max(-7, Math.min(7, (o.bubble || 0) * 7));
    c.beginPath(); c.ellipse(bx, -0.5, 3.2, 2.4, 0, 0, Math.PI * 2); c.fillStyle = 'rgba(255,255,255,0.9)'; c.fill();
    c.restore();
  }

  function prop(c, o) {
    const m = M(o), p = m.prop;
    spring(c, 0, 10, 0, 3, 2, p.spring);
    const a = o.propAngle || 0, n = m.propBlades;
    for (let k = 0; k < n; k++) {
      const s = Math.cos(a + k * Math.PI * 2 / n);
      c.beginPath(); c.ellipse(s * 13, 0, Math.abs(s) * 13 + 1, 3, 0, 0, Math.PI * 2);
      c.fillStyle = p.light; c.fill(); c.strokeStyle = p.dark; c.lineWidth = 1.5; c.stroke();
      if (p.neon) neonLine(c, p, o, 1);
    }
    c.beginPath(); c.arc(0, 0, 3.5, 0, Math.PI * 2); c.fillStyle = p.main; c.fill(); outline(c);
  }

  const PARTS = { wheel, body, head, prop, armL: (c, o) => arm(c, -1, o), armR: (c, o) => arm(c, 1, o) };

  function draw(c, o) {
    o = o || {};
    const m = M(o), bob = o.bob || 0;
    spring(c, 0, 8, 17, 5, 3, m.wheel.spring);
    spring(c, 0, -38 + bob, -33, 5, 2, m.head.spring);
    part(c, 'wheel', LAYOUT.wheel.x, LAYOUT.wheel.y, 0, o);
    if (!o.noArmL) part(c, 'armL', LAYOUT.armL.x, LAYOUT.armL.y, 0, o);
    if (!o.noArmR) part(c, 'armR', LAYOUT.armR.x, LAYOUT.armR.y, 0, o);
    part(c, 'body', LAYOUT.body.x, LAYOUT.body.y, 0, o);
    part(c, 'head', LAYOUT.head.x, LAYOUT.head.y + bob, 0, o);
    if (!o.noProp) part(c, 'prop', LAYOUT.prop.x, LAYOUT.prop.y + bob, 0, o);
  }
  function part(c, name, x, y, rot, o) {
    c.save(); c.translate(x, y); if (rot) c.rotate(rot); PARTS[name](c, o || {}); c.restore();
  }

  // Things Pilo can hold. Origin = where the hand grips.
  const BR = PAL.brass;
  function item(c, id, s, f) {
    c.save(); if (s) c.scale(s, s);
    if (id === 'nut') {
      c.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; c.lineTo(Math.cos(a) * 9, 10 + Math.sin(a) * 9); } c.closePath();
      c.fillStyle = '#a7adb5'; c.fill(); outline(c);
      c.beginPath(); c.arc(0, 10, 3.6, 0, Math.PI * 2); c.fillStyle = '#4a4f57'; c.fill();
    } else if (id === 'lamp') {
      c.beginPath(); c.arc(0, 2, 5, Math.PI, 0); c.strokeStyle = BR.dark; c.lineWidth = 2; c.stroke();
      const g = c.createRadialGradient(0, 16, 1, 0, 16, 22); g.addColorStop(0, 'rgba(255,200,110,0.55)'); g.addColorStop(1, 'rgba(255,200,110,0)');
      c.fillStyle = g; c.beginPath(); c.arc(0, 16, 22, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.rect(-8, 5, 16, 4); c.fillStyle = BR.main; c.fill(); outline(c);
      c.beginPath(); c.rect(-7, 9, 14, 15); c.fillStyle = 'rgba(255,220,150,0.85)'; c.fill(); outline(c);
      c.beginPath(); c.ellipse(0, 17, 2.5, 4, 0, 0, Math.PI * 2); c.fillStyle = '#fff3c4'; c.fill();
      c.beginPath(); c.rect(-9, 24, 18, 4); c.fillStyle = BR.main; c.fill(); outline(c);
    } else if (id === 'box') {
      c.beginPath(); c.moveTo(-6, 6); c.lineTo(-6, 1); c.lineTo(6, 1); c.lineTo(6, 6); c.strokeStyle = '#2b2b2b'; c.lineWidth = 2.5; c.stroke();
      c.beginPath(); c.rect(-17, 6, 34, 20); c.fillStyle = '#c0392b'; c.fill(); outline(c);
      c.beginPath(); c.rect(-17, 6, 34, 6); c.fillStyle = '#e0533f'; c.fill(); outline(c);
      c.beginPath(); c.rect(-3, 11, 6, 4); c.fillStyle = BR.main; c.fill();
    } else if (id === 'cushion') {
      c.beginPath(); c.moveTo(0, 2); c.lineTo(0, 6); c.strokeStyle = '#6b3b5a'; c.lineWidth = 2; c.stroke();
      c.beginPath(); c.moveTo(-14, 8); c.quadraticCurveTo(0, 3, 14, 8); c.quadraticCurveTo(18, 16, 14, 24); c.quadraticCurveTo(0, 29, -14, 24); c.quadraticCurveTo(-18, 16, -14, 8); c.closePath();
      c.fillStyle = '#c4618f'; c.fill(); outline(c);
      c.beginPath(); c.arc(0, 16, 2, 0, Math.PI * 2); c.fillStyle = '#7d3359'; c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(-9, 11); c.quadraticCurveTo(-4, 9, 0, 10); c.stroke();
    } else if (id === 'book') {
      c.beginPath(); c.moveTo(0, 1); c.lineTo(0, 6); c.strokeStyle = '#3c2a1a'; c.lineWidth = 2; c.stroke();
      c.beginPath(); c.rect(-12, 6, 24, 18); c.fillStyle = '#f3ead6'; c.fill(); outline(c);
      c.beginPath(); c.rect(-13, 5, 26, 4); c.fillStyle = '#2f6b4a'; c.fill(); outline(c);
      c.beginPath(); c.rect(-13, 22, 26, 4); c.fillStyle = '#2f6b4a'; c.fill(); outline(c);
      c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 1; for (let y = 12; y < 22; y += 3) { c.beginPath(); c.moveTo(-10, y); c.lineTo(10, y); c.stroke(); }
    } else if (id === 'teapot') {
      c.beginPath(); c.arc(0, 4, 5, Math.PI, 0); c.strokeStyle = BR.dark; c.lineWidth = 2.5; c.stroke();
      c.beginPath(); c.moveTo(11, 14); c.quadraticCurveTo(20, 10, 22, 4); c.lineWidth = 4; c.strokeStyle = INK; c.stroke(); c.lineWidth = 2.5; c.strokeStyle = '#3f8fa8'; c.stroke();
      c.beginPath(); c.ellipse(-13, 16, 4, 6, 0, 0, Math.PI * 2); c.lineWidth = 3; c.strokeStyle = '#2b6577'; c.stroke();
      c.beginPath(); c.ellipse(0, 16, 13, 11, 0, 0, Math.PI * 2); c.fillStyle = '#3f8fa8'; c.fill(); outline(c);
      c.beginPath(); c.ellipse(0, 6, 6, 2.5, 0, 0, Math.PI * 2); c.fillStyle = '#2b6577'; c.fill(); outline(c);
      c.fillStyle = '#f4f0e6'; for (const [x, y] of [[-5, 15], [4, 19], [3, 12]]) { c.beginPath(); c.arc(x, y, 1.6, 0, Math.PI * 2); c.fill(); }
    } else if (id === 'plant') {
      c.beginPath(); c.moveTo(-10, 3); c.lineTo(0, 0); c.lineTo(10, 3); c.strokeStyle = '#3c2a1a'; c.lineWidth = 1.5; c.stroke();
      for (const [a, l] of [[-0.9, 16], [-0.3, 19], [0.35, 18], [0.95, 15]]) {
        c.save(); c.translate(0, 16); c.rotate(a);
        c.beginPath(); c.ellipse(0, -l / 2, 4.5, l / 2, 0, 0, Math.PI * 2); c.fillStyle = '#4f9a4a'; c.fill(); c.strokeStyle = INK; c.lineWidth = 1.8; c.stroke();
        c.restore();
      }
      c.beginPath(); c.moveTo(-11, 14); c.lineTo(11, 14); c.lineTo(8, 30); c.lineTo(-8, 30); c.closePath(); c.fillStyle = '#c0683a'; c.fill(); outline(c);
      c.beginPath(); c.rect(-12, 12, 24, 4); c.fillStyle = '#d97c4a'; c.fill(); outline(c);
    } else if (id === 'umbrella') {
      c.beginPath(); c.moveTo(0, 2); c.lineTo(0, 30); c.quadraticCurveTo(0, 35, -5, 34); c.strokeStyle = '#3c2a1a'; c.lineWidth = 2.5; c.stroke();
      c.beginPath(); c.moveTo(-4, 6); c.quadraticCurveTo(-7, 18, -2, 30); c.lineTo(2, 30); c.quadraticCurveTo(7, 18, 4, 6); c.closePath(); c.fillStyle = '#2f5e8a'; c.fill(); outline(c);
    } else if (id === 'boots') {
      for (const x of [-7, 6]) { c.beginPath(); c.moveTo(x - 5, 4); c.lineTo(x + 4, 4); c.lineTo(x + 4, 20); c.lineTo(x + 10, 22); c.lineTo(x + 10, 27); c.lineTo(x - 5, 27); c.closePath(); c.fillStyle = '#e6b422'; c.fill(); outline(c); }
      c.beginPath(); c.moveTo(-12, 4); c.lineTo(10, 4); c.strokeStyle = '#3c2a1a'; c.lineWidth = 2; c.stroke();
    } else if (id === 'parcel') {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 6); c.strokeStyle = '#6b4a2a'; c.lineWidth = 2; c.stroke();
      c.beginPath(); c.rect(-15, 6, 30, 22); c.fillStyle = '#c49a6c'; c.fill(); outline(c);
      c.strokeStyle = '#8a6a3a'; c.lineWidth = 2; c.beginPath(); c.moveTo(0, 6); c.lineTo(0, 28); c.moveTo(-15, 16); c.lineTo(15, 16); c.stroke();
    } else if (id === 'egg') {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 6); c.strokeStyle = '#6b4a2a'; c.lineWidth = 1.5; c.stroke();
      c.beginPath(); c.ellipse(0, 14, 6, 8, 0, 0, Math.PI * 2); c.fillStyle = '#f6ead2'; c.fill(); outline(c);
    } else if (id === 'kettle') {
      c.beginPath(); c.arc(0, 8, 7, Math.PI, 0); c.strokeStyle = '#2b2b2b'; c.lineWidth = 2.5; c.stroke();
      c.beginPath(); c.moveTo(10, 18); c.lineTo(18, 11); c.lineWidth = 3.5; c.strokeStyle = INK; c.stroke();
      c.beginPath(); c.moveTo(-12, 26); c.quadraticCurveTo(-13, 9, 0, 9); c.quadraticCurveTo(13, 9, 12, 26); c.closePath(); c.fillStyle = '#c0392b'; c.fill(); outline(c);
    } else if (id === 'pan') {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 12); c.strokeStyle = '#3c2a1a'; c.lineWidth = 4; c.stroke();
      c.beginPath(); c.ellipse(0, 18, 16, 7, 0, 0, Math.PI * 2); c.fillStyle = '#2b2d33'; c.fill(); outline(c);
      c.beginPath(); c.ellipse(0, 17, 12, 4.5, 0, 0, Math.PI * 2); c.fillStyle = '#454a54'; c.fill();
    } else if (id === 'flour') {
      c.beginPath(); c.moveTo(-6, 6); c.lineTo(-3, 1); c.lineTo(3, 1); c.lineTo(6, 6); c.strokeStyle = '#8a7a5a'; c.lineWidth = 2; c.stroke();
      c.beginPath(); c.moveTo(-10, 6); c.lineTo(10, 6); c.quadraticCurveTo(16, 20, 13, 30); c.lineTo(-13, 30); c.quadraticCurveTo(-16, 20, -10, 6); c.fillStyle = '#efe3c8'; c.fill(); outline(c);
      c.fillStyle = '#8a5a2e'; c.font = '700 7px system-ui'; c.textAlign = 'center'; c.fillText('MEEL', 0, 22);
    } else if (id === 'bucket' || id === 'can') {
      const lvl = Math.max(0, Math.min(1, f || 0));
      c.beginPath(); c.arc(0, 7, 9, Math.PI, 0); c.strokeStyle = '#4a4f57'; c.lineWidth = 2; c.stroke();
      if (id === 'can') { c.beginPath(); c.moveTo(10, 16); c.lineTo(22, 6); c.lineWidth = 4; c.strokeStyle = '#3d7a4a'; c.stroke(); }
      c.save(); c.beginPath(); c.moveTo(-11, 7); c.lineTo(11, 7); c.lineTo(8, 30); c.lineTo(-8, 30); c.closePath(); c.fillStyle = id === 'can' ? '#4f9a5a' : '#8f9aa6'; c.fill();
      c.clip(); c.fillStyle = 'rgba(62,240,255,0.75)'; c.fillRect(-12, 30 - 23 * lvl, 24, 23 * lvl); c.restore();
      c.beginPath(); c.moveTo(-11, 7); c.lineTo(11, 7); c.lineTo(8, 30); c.lineTo(-8, 30); c.closePath(); outline(c);
    } else if (id === 'bottle') {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 4); c.strokeStyle = '#3c2a1a'; c.lineWidth = 1.5; c.stroke();
      c.beginPath(); c.moveTo(-2.5, 4); c.lineTo(2.5, 4); c.lineTo(2.5, 11); c.quadraticCurveTo(7, 13, 7, 18); c.lineTo(7, 31); c.lineTo(-7, 31); c.lineTo(-7, 18); c.quadraticCurveTo(-7, 13, -2.5, 11); c.closePath(); c.fillStyle = '#3f6e3a'; c.fill(); outline(c);
    } else if (id === 'barrel') {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 5); c.strokeStyle = '#3c2a1a'; c.lineWidth = 2; c.stroke();
      c.beginPath(); c.ellipse(0, 17, 13, 13, 0, 0, Math.PI * 2); c.fillStyle = '#8a5a2e'; c.fill(); outline(c);
      c.strokeStyle = '#4a4f57'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(-12, 11); c.lineTo(12, 11); c.moveTo(-12, 23); c.lineTo(12, 23); c.stroke();
    } else if (id === 'coal') {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 14); c.strokeStyle = '#6b4a2a'; c.lineWidth = 3; c.stroke();
      c.beginPath(); c.moveTo(-10, 14); c.lineTo(10, 14); c.lineTo(8, 28); c.lineTo(-8, 28); c.closePath(); c.fillStyle = '#5a5f68'; c.fill(); outline(c);
      c.fillStyle = '#1a1a1a'; for (const [x, y] of [[-4, 14], [2, 12], [5, 15], [-1, 16]]) { c.beginPath(); c.arc(x, y, 3, 0, Math.PI * 2); c.fill(); }
    } else if (id === 'pot') {
      c.beginPath(); c.moveTo(-8, 2); c.lineTo(0, 0); c.lineTo(8, 2); c.strokeStyle = '#3c2a1a'; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = '#d9584a'; for (const [x, y] of [[-5, 8], [5, 7], [0, 5]]) { c.beginPath(); c.arc(x, y, 4, 0, Math.PI * 2); c.fill(); }
      c.beginPath(); c.moveTo(-10, 11); c.lineTo(10, 11); c.lineTo(7, 28); c.lineTo(-7, 28); c.closePath(); c.fillStyle = '#c0683a'; c.fill(); outline(c);
    } else if (id === 'birdhouse') {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 4); c.strokeStyle = '#3c2a1a'; c.lineWidth = 2; c.stroke();
      c.beginPath(); c.moveTo(-14, 13); c.lineTo(0, 3); c.lineTo(14, 13); c.closePath(); c.fillStyle = '#9b3d2e'; c.fill(); outline(c);
      c.beginPath(); c.rect(-10, 13, 20, 17); c.fillStyle = '#d9a873'; c.fill(); outline(c);
      c.beginPath(); c.arc(0, 20, 3.5, 0, Math.PI * 2); c.fillStyle = '#2a1608'; c.fill();
    } else if (id === 'lantern') {
      item(c, 'lamp');
    } else if (id === 'mailbag') {
      const wet = Math.max(0, Math.min(1, f || 0));
      c.beginPath(); c.moveTo(-6, 6); c.quadraticCurveTo(0, -4, 6, 6); c.strokeStyle = '#4a3520'; c.lineWidth = 2.5; c.stroke();
      c.beginPath(); c.moveTo(-13, 7); c.lineTo(13, 7); c.lineTo(14, 27); c.quadraticCurveTo(0, 31, -14, 27); c.closePath();
      c.fillStyle = `rgb(${Math.round(160 - 60 * wet)},${Math.round(120 - 45 * wet)},${Math.round(70 - 20 * wet)})`; c.fill(); outline(c);
      c.fillStyle = '#c0392b'; c.fillRect(-4, 13, 8, 6);
    } else if (id === 'sign') {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 8); c.strokeStyle = '#4a4f57'; c.lineWidth = 2.5; c.stroke();
      c.beginPath(); c.rect(-15, 8, 30, 16); c.fillStyle = '#2f5e8a'; c.fill(); outline(c);
      c.fillStyle = '#f1e6d2'; c.font = '700 7px system-ui'; c.textAlign = 'center'; c.fillText('STRAAT', 0, 19);
    } else if (id === 'toolbox') {
      item(c, 'box');
    } else if (id === 'tyre') {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 4); c.strokeStyle = '#4a4f57'; c.lineWidth = 2; c.stroke();
      c.beginPath(); c.arc(0, 17, 13, 0, Math.PI * 2); c.fillStyle = '#222831'; c.fill(); outline(c);
      c.beginPath(); c.arc(0, 17, 6, 0, Math.PI * 2); c.fillStyle = '#9aa3ad'; c.fill(); outline(c);
    }
    c.restore();
  }

  root.Pilo = { draw, part, item, LAYOUT, materials, totalForStage, STAGES, PAL };
})(window);
