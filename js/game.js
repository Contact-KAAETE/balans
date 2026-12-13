/* Balans — rendering, camera, effects, tutorial, input and HUD. */
(function () {
  'use strict';
  const { Constraint, Vector, Body, Composite } = Matter;
  const S = window.BalansSim;
  const DEG = S.DEG;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const $ = id => document.getElementById(id);

  // View box in world units that must always be visible at zoom 1.
  const VIEW = { x0: -310, x1: 310, y0: -185, y1: 235 };
  const FLOOR_Y = 230;
  const DEPTH = { x: 7, y: -7 }; // 2.5D extrusion offset in world units

  const COL = {
    cyan: '#3ef0ff', green: '#39ff88', yellow: '#ffe14d', red: '#ff3355', magenta: '#ff4fd8',
    ink: '#d8e6f5', dim: '#6d7f96', white: '#ffffff',
  };

  const FIXED = 1000 / 60;
  // Glow (shadowBlur) is costly on phones: use less of it and a lower pixel ratio on touch devices.
  const TOUCH = matchMedia('(pointer: coarse)').matches;
  const FX = TOUCH ? 0.35 : 1;
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let level = S.LEVELS[0];
  let placements = [];     // [{slot, part}]
  let sim = null;
  let phase = 'build';     // build | run | done
  let selectedPart = null;
  let drag = null;
  let cam = { base: 1, s: 1, ox: 0, oy: 0, dpr: 1, w: 0, h: 0, top: 0, cx: 0, cy: 0 };
  const view = { fx: 0, fy: (VIEW.y0 + VIEW.y1) / 2, zoom: 1, tfx: 0, tfy: (VIEW.y0 + VIEW.y1) / 2, tzoom: 1 };
  let particles = [];      // wind streaks
  let lastT = performance.now(), acc = 0, clock = 0;
  let timeScale = 1, targetScale = 1;

  // Effects state
  const fx = { parts: [], shards: [], sparks: [], rings: [], flash: 0, shake: 0, overload: 0, exploded: false, failAt: 0, winAt: 0, coreGone: false };

  // ---------- helpers ----------
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  const RG = hexToRgb(COL.green), RY = hexToRgb(COL.yellow), RR = hexToRgb(COL.red);
  function stressColor(s, a = 1) {
    s = Math.max(0, Math.min(1, s));
    const [c0, c1, t] = s < 0.5 ? [RG, RY, s / 0.5] : [RY, RR, (s - 0.5) / 0.5];
    return `rgba(${lerp(c0[0], c1[0], t) | 0},${lerp(c0[1], c1[1], t) | 0},${lerp(c0[2], c1[2], t) | 0},${a})`;
  }
  const partOf = id => level.parts.find(q => q.id === id);
  const spent = () => placements.reduce((t, p) => t + partOf(p.part).cost, 0);
  const W2S = (x, y) => ({ x: cam.ox + x * cam.s, y: cam.oy + y * cam.s });
  const xy = v => [v.x, v.y];

  function slotWorld(slot) {
    const b = sim.beam;
    return Vector.add(b.position, Vector.rotate({ x: slot.x, y: 7 }, b.angle));
  }

  // ---------- audio (tiny synth, no files) ----------
  let actx = null;
  function audio() {
    if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { actx = null; } }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(freq, dur, type = 'sine', vol = 0.15, slideTo) {
    const a = audio(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, a.currentTime);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + dur);
    g.gain.setValueAtTime(vol, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
    o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + dur + 0.02);
  }
  function boom() {
    const a = audio(); if (!a) return;
    const len = a.sampleRate * 1.4, buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5);
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(2400, a.currentTime);
    f.frequency.exponentialRampToValueAtTime(120, a.currentTime + 1.2);
    const g = a.createGain(); g.gain.value = 0.5;
    src.connect(f).connect(g).connect(a.destination); src.start();
    tone(90, 1.1, 'sine', 0.5, 30);
  }
  const sfx = {
    place: () => tone(660, 0.12, 'triangle', 0.12, 880),
    deny: () => tone(180, 0.18, 'square', 0.06, 120),
    start: () => { tone(330, 0.2, 'sine', 0.1, 660); },
    overload: () => tone(220, 0.7, 'sawtooth', 0.06, 1400),
    boom,
    win: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.5, 'sine', 0.12), i * 110)),
  };

  // ---------- layout & camera ----------
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, TOUCH ? 1.5 : 2);
    const w = window.innerWidth, h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const top = $('budget').getBoundingClientRect().bottom + 6;
    const trayH = $('tray').getBoundingClientRect().height;
    document.documentElement.style.setProperty('--tray-h', trayH + 'px');
    document.documentElement.style.setProperty('--hud-h', (top - 6) + 'px');
    const bottom = h - trayH - 34;
    const availW = w - 16, availH = Math.max(120, bottom - top);
    const base = Math.min(availW / (VIEW.x1 - VIEW.x0), availH / (VIEW.y1 - VIEW.y0));
    Object.assign(cam, { base, dpr, w, h, top, cx: w / 2, cy: top + availH / 2 });
    applyCamera(0, 0);
  }
  function applyCamera(sx, sy) {
    cam.s = cam.base * view.zoom;
    cam.ox = cam.cx - view.fx * cam.s + sx;
    cam.oy = cam.cy - view.fy * cam.s + sy;
  }
  function focus(fx, fy, zoom) { view.tfx = fx; view.tfy = fy; view.tzoom = zoom; }
  function focusDefault() { focus(0, (VIEW.y0 + VIEW.y1) / 2, 1); }
  function updateCamera(dt) {
    const k = 1 - Math.pow(0.02, dt); // smooth follow
    view.fx = lerp(view.fx, view.tfx, k); view.fy = lerp(view.fy, view.tfy, k);
    view.zoom = Math.exp(lerp(Math.log(view.zoom), Math.log(view.tzoom), k));
    const sh = REDUCED ? 0 : fx.shake;
    applyCamera(rand(-sh, sh), rand(-sh, sh));
  }

  // ---------- game flow ----------
  function rebuild() {
    sim = S.createSim(level, placements);
    phase = 'build';
    timeScale = targetScale = 1;
    Object.assign(fx, { parts: [], shards: [], sparks: [], rings: [], flash: 0, shake: 0, overload: 0, exploded: false, failAt: 0, winAt: 0, coreGone: false, lostShown: false });
    $('banner').hidden = true;
    updateHud();
  }

  function place(partId) {
    if (!tut.allows('place')) return false;
    const part = partOf(partId);
    const slot = level.slots[0];
    const current = placements.find(p => p.slot === slot.id);
    const refund = current ? partOf(current.part).cost : 0;
    if (level.budget - spent() + refund < part.cost) { flashBudget('deny'); sfx.deny(); return false; }
    placements = placements.filter(p => p.slot !== slot.id);
    placements.push({ slot: slot.id, part: partId });
    selectedPart = null;
    flashBudget('pulse'); sfx.place();
    rebuild();
    tut.event('placed');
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
    if (phase !== 'build' || !tut.allows('start')) return;
    audio(); sfx.start();
    phase = 'run';
    selectedPart = null;
    focusDefault();
    updateHud();
    tut.event('started');
  }
  function retry() {
    $('overlay').hidden = true;
    rebuild();
    focusDefault();
    tut.event('retry');
  }

  // ---------- spectacular failure ----------
  function beginFailure() {
    fx.failAt = clock;
    targetScale = 0.22;           // slow motion while the core overloads
    sfx.overload();
    const c = sim.core.position;
    focus(c.x, c.y + 40, 1.35);
  }
  function explode() {
    fx.exploded = true; fx.coreGone = true;
    const c = { x: sim.core.position.x, y: sim.core.position.y };
    // Cut everything loose: pivot, struts, the core itself.
    Composite.remove(sim.world, sim.pivot);
    for (const k of sim.struts) if (!k.broken) { k.broken = true; Composite.remove(sim.world, k); }
    Composite.remove(sim.world, sim.core);
    for (const b of [sim.beam, ...sim.weights.map(w => w.body)]) {
      const d = Vector.sub(b.position, c), n = Vector.normalise(d.x || d.y ? d : { x: 0, y: -1 });
      Body.setVelocity(b, Vector.add(b.velocity, Vector.mult(n, 9)));
      Body.setAngularVelocity(b, rand(-0.25, 0.25));
    }
    // Pilo pops apart: every part flies off on its own arc.
    const ang = sim.core.angle - Math.PI / 6;
    for (const name of ['head', 'prop', 'body', 'armL', 'armR', 'wheel']) {
      const L = Pilo.LAYOUT[name], o = Vector.rotate(L, ang);
      const out = Vector.normalise({ x: L.x || rand(-0.4, 0.4), y: L.y - 10 });
      const sp = name === 'prop' ? 1100 : name === 'head' ? 800 : rand(380, 620);
      fx.parts.push({ name, x: c.x + o.x, y: c.y + o.y, vx: out.x * sp + rand(-120, 120) + sim.beam.angularVelocity * 3000, vy: out.y * sp - 300,
        rot: ang, vr: rand(-9, 9) * (name === 'prop' ? 2.5 : 1), spin: 0 });
    }
    // Bolts and glass.
    const n = TOUCH ? 34 : 56;
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), sp = rand(250, 900);
      fx.shards.push({
        x: c.x + Math.cos(a) * 10, y: c.y + Math.sin(a) * 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 250,
        r: rand(0, 6.28), vr: rand(-14, 14), size: rand(5, 15), life: rand(2.2, 3.6), col: Math.random() < 0.5 ? '#c8893a' : Math.random() < 0.7 ? COL.cyan : COL.white,
      });
    }
    for (let i = 0; i < (TOUCH ? 60 : 120); i++) {
      const a = rand(0, Math.PI * 2), sp = rand(200, 1300);
      fx.sparks.push({ x: c.x, y: c.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.3, 1.1), col: Math.random() < 0.5 ? COL.yellow : COL.red });
    }
    fx.rings.push({ x: c.x, y: c.y, r: 10, v: 1400, life: 0.7, col: COL.white });
    fx.rings.push({ x: c.x, y: c.y, r: 4, v: 800, life: 1.0, col: COL.cyan });
    fx.flash = 1; fx.shake = 22;
    targetScale = 1;
    sfx.boom();
    focus(c.x * 0.5, 40, 1.05);
  }
  function updateFx(dt) {
    fx.flash = Math.max(0, fx.flash - dt * 2.2);
    fx.shake = Math.max(0, fx.shake - dt * 40);
    const g = 1100;
    for (const p of fx.shards) {
      p.vy += g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt; p.life -= dt;
      if (p.y > FLOOR_Y - p.size * 0.3) { p.y = FLOOR_Y - p.size * 0.3; p.vy *= -0.35; p.vx *= 0.7; p.vr *= 0.6; }
    }
    for (const p of fx.parts) {
      p.vy += g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.spin += dt * 30;
      if (p.y > FLOOR_Y - 14) { p.y = FLOOR_Y - 14; p.vy *= -0.45; p.vx *= 0.75; p.vr *= 0.7; }
    }
    for (const p of fx.sparks) { p.vy += g * 0.4 * dt; p.vx *= 0.985; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
    for (const r of fx.rings) { r.r += r.v * dt; r.v *= 0.96; r.life -= dt; }
    fx.shards = fx.shards.filter(p => p.life > 0);
    fx.sparks = fx.sparks.filter(p => p.life > 0);
    fx.rings = fx.rings.filter(r => r.life > 0);
  }
  function drawFx() {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const r of fx.rings) {
      const c = W2S(r.x, r.y);
      ctx.globalAlpha = Math.max(0, r.life);
      ctx.strokeStyle = r.col; ctx.lineWidth = Math.max(2, 10 * r.life * cam.s);
      ctx.beginPath(); ctx.arc(c.x, c.y, r.r * cam.s, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.lineCap = 'round';
    for (const p of fx.sparks) {
      const a = W2S(p.x, p.y), b = W2S(p.x - p.vx * 0.025, p.y - p.vy * 0.025);
      ctx.globalAlpha = Math.min(1, p.life * 2);
      ctx.strokeStyle = p.col; ctx.lineWidth = Math.max(1, 2.2 * cam.s);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.restore();
    for (const p of fx.shards) {
      const c = W2S(p.x, p.y), s = p.size * cam.s;
      ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(p.r);
      ctx.globalAlpha = Math.min(1, p.life);
      if (p.col === '#c8893a') {
        ctx.beginPath(); ctx.arc(0, 0, s * 0.45, 0, Math.PI * 2); ctx.fillStyle = '#c8893a'; ctx.fill();
        ctx.strokeStyle = '#7a4b1c'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, s * 0.15, 0, Math.PI * 2); ctx.fillStyle = '#1a1410'; ctx.fill();
        ctx.restore(); continue;
      }
      ctx.beginPath(); ctx.moveTo(-s, -s * 0.4); ctx.lineTo(s * 0.8, -s * 0.6); ctx.lineTo(s * 0.1, s * 0.8); ctx.closePath();
      ctx.fillStyle = 'rgba(62,240,255,0.18)'; ctx.fill();
      ctx.shadowColor = p.col; ctx.shadowBlur = FX * 8; ctx.strokeStyle = p.col; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.restore();
    }
    for (const p of fx.parts) {
      const c = W2S(p.x, p.y);
      ctx.save(); ctx.translate(c.x, c.y); ctx.scale(cam.s, cam.s); ctx.rotate(p.rot);
      Pilo.part(ctx, p.name, 0, 0, 0, { mood: 'dizzy', propAngle: p.spin, time: clock, fx: FX, stress: 1, coreColor: COL.red });
      ctx.restore();
    }
    if (fx.winAt && clock - fx.winAt < 2.4) {
      const k = clock - fx.winAt, a = Math.min(1, k * 3) * Math.min(1, (2.4 - k) * 2);
      const sc = 0.8 + 0.2 * Math.min(1, k * 4);
      ctx.save(); ctx.globalAlpha = a; ctx.translate(cam.w / 2, cam.top + 40); ctx.scale(sc, sc);
      ctx.font = `900 ${Math.min(52, cam.w / 11)}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = COL.green; ctx.shadowColor = COL.green; ctx.shadowBlur = 24;
      ctx.fillText('LEVEL COMPLEET!', 0, 0);
      ctx.restore();
    }
    if (fx.flash > 0) {
      ctx.fillStyle = `rgba(220,250,255,${fx.flash * 0.75})`;
      ctx.fillRect(0, 0, cam.w, cam.h);
    }
  }

  function winBurst() {
    fx.winAt = clock;
    const c = sim.core.position;
    fx.rings.push({ x: c.x, y: c.y, r: 20, v: 900, life: 1.4, col: COL.green });
    fx.rings.push({ x: c.x, y: c.y, r: 10, v: 500, life: 1.6, col: COL.cyan });
    for (let i = 0; i < (TOUCH ? 90 : 160); i++) {
      const a = rand(0, Math.PI * 2), sp = rand(150, 900);
      fx.sparks.push({ x: c.x, y: c.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.6, 1.4), col: Math.random() < 0.5 ? COL.green : COL.cyan });
    }
    sfx.win();
  }

  function score() {
    const green = sim.greenTime / level.duration;
    const left = level.budget - spent();
    let stars = 1; if (green >= 0.7) stars = 2; if (green >= 0.85 && left >= level.budget / 2) stars = 3;
    return { stars, green, left };
  }
  function failReason() {
    if (!placements.length) return 'Zonder tegenwicht trekken Pilo en de wind de balk naar rechts.';
    if (sim.beam.angle > 0) return 'Te licht: de rechterkant zakt nog door. Probeer een zwaarder contragewicht.';
    return 'Te zwaar: de linkerkant slaat door. Probeer een lichter contragewicht.';
  }
  function showBanner(title, text, tapLabel) {
    $('bn-title').textContent = title;
    $('bn-text').textContent = text;
    $('bn-tap').textContent = tapLabel || 'Tik om opnieuw';
    $('banner').hidden = false;
  }

  // ---------- tutorial / trailer ----------
  const tut = (() => {
    let done = false;
    try { done = localStorage.getItem('balans.tut1') === '1'; } catch (_) {}
    let i = done ? 4 : 0;
    const steps = [
      { t: 'Dit is Pilo', s: 'Pilo staat op een wiebelige balk. Houd hem in balans! Het waterpasje op zijn hoofd laat zien hoe scheef hij staat.', wait: 'tap', hl: 'core', cam: () => focus(level.core.x, level.core.y - 10, 1.6) },
      { t: 'Wind van rechts', s: 'De pijlen aan de rand tonen waar de wind vandaan komt en hoe hard hij waait.', wait: 'tap', hl: 'wind', cam: () => focus(120, 0, 1.15) },
      { t: 'Wat als je niets doet?', s: 'Druk op START en kijk goed.', wait: 'started', hl: 'start', cam: focusDefault },
      { t: 'OEPS, PILO!', s: 'Pilo staat rechts van de as en de wind drukt rechts omlaag. Hij heeft tegenwicht nodig.', wait: 'tap', hl: null, cam: null },
      { t: 'Hang een contragewicht', s: 'Sleep een gewicht naar het oplichtende ankerpunt. Elk onderdeel kost budget, en te zwaar gaat ook mis.', wait: 'placed', hl: 'slot', cam: focusDefault },
      { t: 'Groen is veilig, rood is kritiek', s: 'Houd Pilo 12 seconden overeind. Druk op START.', wait: 'started', hl: 'start', cam: null },
      { t: '', s: '', wait: 'end', hl: null, cam: null },
    ];
    function show() {
      const st = steps[i];
      $('coach').hidden = !st.t;
      $('coach-title').textContent = st.t;
      $('coach-text').textContent = st.s;
      $('coach-tap').hidden = st.wait !== 'tap';
      $('coach-skip').hidden = i >= 4;
      for (const el of document.querySelectorAll('.glow')) el.classList.remove('glow');
      if (st.hl === 'start') $('btn-start').classList.add('glow');
      if (st.hl === 'slot') $('parts').classList.add('glow');
      if (st.cam) st.cam();
      updateHud();
    }
    function next() { if (i < steps.length - 1) { i++; show(); } }
    function goto(n) { i = n; show(); }
    return {
      get step() { return i; },
      get hl() { return steps[i].hl; },
      get active() { return steps[i].t !== ''; },
      show,
      allows(what) {
        if (i <= 1) return false;                       // intro: just look
        if (i === 2) return what === 'start';           // forced empty run
        if (i === 3) return false;
        return true;
      },
      tap() { if (steps[i].wait === 'tap') { if (i === 3) { retry(); } next(); return true; } return false; },
      skip() { try { localStorage.setItem('balans.tut1', '1'); } catch (_) {} placements = []; rebuild(); goto(4); },
      event(e) {
        const st = steps[i];
        if (e === 'placed' && st.wait === 'placed') next();
        else if (e === 'started' && st.wait === 'started') { $('coach').hidden = true; for (const el of document.querySelectorAll('.glow')) el.classList.remove('glow'); }
        else if (e === 'lost' && i === 2) { next(); }
        else if (e === 'lost' && i >= 4) { goto(4); $('coach').hidden = true; }
        else if (e === 'retry' && i >= 4 && i < 6) { goto(placements.length ? 5 : 4); }
        else if (e === 'won') { try { localStorage.setItem('balans.tut1', '1'); } catch (_) {} goto(6); }
      },
    };
  })();

  // ---------- HUD ----------
  function updateHud() {
    const left = level.budget - spent();
    $('budget-left').textContent = left;
    $('budget-max').textContent = level.budget;
    const f = $('budget-fill');
    f.style.width = (left / level.budget * 100) + '%';
    f.style.background = left / level.budget < 0.25 ? COL.red : left / level.budget < 0.5 ? COL.yellow : COL.cyan;
    $('btn-start').disabled = phase !== 'build' || !tut.allows('start');
    $('meter').hidden = phase === 'build';
    for (const el of document.querySelectorAll('.part')) {
      const p = partOf(el.dataset.part);
      const used = placements.some(x => x.part === p.id);
      const cur = placements[0] ? partOf(placements[0].part).cost : 0;
      el.classList.toggle('used', used);
      el.classList.toggle('sel', selectedPart === p.id);
      el.classList.toggle('cant', phase !== 'build' || !tut.allows('place') || (!used && level.budget - spent() + cur < p.cost));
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
        if (phase !== 'build' || !tut.allows('place')) return;
        e.preventDefault(); audio();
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

  // ---------- input ----------
  function slotHit(clientX, clientY, radiusPx) {
    const slot = level.slots[0];
    const sw = slotWorld(slot);
    const a = W2S(sw.x, sw.y), b = W2S(sw.x, sw.y + 60);
    const d1 = Math.hypot(clientX - a.x, clientY - a.y), d2 = Math.hypot(clientX - b.x, clientY - b.y);
    return Math.min(d1, d2) < radiusPx ? slot : null;
  }

  window.addEventListener('pointermove', e => {
    if (!drag) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (Math.hypot(drag.x - drag.sx, drag.y - drag.sy) > 8) drag.moved = true;
  });
  window.addEventListener('pointerup', e => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.moved) { if (slotHit(e.clientX, e.clientY, 70)) place(d.part); }
    else { selectedPart = selectedPart === d.part ? null : d.part; updateHud(); }
  });
  canvas.addEventListener('pointerdown', e => {
    audio();
    if (tut.tap()) return;
    if (!$('banner').hidden) { if (phase === 'done') retry(); return; }
    if (phase !== 'build') return;
    const slot = slotHit(e.clientX, e.clientY, 54);
    if (!slot) { if (selectedPart) { selectedPart = null; updateHud(); } return; }
    if (selectedPart) place(selectedPart);
    else if (placements.some(p => p.slot === slot.id) && tut.allows('place')) removeAt(slot.id);
  });
  $('coach').addEventListener('pointerdown', e => { e.stopPropagation(); audio(); tut.tap(); });
  $('coach-skip').addEventListener('pointerdown', e => { e.stopPropagation(); tut.skip(); });
  $('banner').addEventListener('pointerdown', () => { if (phase === 'done') retry(); });
  $('btn-start').addEventListener('click', start);
  $('btn-reset').addEventListener('click', retry);
  $('ov-retry').addEventListener('click', () => { retry(); });
  $('ov-next').addEventListener('click', () => {
    $('ov-text').textContent = 'Level 2, De Boot, komt eraan: golven, passagiers die rondlopen en twee ankerpunten.';
    $('ov-next').hidden = true;
  });
  window.addEventListener('keydown', e => {
    if (e.key === ' ' || e.key === 'Enter') { if (!tut.tap()) start(); }
    if (e.key === 'r') retry();
  });

  // ---------- drawing primitives ----------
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
  function prism(verts, front, back, edge, glow, lw = 2) {
    const dx = DEPTH.x * cam.s, dy = DEPTH.y * cam.s;
    polyPath(ctx, verts, dx, dy); ctx.fillStyle = back; ctx.fill();
    ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath();
    for (const v of verts) { ctx.moveTo(v.x, v.y); ctx.lineTo(v.x + dx, v.y + dy); }
    ctx.stroke();
    polyPath(ctx, verts); ctx.fillStyle = front; ctx.fill();
    ctx.shadowColor = glow; ctx.shadowBlur = FX * 14; ctx.strokeStyle = glow; ctx.lineWidth = lw; ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // ---------- scene ----------
  let bgStars = null;
  function drawBackground() {
    const { w, h } = cam;
    const g = ctx.createRadialGradient(w / 2, h * 0.45, 10, w / 2, h * 0.45, Math.max(w, h) * 0.75);
    g.addColorStop(0, '#0c1424'); g.addColorStop(1, '#03050a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    if (!bgStars) bgStars = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.2 + 0.2, p: Math.random() * 6 }));
    for (const s of bgStars) {
      ctx.fillStyle = `rgba(180,220,255,${0.15 + 0.25 * (0.5 + 0.5 * Math.sin(clock * 0.8 + s.p))})`;
      ctx.fillRect(s.x * w, s.y * h * 0.8, s.r, s.r);
    }
    const fy = W2S(0, FLOOR_Y).y;
    if (fy < h && !outro.on) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, fy, w, h - fy); ctx.clip();
      const fg = ctx.createLinearGradient(0, fy, 0, h);
      fg.addColorStop(0, 'rgba(62,240,255,0.10)'); fg.addColorStop(1, 'rgba(62,240,255,0)');
      ctx.fillStyle = fg; ctx.fillRect(0, fy, w, h - fy);
      ctx.strokeStyle = 'rgba(62,240,255,0.10)'; ctx.lineWidth = 1;
      const vx = W2S(0, 0).x;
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
    }
  }

  function drawPylon() {
    const top = W2S(0, 6), bl = W2S(-46, FLOOR_Y), br = W2S(46, FLOOR_Y);
    prism([top, br, bl], 'rgba(18,26,40,0.95)', 'rgba(10,14,22,0.95)', 'rgba(62,240,255,0.18)', 'rgba(62,240,255,0.35)', 1.5);
  }

  function drawAnchor(x, y, r, color, t, strong) {
    const p = W2S(x, y);
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
    ctx.save();
    ctx.shadowColor = color; ctx.shadowBlur = FX * (strong ? 22 : 12);
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p.x, p.y, r * cam.s, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 0.25 + 0.5 * pulse;
    ctx.beginPath(); ctx.arc(p.x, p.y, (r + 5 + pulse * (strong ? 12 : 6)) * cam.s, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.42 * cam.s, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function beamStress() {
    if (fx.exploded) return 1;
    return Math.min(1, Math.pow(Math.abs(sim.beam.angle / DEG) / level.failAngle, 1.2) * 1.05);
  }

  function drawBeam() {
    const verts = sim.beam.vertices.map(v => W2S(v.x, v.y));
    const s = beamStress();
    const c = stressColor(s);
    prism(verts, 'rgba(14,22,34,0.95)', 'rgba(8,12,20,0.95)', 'rgba(62,240,255,0.2)', c, 2);
    const a = W2S(...xy(Vector.add(sim.beam.position, Vector.rotate({ x: -level.beamHalf + 8, y: 0 }, sim.beam.angle))));
    const b = W2S(...xy(Vector.add(sim.beam.position, Vector.rotate({ x: level.beamHalf - 8, y: 0 }, sim.beam.angle))));
    const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    g.addColorStop(0, stressColor(s, 0.9)); g.addColorStop(0.5, stressColor(s * 0.35, 0.9)); g.addColorStop(1, stressColor(s, 0.9));
    ctx.strokeStyle = g; ctx.lineWidth = Math.max(1.5, 3 * cam.s);
    ctx.shadowColor = c; ctx.shadowBlur = FX * 10;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.shadowBlur = 0;
  }

  function drawStruts(kinds) {
    for (const k of sim.struts) {
      if (k.broken || !kinds.includes(k.kind)) continue;
      const a = W2S(...xy(Constraint.pointAWorld(k))), b = W2S(...xy(Constraint.pointBWorld(k)));
      let st = k.stress;
      if (fx.failAt && !fx.exploded) st = Math.max(st, 0.85 + 0.15 * Math.sin(clock * 40));
      const c = stressColor(st);
      ctx.strokeStyle = 'rgba(62,240,255,0.12)'; ctx.lineWidth = Math.max(2, 4 * cam.s);
      ctx.beginPath(); ctx.moveTo(a.x + DEPTH.x * cam.s, a.y + DEPTH.y * cam.s); ctx.lineTo(b.x + DEPTH.x * cam.s, b.y + DEPTH.y * cam.s); ctx.stroke();
      ctx.shadowColor = c; ctx.shadowBlur = FX * 12;
      ctx.strokeStyle = c; ctx.lineWidth = Math.max(2, 5 * cam.s);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = Math.max(0.8, 1.2 * cam.s);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      for (const p of [a, b]) {
        ctx.fillStyle = '#0b1220'; ctx.strokeStyle = c; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(2.5, 5 * cam.s), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
  }

  function drawCore(t) {
    if (fx.coreGone) return;
    const core = sim.core;
    const over = fx.failAt ? Math.min(1, (clock - fx.failAt) / 0.75) : 0;
    const won = !!fx.winAt;
    const st = beamStress();
    const mood = won ? 'happy' : over > 0 || st > 0.7 ? 'panic' : st > 0.35 ? 'worried' : 'calm';
    const ang = core.angle - Math.PI / 6;
    const cpos = W2S(core.position.x, core.position.y);
    const glowCol = over > 0 ? (Math.sin(clock * 60) > 0 ? COL.red : COL.white) : won ? COL.green : COL.cyan;
    // soft halo from the gyro core
    const hr = (70 + over * 60) * cam.s;
    const halo = ctx.createRadialGradient(cpos.x, cpos.y - 14 * cam.s, 0, cpos.x, cpos.y - 14 * cam.s, hr);
    const hc = hexToRgb(glowCol);
    halo.addColorStop(0, `rgba(${hc[0]},${hc[1]},${hc[2]},${0.22 + over * 0.35})`); halo.addColorStop(1, `rgba(${hc[0]},${hc[1]},${hc[2]},0)`);
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cpos.x, cpos.y - 14 * cam.s, hr, 0, Math.PI * 2); ctx.fill();
    const jit = over > 0 ? rand(-2, 2) * over : 0;
    const wind = phase === 'run' ? Math.max(0, sim.windForce / (level.wind.base * (1 + level.wind.gust))) : 0.3;
    const tiltN = (sim.beam.angle / DEG) / level.failAngle;
    ctx.save();
    ctx.translate(cpos.x + jit * cam.s, cpos.y); ctx.scale(cam.s, cam.s); ctx.rotate(ang);
    Pilo.draw(ctx, {
      mood, time: t, fx: FX, stress: st, coreColor: glowCol,
      bubble: -tiltN, look: mood === 'panic' ? Math.sign(tiltN) : 1,
      armSwing: Math.max(-1.2, Math.min(1.2, -tiltN * 2.2)) + Math.sin(t * 1.7) * 0.08,
      propAngle: t * (5 + wind * 18 + over * 60),
      bob: won ? -Math.abs(Math.sin(t * 8)) * 6 : Math.sin(t * 2) * 1.2,
    });
    ctx.restore();
  }

  // Rotating icosahedron wireframe, projected in 3D: the living heart of the core.
  const ICO = (() => {
    const g = (1 + Math.sqrt(5)) / 2;
    const v = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]]
      .map(([x, y, z]) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; });
    const e = [];
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) {
      const d = Math.hypot(v[i][0] - v[j][0], v[i][1] - v[j][1], v[i][2] - v[j][2]);
      if (d < 1.1) e.push([i, j]);
    }
    return { v, e };
  })();
  function drawCrystal(cx, cy, R, a, color) {
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(a * 0.7), sb = Math.sin(a * 0.7);
    const P = ICO.v.map(([x, y, z]) => {
      let X = x * ca + z * sa, Z = -x * sa + z * ca;
      let Y = y * cb - Z * sb; Z = y * sb + Z * cb;
      const k = 1 / (1.9 - Z * 0.45);
      return { x: cx + X * R * k * 1.6, y: cy + Y * R * k * 1.6, z: Z };
    });
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineWidth = 1;
    for (const [i, j] of ICO.e) {
      const z = (P[i].z + P[j].z) / 2;
      ctx.strokeStyle = color; ctx.globalAlpha = 0.25 + 0.45 * (z + 1) / 2;
      ctx.beginPath(); ctx.moveTo(P[i].x, P[i].y); ctx.lineTo(P[j].x, P[j].y); ctx.stroke();
    }
    ctx.globalAlpha = 0.9; ctx.fillStyle = '#ffffff';
    for (const p of P) if (p.z > 0) { ctx.beginPath(); ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }

  // Tension cables from the core to both beam tips: they glow red on the side that is overloaded.
  function drawCables() {
    if (fx.coreGone || outro.on) return;
    const c = sim.core.position;
    const ang = sim.beam.angle / DEG;
    for (const side of [-1, 1]) {
      const tip = Vector.add(sim.beam.position, Vector.rotate({ x: side * (level.beamHalf - 6), y: -7 }, sim.beam.angle));
      const load = Math.max(0, Math.min(1, (side * ang) / level.failAngle * 1.3 + 0.08));
      const st = phase === 'build' ? 0.15 : fx.winAt ? 0 : load;
      const a = W2S(c.x, c.y), b = W2S(tip.x, tip.y);
      const col = stressColor(st, 0.75);
      ctx.save();
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, 1.6 * cam.s); ctx.shadowColor = col; ctx.shadowBlur = FX * 10;
      ctx.setLineDash([10 * cam.s, 6 * cam.s]); ctx.lineDashOffset = -clock * 40 * side;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.restore();
    }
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
    if (phase !== 'build' || !tut.allows('place')) return;
    for (const slot of level.slots) {
      const filled = placements.some(p => p.slot === slot.id);
      const sw = slotWorld(slot);
      const strong = !!(drag && drag.moved) || !!selectedPart || tut.hl === 'slot';
      if (!filled) {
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

  // Wind streaks + edge indicators.
  function updateParticles(dt, strength) {
    const d = sim.windDir;
    const want = Math.round((26 + 50 * strength) * (TOUCH ? 0.6 : 1));
    while (particles.length < want) particles.push(newParticle(true));
    for (const p of particles) {
      const sp = (260 + 520 * strength) * p.v;
      p.x += d.x * sp * dt; p.y += d.y * sp * dt * 0.55;
      p.life -= dt;
    }
    particles = particles.filter(p => p.life > 0 && p.x > VIEW.x0 - 400 && p.y < FLOOR_Y);
  }
  function newParticle(anywhere) {
    const x = anywhere ? lerp(VIEW.x0 - 200, VIEW.x1 + 300, Math.random()) : VIEW.x1 + 40 + Math.random() * 200;
    return { x, y: lerp(VIEW.y0 - 160, FLOOR_Y - 40, Math.random()), v: 0.6 + Math.random() * 0.7, len: 18 + Math.random() * 40, life: 2 + Math.random() * 3 };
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
    const cy = Math.max(cam.cy - 60, cam.top + 90);
    const dir = right ? -1 : 1;
    const tilt = level.wind.angle * DEG;
    const gh = 90;
    if (tut.hl === 'wind') {
      const p = 0.5 + 0.5 * Math.sin(t * 4);
      ctx.strokeStyle = `rgba(62,240,255,${0.3 + 0.5 * p})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - 78, cy - gh / 2 - 40, 86, gh + 60, 12) : ctx.rect(x - 78, cy - gh / 2 - 40, 86, gh + 60); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(x - 2, cy - gh / 2, 4, gh);
    ctx.fillStyle = COL.cyan; ctx.shadowColor = COL.cyan; ctx.shadowBlur = FX * 10;
    const fill = gh * Math.min(1, strength);
    ctx.fillRect(x - 2, cy + gh / 2 - fill, 4, fill);
    ctx.shadowBlur = 0;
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

  function drawCoreHighlight(t) {
    if (tut.hl !== 'core' || fx.coreGone) return;
    const c = W2S(sim.core.position.x, sim.core.position.y);
    const p = 0.5 + 0.5 * Math.sin(t * 3);
    ctx.save(); ctx.setLineDash([6, 6]); ctx.lineDashOffset = -t * 20;
    ctx.strokeStyle = `rgba(62,240,255,${0.4 + 0.5 * p})`; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(c.x, c.y - 34 * cam.s, (88 + p * 6) * cam.s, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function drawDragGhost() {
    if (!drag || !drag.moved) return;
    const p = partOf(drag.part);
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
    if (fx.exploded || outro.on) return;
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
    ctx.shadowBlur = 0;
  }

  // ---------- outro: the grand mobile ----------
  // After level 1 the camera pulls back: your rig hangs from a thread in a giant mobile,
  // with the silhouettes of the levels still to come.
  const outro = { on: false, t: 0 };
  const MOBILE = {
    top: -1500,
    arms: [
      // main bar, then sub-bars; each hook gets an object
      { x0: -900, x1: 900, y: -1500 },
      { x0: -1300, x1: -500, y: -1000, hang: -900 },
      { x0: 500, x1: 1300, y: -950, hang: 900 },
    ],
    items: [
      { kind: 'rig', x: -1300, y: -1000, label: '1' },
      { kind: 'boat', x: -500, y: -1000, drop: 380, label: '2 · De Boot' },
      { kind: 'tree', x: 500, y: -950, drop: 330, label: '3 · De Boom' },
      { kind: 'lighthouse', x: 1300, y: -950, drop: 300, label: '4 · De Vuurtoren' },
      { kind: 'crane', x: 0, y: -1500, drop: 520, label: '5 · De Kraan' },
    ],
  };
  function startOutro() {
    outro.on = true; outro.t = 0;
    // Our rig is placed at the left hook of the left sub-bar: shift world view so the pivot sits there.
    focus(1250, -250, Math.min(0.21, (cam.w - 24) / (2900 * cam.base)));
    $('meter').hidden = true;
  }
  function drawMobile() {
    if (!outro.on) return;
    const a = Math.min(1, outro.t / 1.5);
    const sway = Math.sin(clock * 0.6) * 0.02;
    ctx.save();
    ctx.globalAlpha = a;
    // The level-1 rig's pivot (0,0) hangs from the left sub-bar end: draw a thread from (0,0) up.
    // We position the mobile so that its item 'rig' lands at (0,0) in world units.
    const off = { x: 1300, y: 1000 - 180 };
    const P = (x, y) => W2S(x + off.x, y + off.y);
    ctx.lineWidth = Math.max(1, 2 * cam.s * 4);
    ctx.strokeStyle = 'rgba(62,240,255,0.55)'; ctx.shadowColor = COL.cyan; ctx.shadowBlur = FX * 10;
    // ceiling thread
    let p0 = P(0, MOBILE.top - 600), p1 = P(0, MOBILE.top);
    ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    for (const arm of MOBILE.arms) {
      const dy = (arm.x1 - arm.x0) * sway;
      const l = P(arm.x0, arm.y - dy / 2), r = P(arm.x1, arm.y + dy / 2);
      ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(r.x, r.y); ctx.stroke();
      if (arm.hang !== undefined) {
        const h0 = P(arm.hang, MOBILE.top), h1 = P((arm.x0 + arm.x1) / 2, arm.y);
        ctx.beginPath(); ctx.moveTo(h0.x, h0.y); ctx.lineTo(h1.x, h1.y); ctx.stroke();
      }
    }
    // thread down to our rig's pivot
    p0 = P(-1300, -1000); p1 = W2S(0, 0);
    ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    ctx.shadowBlur = 0;
    for (const it of MOBILE.items) {
      if (it.kind === 'rig') continue;
      const top = P(it.x, it.y), bot = P(it.x, it.y + it.drop);
      ctx.strokeStyle = 'rgba(62,240,255,0.35)'; ctx.lineWidth = Math.max(1, 1.5 * cam.s * 4);
      ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(bot.x, bot.y); ctx.stroke();
      silhouette(it.kind, bot.x, bot.y, cam.s * 3);
      ctx.fillStyle = COL.dim; ctx.font = '600 12px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(it.label, bot.x, bot.y + 155 * cam.s * 3 + 16);
    }
    ctx.restore();
  }
  function silhouette(kind, x, y, k) {
    // Simple neon outlines, k = scale (pixels per unit), shapes ~100 units tall below (x,y).
    ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
    ctx.strokeStyle = 'rgba(160,200,230,0.55)'; ctx.fillStyle = 'rgba(30,45,65,0.55)'; ctx.lineWidth = 1.5 / Math.max(0.05, k) ;
    ctx.shadowColor = 'rgba(62,240,255,0.5)'; ctx.shadowBlur = FX * 8;
    ctx.beginPath();
    if (kind === 'boat') {
      ctx.moveTo(-90, 60); ctx.lineTo(90, 60); ctx.lineTo(65, 105); ctx.lineTo(-65, 105); ctx.closePath();
      ctx.moveTo(0, 0); ctx.lineTo(0, 60); ctx.moveTo(4, 5); ctx.lineTo(60, 52); ctx.lineTo(4, 52); ctx.closePath();
    } else if (kind === 'tree') {
      ctx.moveTo(-10, 140); ctx.lineTo(-6, 60); ctx.lineTo(6, 60); ctx.lineTo(10, 140); ctx.closePath();
      ctx.moveTo(48, 40); ctx.arc(0, 40, 48, 0, Math.PI * 2);
      ctx.moveTo(78, 70); ctx.arc(50, 70, 28, 0, Math.PI * 2);
    } else if (kind === 'lighthouse') {
      ctx.moveTo(-30, 150); ctx.lineTo(-16, 30); ctx.lineTo(16, 30); ctx.lineTo(30, 150); ctx.closePath();
      ctx.moveTo(-20, 30); ctx.lineTo(-20, 8); ctx.lineTo(20, 8); ctx.lineTo(20, 30);
      ctx.moveTo(-22, 8); ctx.lineTo(0, -8); ctx.lineTo(22, 8);
    } else if (kind === 'crane') {
      ctx.moveTo(-8, 150); ctx.lineTo(-8, 10); ctx.lineTo(8, 10); ctx.lineTo(8, 150);
      ctx.moveTo(-50, 10); ctx.lineTo(110, 10); ctx.moveTo(-8, 10); ctx.lineTo(0, -10); ctx.lineTo(8, 10);
      ctx.moveTo(100, 10); ctx.lineTo(100, 70); ctx.rect(88, 70, 24, 18);
    }
    ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(160,200,230,0.6)'; ctx.font = '700 40px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('?', 0, kind === 'boat' ? 95 : 105);
    ctx.restore();
  }

  function finishWin() {
    phase = 'done';
    const { stars, green, left } = score();
    const card = $('overlay').querySelector('.card');
    card.className = 'card win';
    $('ov-kicker').textContent = 'LEVEL ' + level.id + ' VOLTOOID';
    $('ov-title').textContent = 'Pilo staat in balans';
    $('ov-stars').innerHTML = [0, 1, 2].map(i => `<span class="${i < stars ? '' : 'off'}">★</span>`).join('');
    $('ov-text').textContent = `${Math.round(green * 100)}% van de tijd in balans, ${left} budget over. Elke plek waar Pilo overeind blijft, krijgt een plaats in het grote mobiel.`;
    $('ov-next').hidden = false;
    setTimeout(() => { $('overlay').hidden = false; }, 2600);
    startOutro();
  }

  function render(t) {
    ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
    drawBackground();
    const strength = phase === 'build' ? 0.35 : Math.max(0, sim.windForce / (level.wind.base * (1 + level.wind.gust)));
    drawParticles(strength);
    drawMobile();
    if (!outro.on || outro.t < 1) { ctx.save(); ctx.globalAlpha = outro.on ? 1 - outro.t : 1; drawPylon(); ctx.restore(); }
    drawStruts(['hanger']);
    drawWeights();
    drawBeam();
    drawCables();
    drawStruts(['leg', 'brace']);
    drawCore(t);
    drawCoreHighlight(t);
    if (!fx.exploded) drawAnchor(0, 0, 8, COL.cyan, t, false);
    drawSlots(t);
    drawFx();
    if (!outro.on) drawWindEdge(strength, t);
    drawDragGhost();
    return strength;
  }

  // ---------- loop ----------
  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now; clock += dt;
    timeScale = lerp(timeScale, targetScale, 1 - Math.pow(0.001, dt));
    const stepping = phase === 'run' || (phase === 'done' && fx.failAt);
    if (stepping) {
      acc += dt * 1000 * timeScale;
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
      if (sim.state === 'lost') { phase = 'done'; beginFailure(); }
      else if (sim.state === 'won') { winBurst(); tut.event('won'); finishWin(); }
    }
    if (fx.failAt && !fx.exploded && clock - fx.failAt > 0.75) explode();
    if (fx.failAt && fx.exploded && !fx.lostShown && clock - fx.failAt > 2.4) {
      fx.lostShown = true;
      const first = tut.step === 2;
      tut.event('lost');
      if (!first) showBanner('PILO VALT OM!', failReason(), 'Tik om Pilo weer op te bouwen');
    }
    if (outro.on) outro.t += dt;
    updateFx(dt);
    updateCamera(dt);
    const strength = render(clock);
    updateParticles(dt, strength);
    requestAnimationFrame(frame);
  }

  // ---------- boot ----------
  buildTray();
  rebuild();
  resize();
  tut.show();
  view.fx = view.tfx; view.fy = view.tfy; view.zoom = view.tzoom;
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 150));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
  window.__balans = {
    place, start, retry, tut, get sim() { return sim; }, get phase() { return phase; },
  };
  requestAnimationFrame(frame);
})();
