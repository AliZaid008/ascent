# Changelog

## 0.17.19
- Clearing the last form now ends the climb properly: the results screen says so, and lists all sixteen gifts in ladder order, with the ones you have kept lit.

## 0.17.18
- Short laptop windows (under 640 px tall): the intro, pause and results screens tighten their type and spacing, so the form number at the top and the start button at the bottom are no longer cut off.

## 0.17.17
- Phone-width windows: settings choices drop under their labels, and the intro, pause and results screens use the full width so the stats and buttons no longer run off the right edge.

## 0.17.16
- Phone-width windows: the ladder list gets its own scrolling band above the preview (four forms in view instead of one), the top bar no longer runs into the cleared count, and the title footer wraps instead of running off the edge.

## 0.17.15
- Turtle shoreline: thin water over the sand fades out instead of ending in a hard polygon edge, the sand at the waterline is darker and wet with a ragged rim of froth, and the surf floor stays under water a few metres out.

## 0.17.14
- The same ground detail on the lizard's canyon floor, the armadillo's scrub and the bush dogs' savanna (lighter on the sand).

## 0.17.13
- New ground detail for big flat terrain: soft mottling, grit and scattered small stones that fade out with distance.
- Macaw: the canyon floor uses it, and the clay lick reads as a deeper red patch.

## 0.17.12
- Otter: the follow camera sits a little further back and looks less far ahead, so the whole otter stays in frame on the bank and in the water.

## 0.17.11
- Chapter cards: a soft shade sits behind the title and note so the text reads over bright sand and sky.
- Longer chapter notes stay up long enough to read (up to 7 seconds); short ones keep their old timing.

## 0.17.10
- Clearing a form could open the pause menu on top of the results, because releasing the mouse pointer read as a
  pause. The level leaves play before the pointer is let go, so the results screen shows on its own.
- The play meters, objective and hint step back while the pause, fail and results screens are up. On smaller
  windows they used to sit on top of the menu text.

## 0.17.9
- Title screen: the ladder line said every form was open while the ladder itself showed them locked. It now
  counts the forms you can actually play. The cleared count has room under its label and a soft shade behind it,
  and the build tag shows the real version.
- The ladder list fades out under the top bar instead of cutting a row in half.

## 0.17.8
- The Cliffs, Voice: the fallen blocks at the foot of the clay bank were big enough to hide half the flock from the
  watch branch. They are smaller now, and the whole lick is in view.

## 0.17.7
- The Dunes, the Mesa: the sunset chapter was one flat orange from sand to sky. The cliffs now show bedding,
  with bands of pale sandstone and dark mudstone between the red, the shadows lean cool, and the evening colour is
  less saturated.

## 0.17.6
- The Beach, the Run: the hatching night looked like an overcast afternoon. The underwater light pattern was also
  being drawn on the dry sand, so the whole beach glowed. It now stays below the waterline, and the night is a
  dark, moonlit blue.
- The Beach, the Surf: breaking waves leave streaks and patches of foam instead of a flat white sheet.
- The River, the Hunt: the mud of the holt is a warmer, lighter brown, so the pups are easy to pick out.

## 0.17.5
- The Reef, the Current: big white blocks sometimes filled the canyon ahead of you. A shader on the bubble rings
  could produce invalid colour values, which the glow pass spread into squares. The same fault is fixed in four
  other glowing materials (jellyfish, the deep sea, the colony, the foundry screens). The rings also fade with
  distance now, so a line of them reads as rings rather than one bright patch.
- Bubbles and sparks that drift right up against the camera fade out instead of covering the screen.

## 0.17.4
- The Beach, the Surf: the shallows were one sheet of white foam and the chapter opened on a near-white screen. The
  swash is now a band that runs up the sand and slides back, with clear green water behind it.
- The River, the Pups: the den clearing sat in deep shade under the forest and the family was hard to see. The
  trees whose crowns shaded it at midday are gone, so the clearing is in the sun, and the mud of the banks is a
  little lighter.

## 0.17.3
- The Canopy and the Pack get the same treatment: leaves, ferns and trunks in the canopy, and the tall grass on the
  savanna, thin out where they come between you and the camera, so the monkey and the bush dog stay in view.

## 0.17.2
- Tree trunks, scrub, cacti and loose rock no longer fill the screen when the camera is pressed up against them.
  Whatever sits between you and the camera dissolves, so the Wood, the Dunes and the Cliffs stay readable on a
  branch or in tight cover.
- The Wood: on a limb the camera sits a little closer and higher, so the trunk behind you is out of the way.
- The Dunes: the camera follows the lizard more closely.
- The Cliffs: the macaws were close to black against the bright sky. Their blue is lighter now, closer to the real
  birds.
- On narrower screens the control hints now sit under the objective at the top left, away from the player and the
  meters. Large warnings shrink to fit small windows instead of running off the sides.

## 0.17.1
- The Granary, Lights Out: the storm was close to black. Moonlight through the gaps in the boards now lights the
  floor in a cold blue, so you can read the room between flashes without the chapter losing its dark.
- Grain sacks are proper sacks now: square shoulders, a flat base, folds in the cloth and a tied neck at one end.
- The Cliffs, Voice: the watch perch is the end of a branch that leans out over the clay lick, so the dead trunk
  no longer cuts across the view, and the camera starts closer in on the flock.
- On screens narrower than about 1240 px the control hints sat on top of the meters and ability rings. They now
  sit just above them and wrap onto two lines when they are long.

## 0.17.0
- Form 13, the Cliffs: you are a Lear's macaw in a sandstone canyon in the dry northeast of Brazil. All sixteen
  forms can now be played.
- At dawn the flock flies from the roost ledges to the licuri palms, and nobody flies alone. Stay inside the flock
  as it climbs over the rim and drops back into the canyon. Fall behind and you are on your own; E is a contact call
  that makes them wait. Halfway there a grey hawk dives on whoever is outside the group.
- In the morning your mate flies a loop round three stone towers and you fly at its wingtip. Each call means a move
  is coming, and its head shows which: turn, climb or dive with it, or flap on its wingbeats. Eight moves in step
  and it shows you the nest hole it found.
- In the afternoon the flock eats red clay at the foot of the cliff while you keep watch from a dead tree. E is the
  sky alarm (everyone hides in the fallen rocks), Q the ground alarm (everyone takes off). The wrong call is as bad
  as none, and calling at parakeets or a rock cavy wears away the flock's trust.
- Wings are drawn in code with painted feathers, so they fold, flap and flare. The change between forms no longer
  shows the perch some models come with.

## 0.16.0
- Form 12, the Pack: you are a bush dog in the cerrado, a small dog that only hunts in packs. A storm has scattered
  the family through grass taller than you are. Whistle with E and listen: each dog answers from its own side, and
  the grass shivers where it is standing. Find all four and lead them home to the den.
- Cavies graze on three short-grass clearings, each a few jumps from a burrow. Look at a burrow and press E to send
  a dog to sit on it, spread the pack wide with Q, then come in from the grass. The dogs chase anything that runs
  past them. Six cavies feed the den.
- At dusk a puma comes for the pups, from a different side each time. Alone you lose. Rally the pack with E and stand
  in front of it together until it loses its nerve. A dog left on its own near it gets hurt.

## 0.15.0
- Form 11, the Flooded Forest: you are a jaguar in the Amazon at high water, when the forest floor is a lake for
  half the year. Marsh deer wade out to graze on the floating meadows. Hold Q to stalk, keep to the shade, and freeze
  whenever a head comes up: each animal shows how close it is to seeing you. Pounce when you are near. Miss and the
  herd scatters and settles again on another meadow.
- At midday a caiman suns itself on a sandbank while howler monkeys keep watch from the treetops. The pale fans on
  the water show where each one is looking. Let them see you three times and the forest knows you are there. Close
  to the caiman, hold still until it falls asleep, then take it.
- At dusk every animal on the island comes to the clay lick. Climb a leaning tree over the trail, keep the wind in
  your face (the drifting seeds show which way it blows) and let the peccaries and the deer pass. Drop on the tapir
  when it is under you, then hold on with A and D while it tries to throw you into the water.

## 0.14.0
- Form 09, the River: you are a giant otter in a family of eight living in a den on the bank of a black-water
  river. Dive for fish and carry five back to the pups. Fish scatter when you rush them; press E and the family
  swims round the nearest school and drives it to you, slow and bunched. A gill net hangs under the orange floats
  in the middle of the river, and getting caught in it costs strength until you thrash free.
- At midday you take the two pups across to a calm backwater. They follow when you stay close, tire against the
  current and drift when they are spent. Carry a tired pup, or let it rest on one of the logs. Downstream a caiman
  waits for anything small. In the backwater, catch a fish and let it go next to each pup so it learns to chase,
  then bring both pups home against the current.
- At dusk a black caiman comes up the river to the den. It is too big for one otter. Ring it with the family so it
  stops, and bite its tail while it is looking at the others. It turns on whoever bites, opening its jaws first, so
  get out of the way. Break its nerve and it leaves.
- Under water the riverbed now catches light from the surface.

## 0.13.0
- Form 08, the Granary: you are a field rat living under the floor of an old barn. At night the farmer's snap
  traps sit by the grain and a barn owl sleeps on the rafters. Hold Q to remember: your nose finds traps a few
  lengths away and marks them for good, and your own trail shows where you have been. Carry all seven heads of
  grain home, one of them up the sacks, crates and barrel to the loft.
- The owl hunts by ear. Sprinting and loose grain fill its meter; when it drops, freeze where you are or get under
  the bench, the loft or the pipe. Keep moving and it follows you down.
- By day every trap has moved, so last night's marks go stale until you check them, and three bowls of new food
  sit on the floor. Take one nibble of one colour and wait to see how it sits. Bring five of the safe one home.
- A storm takes the lights and water comes up through the floor. A fox gets in through a broken board; it cannot
  reach anything higher than a crate. Carry your three pups up to the loft before the old nest floods.
- Retry after a fail now restarts the chapter you were in.

## 0.12.0
- Form 07, the Night Wood: you are a young spectacled owl in a winter forest. Follow your mother from oak to oak,
  wait for her to land before you do, and catch the moths that hatch over the clearing. Wake the crows' roost and
  they mob you out of the sky.
- In the snow, hold Q to listen. Every rustle under the drifts throws a ring on the surface; land near, listen
  until the mark settles, then drop on it. A fox hunts the same meadow by ear, and if it takes six voles first you
  go hungry. Land with E or flare with S when you are low.
- In the storm you carry food back to the nest while gusts throw you sideways and an eagle owl patrols the ridge.
  Feed both owlets and the wood turns to spring.
- Sound now pans left and right, so you can hear which side a rustle is on.

## 0.11.0
- Form 06, the Beach: you are a green turtle hatchling. Dig out of the nest under the moon and crawl for the water.
  Tap Space on the beat of your flippers for a lunge; too early and you flounder. Ghost crabs come out of their
  burrows when you pass, and terns throw a shadow before they dive, so get under the wrack. Three of your siblings
  need a hand on the way down: one on its back, one in a scrap of net, one heading for the hotel lights.
- At dawn the surf comes in sets of three, each set bigger. Hold C to go under a wave just as it breaks; go through
  it and it rolls you back up the beach. Past the breakers, jacks hunt the open water and the sargassum hides you.
- Months later you cross open ocean. Hold Q to feel the earth's field: lines run toward the next node, jellyfish glow
  and the plastic bags that look just like them turn grey. Surface to breathe. A tiger shark joins after the first
  node; hide under the weed near the surface, go deep, or stroke on the beat as it lunges.

## 0.10.0
- Form 05, the Scrub: you are a three-banded armadillo. In the morning you sniff with Q, a ring rolls out over the
  ground and nearby grubs give off a trail of scent; hold F to dig them up, then break into a termite mound and eat
  while the soldiers bite.
- Dry season brings a fire line on the wind. The grass and ground burn cell by cell and leave black ash behind. Hold C
  to dig in and let the flames pass over you while your air lasts. The wind turns twice before you reach the creek.
- At dusk a maned wolf hunts each ridge by nose. Hold Space to curl into a ball just before it lands; curl late and it
  bites. Turn it away twice and it gives up. A ball rolls downhill on its own.
- Fail screens now say what happened (burned, caught, starved) instead of picking a word at random.

## 0.9.0
- Form 03, the Marsh: you are a tree frog. Hold Space to crouch and aim, and a dotted arc shows where you'll come down.
  At dawn you visit six water lilies across the pond and reach the willow, with a catfish under the deep water and a
  few pads gone soft enough to sink.
- At dusk the mayflies hatch over the shallows, two swarms at a time. Catches in mid-air count double. A tiger heron
  hunts the same water; hide in the reeds or hold C to dive in a channel when its gaze turns your way.
- At night you start the chorus from three stones. Call with Q in the gaps between your neighbours' beats; each good
  call brings another frog in, clashes make noise, and too much noise brings a water snake.

## 0.8.0
- The ladder now has 16 forms, in order from fish to human. Forms without a level yet show in the list as coming;
  finishing a form opens the next playable one, and old saves keep their progress.
- Form 02, the Colony: you are one leafcutter ant, about the size of a grain of rice. Smell out the old trail to the
  clover, climb the leaf and steer your jaws along the cut, then carry the piece home against the wind. Your scent marks
  the way and the others follow it back out.
- In the storm you lead a column of twelve home. Raindrops show their shadow before they land; dry leaves and the
  mushroom give cover. Q calls stragglers back, and at the flooded gully seven or more of you link up into a bridge.
- Underground, mould creeps into the fungus garden. Smell it out, bite it free and carry it to the refuse pit before
  it spreads, then go to the queen.
- A macro lens look: the frame stays sharp in a band around the ant and goes soft above and below it.

## 0.7.0
- Form 06, the City: the morning after a flood in the old river quarter. Listen for the people the water trapped,
  talk a frightened girl down from a balcony, lever open a jammed shop shutter and get a pump running again.
- At noon the four of you carry a beam to bridge the canal, work the two sluice wheels together and cross the old ford
  on the stones the water uncovers.
- At dusk you climb the clock tower with a boost from a friend, up the scaffold and the drain pipe, and switch the
  quarter's power back on. The lights spread out street by street, and lanterns go up from the square.
- People you help follow you and take on jobs when you ask (Q). Calm (hold C) lets you move gently near someone scared.
- Mornings, noon, dusk and night each have their own sky, light, fog and colour grade.
- Keepsakes from the flood float in the water in all three chapters.
- The HUD steps aside during cutscenes so the letterbox shots read clean.

## 0.6.0
- Form 05, the Foundry: wake up in a dark hall, scan for the three power junctions and hack them to bring the lights
  back, slip past the sentries on the production line to open three security gates, then climb to the drawing office
  and find out who built you.
- Hacking: power routing puzzles (turn tiles until the current reaches every sink) and logic locks (flip input switches
  until the right lamps light). Faster solves score more.
- Sentries walk patrol routes with a visible field of view. Hold C to cloak, dash past the presses on the forging line,
  ride the conveyors. Getting seen reboots you at the last gate.
- Five memory logs from the night shift are hidden around the plant.
- Leaving a hack no longer pauses the game when the mouse lock drops.

## 0.5.0
- Form 04, the Deep: leap through the light and drive a bait ball up for the pod, find three lost calves in a dark
  trench by echolocation and bring them up to breathe, then lead the pod out through a silted bay ahead of a trawl net.
- Echolocation: each click sweeps a band of light over the rocks and nets and leaves a fading after-image. Calves
  answer your clicks; the gates in the bay only show once you've heard them.
- Breath runs out faster the deeper you go. Breaking the surface at speed throws you into the air, and you can spin.
- Open sky with a horizon and clouds for the moments you are above the water.

## 0.4.0
- Clearing a form now plays a short change scene before the next one: the old body breaks into light, the Spark takes it in, and the next body is built back out of it. Any key or click skips it.
- The new body stays on screen behind the next form's intro card.

## 0.3.0
- Form 03, the Canopy: swing on vines across the treetops to a great fig, crack palm nuts on an anvil stone while a
  tamarin tries to steal them, then cross a storm on dead branches and tangled vines.
- Ropes are simulated, with a landing preview while you swing.

## 0.2.0
- Form 02, the Dunes: climb rock walls, hide from a hawk by matching the ground, catch insects at dusk.

## 0.1.0
- Game shell: title screen, form ladder, settings, pause, fail and results screens, saved records.
- Form 01, the Reef: three chapters (feeding and the gate, bringing the fry home past the shark, the canyon current).
- Low/high/auto quality.
