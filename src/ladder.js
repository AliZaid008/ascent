// The order of the climb, simplest mind first. Forms without a loader show as "in the works".
const L = (path, cls) => () => import(path).then(m => m[cls]);

export const LADDER = [
  { id: 'fish', name: 'Fish', place: 'The Reef', move: 'Dash', gift: 'Dash', load: L('./levels/reef.js', 'Reef'),
    text: 'Hatch in a coral nursery, grow strong on plankton, slip past a hunting shark to save your brood, then ride the great current to the shallows.' },
  { id: 'ant', name: 'Ant', place: 'The Colony', move: 'Scent trail', gift: 'Trail', load: L('./levels/colony.js', 'Colony'),
    text: 'One ant is nothing, ten thousand are a mind. Cut leaves, lay the trail the others follow, and get the column home through a storm.' },
  { id: 'frog', name: 'Frog', place: 'The Marsh', move: 'Leap', gift: 'Leap', load: L('./levels/marsh.js', 'Marsh'),
    text: 'Born in water, grown on land. Leap lily to lily, catch flies mid-air and lead the chorus at dusk.' },
  { id: 'lizard', name: 'Lizard', place: 'The Dunes', move: 'Camouflage', gift: 'Camouflage', load: L('./levels/dunes.js', 'Dunes'),
    text: 'Out of the water and into the heat. Climb sun-baked rock, keep your body warm enough to move, and vanish against the stone when the hawk circles.' },
  { id: 'armadillo', name: 'Armadillo', place: 'The Scrub', move: 'Dig and roll', gift: 'Shell', load: L('./levels/scrub.js', 'Scrub'),
    text: 'Dig for grubs under dry scrub, tunnel out of a fire line and roll into a ball when something bigger comes sniffing.' },
  { id: 'turtle', name: 'Sea Turtle', place: 'The Beach', move: 'Sense the field', gift: 'Bearing', load: L('./levels/beach.js', 'Beach'),
    text: 'Hatch under the sand, run the beach to the surf before the gulls, then cross open ocean by feeling the earth itself.' },
  { id: 'owl', name: 'Owl', place: 'The Night Wood', move: 'Silent flight', gift: 'Hearing', load: L('./levels/wood.js', 'Wood'),
    text: 'Fly without a sound. Hunt by ear alone in the dark wood, and keep the nest fed through a long winter night.' },
  { id: 'rat', name: 'Rat', place: 'The Granary', move: 'Memory', gift: 'Memory', load: L('./levels/granary.js', 'Granary'),
    text: 'Learn the maze of the old granary, remember where the traps are, and outthink the farmer who keeps moving them.' },
  { id: 'otter', name: 'Otter', place: 'The River', move: 'Dive', gift: 'Family', load: L('./levels/river.js', 'River'),
    text: 'A giant otter in a family of eight. Fish the black river together, teach the pups, and drive a caiman off your den.' },
  { id: 'monkey', name: 'Monkey', place: 'The Canopy', move: 'Swing', gift: 'Tools', load: L('./levels/canopy.js', 'Canopy'),
    text: 'Swing through the rainforest roof with real momentum, crack nuts with stones and use sticks to reach what your hands cannot.' },
  { id: 'jaguar', name: 'Jaguar', place: 'The Flooded Forest', move: 'Stalk', gift: 'Patience', load: L('./levels/flooded.js', 'Flooded'),
    text: 'The forest floods for half the year. Swim, stalk from the shadows and wait for the one moment that counts.' },
  { id: 'dog', name: 'Bush Dog', place: 'The Pack', move: 'Pack call', gift: 'Pack', load: L('./levels/pack.js', 'Pack'),
    text: 'Hunt as one. Read your pack, call the plays, and share every kill with the pups back at the den.' },
  { id: 'parrot', name: 'Macaw', place: 'The Cliffs', move: 'Voice', gift: 'Voice', load: L('./levels/cliffs.js', 'Cliffs'),
    text: 'Fly with the flock, keep pace with your mate wing to wing, and learn the calls that keep everyone alive at the clay lick.' },
  { id: 'dolphin', name: 'Dolphin', place: 'The Deep', move: 'Echolocation', gift: 'Echo', load: L('./levels/deep.js', 'Deep'),
    text: 'Back to the sea with a bigger brain. Navigate black water by sound alone, guide your pod and watch your breath.' },
  { id: 'robot', name: 'Robot', place: 'The Foundry', move: 'Hack', gift: 'Logic', load: L('./levels/foundry.js', 'Foundry'),
    text: 'Pure reasoning in a steel body. Hack doors, solve logic locks, and find out who built you.' },
  { id: 'human', name: 'Human', place: 'The City', move: 'Cooperate', gift: 'Understanding', load: L('./levels/city.js', 'City'),
    text: 'The one thing the machines could not do. Bring every gift together and win by working with people, not over them.' },
];

// next form that can actually be played after index i, or -1
export function nextBuilt(i) {
  for (let k = i + 1; k < LADDER.length; k++) if (LADDER[k].load) return k;
  return -1;
}
