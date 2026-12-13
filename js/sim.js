/* Balans — physics simulation (Matter.js). Shared by the game and the headless tuner. */
(function (root) {
  const M = root.Matter || (typeof require !== 'undefined' ? require('matter-js') : null);
  const { Engine, Bodies, Body, Composite, Constraint, Vector } = M;

  const DEG = Math.PI / 180;
  const BEAM_Y = 14; // beam centre hangs this far below the axis pin

  // Level definitions. Units: world pixels. Costs: budget credits.
  const LEVELS = [
    {
      id: 1,
      name: 'Eerste balans',
      budget: 100,
      duration: 12,          // seconds the core must survive after release
      failAngle: 18,         // degrees: beam scrapes the floor -> lost
      greenAngle: 5,         // degrees counted as "in balance" for the score
      beamHalf: 260,
      core: { x: 34, y: -64, r: 36 },
      wind: { from: 'right', base: 0.0014, gust: 0.6, angle: 35 },
      slots: [{ id: 'L1', x: -210, side: 'left' }],
      parts: [
        { id: 'S', label: 'Contragewicht', size: 'S', mass: 0.6, cost: 20, r: 13 },
        { id: 'M', label: 'Contragewicht', size: 'M', mass: 1.05, cost: 35, r: 17 },
        { id: 'L', label: 'Contragewicht', size: 'L', mass: 2.0, cost: 60, r: 21 },
      ],
    },
  ];

  function createSim(level, placements) {
    const engine = Engine.create({ enableSleeping: false });
    engine.gravity.y = 1;
    engine.positionIterations = 10;
    engine.velocityIterations = 8;
    engine.constraintIterations = 6;
    const world = engine.world;

    const groupStructure = Body.nextGroup(true); // parts of the rig never collide with each other

    // Floor (only for visuals/landing after failure).
    const floor = Bodies.rectangle(0, 250, 2000, 40, { isStatic: true, label: 'floor' });

    // Beam: pinned slightly above its centre, so the rig hangs a bit under the axis.
    const half = level.beamHalf;
    const beam = Bodies.rectangle(0, BEAM_Y, half * 2, 14, {
      label: 'beam', density: 0.0025, frictionAir: 0.012,
      collisionFilter: { group: groupStructure },
    });
    const pivot = Constraint.create({
      pointA: { x: 0, y: 0 }, bodyB: beam, pointB: { x: 0, y: -BEAM_Y }, length: 0, stiffness: 1,
      label: 'pivot',
    });

    // Core: a hexagon held by three struts (a small truss).
    const c = level.core;
    const core = Bodies.polygon(c.x, c.y, 6, c.r, {
      label: 'core', density: 0.0007, frictionAir: 0.01,
      collisionFilter: { group: groupStructure },
    });
    Body.setAngle(core, Math.PI / 6);

    const beamTop = -7; // local y of beam top edge
    const struts = [];
    function strut(ax, ay, bx, by, kind) {
      const k = Constraint.create({
        bodyA: core, pointA: { x: ax, y: ay },
        bodyB: beam, pointB: { x: bx, y: by },
        stiffness: 0.55, damping: 0.08, label: 'strut',
      });
      k.kind = kind || 'strut';
      k.strainMax = 3e-5; // strain that maps to full stress
      k.stress = 0; k.broken = false; k.over = 0;
      struts.push(k);
      return k;
    }
    // world -> local offsets (core rotated by 30deg; we pass offsets in world orientation at build time)
    strut(-c.r * 0.86, c.r * 0.5, c.x - 70, beamTop, 'leg');
    strut(c.r * 0.86, c.r * 0.5, c.x + 70, beamTop, 'leg');
    strut(0, c.r, c.x, beamTop, 'leg');
    strut(-c.r * 0.86, c.r * 0.5, c.x + 70, beamTop, 'brace');

    Composite.add(world, [floor, beam, core, pivot, ...struts]);

    // Counterweights hanging from their slot by a single hanger strut.
    const weights = [];
    for (const p of placements) {
      const slot = level.slots.find(s => s.id === p.slot);
      const part = level.parts.find(q => q.id === p.part);
      if (!slot || !part) continue;
      const hang = 60;
      const w = Bodies.polygon(slot.x, BEAM_Y + 7 + hang, 6, part.r, {
        label: 'weight', frictionAir: 0.02, collisionFilter: { group: groupStructure },
      });
      Body.setMass(w, part.mass);
      const hanger = Constraint.create({
        bodyA: w, pointA: { x: 0, y: -part.r * 0.8 }, bodyB: beam, pointB: { x: slot.x, y: 7 },
        stiffness: 0.7, damping: 0.1, label: 'hanger',
      });
      hanger.kind = 'hanger';
      hanger.strainMax = 3e-5;
      hanger.stress = 0; hanger.broken = false; hanger.over = 0;
      struts.push(hanger);
      weights.push({ body: w, part, slot, hanger });
      Composite.add(world, [w, hanger]);
    }

    const sim = {
      level, engine, world, beam, core, floor, pivot, struts, weights,
      t: 0, windForce: 0, windDir: windVector(level.wind),
      state: 'running', // running | won | lost
      lostReason: '', greenTime: 0, maxAngle: 0,
    };
    return sim;
  }

  function windVector(w) {
    const a = w.angle * DEG; // downward tilt
    const sx = w.from === 'right' ? -1 : 1;
    return { x: sx * Math.cos(a), y: Math.sin(a) };
  }

  // Smooth pseudo-random gust profile, deterministic in t.
  function gustProfile(t) {
    return 0.55 * Math.sin(t * 0.9) + 0.3 * Math.sin(t * 2.3 + 1.7) + 0.15 * Math.sin(t * 5.1 + 0.4);
  }

  function windStrength(level, t) {
    const w = level.wind;
    const ramp = Math.min(1, t / 1.5); // breeze builds up after release
    return w.base * ramp * (1 + w.gust * gustProfile(t));
  }

  function step(sim, dtMs) {
    const L = sim.level;
    const dt = dtMs / 1000;
    sim.t += dt;
    const F = windStrength(L, sim.t);
    sim.windForce = F;

    // Wind hits the windward half of the beam; the core shields the leeward half.
    const beam = sim.beam;
    const d = sim.windDir;
    const sign = L.wind.from === 'right' ? 1 : -1;
    for (const lx of [110, 170, 230]) {
      const p = Vector.add(beam.position, Vector.rotate({ x: sign * lx, y: 0 }, beam.angle));
      Body.applyForce(beam, p, { x: d.x * F / 3, y: d.y * F / 3 });
    }
    // A little side push on the core itself, mostly for feel.
    Body.applyForce(sim.core, sim.core.position, { x: d.x * F * 0.25, y: 0 });

    Engine.update(sim.engine, dtMs);

    // Stress per strut: measured strain plus the load shift that comes with tilt.
    const tilt = Math.min(1, Math.abs(sim.beam.angle / DEG) / L.failAngle);
    for (const k of sim.struts) {
      if (k.broken) continue;
      const a = Constraint.pointAWorld(k), b = Constraint.pointBWorld(k);
      const len = Vector.magnitude(Vector.sub(a, b));
      const strain = Math.abs(len - k.length) / k.length;
      const s = Math.min(1.5, 0.55 * strain / k.strainMax + 0.8 * Math.pow(tilt, 1.4));
      k.stress = k.stress * 0.85 + s * 0.15;
      if (k.stress > 1.15 && sim.state === 'running') {
        k.over += dt;
        if (k.over > 0.25) { breakStrut(sim, k); }
      } else k.over = Math.max(0, k.over - dt);
    }

    const ang = beamAngleDeg(sim);
    sim.maxAngle = Math.max(sim.maxAngle, Math.abs(ang));
    if (sim.state === 'running') {
      if (Math.abs(ang) <= L.greenAngle) sim.greenTime += dt;
      if (Math.abs(ang) > L.failAngle) { sim.state = 'lost'; sim.lostReason = 'tilt'; }
      else if (sim.struts.some(k => k.broken && k.kind !== 'brace')) { sim.state = 'lost'; sim.lostReason = 'strut'; }
      else if (sim.t >= L.duration) { sim.state = 'won'; }
    }
  }

  function breakStrut(sim, k) {
    k.broken = true;
    Composite.remove(sim.world, k);
  }

  function beamAngleDeg(sim) {
    return sim.beam.angle / DEG;
  }

  function stabilityPct(sim) {
    const a = Math.abs(beamAngleDeg(sim));
    return Math.max(0, Math.min(100, 100 - (a / sim.level.failAngle) * 100));
  }

  const api = { BEAM_Y, LEVELS, createSim, step, beamAngleDeg, stabilityPct, windStrength, gustProfile, DEG };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BalansSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
