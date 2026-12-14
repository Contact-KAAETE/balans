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
      name: 'De zolder',
      habitat: 'zolder',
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
      habitat: 'woonkamer',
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
      wind: { mode: 'sweep', from: 'sweep', base: -20, amp: 60, period: 3.2, gust: 0.1, h: 60 },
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
    {
      id: 3,
      name: 'De hal',
      habitat: 'hal',
      element: 'tocht',
      budget: 70,
      duration: 20,
      failAngle: 24,
      greenAngle: 6,
      pilo: { mass: 3, comH: 55, gyroMax: 100, kp: 1000, kd: 420, ki: 500 },
      hands: [{ id: 'L', x: -49, y: -29, cap: 1.3 }, { id: 'R', x: 49, y: -29, cap: 1.3 }],
      // The front door on the right swings open now and then: hard blasts of draught, calm in between.
      wind: { mode: 'bursts', from: 'right', base: 25, amp: 150, period: 4.2, len: 1.6, gust: 0.25, h: 60 },
      items: [
        { id: 'umbrella', name: 'Paraplu', mass: 0.6, cost: 15 },
        { id: 'boots', name: 'Laarzen', mass: 1.1, cost: 25 },
        { id: 'parcel', name: 'Pakketje', mass: 1.5, cost: 35 },
      ],
      intro: { t: 'De hal', s: 'Af en toe zwaait de voordeur open: dan komt er een harde windstoot binnen. Daartussen is het stil. Houd Pilo overeind tijdens de stoten.' },
      reward: 55,
      stars: [0.5, 0.65],
    },
    {
      id: 4,
      name: 'De keuken',
      habitat: 'keuken',
      element: 'trillen',
      budget: 75,
      duration: 20,
      failAngle: 24,
      greenAngle: 6,
      pilo: { mass: 3, comH: 55, gyroMax: 100, kp: 1000, kd: 420, ki: 500 },
      hands: [{ id: 'L', x: -49, y: -29, cap: 1.3 }, { id: 'R', x: 49, y: -29, cap: 1.3 }],
      // Pans boil over and the old stove rattles: the counter shakes fast, and steam pushes from the left.
      wind: { mode: 'shake', from: 'left', base: 90, amp: 180, period: 0.8, gust: 0.5, h: 60 },
      items: [
        { id: 'egg', name: 'Ei', mass: 0.2, cost: 5 },
        { id: 'kettle', name: 'Fluitketel', mass: 0.9, cost: 20 },
        { id: 'pan', name: 'Koekenpan', mass: 1.2, cost: 30 },
        { id: 'flour', name: 'Zak meel', mass: 1.7, cost: 40 },
      ],
      intro: { t: 'De keuken', s: 'Het fornuis rammelt en het aanrecht trilt. De stoom duwt van links. Zware spullen dempen het trillen, maar pas op zijn armen.' },
      reward: 65,
      stars: [0.45, 0.6],
    },
    {
      id: 5,
      name: 'De kelder',
      habitat: 'kelder',
      element: 'water',
      budget: 70,
      duration: 22,
      failAngle: 24,
      greenAngle: 6,
      pilo: { mass: 3, comH: 55, gyroMax: 100, kp: 1000, kd: 420, ki: 500 },
      hands: [{ id: 'L', x: -49, y: -29, cap: 1.3 }, { id: 'R', x: 49, y: -29, cap: 1.3 }],
      // A leaking pipe drips into the bucket: whoever holds it gets heavier every second. The boiler blows from the left.
      wind: { from: 'left', base: 90, gust: 0.6, h: 60 },
      items: [
        { id: 'bucket', name: 'Emmer (lekt vol)', mass: 0.7, cost: 10, fill: 0.04, maxMass: 1.6 },
        { id: 'bottle', name: 'Fles', mass: 0.5, cost: 10 },
        { id: 'barrel', name: 'Vaatje', mass: 1.2, cost: 30 },
        { id: 'coal', name: 'Kolenschep', mass: 0.8, cost: 20 },
      ],
      intro: { t: 'De kelder', s: 'Er lekt water uit een buis. De emmer vangt het op en wordt elke seconde zwaarder. Kies goed welke hand hem draagt.' },
      reward: 75,
      stars: [0.45, 0.6],
    },
    {
      id: 6,
      name: 'De verborgen tuin',
      habitat: 'tuin',
      element: 'regen',
      budget: 80,
      duration: 22,
      failAngle: 24,
      greenAngle: 6,
      pilo: { mass: 3, comH: 55, gyroMax: 100, kp: 1000, kd: 420, ki: 500 },
      hands: [{ id: 'L', x: -49, y: -29, cap: 1.3 }, { id: 'R', x: 49, y: -29, cap: 1.3 }],
      // A rain shower: the wind keeps flipping side without warning, and the watering can fills with rain.
      wind: { mode: 'switch', base: 85, gust: 0.4, h: 60, seq: [2.6, 3.4, 1.9, 3.8, 2.2, 2.9, 1.6, 3.1, 2.4, 3.0] },
      items: [
        { id: 'can', name: 'Gieter (vult met regen)', mass: 0.3, cost: 10, fill: 0.04, maxMass: 1.2 },
        { id: 'pot', name: 'Bloempot', mass: 0.8, cost: 20 },
        { id: 'birdhouse', name: 'Vogelhuisje', mass: 1.0, cost: 25 },
        { id: 'lantern', name: 'Tuinlantaarn', mass: 1.4, cost: 35 },
      ],
      intro: { t: 'De verborgen tuin', s: 'Het regent. De wind springt zonder waarschuwing van kant, en de gieter loopt vol met regen. Houd beide kanten in balans.' },
      reward: 90,
      stars: [0.4, 0.55],
    },
    {
      id: 7,
      name: 'De straat',
      habitat: 'straat',
      element: 'storm',
      budget: 90,
      duration: 25,
      failAngle: 24,
      greenAngle: 6,
      pilo: { mass: 3, comH: 55, gyroMax: 100, kp: 1000, kd: 420, ki: 500 },
      hands: [{ id: 'L', x: -49, y: -29, cap: 1.3 }, { id: 'R', x: 49, y: -29, cap: 1.3 }],
      // Storm: wind sweeps back and forth with hard gusts on top, and the mailbag soaks up rain.
      wind: { mode: 'storm', base: 0, amp: 85, period: 4.6, gust: 0.3, burst: 70, burstPeriod: 5.3, len: 1.2, h: 60 },
      items: [
        { id: 'mailbag', name: 'Postzak (wordt nat)', mass: 0.4, cost: 15, fill: 0.03, maxMass: 1.1 },
        { id: 'sign', name: 'Straatbordje', mass: 0.7, cost: 20 },
        { id: 'toolbox', name: 'Gereedschap', mass: 1.1, cost: 30 },
        { id: 'tyre', name: 'Reservewiel', mass: 1.5, cost: 40 },
      ],
      intro: { t: 'De straat', s: 'Storm! De wind zwiept heen en weer, met harde stoten ertussen, en de postzak wordt steeds natter. Je laatste en zwaarste kamer.' },
      reward: 120,
      stars: [0.35, 0.5],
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
    const g = 1 + gust * gustProfile(t);
    const burst = (period, len) => { const ph = t % period; if (ph > len) return 0; return Math.sin(Math.PI * ph / len) ** 2; };
    if (w.mode === 'bursts') return mul * ramp * (w.from === 'right' ? -1 : 1) * (w.base + w.amp * burst(w.period, w.len)) * g;
    if (w.mode === 'shake') return mul * ramp * ((w.from === 'right' ? -1 : 1) * w.base + w.amp * Math.sin(t * 2 * Math.PI / w.period)) * g;
    if (w.mode === 'switch') {
      let acc = 0, i = 0, side = 1;
      while (acc + w.seq[i % w.seq.length] < t) { acc += w.seq[i % w.seq.length]; i++; side = -side; }
      const into = t - acc, prev = -side, k = Math.min(1, into / 0.5);
      return mul * ramp * w.base * (prev + (side - prev) * k) * g;
    }
    if (w.mode === 'storm') {
      const sw = w.amp * Math.sin(t * 2 * Math.PI / w.period);
      return mul * ramp * (sw + Math.sign(sw || 1) * w.burst * burst(w.burstPeriod, w.len)) * g;
    }
    if (w.mode === 'sweep') return mul * ramp * (w.base + w.amp * Math.sin(t * 2 * Math.PI / w.period)) * (1 + gust * gustProfile(t));
    const s = w.from === 'right' ? -1 : 1;
    return mul * s * w.base * ramp * (1 + gust * gustProfile(t));
  }

  // Play style (Martin, 2026-12-13): the player balances Pilo by holding left or right, which slides his
  // counterweight. Items are handed to him during the attempt; the player taps the hand that takes them.
  // If nobody chooses in time he grabs it with the hand on the side he is leaning to.
  const CONTROL = { ctrlMax: 190, assist: 0.45, offerTime: 2.1, capMul: 1.6, slew: 9, damp: 140, tip: 1.9, comboStep: 3, comboMax: 5, comboRate: 0.6 };
  // Difficulty per room (Martin, 2026-12-14: more tension, he should tip faster). 0 = attic, 1 = street.
  // Surprise gusts come with a short warning (warn seconds) so the player can brace.
  const HARD = [0.1, 0.22, 0.36, 0.52, 0.66, 0.82, 1];
  function gustPlan(level, seed) {
    const H = level.endless ? (t => Math.min(1.6, t / 100)) : (() => HARD[Math.min(HARD.length - 1, level.id - 1)] ?? 0.5);
    let r = seed >>> 0 || 1; const rnd = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 4294967296);
    const out = []; let t = (level.endless ? 7 : 3) + rnd() * 2;
    const end = level.endless ? 900 : level.duration - 1;
    while (t < end) {
      const h = H(t), gap = 5.2 - 2.6 * h;
      out.push({ t, dir: rnd() < 0.5 ? -1 : 1, power: 60 + 70 * h + rnd() * 30, len: 0.7 + rnd() * 0.5, warn: 0.9 - 0.3 * h });
      t += gap * (0.75 + rnd() * 0.6);
    }
    return out;
  }
  // Endless mode (Martin, 2026-12-14): it keeps getting harder; the score is how long Pilo stays up.
  const ENDLESS = {
    id: 99, endless: true, name: 'Eindeloos', habitat: 'zolder', budget: 0, duration: Infinity, failAngle: 24, greenAngle: 6,
    pilo: { mass: 3, comH: 55, gyroMax: 100, kp: 1000, kd: 420, ki: 500 },
    hands: [{ id: 'L', x: -49, y: -29, cap: 1.3 }, { id: 'R', x: 49, y: -29, cap: 1.3 }],
    wind: { mode: 'switch', base: 55, gust: 0.5, h: 60, seq: [4.2, 3.1, 5.0, 2.6, 3.8, 2.2, 4.4, 1.9, 3.3, 2.8] },
    items: [], reward: 0, stars: [0.5, 0.7], intro: true,
  };
  function dropsFor(level, seed) {
    if (level.drops) return level.drops;
    if (level.endless) {
      let r = (seed >>> 0) || 7; const rnd = () => ((r = (r * 1103515245 + 12345) >>> 0) / 4294967296);
      const out = []; let t = 3;
      while (t < 900) { out.push({ t, item: level.items[Math.floor(rnd() * level.items.length)].id }); t += 5.5 + rnd() * 2; }
      return out;
    }
    const n = level.items.length, d = level.duration;
    return level.items.map((it, i) => ({ t: n > 1 ? 2.5 + i * (d - 6) / (n - 1) : 3, item: it.id }));
  }
  function give(sim, hand) {
    const o = sim.offer; if (!o || sim.state !== 'running') return false;
    let a = sim.arms[hand];
    if (!a || a.broken) a = Object.values(sim.arms).find(x => !x.broken);
    if (!a) { sim.offer = null; return false; }
    const it = { ...o.item };
    if (a.item && sim.level.endless) { /* endless: the new thing replaces what he held */ }
    else if (a.item) { it.mass += a.item.mass; it.stack = (a.item.stack || 1) + 1; it.fill = it.fill || a.item.fill; it.maxMass = Math.max(it.maxMass || 0, a.item.maxMass || 0) + (it.fill ? it.mass : 0); }
    a.item = it; a.over = 0;
    sim.events.push({ t: sim.t, type: 'give', hand: a.id, item: o.item, auto: !!o.auto });
    sim.offer = null;
    return a.id;
  }

  function createSim(baseLevel, placements, upgrades) {
    const level = applyUpgrades(baseLevel, upgrades);
    const live = !placements || level.mode !== 'classic';
    const held = {};
    for (const p of placements || []) { const it = level.items.find(i => i.id === p.item); held[p.hand] = it ? { ...it } : null; }
    const arms = {};
    for (const h of level.hands) arms[h.id] = { ...h, cap: live ? h.cap * CONTROL.capMul : h.cap, item: live ? null : held[h.id] || null, stress: 0, over: 0, broken: false };
    return {
      level, arms, theta: 0, omega: 0, integ: 0, gyro: 0, wind: 0, t: 0,
      state: 'running', cause: '', events: [], greenTime: 0, balance: 0, side: 0,
      live, input: 0, ctrl: 0, offer: null, queue: live ? dropsFor(level, level.seed ?? Math.floor(Math.random() * 1e9)).map(d => ({ ...d })) : [],
      combo: 1, comboT: 0, comboCoins: 0, comboLost: 0, bestCombo: 1,
      gusts: live ? gustPlan(level, level.seed ?? Math.floor(Math.random() * 1e9)) : [], warn: null, surprise: 0,
      hard: level.endless ? 0 : HARD[Math.min(HARD.length - 1, level.id - 1)] ?? 0.5,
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
    if (L.endless) sim.hard = Math.min(1.6, sim.t / 100);
    let W = sim.state === 'running' ? windTorque(L, sim.t) * Math.cos(sim.theta) * (L.endless ? 0.75 + sim.t / 60 : 1) : 0;
    // Surprise gusts: announced shortly before (sim.warn), then a hard shove.
    sim.warn = null; sim.surprise = 0;
    if (sim.live && sim.state === 'running') for (const g of sim.gusts) {
      const d = sim.t - g.t;
      if (d < 0 && d > -g.warn) sim.warn = { dir: g.dir, in: -d, of: g.warn };
      else if (d >= 0 && d < g.len) { const k = Math.sin(Math.PI * d / g.len); sim.surprise = g.dir * g.power * k * (L.windMul || 1) * (L.gustMul || 1); }
    }
    W += sim.surprise;
    sim.wind = W;
    let G = gravityTorque(sim);
    // Live play: the further he leans, the faster he goes (top-heavy feel).
    if (sim.live) G *= 1 + CONTROL.tip * (0.6 + 0.6 * sim.hard) * Math.min(1, Math.abs(sim.theta) / (L.failAngle * DEG));
    // Items handed over during the attempt.
    if (sim.live && sim.state === 'running') {
      if (!sim.offer && sim.queue.length && sim.t >= sim.queue[0].t) {
        const d = sim.queue.shift(), it = L.items.find(i => i.id === d.item);
        if (it) sim.offer = { item: it, at: sim.t, until: sim.t + CONTROL.offerTime };
      }
      if (sim.offer && sim.t >= sim.offer.until) { sim.offer.auto = true; give(sim, sim.theta >= 0 ? 'R' : 'L'); }
    }
    // Player: holding left/right slides the counterweight; it moves quickly but not instantly.
    const k = Math.min(1, CONTROL.slew * dt);
    sim.ctrl += ((sim.state === 'running' ? sim.input : 0) - sim.ctrl) * k;
    const C = sim.live ? sim.ctrl * CONTROL.ctrlMax * (L.ctrlMul || 1) : 0;
    // Gyroscope: PID that saturates. Anti-windup: integrate only while not saturated. In live play it only assists.
    const gMax = P.gyroMax * (sim.live ? CONTROL.assist : 1);
    let u = -(P.kp * sim.theta + P.kd * sim.omega + P.ki * sim.integ);
    const sat = Math.abs(u) > gMax;
    u = Math.max(-gMax, Math.min(gMax, u));
    if (!sat) sim.integ += sim.theta * dt;
    if (sim.state !== 'running') u = 0;
    sim.gyro = u;
    const acc = (G + W + u + C - ((P.damp || 30) + (sim.live ? CONTROL.damp : 0)) * sim.omega) / inertia(sim);
    sim.omega += acc * dt;
    sim.theta += sim.omega * dt;

    // Arms: load against capacity, a bit more when he is swaying. Buckets and cans fill up while he holds them.
    for (const a of Object.values(sim.arms)) {
      if (!a.item || a.broken) { a.stress = 0; continue; }
      if (a.item.fill && sim.state === 'running') a.item.mass = Math.min(a.item.maxMass, a.item.mass + a.item.fill * dt);
      const s = (a.item.mass / a.cap) * (0.85 + Math.min(0.4, Math.abs(sim.omega) * (L.swayStress || 0.6)));
      a.stress = a.stress * 0.9 + s * 0.1;
      if (a.stress > 1 && sim.state === 'running') {
        a.over += dt;
        if (a.over > 0.9) { a.broken = true; sim.events.push({ t: sim.t, type: 'arm', hand: a.id, item: a.item }); }
      } else a.over = Math.max(0, a.over - dt);
    }

    // Balance severity for the HUD: how hard the gyro works plus how far he leans.
    const deg = sim.theta / DEG;
    sim.balance = Math.min(1, Math.abs(u) / gMax * (sim.live ? 0.25 : 0.55) + Math.abs(deg) / L.failAngle * (sim.live ? 0.95 : 0.6));
    sim.side = Math.abs(deg) > 0.4 ? Math.sign(deg) : Math.sign(-u) || 0;

    if (sim.state === 'running') {
      if (Math.abs(deg) <= L.greenAngle) {
        sim.greenTime += dt;
        // Combo: every few seconds in the green raises the multiplier; coins trickle in at that rate.
        sim.comboT += dt;
        const c = Math.min(CONTROL.comboMax, 1 + Math.floor(sim.comboT / CONTROL.comboStep));
        if (c > sim.combo) sim.events.push({ t: sim.t, type: 'combo', n: c });
        sim.combo = c; sim.bestCombo = Math.max(sim.bestCombo, c);
        sim.comboCoins += dt * CONTROL.comboRate * c;
      } else if (sim.comboT > 0) {
        if (sim.combo > 1) { sim.comboLost = sim.t; sim.events.push({ t: sim.t, type: 'comboLost', n: sim.combo }); }
        sim.comboT = 0; sim.combo = 1;
      }
      if (Math.abs(deg) > L.failAngle) { sim.state = 'lost'; sim.cause = sim.events.some(e => e.type === 'arm') ? 'arm' : 'tip'; }
      else if (sim.t >= L.duration) sim.state = 'won';
    }
  }

  ENDLESS.items = (() => { const seen = {}, out = []; for (const L of LEVELS) for (const it of L.items) if (!seen[it.id] && !it.fill && it.mass <= 1.3) { seen[it.id] = 1; out.push(it); } return out; })();
  const api = { DEG, STEPS, SCALE, CONTROL, HARD, ENDLESS, gustPlan, give, dropsFor, step, LEVELS, PART_CATS, MAX_TIER, partOf, applyUpgrades, createSim, windTorque, gustProfile, colourStep };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BalansSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
