/* Pilo, the balance bot: drawn procedurally so he stays crisp at any size.
   Local units, origin = centre of the physics core body, y down. Height about 140 units. */
(function (root) {
  'use strict';
  const BRASS = '#c8893a', BRASS_D = '#7a4b1c', BRASS_L = '#f0bf6a';
  const CREAM = '#efe6d2', CREAM_D = '#b9ad94';
  const TEAL = '#2f7f86', TEAL_D = '#1b4c52';
  const CYAN = '#3ef0ff', INK = '#1a1410';

  // Where each detachable part sits on the intact bot.
  const LAYOUT = {
    wheel: { x: 0, y: 26 }, body: { x: 0, y: -14 }, head: { x: 0, y: -62 },
    prop: { x: 0, y: -99 }, armL: { x: -22, y: -22 }, armR: { x: 22, y: -22 },
  };

  function spring(c, x, y0, y1, w, turns) {
    c.beginPath(); c.moveTo(x, y0);
    for (let i = 1; i <= turns * 2; i++) c.lineTo(x + (i % 2 ? w : -w), y0 + (y1 - y0) * i / (turns * 2 + 1));
    c.lineTo(x, y1);
    c.strokeStyle = '#9aa3ad'; c.lineWidth = 2.2; c.stroke();
  }
  function outline(c) { c.strokeStyle = INK; c.lineWidth = 2.4; c.stroke(); }

  function wheel(c, o) {
    c.beginPath(); c.arc(0, 0, 11, 0, Math.PI * 2); c.fillStyle = '#222831'; c.fill(); outline(c);
    c.beginPath(); c.arc(0, 0, 5, 0, Math.PI * 2); c.fillStyle = BRASS; c.fill();
    c.save(); c.rotate(o.spin || 0); c.strokeStyle = BRASS_D; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(-4, 0); c.lineTo(4, 0); c.moveTo(0, -4); c.lineTo(0, 4); c.stroke(); c.restore();
    // brass fork
    c.beginPath(); c.moveTo(-12, -6); c.quadraticCurveTo(0, -18, 12, -6); c.lineWidth = 4; c.strokeStyle = BRASS; c.stroke();
  }

  function body(c, o) {
    // brass lower shell + teal upper
    c.beginPath(); c.ellipse(0, 0, 25, 22, 0, 0, Math.PI * 2); c.fillStyle = TEAL; c.fill();
    c.save(); c.clip();
    c.fillStyle = BRASS; c.fillRect(-30, 6, 60, 30);
    c.fillStyle = BRASS_L; c.globalAlpha = 0.5; c.fillRect(-30, 6, 60, 2.5); c.globalAlpha = 1;
    c.restore();
    c.beginPath(); c.ellipse(0, 0, 25, 22, 0, 0, Math.PI * 2); outline(c);
    // gyro window
    const r = 11;
    c.beginPath(); c.roundRect ? c.roundRect(-13, -12, 26, 22, 5) : c.rect(-13, -12, 26, 22);
    c.fillStyle = '#0b1a22'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = BRASS; c.stroke();
    const g = c.createRadialGradient(0, -1, 0, 0, -1, r);
    const glow = o.coreColor || CYAN;
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, glow); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.beginPath(); c.arc(0, -1, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = glow; c.lineWidth = 1.4;
    const t = o.time || 0;
    c.beginPath(); c.ellipse(0, -1, 8, 8 * Math.abs(Math.cos(t * 3)), 0, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.ellipse(0, -1, 8 * Math.abs(Math.sin(t * 2.2)), 8, 0, 0, Math.PI * 2); c.stroke();
  }

  function arm(c, side, o) {
    // hose from shoulder (0,0) to an orb that swings against the tilt
    const sw = o.armSwing || 0;
    const ex = side * 27, ey = 30 + sw * side * 14;
    const col = side < 0 ? o.armColL : o.armColR;
    c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(side * 26, -8, ex, ey - 9);
    if (col) { c.save(); c.strokeStyle = col; c.lineWidth = 11; c.globalAlpha = 0.55; c.shadowColor = col; c.shadowBlur = 12 * (o.fx || 1); c.stroke(); c.restore(); }
    c.strokeStyle = INK; c.lineWidth = 6.5; c.stroke();
    c.strokeStyle = col || '#9aa3ad'; c.lineWidth = 4; c.stroke();
    c.beginPath(); c.arc(ex, ey, 9, 0, Math.PI * 2);
    const g = c.createLinearGradient(0, ey - 9, 0, ey + 9);
    g.addColorStop(0, BRASS); g.addColorStop(0.5, BRASS); g.addColorStop(0.51, CYAN); g.addColorStop(1, '#bff9ff');
    c.fillStyle = g; c.fill(); outline(c);
    c.save(); c.globalAlpha = 0.5; c.shadowColor = CYAN; c.shadowBlur = 10 * (o.fx || 1);
    c.beginPath(); c.arc(ex, ey + 3, 5, 0, Math.PI); c.fillStyle = CYAN; c.fill(); c.restore();
    // shoulder cap
    c.beginPath(); c.arc(0, 0, 5, 0, Math.PI * 2); c.fillStyle = BRASS; c.fill(); outline(c);
    if (o.held) o.held(c, side, ex, ey);
  }

  function head(c, o) {
    // ears
    for (const s of [-1, 1]) {
      c.beginPath(); c.ellipse(s * 27, 2, 5, 8, 0, 0, Math.PI * 2); c.fillStyle = BRASS; c.fill(); outline(c);
    }
    // dome
    c.beginPath(); c.arc(0, 0, 27, Math.PI * 0.95, Math.PI * 2.05); c.lineTo(24, 18); c.quadraticCurveTo(0, 24, -24, 18); c.closePath();
    const g = c.createRadialGradient(-8, -10, 4, 0, 0, 32);
    g.addColorStop(0, '#fffaf0'); g.addColorStop(1, CREAM_D);
    c.fillStyle = g; c.fill(); outline(c);
    // brass rim + top cap
    c.beginPath(); c.moveTo(-24, 14); c.quadraticCurveTo(0, 21, 24, 14); c.lineWidth = 4; c.strokeStyle = BRASS; c.stroke();
    c.beginPath(); c.arc(0, -26, 6, Math.PI, 0); c.fillStyle = BRASS; c.fill(); outline(c);
    face(c, o);
    level(c, o);
  }

  function face(c, o) {
    const mood = o.mood || 'calm';
    for (const s of [-1, 1]) {
      const ex = s * 11, ey = 2;
      c.beginPath(); c.arc(ex, ey, 8.5, 0, Math.PI * 2); c.fillStyle = BRASS; c.fill(); outline(c);
      c.beginPath(); c.arc(ex, ey, 6.2, 0, Math.PI * 2); c.fillStyle = '#e8fbff'; c.fill();
      if (mood === 'happy') {
        c.beginPath(); c.moveTo(ex - 4, ey + 1); c.lineTo(ex, ey - 3); c.lineTo(ex + 4, ey + 1); c.lineWidth = 2; c.strokeStyle = INK; c.stroke();
      } else if (mood === 'dizzy') {
        c.beginPath(); for (let a = 0; a < 12; a += 0.4) { const r = a * 0.45; c.lineTo(ex + Math.cos(a) * r, ey + Math.sin(a) * r); }
        c.strokeStyle = TEAL_D; c.lineWidth = 1.3; c.stroke();
      } else {
        const big = mood === 'panic' ? 5 : mood === 'worried' ? 4.4 : 4;
        const lx = (o.look || 0) * 1.5;
        c.beginPath(); c.arc(ex + lx, ey, big, 0, Math.PI * 2); c.fillStyle = '#1fb7c9'; c.fill();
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
      // sweat drops
      c.fillStyle = 'rgba(140,230,255,0.9)';
      for (const [x, y] of [[-30, -12], [31, -8]]) { c.beginPath(); c.moveTo(x, y - 5); c.quadraticCurveTo(x + 3, y, x, y + 2); c.quadraticCurveTo(x - 3, y, x, y - 5); c.fill(); }
    } else {
      c.beginPath(); c.moveTo(-5, 15); for (let i = 0; i <= 4; i++) c.lineTo(-5 + i * 2.5, 15 + (i % 2 ? -2 : 1)); c.stroke();
    }
  }

  // Spirit level on the head: the bubble shows the real tilt. Doubles as the game's tilt gauge.
  function level(c, o) {
    c.save(); c.translate(13, -21); c.rotate(-0.35);
    c.beginPath(); c.roundRect ? c.roundRect(-11, -4.5, 22, 9, 4.5) : c.rect(-11, -4.5, 22, 9);
    const st = o.stress || 0;
    const col = st < 0.5 ? '#7dff9a' : st < 0.8 ? '#ffe14d' : '#ff5a6e';
    c.fillStyle = col; c.globalAlpha = 0.85; c.fill(); c.globalAlpha = 1; outline(c);
    c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(-3, -4); c.lineTo(-3, 4); c.moveTo(3, -4); c.lineTo(3, 4); c.stroke();
    const bx = Math.max(-7, Math.min(7, (o.bubble || 0) * 7));
    c.beginPath(); c.ellipse(bx, -0.5, 3.2, 2.4, 0, 0, Math.PI * 2); c.fillStyle = 'rgba(255,255,255,0.9)'; c.fill();
    c.restore();
  }

  function prop(c, o) {
    spring(c, 0, 10, 0, 3, 2);
    const a = o.propAngle || 0;
    c.save();
    for (const k of [0, Math.PI]) {
      const s = Math.cos(a + k);
      c.beginPath(); c.ellipse(s * 13, 0, Math.abs(s) * 13 + 1, 3, 0, 0, Math.PI * 2);
      c.fillStyle = BRASS_L; c.fill(); c.strokeStyle = BRASS_D; c.lineWidth = 1.5; c.stroke();
    }
    c.beginPath(); c.arc(0, 0, 3.5, 0, Math.PI * 2); c.fillStyle = BRASS; c.fill(); outline(c);
    c.restore();
  }

  const PARTS = { wheel, body, head, prop, armL: (c, o) => arm(c, -1, o), armR: (c, o) => arm(c, 1, o) };

  function draw(c, o) {
    o = o || {};
    const bob = o.bob || 0;
    // foot spring and neck spring first
    spring(c, 0, 8, 17, 5, 3);
    spring(c, 0, -38 + bob, -33, 5, 2);
    spring(c, 0, -89 + bob, -85 + bob, 0, 0);
    part(c, 'wheel', LAYOUT.wheel.x, LAYOUT.wheel.y, 0, o);
    if (!o.noArmL) part(c, 'armL', LAYOUT.armL.x, LAYOUT.armL.y, 0, o);
    if (!o.noArmR) part(c, 'armR', LAYOUT.armR.x, LAYOUT.armR.y, 0, o);
    part(c, 'body', LAYOUT.body.x, LAYOUT.body.y, 0, o);
    part(c, 'head', LAYOUT.head.x, LAYOUT.head.y + bob, 0, o);
    part(c, 'prop', LAYOUT.prop.x, LAYOUT.prop.y + bob, 0, o);
  }
  function part(c, name, x, y, rot, o) {
    c.save(); c.translate(x, y); if (rot) c.rotate(rot); PARTS[name](c, o || {}); c.restore();
  }

  // Things Pilo can hold, drawn warm and simple. Origin = where the hand grips.
  function item(c, id, s) {
    c.save(); if (s) c.scale(s, s);
    if (id === 'nut') {
      c.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; c.lineTo(Math.cos(a) * 9, 10 + Math.sin(a) * 9); } c.closePath();
      c.fillStyle = '#a7adb5'; c.fill(); outline(c);
      c.beginPath(); c.arc(0, 10, 3.6, 0, Math.PI * 2); c.fillStyle = '#4a4f57'; c.fill();
    } else if (id === 'lamp') {
      c.beginPath(); c.arc(0, 2, 5, Math.PI, 0); c.strokeStyle = BRASS_D; c.lineWidth = 2; c.stroke();
      const g = c.createRadialGradient(0, 16, 1, 0, 16, 22); g.addColorStop(0, 'rgba(255,200,110,0.55)'); g.addColorStop(1, 'rgba(255,200,110,0)');
      c.fillStyle = g; c.beginPath(); c.arc(0, 16, 22, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.rect(-8, 5, 16, 4); c.fillStyle = BRASS; c.fill(); outline(c);
      c.beginPath(); c.rect(-7, 9, 14, 15); c.fillStyle = 'rgba(255,220,150,0.85)'; c.fill(); outline(c);
      c.beginPath(); c.ellipse(0, 17, 2.5, 4, 0, 0, Math.PI * 2); c.fillStyle = '#fff3c4'; c.fill();
      c.beginPath(); c.rect(-9, 24, 18, 4); c.fillStyle = BRASS; c.fill(); outline(c);
    } else if (id === 'box') {
      c.beginPath(); c.moveTo(-6, 6); c.lineTo(-6, 1); c.lineTo(6, 1); c.lineTo(6, 6); c.strokeStyle = '#2b2b2b'; c.lineWidth = 2.5; c.stroke();
      c.beginPath(); c.rect(-17, 6, 34, 20); c.fillStyle = '#c0392b'; c.fill(); outline(c);
      c.beginPath(); c.rect(-17, 6, 34, 6); c.fillStyle = '#e0533f'; c.fill(); outline(c);
      c.beginPath(); c.rect(-3, 11, 6, 4); c.fillStyle = BRASS; c.fill();
    }
    c.restore();
  }

  root.Pilo = { draw, part, item, LAYOUT };
})(window);
