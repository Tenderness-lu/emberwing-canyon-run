# Emberwing — Canyon Run

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/Tenderness-lu/emberwing-canyon-run/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/Tenderness-lu/emberwing-canyon-run/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

An original browser flight game. Take off from a desert strip at golden hour,
thread eight glowing rings down a river canyon between red mesas, then bring
the little ember-winged plane home and land on the far runway.

## Play

Serve the `game/` folder with any static server, or from the repo root:

```sh
node serve.ts
# open http://localhost:8080
```

No network requests, no external assets: everything is drawn and synthesised
in code.

## Controls

- **Arrow keys / WASD** — pitch and roll (mouse steering also works: move to bank and climb)
- **Shift / Ctrl** (or **E / Q**) — throttle up / down
- **G** — landing gear · **F** — flaps · **B** — wheel brakes on the ground
- **C** — chase / cockpit camera · **P** — pause · **H** — help · **M** — mute
- **Enter** — start / restart

Watch the instruments: airspeed, altitude, heading, vertical speed and the
artificial horizon are all live. Fly too slowly and you stall; touch down too
hard, too fast, or with the gear up and the canyon keeps the plane.

## Hand-in

`node main.ts` copies `game/` and `screenshots/` to `/output`
(or `$MAKEFUN_OUTPUT_DIR`) and writes `dossier.json` with the vendored
make.fun library in `vendor/`.

MIT licensed. Built for the make.fun flight-game bounty.
