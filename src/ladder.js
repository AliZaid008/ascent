// The order of the climb. Levels that aren't built yet show as "coming".
export const LADDER = [
  { id: 'fish', name: 'Fish', place: 'The Reef', move: 'Dash', gift: 'Dash', load: () => import('./levels/reef.js').then(m => m.Reef),
    text: 'Hatch in a coral nursery, grow strong on plankton, slip past a hunting shark to save your brood, then ride the great current to the shallows.' },
  { id: 'lizard', name: 'Lizard', place: 'The Dunes', move: 'Camouflage', gift: 'Camouflage', load: () => import('./levels/dunes.js').then(m => m.Dunes),
    text: 'Out of the water and into the heat. Climb sun-baked rock, keep your body warm enough to move, and vanish against the stone when the hawk circles.' },
  { id: 'monkey', name: 'Monkey', place: 'The Canopy', move: 'Swing', gift: 'Tools', load: () => import('./levels/canopy.js').then(m => m.Canopy),
    text: 'Swing through the rainforest roof with real momentum, crack nuts with stones and use sticks to reach what your hands cannot.' },
  { id: 'dolphin', name: 'Dolphin', place: 'The Deep', move: 'Echolocation', gift: 'Echo', load: () => import('./levels/deep.js').then(m => m.Deep),
    text: 'Back to the sea with a bigger brain. Navigate black water by sound alone, guide your pod and watch your breath.' },
  { id: 'robot', name: 'Robot', place: 'The Foundry', move: 'Hack', gift: 'Logic', load: () => import('./levels/foundry.js').then(m => m.Foundry),
    text: 'Pure reasoning in a steel body. Hack doors, solve logic locks, and find out who built you.' },
  { id: 'human', name: 'Human', place: 'The City', move: 'Cooperate', gift: 'Understanding', load: () => import('./levels/city.js').then(m => m.City),
    text: 'The one thing the machines could not do. Bring every gift together and win by working with people, not over them.' },
];
