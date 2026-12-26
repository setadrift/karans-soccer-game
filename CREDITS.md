# Credits

## Career records

The career records in `src/careers.js` (clubs and years, league games and goals, games and goals for
country, trophies and awards) were read from the English Wikipedia on 25 December 2026. Each record
keeps the title of the article and the exact revision it was read from, and the career sheet in the
game links to that revision. Wikipedia's text is available under the
[Creative Commons Attribution-ShareAlike 4.0 licence](https://creativecommons.org/licenses/by-sa/4.0/).

## Player photos

The photos on the cards are loaded from the addresses listed in `src/data.js`. They are not stored in
this repository, and each one stays under its own terms.

## Code

- [three.js](https://threejs.org/) 0.188.0 (MIT licence) draws the match.
- [Vite](https://vite.dev/) builds the game.

Everything else in the match is made by the game's own code as it runs: the players, the stadium, the
crowd, the kits and the sound. The 3D players carry no official kits, badges or likenesses.
