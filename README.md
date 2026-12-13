# Balans

Minimalistische 2.5D physics-puzzelgame (vast zijaanzicht). Houd de kern in balans op een instabiele as tegen wind, binnen een strikt budget.

- Puur statische site: `index.html`, `css/`, `js/`. Geen build-stap, geen server: werkt direct op GitHub Pages.
- Physics: [Matter.js](https://github.com/liabru/matter-js) 0.20.0 (MIT), meegeleverd in `js/vendor/`.
- `js/sim.js`: levels, physics, wind en spanningsmodel (ook headless te draaien in Node voor balans-tuning).
- `js/game.js`: tekenen (canvas), HUD, slepen/tikken, mobiel liggend en staand.

## Lokaal spelen
Open `index.html` in de browser, of `npx serve .`

## Level 1: Eerste balans
Kern staat rechts van de as, zachte bries van rechtsboven drukt op de rechtervleugel. Eén slot links.
Contragewicht S (20) is te licht, L (60) te zwaar, M (35) houdt de kern 12 s in balans.
