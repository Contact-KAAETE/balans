/* Balans — rendering, input and HUD. */
(function () {
  'use strict';
  const { Constraint, Vector } = Matter;
  const S = window.BalansSim;
  const DEG = S.DEG;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const $ = id => document.getElementById(id);

  // View box in world units that must always be visible.
  const VIEW = { x0: -310, x1: 310, y0: -170, y1: 235 };
  const FLOOR_Y = 230;
  const DEPTH = { x: 7, y: -7 }; // 2.5D extrusion offset in world units

  const COL = {
    cyan: '#3ef0ff', green: '#39ff88', yellow: '#ffe14d', red: '#ff3355', magenta: '#ff4fd8',
    ink: '#d8e6f5', dim: '#6d7f96',
  };

  let level = S.LEVELS[0];
  let placements = [];     // [{slot, part}]
  let sim = null;
  let phase = 'build';     // build | run | done
  let selectedPart = null;
  let drag = null;         // {part, x, y, moved}
  let endTimer = 0;
  let cam = { s: 1, ox: 0, oy: 0, dpr: 1, w: 0, h: 0 };
  let particles = [];
  let lastT = performance.now(), acc = 0, clock = 0;
  const FIXED = 1000 / 60;
  // Glow (shadowBlur) is costly on phones: use less of it and a lower pixel ratio on touch devices.
  const TOUCH = matchMedia('(pointer: coarse)').matches;
  const FX = TOUCH ? 0.35 : 1;

  // ---------- helpers ----------
  const lerp = (a, b, t) => a + (b - a) * t;
  function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  const RG = hexToRgb(COL.green), RY = hexToRgb(COL.yellow), RR = hexToRgb(COL.red);
  function stressColor(s, a = 1) {
    s = Math.max(0, Math.min(1, s));
    const [c0, c1, t] = s < 0.5 ? [RG, RY, s / 0.5] : [RY, RR, (s - 0.5) / 0.5];
    return `rgba(${lerp(c0[0], c1[0], t) | 0},${lerp(c0[1], c1[1], t) | 0},${lerp(c0[2], c1[2], t) | 0},${a})`;
  }
  const spent = () => placements.reduce((t, p) => t + level.parts.find(q => q.id === p.part).cost, 0);
  const W2S = (x, y) => ({ x: cam.ox + x * cam.s, y: cam.oy + y * cam.s });
  const S2W = (x, y) => ({ x: (x - cam.ox) / cam.s, y: (y - cam.oy) / cam.s });

  function slotWorld(slot) {
    const b = sim.beam;
    return Vector.add(b.position, Vector.rotate({ x: slot.x, y: 7 }, b.angle));
  }

  // ---------- layout ----------
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, TOUCH ? 1.5 : 2);
    const w = window.innerWidth, h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const top = $('budget').getBoundingClientRect().bottom + 6;
    const trayH = $('tray').getBoundingClientRect().height;
    document.documentElement.style.setProperty('--tray-h', trayH + 'px');
    const bottom = h - trayH - 34;
    const availW = w - 16, availH = Math.max(120, bottom - top);
    const s = Math.min(availW / (VIEW.x1 - VIEW.x0), availH / (VIEW.y1 - VIEW.y0));
    cam = {
      s, dpr, w, h, top,
      ox: w / 2 - ((VIEW.x0 + VIEW.x1) / 2) * s,
      oy: top + availH / 2 - ((VIEW.y0 + VIEW.y1) / 2) * s,
    };
  }

  // ---------- game flow ----------
  function rebuild() {
    sim = S.createSim(level, placements);
    phase = 'build';
    endTimer = 0;
    updateHud();
  }

  function place(partId) {
    const part = level.parts.find(p => p.id === partId);
    const slot = level.slots[0];
    const current = placements.find(p => p.slot === slot.id);
    const refund = current ? level.parts.find(q => q.id === current.part).cost : 0;
    if (level.budget - spent() + refund < part.cost) { flashBudget('deny'); return false; }
    placements = placements.filter(p => p.slot !== slot.id);
    placements.push({ slot: slot.id, part: partId });
    selectedPart = null;
    flashBudget('pulse');
    rebuild();
    return true;
  }
  function removeAt(slotId) {
    placements = placements.filter(p => p.slot !== slotId);
    flashBudget('pulse');
    rebuild();
  }
  function flashBudget(cls) {
    const el = $('budget'); el.classList.remove('pulse', 'deny'); void el.offsetWidth; el.classList.add(cls);
  }

  function start() {
    if (phase !== 'build') return;
    phase = 'run';
    selectedPart = null;
    updateHud();
  }
  function reset() {
    $('overlay').hidden = true;
    rebuild();
  }

  function finish() {
    phase = 'done';
    const won = sim.state === 'won';
    const green = sim.greenTime / level.duration;
    const left = level.budget - spent();
    let stars = 0;
    if (won) { stars = 1; if (green >= 0.7) stars = 2; if (green >= 0.85 && left >= level.budget / 2) stars = 3; }
    const card = $('overlay').querySelector('.card');
    card.className = 'card ' + (won ? 'win' : 'lose');
    $('ov-kicker').textContent = 'LEVEL ' + level.id;
    $('ov-title').textContent = won ? 'Kern gestabiliseerd' : 'Kern verloren';
    $('ov-stars').innerHTML = won ? [0, 1, 2].map(i => `<span class="${i < stars ? '' : 'off'}">★</span>`).join('') : '';
    let txt;
    if (won) txt = `${Math.round(green * 100)}% van de tijd in balans · ${left} budget over.`;
    else if (!placements.length) txt = 'De kern ligt rechts van de as en de bries drukt op de rechtervleugel. Hang links een contragewicht.';
    else if (sim.beam.angle > 0) txt = 'Te licht: de rechterkant zakt nog door. Probeer een zwaarder contragewicht.';
    else txt = 'Te zwaar: de linkerkant slaat door. Probeer een lichter contragewicht.';
    $('ov-text').textContent = txt;
    $('ov-next').hidden = !won;
    $('overlay').hidden = false;
  }

  // ---------- HUD ----------
  function updateHud() {
    const left = level.budget - spent();
    $('budget-left').textContent = left;
    $('budget-max').textContent = level.budget;
    const f = $('budget-fill');
    f.style.width = (left / level.budget * 100) + '%';
    f.style.background = left / level.budget < 0.25 ? COL.red : left / level.budget < 0.5 ? COL.yellow : COL.cyan;
    $('btn-start').disabled = phase !== 'build';
    $('hint').hidden = phase !== 'build';
    $('meter').hidden = phase === 'build';
    $('hint').innerHTML = placements.length
      ? 'Klaar? Druk op <b>START</b> en laat de bries waaien'
      : selectedPart ? 'Tik op het oplichtende <b>ankerpunt</b> links' : 'Sleep een contragewicht naar het oplichtende <b>ankerpunt</b>';
    for (const el of document.querySelectorAll('.part')) {
      const p = level.parts.find(q => q.id === el.dataset.part);
      const used = placements.some(x => x.part === p.id);
      const cur = placements[0] ? level.parts.find(q => q.id === placements[0].part).cost : 0;
      el.classList.toggle('used', used);
      el.classList.toggle('sel', selectedPart === p.id);
      el.classList.toggle('cant', phase !== 'build' || (!used && level.budget - spent() + cur < p.cost));
      el.querySelector('.badge').textContent = used ? '●' : '';
    }
  }

  function buildTray() {
    const wrap = $('parts'); wrap.innerHTML = '';
    for (const p of level.parts) {
      const el = document.createElement('div');
      el.className = 'part'; el.dataset.part = p.id;
      el.innerHTML = `<span class="badge"></span><canvas width="68" height="68"></canvas><span class="nm">${p.size} · ${p.mass.toFixed(1).replace('.', ',')} kg</span><span class="cost">${p.cost}</span>`;
      el.title = `${p.label} ${p.size}`;
      const c = el.querySelector('canvas').getContext('2d');
      c.translate(34, 34);
      drawWeightIcon(c, p, 1.4 * (p.r / 21) + 0.3);
      el.addEventListener('pointerdown', e => {
        if (phase !== 'build') return;
        e.preventDefault();
        drag = { part: p.id, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, el };
        try { el.releasePointerCapture(e.pointerId); } catch (_) {}
      });
      wrap.appendChild(el);
    }
  }

  function drawWeightIcon(c, p, scale) {
    c.save(); c.scale(scale, scale);
    c.shadowColor = COL.magenta; c.shadowBlur = 8;
    hexPath(c, 0, 0, 16, Math.PI / 6);
    c.fillStyle = 'rgba(255,79,216,0.18)'; c.fill();
    c.strokeStyle = COL.magenta; c.lineWidth = 2; c.stroke();
    c.shadowBlur = 0; c.fillStyle = COL.ink; c.font = '700 11px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(p.size, 0, 1);
    c.restore();
  }

  // ---------- input on canvas ----------
  function slotHit(clientX, clientY, radiusPx) {
    const slot = level.slots[0];
    const sw = slotWorld(slot);
    const hangY = sw.y + 60;
    const a = W2S(sw.x, sw.y), b = W2S(sw.x, hangY);
    const d1 = Math.hypot(clientX - a.x, clientY - a.y), d2 = Math.hypot(clientX - b.x, clientY - b.y);
    return Math.min(d1, d2) < radiusPx ? slot : null;
  }

  window.addEventListener('pointermove', e => {
    if (!drag) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (Math.hypot(drag.x - drag.sx, drag.y - drag.sy) > 8) drag.moved = true;
  });
  window.addEventListener('pointerup', e => {
    if (drag) {
      const d = drag; drag = null;
      if (d.moved) {
        if (slotHit(e.clientX, e.clientY, 70)) place(d.part);
      } else {
        selectedPart = selectedPart === d.part ? null : d.part;
        updateHud();
      }
      return;
    }
  });
  canvas.addEventListener('pointerdown', e => {
    if (phase !== 'build') return;
    const slot = slotHit(e.clientX, e.clientY, 54);
    if (!slot) { if (selectedPart) { selectedPart = null; updateHud(); } return; }
    if (selectedPart) place(selectedPart);
    else if (placements.some(p => p.slot === slot.id)) removeAt(slot.id);
  });
  $('btn-start').addEventListener('click', start);
  $('btn-reset').addEventListener('click', reset);
  $('ov-retry').addEventListener('click', reset);
  $('ov-next').addEventListener('click', () => {
    $('ov-text').textContent = 'Level 2 komt eraan: twee slots, wisselende wind en steunbalken.';
  });
  window.addEventListener('keydown', e => {
    if (e.key === ' ' || e.key === 'Enter') start();
    if (e.key === 'r') reset();
  });

  // ---------- drawing ----------
  function hexPath(c, x, y, r, rot = 0) {
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = rot + i * Math.PI / 3;
      const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      i ? c.lineTo(px, py) : c.moveTo(px, py);
    }
    c.closePath();
  }
  function polyPath(c, verts, dx = 0, dy = 0) {
    c.beginPath();
    verts.forEach((v, i) => (i ? c.lineTo(v.x + dx, v.y + dy) : c.moveTo(v.x + dx, v.y + dy)));
    c.closePath();
  }
  // Extruded convex polygon: back face, side edges, front face.
  function prism(verts, front, back, edge, glow, lw = 2) {
    const dx = DEPTH.x, dy = DEPTH.y;
    polyPath(ctx, verts, dx, dy); ctx.fillStyle = back; ctx.fill();
    ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath();
    for (const v of verts) { ctx.moveTo(v.x, v.y); ctx.lineTo(v.x + dx, v.y + dy); }
    ctx.stroke();
    polyPath(ctx, verts); ctx.fillStyle = front; ctx.fill();
    ctx.shadowColor = glow; ctx.shadowBlur = FX * 14; ctx.strokeStyle = glow; ctx.lineWidth = lw; ctx.stroke();
    ctx.shadowBlur = FX * 0;
  }

  function drawBackground() {
    const { w, h } = cam;
    const g = ctx.createRadialGradient(w / 2, h * 0.45, 10, w / 2, h * 0.45, Math.max(w, h) * 0.75);
    g.addColorStop(0, '#0c1424'); g.addColorStop(1, '#03050a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

    // Perspective floor grid (2.5D).
    const fy = W2S(0, FLOOR_Y).y;
    const hz = W2S(0, -40).y;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, fy, w, h - fy); ctx.clip();
    const fg = ctx.createLinearGradient(0, fy, 0, h);
    fg.addColorStop(0, 'rgba(62,240,255,0.10)'); fg.addColorStop(1, 'rgba(62,240,255,0)');
    ctx.fillStyle = fg; ctx.fillRect(0, fy, w, h - fy);
    ctx.strokeStyle = 'rgba(62,240,255,0.10)'; ctx.lineWidth = 1;
    const vx = w / 2;
    for (let i = -14; i <= 14; i++) {
      ctx.beginPath(); ctx.moveTo(vx + i * 60 * cam.s, fy); ctx.lineTo(vx + i * 260 * cam.s, h + 40); ctx.stroke();
    }
    for (let k = 0; k < 7; k++) {
      const y = fy + Math.pow(k / 6, 1.8) * (h - fy);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(62,240,255,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, fy); ctx.lineTo(w, fy); ctx.stroke();
    void hz;
  }

  function drawPylon() {
    // Tall triangular pylon from floor to the axis.
    const top = W2S(0, 6), bl = W2S(-46, FLOOR_Y), br = W2S(46, FLOOR_Y);
    const verts = [top, br, bl];
    prism(verts, 'rgba(18,26,40,0.95)', 'rgba(10,14,22,0.95)', 'rgba(62,240,255,0.18)', 'rgba(62,240,255,0.35)', 1.5);
  }

  function drawAnchor(x, y, r, color, t, strong) {
    const p = W2S(x, y);
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
    ctx.save();
    ctx.shadowColor = color; ctx.shadowBlur = FX * strong ? 22 : 12;
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p.x, p.y, r * cam.s, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 0.25 + 0.5 * pulse;
    ctx.beginPath(); ctx.arc(p.x, p.y, (r + 5 + pulse * 6) * cam.s, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.42 * cam.s, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function beamStress() {
    return Math.min(1, Math.pow(Math.abs(sim.beam.angle / DEG) / level.failAngle, 1.2) * 1.05);
  }

  function drawBeam() {
    const verts = sim.beam.vertices.map(v => W2S(v.x, v.y));
    const s = beamStress();
    const c = stressColor(s);
    prism(verts, 'rgba(14,22,34,0.95)', 'rgba(8,12,20,0.95)', 'rgba(62,240,255,0.2)', c, 2);
    // Inner stress line along the beam.
    const a = W2S(...xy(Vector.add(sim.beam.position, Vector.rotate({ x: -level.beamHalf + 8, y: 0 }, sim.beam.angle))));
    const b = W2S(...xy(Vector.add(sim.beam.position, Vector.rotate({ x: level.beamHalf - 8, y: 0 }, sim.beam.angle))));
    const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    g.addColorStop(0, stressColor(s, 0.9)); g.addColorStop(0.5, stressColor(s * 0.35, 0.9)); g.addColorStop(1, stressColor(s, 0.9));
    ctx.strokeStyle = g; ctx.lineWidth = Math.max(1.5, 3 * cam.s);
    ctx.shadowColor = c; ctx.shadowBlur = FX * 10;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.shadowBlur = FX * 0;
  }
  const xy = v => [v.x, v.y];

  function drawStruts(kinds) {
    for (const k of sim.struts) {
      if (k.broken || !kinds.includes(k.kind)) continue;
      const a = W2S(...xy(Constraint.pointAWorld(k))), b = W2S(...xy(Constraint.pointBWorld(k)));
      const c = stressColor(k.stress);
      // depth copy
      ctx.strokeStyle = 'rgba(62,240,255,0.12)'; ctx.lineWidth = Math.max(2, 4 * cam.s);
      ctx.beginPath(); ctx.moveTo(a.x + DEPTH.x * cam.s, a.y + DEPTH.y * cam.s); ctx.lineTo(b.x + DEPTH.x * cam.s, b.y + DEPTH.y * cam.s); ctx.stroke();
      ctx.shadowColor = c; ctx.shadowBlur = FX * 12;
      ctx.strokeStyle = c; ctx.lineWidth = Math.max(2, 5 * cam.s);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.shadowBlur = FX * 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = Math.max(0.8, 1.2 * cam.s);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      for (const p of [a, b]) {
        ctx.fillStyle = '#0b1220'; ctx.strokeStyle = c; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(2.5, 5 * cam.s), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
  }

  function drawCore(t) {
    const core = sim.core;
    const verts = core.vertices.map(v => W2S(v.x, v.y));
    const cpos = W2S(core.position.x, core.position.y);
    const r = level.core.r * cam.s;
    // halo
    const halo = ctx.createRadialGradient(cpos.x, cpos.y, 0, cpos.x, cpos.y, r * 2.6);
    halo.addColorStop(0, 'rgba(62,240,255,0.30)'); halo.addColorStop(1, 'rgba(62,240,255,0)');
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cpos.x, cpos.y, r * 2.6, 0, Math.PI * 2); ctx.fill();
    prism(verts, 'rgba(40,120,160,0.28)', 'rgba(20,60,90,0.35)', 'rgba(62,240,255,0.45)', COL.cyan, 2.5);
    // inner facets
    ctx.strokeStyle = 'rgba(200,250,255,0.5)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i], w = verts[(i + 2) % verts.length];
      ctx.moveTo(v.x, v.y); ctx.lineTo(w.x, w.y);
    }
    ctx.stroke();
    const pulse = 0.6 + 0.4 * Math.sin(t * 2.4);
    const inner = ctx.createRadialGradient(cpos.x, cpos.y, 0, cpos.x, cpos.y, r * 0.7);
    inner.addColorStop(0, `rgba(255,255,255,${0.9 * pulse})`); inner.addColorStop(1, 'rgba(62,240,255,0)');
    ctx.fillStyle = inner; ctx.beginPath(); ctx.arc(cpos.x, cpos.y, r * 0.7, 0, Math.PI * 2); ctx.fill();
  }

  function drawWeights() {
    for (const w of sim.weights) {
      const verts = w.body.vertices.map(v => W2S(v.x, v.y));
      prism(verts, 'rgba(255,79,216,0.16)', 'rgba(120,30,100,0.35)', 'rgba(255,79,216,0.35)', COL.magenta, 2);
      const p = W2S(w.body.position.x, w.body.position.y);
      ctx.fillStyle = COL.ink; ctx.font = `700 ${Math.max(10, 14 * cam.s)}px system-ui`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(w.part.size, p.x, p.y + 1);
    }
  }

  function drawSlots(t) {
    if (phase !== 'build') return;
    for (const slot of level.slots) {
      const filled = placements.some(p => p.slot === slot.id);
      const sw = slotWorld(slot);
      const strong = !!(drag && drag.moved) || !!selectedPart;
      if (!filled) {
        // ghost of a hanging weight
        const g = W2S(sw.x, sw.y + 60 + 14);
        ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(62,240,255,0.45)'; ctx.lineWidth = 1.5;
        const a = W2S(sw.x, sw.y);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(g.x, g.y - 16 * cam.s); ctx.stroke();
        hexPath(ctx, g.x, g.y, 17 * cam.s, Math.PI / 6); ctx.stroke();
        ctx.restore();
      }
      drawAnchor(sw.x, sw.y, filled ? 6 : 9, filled ? COL.magenta : COL.cyan, t, strong && !filled);
    }
  }

  // Wind: streak particles plus edge indicators on the windward edge.
  function updateParticles(dt, strength) {
    const d = sim.windDir;
    const want = Math.round((26 + 50 * strength) * (TOUCH ? 0.6 : 1));
    while (particles.length < want) particles.push(newParticle(true));
    for (const p of particles) {
      const sp = (260 + 520 * strength) * p.v;
      p.x += d.x * sp * dt; p.y += d.y * sp * dt * 0.55;
      p.life -= dt;
    }
    particles = particles.filter(p => p.life > 0 && p.x > VIEW.x0 - 120 && p.y < FLOOR_Y);
  }
  function newParticle(anywhere) {
    const x = anywhere ? lerp(VIEW.x0, VIEW.x1 + 200, Math.random()) : VIEW.x1 + 40 + Math.random() * 200;
    return { x, y: lerp(VIEW.y0 - 60, FLOOR_Y - 40, Math.random()), v: 0.6 + Math.random() * 0.7, len: 18 + Math.random() * 40, life: 2 + Math.random() * 3 };
  }
  function drawParticles(strength) {
    const d = sim.windDir;
    ctx.lineCap = 'round';
    for (const p of particles) {
      const a = W2S(p.x, p.y), b = W2S(p.x - d.x * p.len, p.y - d.y * p.len * 0.55);
      ctx.strokeStyle = `rgba(160,240,255,${0.08 + 0.22 * strength * p.v})`;
      ctx.lineWidth = Math.max(1, 1.6 * cam.s);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
  }
  function drawWindEdge(strength, t) {
    const right = level.wind.from === 'right';
    const x = right ? cam.w - 14 : 14;
    const cy = Math.max(W2S(0, -95).y, cam.top + 90);
    const dir = right ? -1 : 1;
    const tilt = level.wind.angle * DEG;
    // gauge bar
    const gh = 90;
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(x - 2, cy - gh / 2, 4, gh);
    ctx.fillStyle = COL.cyan; ctx.shadowColor = COL.cyan; ctx.shadowBlur = FX * 10;
    const fill = gh * Math.min(1, strength);
    ctx.fillRect(x - 2, cy + gh / 2 - fill, 4, fill);
    ctx.shadowBlur = FX * 0;
    // chevrons travelling inward
    for (let i = 0; i < 3; i++) {
      const ph = ((t * (0.6 + strength) + i / 3) % 1);
      const cx = x + dir * (20 + ph * 46);
      const yy = cy - 30 + i * 30;
      ctx.save(); ctx.translate(cx, yy); ctx.rotate(right ? -tilt : tilt);
      ctx.globalAlpha = (1 - ph) * (0.35 + 0.65 * strength);
      ctx.strokeStyle = COL.cyan; ctx.lineWidth = 3; ctx.shadowColor = COL.cyan; ctx.shadowBlur = FX * 12;
      ctx.beginPath(); ctx.moveTo(-dir * 5, -10); ctx.lineTo(dir * 7, 0); ctx.lineTo(-dir * 5, 10); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(dir * 7, 0); ctx.lineTo(-dir * 16, 0); ctx.globalAlpha *= 0.5; ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = COL.dim; ctx.font = '600 10px system-ui'; ctx.textAlign = right ? 'right' : 'left';
    const label = strength < 0.45 ? 'ZWAK' : strength < 0.75 ? 'MATIG' : 'VLAAG';
    ctx.fillText('WIND', x + dir * 6, cy - gh / 2 - 18);
    ctx.fillStyle = COL.cyan; ctx.fillText(label + (right ? ' ←' : ' →'), x + dir * 6, cy - gh / 2 - 6);
  }

  function drawDragGhost() {
    if (!drag || !drag.moved) return;
    const p = level.parts.find(q => q.id === drag.part);
    ctx.save(); ctx.translate(drag.x, drag.y - 30);
    ctx.globalAlpha = 0.9;
    drawWeightIcon(ctx, p, Math.max(0.9, cam.s * p.r / 16 * 1.4));
    ctx.restore();
    const over = slotHit(drag.x, drag.y, 70);
    if (over) {
      const sw = slotWorld(over); const a = W2S(sw.x, sw.y);
      ctx.strokeStyle = COL.cyan; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(drag.x, drag.y - 30); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  function drawTiltGauge() {
    // Small arc over the axis showing the beam angle against the safe band.
    const c = W2S(0, -140);
    const R = 34 * Math.max(0.8, cam.s);
    const fa = level.failAngle * DEG, ga = level.greenAngle * DEG;
    const base = -Math.PI / 2;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,51,85,0.35)';
    ctx.beginPath(); ctx.arc(c.x, c.y, R, base - fa * 2.2, base + fa * 2.2); ctx.stroke();
    ctx.strokeStyle = 'rgba(57,255,136,0.6)';
    ctx.beginPath(); ctx.arc(c.x, c.y, R, base - ga * 2.2, base + ga * 2.2); ctx.stroke();
    const a = base + sim.beam.angle * 2.2;
    ctx.strokeStyle = stressColor(beamStress()); ctx.lineWidth = 2; ctx.shadowColor = ctx.strokeStyle; ctx.shadowBlur = FX * 8;
    ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x + Math.cos(a) * (R + 6), c.y + Math.sin(a) * (R + 6)); ctx.stroke();
    ctx.shadowBlur = FX * 0;
  }

  function render(t) {
    ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
    drawBackground();
    const strength = phase === 'build' ? 0.35 : Math.max(0, sim.windForce / (level.wind.base * (1 + level.wind.gust)));
    drawParticles(strength);
    drawPylon();
    drawStruts(['hanger']);
    drawWeights();
    drawBeam();
    drawStruts(['leg', 'brace']);
    drawCore(t);
    drawAnchor(0, 0, 8, COL.cyan, t, false);   // axis
    drawSlots(t);
    drawTiltGauge();
    drawWindEdge(strength, t);
    drawDragGhost();
    return strength;
  }

  // ---------- loop ----------
  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now; clock += dt;
    if (phase === 'run' || (phase === 'done' && sim.state === 'lost')) {
      acc += dt * 1000;
      let n = 0;
      while (acc >= FIXED && n < 4) { S.step(sim, FIXED); acc -= FIXED; n++; }
      if (n === 4) acc = 0;
    } else acc = 0;

    if (phase === 'run') {
      const st = S.stabilityPct(sim);
      $('stab-fill').style.width = st + '%';
      $('stab-fill').style.background = stressColor(1 - st / 100);
      $('stab-num').textContent = Math.round(st) + '%';
      $('timer').textContent = Math.max(0, level.duration - sim.t).toFixed(1) + 's';
      if (sim.state !== 'running') {
        endTimer += dt;
        if (sim.state === 'won' || endTimer > 1.6) finish();
      }
    }
    const strength = render(clock);
    updateParticles(dt, strength);
    requestAnimationFrame(frame);
  }

  // ---------- boot ----------
  buildTray();
  rebuild();
  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 150));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
  // Debug/test hooks.
  window.__balans = {
    place, start, reset, get sim() { return sim; }, get phase() { return phase; },
  };
  requestAnimationFrame(frame);
})();
