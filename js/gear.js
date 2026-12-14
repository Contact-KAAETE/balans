// Pilo's ride gear: wheels (each good on its own kind of ground) and hats (each with a small perk).
// Martin's drawings live in img/gear/. Effects are multipliers read by js/ride.js.
(function (root) {
  'use strict';
  // bump = loose planks, wobble = uneven floor, oil = oil spots, water = puddles, metal = bonus on metal plates (magnet)
  const WHEELS = [
    { id: 'wood',   price: 0,   fx: {} },
    { id: 'cross',  price: 60,  fx: { bump: 0.5, wobble: 0.85 } },
    { id: 'spring', price: 90,  fx: { bump: 0.4, assist: 1.12 } },
    { id: 'grip',   price: 120, fx: { oil: 0, water: 0.5, recoil: 0.75 } },
    { id: 'spike',  price: 140, fx: { oil: 0.25, water: 0.7, bump: 0.85 } },
    { id: 'cork',   price: 160, fx: { water: 0, wobble: 0.9 } },
    { id: 'magnet', price: 200, fx: { metal: 1 } },
    { id: 'track',  price: 280, fx: { bump: 0.3, wobble: 0.6, oil: 0.7, water: 0.8, speed: 0.92 } },
  ];
  const HATS = [
    { id: 'aviator', price: 80,  fx: { flyers: 0.8 } },
    { id: 'monocle', price: 120, fx: { bullet: 1.3, drop: 0.6 } },
    { id: 'hunter',  price: 150, fx: { coins: 1.25 } },
    { id: 'helmet',  price: 200, fx: { clingMass: 0.75 } },
    { id: 'pirate',  price: 250, fx: { finish: 2 } },
    { id: 'crown',   price: 600, fx: { coins: 1.5 } },
  ];
  // where each hat sits on the head (Pilo drawing units, head centre = origin): width and how low the brim comes
  const HAT_FIT = { aviator: { w: 66, y: 14 }, monocle: { w: 70, y: 10 }, hunter: { w: 70, y: -12 }, helmet: { w: 64, y: 4 }, pirate: { w: 76, y: -12 }, crown: { w: 52, y: -16 } };
  const imgs = {};
  const img = name => {
    if (!imgs[name]) { const im = new Image(); im.src = `img/gear/${name}.webp`; imgs[name] = im; }
    const im = imgs[name]; return im.complete && im.naturalWidth > 0 ? im : null;
  };
  const wheel = id => WHEELS.find(w => w.id === id) || WHEELS[0];
  const hat = id => HATS.find(h => h.id === id) || null;
  // combined effect of the equipped wheel and hat
  function effects(g) {
    g = g || {}; const out = { bump: 1, wobble: 1, oil: 1, water: 1, metal: 0, recoil: 1, assist: 1, speed: 1, flyers: 1, bullet: 1, drop: 1, coins: 1, clingMass: 1, finish: 1 };
    for (const src of [wheel(g.wheel), hat(g.hat)]) if (src) Object.assign(out, src.fx);
    return out;
  }
  // Draw the equipped wheel and hat over Pilo. Same coordinates as Pilo.draw (origin = his drawing origin).
  // Pilo's wheel centre is at (0, 26), radius 11; his head centre at (0, -62 + bob).
  function draw(c, g, o) {
    g = g || {}; o = o || {};
    const wid = g.wheel || 'wood', wim = img('wheel-' + wid);
    if (wim) {
      c.save(); c.translate(0, 26);
      if (wid === 'track') { const w = 58, h = w * wim.naturalHeight / wim.naturalWidth; c.drawImage(wim, -w / 2, 11 - h, w, h); }
      else { c.rotate(o.spin || 0); c.drawImage(wim, -13, -13, 26, 26); }
      c.restore();
    }
    const h = hat(g.hat), him = h && img('hat-' + h.id);
    if (him) {
      const fit = HAT_FIT[h.id], w = fit.w, hh = w * him.naturalHeight / him.naturalWidth;
      c.save(); c.translate(0, -62 + (o.bob || 0)); c.drawImage(him, -w / 2, fit.y - hh, w, hh); c.restore();
    }
  }
  // preload so the first frame already shows them
  function preload() { WHEELS.forEach(w => img('wheel-' + w.id)); HATS.forEach(h => img('hat-' + h.id)); }
  root.Gear = { WHEELS, HATS, wheel, hat, effects, draw, preload, img };
})(typeof window !== 'undefined' ? window : globalThis);
