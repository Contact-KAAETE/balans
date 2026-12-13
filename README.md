# Balans

Minimalistische 2.5D physics-puzzelgame (vast zijaanzicht). Houd de kern in balans op een instabiele as tegen wind, binnen een strikt budget.

- Puur statische site: `index.html`, `css/`, `js/`. Geen build-stap, geen server: werkt direct op GitHub Pages.
- Geen externe libraries. `js/sim.js`: balansmodel (Pilo op veervoet met gyroscoop, wind, voorwerpen per hand, armen met draaglast), ook headless in Node te draaien.
- `js/pilo.js`: Pilo en zijn voorwerpen, procedureel getekend (gezichtjes, waterpas, losse onderdelen).
- `js/game.js`: werkplaats-decor, neon-signalen (wind, balans in 15 stappen), tutorial, vier manieren van vallen, HUD.

## Lokaal spelen
Open `index.html` in de browser, of `npx serve .`

## Richting
Alle levels groeien uit tot één groot neon **mobiel**: elk gered object (boot, boom, vuurtoren, kraan) blijft hangen.
Spanning wordt later hoorbaar (balken als snaren). Later hoofdstuk: *jij bent de wind*.

## Level 1: Eerste balans (trailer/tutorial)
Begeleide uitleg: kern, wind, één keer expres laten ontploffen, tegenwicht hangen, halen. Daarna zoomt de camera uit naar het mobiel.
Falen: slow-motion, overbelaste kern, implosie met schokgolf, scherven en schermschok. Eén tik en je speelt opnieuw.
Kern staat rechts van de as, zachte bries van rechtsboven drukt op de rechtervleugel. Eén slot links.
Contragewicht S (20) is te licht, L (60) te zwaar, M (35) houdt de kern 12 s in balans.
