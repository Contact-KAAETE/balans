/* Balans — Pilo's world: rendering, camera, effects, tutorial, input and HUD. */
(function () {
  'use strict';
  const S = window.BalansSim;
  const DEG = S.DEG;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const $ = id => document.getElementById(id);

  // View box (world units) that must be visible at zoom 1. Post top (Pilo's foot) is at (0,0).
  const VIEW = { x0: -205, x1: 205, y0: -158, y1: 164 }; // tight frame: Pilo is the star on a phone
  const FLOOR_Y = 152;
  const FOOT_TO_ORIGIN = 37; // Pilo's drawing origin sits this far above his wheel contact

  const COL = { cyan: '#3ef0ff', green: '#39ff88', yellow: '#ffe14d', red: '#ff3355', ink: '#f1e6d2', dim: '#b9a68a', white: '#ffffff', brass: '#c8893a' };

  const TOUCH = matchMedia('(pointer: coarse)').matches;
  const FX = TOUCH ? 0.35 : 1;
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- save: local now, shaped so it can sync to an account later ----------
  const SAVE_KEY = 'balans.save';
  function newId() { try { return crypto.randomUUID(); } catch (_) { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); } }
  function loadSave() {
    let sv = null;
    try { sv = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (_) {}
    if (!sv || sv.v !== 1) sv = { v: 1, id: newId(), coins: 0, upgrades: {}, levels: {}, updatedAt: 0 };
    const old = sv.upgrades || {};
    if ('gyro' in old || 'prop' in old || 'arms' in old) { // first prototype's upgrade names
      sv.upgrades = { core: Math.min(3, old.gyro || 0), foot: Math.min(3, old.foot || 0), arm: Math.min(3, old.arms || 0), aero: Math.min(3, old.prop || 0) };
    }
    sv.upgrades = Object.assign({ counterweight: 0, arm: 0, joint: 0, foot: 0, aero: 0, core: 0 }, sv.upgrades);
    sv.levels = sv.levels || {};
    return sv;
  }
  const save = loadSave();
  function persist() { save.updatedAt = Date.now(); try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (_) {} }
  const lvSave = id => save.levels[id] || (save.levels[id] = { stars: 0, bestGreen: 0, completions: 0 });
  const unlocked = idx => idx === 0 || (save.levels[S.LEVELS[idx - 1].id] || {}).completions > 0;
  let mat = Pilo.materials(save.upgrades);

  let levelIdx = 0;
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
  const windMax = () => { const w = level.wind; return (Math.abs(w.base || 0) + (w.amp || 0) + (w.burst || 0)) * (1 + w.gust); };
  function windStrength() { return phase === 'run' ? clamp(Math.abs(sim.wind) / windMax(), 0, 1) : 0.3; }
  // Which way the wind pushes now: +1 = to the right (wind from the left), -1 = to the left.
  function windDir() {
    if (phase === 'run' && Math.abs(sim.wind) > 1) return Math.sign(sim.wind);
    const w = level.wind;
    if (w.mode === 'sweep' || w.mode === 'storm') return Math.sign(Math.sin(clock * 2 * Math.PI / w.period)) || 1;
    if (w.mode === 'switch') return Math.sign(Math.sin(clock * 0.9)) || 1;
    return w.from === 'right' ? -1 : 1;
  }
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
    heart: () => { tone(70, 0.16, 'sine', 0.35, 50); setTimeout(() => tone(62, 0.2, 'sine', 0.3, 45), 170); },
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
    const top = $('btn-coins').getBoundingClientRect().bottom + 6;
    const trayH = $('tray').getBoundingClientRect().height;
    document.documentElement.style.setProperty('--tray-h', trayH + 'px');
    document.documentElement.style.setProperty('--hud-h', (top - 6) + 'px');
    const bottom = h - trayH - 30;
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
  const focusDefault = () => focus(0, -48, 1.45); // close on Pilo; the room fills the rest
  function updateCamera(dt) {
    const k = 1 - Math.pow(0.02, dt);
    view.fx = lerp(view.fx, view.tfx, k); view.fy = lerp(view.fy, view.tfy, k);
    view.zoom = Math.exp(lerp(Math.log(view.zoom), Math.log(view.tzoom), k));
    let sh = REDUCED ? 0 : fx.shake;
    if (level.element === 'trillen' && phase === 'run' && sim) sh = Math.max(sh, 1.6 * Math.abs(Math.sin(sim.t * 2 * Math.PI / level.wind.period)));
    applyCamera(rand(-sh, sh), rand(-sh, sh));
  }

  // ---------- flow ----------
  function rebuild() {
    sim = S.createSim(level, null, save.upgrades); // live play: items arrive during the attempt
    placements = []; steer.clear(); offerSeen = null;
    $('danger').style.opacity = 0;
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
    phase = 'run'; selectedItem = null; steer.clear(); focusDefault(); updateHud();
    tut.event('started');
  }
  function retry() {
    $('overlay').hidden = true; rebuild(); focusDefault(); tut.event('retry');
    if (level.endless) { buildTray(); setTimeout(start, 250); } // endless: straight back in
  }
  // Endless: plays in the furthest room reached so far.
  function startEndless() {
    if (!endlessOpen()) return;
    const far = S.LEVELS[Math.max(0, S.LEVELS.findIndex((L, i) => !unlocked(i + 1)))] || S.LEVELS[0];
    levelIdx = S.LEVELS.indexOf(far);
    level = { ...S.ENDLESS, habitat: far.habitat, element: null };
    placements = []; selectedItem = null; streaks = [];
    $('overlay').hidden = true; $('shop').hidden = true;
    $('lvl-num').textContent = '∞';
    $('lvl-name').textContent = T('lv.99');
    rebuild(); buildTray(); resize(); tut.load(level); focusDefault(); drops = []; preloadDecor();
  }
  const endlessOpen = () => lvSave(1).completions > 0;
  function setLevel(idx) {
    if (!S.LEVELS[idx] || !unlocked(idx)) return;
    levelIdx = idx; level = S.LEVELS[idx];
    placements = []; selectedItem = null; streaks = [];
    $('overlay').hidden = true; $('shop').hidden = true;
    $('lvl-num').textContent = level.id;
    $('lvl-name').textContent = T('lv.' + level.id);
    rebuild(); buildTray(); resize(); tut.load(level); focusDefault(); drops = []; preloadDecor();
  }

  // ---------- failures: four different ways to fall ----------
  function beginFailure() {
    $('danger').style.opacity = 0;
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

  // ---------- tutorial / coach per level ----------
  const tut = (() => {
    let steps = [], i = 0, home = 0, lv = null;
    const END = { t: '', s: '', wait: 'end', hl: null, cam: null };
    function stepsFor(L) {
      if (L.id === 1) {
        let done = false;
        try { done = localStorage.getItem('balans.tut2') === '1'; } catch (_) {}
        if (lvSave(1).completions > 0) done = true;
        const st = [
          { t: T('tut.1.t'), s: T('tut.1.s'), wait: 'tap', hl: 'pilo', cam: () => focus(0, -70, 1.6), lock: true },
          { t: T('tut.2.t'), s: T('tut.2.s'), wait: 'tap', hl: 'wind', cam: () => focus(70, -40, 1.15), lock: true },
          { t: T('tut.steer.t'), s: T('tut.steer.s'), wait: 'tap', hl: null, cam: focusDefault, lock: true },
          { t: T('tut.give.t'), s: T('tut.give.s'), wait: 'tap', hl: null, cam: focusDefault, lock: true },
          { t: T('tut.ready.t'), s: T('tut.ready.s', { n: L.duration }), wait: 'started', hl: 'start', cam: null },
          END,
        ];
        return { st, home: 4, first: done ? 4 : 0 };
      }
      const st = [];
      const seen = lvSave(L.id).completions > 0;
      if (L.intro && (!seen || L.endless)) st.push({ t: T('lv.' + L.id), s: T('lv.' + L.id + '.intro'), wait: 'tap', hl: 'wind', cam: focusDefault, lock: true });
      st.push({ t: T('tut.ready.t'), s: T('tut.ready.s', { n: L.duration }), wait: 'started', hl: 'start', cam: null });
      st.push(END);
      return { st, home: st.length - 2, first: 0 };
    }
    function show() {
      const st = steps[i];
      $('coach').hidden = !st.t;
      $('coach-title').textContent = st.t;
      $('coach-text').textContent = st.s;
      $('coach-tap').hidden = st.wait !== 'tap';
      $('coach-skip').hidden = i >= home;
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
      get hl() { return steps[i] ? steps[i].hl : null; },
      get firstRun() { return !!(steps[i] && steps[i].firstRun); },
      load(L) { lv = L; const r = stepsFor(L); steps = r.st; home = r.home; i = r.first; show(); },
      refresh() { if (!lv) return; steps = stepsFor(lv).st; if (!$('coach').hidden) show(); },
      show,
      allows(what) { const st = steps[i]; if (!st) return true; if (st.lock) return false; if (st.startOnly) return what === 'start'; return true; },
      tap() { const st = steps[i]; if (st && st.wait === 'tap') { if (st.retryOnTap) retry(); next(); return true; } return false; },
      skip() { if (lv && lv.id === 1) { try { localStorage.setItem('balans.tut2', '1'); } catch (_) {} } placements = []; rebuild(); goto(home); },
      event(e) {
        const st = steps[i];
        if (e === 'placed' && st.wait === 'placed') next();
        else if (e === 'started' && st.wait === 'started') { $('coach').hidden = true; for (const el of document.querySelectorAll('.glow')) el.classList.remove('glow'); }
        else if (e === 'lost' && st.firstRun) next();
        else if (e === 'lost' && i >= home) { goto(home); $('coach').hidden = true; }
        else if (e === 'retry' && i >= home) goto(home);
        else if (e === 'won') { if (lv && lv.id === 1) { try { localStorage.setItem('balans.tut2', '1'); } catch (_) {} } goto(steps.length - 1); }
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
  function updateCoins(gain) {
    $('coins').textContent = save.coins;
    if (gain) { const el = $('btn-coins'); el.classList.remove('gain'); void el.offsetWidth; el.classList.add('gain'); }
  }
  function updateHud() {
    updateCoins();
    $('tray').classList.toggle('live', phase === 'run');
    $('btn-start').disabled = phase !== 'build' || !tut.allows('start');
    if (phase === 'build') $('timer').textContent = level.endless ? T('endless.best', { s: ((save.endless || {}).best || 0).toFixed(1) }) : level.duration + 's';
    $('combo').hidden = phase !== 'run';
    updateQueue();
  }
  // Tray = the items Pilo will be handed, in order. They light up when they arrive and show the hand that took them.
  function updateQueue() {
    const given = sim ? sim.events.filter(e => e.type === 'give') : [];
    const now = sim && sim.offer ? sim.offer.item.id : null;
    for (const el of document.querySelectorAll('.part')) {
      const g = given.find(e => e.item.id === el.dataset.part);
      el.classList.toggle('used', !!g);
      el.classList.toggle('sel', now === el.dataset.part);
      el.classList.toggle('cant', false);
      el.querySelector('.badge').textContent = g ? g.hand : '';
    }
  }
  function buildTray() {
    const wrap = $('parts'); wrap.innerHTML = '';
    const list = level.endless ? (sim ? [...(sim.offer ? [{ item: sim.offer.item.id }] : []), ...sim.queue].slice(0, 4) : []) : S.dropsFor(level);
    for (const d of list) {
      const it = itemOf(d.item);
      const el = document.createElement('div');
      el.className = 'part'; el.dataset.part = it.id;
      el.innerHTML = `<span class="badge"></span><canvas width="80" height="80"></canvas><span class="nm">${T('item.' + it.id).replace(/\s*\(.*\)$/, '')}</span><span class="cost">${it.mass.toFixed(1).replace('.', ',')} kg</span>`;
      const c = el.querySelector('canvas').getContext('2d');
      c.translate(40, 14); c.scale(1.7, 1.7); Pilo.item(c, it.id);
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
  // Live play (Martin, 2026-12-13): hold the left or right half of the screen to make Pilo lean that way.
  // A short tap on a side while something is being handed over gives it to that hand.
  const steer = {
    ptrs: new Map(), keys: { L: false, R: false },
    clear() { this.ptrs.clear(); this.keys.L = this.keys.R = false; this.apply(); },
    apply() {
      let v = 0;
      for (const p of this.ptrs.values()) v += p.side;
      if (this.keys.L) v -= 1; if (this.keys.R) v += 1;
      if (sim) sim.input = clamp(v, -1, 1);
      $('pad-l').classList.toggle('on', [...this.ptrs.values()].some(p => p.side < 0) || this.keys.L);
      $('pad-r').classList.toggle('on', [...this.ptrs.values()].some(p => p.side > 0) || this.keys.R);
    },
  };
  let offerSeen = null;
  function giveTo(hand) {
    if (!sim || !sim.offer) return;
    const got = S.give(sim, hand);
    if (got) { sfx.place(); fx.gave = { hand: got, at: clock }; updateQueue(); }
  }
  function steerDown(e) {
    if (phase !== 'run') return false;
    e.preventDefault();
    const h = sim.offer ? handHit(e.clientX, e.clientY, 55) : null;
    if (h) { giveTo(h); return true; }
    steer.ptrs.set(e.pointerId, { side: e.clientX < cam.w / 2 ? -1 : 1, at: performance.now() });
    steer.apply();
    return true;
  }
  function steerUp(e) {
    const p = steer.ptrs.get(e.pointerId); if (!p) return;
    steer.ptrs.delete(e.pointerId); steer.apply();
    if (phase === 'run' && sim.offer && performance.now() - p.at < 280) giveTo(p.side < 0 ? 'L' : 'R');
  }
  window.addEventListener('pointerup', steerUp);
  window.addEventListener('pointercancel', steerUp);
  for (const id of ['pad-l', 'pad-r']) $(id).addEventListener('pointerdown', e => { audio(); steerDown(e); });
  window.addEventListener('keydown', e => {
    if (phase !== 'run' || e.repeat) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const k = e.key === 'ArrowLeft' ? 'L' : 'R'; steer.keys[k] = true; steer.keys[k + 't'] = performance.now(); steer.apply(); }
  });
  window.addEventListener('keyup', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const k = e.key === 'ArrowLeft' ? 'L' : 'R'; steer.keys[k] = false; steer.apply();
    if (phase === 'run' && sim.offer && performance.now() - (steer.keys[k + 't'] || 0) < 280) giveTo(k);
  });
  canvas.addEventListener('pointerdown', e => {
    audio();
    if (tut.tap()) return;
    if (!$('banner').hidden) { retry(); return; }
    steerDown(e);
  });
  $('coach').addEventListener('pointerdown', e => { e.stopPropagation(); audio(); tut.tap(); });
  $('coach-skip').addEventListener('pointerdown', e => { e.stopPropagation(); tut.skip(); });
  $('banner').addEventListener('pointerdown', () => retry());
  $('btn-start').addEventListener('click', start);
  $('btn-reset').addEventListener('click', retry);
  $('ov-retry').addEventListener('click', retry);
  $('ov-next').addEventListener('click', () => {
    save.bonus = save.bonus || {};
    if (S.LEVELS[levelIdx + 1] && !save.bonus[level.id]) {
      const from = levelIdx, round = level.id;
      $('overlay').hidden = true;
      Archery.start({
        round, mat, fx: FX,
        onShot: () => { save.bonus[round] = { coins: 0, at: Date.now() }; persist(); }, // one shot only, even after a reload
        onDone: coins => { save.bonus[round].coins = coins; save.coins += coins; persist(); updateCoins(!!coins); setLevel(from + 1); },
      });
      return;
    }
    if (S.LEVELS[levelIdx + 1]) setLevel(levelIdx + 1);
    else { $('ov-text').textContent = T('win.end'); $('ov-next').hidden = true; }
  });
  $('ov-shop').addEventListener('click', openShop);
  $('btn-coins').addEventListener('click', () => { if (phase !== 'run') openShop(); });
  $('shop-close').addEventListener('click', closeShop);
  window.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { if (!tut.tap()) start(); } if (e.key === 'r') retry(); });

  // ---------- shop: spend balance coins on Pilo ----------
  const shop = { open: false, from: null, tab: 'parts', onClose: null };
  function openShop(tab, onClose) {
    shop.open = true; shop.onClose = onClose || null;
    shop.from = onClose ? 'over' : $('overlay').hidden ? null : 'overlay';
    if (typeof tab === 'string') shop.tab = tab;
    if (!onClose) $('overlay').hidden = true;
    $('shop').hidden = false; renderShop();
  }
  window.__openShop = openShop;
  function closeShop() {
    shop.open = false; $('shop').hidden = true;
    if (shop.from === 'overlay') $('overlay').hidden = false;
    if (shop.onClose) { const f = shop.onClose; shop.onClose = null; f(); }
  }
  // ride gear in the save: weapons (levels), wheels + hats (owned, worn)
  function gearSave() {
    save.gear = save.gear || { wheels: ['wood'], wheel: 'wood', hats: [], hat: null };
    save.weapons = save.weapons || {};
    return save.gear;
  }
  window.__gear = () => gearSave();
  const WEAPON_COST = { rate: [0, 40, 90, 180], damper: [0, 50, 110, 220], spread: [0, 80, 170, 320], power: [0, 60, 130, 260] };
  function chaChing() { [784, 988, 1319].forEach((f, k) => setTimeout(() => tone(f, 0.25, 'triangle', 0.1), k * 70)); shopFlash = 1; updateCoins(true); }
  function gearRow(pic, name, desc, btnLabel, enabled, onClick, worn, dotsHtml) {
    const row = document.createElement('div'); row.className = 'up' + (worn ? ' worn' : '');
    row.innerHTML = `<img class="pic gear" alt="" src="${pic}"><div class="nm">${name}</div><button class="btn buy" type="button">${btnLabel}</button><div class="ds">${desc}</div>${dotsHtml ? `<div class="dots">${dotsHtml}</div>` : ''}`;
    const b = row.querySelector('.buy'); b.disabled = !enabled; b.addEventListener('click', onClick);
    return row;
  }
  function renderTabs() {
    const box = $('shop-tabs'); box.innerHTML = '';
    for (const t of ['parts', 'weapons', 'wheels', 'hats']) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = T('tab.' + t); b.className = shop.tab === t ? 'on' : '';
      b.addEventListener('click', () => { shop.tab = t; renderShop(); }); box.appendChild(b);
    }
  }
  function renderGearList(list) {
    const g = gearSave(), coin = n => `<span class="coin"></span>${n}`;
    if (shop.tab === 'weapons') {
      let n = 0; for (const k in WEAPON_COST) n += Math.min(3, save.weapons[k] || 0);
      const gt = n >= 8 ? 4 : n >= 4 ? 3 : n >= 1 ? 2 : 1;
      for (const k in WEAPON_COST) {
        const cur = save.weapons[k] || 0, next = WEAPON_COST[k][cur + 1];
        const dots = [0, 1, 2, 3].map(i => `<i class="${i <= cur ? 'on' : ''}"></i>`).join('');
        list.appendChild(gearRow(`img/ride/gun${gt}.webp`, T('gun.' + k), T('gund.' + k), next ? coin(next) : T('shop.max'), !!next && save.coins >= next, () => {
          if (!next || save.coins < next) { sfx.deny(); return; }
          save.coins -= next; save.weapons[k] = cur + 1; persist(); chaChing(); renderShop();
        }, false, dots));
      }
    } else if (shop.tab === 'wheels') {
      for (const w of Gear.WHEELS) {
        const own = g.wheels.includes(w.id), worn = g.wheel === w.id;
        const label = worn ? T('gear.on') : own ? T('gear.equip') : coin(w.price);
        list.appendChild(gearRow(`img/gear/wheel-${w.id}.webp`, T('wheel.' + w.id), T('wheeld.' + w.id), label, !worn && (own || save.coins >= w.price), () => {
          if (!own) { if (save.coins < w.price) { sfx.deny(); return; } save.coins -= w.price; g.wheels.push(w.id); chaChing(); }
          g.wheel = w.id; persist(); renderShop();
        }, worn));
      }
    } else {
      for (const h of Gear.HATS) {
        const own = g.hats.includes(h.id), worn = g.hat === h.id;
        const label = worn ? T('gear.off') : own ? T('gear.equip') : coin(h.price);
        list.appendChild(gearRow(`img/gear/hat-${h.id}.webp`, T('hat.' + h.id), T('hatd.' + h.id), label, worn || own || save.coins >= h.price, () => {
          if (worn) { g.hat = null; persist(); renderShop(); return; }
          if (!own) { if (save.coins < h.price) { sfx.deny(); return; } save.coins -= h.price; g.hats.push(h.id); chaChing(); }
          g.hat = h.id; persist(); renderShop();
        }, worn));
      }
    }
  }
  function renderShop() {
    $('shop-coins').textContent = save.coins;
    renderTabs();
    const list = $('shop-list'); list.innerHTML = '';
    const parts = shop.tab === 'parts';
    $('shop-levels').hidden = $('shop-levels-kicker').hidden = !parts || shop.from === 'over';
    if (!parts) { renderGearList(list); $('shop-look').innerHTML = ''; return; }
    for (const cat of S.PART_CATS) {
      const tier = save.upgrades[cat.id] || 0, cur = cat.parts[tier], nxt = cat.parts[tier + 1];
      const row = document.createElement('div'); row.className = 'up';
      const dots = cat.parts.map((_, k) => `<i class="${k <= tier ? 'on' : ''}"></i>`).join('');
      const label = nxt ? `<span class="coin"></span>${nxt.price}` : T('shop.max');
      const show = nxt || cur;
      row.innerHTML = `<img class="pic" alt="" src="img/parts/${cat.id}-${show.tier}.jpg"><div class="nm">${T('cat.' + cat.id)} <span class="tier">${T('tier.' + tier)}</span></div><button class="btn buy" type="button">${label}</button>
        <div class="ds">${T('catd.' + cat.id)}. ${T('catr.' + cat.id)}. ${T('shop.now')}: ${T('part.' + cur.id)}${nxt ? ' → ' + T('part.' + nxt.id) : ''}</div>
        <div class="dots">${dots}</div>`;
      const b = row.querySelector('.buy');
      b.disabled = !nxt || save.coins < nxt.price;
      b.addEventListener('click', () => buy(cat));
      list.appendChild(row);
    }
    const nextAt = mat.stage < 10 ? Pilo.totalForStage(mat.stage + 1) - mat.total : 0;
    $('shop-look').innerHTML = `<b>${T('shop.stage', { n: mat.stage })}</b><br>${T('stage.' + mat.stage)}<br>${mat.stage < 10 ? T('shop.next', { n: nextAt, name: T('stage.' + (mat.stage + 1)) }) : T('shop.full')}`;
    const lv = $('shop-levels'); lv.innerHTML = '';
    { const b = document.createElement('button'); b.type = 'button'; b.className = 'lv endless' + (level.endless ? ' cur' : ''); b.disabled = !endlessOpen();
      b.innerHTML = `<div class="k">∞</div><div class="n">${T('lv.99')}</div><div class="st">${T('endless.best', { s: ((save.endless || {}).best || 0).toFixed(1).replace('.', ',') })}</div>`;
      b.addEventListener('click', () => { shop.open = false; startEndless(); }); lv.appendChild(b); }
    S.LEVELS.forEach((L, idx) => {
      const r = save.levels[L.id] || { stars: 0 };
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'lv' + (idx === levelIdx ? ' cur' : '');
      b.disabled = !unlocked(idx);
      b.innerHTML = `<div class="k">${T('hud.level')} ${L.id}${unlocked(idx) ? '' : ' · ' + T('shop.locked')}</div><div class="n">${T('lv.' + L.id)}</div><div class="st">${'★'.repeat(r.stars)}${'☆'.repeat(3 - r.stars)}</div>`;
      b.addEventListener('click', () => { shop.open = false; setLevel(idx); });
      lv.appendChild(b);
    });
  }
  function buy(cat) {
    const tier = save.upgrades[cat.id] || 0, nxt = cat.parts[tier + 1];
    if (!nxt || save.coins < nxt.price) { sfx.deny(); return; }
    save.coins -= nxt.price; save.upgrades[cat.id] = tier + 1; persist();
    const before = mat.stage;
    mat = Pilo.materials(save.upgrades);
    if (mat.stage > before) playStageUp(mat);
    [784, 988, 1319].forEach((f, k) => setTimeout(() => tone(f, 0.25, 'triangle', 0.1), k * 70));
    shopFlash = 1;
    if (phase === 'build') rebuild();
    updateCoins(true); renderShop();
  }
  // New look stage reached: Martin's upgrade video, tap to skip.
  function playStageUp(m) {
    const box = $('stageup'), v = $('upgrade-video');
    $('su-title').textContent = T('stageup', { n: m.stage, name: T('stage.' + m.stage) });
    box.hidden = false; v.currentTime = 0; v.muted = false;
    const p = v.play();
    if (p && p.catch) p.catch(() => { v.muted = true; v.play().catch(() => { box.hidden = true; }); });
    v.onended = () => { box.hidden = true; };
  }
  $('stageup').addEventListener('pointerdown', e => { e.stopPropagation(); const v = $('upgrade-video'); v.pause(); $('stageup').hidden = true; });
  let shopFlash = 0;
  function drawShopPilo(t, dt) {
    if (!shop.open) return;
    const c = $('shop-pilo').getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, 300, 340);
    shopFlash = Math.max(0, shopFlash - dt * 1.5);
    if (shopFlash > 0) { c.fillStyle = `rgba(255,210,122,${shopFlash * 0.35})`; c.beginPath(); c.arc(150, 190, 130 * (1.2 - shopFlash * 0.4), 0, Math.PI * 2); c.fill(); }
    c.translate(150, 200); c.scale(1.75, 1.75); c.rotate(Math.sin(t * 1.3) * 0.05);
    const g = gearSave(), bob = Math.sin(t * 2) * 1.5;
    Pilo.draw(c, { mat, mood: shopFlash > 0.2 ? 'happy' : 'calm', time: t, fx: 1, coreColor: S.SCALE[0], levelColor: S.SCALE[0], propAngle: t * 6, bob, armSwing: Math.sin(t * 1.3) * 0.2, noProp: !!g.hat });
    if (window.Gear) Gear.draw(c, g, { spin: t * 2, bob });
  }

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

  // ---------- habitat: the living room ----------
  function drawLivingRoom(t, windS) {
    const { w, h } = cam;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#2a1c16'); g.addColorStop(0.65, '#3a271c'); g.addColorStop(1, '#4a3122');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // wallpaper stripes
    ctx.fillStyle = 'rgba(255,220,170,0.035)';
    for (let x = -2400; x <= 3600; x += 48) { const a = W2S(x, -2600), b = W2S(x + 22, FLOOR_Y); if (b.x < 0 || a.x > w) continue; ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); }
    // wainscot
    const wy = W2S(0, 120).y, fy0 = W2S(0, FLOOR_Y).y;
    ctx.fillStyle = '#3b2418'; ctx.fillRect(0, wy, w, fy0 - wy);
    ctx.fillStyle = 'rgba(255,200,140,0.08)'; ctx.fillRect(0, wy, w, Math.max(2, 3 * cam.s));
    // fireplace (left), warm glow
    const f0 = W2S(-330, 40), f1 = W2S(-170, FLOOR_Y);
    ctx.fillStyle = '#6e4a36'; ctx.fillRect(f0.x, f0.y, f1.x - f0.x, f1.y - f0.y);
    const m0 = W2S(-345, 30), m1 = W2S(-155, 44); ctx.fillStyle = '#4a2e1e'; ctx.fillRect(m0.x, m0.y, m1.x - m0.x, m1.y - m0.y);
    const h0 = W2S(-300, 100), h1 = W2S(-200, FLOOR_Y); ctx.fillStyle = '#140c08'; ctx.fillRect(h0.x, h0.y, h1.x - h0.x, h1.y - h0.y);
    const fl = 0.75 + 0.25 * Math.sin(t * 9) * Math.sin(t * 5.3);
    const fc = W2S(-250, FLOOR_Y - 20);
    const fg = ctx.createRadialGradient(fc.x, fc.y, 0, fc.x, fc.y, 260 * cam.s);
    fg.addColorStop(0, `rgba(255,150,60,${0.35 * fl})`); fg.addColorStop(1, 'rgba(255,150,60,0)');
    ctx.fillStyle = fg; ctx.fillRect(0, 0, w, h);
    for (let k = 0; k < 3; k++) {
      const x = -265 + k * 18, ht = (30 + 12 * Math.sin(t * 7 + k * 2)) * cam.s, b = W2S(x, FLOOR_Y - 8);
      ctx.fillStyle = k === 1 ? '#ffd27a' : '#ff8a3c';
      ctx.beginPath(); ctx.moveTo(b.x - 9 * cam.s, b.y); ctx.quadraticCurveTo(b.x, b.y - ht * 1.3, b.x + 9 * cam.s, b.y); ctx.fill();
    }
    // picture frames
    for (const [x, y, fw, fh, c] of [[-290, -150, 70, 54, '#5d7f6a'], [-200, -140, 44, 60, '#8a5a4a'], [170, -160, 90, 64, '#5a6f8f']]) {
      const a = W2S(x, y), b = W2S(x + fw, y + fh);
      ctx.fillStyle = '#c8893a'; ctx.fillRect(a.x - 4 * cam.s, a.y - 4 * cam.s, b.x - a.x + 8 * cam.s, b.y - a.y + 8 * cam.s);
      ctx.fillStyle = c; ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.moveTo(a.x, b.y); ctx.lineTo((a.x + b.x) / 2, a.y + (b.y - a.y) * 0.4); ctx.lineTo(b.x, b.y); ctx.fill();
    }
    // sofa (right, back)
    const s0 = W2S(150, 110), s1 = W2S(360, FLOOR_Y - 14);
    ctx.fillStyle = '#7a3b3b'; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(s0.x, s0.y, s1.x - s0.x, s1.y - s0.y, 14 * cam.s) : ctx.rect(s0.x, s0.y, s1.x - s0.x, s1.y - s0.y); ctx.fill();
    const c0 = W2S(165, 150), c1 = W2S(345, 175); ctx.fillStyle = '#934848'; ctx.fillRect(c0.x, c0.y, c1.x - c0.x, c1.y - c0.y);
    ctx.fillStyle = '#c4618f'; const pc = W2S(190, 135); ctx.beginPath(); ctx.ellipse(pc.x, pc.y, 20 * cam.s, 14 * cam.s, -0.2, 0, Math.PI * 2); ctx.fill();
    // floor: boards + carpet
    const fy = fy0;
    if (fy < h) {
      const g2 = ctx.createLinearGradient(0, fy, 0, h);
      g2.addColorStop(0, '#6b4528'); g2.addColorStop(1, '#2e1d10');
      ctx.fillStyle = g2; ctx.fillRect(0, fy, w, h - fy);
      const r0 = W2S(-150, FLOOR_Y), vx = W2S(0, 0).x;
      ctx.fillStyle = '#7a2f3a'; ctx.beginPath(); ctx.moveTo(r0.x, fy + 4); ctx.lineTo(vx + 150 * cam.s, fy + 4); ctx.lineTo(vx + 260 * cam.s, h); ctx.lineTo(vx - 260 * cam.s, h); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,210,150,0.25)'; ctx.lineWidth = Math.max(1, 2 * cam.s); ctx.stroke();
    }
    // floor lamp
    const lp = W2S(110, -40);
    const lg = ctx.createRadialGradient(lp.x, lp.y, 0, lp.x, lp.y, 300 * cam.s);
    lg.addColorStop(0, 'rgba(255,210,140,0.22)'); lg.addColorStop(1, 'rgba(255,210,140,0)');
    ctx.fillStyle = lg; ctx.fillRect(0, 0, w, h);
    const lb = W2S(110, FLOOR_Y); ctx.strokeStyle = '#2a1c14'; ctx.lineWidth = Math.max(1, 3 * cam.s);
    ctx.beginPath(); ctx.moveTo(lb.x, lb.y); ctx.lineTo(lp.x, lp.y); ctx.stroke();
    ctx.fillStyle = '#e8d2a6'; ctx.beginPath(); ctx.moveTo(lp.x - 16 * cam.s, lp.y - 30 * cam.s); ctx.lineTo(lp.x + 16 * cam.s, lp.y - 30 * cam.s); ctx.lineTo(lp.x + 26 * cam.s, lp.y + 4 * cam.s); ctx.lineTo(lp.x - 26 * cam.s, lp.y + 4 * cam.s); ctx.closePath(); ctx.fill();
  }
  // Oscillating fan in the foreground: its head turns with the wind direction.
  let fanYaw = 0;
  function drawFan(t, windS) {
    const target = phase === 'run' ? clamp(sim.wind / windMax() * 1.6, -1, 1) : Math.sin(clock * 2 * Math.PI / level.wind.period);
    fanYaw = lerp(fanYaw, target, 0.15);
    const base = W2S(-140, FLOOR_Y + 6), head = W2S(-140, 120), k = cam.s;
    ctx.save();
    ctx.fillStyle = '#2b3a3f'; ctx.beginPath(); ctx.ellipse(base.x, base.y, 34 * k, 9 * k, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#3d5257'; ctx.lineWidth = 7 * k; ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(head.x, head.y); ctx.stroke();
    const sx = Math.max(0.25, Math.abs(Math.cos(fanYaw * 0.9)));
    ctx.translate(head.x + fanYaw * 10 * k, head.y);
    ctx.scale(sx, 1);
    ctx.fillStyle = '#3d5257'; ctx.beginPath(); ctx.arc(-fanYaw * 18 * k / sx, 0, 14 * k, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#9fb7bb'; ctx.lineWidth = 2.5 * k; ctx.beginPath(); ctx.arc(0, 0, 40 * k, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 1 * k; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * 40 * k, Math.sin(a) * 40 * k); ctx.stroke(); }
    const spin = t * (8 + windS * 30);
    ctx.fillStyle = 'rgba(200,230,235,0.45)';
    for (let i = 0; i < 3; i++) { const a = spin + i * Math.PI * 2 / 3; ctx.beginPath(); ctx.ellipse(Math.cos(a) * 20 * k, Math.sin(a) * 20 * k, 18 * k, 8 * k, a, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#c8893a'; ctx.beginPath(); ctx.arc(0, 0, 6 * k, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // ---------- Martin's decor: background, midground and floor as parallax layers ----------
  const FLOOR_FRAC = { zolder: 0.804, woonkamer: 0.792, hal: 0.801, keuken: 0.76, kelder: 0.76, tuin: 0.763, straat: 0.76 };
  const DECOR = {};
  function decor(name) {
    if (!DECOR[name]) {
      const d = {};
      for (const l of ['bg', 'mid', 'floor']) {
        const im = new Image();
        im.src = `img/bg/${name === 'straat' && l === 'floor' ? 'kelder' : name}-${l}.webp`; // street floor not delivered yet: cobbles from the cellar
        d[l] = im;
      }
      DECOR[name] = d;
    }
    return DECOR[name];
  }
  const ready = im => im && im.complete && im.naturalWidth > 0;
  function drawDecor(name) {
    if (!FLOOR_FRAC[name]) return false;
    const d = decor(name);
    if (!ready(d.bg)) return false;
    const ft = FLOOR_FRAC[name], IW = 1600, IH = 900;
    const yF1 = cam.cy + (FLOOR_Y - 14 - (VIEW.y0 + VIEW.y1) / 2) * cam.base; // floor line at zoom 1
    const s0 = Math.max(cam.w * 1.15 / IW, yF1 / (ft * IH), (cam.h - yF1) / ((1 - ft) * IH)) * 1.02;
    const yF = W2S(0, FLOOR_Y - 14).y, x0 = W2S(0, 0).x;
    for (const [l, p] of [['bg', 0.35], ['mid', 0.7], ['floor', 1]]) {
      const im = d[l]; if (!ready(im)) continue;
      // props a bit smaller than the room behind them, so Pilo stays the star
      const s = s0 * Math.pow(view.zoom, p) * (l === 'mid' ? 0.72 : 1), w = IW * s, h = IH * s;
      const cx = cam.w / 2 + (x0 - cam.w / 2) * p, ya = yF1 + (yF - yF1) * p;
      ctx.drawImage(im, cx - w / 2, ya - ft * h, w, h);
    }
    // Soft shade behind Pilo so he reads well against a busy room.
    const pc = W2S(0, -60), r = 230 * cam.s;
    const g = ctx.createRadialGradient(pc.x, pc.y, 0, pc.x, pc.y, r);
    g.addColorStop(0, 'rgba(15,9,4,0.58)'); g.addColorStop(0.55, 'rgba(15,9,4,0.3)'); g.addColorStop(1, 'rgba(15,9,4,0)');
    ctx.fillStyle = g; ctx.fillRect(pc.x - r, pc.y - r, 2 * r, 2 * r);
    return true;
  }
  // Preload the current and next room.
  function preloadDecor() { decor(level.habitat); const n = S.LEVELS[levelIdx + 1]; if (n) decor(n.habitat); }

  // ---------- neon signals per element: drips, rain, shaking ----------
  let drops = [];
  function drawElement(t, windS) {
    const el = level.element, dt = 1 / 60;
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    if (el === 'water') {
      // a leaking pipe above Pilo's hand that holds the bucket (or the middle)
      const a = Object.values(sim.arms).find(x => x.item && x.item.fill && !x.broken);
      const hp = a ? handWorld(a.id) : { x: 0, y: -20 };
      if (Math.random() < 0.25) drops.push({ x: hp.x + rand(-4, 4), y: -190, vy: 0, kind: 'drip', tx: hp.y });
      for (const p of drops) { p.vy += 900 * dt; p.y += p.vy * dt; }
      drops = drops.filter(p => p.y < (p.tx || FLOOR_Y));
      ctx.fillStyle = 'rgba(62,240,255,0.85)';
      for (const p of drops) { const c = W2S(p.x, p.y); ctx.beginPath(); ctx.ellipse(c.x, c.y, 2.2 * cam.s, 4.5 * cam.s, 0, 0, Math.PI * 2); ctx.fill(); }
      const pipe = W2S(hp.x - 40, -196), pe = W2S(hp.x + 6, -188);
      ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = '#6b6f76'; ctx.fillRect(pipe.x, pipe.y, pe.x - pipe.x, 10 * cam.s);
    } else if (el === 'regen' || el === 'storm') {
      const n = (el === 'storm' ? 4 : 3);
      for (let i = 0; i < n; i++) drops.push({ x: rand(VIEW.x0 - 200, VIEW.x1 + 200), y: VIEW.y0 - 80, vy: rand(700, 900) });
      const slant = (phase === 'run' ? sim.wind / windMax() : 0) * 0.6;
      for (const p of drops) { p.y += p.vy * dt; p.x += slant * p.vy * dt; }
      drops = drops.filter(p => p.y < FLOOR_Y);
      ctx.strokeStyle = 'rgba(62,240,255,0.55)'; ctx.lineWidth = Math.max(1.2, 1.6 * cam.s);
      ctx.beginPath();
      for (const p of drops) { const a = W2S(p.x, p.y), b = W2S(p.x - slant * 22, p.y - 22); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
      ctx.stroke();
      if (el === 'storm' && Math.random() < 0.004) fx.flash = Math.max(fx.flash, 0.35);
    } else if (el === 'trillen') {
      // shake marks next to the post, stronger when the counter rattles
      const k = phase === 'run' ? clamp(Math.abs(Math.sin(sim.t * 2 * Math.PI / level.wind.period)), 0, 1) : 0.3;
      ctx.strokeStyle = `rgba(62,240,255,${0.25 + 0.5 * k})`; ctx.lineWidth = 2;
      for (const sd of [-1, 1]) for (let i = 0; i < 3; i++) {
        const c = W2S(sd * (26 + i * 12), FLOOR_Y - 30);
        ctx.beginPath(); ctx.arc(c.x, c.y, (10 + i * 8) * cam.s, sd < 0 ? Math.PI * 0.75 : -Math.PI * 0.25, sd < 0 ? Math.PI * 1.25 : Math.PI * 0.25); ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawPost() {
    const top = W2S(0, 0), bot = W2S(0, FLOOR_Y);
    const wpx = 9 * cam.s;
    const g = ctx.createLinearGradient(top.x - wpx, 0, top.x + wpx, 0);
    g.addColorStop(0, '#4d3019'); g.addColorStop(0.45, '#9a6a3c'); g.addColorStop(1, '#3d2614');
    ctx.fillStyle = g; ctx.fillRect(top.x - wpx, top.y, wpx * 2, bot.y - top.y);
    for (const y of [30, 80, 125]) { const p = W2S(0, y); ctx.fillStyle = '#6e4626'; ctx.beginPath(); ctx.ellipse(p.x, p.y, 13 * cam.s, 5 * cam.s, 0, 0, Math.PI * 2); ctx.fill(); }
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
      c.save(); c.translate(ex, ey + 7); c.rotate(-sim.theta); Pilo.item(c, a.item.id, 0, a.item.fill ? a.item.mass / a.item.maxMass : 0); c.restore();
    };
    const armCol = a => (!a.item || a.broken) ? null : scaleCol(clamp(a.stress, 0, 1));
    const windS = windStrength();
    return Object.assign({
      mood, time: t, fx: FX, mat, coreColor: scaleCol(st), levelColor: scaleCol(st),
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
    if (phase !== 'run' || !sim.offer) return;
    const strong = true;
    for (const h of level.hands) {
      const filled = false;
      const hw = handWorld(h.id), p = W2S(hw.x, hw.y);
      const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
      ctx.save();
      ctx.strokeStyle = COL.cyan; ctx.lineWidth = 2;
      ctx.shadowColor = COL.cyan; ctx.shadowBlur = FX * (strong ? 18 : 8);
      ctx.globalAlpha = filled ? 0.35 : 0.6 + 0.4 * pulse;
      ctx.beginPath(); ctx.arc(p.x, p.y, (18 + pulse * (strong ? 8 : 3)) * cam.s, 0, Math.PI * 2); ctx.stroke();
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      ctx.fillStyle = COL.cyan; ctx.font = `700 ${Math.max(10, 11 * cam.s)}px system-ui`; ctx.textAlign = 'center';
      ctx.fillText(T(h.id === 'L' ? 'hud.left' : 'hud.right'), p.x, p.y + 44 * cam.s);
      ctx.restore();
    }
  }

  // The item being handed over: floats above Pilo with a countdown ring; tap a side to choose the hand.
  // A surprise gust is coming: a flashing warning on the side it will come from.
  function drawGustWarning(t) {
    if (phase !== 'run' || !sim.warn) return;
    const fromLeft = sim.warn.dir > 0, k = 1 - sim.warn.in / sim.warn.of;
    const x = fromLeft ? 44 + cam.w * 0.02 : cam.w - 44 - cam.w * 0.02, y = cam.top + (cam.h - cam.top) * 0.36;
    const blink = Math.sin(t * 22) > -0.2 ? 1 : 0.35;
    ctx.save(); ctx.globalAlpha = blink;
    ctx.fillStyle = COL.red; ctx.shadowColor = COL.red; ctx.shadowBlur = FX * 20;
    ctx.font = `900 ${Math.round(22 + 10 * k)}px system-ui`; ctx.textAlign = 'center';
    ctx.fillText(fromLeft ? '»' : '«', x, y);
    ctx.font = '800 12px system-ui'; ctx.fillText(T('gust.warn'), x + (fromLeft ? 30 : -30), y + 22);
    const g = ctx.createLinearGradient(fromLeft ? 0 : cam.w, 0, fromLeft ? cam.w * 0.12 : cam.w * 0.88, 0);
    g.addColorStop(0, `rgba(255,51,85,${0.35 * k})`); g.addColorStop(1, 'rgba(255,51,85,0)');
    ctx.shadowBlur = 0; ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(fromLeft ? 0 : cam.w * 0.88, 0, cam.w * 0.12, cam.h);
    ctx.restore();
  }
  function popCombo(text, bad) {
    const el = document.createElement('div'); el.className = 'combo-pop' + (bad ? ' bad' : ''); el.textContent = text;
    document.body.appendChild(el); setTimeout(() => el.remove(), 1100);
  }
  function drawOffer() {
    const el = $('offer'), o = phase === 'run' && sim.offer;
    el.hidden = !o; if (!o) return;
    const left = clamp((o.until - sim.t) / (o.until - o.at), 0, 1);
    const txt = T('offer.tap', { item: T('item.' + o.item.id).replace(/\s*\(.*\)$/, '').toLowerCase() });
    if (el.dataset.k !== txt) { el.dataset.k = txt; $('offer-text').textContent = txt; }
    const bar = $('offer-bar'); bar.style.width = (left * 100) + '%'; bar.classList.toggle('late', left < 0.35);
  }

  // ---------- neon signals: wind ----------
  function updateStreaks(dt, s) {
    const want = Math.round((18 + 50 * s) * (TOUCH ? 0.6 : 1));
    while (streaks.length < want) streaks.push(newStreak(streaks.length < want / 2));
    const dir = windDir();
    for (const p of streaks) { p.x += dir * (300 + 600 * s) * p.v * dt; p.y += Math.sin(clock * 2 + p.ph) * 12 * dt; p.life -= dt; }
    streaks = streaks.filter(p => p.life > 0 && p.x > VIEW.x0 - 300 && p.x < VIEW.x1 + 300);
  }
  function newStreak(anywhere) {
    const d = windDir();
    return { x: anywhere ? rand(VIEW.x0 - 100, 280) : d < 0 ? rand(220, 300) : rand(-330, -250), y: rand(-165, -40) + rand(-40, 120), v: rand(0.6, 1.3), len: rand(20, 60), life: rand(1.5, 3), ph: rand(0, 6) };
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
    const right = windDir() < 0;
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
    ctx.fillText(T('hud.wind'), x + dir * 6, cy - gh / 2 - 18);
    ctx.fillStyle = COL.cyan; ctx.fillText(T(s < 0.45 ? 'wind.weak' : s < 0.75 ? 'wind.mid' : 'wind.gust') + (right ? ' ←' : ' →'), x + dir * 6, cy - gh / 2 - 6);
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
      Pilo.part(ctx, p.name, 0, 0, 0, { mat, mood: 'dizzy', propAngle: p.spin, time: clock, fx: FX, levelColor: S.SCALE[S.STEPS - 1], coreColor: S.SCALE[S.STEPS - 1] });
      ctx.restore();
    }
    for (const p of fx.bits) {
      const c = W2S(p.x, p.y), s = p.size * cam.s;
      ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(p.r); ctx.globalAlpha = Math.min(1, p.life);
      ctx.beginPath(); ctx.arc(0, 0, s * 0.5, 0, Math.PI * 2); ctx.fillStyle = mat.body.main; ctx.fill();
      ctx.strokeStyle = mat.body.dark; ctx.lineWidth = 1.2; ctx.stroke();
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
      ctx.fillStyle = COL.green; ctx.shadowColor = COL.green; ctx.shadowBlur = 24; ctx.fillText(T('win.big'), 0, 0);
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

  // ---------- results ----------
  function score() {
    const green = sim.greenTime / level.duration, left = 0;
    const [g2, g3] = level.stars || [0.6, 0.8];
    let stars = 1; if (green >= g2) stars = 2; if (green >= g3) stars = 3;
    return { stars, green, left };
  }
  function failText() {
    const arm = sim.events.find(e => e.type === 'arm');
    if (arm) return T('fail.arm', { item: T('item.' + arm.item.id).replace(/\s*\(.*\)$/, '').toLowerCase(), side: T(arm.hand === 'L' ? 'fail.left' : 'fail.right') });
    if (!sim.steered) return T('fail.steer');
    const stack = Object.values(sim.arms).find(a => a.item && a.item.stack > 1);
    if (stack && sim.events.some(e => e.type === 'arm')) return T('fail.stack');
    const tip = save.coins >= 25 ? T('fail.tip') : '';
    const m = level.wind.mode;
    if (m === 'sweep') {
      if (placements.length === 1 && false) return T('fail.sweep1');
      return T('fail.sweep2') + tip;
    }
    if (m === 'bursts') return T('fail.bursts') + tip;
    if (m === 'shake') return T('fail.shake') + tip;
    if (m === 'switch') return T('fail.switch') + tip;
    if (m === 'storm') return T('fail.storm') + tip;
    if (placements.some(p => itemOf(p.item).fill)) return T('fail.water') + tip;
    const leanLeft = sim.theta < 0, windFromRight = level.wind.from === 'right';
    if (leanLeft && windFromRight) {
      return T('fail.lean');
    }
    return T('fail.lean');
  }
  function endlessResult() {
    save.endless = save.endless || { best: 0, runs: 0 };
    const sec = sim.t, rec = sec > save.endless.best;
    save.endless.runs++; if (rec) save.endless.best = sec;
    const coins = Math.round(sim.comboCoins * 0.35 * (sim.level.coinMul || 1)); // endless pays less per second than the rooms
    save.coins += coins; persist(); updateCoins(coins > 0);
    showBanner(rec ? T('endless.record') : sec.toFixed(1).replace('.', ',') + ' s',
      (rec ? sec.toFixed(1).replace('.', ',') + ' s · ' : T('endless.best', { s: save.endless.best.toFixed(1).replace('.', ',') }) + ' · ') + T('win.coins', { n: coins }) + ' · x' + sim.bestCombo);
    if (rec) { $('banner').classList.add('record'); [784, 988, 1175, 1568].forEach((f, k) => setTimeout(() => tone(f, 0.2, 'triangle', 0.1), k * 90)); }
  }
  function showBanner(title, text) {
    $('banner').classList.remove('record');
    $('bn-title').textContent = title; $('bn-text').textContent = text; $('bn-tap').textContent = T('lose.tap');
    $('banner').hidden = false;
  }
  function finishWin() {
    phase = 'done'; targetScale = 1; $('danger').style.opacity = 0;
    fx.winAt = clock;
    for (let i = 0; i < (TOUCH ? 90 : 160); i++) {
      const a = rand(0, Math.PI * 2), sp = rand(150, 900);
      fx.sparks.push({ x: 0, y: -60, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.6, 1.4), col: Math.random() < 0.5 ? COL.green : '#ffd27a' });
    }
    sfx.win();
    const { stars, green, left } = score();
    const rec = lvSave(level.id), first = rec.completions === 0;
    let earn = first ? level.reward + 15 * stars : 5 * stars;
    if (!first && stars > rec.stars) earn += 15 * (stars - rec.stars);
    earn = Math.round((earn + sim.comboCoins) * (sim.level.coinMul || 1));
    rec.completions++; rec.stars = Math.max(rec.stars, stars); rec.bestGreen = Math.max(rec.bestGreen, Math.round(green * 100) / 100);
    save.coins += earn; persist();
    setTimeout(() => { updateCoins(true); tone(1175, 0.2, 'triangle', 0.1); }, 1200);
    $('overlay').querySelector('.card').className = 'card win';
    $('ov-kicker').textContent = T('win.kicker', { n: level.id });
    $('ov-title').textContent = T('win.title');
    $('ov-stars').innerHTML = [0, 1, 2].map(i => `<span class="${i < stars ? '' : 'off'}">★</span>`).join('');
    $('ov-text').innerHTML = `<div class="earn"><span class="coin"></span>${T('win.coins', { n: earn })}</div>${T('win.text2', { g: Math.round(green * 100) })}${stars < 3 ? T('win.more') : ''}`;
    $('ov-next').hidden = false;
    $('ov-next').textContent = T(S.LEVELS[levelIdx + 1] ? 'win.next' : 'win.on');
    setTimeout(() => { if (!shop.open) $('overlay').hidden = false; }, 2600);
  }

  // ---------- frame ----------
  function render(t, windS) {
    ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
    const decorOk = drawDecor(level.habitat);
    if (!decorOk) { if (level.habitat === 'woonkamer') drawLivingRoom(t, windS); else drawWorkshop(t, windS); }
    drawPost();
    drawPilo(t);
    drawHandTargets(t);
    drawFx();
    drawOffer();
    drawGustWarning(t);
    if (level.habitat === 'woonkamer' && !decorOk) drawFan(t, windS);
    drawElement(t, windS);
    drawStreaks(windS);
    drawWindEdge(windS, t);
    drawDragGhost();
  }
  // ---------- start screen (Martin's art); the promo video plays from the options ----------
  (function startScreen() {
    const box = $('intro');
    const leave = () => { audio(); tryLockLandscape(); box.hidden = true; resize(); };
    const label = () => {
      $('start-lv-n').textContent = T('start.level', { n: level.id });
      $('start-lv-name').textContent = T('lv.' + level.id);
      $('start-end').classList.toggle('locked', !endlessOpen());
      $('start-end-best').textContent = endlessOpen() ? T('endless.best', { s: ((save.endless || {}).best || 0).toFixed(1).replace('.', ',') }) : T('endless.locked');
    };
    label(); I18N.onChange(label); window.__startLabel = label;
    // Play = de rit (shooter prototype in the attic, Martin 2026-12-14). The balance rooms stay on the Level plate.
    $('intro-play').addEventListener('click', e => {
      e.stopPropagation(); audio(); tryLockLandscape();
      Ride.start({ mat: () => mat, muted: () => muted, addCoins: n => { save.coins += n; persist(); updateCoins(true); }, onExit: () => { box.hidden = false; label(); },
        coins: () => save.coins, weapons: () => (save.weapons = save.weapons || {}), gear: () => gearSave(), upgrades: () => save.upgrades,
        openShop: done => openShop('weapons', done),
        buyWeapon: (k, price) => { if (save.coins < price) return false; save.coins -= price; save.weapons = save.weapons || {}; save.weapons[k] = (save.weapons[k] || 0) + 1; persist(); updateCoins(true); return true; } });
    });
    $('start-lv').addEventListener('click', e => { e.stopPropagation(); leave(); }, true);
    $('start-up').addEventListener('click', e => { e.stopPropagation(); openShop('weapons', () => label()); });
    $('start-end').addEventListener('click', e => { e.stopPropagation(); if (!endlessOpen()) { sfx.deny(); return; } leave(); startEndless(); });

    $('intro-opt').addEventListener('click', e => { e.stopPropagation(); openOptions(); });
    const v = $('intro-video');
    const endPromo = () => { v.pause(); $('promo').hidden = true; };
    window.playPromo = () => {
      $('promo').hidden = false; v.currentTime = 0; v.muted = muted;
      const p = v.play(); if (p && p.catch) p.catch(() => { v.muted = true; v.play().catch(endPromo); });
    };
    v.addEventListener('ended', endPromo);
    $('promo-skip').addEventListener('click', e => { e.stopPropagation(); endPromo(); });
  })();

  // Portrait on a phone: show Pilo on the rotate screen and try to lock landscape where the browser allows it.
  const portraitMq = matchMedia('(orientation: portrait) and (pointer: coarse), (orientation: portrait) and (max-width: 600px)');
  function drawRotatePilo(t) {
    if (!portraitMq.matches) return;
    const c = $('rotate-pilo').getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, 240, 260);
    const tilt = Math.sin(t * 1.4) * 0.12;
    c.translate(120, 170); c.scale(1.4, 1.4); c.rotate(tilt);
    Pilo.draw(c, { mat, time: t, fx: FX, mood: Math.abs(tilt) > 0.1 ? 'worried' : 'calm', coreColor: S.SCALE[0], levelColor: S.SCALE[Math.round(Math.abs(tilt) * 40)], bubble: -tilt * 4, propAngle: t * 6, armSwing: -tilt * 5 });
  }
  function tryLockLandscape() {
    try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (_) {}
  }
  window.addEventListener('pointerdown', tryLockLandscape, { once: true });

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
      // Near-fall: slow motion and a red edge, so the scare is felt and there is just time to save him.
      const lean = Math.abs(sim.theta / S.DEG) / sim.level.failAngle;
      if (!fx.close && lean > 0.6) { fx.close = true; targetScale = 0.35; sfx.heart && sfx.heart(); }
      else if (fx.close && lean < 0.45) { fx.close = false; targetScale = 1; }
      $('danger').style.opacity = clamp((lean - 0.45) / 0.4, 0, 1).toFixed(2);
      if (sim.warn && fx.warnFor !== sim.warn.of + sim.warn.dir + Math.round(sim.t - sim.warn.in)) { fx.warnFor = sim.warn.of + sim.warn.dir + Math.round(sim.t - sim.warn.in); tone(330, 0.18, 'square', 0.06); setTimeout(() => tone(330, 0.18, 'square', 0.06), 220); }
      if (sim.input) sim.steered = true;
      placements = sim.events.filter(e => e.type === 'give').map(e => ({ hand: e.hand, item: e.item.id }));
      const key = sim.offer ? sim.offer.at : null;
      if (key !== offerSeen) { offerSeen = key; if (key !== null) tone(880, 0.12, 'triangle', 0.08); if (level.endless) buildTray(); updateQueue(); }
      // Combo feedback
      for (let k = fx.comboSeen || 0; k < sim.events.length; k++) {
        const e = sim.events[k];
        if (e.type === 'combo') { tone(523 * Math.pow(1.122, e.n), 0.14, 'triangle', 0.09); popCombo('x' + e.n, false); }
        if (e.type === 'comboLost') { tone(160, 0.22, 'sawtooth', 0.05, 90); popCombo(T('combo.lost'), true); }
      }
      fx.comboSeen = sim.events.length;
      const cb = $('combo'); cb.textContent = 'x' + sim.combo + ' · ' + Math.floor(sim.comboCoins);
      cb.className = 'combo c' + sim.combo;
      if (fx.autoSeen !== sim.events.length) { fx.autoSeen = sim.events.length; updateQueue(); }
    }

    if (phase === 'run') {
      $('timer').textContent = level.endless ? sim.t.toFixed(1) + 's' : Math.max(0, level.duration - sim.t).toFixed(1) + 's';
      if (sim.state === 'lost') { phase = 'done'; beginFailure(); }
      else if (sim.state === 'won') { tut.event('won'); finishWin(); }
    }
    if (fx.failAt && !fx.fallAt && clock - fx.failAt > 0.7) fall();
    if (fx.fallAt && !fx.lostShown && clock - fx.fallAt > (level.endless ? 0.9 : 1.9)) {
      fx.lostShown = true;
      const first = tut.firstRun;
      tut.event('lost');
      if (level.endless) endlessResult();
      else if (!first) showBanner(T('lose.' + (1 + Math.floor(Math.random() * 3))), failText());
    }
    drawShopPilo(clock, dt);
    drawRotatePilo(clock);
    updateFx(dt);
    updateCamera(dt);
    const windS = windStrength();
    updateBalanceBar();
    render(clock, windS);
    updateStreaks(dt, windS);
    requestAnimationFrame(frame);
  }

  // ---------- options: language and sound ----------
  let muted = false;
  try { muted = localStorage.getItem('balans.mute') === '1'; } catch (_) {}
  function openOptions() {
    const wrap = $('opt-langs'); wrap.innerHTML = '';
    for (const c of I18N.LANGS) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'chip' + (c === I18N.lang ? ' on' : '');
      b.textContent = I18N.name(c);
      b.addEventListener('click', () => { I18N.set(c); openOptions(); });
      wrap.appendChild(b);
    }
    $('opt-sound').textContent = T(muted ? 'opt.off' : 'opt.on');
    $('opt-sound').classList.toggle('on', !muted);
    $('options').hidden = false;
  }
  $('opt-sound').addEventListener('click', () => {
    muted = !muted; try { localStorage.setItem('balans.mute', muted ? '1' : '0'); } catch (_) {}
    if (actx) { if (muted) actx.suspend(); else actx.resume(); }
    openOptions();
  });
  $('opt-close').addEventListener('click', () => { $('options').hidden = true; });
  $('opt-intro').addEventListener('click', () => {
    $('options').hidden = true; window.playPromo();
  });
  $('btn-opt').addEventListener('click', () => { if (phase !== 'run') openOptions(); });
  I18N.onChange(() => {
    $('lvl-name').textContent = T('lv.' + level.id);
    buildTray(); rebuild();
    if (shop.open) renderShop();
    tut.refresh();
  });

  // ---------- boot ----------
  I18N.apply();
  // start at the first level not yet completed
  levelIdx = Math.max(0, S.LEVELS.findIndex((L, i) => unlocked(i) && !(save.levels[L.id] || {}).completions));
  if (levelIdx < 0 || !S.LEVELS[levelIdx]) levelIdx = 0;
  level = S.LEVELS[levelIdx];
  window.__startLabel();
  $('lvl-num').textContent = level.id;
  $('lvl-name').textContent = T('lv.' + level.id);
  buildTray();
  buildBalanceBar();
  rebuild();
  resize();
  tut.load(level);
  preloadDecor();
  view.fx = view.tfx; view.fy = view.tfy; view.zoom = view.tzoom;
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 150));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
  window.__balans = { startEndless, place, start, retry, tut, setLevel, openShop, closeShop, buy: id => buy(S.PART_CATS.find(c => c.id === id)), save, get sim() { return sim; }, get phase() { return phase; }, get level() { return level; }, fx };
  requestAnimationFrame(frame);
})();
