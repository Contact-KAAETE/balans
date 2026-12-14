/* Balans: "De rit" — shooter prototype in the attic (Martin, 2026-12-14).
   Pilo rides right on his wheel through the attic. The player keeps him upright with the pads (or arrow keys)
   and taps the scene to fire his cork gun. Every shot kicks him back (recoil), floor bumps and enemies shove him.
   Balance stays the core: shoot too wildly and he tips over. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  // Tuning in one place.
  const R = {
    length: 3600, speed: 62,                 // world units; ~58 s ride
    mass: 165, I: 90.75, tip: 1.6, fail: 26,  // gravity torque = mass * sin(theta), grows with lean
    ctrl: 190, slew: 9, assist: 45, kp: 1000, kd: 420, damp: 120,
    recoil: 0.72, cooldown: 0.26, bullet: 560,
    hearts: 3, invuln: 1.6,
    bump: 1.0, mothHit: 1.25, mouseHit: 1.7,
  };
  const FOOT = 37; // Pilo's drawing origin sits this far above the wheel contact

  let cv, ctx, W = 0, H = 0, dpr = 1, s = 1, floorY = 0, piloX = 0;
  let st = null, raf = 0, last = 0, actx = null, imgs = null, opts = {};

  // ---------- audio ----------
  function audio() {
    if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { actx = null; } }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(f, d, type = 'sine', v = 0.12, to) {
    const a = audio(); if (!a || (opts.muted && opts.muted())) return;
    const o = a.createOscillator(), g = a.createGain(); o.type = type;
    o.frequency.setValueAtTime(f, a.currentTime); if (to) o.frequency.exponentialRampToValueAtTime(to, a.currentTime + d);
    g.gain.setValueAtTime(v, a.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + d);
    o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + d + 0.02);
  }
  function pop() {
    const a = audio(); if (!a || (opts.muted && opts.muted())) return;
    const len = Math.floor(a.sampleRate * 0.09), b = a.createBuffer(1, len, a.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const src = a.createBufferSource(); src.buffer = b; const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900;
    const g = a.createGain(); g.gain.value = 0.5; src.connect(f).connect(g).connect(a.destination); src.start();
  }

  // ---------- decor: the attic layers, tiled and mirrored so the room scrolls ----------
  function loadImgs() {
    if (imgs) return;
    imgs = {};
    for (const l of ['bg', 'mid', 'floor']) { const im = new Image(); im.src = `img/bg/zolder-${l}.webp`; imgs[l] = im; }
  }
  const ready = im => im && im.complete && im.naturalWidth > 0;
  function drawRoom(camX) {
    const FT = 0.804, IW = 1600, IH = 900;
    const sc = Math.max(H / IH, floorY / (FT * IH), (H - floorY) / ((1 - FT) * IH)) * 1.02;
    const w = IW * sc, h = IH * sc, top = floorY - FT * h;
    for (const [l, p] of [['bg', 0.3], ['mid', 0.6], ['floor', 1]]) {
      const im = imgs[l]; if (!ready(im)) { if (l === 'bg') { ctx.fillStyle = '#3a2618'; ctx.fillRect(0, 0, W, H); } continue; }
      const off = camX * s * p, i0 = Math.floor(off / w);
      for (let i = i0; i * w - off < W; i++) {
        const x = i * w - off;
        ctx.save();
        if (i % 2) { ctx.translate(x + w, top); ctx.scale(-1, 1); ctx.drawImage(im, 0, 0, w, h); }
        else ctx.drawImage(im, x, top, w, h);
        ctx.restore();
      }
    }
    // soften the room behind the action so Pilo and enemies read well
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(20,12,6,.25)'); g.addColorStop(0.75, 'rgba(20,12,6,.05)'); g.addColorStop(1, 'rgba(20,12,6,.35)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  // ---------- world <-> screen ----------
  const sx = x => piloX + (x - st.x) * s;
  const sy = y => floorY + y * s;
  const toWorld = (px, py) => ({ x: st.x + (px - piloX) / s, y: (py - floorY) / s });
  const local = (lx, ly) => { const c = Math.cos(st.th), n = Math.sin(st.th); return { x: st.x + lx * c - ly * n, y: lx * n + ly * c }; };
  const GUN = { x: 44, y: -70 }; // right hand, relative to the wheel contact, upright

  // ---------- game state ----------
  function reset() {
    st = {
      x: 0, th: 0, om: 0, input: 0, ctrl: 0, t: 0, scale: 1, target: 1,
      hearts: R.hearts, coins: 0, kills: 0, shots: 0, inv: 0, down: 0, cool: 0,
      aim: -0.15, flash: 0, shake: 0, red: 0,
      bullets: [], foes: [], bits: [], pops: [], bumps: [], nextFoe: 2.2, done: '', doneAt: 0,
    };
    // loose planks on the floor: each one jolts him
    for (let x = 500; x < R.length - 200; x += rand(420, 700)) st.bumps.push({ x, hit: false });
    hud();
  }

  function spawn() {
    const prog = st.x / R.length;
    const ahead = st.x + (W - piloX) / s + 40;
    if (Math.random() < 0.55 - 0.15 * prog) {
      st.foes.push({ kind: 'moth', x: ahead, y: rand(-190, -95), vx: -rand(25, 45) - 30 * prog, ph: rand(0, 6), hp: 1, r: 17 });
    } else {
      st.foes.push({ kind: 'mouse', x: ahead, y: -9, vx: -rand(40, 70) - 40 * prog, ph: 0, hp: 2, r: 15 });
    }
    st.nextFoe = rand(1.3, 2.4) * (1 - 0.4 * prog);
  }

  function shoot(px, py) {
    if (st.done || st.down > 0 || st.cool > 0) return;
    const g = local(GUN.x, GUN.y), tw = toWorld(px, py);
    let a = Math.atan2(tw.y - g.y, tw.x - g.x);
    a = clamp(a, -Math.PI * 0.62, Math.PI * 0.35); // can't shoot backwards through himself
    st.aim = a; st.cool = R.cooldown; st.shots++; st.flash = 0.08;
    st.bullets.push({ x: g.x, y: g.y, vx: Math.cos(a) * R.bullet + R.speed, vy: Math.sin(a) * R.bullet, life: 1.4 });
    // recoil: the kick pushes him away from where he shoots
    st.om -= Math.cos(a) * R.recoil * (1 + 0.4 * Math.abs(Math.sin(a)));
    st.shake = Math.max(st.shake, 2);
    pop(); tone(220, 0.08, 'square', 0.04, 140);
  }

  function hitPilo(dir, power) {
    if (st.inv > 0 || st.down > 0) return;
    st.om += dir * power; st.inv = 0.5; st.shake = 7; st.red = 1;
    tone(110, 0.25, 'sawtooth', 0.08, 70);
  }

  function fall() {
    st.hearts--; st.down = 1.1; st.target = 0.3; st.shake = 10;
    tone(300, 0.5, 'sawtooth', 0.08, 60);
    for (let i = 0; i < 14; i++) st.bits.push({ x: st.x + rand(-20, 20), y: -60, vx: rand(-180, 180), vy: rand(-320, -80), life: rand(0.5, 1), col: '#c99a5b' });
    hud();
    if (st.hearts <= 0) { st.done = 'lost'; st.doneAt = st.t; }
  }

  function step(dt) {
    st.t += dt;
    if (st.cool > 0) st.cool -= dt;
    if (st.inv > 0) st.inv -= dt;
    if (st.flash > 0) st.flash -= dt;
    st.shake *= 0.88; st.red *= 0.93;

    if (st.down > 0) {
      st.down -= dt; st.th *= 0.9; st.om = 0;
      if (st.down <= 0 && st.hearts > 0) { st.th = 0; st.om = 0; st.inv = R.invuln; st.target = 1; }
    } else if (!st.done) {
      // move on
      st.x += R.speed * dt;
      // balance
      st.ctrl += (st.input - st.ctrl) * Math.min(1, R.slew * dt);
      const lean = Math.abs(st.th) / (R.fail * DEG);
      const G = R.mass * Math.sin(st.th) * (1 + R.tip * Math.min(1, lean));
      const gy = clamp(-(R.kp * st.th + R.kd * st.om), -R.assist, R.assist);
      const acc = (G + st.ctrl * R.ctrl + gy - R.damp * st.om) / R.I;
      st.om += acc * dt; st.th += st.om * dt;
      if (Math.abs(st.th) > R.fail * DEG) fall();
      // planks
      for (const b of st.bumps) if (!b.hit && st.x >= b.x) { b.hit = true; st.om += (Math.random() < 0.5 ? -1 : 1) * R.bump; st.shake = 4; tone(140, 0.12, 'triangle', 0.08); }
      // enemies
      st.nextFoe -= dt; if (st.nextFoe <= 0 && st.x < R.length - 250) spawn();
      if (st.x >= R.length) { st.done = 'won'; st.doneAt = st.t; [523, 659, 784, 1047].forEach((f, k) => setTimeout(() => tone(f, 0.22, 'triangle', 0.1), k * 110)); }
    }
    // near-fall slow motion
    if (!st.done && st.down <= 0) {
      const lean = Math.abs(st.th) / (R.fail * DEG);
      st.target = lean > 0.62 ? 0.4 : 1;
      $('ride-danger').style.opacity = clamp((lean - 0.45) / 0.4, 0, 1).toFixed(2);
    } else $('ride-danger').style.opacity = 0;

    for (const f of st.foes) {
      f.ph += dt; f.x += f.vx * dt;
      if (f.kind === 'moth') {
        const dx = f.x - st.x;
        if (dx < 190 && dx > 0) f.y += ((-80) - f.y) * Math.min(1, 1.6 * dt); // swoops at his head
        else f.y += Math.sin(f.ph * 3) * 40 * dt;
      }
      // touch Pilo?
      const body = local(0, -70), d = Math.hypot(f.x - body.x, f.y - body.y);
      if (f.hp > 0 && !st.done && d < 42 + f.r) {
        f.hp = 0; hitPilo(-1, f.kind === 'mouse' ? R.mouseHit : R.mothHit);
        if (st.inv <= 0.5) { /* lose a heart only when the hit is real */ }
      }
    }
    for (const b of st.bullets) {
      b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 260 * dt; b.life -= dt;
      if (b.y > 0) b.life = 0;
      for (const f of st.foes) {
        if (f.hp <= 0 || b.life <= 0) continue;
        if (Math.hypot(b.x - f.x, b.y - f.y) < f.r + 6) {
          b.life = 0; f.hp--;
          if (f.hp <= 0) {
            const val = f.kind === 'mouse' ? 3 : 2;
            st.coins += val; st.kills++;
            st.pops.push({ x: f.x, y: f.y - 10, text: '+' + val, life: 0.9 });
            for (let i = 0; i < 10; i++) st.bits.push({ x: f.x, y: f.y, vx: rand(-160, 160), vy: rand(-240, 40), life: rand(0.3, 0.7), col: f.kind === 'moth' ? '#d8c9a6' : '#8a8a92' });
            tone(880, 0.1, 'triangle', 0.08, 1320); hud();
          } else { tone(500, 0.06, 'square', 0.04); f.x += 12; }
        }
      }
    }
    st.bullets = st.bullets.filter(b => b.life > 0);
    st.foes = st.foes.filter(f => f.hp > 0 && f.x > st.x - piloX / s - 80);
    for (const p of st.bits) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 600 * dt; p.life -= dt; }
    st.bits = st.bits.filter(p => p.life > 0);
    for (const p of st.pops) { p.y -= 40 * dt; p.life -= dt; }
    st.pops = st.pops.filter(p => p.life > 0);
  }

  // ---------- drawing ----------
  function drawFoe(f, t) {
    const x = sx(f.x), y = sy(f.y);
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    if (f.kind === 'moth') {
      const flap = Math.abs(Math.sin(t * 18 + f.ph)) * 0.8 + 0.2;
      ctx.fillStyle = '#e3d6b4'; ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 1.6;
      for (const sd of [-1, 1]) { ctx.beginPath(); ctx.ellipse(sd * 9, -3, 12, 8 * flap, sd * 0.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
      ctx.fillStyle = '#7a5a3a'; ctx.beginPath(); ctx.ellipse(0, 0, 4, 9, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ff5566'; ctx.beginPath(); ctx.arc(-2, -6, 1.6, 0, 7); ctx.arc(2, -6, 1.6, 0, 7); ctx.fill();
    } else {
      // wind-up toy mouse
      ctx.fillStyle = '#9aa0a8'; ctx.strokeStyle = '#2a2a2e'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.ellipse(0, 0, 18, 11, 0, Math.PI, 0); ctx.lineTo(18, 2); ctx.lineTo(-18, 2); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(-14, -9, 5, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ff5566'; ctx.beginPath(); ctx.arc(-17, -3, 1.8, 0, 7); ctx.fill();
      ctx.strokeStyle = '#c9a24a'; ctx.lineWidth = 2.4; const k = t * 9;
      ctx.beginPath(); ctx.moveTo(6, -10); ctx.lineTo(6, -16); ctx.moveTo(6 + Math.cos(k) * 5, -16); ctx.lineTo(6 - Math.cos(k) * 5, -16); ctx.stroke();
      ctx.strokeStyle = '#2a2a2e'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(18, 0); ctx.quadraticCurveTo(28, -8, 32, 2); ctx.stroke();
      if (f.hp === 1) { ctx.strokeStyle = '#ff5566'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-4, -8); ctx.lineTo(2, -2); ctx.stroke(); }
    }
    ctx.restore();
  }
  function drawPilo(t) {
    const blink = st.inv > 0 && Math.floor(st.t * 12) % 2 === 0;
    if (blink && st.down <= 0) return;
    ctx.save();
    ctx.translate(sx(st.x), sy(0)); ctx.scale(s, s); ctx.rotate(st.th);
    const lean = Math.abs(st.th) / (R.fail * DEG);
    const mood = st.down > 0 ? 'dizzy' : st.done === 'won' ? 'happy' : lean > 0.6 ? 'panic' : lean > 0.3 ? 'worried' : 'calm';
    const SC = (root.BalansSim || {}).SCALE || ['#39ff88'];
    const col = SC[Math.min(SC.length - 1, Math.round(lean * (SC.length - 1)))];
    ctx.save(); ctx.translate(0, -FOOT);
    root.Pilo.draw(ctx, { mat: opts.mat && opts.mat(), mood, time: t, fx: 1, coreColor: col, levelColor: col, bubble: -(st.th / DEG) / R.fail,
      armSwing: clamp(-(st.th / DEG) / 10, -1.2, 1.2), propAngle: t * 14, bob: Math.sin(t * 9) * 1.5, look: 1 });
    ctx.restore();
    // cork gun in the right hand, aimed at the last shot
    ctx.save(); ctx.translate(GUN.x, GUN.y); ctx.rotate(st.aim - st.th);
    ctx.fillStyle = '#c9a24a'; ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(-6, -5, 30, 10, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#7a4a24'; ctx.beginPath(); ctx.roundRect(-4, 3, 8, 12, 3); ctx.fill(); ctx.stroke();
    if (st.flash > 0) { ctx.fillStyle = '#fff3b0'; ctx.beginPath(); ctx.arc(28, 0, 9, 0, 7); ctx.fill(); }
    ctx.restore();
    ctx.restore();
  }
  function render(t) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sh = st.shake; ctx.translate(rand(-sh, sh), rand(-sh, sh));
    drawRoom(st.x);
    // planks
    for (const b of st.bumps) {
      const x = sx(b.x); if (x < -60 || x > W + 60) continue;
      ctx.fillStyle = '#6b4526'; ctx.strokeStyle = '#2a1a0c'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(x - 26 * s, floorY - 8 * s, 52 * s, 8 * s, 3); ctx.fill(); ctx.stroke();
    }
    // finish flag
    const fx = sx(R.length);
    if (fx < W + 80) {
      ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(fx, floorY); ctx.lineTo(fx, floorY - 160 * s); ctx.stroke();
      ctx.fillStyle = '#ffd34a'; ctx.beginPath(); ctx.moveTo(fx, floorY - 160 * s); ctx.lineTo(fx + 60 * s, floorY - 140 * s); ctx.lineTo(fx, floorY - 120 * s); ctx.fill();
    }
    for (const f of st.foes) drawFoe(f, t);
    drawPilo(t);
    ctx.fillStyle = '#e8c88a'; ctx.strokeStyle = '#5a3a1a'; ctx.lineWidth = 1.5;
    for (const b of st.bullets) { ctx.beginPath(); ctx.arc(sx(b.x), sy(b.y), 4.5 * s, 0, 7); ctx.fill(); ctx.stroke(); }
    for (const p of st.bits) { ctx.globalAlpha = clamp(p.life * 2, 0, 1); ctx.fillStyle = p.col; ctx.fillRect(sx(p.x) - 3, sy(p.y) - 3, 6, 6); }
    ctx.globalAlpha = 1;
    ctx.font = '900 20px system-ui'; ctx.textAlign = 'center';
    for (const p of st.pops) { ctx.globalAlpha = clamp(p.life * 1.6, 0, 1); ctx.fillStyle = '#ffd34a'; ctx.strokeStyle = '#5a3200'; ctx.lineWidth = 4; ctx.strokeText(p.text, sx(p.x), sy(p.y)); ctx.fillText(p.text, sx(p.x), sy(p.y)); }
    ctx.globalAlpha = 1;
    if (st.red > 0.05) { ctx.fillStyle = `rgba(255,40,60,${0.25 * st.red})`; ctx.fillRect(-20, -20, W + 40, H + 40); }
  }

  // ---------- HUD + flow ----------
  function hud() {
    if (!st) return;
    $('ride-hearts').textContent = '❤'.repeat(Math.max(0, st.hearts)) + '♡'.repeat(Math.max(0, R.hearts - st.hearts));
    $('ride-coins').textContent = st.coins;
  }
  function finish() {
    const won = st.done === 'won';
    const stars = won ? 1 + (st.hearts >= 2 ? 1 : 0) + (st.hearts >= 3 ? 1 : 0) : 0;
    const bonus = won ? 15 + 10 * stars : 0, total = st.coins + bonus;
    if (opts.addCoins && total) opts.addCoins(total);
    $('ride-end-title').textContent = T(won ? 'ride.won' : 'ride.lost');
    $('ride-end-stars').innerHTML = won ? [0, 1, 2].map(i => `<span class="${i < stars ? '' : 'off'}">★</span>`).join('') : '';
    $('ride-end-text').textContent = T('ride.result', { k: st.kills, c: total, d: Math.round(Math.min(1, st.x / R.length) * 100) });
    $('ride-end').hidden = false;
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    st.scale += (st.target - st.scale) * Math.min(1, 6 * dt);
    let acc = dt * st.scale;
    while (acc > 0) { const h = Math.min(1 / 120, acc); step(h); acc -= h; }
    $('ride-prog').style.width = (clamp(st.x / R.length, 0, 1) * 100) + '%';
    render(now / 1000);
    if (st.done && !st.shown && st.t - st.doneAt > (st.done === 'won' ? 1.2 : 1.4)) { st.shown = true; finish(); }
  }
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    floorY = H * 0.8; s = H / 360; piloX = W * 0.3;
  }

  // input: pads steer, a tap anywhere else shoots
  const held = new Map(), keys = { L: 0, R: 0 };
  function applyInput() {
    let v = keys.R - keys.L; for (const d of held.values()) v += d;
    if (st) st.input = clamp(v, -1, 1);
    $('ride-pad-l').classList.toggle('on', [...held.values()].includes(-1) || !!keys.L);
    $('ride-pad-r').classList.toggle('on', [...held.values()].includes(1) || !!keys.R);
  }
  function bind() {
    cv = $('ride-canvas'); ctx = cv.getContext('2d');
    for (const [id, d] of [['ride-pad-l', -1], ['ride-pad-r', 1]]) {
      $(id).addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); audio(); held.set(e.pointerId, d); applyInput(); });
    }
    const up = e => { if (held.delete(e.pointerId)) applyInput(); };
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    cv.addEventListener('pointerdown', e => { e.preventDefault(); audio(); shoot(e.clientX, e.clientY); });
    window.addEventListener('keydown', e => {
      if ($('ride').hidden || e.repeat) return;
      if (e.key === 'ArrowLeft' || e.key === 'a') { keys.L = 1; applyInput(); }
      if (e.key === 'ArrowRight' || e.key === 'd') { keys.R = 1; applyInput(); }
      if (e.key === ' ') shoot(piloX + W * 0.4, floorY - 90 * s);
    });
    window.addEventListener('keyup', e => {
      if (e.key === 'ArrowLeft' || e.key === 'a') { keys.L = 0; applyInput(); }
      if (e.key === 'ArrowRight' || e.key === 'd') { keys.R = 0; applyInput(); }
    });
    $('ride-again').addEventListener('click', () => { $('ride-end').hidden = true; reset(); });
    $('ride-exit').addEventListener('click', stop);
    $('ride-back').addEventListener('click', stop);
    window.addEventListener('resize', () => { if (!$('ride').hidden) resize(); });
  }
  let bound = false;
  function start(o) {
    opts = o || {};
    if (!bound) { bind(); bound = true; }
    loadImgs();
    $('ride').hidden = false; $('ride-end').hidden = true;
    resize(); reset(); held.clear(); applyInput();
    last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  function stop() {
    cancelAnimationFrame(raf); $('ride').hidden = true; $('ride-end').hidden = true;
    if (opts.onExit) opts.onExit();
  }
  root.Ride = { start, stop, R, get state() { return st; }, shoot };
})(window);
