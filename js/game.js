/* Balans — Pilo's world: rendering, camera, effects, tutorial, input and HUD. */
(function () {
  'use strict';
  const S = window.BalansSim;
  const DEG = S.DEG;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const $ = id => document.getElementById(id);

  // View box (world units) that must be visible at zoom 1. Post top (Pilo's foot) is at (0,0).
  const VIEW = { x0: -235, x1: 235, y0: -185, y1: 240 };
  const FLOOR_Y = 226;
  const FOOT_TO_ORIGIN = 37; // Pilo's drawing origin sits this far above his wheel contact

  const COL = { cyan: '#3ef0ff', green: '#39ff88', yellow: '#ffe14d', red: '#ff3355', ink: '#f1e6d2', dim: '#b9a68a', white: '#ffffff', brass: '#c8893a' };

  const TOUCH = matchMedia('(pointer: coarse)').matches;
  const FX = TOUCH ? 0.35 : 1;
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let level = S.LEVELS[0];
  let placements = [];     // [{hand, item}]
  let sim = null;
  let phase = 'build';     // build | run | done
  let selectedItem = null;
  let drag = null;
  const cam = { base: 1, s: 1, ox: 0, oy: 0, dpr: 1, w: 0, h: 0, top: 0, cx: 0, cy: 0 };
  const view = { fx: 0, fy: -10, zoom: 1, tfx: 0, tfy: -10, tzoom: 1 };
  let streaks = [];
  let lastT = performance.now(), clock = 0, acc = 0;
  let timeScale = 1, targetScale = 1;

  const fx = {};
  function resetFx() {
    Object.assign(fx, {
      parts: [], body: null, bits: [], sparks: [], dust: [], rings: [], flash: 0, shake: 0,
      failAt: 0, fallAt: 0, variant: '', winAt: 0, lostShown: false, brokenArms: {}, dropped: [],
    });
  }
  resetFx();

  // ---------- helpers ----------
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const itemOf = id => level.items.find(i => i.id === id);
  const handOf = id => level.hands.find(h => h.id === id);
  const spent = () => placements.reduce((t, p) => t + itemOf(p.item).cost, 0);
  const W2S = (x, y) => ({ x: cam.ox + x * cam.s, y: cam.oy + y * cam.s });
  const rot = (x, y, a) => ({ x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) });
  const scaleCol = s => S.SCALE[S.colourStep(s)];
  function handWorld(id) { const h = handOf(id); return rot(h.x, h.y + 6, sim.theta); }

  // ---------- audio ----------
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
    g.gain.setValueAtTime(vol, a.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
    o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + dur + 0.02);
  }
  function noise(dur, vol, from, to) {
    const a = audio(); if (!a) return;
    const len = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(from, a.currentTime);
    f.frequency.exponentialRampToValueAtTime(to, a.currentTime + dur);
    const g = a.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(a.destination); src.start();
  }
  const sfx = {
    place: () => tone(660, 0.12, 'triangle', 0.12, 880),
    deny: () => tone(180, 0.18, 'square', 0.06, 120),
    start: () => tone(330, 0.2, 'sine', 0.1, 660),
    panic: () => tone(500, 0.5, 'sawtooth', 0.05, 1200),
    snap: () => { noise(0.25, 0.4, 4000, 300); tone(140, 0.2, 'square', 0.08, 60); },
    boing: () => tone(160, 0.6, 'sine', 0.25, 700),
    thud: () => { noise(0.5, 0.45, 900, 80); tone(80, 0.4, 'sine', 0.35, 40); },
    pop: () => { noise(1.0, 0.5, 2600, 120); tone(90, 0.9, 'sine', 0.45, 30); },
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
    const bottom = h - trayH - 40;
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
  function focus(x, y, z) { view.tfx = x; view.tfy = y; view.tzoom = z; }
  const focusDefault = () => focus(0, (VIEW.y0 + VIEW.y1) / 2, 1);
  function updateCamera(dt) {
    const k = 1 - Math.pow(0.02, dt);
    view.fx = lerp(view.fx, view.tfx, k); view.fy = lerp(view.fy, view.tfy, k);
    view.zoom = Math.exp(lerp(Math.log(view.zoom), Math.log(view.tzoom), k));
    const sh = REDUCED ? 0 : fx.shake;
    applyCamera(rand(-sh, sh), rand(-sh, sh));
  }

  // ---------- flow ----------
  function rebuild() {
    sim = S.createSim(level, placements);
    phase = 'build';
    timeScale = targetScale = 1;
    resetFx();
    $('banner').hidden = true;
    updateHud();
  }
  function place(itemId, handId) {
    if (!tut.allows('place')) return false;
    const item = itemOf(itemId);
    const cur = placements.find(p => p.hand === handId);
    const same = placements.find(p => p.item === itemId);
    const refund = (cur ? itemOf(cur.item).cost : 0) + (same && same !== cur ? itemOf(same.item).cost : 0);
    if (level.budget - spent() + refund < item.cost) { flashBudget('deny'); sfx.deny(); return false; }
    placements = placements.filter(p => p.hand !== handId && p.item !== itemId).concat({ hand: handId, item: itemId });
    selectedItem = null;
    flashBudget('pulse'); sfx.place();
    rebuild();
    tut.event('placed');
    return true;
  }
  function removeAt(handId) { placements = placements.filter(p => p.hand !== handId); flashBudget('pulse'); rebuild(); }
  function flashBudget(cls) { const el = $('budget'); el.classList.remove('pulse', 'deny'); void el.offsetWidth; el.classList.add(cls); }
  function start() {
    if (phase !== 'build' || !tut.allows('start')) return;
    audio(); sfx.start();
    phase = 'run'; selectedItem = null; focusDefault(); updateHud();
    tut.event('started');
  }
  function retry() { $('overlay').hidden = true; outro.on = false; rebuild(); focusDefault(); tut.event('retry'); }

  // ---------- failures: four different ways to fall ----------
  function beginFailure() {
    fx.failAt = clock; targetScale = 0.25; sfx.panic();
    focus(Math.sin(sim.theta) * 60, -60, 1.3);
  }
  function pickVariant() {
    if (sim.cause === 'arm') return 'tumble';
    if (Math.abs(sim.omega) > 2.2) return 'pop';
    const r = Math.random();
    return r < 0.4 ? 'tumble' : r < 0.7 ? 'boing' : 'pop';
  }
  function fall() {
    fx.fallAt = clock; targetScale = 1;
    const v = fx.variant = pickVariant();
    const side = Math.sign(sim.theta) || -1;
    const origin = rot(0, -FOOT_TO_ORIGIN, sim.theta);
    for (const a of Object.values(sim.arms)) if (a.item && !a.broken) dropItem(a, side * 200);
    if (v === 'pop') {
      for (const name of ['head', 'prop', 'body', 'armL', 'armR', 'wheel']) {
        if ((name === 'armL' && sim.arms.L.broken) || (name === 'armR' && sim.arms.R.broken)) continue;
        const L = Pilo.LAYOUT[name], o = rot(L.x, L.y, sim.theta);
        const sp = name === 'prop' ? 1000 : name === 'head' ? 750 : rand(350, 600);
        fx.parts.push({ name, x: origin.x + o.x, y: origin.y + o.y, vx: (L.x || rand(-15, 15)) * 9 + side * 160 + rand(-100, 100), vy: -sp, rot: sim.theta, vr: rand(-9, 9), spin: 0 });
      }
      for (let i = 0; i < (TOUCH ? 20 : 34); i++) {
        const a = rand(0, Math.PI * 2), sp = rand(200, 800);
        fx.bits.push({ x: origin.x, y: origin.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 200, r: 0, vr: rand(-12, 12), size: rand(4, 9), life: rand(2, 3.4) });
      }
      for (let i = 0; i < (TOUCH ? 40 : 80); i++) {
        const a = rand(0, Math.PI * 2), sp = rand(200, 1000);
        fx.sparks.push({ x: origin.x, y: origin.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.3, 0.9), col: Math.random() < 0.5 ? COL.yellow : '#ff9a3c' });
      }
      fx.rings.push({ x: origin.x, y: origin.y, r: 8, v: 1100, life: 0.6, col: '#ffe9b0' });
      fx.flash = 0.7; fx.shake = 18; sfx.pop();
    } else {
      const b = { x: origin.x, y: origin.y, rot: sim.theta, vr: 0, vx: 0, vy: 0, grounded: false };
      if (v === 'boing') { b.vy = -900; b.vx = side * 90; b.vr = side * 9; sfx.boing(); }
      else { b.vr = side * 4 + sim.omega; b.vx = side * 220; b.vy = -80; }
      fx.body = b;
      fx.shake = 6;
    }
    focus(side * 60, 60, 1.05);
  }
  function dropItem(a, vx) {
    const p = handWorld(a.id);
    fx.dropped.push({ id: a.item.id, x: p.x, y: p.y, vx: vx + rand(-60, 60), vy: -150, rot: 0, vr: rand(-5, 5) });
  }
  function breakArm(id) {
    const a = sim.arms[id];
    fx.brokenArms[id] = true;
    const sh = rot(id === 'L' ? -22 : 22, -22 - FOOT_TO_ORIGIN, sim.theta);
    fx.parts.push({ name: id === 'L' ? 'armL' : 'armR', x: sh.x, y: sh.y, vx: (id === 'L' ? -1 : 1) * 120, vy: -120, rot: sim.theta, vr: (id === 'L' ? -1 : 1) * 6, spin: 0 });
    dropItem(a, (id === 'L' ? -1 : 1) * 80);
    for (let i = 0; i < 26; i++) {
      const ang = rand(0, Math.PI * 2), sp = rand(150, 600);
      fx.sparks.push({ x: sh.x, y: sh.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: rand(0.2, 0.6), col: '#ffd27a' });
    }
    fx.shake = 8; sfx.snap();
  }
  function landPuff(x, y, n) {
    for (let i = 0; i < n; i++) fx.dust.push({ x: x + rand(-20, 20), y, vx: rand(-160, 160), vy: rand(-120, -20), r: rand(6, 14), life: rand(0.6, 1.2) });
  }

  function updateFx(dt) {
    fx.flash = Math.max(0, fx.flash - dt * 2.4);
    fx.shake = Math.max(0, fx.shake - dt * 36);
    const g = 1300;
    const bounce = (p, rad, k = 0.4) => {
      if (p.y > FLOOR_Y - rad) {
        if (p.vy > 250) landPuff(p.x, FLOOR_Y, 4);
        p.y = FLOOR_Y - rad; p.vy *= -k; p.vx *= 0.7; p.vr *= 0.6;
        if (Math.abs(p.vy) < 40) p.vy = 0;
      }
    };
    for (const p of fx.parts) { p.vy += g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.spin += dt * 30; bounce(p, 14); }
    for (const p of fx.dropped) { p.vy += g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; bounce(p, 22, 0.25); }
    for (const p of fx.bits) { p.vy += g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt; p.life -= dt; bounce(p, 4, 0.35); }
    for (const p of fx.sparks) { p.vy += g * 0.4 * dt; p.vx *= 0.985; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
    for (const p of fx.dust) { p.vx *= 0.94; p.vy *= 0.94; p.x += p.vx * dt; p.y += p.vy * dt; p.r += dt * 18; p.life -= dt; }
    for (const r of fx.rings) { r.r += r.v * dt; r.v *= 0.96; r.life -= dt; }
    const b = fx.body;
    if (b && !b.grounded) {
      b.vy += g * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.vr * dt;
      if (b.y > FLOOR_Y - 46 && b.vy > 0) {
        landPuff(b.x, FLOOR_Y, 14); sfx.thud(); fx.shake = 12;
        if (fx.variant === 'boing') { b.rot = Math.PI; b.vr = 0; b.vx = 0; b.grounded = true; b.y = FLOOR_Y - 100; }
        else if (b.vy > 450) { b.y = FLOOR_Y - 46; b.vy *= -0.3; b.vr *= 0.5; b.vx *= 0.5; }
        else { b.grounded = true; b.rot = (Math.sign(b.vr || b.rot) || 1) * Math.PI / 2; b.y = FLOOR_Y - 30; b.vx = 0; }
      }
    }
    fx.bits = fx.bits.filter(p => p.life > 0);
    fx.sparks = fx.sparks.filter(p => p.life > 0);
    fx.dust = fx.dust.filter(p => p.life > 0);
    fx.rings = fx.rings.filter(r => r.life > 0);
  }

  // ---------- tutorial / trailer ----------
  const tut = (() => {
    let done = false;
    try { done = localStorage.getItem('balans.tut2') === '1'; } catch (_) {}
    let i = done ? 4 : 0;
    const steps = [
      { t: 'Dit is Pilo', s: 'Hij balanceert op één veervoet. Zijn gyroscoop vangt duwtjes op, maar niet alles.', wait: 'tap', hl: 'pilo', cam: () => focus(0, -70, 1.6) },
      { t: 'Wind door het raam', s: 'De wind komt van rechts en duwt Pilo naar links. De balk onderin toont in 15 stappen hoe het gaat: groen is veilig, rood is kritiek.', wait: 'tap', hl: 'wind', cam: () => focus(70, -40, 1.15) },
      { t: 'En als hij niets vasthoudt?', s: 'Druk op START en kijk goed.', wait: 'started', hl: 'start', cam: focusDefault },
      { t: 'Oei, Pilo!', s: 'De windvlagen waren te sterk voor zijn gyroscoop. Geef hem iets te dragen. Maar in welke hand?', wait: 'tap', hl: null, cam: null },
      { t: 'Geef Pilo iets vast', s: 'Sleep een voorwerp naar een hand. Elke arm kan maar zoveel tillen: te zwaar en hij breekt af.', wait: 'placed', hl: 'hands', cam: focusDefault },
      { t: 'Klaar?', s: 'Houd Pilo 15 seconden overeind. Druk op START.', wait: 'started', hl: 'start', cam: null },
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
      if (st.hl === 'hands') $('parts').classList.add('glow');
      if (st.hl === 'wind') $('balbar').classList.add('glow');
      if (st.cam) st.cam();
      updateHud();
    }
    const next = () => { if (i < steps.length - 1) { i++; show(); } };
    const goto = n => { i = n; show(); };
    return {
      get step() { return i; },
      get hl() { return steps[i].hl; },
      show,
      allows(what) { if (i <= 1 || i === 3) return false; if (i === 2) return what === 'start'; return true; },
      tap() { if (steps[i].wait === 'tap') { if (i === 3) retry(); next(); return true; } return false; },
      skip() { try { localStorage.setItem('balans.tut2', '1'); } catch (_) {} placements = []; rebuild(); goto(4); },
      event(e) {
        const st = steps[i];
        if (e === 'placed' && st.wait === 'placed') next();
        else if (e === 'started' && st.wait === 'started') { $('coach').hidden = true; for (const el of document.querySelectorAll('.glow')) el.classList.remove('glow'); }
        else if (e === 'lost' && i === 2) next();
        else if (e === 'lost' && i >= 4) { goto(4); $('coach').hidden = true; }
        else if (e === 'retry' && i >= 4 && i < 6) goto(placements.length ? 5 : 4);
        else if (e === 'won') { try { localStorage.setItem('balans.tut2', '1'); } catch (_) {} goto(6); }
      },
    };
  })();

  // ---------- HUD ----------
  function buildBalanceBar() {
    const el = $('balbar'); el.innerHTML = '';
    for (const side of [-1, 1]) {
      const half = document.createElement('div'); half.className = 'half ' + (side < 0 ? 'l' : 'r');
      for (let k = 0; k < S.STEPS; k++) { const seg = document.createElement('i'); seg.style.setProperty('--c', S.SCALE[k]); half.appendChild(seg); }
      el.appendChild(half);
    }
  }
  let lastBar = '';
  function updateBalanceBar() {
    const n = phase === 'build' ? 1 : Math.max(1, Math.round(sim.balance * S.STEPS));
    const key = n + ':' + sim.side;
    if (key === lastBar) return; lastBar = key;
    const halves = $('balbar').children;
    for (let h = 0; h < 2; h++) {
      const side = h === 0 ? -1 : 1, segs = halves[h].children;
      for (let k = 0; k < S.STEPS; k++) segs[k].classList.toggle('on', k === 0 || (side === sim.side && k < n));
    }
    $('balnum').textContent = `${n}/${S.STEPS}`;
  }
  function updateHud() {
    const left = level.budget - spent();
    $('budget-left').textContent = left;
    $('budget-max').textContent = level.budget;
    const f = $('budget-fill');
    f.style.width = (left / level.budget * 100) + '%';
    f.style.background = left / level.budget < 0.25 ? COL.red : left / level.budget < 0.5 ? COL.yellow : COL.cyan;
    $('btn-start').disabled = phase !== 'build' || !tut.allows('start');
    if (phase === 'build') $('timer').textContent = level.duration + 's';
    for (const el of document.querySelectorAll('.part')) {
      const it = itemOf(el.dataset.part);
      const used = placements.find(x => x.item === it.id);
      el.classList.toggle('used', !!used);
      el.classList.toggle('sel', selectedItem === it.id);
      el.classList.toggle('cant', phase !== 'build' || !tut.allows('place') || (!used && left < it.cost));
      el.querySelector('.badge').textContent = used ? (used.hand === 'L' ? 'L' : 'R') : '';
    }
  }
  function buildTray() {
    const wrap = $('parts'); wrap.innerHTML = '';
    for (const it of level.items) {
      const el = document.createElement('div');
      el.className = 'part'; el.dataset.part = it.id;
      el.innerHTML = `<span class="badge"></span><canvas width="80" height="80"></canvas><span class="nm">${it.name}</span><span class="cost">${it.mass.toFixed(1).replace('.', ',')} kg · ${it.cost}</span>`;
      const c = el.querySelector('canvas').getContext('2d');
      c.translate(40, 14); c.scale(1.7, 1.7); Pilo.item(c, it.id);
      el.addEventListener('pointerdown', e => {
        if (phase !== 'build' || !tut.allows('place')) return;
        e.preventDefault(); audio();
        drag = { item: it.id, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
        try { el.releasePointerCapture(e.pointerId); } catch (_) {}
      });
      wrap.appendChild(el);
    }
  }

  // ---------- input ----------
  function handHit(x, y, r) {
    let best = null, bd = r;
    for (const h of level.hands) {
      const p = handWorld(h.id), s = W2S(p.x, p.y);
      const d = Math.hypot(x - s.x, y - s.y);
      if (d < bd) { bd = d; best = h.id; }
    }
    return best;
  }
  window.addEventListener('pointermove', e => {
    if (!drag) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (Math.hypot(drag.x - drag.sx, drag.y - drag.sy) > 8) drag.moved = true;
  });
  window.addEventListener('pointerup', e => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.moved) { const h = handHit(e.clientX, e.clientY, 80); if (h) place(d.item, h); }
    else { selectedItem = selectedItem === d.item ? null : d.item; updateHud(); }
  });
  canvas.addEventListener('pointerdown', e => {
    audio();
    if (tut.tap()) return;
    if (!$('banner').hidden) { retry(); return; }
    if (phase !== 'build') return;
    const h = handHit(e.clientX, e.clientY, 60);
    if (!h) { if (selectedItem) { selectedItem = null; updateHud(); } return; }
    if (selectedItem) place(selectedItem, h);
    else if (placements.some(p => p.hand === h) && tut.allows('place')) removeAt(h);
  });
  $('coach').addEventListener('pointerdown', e => { e.stopPropagation(); audio(); tut.tap(); });
  $('coach-skip').addEventListener('pointerdown', e => { e.stopPropagation(); tut.skip(); });
  $('banner').addEventListener('pointerdown', () => retry());
  $('btn-start').addEventListener('click', start);
  $('btn-reset').addEventListener('click', retry);
  $('ov-retry').addEventListener('click', retry);
  $('ov-next').addEventListener('click', () => { $('ov-text').textContent = 'Level 2, De Boot, komt eraan: golven, een wiebelend dek en wind die draait.'; $('ov-next').hidden = true; });
  window.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { if (!tut.tap()) start(); } if (e.key === 'r') retry(); });

  // ---------- habitat: Pilo's attic workshop ----------
  function drawWorkshop(t, windS) {
    const { w, h } = cam;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#1c130d'); g.addColorStop(0.6, '#2c1e14'); g.addColorStop(1, '#3a2717');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = Math.max(1, 2 * cam.s);
    for (let x = -2400; x <= 3600; x += 64) { const a = W2S(x, -2600), b = W2S(x, FLOOR_Y); if (a.x < -10 || a.x > w + 10) continue; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    const lp = W2S(-110, -150);
    const lg = ctx.createRadialGradient(lp.x, lp.y, 0, lp.x, lp.y, 420 * cam.s);
    lg.addColorStop(0, 'rgba(255,190,110,0.30)'); lg.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = lg; ctx.fillRect(0, 0, w, h);
    // window (right)
    const wa = W2S(150, -170), wb = W2S(290, -30);
    const sky = ctx.createLinearGradient(0, wa.y, 0, wb.y);
    sky.addColorStop(0, '#0b1a33'); sky.addColorStop(1, '#22406a');
    ctx.fillStyle = sky; ctx.fillRect(wa.x, wa.y, wb.x - wa.x, wb.y - wa.y);
    ctx.fillStyle = '#f5f0d8'; ctx.beginPath(); ctx.arc(lerp(wa.x, wb.x, 0.7), lerp(wa.y, wb.y, 0.3), 12 * cam.s, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#6b4526'; ctx.lineWidth = 8 * cam.s;
    ctx.strokeRect(wa.x, wa.y, wb.x - wa.x, wb.y - wa.y);
    ctx.lineWidth = 4 * cam.s; ctx.beginPath(); ctx.moveTo((wa.x + wb.x) / 2, wa.y); ctx.lineTo((wa.x + wb.x) / 2, wb.y); ctx.moveTo(wa.x, (wa.y + wb.y) / 2); ctx.lineTo(wb.x, (wa.y + wb.y) / 2); ctx.stroke();
    // curtain flapping in the wind
    const flap = 18 + windS * 40 + Math.sin(t * 6) * 6 * windS;
    const c0 = W2S(146, -176);
    ctx.fillStyle = '#9b3d2e';
    ctx.beginPath(); ctx.moveTo(c0.x, c0.y); ctx.lineTo(c0.x + 26 * cam.s, c0.y);
    ctx.quadraticCurveTo(c0.x + (10 - flap) * cam.s, c0.y + 80 * cam.s, c0.x - flap * cam.s, c0.y + 150 * cam.s);
    ctx.lineTo(c0.x - (flap + 14) * cam.s, c0.y + 150 * cam.s);
    ctx.quadraticCurveTo(c0.x - 10 * cam.s, c0.y + 80 * cam.s, c0.x, c0.y); ctx.fill();
    // shelf with jars (left)
    const s0 = W2S(-330, -95), s1 = W2S(-150, -88);
    ctx.fillStyle = '#5a3a22'; ctx.fillRect(s0.x, s0.y, s1.x - s0.x, s1.y - s0.y);
    for (const [x, hgt, c] of [[-315, 24, '#6f8f5a'], [-285, 34, '#a0703a'], [-250, 20, '#4f6f8f'], [-222, 28, '#8a5a8a'], [-190, 30, '#9a8a50']]) {
      const p = W2S(x, -95 - hgt); ctx.fillStyle = c; ctx.fillRect(p.x, p.y, 20 * cam.s, hgt * cam.s);
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(p.x + 3 * cam.s, p.y + 3 * cam.s, 3 * cam.s, (hgt - 6) * cam.s);
    }
    // workbench (right, back)
    const b0 = W2S(130, 140), b1 = W2S(340, 150);
    ctx.fillStyle = '#6b4526'; ctx.fillRect(b0.x, b0.y, b1.x - b0.x, b1.y - b0.y);
    for (const x of [140, 320]) { const p = W2S(x, 150); ctx.fillRect(p.x, p.y, 10 * cam.s, (FLOOR_Y - 150) * cam.s); }
    const vise = W2S(150, 120); ctx.fillStyle = '#4a4f57'; ctx.fillRect(vise.x, vise.y, 30 * cam.s, 20 * cam.s);
    // floor boards
    const fy = W2S(0, FLOOR_Y).y;
    if (fy < h) {
      const fg = ctx.createLinearGradient(0, fy, 0, h);
      fg.addColorStop(0, '#5b3b22'); fg.addColorStop(1, '#2a1a0f');
      ctx.fillStyle = fg; ctx.fillRect(0, fy, w, h - fy);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1;
      const vx = W2S(0, 0).x;
      for (let i = -12; i <= 12; i++) { ctx.beginPath(); ctx.moveTo(vx + i * 50 * cam.s, fy); ctx.lineTo(vx + i * 200 * cam.s, h + 40); ctx.stroke(); }
      ctx.fillStyle = 'rgba(255,190,110,0.10)'; ctx.fillRect(0, fy, w, 3);
    }
    // hanging lamp
    const cord0 = W2S(-110, -2600), sh = W2S(-110, -178);
    ctx.strokeStyle = '#111'; ctx.lineWidth = Math.max(1, 2 * cam.s); ctx.beginPath(); ctx.moveTo(cord0.x, cord0.y); ctx.lineTo(sh.x, sh.y); ctx.stroke();
    ctx.fillStyle = COL.brass; ctx.beginPath(); ctx.moveTo(sh.x - 6 * cam.s, sh.y); ctx.lineTo(sh.x + 6 * cam.s, sh.y); ctx.lineTo(sh.x + 26 * cam.s, sh.y + 26 * cam.s); ctx.lineTo(sh.x - 26 * cam.s, sh.y + 26 * cam.s); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff1c8'; ctx.beginPath(); ctx.arc(sh.x, sh.y + 27 * cam.s, 7 * cam.s, 0, Math.PI); ctx.fill();
  }

  function drawPost() {
    const top = W2S(0, 0), bot = W2S(0, FLOOR_Y);
    const wpx = 9 * cam.s;
    const g = ctx.createLinearGradient(top.x - wpx, 0, top.x + wpx, 0);
    g.addColorStop(0, '#4d3019'); g.addColorStop(0.45, '#9a6a3c'); g.addColorStop(1, '#3d2614');
    ctx.fillStyle = g; ctx.fillRect(top.x - wpx, top.y, wpx * 2, bot.y - top.y);
    for (const y of [40, 120, 190]) { const p = W2S(0, y); ctx.fillStyle = '#6e4626'; ctx.beginPath(); ctx.ellipse(p.x, p.y, 13 * cam.s, 5 * cam.s, 0, 0, Math.PI * 2); ctx.fill(); }
    const base = W2S(-34, FLOOR_Y - 16); ctx.fillStyle = '#5a3a22'; ctx.fillRect(base.x, base.y, 68 * cam.s, 16 * cam.s);
    ctx.fillStyle = COL.brass; ctx.beginPath(); ctx.ellipse(top.x, top.y + 2 * cam.s, 16 * cam.s, 5 * cam.s, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#7a4b1c'; ctx.lineWidth = 1.5; ctx.stroke();
  }

  // ---------- Pilo ----------
  function piloOpts(t, extra) {
    const st = sim.balance;
    const won = !!fx.winAt, failing = !!fx.failAt;
    const mood = won ? 'happy' : failing || st > 0.8 ? 'panic' : st > 0.45 ? 'worried' : 'calm';
    const held = (c, side, ex, ey) => {
      const a = sim.arms[side < 0 ? 'L' : 'R'];
      if (!a.item || a.broken || fx.fallAt) return;
      c.save(); c.translate(ex, ey + 7); c.rotate(-sim.theta); Pilo.item(c, a.item.id); c.restore();
    };
    const armCol = a => (!a.item || a.broken) ? null : scaleCol(clamp(a.stress, 0, 1));
    const windS = phase === 'run' ? clamp(Math.abs(sim.wind) / (level.wind.base * (1 + level.wind.gust)), 0, 1) : 0.3;
    return Object.assign({
      mood, time: t, fx: FX, stress: st, coreColor: scaleCol(st),
      bubble: -(sim.theta / DEG) / level.failAngle, look: failing ? Math.sign(sim.theta) : 1,
      armSwing: clamp(-(sim.theta / DEG) / 10, -1.2, 1.2) + Math.sin(t * 1.7) * 0.06,
      propAngle: t * (5 + windS * 18 + (failing ? 50 : 0)),
      bob: won ? -Math.abs(Math.sin(t * 8)) * 6 : Math.sin(t * 2) * 1.2,
      armColL: armCol(sim.arms.L), armColR: armCol(sim.arms.R),
      noArmL: sim.arms.L.broken, noArmR: sim.arms.R.broken, held,
    }, extra || {});
  }
  function drawPilo(t) {
    if (fx.fallAt && fx.variant === 'pop') return;
    ctx.save();
    let opts;
    if (fx.body) {
      const p = W2S(fx.body.x, fx.body.y); ctx.translate(p.x, p.y); ctx.scale(cam.s, cam.s); ctx.rotate(fx.body.rot);
      opts = piloOpts(t, { mood: fx.body.grounded ? 'dizzy' : 'panic', held: null });
    } else {
      opts = piloOpts(t);
      const p = W2S(0, 0); ctx.translate(p.x, p.y); ctx.scale(cam.s, cam.s); ctx.rotate(sim.theta); ctx.translate(0, -FOOT_TO_ORIGIN);
      const halo = ctx.createRadialGradient(0, -14, 0, 0, -14, 70);
      halo.addColorStop(0, opts.coreColor.replace('rgb', 'rgba').replace(')', ',0.22)')); halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, -14, 70, 0, Math.PI * 2); ctx.fill();
    }
    Pilo.draw(ctx, opts);
    ctx.restore();
  }

  function drawHandTargets(t) {
    if (phase !== 'build' || !tut.allows('place')) return;
    const strong = !!(drag && drag.moved) || !!selectedItem || tut.hl === 'hands';
    for (const h of level.hands) {
      const filled = placements.some(p => p.hand === h.id);
      const hw = handWorld(h.id), p = W2S(hw.x, hw.y);
      const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
      ctx.save();
      ctx.strokeStyle = COL.cyan; ctx.lineWidth = 2;
      ctx.shadowColor = COL.cyan; ctx.shadowBlur = FX * (strong ? 18 : 8);
      ctx.globalAlpha = filled ? 0.35 : 0.6 + 0.4 * pulse;
      ctx.beginPath(); ctx.arc(p.x, p.y, (18 + pulse * (strong ? 8 : 3)) * cam.s, 0, Math.PI * 2); ctx.stroke();
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      ctx.fillStyle = COL.cyan; ctx.font = `700 ${Math.max(10, 11 * cam.s)}px system-ui`; ctx.textAlign = 'center';
      ctx.fillText(h.id === 'L' ? 'LINKS' : 'RECHTS', p.x, p.y + 44 * cam.s);
      ctx.restore();
    }
  }

  // ---------- neon signals: wind ----------
  function updateStreaks(dt, s) {
    const want = Math.round((18 + 50 * s) * (TOUCH ? 0.6 : 1));
    while (streaks.length < want) streaks.push(newStreak(streaks.length < want / 2));
    const dir = level.wind.from === 'right' ? -1 : 1;
    for (const p of streaks) { p.x += dir * (300 + 600 * s) * p.v * dt; p.y += Math.sin(clock * 2 + p.ph) * 12 * dt; p.life -= dt; }
    streaks = streaks.filter(p => p.life > 0 && p.x > VIEW.x0 - 300);
  }
  function newStreak(anywhere) {
    return { x: anywhere ? rand(VIEW.x0 - 100, 280) : rand(220, 300), y: rand(-165, -40) + rand(-40, 120), v: rand(0.6, 1.3), len: rand(20, 60), life: rand(1.5, 3), ph: rand(0, 6) };
  }
  function drawStreaks(s) {
    ctx.save(); ctx.lineCap = 'round'; ctx.globalCompositeOperation = 'lighter';
    for (const p of streaks) {
      const a = W2S(p.x, p.y), b = W2S(p.x + p.len, p.y);
      ctx.strokeStyle = `rgba(62,240,255,${0.08 + 0.35 * s * p.v})`; ctx.lineWidth = Math.max(1, 1.8 * cam.s);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.restore();
  }
  function drawWindEdge(s, t) {
    const right = level.wind.from === 'right';
    const x = right ? cam.w - 14 : 14, dir = right ? -1 : 1;
    const cy = Math.max(cam.cy - 70, cam.top + 90), gh = 90;
    if (tut.hl === 'wind') {
      const p = 0.5 + 0.5 * Math.sin(t * 4);
      ctx.strokeStyle = `rgba(62,240,255,${0.3 + 0.5 * p})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.rect(x - 78, cy - gh / 2 - 40, 86, gh + 60); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(x - 2, cy - gh / 2, 4, gh);
    ctx.fillStyle = COL.cyan; ctx.shadowColor = COL.cyan; ctx.shadowBlur = FX * 10;
    const f = gh * clamp(s, 0, 1); ctx.fillRect(x - 2, cy + gh / 2 - f, 4, f); ctx.shadowBlur = 0;
    for (let i = 0; i < 3; i++) {
      const ph = ((t * (0.6 + s) + i / 3) % 1), cx = x + dir * (20 + ph * 46), yy = cy - 30 + i * 30;
      ctx.save(); ctx.translate(cx, yy); ctx.globalAlpha = (1 - ph) * (0.35 + 0.65 * s);
      ctx.strokeStyle = COL.cyan; ctx.lineWidth = 3; ctx.shadowColor = COL.cyan; ctx.shadowBlur = FX * 12;
      ctx.beginPath(); ctx.moveTo(-dir * 5, -10); ctx.lineTo(dir * 7, 0); ctx.lineTo(-dir * 5, 10); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(dir * 7, 0); ctx.lineTo(-dir * 16, 0); ctx.globalAlpha *= 0.5; ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = COL.ink; ctx.font = '600 10px system-ui'; ctx.textAlign = right ? 'right' : 'left';
    ctx.fillText('WIND', x + dir * 6, cy - gh / 2 - 18);
    ctx.fillStyle = COL.cyan; ctx.fillText((s < 0.45 ? 'ZWAK' : s < 0.75 ? 'MATIG' : 'VLAAG') + (right ? ' ←' : ' →'), x + dir * 6, cy - gh / 2 - 6);
  }

  function drawFx() {
    for (const p of fx.dust) {
      const c = W2S(p.x, p.y);
      ctx.fillStyle = `rgba(190,160,120,${0.35 * Math.min(1, p.life)})`;
      ctx.beginPath(); ctx.arc(c.x, c.y, p.r * cam.s, 0, Math.PI * 2); ctx.fill();
    }
    for (const p of fx.dropped) {
      const c = W2S(p.x, p.y);
      ctx.save(); ctx.translate(c.x, c.y); ctx.scale(cam.s, cam.s); ctx.rotate(p.rot); ctx.translate(0, -14); Pilo.item(ctx, p.id); ctx.restore();
    }
    for (const p of fx.parts) {
      const c = W2S(p.x, p.y);
      ctx.save(); ctx.translate(c.x, c.y); ctx.scale(cam.s, cam.s); ctx.rotate(p.rot);
      Pilo.part(ctx, p.name, 0, 0, 0, { mood: 'dizzy', propAngle: p.spin, time: clock, fx: FX, stress: 1, coreColor: S.SCALE[S.STEPS - 1] });
      ctx.restore();
    }
    for (const p of fx.bits) {
      const c = W2S(p.x, p.y), s = p.size * cam.s;
      ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(p.r); ctx.globalAlpha = Math.min(1, p.life);
      ctx.beginPath(); ctx.arc(0, 0, s * 0.5, 0, Math.PI * 2); ctx.fillStyle = COL.brass; ctx.fill();
      ctx.strokeStyle = '#7a4b1c'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, s * 0.18, 0, Math.PI * 2); ctx.fillStyle = '#1a1410'; ctx.fill();
      ctx.restore();
    }
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    for (const r of fx.rings) { const c = W2S(r.x, r.y); ctx.globalAlpha = Math.max(0, r.life); ctx.strokeStyle = r.col; ctx.lineWidth = Math.max(2, 8 * r.life * cam.s); ctx.beginPath(); ctx.arc(c.x, c.y, r.r * cam.s, 0, Math.PI * 2); ctx.stroke(); }
    for (const p of fx.sparks) { const a = W2S(p.x, p.y), b = W2S(p.x - p.vx * 0.025, p.y - p.vy * 0.025); ctx.globalAlpha = Math.min(1, p.life * 2); ctx.strokeStyle = p.col; ctx.lineWidth = Math.max(1, 2 * cam.s); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    ctx.restore();
    if (fx.winAt && clock - fx.winAt < 2.4) {
      const k = clock - fx.winAt, a = Math.min(1, k * 3) * Math.min(1, (2.4 - k) * 2), sc = 0.8 + 0.2 * Math.min(1, k * 4);
      ctx.save(); ctx.globalAlpha = a; ctx.translate(cam.w / 2, cam.top + 40); ctx.scale(sc, sc);
      ctx.font = `900 ${Math.min(52, cam.w / 11)}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = COL.green; ctx.shadowColor = COL.green; ctx.shadowBlur = 24; ctx.fillText('LEVEL COMPLEET!', 0, 0);
      ctx.restore();
    }
    if (fx.flash > 0) { ctx.fillStyle = `rgba(255,240,210,${fx.flash * 0.7})`; ctx.fillRect(0, 0, cam.w, cam.h); }
  }

  function drawDragGhost() {
    if (!drag || !drag.moved) return;
    const k = Math.max(1.2, cam.s * 1.2);
    ctx.save(); ctx.translate(drag.x, drag.y - 50); ctx.scale(k, k); Pilo.item(ctx, drag.item); ctx.restore();
    const h = handHit(drag.x, drag.y, 80);
    if (h) {
      const hw = handWorld(h), p = W2S(hw.x, hw.y);
      ctx.strokeStyle = COL.cyan; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(drag.x, drag.y - 30); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  // ---------- outro: the mobile ----------
  const outro = { on: false, t: 0 };
  const MOBILE = {
    arms: [{ x0: -900, x1: 900, y: -1500 }, { x0: -1300, x1: -500, y: -1000, hang: -900 }, { x0: 500, x1: 1300, y: -950, hang: 900 }],
    items: [
      { kind: 'boat', x: -500, y: -1000, drop: 380, label: '2 · De Boot' },
      { kind: 'tree', x: 500, y: -950, drop: 330, label: '3 · De Boom' },
      { kind: 'lighthouse', x: 1300, y: -950, drop: 300, label: '4 · De Vuurtoren' },
      { kind: 'crane', x: 0, y: -1500, drop: 520, label: '5 · De Kraan' },
    ],
  };
  function drawMobile() {
    if (!outro.on) return;
    const a = Math.min(1, outro.t / 1.5), sway = Math.sin(clock * 0.6) * 0.02;
    const off = { x: 1300, y: 600 };
    const P = (x, y) => W2S(x + off.x, y + off.y);
    ctx.save(); ctx.globalAlpha = a;
    ctx.strokeStyle = 'rgba(214,160,90,0.85)'; ctx.lineWidth = Math.max(1.5, 8 * cam.s);
    let p0 = P(0, -2200), p1 = P(0, -1500);
    ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    for (const arm of MOBILE.arms) {
      const dy = (arm.x1 - arm.x0) * sway, l = P(arm.x0, arm.y - dy / 2), r = P(arm.x1, arm.y + dy / 2);
      ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(r.x, r.y); ctx.stroke();
      if (arm.hang !== undefined) { const h0 = P(arm.hang, -1500), h1 = P((arm.x0 + arm.x1) / 2, arm.y); ctx.beginPath(); ctx.moveTo(h0.x, h0.y); ctx.lineTo(h1.x, h1.y); ctx.stroke(); }
    }
    p0 = P(-1300, -1000); p1 = W2S(0, -150);
    ctx.lineWidth = Math.max(1, 4 * cam.s); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    for (const it of MOBILE.items) {
      const top = P(it.x, it.y), bot = P(it.x, it.y + it.drop);
      ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(bot.x, bot.y); ctx.stroke();
      silhouette(it.kind, bot.x, bot.y, cam.s * 3);
      ctx.fillStyle = '#e8d6b8'; ctx.font = '600 12px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(it.label, bot.x, bot.y + 155 * cam.s * 3 + 16);
    }
    ctx.restore();
  }
  function silhouette(kind, x, y, k) {
    ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
    ctx.strokeStyle = 'rgba(214,160,90,0.9)'; ctx.fillStyle = 'rgba(80,52,30,0.8)'; ctx.lineWidth = 1.5 / Math.max(0.05, k);
    ctx.beginPath();
    if (kind === 'boat') { ctx.moveTo(-90, 60); ctx.lineTo(90, 60); ctx.lineTo(65, 105); ctx.lineTo(-65, 105); ctx.closePath(); ctx.moveTo(0, 0); ctx.lineTo(0, 60); ctx.moveTo(4, 5); ctx.lineTo(60, 52); ctx.lineTo(4, 52); ctx.closePath(); }
    else if (kind === 'tree') { ctx.moveTo(-10, 140); ctx.lineTo(-6, 60); ctx.lineTo(6, 60); ctx.lineTo(10, 140); ctx.closePath(); ctx.moveTo(48, 40); ctx.arc(0, 40, 48, 0, Math.PI * 2); ctx.moveTo(78, 70); ctx.arc(50, 70, 28, 0, Math.PI * 2); }
    else if (kind === 'lighthouse') { ctx.moveTo(-30, 150); ctx.lineTo(-16, 30); ctx.lineTo(16, 30); ctx.lineTo(30, 150); ctx.closePath(); ctx.moveTo(-20, 30); ctx.lineTo(-20, 8); ctx.lineTo(20, 8); ctx.lineTo(20, 30); ctx.moveTo(-22, 8); ctx.lineTo(0, -8); ctx.lineTo(22, 8); }
    else { ctx.moveTo(-8, 150); ctx.lineTo(-8, 10); ctx.lineTo(8, 10); ctx.lineTo(8, 150); ctx.moveTo(-50, 10); ctx.lineTo(110, 10); ctx.moveTo(-8, 10); ctx.lineTo(0, -10); ctx.lineTo(8, 10); ctx.moveTo(100, 10); ctx.lineTo(100, 70); ctx.rect(88, 70, 24, 18); }
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#f0d9b0'; ctx.font = '700 40px system-ui'; ctx.textAlign = 'center'; ctx.fillText('?', 0, kind === 'boat' ? 95 : 105);
    ctx.restore();
  }

  // ---------- results ----------
  function score() {
    const green = sim.greenTime / level.duration, left = level.budget - spent();
    let stars = 1; if (green >= 0.6) stars = 2; if (green >= 0.8 && left >= level.budget / 2) stars = 3;
    return { stars, green, left };
  }
  function failText() {
    const arm = sim.events.find(e => e.type === 'arm');
    if (arm) return `De ${arm.item.name.toLowerCase()} was te zwaar voor zijn ${arm.hand === 'L' ? 'linker' : 'rechter'}arm. Kies iets lichters.`;
    if (!placements.length) return 'Zonder iets in zijn handen blaast de wind hem om.';
    const leanLeft = sim.theta < 0, windFromRight = level.wind.from === 'right';
    if (leanLeft && windFromRight) {
      if (placements.some(p => p.hand === 'L')) return 'Gewicht links helpt de wind juist. Probeer de andere hand.';
      return 'De wind won: rechts mocht hij meer gewicht dragen.';
    }
    return 'Te veel gewicht aan één kant. Probeer een andere hand of een lichter voorwerp.';
  }
  function showBanner(title, text) {
    $('bn-title').textContent = title; $('bn-text').textContent = text; $('bn-tap').textContent = 'Tik om opnieuw';
    $('banner').hidden = false;
  }
  function finishWin() {
    phase = 'done';
    fx.winAt = clock;
    for (let i = 0; i < (TOUCH ? 90 : 160); i++) {
      const a = rand(0, Math.PI * 2), sp = rand(150, 900);
      fx.sparks.push({ x: 0, y: -60, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.6, 1.4), col: Math.random() < 0.5 ? COL.green : '#ffd27a' });
    }
    sfx.win();
    const { stars, green, left } = score();
    $('overlay').querySelector('.card').className = 'card win';
    $('ov-kicker').textContent = 'LEVEL ' + level.id + ' VOLTOOID';
    $('ov-title').textContent = 'Pilo staat in balans';
    $('ov-stars').innerHTML = [0, 1, 2].map(i => `<span class="${i < stars ? '' : 'off'}">★</span>`).join('');
    $('ov-text').textContent = `${Math.round(green * 100)}% van de tijd in het groen, ${left} budget over. Elke plek waar Pilo overeind blijft, krijgt een plaats in het grote mobiel.`;
    $('ov-next').hidden = false;
    setTimeout(() => { $('overlay').hidden = false; }, 3600);
    setTimeout(() => { outro.on = true; outro.t = 0; focus(1250, -500, Math.min(0.21, (cam.w - 24) / (2900 * cam.base))); }, 1400);
  }

  // ---------- frame ----------
  function render(t, windS) {
    ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
    drawWorkshop(t, windS);
    drawMobile();
    drawPost();
    drawPilo(t);
    drawHandTargets(t);
    drawFx();
    drawStreaks(windS);
    if (!outro.on) drawWindEdge(windS, t);
    drawDragGhost();
  }
  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now; clock += dt;
    timeScale = lerp(timeScale, targetScale, 1 - Math.pow(0.001, dt));
    if (phase === 'run' || (phase === 'done' && fx.failAt && !fx.fallAt)) {
      acc += dt * timeScale;
      let n = 0;
      while (acc >= 1 / 120 && n < 8) { S.step(sim, 1 / 120); acc -= 1 / 120; n++; }
    } else acc = 0;
    for (const e of sim.events) if (e.type === 'arm' && !fx.brokenArms[e.hand]) breakArm(e.hand);

    if (phase === 'run') {
      $('timer').textContent = Math.max(0, level.duration - sim.t).toFixed(1) + 's';
      if (sim.state === 'lost') { phase = 'done'; beginFailure(); }
      else if (sim.state === 'won') { tut.event('won'); finishWin(); }
    }
    if (fx.failAt && !fx.fallAt && clock - fx.failAt > 0.7) fall();
    if (fx.fallAt && !fx.lostShown && clock - fx.fallAt > 1.9) {
      fx.lostShown = true;
      const first = tut.step === 2;
      tut.event('lost');
      if (!first) showBanner(['PILO VALT OM!', 'BOINK!', 'OEPS!'][Math.floor(Math.random() * 3)], failText());
    }
    if (outro.on) outro.t += dt;
    updateFx(dt);
    updateCamera(dt);
    const windS = phase === 'run' ? clamp(Math.abs(sim.wind) / (level.wind.base * (1 + level.wind.gust)), 0, 1) : 0.3;
    updateBalanceBar();
    render(clock, windS);
    updateStreaks(dt, windS);
    requestAnimationFrame(frame);
  }

  // ---------- boot ----------
  $('lvl-num').textContent = level.id;
  $('lvl-name').textContent = level.name;
  buildTray();
  buildBalanceBar();
  rebuild();
  resize();
  tut.show();
  view.fx = view.tfx; view.fy = view.tfy; view.zoom = view.tzoom;
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 150));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
  window.__balans = { place, start, retry, tut, get sim() { return sim; }, get phase() { return phase; }, fx };
  requestAnimationFrame(frame);
})();
