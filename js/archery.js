/* Balans: bonus round between rooms. Pilo shoots one arrow at a target, with wind.
   One shot only. Bullseye = a full bag of coins, the outer edge = 2 coins.
   Difficulty rises with every round: the first one is meant to be an easy win. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const G = 9.8;
  // Per round: distance (m), target radius (m), wind (m/s^2 sideways), gustiness, length of the aiming guide (0..1).
  const ROUNDS = [
    { dist: 18, radius: 1.0, wind: 0.6, gust: 0.0, guide: 1.0 },
    { dist: 24, radius: 0.8, wind: 1.6, gust: 0.3, guide: 0.45 },
    { dist: 30, radius: 0.65, wind: 2.6, gust: 0.5, guide: 0.3 },
    { dist: 36, radius: 0.55, wind: 3.4, gust: 0.7, guide: 0.2 },
    { dist: 42, radius: 0.45, wind: 4.2, gust: 0.9, guide: 0.12 },
    { dist: 48, radius: 0.4, wind: 5.0, gust: 1.0, guide: 0.06 },
  ];
  // Rings from the centre out, as a share of the radius, and their coins.
  const RINGS = [
    { r: 0.2, share: 1, name: 'ROOS!', col: '#ffd34a' },
    { r: 0.4, share: 0.35, name: 'Binnenring', col: '#e0533f' },
    { r: 0.6, share: 0.15, name: 'Middenring', col: '#3f8fa8' },
    { r: 0.8, share: 0.06, name: 'Buitenring', col: '#2b2b2b' },
    { r: 1.0, coins: 2, name: 'De rand', col: '#f1e6d2' },
  ];
  // The bullseye chest per round: always enough for one 'geavanceerd' part (120-140), never an exclusive one (500+).
  const CHEST = [150, 200, 260, 330, 400, 480];
  function ringCoins(ring, round) {
    if (ring.coins) return ring.coins;
    return Math.round(CHEST[Math.min(CHEST.length, round) - 1] * ring.share);
  }
  const VMAX = 34;

  let st = null, raf = 0;

  function start(opts) {
    const R = ROUNDS[Math.min(ROUNDS.length - 1, Math.max(0, (opts.round || 1) - 1))];
    const dir = opts.round % 2 ? -1 : 1; // headwind, then tailwind, alternating
    st = {
      R, opts, phase: 'aim', t: 0, arrow: null, hit: null, pull: null, windDir: dir,
      cy: 1.5, mat: opts.mat, fx: opts.fx || 1, sparks: [],
    };
    $('bonus').hidden = false;
    const v = $('chest-video'); if (v) { v.preload = 'auto'; try { v.load(); } catch (_) {} }
    $('bn2-title').textContent = 'Bonusronde ' + opts.round;
    $('bn2-text').textContent = 'Eén pijl. Trek terug en laat los. Let op de wind!';
    $('bn2-done').hidden = true;
    resize();
    cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame);
  }

  const cv = () => $('bonus-canvas');
  let W = 0, H = 0, dpr = 1, k = 1, ox = 0, oy = 0, last = 0;
  function resize() {
    if (!st) return;
    const c = cv(); dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
    const spanX = st.R.dist + 8, spanY = 9;
    k = Math.min((W - 30) / spanX, (H - 150) / spanY);
    ox = 15 + 3 * k + Math.max(0, (W - 30 - spanX * k) / 2); oy = Math.min(H - 60, H * 0.5 + spanY * k * 0.5);
  }
  const S = (x, y) => ({ x: ox + x * k, y: oy - y * k });

  function wind(t) {
    const R = st.R;
    return st.windDir * R.wind * (1 + R.gust * Math.sin(t * 1.7) * Math.sin(t * 0.6 + 1));
  }
  function bowPos() { return { x: 0.6, y: 1.5 }; }
  function velFromPull(p) {
    const dx = p.x0 - p.x1, dy = p.y1 - p.y0; // pull back = shoot forward
    const len = Math.hypot(dx, dy), max = Math.min(W, H) * 0.35;
    const pow = Math.min(1, len / max);
    const a = Math.atan2(dy, Math.max(1, dx));
    return { vx: Math.cos(a) * VMAX * pow, vy: Math.sin(a) * VMAX * pow, pow, a };
  }

  function shoot() {
    const v = velFromPull(st.pull); st.pull = null;
    if (v.pow < 0.08) return;
    const b = bowPos();
    st.arrow = { x: b.x, y: b.y, vx: v.vx, vy: v.vy, z: 0, vz: 0 };
    st.phase = 'fly';
    if (st.opts.onShot) st.opts.onShot();
    tone(520, 0.15, 'triangle', 0.12, 260);
  }

  function step(dt) {
    const a = st.arrow; if (!a) return;
    // Wind blows along the range: headwind slows the arrow (it drops more), tailwind carries it further.
    a.vy -= G * dt; a.vx = Math.max(2, a.vx + wind(st.t) * dt);
    a.x += a.vx * dt; a.y += a.vy * dt; a.z += a.vz * dt;
    if (a.x >= st.R.dist) {
      const f = (a.x - st.R.dist) / Math.max(1e-6, a.vx * dt);
      a.x = st.R.dist; a.y -= a.vy * dt * f; a.z -= a.vz * dt * f;
      land(a.y - st.cy, a.z);
    } else if (a.y <= 0) land(null, null);
  }
  function land(dy, dz) {
    st.phase = 'done';
    let ring = null;
    if (dy !== null) {
      const d = Math.hypot(dy, dz) / st.R.radius;
      ring = RINGS.find(r => d <= r.r) || null;
    }
    st.hit = { dy, dz, ring };
    const coins = ring ? ringCoins(ring, st.opts.round) : 0;
    if (ring) {
      tone(180, 0.25, 'square', 0.12, 90);
      if (ring === RINGS[0]) [523, 659, 784, 1047, 1319].forEach((f, i) => setTimeout(() => tone(f, 0.35, 'sine', 0.12), 120 + i * 90));
      const p = S(st.R.dist, st.arrow.y);
      for (let i = 0; i < (ring === RINGS[0] ? 70 : 20); i++) { const ang = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 380; st.sparks.push({ x: p.x, y: p.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.5 + Math.random() * 0.8 }); }
    } else tone(140, 0.4, 'sine', 0.15, 60);
    const bull = ring === RINGS[0];
    if (bull) setTimeout(openChest, 600);
    setTimeout(() => {
      $('bn2-title').textContent = ring ? ring.name : 'Mis!';
      $('bn2-text').innerHTML = ring ? `<span class="coin"></span>+${coins} balansmunten` : 'Geen munten deze keer. De volgende bonusronde komt na het volgende level.';
      $('bn2-done').hidden = false;
    }, bull ? 6000 : 700);
    st.coins = coins;
  }

  // ---------- bullseye reward: treasure chest ----------
  // Plays video/chest.mp4 when it exists (Martin's video); otherwise an animated chest drawn here.
  function openChest() {
    if (!st) return;
    st.chest = { t: 0, coins: [], video: false };
    countUp(st.coins || 0);
    const v = $('chest-video');
    if (!v) return;
    v.currentTime = 0;
    const p = v.play();
    v.muted = false;
    const useVideo = () => { if (st && st.chest) { st.chest.video = true; v.hidden = false; } };
    // Some phones refuse sound when the play call is not right after a tap: then play it muted.
    if (p && p.then) p.then(useVideo).catch(() => { v.muted = true; v.play().then(useVideo).catch(() => { v.hidden = true; }); });
    v.onended = null; // keep the last frame (chest full of coins) on screen
  }
  // Coin counter on top of the video (or the drawn chest): counts up to the round's amount.
  let countTimer = 0;
  function countUp(total) {
    const el = $('chest-count'), num = $('chest-num');
    clearInterval(countTimer); num.textContent = '0'; el.hidden = false;
    const t0 = performance.now() + 2800, dur = 2400; // the coins burst out of the chest about 3 s into the video
    countTimer = setInterval(() => {
      const f = Math.max(0, Math.min(1, (performance.now() - t0) / dur));
      const v = Math.round(total * (1 - Math.pow(1 - f, 3)));
      if (num.textContent !== '+' + v) {
        num.textContent = '+' + v; el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
        if (v % 5 === 0 && f < 1) tone(1400 + Math.random() * 500, 0.05, 'triangle', 0.04);
      }
      if (f >= 1) clearInterval(countTimer);
    }, 40);
  }
  function drawChest(c, dt) {
    const ch = st.chest; if (!ch || ch.video) return;
    ch.t += dt;
    const a = Math.min(1, ch.t * 3);
    c.save(); c.fillStyle = `rgba(10,6,3,${0.8 * a})`; c.fillRect(0, 0, W, H);
    const cx = W / 2, cy = H * 0.58, sz = Math.min(W, H) * 0.34;
    const open = Math.min(1, Math.max(0, (ch.t - 0.5) / 0.4));
    // light rays
    if (open > 0) {
      c.save(); c.translate(cx, cy - sz * 0.2); c.rotate(ch.t * 0.3); c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 12; i++) { c.rotate(Math.PI / 6); c.fillStyle = `rgba(255,210,110,${0.07 * open})`; c.beginPath(); c.moveTo(0, 0); c.lineTo(-sz * 0.18, -sz * 2); c.lineTo(sz * 0.18, -sz * 2); c.fill(); }
      c.restore();
      const gl = c.createRadialGradient(cx, cy - sz * 0.2, 0, cx, cy - sz * 0.2, sz); gl.addColorStop(0, `rgba(255,220,120,${0.18 * open})`); gl.addColorStop(1, 'rgba(255,220,120,0)');
      c.fillStyle = gl; c.fillRect(0, 0, W, H);
    }
    const bounce = ch.t < 0.5 ? Math.sin(ch.t * 40) * 3 * (0.5 - ch.t) : 0;
    c.translate(cx + bounce, cy);
    // body
    c.fillStyle = '#7a4520'; c.strokeStyle = '#2a160a'; c.lineWidth = 3;
    c.beginPath(); c.rect(-sz / 2, -sz * 0.2, sz, sz * 0.45); c.fill(); c.stroke();
    if (open > 0.3) { c.fillStyle = '#ffd34a'; c.beginPath(); c.ellipse(0, -sz * 0.2, sz * 0.46, sz * 0.08, 0, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = '#d4a83a'; for (const x of [-sz * 0.42, sz * 0.36]) c.fillRect(x, -sz * 0.2, sz * 0.06, sz * 0.45);
    c.fillRect(-sz / 2, sz * 0.02, sz, sz * 0.05);
    // lid
    c.save(); c.translate(0, -sz * 0.2); c.scale(1, Math.cos(open * 2.2));
    c.fillStyle = '#8a5128'; c.beginPath(); c.moveTo(-sz / 2, 0); c.lineTo(-sz / 2, -sz * 0.12); c.quadraticCurveTo(0, -sz * 0.34, sz / 2, -sz * 0.12); c.lineTo(sz / 2, 0); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#d4a83a'; c.fillRect(-sz * 0.06, -sz * 0.12, sz * 0.12, sz * 0.12);
    c.restore();
    c.restore();
    // coins
    if (open > 0.5 && ch.coins.length < 140 && ch.t < 2.2) for (let i = 0; i < 6; i++) ch.coins.push({ x: cx + (Math.random() - 0.5) * sz * 0.6, y: cy - sz * 0.2, vx: (Math.random() - 0.5) * 700, vy: -400 - Math.random() * 700, r: Math.random() * 6, vr: (Math.random() - 0.5) * 20, life: 2.5 });
    for (const p of ch.coins) {
      p.vy += 1200 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt; p.life -= dt;
      const w = Math.abs(Math.cos(p.r)) * 9 + 1;
      c.fillStyle = '#ffd34a'; c.strokeStyle = '#8a5a1a'; c.lineWidth = 1.5;
      c.beginPath(); c.ellipse(p.x, p.y, w, 10, 0, 0, Math.PI * 2); c.fill(); c.stroke();
    }
    ch.coins = ch.coins.filter(p => p.life > 0 && p.y < H + 20);
    c.fillStyle = '#ffd34a'; c.font = `900 ${Math.min(48, W / 12)}px system-ui`; c.textAlign = 'center'; c.shadowColor = '#ffd34a'; c.shadowBlur = 20;
    c.globalAlpha = open; c.fillText('ROOS! SCHATKIST!', cx, H * 0.3);
    c.restore();
  }

  // ---------- drawing ----------
  function frame(now) {
    if (!st) return;
    const dt = Math.min(0.033, (now - last) / 1000); last = now; st.t += dt;
    if (st.phase === 'fly') { let n = 4; while (n-- && st.phase === 'fly') step(dt / 4); }
    for (const p of st.sparks) { p.vy += 500 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
    st.sparks = st.sparks.filter(p => p.life > 0);
    draw();
    drawChest(cv().getContext('2d'), dt);
    raf = requestAnimationFrame(frame);
  }
  function draw() {
    const c = cv().getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    // warm hallway
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#2a1d15'); g.addColorStop(0.7, '#3d2a1d'); g.addColorStop(1, '#22160e');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,220,170,0.04)'; for (let x = 0; x < W; x += 44) c.fillRect(x, 0, 20, oy);
    const lg = c.createRadialGradient(W * 0.5, H * 0.2, 0, W * 0.5, H * 0.2, W * 0.6); lg.addColorStop(0, 'rgba(255,200,130,0.18)'); lg.addColorStop(1, 'rgba(255,200,130,0)');
    c.fillStyle = lg; c.fillRect(0, 0, W, H);
    c.fillStyle = '#5b3b22'; c.fillRect(0, oy, W, H - oy);
    c.fillStyle = 'rgba(255,190,110,0.12)'; c.fillRect(0, oy, W, 3);
    drawTarget(c);
    drawPilo(c);
    drawAim(c);
    drawArrow(c);
    drawWind(c);
    drawInset(c);
    c.save(); c.globalCompositeOperation = 'lighter';
    for (const p of st.sparks) { c.globalAlpha = Math.min(1, p.life); c.fillStyle = '#ffd27a'; c.fillRect(p.x - 2, p.y - 2, 4, 4); }
    c.restore();
  }
  function drawTarget(c) {
    const R = st.R, base = S(R.dist, 0), mid = S(R.dist, st.cy);
    c.strokeStyle = '#6b4526'; c.lineWidth = Math.max(2, 0.12 * k);
    c.beginPath(); c.moveTo(base.x - 0.6 * k, base.y); c.lineTo(mid.x, mid.y - R.radius * k); c.lineTo(base.x + 0.6 * k, base.y); c.stroke();
    // target seen from the side: a thin disc, rings shown as coloured bands
    for (let i = RINGS.length - 1; i >= 0; i--) {
      const r = RINGS[i].r * R.radius * k;
      c.fillStyle = RINGS[i].col; c.beginPath(); c.ellipse(mid.x, mid.y, Math.max(3, 0.14 * k), r, 0, 0, Math.PI * 2); c.fill();
    }
    c.strokeStyle = '#1a1410'; c.lineWidth = 1.5; c.beginPath(); c.ellipse(mid.x, mid.y, Math.max(3, 0.14 * k), R.radius * k, 0, 0, Math.PI * 2); c.stroke();
  }
  function drawPilo(c) {
    const p = S(0, 0), s = k / 62;
    c.save(); c.translate(p.x, p.y - 37 * s); c.scale(s, s);
    const won = st.phase === 'done' && st.hit && st.hit.ring;
    window.Pilo.draw(c, { mat: st.mat, time: st.t, fx: st.fx, mood: st.phase === 'done' ? (won ? 'happy' : 'worried') : 'calm', coreColor: 'rgb(57,255,136)', levelColor: 'rgb(57,255,136)', propAngle: st.t * 6, bob: Math.sin(st.t * 2) * 1.2, look: 1 });
    c.restore();
    // bow in his right hand
    const b = S(bowPos().x, bowPos().y);
    const v = st.pull ? velFromPull(st.pull) : { a: 0.2, pow: 0 };
    c.save(); c.translate(b.x, b.y); c.rotate(-v.a);
    const bh = 0.75 * k;
    c.strokeStyle = '#8a5a2e'; c.lineWidth = Math.max(3, 0.09 * k); c.beginPath(); c.arc(-bh * 0.55, 0, bh, -1.0, 1.0); c.stroke();
    const pull = v.pow * 0.55 * k;
    const ty = Math.sin(1.0) * bh, tx = -bh * 0.55 + Math.cos(1.0) * bh;
    c.strokeStyle = '#efe6d2'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(tx, -ty); c.lineTo(tx - pull, 0); c.lineTo(tx, ty); c.stroke();
    if (st.phase === 'aim') { c.strokeStyle = '#d9c7a0'; c.lineWidth = 2; c.beginPath(); c.moveTo(tx - pull, 0); c.lineTo(tx - pull + 1.1 * k, 0); c.stroke(); }
    c.restore();
  }
  function drawAim(c) {
    if (st.phase !== 'aim' || !st.pull) return;
    const v = velFromPull(st.pull), b = bowPos();
    let x = b.x, y = b.y, vx = v.vx, vy = v.vy;
    const steps = Math.round(60 * st.R.guide);
    // First round only: the guide turns gold when it would hit the bullseye. A win to start with.
    let col = '#3ef0ff';
    if (st.R.guide >= 1) {
      let X = x, Y = y, VX = vx, VY = vy;
      for (let i = 0; i < 2000 && X < st.R.dist && Y > 0; i++) { const dt = 1 / 240; VY -= G * dt; VX = Math.max(2, VX + wind(st.t) * dt); X += VX * dt; Y += VY * dt; }
      if (X >= st.R.dist && Math.abs(Y - st.cy) <= RINGS[0].r * st.R.radius) col = '#ffd34a';
    }
    c.save(); c.fillStyle = col; c.shadowColor = col; c.shadowBlur = 8;
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < 3; j++) { const dt = 1 / 120; vy -= G * dt; vx = Math.max(2, vx + wind(st.t) * dt); x += vx * dt; y += vy * dt; }
      if (y < 0 || x > st.R.dist) break;
      const p = S(x, y); c.globalAlpha = 1 - i / Math.max(1, steps);
      c.beginPath(); c.arc(p.x, p.y, 2.2, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }
  function drawArrow(c) {
    const a = st.arrow; if (!a) return;
    const p = S(a.x, a.y), ang = st.phase === 'fly' ? Math.atan2(-a.vy, a.vx) : Math.atan2(-a.vy, a.vx);
    c.save(); c.translate(p.x, p.y); c.rotate(ang);
    const L = 1.0 * k;
    c.strokeStyle = '#d9c7a0'; c.lineWidth = 2; c.beginPath(); c.moveTo(-L, 0); c.lineTo(0, 0); c.stroke();
    c.fillStyle = '#9aa3ad'; c.beginPath(); c.moveTo(4, 0); c.lineTo(-6, -4); c.lineTo(-6, 4); c.fill();
    c.fillStyle = '#e0533f'; c.beginPath(); c.moveTo(-L, 0); c.lineTo(-L - 8, -5); c.lineTo(-L + 6, 0); c.lineTo(-L - 8, 5); c.fill();
    c.restore();
  }
  function drawWind(c) {
    const w = wind(st.t), s = Math.min(1, Math.abs(w) / 4.5);
    const x = W / 2, y = 30;
    c.save(); c.fillStyle = '#f1e6d2'; c.font = '600 10px system-ui'; c.textAlign = 'center';
    c.fillText(w > 0 ? 'MEEWIND' : 'TEGENWIND', x, y);
    c.strokeStyle = '#3ef0ff'; c.shadowColor = '#3ef0ff'; c.shadowBlur = 10; c.lineWidth = 3; c.lineCap = 'round';
    const len = 20 + 60 * s;
    c.beginPath(); c.moveTo(x - len, y + 14); c.lineTo(x + len, y + 14); c.stroke();
    const d = w > 0 ? 1 : -1;
    for (let i = 0; i < 3; i++) {
      const ph = ((st.t * (0.6 + s) + i / 3) % 1), px = x - len + ph * 2 * len;
      const xx = d > 0 ? px : 2 * x - px;
      c.globalAlpha = 1 - ph; c.beginPath(); c.moveTo(xx - d * 6, y + 8); c.lineTo(xx, y + 14); c.lineTo(xx - d * 6, y + 20); c.stroke();
    }
    c.restore();
  }
  // Front view of the target, top right: shows where the arrow struck, including sideways drift.
  function drawInset(c) {
    const R = st.R, size = Math.min(110, W * 0.22), cx = W - size / 2 - 14, cy = 64 + size / 2;
    c.save();
    c.fillStyle = 'rgba(30,20,12,.85)'; c.strokeStyle = 'rgba(214,160,90,.4)'; c.lineWidth = 1;
    c.beginPath(); c.roundRect ? c.roundRect(cx - size / 2 - 8, cy - size / 2 - 22, size + 16, size + 30, 10) : c.rect(cx - size / 2 - 8, cy - size / 2 - 22, size + 16, size + 30); c.fill(); c.stroke();
    c.fillStyle = '#b9a68a'; c.font = '600 9px system-ui'; c.textAlign = 'center'; c.fillText('SCHIJF', cx, cy - size / 2 - 8);
    const sc = size / 2 / (R.radius * 1.25);
    for (let i = RINGS.length - 1; i >= 0; i--) { c.fillStyle = RINGS[i].col; c.beginPath(); c.arc(cx, cy, RINGS[i].r * R.radius * sc, 0, Math.PI * 2); c.fill(); }
    if (st.hit && st.hit.dy !== null) {
      const hx = cx + st.hit.dz * sc, hy = cy - st.hit.dy * sc;
      c.fillStyle = '#ff3355'; c.strokeStyle = '#fff'; c.lineWidth = 1.5;
      c.beginPath(); c.arc(Math.max(cx - size / 2, Math.min(cx + size / 2, hx)), Math.max(cy - size / 2, Math.min(cy + size / 2, hy)), 4, 0, Math.PI * 2); c.fill(); c.stroke();
    }
    c.restore();
  }

  // ---------- sound (shares the game's audio context when it exists) ----------
  let actx = null;
  function tone(freq, dur, type, vol, slideTo) {
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { return; }
    const a = actx, o = a.createOscillator(), gn = a.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, a.currentTime);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + dur);
    gn.gain.setValueAtTime(vol, a.currentTime); gn.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
    o.connect(gn).connect(a.destination); o.start(); o.stop(a.currentTime + dur + 0.02);
  }

  // ---------- input ----------
  function bind() {
    const c = cv();
    c.addEventListener('pointerdown', e => { if (!st || st.phase !== 'aim') return; e.preventDefault(); st.pull = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY }; });
    window.addEventListener('pointermove', e => { if (st && st.pull) { st.pull.x1 = e.clientX; st.pull.y1 = e.clientY; } });
    window.addEventListener('pointerup', () => { if (st && st.pull) shoot(); });
    $('bn2-done').addEventListener('click', () => {
      const s = st; st = null; cancelAnimationFrame(raf); $('bonus').hidden = true;
      const v = $('chest-video'); if (v) { v.pause(); v.hidden = true; }
      clearInterval(countTimer); $('chest-count').hidden = true;
      if (s && s.opts.onDone) s.opts.onDone(s.coins || 0);
    });
    window.addEventListener('resize', resize);
  }
  bind();

  // Test hook: aim with a given angle (rad) and power (0..1) and shoot.
  function testShot(angle, pow) {
    if (!st || st.phase !== 'aim') return;
    const max = Math.min(W, H) * 0.35, len = pow * max;
    st.pull = { x0: 300, y0: 300, x1: 300 - Math.cos(angle) * len, y1: 300 + Math.sin(angle) * len };
    shoot();
  }
  root.Archery = { start, ROUNDS, RINGS, CHEST, testShot, get state() { return st; } };
})(window);
