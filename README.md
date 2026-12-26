# Bench to Ballon d'Or

A football game for one or two people. You start with fourteen of the unluckiest players ever to sit
on a bench. Win matches to earn coins, buy packs, and collect 56 legends. Every card carries the
player's real career record.

## Play

```bash
npm install
npm run dev
```

Then open http://127.0.0.1:8020.

## Controls

| | One player | Two players: player 1 | Two players: player 2 |
|---|---|---|---|
| Run | W A S D or the arrow keys | W A S D | Arrow keys |
| Sprint | Shift | Left Shift | Right Shift |
| Pass / switch player | J | F | K |
| Shoot (hold for power) / tackle | K or Space | G or Space | L or Enter |
| Lob or cross / slide tackle | L | H | ; |
| Through ball / bring the keeper out | I | T | O |

Esc pauses, and so does clicking away to another window. M turns the sound on and off. Controllers
and touch screens work too.

A match is two halves. If it is level at full time, the next goal wins: there are two and a half
minutes to find it, and if nobody does the match is a draw. A win pays 125 coins, a draw 40 and a
loss 10. A two-player friendly changes nothing in your save.

Two yellow cards are a red. A side needs seven players to carry on, so the fifth red card for one
side ends the match there and gives it to the other side, whatever the score.

## Check it

```bash
npm run check
npm test
npm run build
```

`MATCH_3D_BUILD_SPEC.md` describes how the match is built and what it promises. `CREDITS.md` lists
where the career records and libraries come from.
