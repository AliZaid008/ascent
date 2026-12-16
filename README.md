# Ascent

A browser game about climbing a ladder of minds. You start as a small reef fish and work your way up through
lizard, monkey, dolphin and machine until you reach the last rung. Every form plays differently and leaves you
one ability that you'll need again at the end.

Runs straight in the browser with three.js. No build step, no install.

## Play

Open `index.html` through any static server (opening the file directly won't load the modules):

```
python3 -m http.server 8000
```

then go to `http://localhost:8000`.

**Controls:** mouse to steer (click the game to lock the pointer), W/S to swim, Space and C for up and down,
Shift or E to dash, Esc to pause, R to restart after a fail.

If it stutters, open Settings and switch Quality to Low. Auto mode drops to Low by itself when the frame rate falls.

## The forms

| # | Form | Place | Signature move | Leaves you |
|---|------|-------|----------------|------------|
| 01 | Fish | The Reef | Darting through a shark hunt | Dash |
| 02 | Lizard | The Dunes | Climbing and hiding in plain sight | Camouflage |
| 03 | Monkey | The Canopy | Swinging and using tools | Tools |
| 04 | Dolphin | The Deep | Finding the way by echo | Echo |
| 05 | Robot | The Foundry | Hacking and logic | Logic |
| 06 | Human | The City | Working with others | Understanding |

More forms are being added between these.

## Layout

```
index.html        menus, HUD, overlays
css/style.css     all of the UI styling
src/main.js       screens, flow between levels, saving
src/ladder.js     the list of forms
src/core/         renderer, post effects, input, audio, assets, settings
src/world/        shared scenery: coral, water, light shafts, particles, the Spark
src/levels/       one file per form
vendor/three/     three.js r170 and the few addons it uses
assets/models/    creature models
```

## Credits

- Creature models by [Quaternius](https://quaternius.com), released under CC0.
- [three.js](https://threejs.org), MIT licence.
- Fonts from Google Fonts: Big Shoulders Display, Inter Tight, JetBrains Mono.

All sound and music is synthesised in the browser at runtime.
