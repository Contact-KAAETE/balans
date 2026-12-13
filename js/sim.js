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

  // Pilo's parts: 6 categories x 4 tiers (eenvoudig, middenklasse, geavanceerd, zeer exclusief).
  // Counterweight, arm, joint and foot values come from Martin's parts JSON. Aero and core are placeholders
  // until he sends them. Pilo starts with tier 1 of everything; tiers 2-4 are bought with balance coins.
  // Coin price per tier: Martin's cost x a steep curve, so exclusive parts are something to play for.
  const PRICE_CURVE = [0, 1.2, 2.4, 5];
  const P4 = (cat, rows) => rows.map(([id, name, mass, maxStress, damping, flexibility, cost], tier) => ({ id, category: cat, tier, name, mass, maxStress, damping, flexibility, cost, price: Math.round(cost * PRICE_CURVE[tier] / 5) * 5 }));
  const PART_CATS = [
    { id: 'counterweight', name: 'Contragewicht', desc: 'Vangt windvlagen op', parts: P4('counterweight', [
      ['cw_wood_block', 'Houten balansbol', 4.0, 35, 0.15, 0.05, 10],
      ['cw_iron_disc', 'Gietijzeren schijf', 7.5, 90, 0.35, 0.05, 25],
      ['cw_tungsten_damper', 'Tungsten traagheidsdemper', 11.0, 180, 0.72, 0.10, 55],
      ['cw_gold_mag', '24k gouden magneetpendel', 14.0, 320, 0.94, 0.15, 110]]) },
    { id: 'arm', name: 'Armen', desc: 'Hoeveel elke arm kan tillen', parts: P4('arm', [
      ['arm_timber', 'Houten tak-arm', 1.4, 40, 0.20, 0.25, 8],
      ['arm_brass_tele', 'Telescopische messing arm', 2.2, 110, 0.40, 0.20, 22],
      ['arm_carbon_torsion', 'Carbon torsie-arm', 1.1, 220, 0.75, 0.18, 50],
      ['arm_platinum_laser', 'Gouden laser-arm', 1.6, 360, 0.92, 0.12, 100]]) },
    { id: 'joint', name: 'Scharnieren & veren', desc: 'Minder zwiepen', parts: P4('joint', [
      ['joint_peg_rope', 'Houten pen & touw', 0.5, 30, 0.25, 0.70, 6],
      ['joint_hydraulic', 'Hydraulische demper', 1.8, 105, 0.65, 0.45, 24],
      ['joint_mag_spring', 'Magnetische veerlagering', 1.3, 210, 0.85, 0.55, 52],
      ['joint_gyro_gem', 'Gyroscopische robijn-kardan', 1.5, 350, 0.97, 0.40, 115]]) },
    { id: 'foot', name: 'Voet', desc: 'Grip: hij mag verder kantelen', parts: P4('foot', [
      ['foot_wood_wheel', 'Houten rolvoet', 1.8, 45, 0.15, 0.15, 10],
      ['foot_rubber_spring', 'Geveerde gripvoet', 2.6, 120, 0.55, 0.35, 26],
      ['foot_auto_level', 'Zelfnivellerende pneumatische voet', 3.0, 230, 0.82, 0.30, 58],
      ['foot_mag_ring', 'Zwevende gouden magneetring', 2.1, 380, 0.96, 0.50, 130]]) },
    { id: 'aero', name: 'Aerodynamica & sensoren', desc: 'Minder last van wind', parts: P4('aero', [
      ['aero_wood_vane', 'Houten windvaan', 0.3, 30, 0.10, 0.50, 8],
      ['aero_spoilers', 'Messing windmeter & contra-rotor', 0.6, 90, 0.35, 0.40, 24],
      ['aero_lamellae', 'Aero-deflectorvleugels', 0.8, 200, 0.60, 0.35, 54],
      ['aero_vector', 'Holografische waterpas', 0.7, 340, 0.85, 0.30, 120]]) },
    { id: 'core', name: 'Romp & hulp-gyro', desc: 'Sterkere gyroscoop', parts: P4('core', [
      ['core_spirit', 'Pendelstaart', 0.6, 30, 0.10, 0.10, 8],
      ['core_strain', 'Vliegwiel-gyromodule', 0.9, 100, 0.35, 0.10, 26],
      ['core_predict', 'Vloeistof-ballastreservoir', 1.0, 210, 0.65, 0.10, 56],
      ['core_quantum', 'Kwantumkern-stabilisator', 0.8, 360, 0.90, 0.10, 125]]) },
  ];
  const MAX_TIER = 3;
  const partOf = (cat, up) => PART_CATS.find(c => c.id === cat).parts[Math.max(0, Math.min(MAX_TIER, (up || {})[cat] || 0))];

  // Turn the chosen parts into physics. At tier 1 of everything the level plays exactly as designed.
  function applyUpgrades(level, up) {
    up = up || {};
    const cw = partOf('counterweight', up), arm = partOf('arm', up), jt = partOf('joint', up),
      ft = partOf('foot', up), ae = partOf('aero', up), co = partOf('core', up);
    const P = { ...level.pilo };
    const base = k => PART_CATS.find(c => c.id === k).parts[0];
    P.kd *= 1 + 0.9 * (jt.damping - base('joint').damping);                   // joints: less swinging
    P.gyroMax *= 1 + 0.55 * (co.damping - base('core').damping);              // core: stronger gyro
    P.extraI = (cw.mass - base('counterweight').mass) * 250;                  // counterweight: slower, steadier
    P.damp = 30 + 90 * (ft.damping - base('foot').damping);                   // foot: soaks up motion
    const gustMul = 1 - 0.55 * (cw.damping - base('counterweight').damping);  // counterweight: catches gusts
    const windMul = 1 - 0.3 * (ae.damping - base('aero').damping);            // aero: less wind
    const capMul = Math.pow(arm.maxStress / base('arm').maxStress, 0.35);     // arms: how much they lift
    const failAngle = level.failAngle + 6 * (ft.damping - base('foot').damping) / 0.81; // foot grip
    const swayStress = 0.6 * (1 - 0.6 * (arm.damping - base('arm').damping));
    const hands = level.hands.map(h => ({ ...h, cap: h.cap * capMul }));
    const coinMul = co.tier === MAX_TIER ? 1.25 : 1;
    return { ...level, pilo: P, hands, windMul, gustMul, failAngle, swayStress, coinMul };
  }

  function gustProfile(t) {
    return 0.55 * Math.sin(t * 0.9) + 0.3 * Math.sin(t * 2.3 + 1.7) + 0.15 * Math.sin(t * 5.1 + 0.4);
  }
  function windTorque(level, t) {
    const w = level.wind, ramp = Math.min(1, t / 2), mul = level.windMul || 1;
    const gust = w.gust * (level.gustMul || 1);
    if (w.mode === 'sweep') return mul * ramp * (w.base + w.amp * Math.sin(t * 2 * Math.PI / w.period)) * (1 + gust * gustProfile(t));
    const s = w.from === 'right' ? -1 : 1;
    return mul * s * w.base * ramp * (1 + gust * gustProfile(t));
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
    let I = P.mass * P.comH * P.comH + (P.extraI || 0);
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
    const acc = (G + W + u - (P.damp || 30) * sim.omega) / inertia(sim);
    sim.omega += acc * dt;
    sim.theta += sim.omega * dt;

    // Arms: load against capacity, a bit more when he is swaying.
    for (const a of Object.values(sim.arms)) {
      if (!a.item || a.broken) { a.stress = 0; continue; }
      const s = (a.item.mass / a.cap) * (0.85 + Math.min(0.4, Math.abs(sim.omega) * (L.swayStress || 0.6)));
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

  const api = { DEG, STEPS, SCALE, step, LEVELS, PART_CATS, MAX_TIER, partOf, applyUpgrades, createSim, windTorque, gustProfile, colourStep };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BalansSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
