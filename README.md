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

**Controls:** mouse to look and steer (click the game to lock the pointer), Esc to pause, R to restart after a fail.
Each form has its own keys, shown on the card before it starts and in the pause menu.

If it stutters, open Settings and switch Quality to Low. Auto mode drops to Low by itself when the frame rate falls.

## The forms

| # | Form | Place | Signature move | Leaves you | |
|---|------|-------|----------------|------------|---|
| 01 | Fish | The Reef | Darting through a shark hunt | Dash | playable |
| 02 | Ant | The Colony | Laying a scent trail the others follow | Trail | playable |
| 03 | Frog | The Marsh | Leaping | Leap | playable |
| 04 | Lizard | The Dunes | Climbing and hiding in plain sight | Camouflage | playable |
| 05 | Armadillo | The Scrub | Digging and rolling up | Shell | playable |
| 06 | Sea turtle | The Beach | Sensing the magnetic field | Bearing | playable |
| 07 | Owl | The Night Wood | Silent flight | Hearing | playable |
| 08 | Rat | The Granary | Remembering the way | Memory | playable |
| 09 | Otter | The River | Diving with the family | Family | playable |
| 10 | Monkey | The Canopy | Swinging and using tools | Tools | playable |
| 11 | Jaguar | The Flooded Forest | Stalking | Patience | playable |
| 12 | Bush dog | The Pack | Calling the pack | Pack | playable |
| 13 | Macaw | The Cliffs | Calls the whole flock understands | Voice | playable |
| 14 | Dolphin | The Deep | Finding the way by echo | Echo | playable |
| 15 | Robot | The Foundry | Hacking and logic | Logic | playable |
| 16 | Human | The City | Working with others | Understanding | playable |

All sixteen forms are playable. Finishing a form opens the next one.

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

- Sea creatures, the three mechs, the people in the drawing office and everyone in the city are by [Quaternius](https://quaternius.com)
  (Ultimate Sea Creatures, Animated Mech Pack, Modular Men and Women), all CC0.
- Leafcutter ant, lizard, capuchin, tamarin, the tree frog and its neighbours, the tiger heron, the catfish, the water snake, the dragonflies, the three-banded armadillo, the maned wolf, the green turtle, the royal tern, the ghost crab, the spectacled owl, the white-winged cotinga (the crows in the wood), the hoary fox, the field mouse (also the rat you play in the granary), the giant otter, three river fish (piracanjuba, pirapitinga and acará) and a second lizard that stands in, darkened and stretched, for the black caiman and the spectacled caiman, the jaguar, the marsh deer, the white-lipped peccary, the lowland tapir, the howler monkey, the bush dog, the preá (the cavies of the bush dog level), the puma, Lear's macaw, the golden parakeet, the grey hawk and the rock cavy (mocó) from the [Threatened Brazilian Fauna Low Poly Kit](https://github.com/kayquer/kit-fauna-ameacada-lowpoly)
  by kayquer, CC0. They ship unrigged; `src/core/rig.js` builds a skeleton for them when the level loads.
- [three.js](https://threejs.org), MIT licence.
- The city's walls, shutters, signs and palms, the colony's soil, leaves and bark, the marsh's water, lily pads and willow, the beach's surf, sargassum and jellyfish, the wood's oaks, spruces, snow, night sky and the owl's wings, the granary's planks, sacks, hay, traps and grain, and the river's black water, logs, water lettuce, gill net and den, are painted or modelled in code when the level loads; there are no texture files.
- Fonts from Google Fonts: Big Shoulders Display, Inter Tight, JetBrains Mono.

All sound and music is synthesised in the browser at runtime.
