/* Balans — balance model for Pilo. Pure JS, deterministic, also runs headless in Node for tuning.
   Pilo stands on one spring foot on top of a post. Angle theta (rad): positive = leaning right.
   Torques in "mass x world-unit" (g = 1). A gyroscope in his chest pushes back, up to gyroMax. */
(function (root) {
  const DEG = Math.PI / 180;

  // Colour scale for balance and load: 15 steps from green through yellow and orange to red.
  const STEPS = 15;
  const SCALE = (() => {
    const stops = [[57, 255, 136], [190, 255, 90], [255, 225, 77], [255, 150, 40], [255, 51, 85]];
    const out = [];
    for (let i = 0; i < STEPS; i++) {
      const t = i / (STEPS - 1) * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(t)), f = t - k;
      const c = stops[k].map((v, j) => Math.round(v + (stops[k + 1][j] - v) * f));
      out.push(`rgb(${c[0]},${c[1]},${c[2]})`);
    }
    return out;
  })();
  const colourStep = s => Math.max(0, Math.min(STEPS - 1, Math.round(s * (STEPS - 1))));

  const LEVELS = [
    {
      id: 1,
      name: 'De werkplaats',
      habitat: 'workshop',
      budget: 50,
      duration: 15,                 // seconds Pilo must stay up
      failAngle: 24,                // degrees: past this he can't recover
      greenAngle: 6,
      pilo: { mass: 3, comH: 55, gyroMax: 100, kp: 1000, kd: 420, ki: 500 },
      hands: [
        { id: 'L', x: -49, y: -29, cap: 1.3 },
        { id: 'R', x: 49, y: -29, cap: 1.3 },
      ],
      wind: { from: 'right', base: 80, gust: 0.8, h: 60 },
      items: [
        { id: 'nut', name: 'Moer', mass: 0.5, cost: 10 },
        { id: 'lamp', name: 'Lantaarn', mass: 1.0, cost: 20 },
        { id: 'box', name: 'Gereedschapskist', mass: 1.6, cost: 35 },
      ],
      intro: null,
      reward: 30,
      stars: [0.6, 0.8],      // green share for 2 and 3 stars
    },
    {
      id: 2,
      name: 'De woonkamer',
      habitat: 'living',
      budget: 70,
      duration: 18,
      failAngle: 24,
      greenAngle: 6,
      pilo: { mass: 3, comH: 55, gyroMax: 100, kp: 1000, kd: 420, ki: 500 },
      hands: [
        { id: 'L', x: -49, y: -29, cap: 1.3 },
        { id: 'R', x: 49, y: -29, cap: 1.3 },
      ],
      // An oscillating fan on the floor sweeps left and right: the push changes side.
      wind: { mode: 'sweep', from: 'sweep', base: -20, amp: 105, period: 3.2, gust: 0.1, h: 60 },
      items: [
        { id: 'cushion', name: 'Kussen', mass: 0.4, cost: 10 },
        { id: 'book', name: 'Boek', mass: 0.9, cost: 20 },
        { id: 'teapot', name: 'Theepot', mass: 1.2, cost: 30 },
        { id: 'plant', name: 'Plant', mass: 1.6, cost: 40 },
      ],
      intro: { t: 'De woonkamer', s: 'De ventilator draait heen en weer: de wind komt nu eens van links, dan van rechts. Eén zware hand helpt maar één kant op.' },
      reward: 45,
      stars: [0.45, 0.55],
    },
  ];

  // Upgrades for Pilo. Each tier changes his balance and his look. Prices rise steeply.
  const UPGRADES = [
    { id: 'gyro', name: 'Gyroscoop', desc: 'Sterkere tegenkracht', costs: [40, 100, 220, 450, 900] },
    { id: 'foot', name: 'Veervoet', desc: 'Dempt het zwiepen', costs: [30, 80, 180, 380] },
    { id: 'arms', name: 'Armen', desc: '+0,2 kg draaglast per arm', costs: [30, 80, 180, 380] },
    { id: 'prop', name: 'Propeller', desc: 'Draait tegen de wind in', costs: [60, 150, 320, 650] },
  ];
  function applyUpgrades(level, up) {
    up = up || {};
    const P = { ...level.pilo };
    P.gyroMax *= 1 + 0.12 * (up.gyro || 0);
    P.kd *= 1 + 0.25 * (up.foot || 0);
    P.kp *= 1 + 0.05 * (up.foot || 0);
    const hands = level.hands.map(h => ({ ...h, cap: h.cap + 0.2 * (up.arms || 0) }));
    const windMul = 1 - 0.06 * (up.prop || 0);
    return { ...level, pilo: P, hands, windMul };
  }

  function gustProfile(t) {
    return 0.55 * Math.sin(t * 0.9) + 0.3 * Math.sin(t * 2.3 + 1.7) + 0.15 * Math.sin(t * 5.1 + 0.4);
  }
  function windTorque(level, t) {
    const w = level.wind, ramp = Math.min(1, t / 2), mul = level.windMul || 1;
    if (w.mode === 'sweep') return mul * ramp * (w.base + w.amp * Math.sin(t * 2 * Math.PI / w.period)) * (1 + w.gust * gustProfile(t));
    const s = w.from === 'right' ? -1 : 1;
    return mul * s * w.base * ramp * (1 + w.gust * gustProfile(t));
  }

  function createSim(baseLevel, placements, upgrades) {
    const level = applyUpgrades(baseLevel, upgrades);
    const held = {};
    for (const p of placements) held[p.hand] = level.items.find(i => i.id === p.item);
    const arms = {};
    for (const h of level.hands) arms[h.id] = { ...h, item: held[h.id] || null, stress: 0, over: 0, broken: false };
    return {
      level, arms, theta: 0, omega: 0, integ: 0, gyro: 0, wind: 0, t: 0,
      state: 'running', cause: '', events: [], greenTime: 0, balance: 0, side: 0,
    };
  }

  function inertia(sim) {
    const P = sim.level.pilo;
    let I = P.mass * P.comH * P.comH;
    for (const a of Object.values(sim.arms)) if (a.item && !a.broken) I += a.item.mass * (a.x * a.x + a.y * a.y);
    return I / 100;
  }
  function gravityTorque(sim) {
    const P = sim.level.pilo, th = sim.theta, s = Math.sin(th), c = Math.cos(th);
    let T = P.mass * P.comH * s;
    for (const a of Object.values(sim.arms)) {
      if (!a.item || a.broken) continue;
      T += a.item.mass * (a.x * c - a.y * s);
    }
    return T;
  }

  function step(sim, dt) {
    const L = sim.level, P = L.pilo;
    sim.t += dt;
    const W = sim.state === 'running' ? windTorque(L, sim.t) * Math.cos(sim.theta) : 0;
    sim.wind = W;
    const G = gravityTorque(sim);
    // Gyroscope: PID that saturates. Anti-windup: integrate only while not saturated.
    let u = -(P.kp * sim.theta + P.kd * sim.omega + P.ki * sim.integ);
    const sat = Math.abs(u) > P.gyroMax;
    u = Math.max(-P.gyroMax, Math.min(P.gyroMax, u));
    if (!sat) sim.integ += sim.theta * dt;
    if (sim.state !== 'running') u = 0;
    sim.gyro = u;
    const acc = (G + W + u - 30 * sim.omega) / inertia(sim);
    sim.omega += acc * dt;
    sim.theta += sim.omega * dt;

    // Arms: load against capacity, a bit more when he is swaying.
    for (const a of Object.values(sim.arms)) {
      if (!a.item || a.broken) { a.stress = 0; continue; }
      const s = (a.item.mass / a.cap) * (0.85 + Math.min(0.4, Math.abs(sim.omega) * 0.6));
      a.stress = a.stress * 0.9 + s * 0.1;
      if (a.stress > 1 && sim.state === 'running') {
        a.over += dt;
        if (a.over > 0.9) { a.broken = true; sim.events.push({ t: sim.t, type: 'arm', hand: a.id, item: a.item }); }
      } else a.over = Math.max(0, a.over - dt);
    }

    // Balance severity for the HUD: how hard the gyro works plus how far he leans.
    const deg = sim.theta / DEG;
    sim.balance = Math.min(1, Math.abs(u) / P.gyroMax * 0.55 + Math.abs(deg) / L.failAngle * 0.6);
    sim.side = Math.abs(deg) > 0.4 ? Math.sign(deg) : Math.sign(-u) || 0;

    if (sim.state === 'running') {
      if (Math.abs(deg) <= L.greenAngle) sim.greenTime += dt;
      if (Math.abs(deg) > L.failAngle) { sim.state = 'lost'; sim.cause = sim.events.some(e => e.type === 'arm') ? 'arm' : 'tip'; }
      else if (sim.t >= L.duration) sim.state = 'won';
    }
  }

  const api = { DEG, STEPS, SCALE, step, LEVELS, UPGRADES, applyUpgrades, createSim, windTorque, gustProfile, colourStep };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BalansSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
