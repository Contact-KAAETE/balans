/* Balans: "De rit" — shooter in the attic (Martin, 2026-12-14).
   Pilo rides right on his wheel through the attic. The player keeps him upright with the pads (or arrow keys)
   and aims by dragging on the scene; letting go fires the cork gun.
   Martin, 14:49: no recoil on flat ground. Only on an uphill does a shot tip him back: one shot leans him far
   but he can recover, a second shot on the same slope throws him over. Clinging critters still pull him over.
   Weather (wind, rain, lightning; snow and hail ready for later rooms) makes aiming harder.
   Some ground can only be crossed with the right wheel; it is announced at the start and by a sign. */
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
    slopeKick: 1.6, saveLean: 0.55, cooldown: 0.26, bullet: 560,
    maxCling: 6, invuln: 1.0,
    // Weapons (Martin: animals give points to upgrade the gun). Each has 4 levels; level 0 is free.
    weapons: {
      rate: { cost: [0, 40, 90, 180], val: [0.34, 0.27, 0.21, 0.16] },     // seconds between shots
      damper: { cost: [0, 50, 110, 220], val: [1, 0.8, 0.62, 0.45] },      // weather-proof sight: weather influence on corks
      spread: { cost: [0, 80, 170, 320], val: [1, 2, 3, 3] },              // corks per shot
      power: { cost: [0, 60, 130, 260], val: [1, 1, 2, 2] },               // damage per cork
    },
    bump: 1.0, mothHit: 1.25, mouseHit: 1.7,
    // the attic course (fractions of the length)
    hills: [0.22, 0.5, 0.8],
    weather: [{ kind: 'wind', a: 0.12, b: 0.34, dir: -1, f: 190 }, { kind: 'rain', a: 0.42, b: 0.6 }, { kind: 'lightning', a: 0.7, b: 0.93 }],
    gates: [{ kind: 'deep', at: 0.645, w: 170, need: ['cork', 'track'] }],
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
    for (const l of ['moth', 'mouse', 'horse', 'bird', 'cat', 'spider', 'cork', 'gun1', 'gun2', 'gun3', 'gun4']) { const im = new Image(); im.src = `img/ride/${l}.webp`; imgs[l] = im; }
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
  const local = (lx, ly) => { const c = Math.cos(st.th), n = Math.sin(st.th); return { x: st.x + lx * c - ly * n, y: st.gy + lx * n + ly * c }; };
  // ground height (negative = up) and the hill/gate/weather at a spot
  const HILL = { up: 260, top: 140, down: 220, h: 46 };
  function ground(x) {
    for (const h of st.hills) {
      const a = h.x0, b = a + HILL.up, c = b + HILL.top, d = c + HILL.down;
      if (x >= a && x < b) return -HILL.h * (x - a) / HILL.up;
      if (x >= b && x < c) return -HILL.h;
      if (x >= c && x < d) return -HILL.h * (1 - (x - c) / HILL.down);
    }
    return 0;
  }
  const uphill = x => st.hills.find(h => x >= h.x0 && x < h.x0 + HILL.up) || null;
  const zoneAt = x => st.zones.find(z => x >= z.x0 && x <= z.x1) || null;
  const gateAt = x => st.gates.find(g => x >= g.x0 && x <= g.x1) || null;
  const GUN = { x: 44, y: -70 }; // right hand, relative to the wheel contact, upright

  // ---------- game state ----------
  function reset() {
    st = {
      x: 0, th: 0, om: 0, input: 0, ctrl: 0, t: 0, scale: 1, target: 1,
      cling: [], coins: 0, kills: 0, shots: 0, inv: 0, down: 0, cool: 0,
      aim: -0.15, flash: 0, shake: 0, red: 0,
      bullets: [], foes: [], bits: [], pops: [], bumps: [], patches: [], nextFoe: 2.2, done: '', doneAt: 0, slipT: 0, spin: 0,
      gy: 0, hills: [], zones: [], gates: [], aimPt: null, bolt: 0, nextBolt: 2, banner: null, gearWheel: 'wood',
    };
    // course: hills, weather zones, gates that need a certain wheel
    st.hills = R.hills.map(f => ({ x0: f * R.length, shots: 0 }));
    st.zones = R.weather.map(z => ({ ...z, x0: z.a * R.length, x1: z.b * R.length }));
    st.gates = R.gates.map(g => ({ ...g, x0: g.at * R.length, x1: g.at * R.length + g.w }));
    const busy = x => st.hills.some(h => x > h.x0 - 120 && x < h.x0 + HILL.up + HILL.top + HILL.down + 80) || st.gates.some(g => x > g.x0 - 200 && x < g.x1 + 120);
    // equipped wheel + hat, and the balance parts from the shop (tiers 0-3)
    st.gear = (opts.gear && opts.gear()) || {}; st.gearWheel = st.gear.wheel || 'wood';
    st.fx = root.Gear ? root.Gear.effects(st.gear) : { bump: 1, wobble: 1, oil: 1, water: 1, metal: 0, recoil: 1, assist: 1, speed: 1, flyers: 1, bullet: 1, drop: 1, coins: 1, clingMass: 1, finish: 1 };
    const up = (opts.upgrades && opts.upgrades()) || {}, tier = k => Math.min(3, up[k] || 0);
    st.pf = { ctrl: 1 + 0.08 * tier('counterweight'), cling: 1 - 0.07 * tier('arm'), damp: 1 + 0.1 * tier('joint'), bump: 1 - 0.12 * tier('foot'), wobble: 1 - 0.12 * tier('aero'), assist: 1 + 0.15 * tier('core') };
    // ground patches in the attic: oil spots, puddles under the leaky roof, metal plates. Each wheel likes a different one.
    for (let x = 1000; x < R.length - 300; x += rand(560, 860)) {
      const kind = ['oil', 'water', 'metal'][Math.floor(Math.random() * 3)], w = rand(130, 210);
      if (!busy(x) && !busy(x + w)) st.patches.push({ x0: x, x1: x + w, kind });
    }
    // announce what this ride asks of his wheels
    const g0 = st.gates[0];
    if (g0) st.banner = { text: T(g0.need.includes(st.gearWheel) ? 'gate.ok' : 'gate.warn', { what: T('gate.' + g0.kind), wheels: g0.need.map(w => T('wheel.' + w)).join(T('gate.or')) }), t: 5 };
    // loose planks on the floor: each one jolts him
    for (let x = 450; x < R.length - 200; x += rand(560, 760) * (1 - 0.45 * x / R.length)) if (!busy(x)) st.bumps.push({ x, hit: false, big: x > R.length * 0.5 && Math.random() < 0.4 });
    hud();
  }

  function spawn() {
    const prog = st.x / R.length;
    const ahead = st.x + (W - piloX) / s + 40;
    const r = Math.random();
    // Martin, 2026-12-14: more critters further on: birds, a kitten, rocking horses.
    if (prog > 0.6 && r < 0.12) {
      st.foes.push({ kind: 'horse', x: ahead + 40, y: -4, vx: -32, ph: 0, hp: 4, r: 30, pts: 8, mass: 0 });
    } else if (prog > 0.35 && r < 0.24) {
      st.foes.push({ kind: 'cat', x: ahead, y: -8, vx: -rand(70, 95), vy: 0, ph: 0, hp: 3, r: 18, pts: 6, mass: 0.8, jumped: false });
    } else if (prog > 0.12 && r < 0.36) {
      st.foes.push({ kind: 'bird', x: ahead, y: rand(-215, -150), vx: -rand(85, 120) * st.fx.flyers, ph: rand(0, 6), hp: 1, r: 15, pts: 3, mass: 0.2 });
    } else if (prog > 0.45 && r < 0.5) {
      // spider drops from the rafters on a thread
      st.foes.push({ kind: 'spider', x: ahead + rand(40, 160), y: -330, vx: 0, ph: 0, hp: 2, r: 15, drop: rand(-150, -100), pts: 4, mass: 0.45 });
    } else if (r < 0.6 - 0.1 * prog) {
      st.foes.push({ kind: 'moth', x: ahead, y: rand(-190, -95), vx: (-rand(25, 45) - 30 * prog) * st.fx.flyers, ph: rand(0, 6), hp: 1, r: 17, pts: 2, mass: 0.25 });
    } else {
      st.foes.push({ kind: 'mouse', x: ahead, y: -9, vx: -rand(40, 70) - 45 * prog, ph: 0, hp: 2, r: 15, pts: 3, mass: 0.55 });
    }
    // sometimes a little pack
    if (prog > 0.3 && Math.random() < 0.25 * prog) st.foes.push({ kind: 'mouse', x: ahead + 60, y: -9, vx: -rand(50, 80) - 45 * prog, ph: 0, hp: 2, r: 15, pts: 3, mass: 0.55 });
    st.nextFoe = rand(1.4, 2.4) * (1 - 0.5 * prog);
  }

  // Weather pushes corks around. The weather-proof sight (damper) and the monocle soften it.
  function weatherOn(b, dt) {
    const z = zoneAt(b.x); if (!z) return;
    const m = gun().damper;
    if (z.kind === 'wind') { b.vx += z.dir * z.f * m * dt; b.vy += Math.sin(st.t * 7 + b.x * 0.02) * 60 * m * dt; }
    else if (z.kind === 'rain') { b.vy += 260 * m * dt; b.vx -= b.vx * 0.25 * m * dt; }
    else if (z.kind === 'snow') { b.vx -= b.vx * 0.9 * m * dt; b.vy += 70 * m * dt; }
    else if (z.kind === 'hail') { b.vx += rand(-1, 1) * 900 * m * dt; b.vy += rand(-1, 1) * 900 * m * dt; }
  }
  function shoot(px, py) {
    if (st.done || st.down > 0 || st.cool > 0) return;
    const g = local(GUN.x, GUN.y), tw = toWorld(px, py);
    let a = Math.atan2(tw.y - g.y, tw.x - g.x);
    a = clamp(a, -Math.PI * 0.62, Math.PI * 0.35); // can't shoot backwards through himself
    const w = gun();
    st.aim = a; st.cool = w.rate; st.shots++; st.flash = 0.08;
    const blind = st.bolt > 0 ? rand(-0.3, 0.3) * w.damper : 0; // shooting into a lightning flash: you can't see
    for (let k = 0; k < w.spread; k++) {
      const aa = a + blind + (k - (w.spread - 1) / 2) * 0.09;
      st.bullets.push({ x: g.x, y: g.y, vx: Math.cos(aa) * R.bullet * st.fx.bullet + R.speed, vy: Math.sin(aa) * R.bullet * st.fx.bullet, life: 1.4, dmg: w.power });
    }
    // Martin: no kick on flat ground. Uphill, the first shot leans him back hard (recoverable), the second throws him over.
    const hill = uphill(st.x);
    if (hill) {
      hill.shots++;
      st.om -= hill.shots === 1 ? R.slopeKick * st.fx.recoil : R.slopeKick * 3;
      st.saveT = hill.shots === 1 ? 1.0 : 0; // the first kick can never throw him over by itself
      st.slopeWarn = hill; st.shake = Math.max(st.shake, 5);
    }
    st.shake = Math.max(st.shake, 2);
    pop(); tone(220, 0.08, 'square', 0.04, 140);
  }

  // which of Martin's 4 cork guns he carries: it gets fancier as the weapon upgrades add up
  function gunTier() {
    const lv = (opts.weapons && opts.weapons()) || {}; let n = 0;
    for (const k in R.weapons) n += Math.min(3, lv[k] || 0);
    return n >= 8 ? 4 : n >= 4 ? 3 : n >= 1 ? 2 : 1;
  }
  function gun() {
    const lv = (opts.weapons && opts.weapons()) || {}, out = {};
    for (const k in R.weapons) out[k] = R.weapons[k].val[Math.min(3, lv[k] || 0)];
    return out;
  }
  // An animal that reaches Pilo grabs hold of him: extra weight on that spot. Too many and he goes down.
  const SPOTS = { bird: [[-6, -136], [16, -128], [-22, -124]], cat: [[-28, -40], [30, -62], [0, -80]], mouse: [[30, -30], [20, -10], [38, -50], [-30, -30]], moth: [[8, -118], [-14, -100], [26, -96]], spider: [[0, -130], [24, -112], [-20, -120]] };
  function cling(f) {
    if (st.down > 0) return;
    const spots = SPOTS[f.kind], used = st.cling.filter(c => c.kind === f.kind).length;
    const [lx, ly] = spots[used % spots.length];
    st.cling.push({ kind: f.kind, lx: lx + rand(-4, 4), ly: ly + rand(-4, 4), mass: f.mass, pts: f.pts, ph: rand(0, 6) });
    st.om += (f.kind === 'mouse' ? -1 : -0.6) * 0.55; st.shake = 5; st.red = 0.7;
    tone(140, 0.2, 'sawtooth', 0.07, 90);
    hud();
    if (st.cling.length >= R.maxCling) { st.over = 'cling'; fall(); }
  }

  function fall() {
    st.down = 9; st.target = 0.3; st.shake = 10;
    tone(300, 0.6, 'sawtooth', 0.08, 50);
    for (let i = 0; i < 18; i++) st.bits.push({ x: st.x + rand(-20, 20), y: -60, vx: rand(-180, 180), vy: rand(-320, -80), life: rand(0.5, 1), col: '#c99a5b' });
    st.done = 'lost'; st.doneAt = st.t; hud();
  }

  function step(dt) {
    st.t += dt;
    if (st.cool > 0) st.cool -= dt;
    if (st.inv > 0) st.inv -= dt;
    if (st.flash > 0) st.flash -= dt;
    st.shake *= 0.88; st.red *= 0.93;

    if (st.down > 0) {
      st.down -= dt; st.th *= 0.9; st.om = 0;
      if (st.down <= 0 && !st.done) { st.th = 0; st.om = 0; st.inv = R.invuln; st.target = 1; }
    } else if (!st.done) {
      // move on
      const gate = st.gates.find(g => !g.passed && st.x + R.speed * dt >= g.x0 - 12);
      if (gate && !gate.need.includes(st.gearWheel)) {
        // stranded: the right wheel is missing. The run ends here; coins are kept.
        st.done = 'stuck'; st.stuckAt = gate; st.doneAt = st.t; tone(200, 0.4, 'triangle', 0.08, 120);
      } else {
      if (gate && st.x > gate.x1) gate.passed = true;
      st.x += R.speed * st.fx.speed * dt; st.spin = st.x / 11;
      const inGate = gateAt(st.x);
      st.gy = ground(st.x) + (inGate ? (st.gearWheel === 'cork' ? 4 + Math.sin(st.t * 5) * 2 : 12) : 0);
      const fx = st.fx, pf = st.pf;
      const patch = st.patches.find(p => st.x >= p.x0 && st.x <= p.x1);
      const onMetal = patch && patch.kind === 'metal' && fx.metal;
      if (patch && (patch.kind === 'oil' || patch.kind === 'water')) {
        st.slipT -= dt;
        if (st.slipT <= 0) { st.slipT = rand(0.22, 0.42); const k = fx[patch.kind]; if (k > 0) { st.om += rand(-1, 1) * 0.42 * k; st.shake = Math.max(st.shake, 2 * k); } }
      }
      // balance
      st.ctrl += (st.input - st.ctrl) * Math.min(1, R.slew * dt);
      const lean = Math.abs(st.th) / (R.fail * DEG);
      let G = R.mass * Math.sin(st.th) * (1 + R.tip * Math.min(1, lean));
      const c0 = Math.cos(st.th), s0 = Math.sin(st.th);
      for (const c of st.cling) G += c.mass * 1.6 * fx.clingMass * pf.cling * (c.lx * c0 - c.ly * s0); // clinging animals pull him over
      // he wobbles more the further he gets (uneven attic floor)
      G += Math.sin(st.t * 1.7) * 18 * (st.x / R.length) * fx.wobble * pf.wobble * (onMetal ? 0.2 : 1);
      const am = R.assist * fx.assist * pf.assist * (onMetal ? 1.6 : 1);
      const gy = clamp(-(R.kp * st.th + R.kd * st.om), -am, am);
      const acc = (G + st.ctrl * R.ctrl * pf.ctrl + gy - R.damp * pf.damp * st.om) / R.I;
      st.om += acc * dt; st.th += st.om * dt;
      if (st.saveT > 0) { st.saveT -= dt; const lim = -R.saveLean * R.fail * DEG; if (st.th < lim) { st.th = lim; if (st.om < 0) st.om *= 0.3; } }
      if (Math.abs(st.th) > R.fail * DEG) fall();
      // planks
      for (const b of st.bumps) if (!b.hit && st.x >= b.x) { b.hit = true; st.om += (Math.random() < 0.5 ? -1 : 1) * R.bump * (b.big ? 1.5 : 1) * st.fx.bump * st.pf.bump * (onMetal ? 0.2 : 1); st.shake = b.big ? 7 : 4; tone(b.big ? 100 : 140, 0.14, 'triangle', 0.09); }
      // enemies
      st.nextFoe -= dt; if (st.nextFoe <= 0 && st.x < R.length - 250) spawn();
      }
      if (!st.done && st.x >= R.length) { st.done = 'won'; st.doneAt = st.t; [523, 659, 784, 1047].forEach((f, k) => setTimeout(() => tone(f, 0.22, 'triangle', 0.1), k * 110)); }
    }
    // lightning in the storm zone: a blinding flash every few seconds
    if (st.bolt > 0) st.bolt -= dt;
    const zNow = zoneAt(st.x);
    if (zNow && zNow.kind === 'lightning' && !st.done) { st.nextBolt -= dt; if (st.nextBolt <= 0) { st.bolt = 0.4; st.nextBolt = rand(1.6, 3); tone(70, 0.8, 'sawtooth', 0.07, 40); } }
    if (st.banner) { st.banner.t -= dt; if (st.banner.t <= 0) st.banner = null; }
    if (st.slopeWarn && !uphill(st.x)) st.slopeWarn = null;
    weatherHud(zNow);
    // near-fall slow motion
    if (!st.done && st.down <= 0) {
      const lean = Math.abs(st.th) / (R.fail * DEG);
      st.target = lean > 0.62 ? 0.4 : 1;
      $('ride-danger').style.opacity = clamp((lean - 0.45) / 0.4, 0, 1).toFixed(2);
    } else $('ride-danger').style.opacity = 0;

    for (const f of st.foes) {
      if (f.flashT > 0) f.flashT -= dt;
      f.ph += dt; f.x += f.vx * dt;
      if (f.kind === 'mouse' || f.kind === 'horse') f.y = ground(f.x) + (f.kind === 'mouse' ? -9 : -4);
      if (f.kind === 'spider') { f.y += (f.drop - f.y) * Math.min(1, 2.2 * dt); }
      else if (f.kind === 'bird') { f.y += Math.sin(f.ph * 5) * 25 * dt; if (f.x - st.x < 160) f.y += ((-130) - f.y) * Math.min(1, 2 * dt); }
      else if (f.kind === 'cat') {
        if (!f.jumped && f.x - st.x < 130) { f.jumped = true; f.vy = -330; tone(660, 0.12, 'sine', 0.06, 990); }
        if (f.jumped) { f.vy += 700 * dt; f.y = Math.min(ground(f.x) - 8, f.y + f.vy * dt); } else f.y = ground(f.x) - 8;
      }
      else if (f.kind === 'moth') {
        const dx = f.x - st.x;
        if (dx < 190 && dx > 0) f.y += ((-80) - f.y) * Math.min(1, 1.6 * dt); // swoops at his head
        else f.y += Math.sin(f.ph * 3) * 40 * dt;
      }
      // touch Pilo?
      const body = local(0, -70), d = Math.hypot(f.x - body.x, f.y - body.y);
      if (f.hp > 0 && !st.done && st.down <= 0 && d < 42 + f.r) {
        f.hp = -1;
        if (f.kind === 'horse') { st.om -= 1.9; st.shake = 9; st.red = 1; tone(90, 0.3, 'sawtooth', 0.09, 60); } // a rocking horse shoves, it doesn't hang on
        else cling(f);
      }
    }
    for (const b of st.bullets) {
      weatherOn(b, dt);
      b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 260 * st.fx.drop * dt; b.life -= dt;
      if (b.y > ground(b.x)) b.life = 0;
      for (const f of st.foes) {
        if (f.hp <= 0 || b.life <= 0) continue;
        if (Math.hypot(b.x - f.x, b.y - f.y) < f.r * 1.4 + 6) {
          b.life = 0; f.hp -= b.dmg || 1; f.flashT = 0.12;
          if (f.hp <= 0) {
            const val = Math.round(f.pts * st.fx.coins);
            st.coins += val; st.kills++;
            st.pops.push({ x: f.x, y: f.y - 10, text: '+' + val, life: 0.9 });
            for (let i = 0; i < 10; i++) st.bits.push({ x: f.x, y: f.y, vx: rand(-160, 160), vy: rand(-240, 40), life: rand(0.3, 0.7), col: f.kind === 'moth' ? '#d8c9a6' : '#8a8a92' });
            tone(880, 0.1, 'triangle', 0.08, 1320); hud();
          } else { tone(500, 0.06, 'square', 0.04); f.x += 12; }
        }
      }
    }
    // a cork can also knock a clinging animal off him (it still kicks him back, of course)
    for (const b of st.bullets) {
      if (b.life <= 0) continue;
      for (let i = 0; i < st.cling.length; i++) {
        const c = st.cling[i], p = local(c.lx, c.ly);
        if (Math.hypot(b.x - p.x, b.y - p.y) < 20) {
          const val = Math.round(c.pts * st.fx.coins);
          b.life = 0; st.cling.splice(i, 1); st.coins += val; st.kills++;
          st.pops.push({ x: p.x, y: p.y - 10, text: '+' + val, life: 0.9 });
          for (let k = 0; k < 8; k++) st.bits.push({ x: p.x, y: p.y, vx: rand(-160, 160), vy: rand(-240, 40), life: rand(0.3, 0.7), col: '#d8c9a6' });
          tone(988, 0.1, 'triangle', 0.08, 1480); hud(); break;
        }
      }
    }
    st.bullets = st.bullets.filter(b => b.life > 0);
    st.foes = st.foes.filter(f => f.hp > 0 && f.x > st.x - piloX / s - 80);
    for (const c of st.cling) c.ph += dt;
    for (const p of st.bits) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 600 * dt; p.life -= dt; }
    st.bits = st.bits.filter(p => p.life > 0);
    for (const p of st.pops) { p.y -= 40 * dt; p.life -= dt; }
    st.pops = st.pops.filter(p => p.life > 0);
  }

  // ---------- drawing ----------
  function drawFoe(f, t) {
    ctx.save(); ctx.translate(sx(f.x), sy(f.y)); ctx.scale(s * 1.5, s * 1.5); drawFoeShape(f.kind, t, f.ph, f); ctx.restore(); // critters drawn big enough to read on a phone
  }
  // Martin's drawings (all face left, towards Pilo): width in critter units, how far below the origin the bottom sits
  const SPRITE = { moth: { w: 44, cy: 0 }, mouse: { w: 46, bottom: 5 }, horse: { w: 84, bottom: 8 }, bird: { w: 42, cy: 0 }, cat: { w: 52, bottom: 7 }, spider: { w: 34, cy: 2 } };
  function drawSprite(kind, t, ph, f) {
    const im = imgs[kind], sp = SPRITE[kind];
    if (!sp || !ready(im)) return false;
    const w = sp.w, h = w * im.naturalHeight / im.naturalWidth;
    ctx.save();
    if (kind === 'spider') { ctx.strokeStyle = 'rgba(240,240,240,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, -h * 0.3); ctx.lineTo(0, (-360 - f.y)); ctx.stroke(); }
    if (kind === 'horse') ctx.rotate(Math.sin(t * 4 + ph) * 0.18);
    if (kind === 'moth') { const fl = Math.abs(Math.sin(t * 18 + ph)); ctx.scale(1, 0.8 + 0.2 * fl); }
    if (kind === 'bird') { ctx.rotate(Math.sin(t * 22 + ph) * 0.08); ctx.scale(1, 0.9 + 0.1 * Math.abs(Math.sin(t * 22 + ph))); }
    if (kind === 'mouse' || kind === 'cat') ctx.translate(0, -Math.abs(Math.sin(t * 16 + ph)) * 1.5);
    const y0 = sp.bottom != null ? sp.bottom - h : sp.cy - h / 2;
    if (f.flashT > 0) ctx.filter = 'brightness(2)';
    ctx.drawImage(im, -w / 2, y0, w, h);
    ctx.restore();
    return true;
  }
  function drawFoeShape(kind, t, ph, f) {
    f = f || { kind, ph, hp: 2, y: 0 };
    if (drawSprite(kind, t, ph, f)) return;
    if (kind === 'moth') {
      const flap = Math.abs(Math.sin(t * 18 + ph)) * 0.8 + 0.2;
      ctx.fillStyle = '#e3d6b4'; ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 1.6;
      for (const sd of [-1, 1]) { ctx.beginPath(); ctx.ellipse(sd * 9, -3, 12, 8 * flap, sd * 0.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
      ctx.fillStyle = '#7a5a3a'; ctx.beginPath(); ctx.ellipse(0, 0, 4, 9, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ff5566'; ctx.beginPath(); ctx.arc(-2, -6, 1.6, 0, 7); ctx.arc(2, -6, 1.6, 0, 7); ctx.fill();
    } else if (kind === 'bird') {
      const flap = Math.sin(t * 22 + ph);
      ctx.fillStyle = '#5a8fd0'; ctx.strokeStyle = '#1e2a3a'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(0, 0, 11, 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-2, -2); ctx.lineTo(8, -2 - 12 * flap); ctx.lineTo(10, 0); ctx.closePath(); ctx.fillStyle = '#7fb0e8'; ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffb347'; ctx.beginPath(); ctx.moveTo(-11, -1); ctx.lineTo(-17, 1); ctx.lineTo(-11, 3); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-6, -2, 2.4, 0, 7); ctx.fill(); ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(-6.5, -2, 1.2, 0, 7); ctx.fill();
    } else if (kind === 'cat') {
      const run = Math.sin(t * 16 + ph);
      ctx.fillStyle = '#f0a050'; ctx.strokeStyle = '#4a2a10'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.ellipse(2, -10, 16, 9, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      for (const lx of [-8, 10]) { ctx.beginPath(); ctx.moveTo(lx, -4); ctx.lineTo(lx + run * 4, 6); ctx.stroke(); }
      ctx.beginPath(); ctx.arc(-14, -18, 8, 0, 7); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-20, -22); ctx.lineTo(-19, -31); ctx.lineTo(-14, -25); ctx.moveTo(-10, -24); ctx.lineTo(-8, -32); ctx.lineTo(-6, -23); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#2a2a2a'; ctx.beginPath(); ctx.arc(-17, -19, 1.5, 0, 7); ctx.arc(-12, -19, 1.5, 0, 7); ctx.fill();
      ctx.strokeStyle = '#4a2a10'; ctx.beginPath(); ctx.moveTo(18, -12); ctx.quadraticCurveTo(30, -30 + run * 4, 24, -34); ctx.stroke();
    } else if (kind === 'horse') {
      const rock = Math.sin(t * 4 + ph) * 0.22;
      ctx.rotate(rock);
      ctx.strokeStyle = '#4a2a10'; ctx.lineWidth = 3; ctx.fillStyle = '#b5482e';
      ctx.beginPath(); ctx.moveTo(-34, 0); ctx.quadraticCurveTo(0, 10, 34, 0); ctx.stroke();
      ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-14, 3); ctx.lineTo(-12, -14); ctx.moveTo(14, 3); ctx.lineTo(12, -14); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, -20, 22, 9, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-16, -24); ctx.lineTo(-26, -44); ctx.lineTo(-36, -42); ctx.lineTo(-30, -32); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#f2e2b8'; ctx.beginPath(); ctx.moveTo(-24, -44); ctx.lineTo(-14, -30); ctx.lineTo(-20, -28); ctx.fill();
      ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(-29, -39, 1.8, 0, 7); ctx.fill();
      ctx.fillStyle = '#2f6fb5'; ctx.fillRect(-8, -30, 14, 6);
    } else if (kind === 'spider') {
      ctx.strokeStyle = 'rgba(240,240,240,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(0, (-360 - f.y)); ctx.stroke();
      ctx.strokeStyle = '#1e1a18'; ctx.lineWidth = 2;
      for (let k = 0; k < 4; k++) for (const sd of [-1, 1]) { const a = (k - 1.5) * 0.45 + Math.sin(t * 10 + k) * 0.1; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(sd * 14 * Math.cos(a), 10 * Math.sin(a) - 2); ctx.lineTo(sd * 20 * Math.cos(a), 10 * Math.sin(a) + 8); ctx.stroke(); }
      ctx.fillStyle = '#3a2a2a'; ctx.beginPath(); ctx.ellipse(0, 0, 10, 12, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ff5566'; ctx.beginPath(); ctx.arc(-3, -6, 1.8, 0, 7); ctx.arc(3, -6, 1.8, 0, 7); ctx.fill();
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
  }
  function drawPilo(t) {
    const blink = st.inv > 0 && Math.floor(st.t * 12) % 2 === 0;
    if (blink && st.down <= 0) return;
    ctx.save();
    ctx.translate(sx(st.x), sy(st.gy)); ctx.scale(s, s); ctx.rotate(st.th);
    const lean = Math.abs(st.th) / (R.fail * DEG);
    const mood = st.down > 0 ? 'dizzy' : st.done === 'won' ? 'happy' : lean > 0.6 ? 'panic' : lean > 0.3 ? 'worried' : 'calm';
    const SC = (root.BalansSim || {}).SCALE || ['#39ff88'];
    const col = SC[Math.min(SC.length - 1, Math.round(lean * (SC.length - 1)))];
    ctx.save(); ctx.translate(0, -FOOT);
    const bob = Math.sin(t * 9) * 1.5, hatOn = !!(st.gear && st.gear.hat);
    root.Pilo.draw(ctx, { mat: opts.mat && opts.mat(), mood, time: t, fx: 1, coreColor: col, levelColor: col, bubble: -(st.th / DEG) / R.fail,
      armSwing: clamp(-(st.th / DEG) / 10, -1.2, 1.2), propAngle: t * 14, bob, look: 1, spin: st.spin, noProp: hatOn });
    if (root.Gear) root.Gear.draw(ctx, st.gear, { spin: st.spin, bob });
    ctx.restore();
    // animals hanging on to him
    for (const c of st.cling) { ctx.save(); ctx.translate(c.lx, c.ly); ctx.rotate(Math.sin(c.ph * 6) * 0.25 - st.th); ctx.scale(1.15, 1.15); drawFoeShape(c.kind, t, c.ph); ctx.restore(); }
    // cork gun in the right hand, aimed at the last shot
    ctx.save(); ctx.translate(GUN.x, GUN.y); ctx.rotate(st.aim - st.th);
    const gim = imgs['gun' + gunTier()];
    if (ready(gim)) {
      const gw = 46, gh = gw * gim.naturalHeight / gim.naturalWidth;
      ctx.shadowColor = 'rgba(20,10,0,.85)'; ctx.shadowBlur = 5;
      ctx.drawImage(gim, -gw * 0.22, -gh * 0.3, gw, gh); // grip in his hand, barrel forward
      ctx.shadowBlur = 0;
      if (st.flash > 0) { ctx.fillStyle = '#fff3b0'; ctx.beginPath(); ctx.arc(gw * 0.8, 0, 9, 0, 7); ctx.fill(); }
      ctx.restore();
    } else {
    ctx.fillStyle = '#c9a24a'; ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(-6, -5, 30, 10, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#7a4a24'; ctx.beginPath(); ctx.roundRect(-4, 3, 8, 12, 3); ctx.fill(); ctx.stroke();
    if (st.flash > 0) { ctx.fillStyle = '#fff3b0'; ctx.beginPath(); ctx.arc(28, 0, 9, 0, 7); ctx.fill(); }
    ctx.restore();
    }
    ctx.restore();
  }
  // hills (wooden ramps) and gates (ground that needs a certain wheel), with a sign before each gate
  function drawCourse(t) {
    for (const h of st.hills) {
      const a = h.x0, b = a + HILL.up, c = b + HILL.top, d = c + HILL.down;
      if (sx(d) < -20 || sx(a) > W + 20) continue;
      ctx.fillStyle = '#7a5130'; ctx.strokeStyle = '#2a1a0c'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(sx(a), floorY); ctx.lineTo(sx(b), sy(-HILL.h)); ctx.lineTo(sx(c), sy(-HILL.h)); ctx.lineTo(sx(d), floorY); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(40,24,10,.55)'; ctx.lineWidth = 1.5;
      for (let x = a + 40; x < d; x += 40) { const y = ground(x); ctx.beginPath(); ctx.moveTo(sx(x), sy(y) + 2); ctx.lineTo(sx(x), floorY - 1); ctx.stroke(); }
      ctx.fillStyle = '#a8794a'; ctx.beginPath(); ctx.moveTo(sx(a), floorY); ctx.lineTo(sx(b), sy(-HILL.h)); ctx.lineTo(sx(c), sy(-HILL.h)); ctx.lineTo(sx(d), floorY);
      ctx.lineTo(sx(d) - 4, floorY); ctx.lineTo(sx(c) - 2, sy(-HILL.h) + 5); ctx.lineTo(sx(b) + 2, sy(-HILL.h) + 5); ctx.lineTo(sx(a) + 4, floorY); ctx.closePath(); ctx.fill();
    }
    for (const g of st.gates) {
      const x0 = sx(g.x0), x1 = sx(g.x1); if (x1 < -40 || x0 > W + 300) continue;
      // deep puddle: dark water sunk into the floor
      const grd = ctx.createLinearGradient(0, floorY - 4 * s, 0, floorY + 30 * s);
      grd.addColorStop(0, 'rgba(120,180,230,.9)'); grd.addColorStop(1, 'rgba(20,40,70,.95)');
      ctx.fillStyle = grd; ctx.beginPath(); ctx.roundRect(x0, floorY - 4 * s, x1 - x0, 34 * s, 10); ctx.fill();
      ctx.strokeStyle = 'rgba(230,245,255,.7)'; ctx.lineWidth = 1.5;
      for (let k = 0; k < 3; k++) { const rx = x0 + (x1 - x0) * (0.2 + 0.3 * k) + Math.sin(t * 2 + k) * 6; ctx.beginPath(); ctx.ellipse(rx, floorY - 2 * s, 14 * s, 2 * s, 0, 0, 7); ctx.stroke(); }
      // sign before it, showing the wheels that get you across
      const px = sx(g.x0 - 110), py = floorY;
      if (px > -80 && px < W + 80) {
        ctx.fillStyle = '#5a3a1e'; ctx.fillRect(px - 3, py - 92 * s, 6, 92 * s);
        const bw = 26 * s * g.need.length + 18 * s, bh = 40 * s, bx = px - bw / 2, by = py - 120 * s;
        ctx.fillStyle = '#d9b27a'; ctx.strokeStyle = '#3a2410'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 6); ctx.fill(); ctx.stroke();
        g.need.forEach((w, i) => { const im = root.Gear && root.Gear.img('wheel-' + w); if (im) { const iw = 22 * s, ih = iw * im.naturalHeight / im.naturalWidth; ctx.drawImage(im, bx + 9 * s + i * 26 * s, by + bh / 2 - ih / 2, iw, ih); } });
        ctx.fillStyle = '#2a6fb5'; ctx.beginPath(); ctx.ellipse(px, by - 9 * s, 12 * s, 5 * s, 0, 0, 7); ctx.fill();
      }
    }
  }
  // weather visuals: behind the critters (wind streaks, rain, snow) and in front (flash handled in render)
  function drawWeatherBack(t) {
    for (const z of st.zones) {
      const a = Math.max(0, sx(z.x0)), b = Math.min(W, sx(z.x1)); if (b <= a) continue;
      ctx.save(); ctx.beginPath(); ctx.rect(a, 0, b - a, floorY + 4); ctx.clip();
      if (z.kind === 'wind') {
        ctx.strokeStyle = 'rgba(160,240,255,.5)'; ctx.lineWidth = 2;
        for (let k = 0; k < 14; k++) { const y = 40 + ((k * 53) % (floorY - 60)), x = ((k * 137 - t * 420 * -z.dir) % (W + 200) + W + 200) % (W + 200) - 100; ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 30, y - 6, x + 70, y); ctx.stroke(); }
      } else if (z.kind === 'rain' || z.kind === 'lightning') {
        ctx.strokeStyle = 'rgba(150,200,255,.55)'; ctx.lineWidth = 1.5;
        for (let k = 0; k < 40; k++) { const x = (k * 97 + 13) % W, y = ((k * 61 + t * 520) % (floorY + 40)) - 20; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 14); ctx.stroke(); }
        if (z.kind === 'lightning') { ctx.fillStyle = 'rgba(10,15,40,.28)'; ctx.fillRect(a, 0, b - a, floorY); }
      } else if (z.kind === 'snow' || z.kind === 'hail') {
        ctx.fillStyle = z.kind === 'snow' ? 'rgba(255,255,255,.85)' : 'rgba(220,235,255,.95)';
        for (let k = 0; k < 50; k++) { const x = ((k * 83 + Math.sin(t + k) * 20) % W + W) % W, y = ((k * 47 + t * (z.kind === 'snow' ? 60 : 380)) % (floorY + 20)) - 10; ctx.beginPath(); ctx.arc(x, y, z.kind === 'snow' ? 2.4 : 1.8, 0, 7); ctx.fill(); }
      }
      ctx.restore();
    }
  }
  function drawWeatherFront() {}
  // aiming: a short dotted path from the gun towards the finger (without weather, so weather can still spoil it)
  function drawAim() {
    if (!st.aimPt || st.done || st.down > 0 || st.bolt > 0) return;
    const g = local(GUN.x, GUN.y), tw = toWorld(st.aimPt.x, st.aimPt.y);
    const a = clamp(Math.atan2(tw.y - g.y, tw.x - g.x), -Math.PI * 0.62, Math.PI * 0.35);
    let x = g.x, y = g.y, vx = Math.cos(a) * R.bullet * st.fx.bullet + R.speed, vy = Math.sin(a) * R.bullet * st.fx.bullet;
    ctx.fillStyle = 'rgba(255,240,190,.9)';
    for (let k = 0; k < 9; k++) { for (let j = 0; j < 4; j++) { x += vx / 120; y += vy / 120; vy += 260 * st.fx.drop / 120; } ctx.beginPath(); ctx.arc(sx(x), sy(y), 3.2 - k * 0.22, 0, 7); ctx.fill(); }
    ctx.strokeStyle = 'rgba(255,240,190,.9)'; ctx.lineWidth = 2; const cx = st.aimPt.x, cy = st.aimPt.y;
    ctx.beginPath(); ctx.arc(cx, cy, 13, 0, 7); ctx.moveTo(cx - 19, cy); ctx.lineTo(cx - 7, cy); ctx.moveTo(cx + 7, cy); ctx.lineTo(cx + 19, cy); ctx.moveTo(cx, cy - 19); ctx.lineTo(cx, cy - 7); ctx.moveTo(cx, cy + 7); ctx.lineTo(cx, cy + 19); ctx.stroke();
  }
  function render(t) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sh = st.shake; ctx.translate(rand(-sh, sh), rand(-sh, sh));
    drawRoom(st.x);
    drawCourse(t);
    // ground patches
    for (const p of st.patches) {
      const x0 = sx(p.x0), x1 = sx(p.x1); if (x1 < -20 || x0 > W + 20) continue;
      const cx = (x0 + x1) / 2, rx = (x1 - x0) / 2;
      if (p.kind === 'metal') {
        ctx.fillStyle = '#8d939b'; ctx.strokeStyle = '#3c4148'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.roundRect(x0, floorY - 5 * s, x1 - x0, 7 * s, 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#d7dce2'; for (let x = x0 + 8; x < x1 - 4; x += 22 * s) { ctx.beginPath(); ctx.arc(x, floorY - 1.5 * s, 1.6 * s, 0, 7); ctx.fill(); }
      } else {
        ctx.fillStyle = p.kind === 'oil' ? 'rgba(18,14,22,.82)' : 'rgba(110,170,220,.55)';
        ctx.beginPath(); ctx.ellipse(cx, floorY + 2 * s, rx, 6 * s, 0, 0, 7); ctx.fill();
        ctx.fillStyle = p.kind === 'oil' ? 'rgba(160,120,255,.35)' : 'rgba(230,245,255,.6)';
        ctx.beginPath(); ctx.ellipse(cx - rx * 0.3, floorY, rx * 0.35, 1.6 * s, 0, 0, 7); ctx.fill();
        if (p.kind === 'water') { const dy = ((st.t * 260) % 300) * s; ctx.fillStyle = 'rgba(150,200,240,.8)'; ctx.beginPath(); ctx.ellipse(cx + rx * 0.2, floorY - 300 * s + dy, 2 * s, 4 * s, 0, 0, 7); ctx.fill(); }
      }
    }
    // planks
    for (const b of st.bumps) {
      const x = sx(b.x); if (x < -60 || x > W + 60) continue;
      ctx.fillStyle = '#6b4526'; ctx.strokeStyle = '#2a1a0c'; ctx.lineWidth = 2;
      const bh = b.big ? 14 : 8, bw = b.big ? 70 : 52;
      ctx.beginPath(); ctx.roundRect(x - bw / 2 * s, floorY - bh * s, bw * s, bh * s, 3); ctx.fill(); ctx.stroke();
    }
    // finish flag
    const fx = sx(R.length);
    if (fx < W + 80) {
      ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(fx, floorY); ctx.lineTo(fx, floorY - 160 * s); ctx.stroke();
      ctx.fillStyle = '#ffd34a'; ctx.beginPath(); ctx.moveTo(fx, floorY - 160 * s); ctx.lineTo(fx + 60 * s, floorY - 140 * s); ctx.lineTo(fx, floorY - 120 * s); ctx.fill();
    }
    drawWeatherBack(t);
    for (const f of st.foes) drawFoe(f, t);
    drawPilo(t);
    ctx.fillStyle = '#e8c88a'; ctx.strokeStyle = '#5a3a1a'; ctx.lineWidth = 1.5;
    const cim = imgs.cork;
    for (const b of st.bullets) {
      if (ready(cim)) { const cw = 18 * s, ch = cw * cim.naturalHeight / cim.naturalWidth; ctx.save(); ctx.translate(sx(b.x), sy(b.y)); ctx.rotate(Math.atan2(b.vy, b.vx)); ctx.drawImage(cim, -cw * 0.75, -ch / 2, cw, ch); ctx.restore(); }
      else { ctx.beginPath(); ctx.arc(sx(b.x), sy(b.y), 4.5 * s, 0, 7); ctx.fill(); ctx.stroke(); }
    }
    for (const p of st.bits) { ctx.globalAlpha = clamp(p.life * 2, 0, 1); ctx.fillStyle = p.col; ctx.fillRect(sx(p.x) - 3, sy(p.y) - 3, 6, 6); }
    ctx.globalAlpha = 1;
    ctx.font = '900 20px system-ui'; ctx.textAlign = 'center';
    for (const p of st.pops) { ctx.globalAlpha = clamp(p.life * 1.6, 0, 1); ctx.fillStyle = '#ffd34a'; ctx.strokeStyle = '#5a3200'; ctx.lineWidth = 4; ctx.strokeText(p.text, sx(p.x), sy(p.y)); ctx.fillText(p.text, sx(p.x), sy(p.y)); }
    ctx.globalAlpha = 1;
    drawAim();
    drawWeatherFront(t);
    if (st.slopeWarn && !st.done) {
      const p = local(0, -150), x = sx(p.x), y = sy(p.y), k = 1 + Math.sin(t * 12) * 0.08;
      ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
      ctx.fillStyle = '#ffcf3a'; ctx.strokeStyle = '#5a3200'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(15, 11); ctx.lineTo(-15, 11); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#5a3200'; ctx.font = '900 16px system-ui'; ctx.textAlign = 'center'; ctx.fillText('!', 0, 8); ctx.restore();
    }
    if (st.banner) {
      ctx.save(); ctx.globalAlpha = clamp(st.banner.t, 0, 1);
      ctx.font = '800 15px system-ui'; ctx.textAlign = 'center';
      const tw = ctx.measureText(st.banner.text).width + 28, y = 64;
      ctx.fillStyle = 'rgba(20,12,6,.82)'; ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(W / 2 - tw / 2, y, tw, 30, 15); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffe2a0'; ctx.fillText(st.banner.text, W / 2, y + 20); ctx.restore();
    }
    if (st.red > 0.05) { ctx.fillStyle = `rgba(255,40,60,${0.25 * st.red})`; ctx.fillRect(-20, -20, W + 40, H + 40); }
    if (st.bolt > 0) { ctx.fillStyle = `rgba(235,240,255,${Math.min(0.85, st.bolt * 2.6)})`; ctx.fillRect(-20, -20, W + 40, H + 40); }
  }

  // ---------- HUD + flow ----------
  let lastWeather = '';
  function weatherHud(z) {
    const k = z ? z.kind + (z.kind === 'wind' ? (z.dir < 0 ? '←' : '→') : '') : '';
    if (k === lastWeather) return; lastWeather = k;
    const el = $('ride-weather'); if (!el) return;
    el.hidden = !z; if (z) el.textContent = T('weather.' + z.kind) + (z.kind === 'wind' ? (z.dir < 0 ? ' ←' : ' →') : '');
  }
  function hud() {
    if (!st) return;
    const n = st.cling.length;
    $('ride-hearts').innerHTML = Array.from({ length: R.maxCling }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('');
    $('ride-coins').textContent = st.coins;
  }
  function finish() {
    const won = st.done === 'won';
    const stars = won ? 1 + (st.kills >= 25 ? 1 : 0) + (st.cling.length === 0 ? 1 : 0) : 0;
    const bonus = won ? (15 + 10 * stars) * st.fx.finish : 0, total = st.coins + bonus;
    if (opts.addCoins && total) opts.addCoins(total);
    $('ride-end-title').textContent = T(won ? 'ride.won' : 'ride.lost');
    $('ride-end').querySelector('.card').className = 'card ' + (won ? 'win' : 'lose');
    $('ride-end-stars').innerHTML = won ? [0, 1, 2].map(i => `<span class="${i < stars ? '' : 'off'}">★</span>`).join('') : '';
    $('ride-end-title').textContent = won ? T('ride.won') : st.done === 'stuck' ? T('ride.stuck') : T(st.over === 'cling' ? 'ride.lostCling' : 'ride.lost');
    $('ride-end-text').textContent = T('ride.result', { k: st.kills, c: total, d: Math.round(Math.min(1, st.x / R.length) * 100) }) +
      (st.done === 'stuck' ? ' ' + T('ride.stuckText', { what: T('gate.' + st.stuckAt.kind), wheels: st.stuckAt.need.map(w => T('wheel.' + w)).join(T('gate.or')) }) : '');
    $('ride-wallet').textContent = opts.coins ? opts.coins() : 0;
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
  function aimTo() {
    if (!st || !st.aimPt) return;
    const g = local(GUN.x, GUN.y), tw = toWorld(st.aimPt.x, st.aimPt.y);
    st.aim = clamp(Math.atan2(tw.y - g.y, tw.x - g.x), -Math.PI * 0.62, Math.PI * 0.35);
  }
  function bind() {
    cv = $('ride-canvas'); ctx = cv.getContext('2d');
    for (const [id, d] of [['ride-pad-l', -1], ['ride-pad-r', 1]]) {
      $(id).addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); audio(); held.set(e.pointerId, d); applyInput(); });
    }
    const up = e => { if (held.delete(e.pointerId)) applyInput(); };
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    // Martin: real aiming. Press and drag on the scene to aim (dotted path + crosshair), let go to fire.
    let aimId = null;
    cv.addEventListener('pointerdown', e => { e.preventDefault(); audio(); aimId = e.pointerId; if (st) st.aimPt = { x: e.clientX, y: e.clientY }; aimTo(); });
    window.addEventListener('pointermove', e => { if (e.pointerId === aimId && st && st.aimPt) { st.aimPt = { x: e.clientX, y: e.clientY }; aimTo(); } });
    const release = e => { if (e.pointerId !== aimId) return; aimId = null; if (st && st.aimPt) { const p = st.aimPt; st.aimPt = null; shoot(p.x, p.y); } };
    window.addEventListener('pointerup', release); window.addEventListener('pointercancel', e => { if (e.pointerId === aimId) { aimId = null; if (st) st.aimPt = null; } });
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
    $('ride-shop').addEventListener('click', () => { if (opts.openShop) opts.openShop(() => { $('ride-wallet').textContent = opts.coins ? opts.coins() : 0; }); });
    window.addEventListener('resize', () => { if (!$('ride').hidden) resize(); });
  }
  let bound = false;
  function start(o) {
    opts = o || {};
    if (!bound) { bind(); bound = true; }
    loadImgs(); if (root.Gear) root.Gear.preload();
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
