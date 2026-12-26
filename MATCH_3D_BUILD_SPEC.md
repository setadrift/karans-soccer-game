# 3D Match Build Spec

2026-12-25. Replaces the 2D match with a 3D one that looks and plays like an early FIFA, and stops the lag.
Cards, packs, coins, drafts and the existing save are kept.

## What is wrong today

Measured on the MacBook this is played on (M4, 120 Hz screen):

| Problem | Cause |
| --- | --- |
| Looks laggy | The screen redraws 120 times a second but players only move on every second redraw (360 of 720 frames were stale). Nothing smooths between steps. |
| Feels wrong | Players hit full speed instantly, the ball only sits to the left or right of them, and it never leaves the ground. |
| Teammates are useless | You control one player all match. A teammate who gets the ball just holds it. |
| Ball sometimes cannot be touched | Ball and players collide in a 2D physics engine that fights the possession rules. |
| No edge to the pitch | You can run off it and keep going. |

## What gets built

1. **Match engine.** Full-size pitch, momentum, sprinting and stamina. The ball has height, spin, bounce and curl. Dribbling is real touches in any direction, not a ball glued to a foot.
2. **Playing like FIFA.** Pass, through ball, lob and cross, chargeable shots, headers, standing and slide tackles, keeper dives. You always control the player on the ball, and switch when defending.
3. **Teams that play.** Both sides hold a 4-3-3, make runs, press, mark and cover. Ratings on the cards change speed, passing, shooting, dribbling and defending. The rival gets harder with wins, as today.
4. **Rules.** Two halves, throw-ins, corners, goal kicks, offside (can be switched off), fouls, free kicks, penalties and cards. Level at full time means next goal wins, for up to two and a half minutes. If nobody scores in that time the match is a draw (40 coins, no win or loss). A side that has five players sent off cannot carry on and loses the match, as in the real game.
5. **3D look.** Stadium, moving crowd, floodlights, shadows, TV camera, goal nets, replays and celebrations. Animated players with the skin tone, hair and beard from their card, and their name and number on the shirt.
6. **Two players.** A friendly for two on one keyboard, or with controllers. It does not touch coins or wins.
7. **Real career stats.** Every one of the 70 cards shows the player's real record: clubs and years, league games and goals, caps and international goals, trophies and individual awards. Taken from Wikipedia on 2026-12-25 and credited in the game. Numbers the source does not have are shown as unknown, not as zero.

The 2D engines and their libraries are removed. They stay in git history.

## Controls

| | With the ball | Without the ball |
| --- | --- | --- |
| WASD or arrows | Run | Run |
| Shift | Sprint | Sprint |
| J | Pass | Switch player, hold to press |
| K or Space | Shoot, hold for power | Tackle |
| L | Lob or cross | Slide tackle |
| I | Through ball | Bring keeper out |

Controllers and touch screens work too. `Esc` pauses.

## Done when

| Check | Target |
| --- | --- |
| Smooth in play | 95% of frames within 10 ms on the M4 at full screen, no freeze over 50 ms in open play |
| No stale frames | A running player moves on every redraw |
| Responsive | Player reacts within 2 frames of a key press. Pass leaves the foot within 150 ms |
| Ball always playable | 500 random run-ups to a loose ball, 500 touches |
| Matches finish properly | 200 simulated matches with no stuck ball or invalid state |
| Plays like soccer | Simulated matches average 1 to 6 goals and 65 to 90% pass completion |
| Stats are real | All 70 players have a record, club rows add up to the totals, Ballon d'Or counts match the award's own winners list |
| Save is safe | Old saves load. Win still pays 125 coins, loss 10. Pack tests pass |
| Runs elsewhere | Lowers its own resolution when a machine cannot keep up |

## Not in this build

- Photo-real faces on the 3D players. Card photos stay on the cards and the match display.
- Official kits, club badges, sponsors or FIFA branding.
- Online play, commentary, substitutions, leagues.
