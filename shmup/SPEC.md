---
id: kestrel-shmup
type: module-design
status: draft
title: "Kestrel: Night Watch — the top-down shmup"
depends-on: [kestrel-export]
references: [kestrel-geometry]
---

## Responsibility

An endless top-down shooter flown on the Kestrel hull. Owns the two contracts that turn a baked
showcase asset into something playable: **a camera locked straight down**, and **every quantity in the
game expressed in the hull's own length**. Also owns the boundary between that asset and a game —
what the export carries, what a game has to supply around it, and why.

## Boundary

Inside: `shmup.html`, `shmup/*.js`, `audio/`. Consumes `kestrel/export/kestrel.glb` as a finished
asset and nothing else — it does not build, bake, or animate the hull, and does not read the Kestrel
scene. The page must be served over http: a `.glb` fetch is refused from `file://`.

Out of scope, by decision: wing flex, exhaust shimmer, and the rotating fan (all absent from the
export, and settled there — `kestrel-export`); unlocks, fixed stages, bosses, a second hull. Reached
by URL; deliberately not linked from `kestrel/index.html`.

## Invariants

**Every quantity is a multiple of the hull.** `world.unit` is the loaded hull's measured length in
world units. Every size, speed, radius, rate and range in the game is a multiple of it, and nothing
may hardcode an absolute. The camera is fitted to the hull, so an absolute is not merely untidy — a
hull of a different length would silently change how fast the game plays.

This is the invariant that broke first, and it is worth naming how: the hostile shot radii were
absolute while everything around them scaled, so on the shipped hull they drew **3.4× wider than the
player's own fire** — the threat read as larger than the ship that dodged it. Any new magnitude gets
`world.unit` in front of it or it is wrong.

**Node names are asserted at load.** The glb is resolved by node name for every part the game drives —
control surfaces, muzzles, exhausts. A renamed part fails loudly at boot rather than silently dropping
a surface the player steers with.

**Hostiles face the way they fly.** The airframe is authored nose-forward along −Z, which is where the
player flies; enemies travel +Z. The merged enemy geometry is therefore turned once at load. Built
without that turn, a hostile flies backwards — nose up, exhaust toward the player it is attacking.

## Decisions

### Orthographic, straight down

Rejected: the perspective camera the showcase uses. Straight down it makes the ship change size as it
crosses the frame, which is wrong for a game whose hitbox is constant, and it costs more to fill the
field. The scene's own `gamecam` default of 28° was also rejected — readability and the largest field
ahead both favour vertical.

### A metal needs somewhere to reflect

The hull's material comes from the export and is metallic. Under direct lights alone a metal has
nothing to reflect and renders near-black, so the ship read as a **silhouette however bright the moon
got**. The scene therefore carries a painted night-sky environment — zenith, horizon band, cold water
floor, one hot moon spot — for the metals to reflect. This is not a stylistic touch: without it the
player's own ship is unreadable.

### Effects are quads in the field plane

Nothing is billboarded. The camera never changes, so a quad lying in XZ is the only orientation ever
seen, and the whole effect layer — shots, debris, shockwaves, engine glow — is that one plane.

Two consequences are load-bearing rather than incidental:

- **The export's plume does not read from above.** It is a cone along the ship's axis, seen edge-on
  from a vertical camera — a sliver at best. Additive sprites at the nozzles are what actually read
  as engines, sized and spaced so they resolve as *two* rather than merging into one blob.
- **A particle without a falloff map is a hard-edged square**, and a bomb reads as confetti. Every
  additive effect carries a soft radial gradient, drawn once into a canvas rather than shipped as an
  asset.

### The water is gradient noise

Value noise at the frequency water needs puts a visible axis-aligned square on every cell, and the
sea reads as tiling. Gradient noise interpolates direction as well as height, so it is smooth at
every octave. The shockwave ring is built by hand for the same class of reason: `RingGeometry`'s UVs
are a square projection that cannot carry a radial pattern, and a hand-built ring whose `u` runs
around the circumference takes a periodic texture — which is what stops a screen-wide front reading
as a clean plastic hoop.

### The shield is the whole of the player

There are no lives. The shield is the only thing between the player and the game-over screen, and a
depleted shield ends the run — one instrument, one number, no second counter to reconcile it with.

The rule it replaced was three lives, each carrying a shield that ate three hits. **Nine hits is not
a new difficulty: it is that durability moved into one place.** A player who could survive nine hits
before can still survive nine hits now; what changed is that the ninth is the last, and the ring says
so rather than a row of pips in a corner.

Removing a spare-lives counter removes the thing that made damage *reversible*, so two rules took its
place:

- **Pickups feed the shield.** Worth a third of it — enough that finding a bomber is worth turning
  around for, not so much that one gem undoes a bad stretch. The shield was already the thing that
  healed slowly; a pickup is now a way to heal quickly.
- **The weapon level follows the shield's health**, dropping below half and recovering above it.
  With no life to lose, there was no longer a moment at which a level could be dropped, and
  "never" gave the run no cost for a bad stretch. The drop and the recovery sit at **different**
  thresholds on purpose: a single mark would flap the level up and down while the shield sat on it.

The old reasoning still holds where it applied — dropping a level on every absorbed hit would make
the powerups something to avoid rather than to chase, so the tie is to a threshold, not to a hit.

### Death is the game's one big explosion

A depleted shield is the only death, so it gets the only large effect in the game: a multi-layer
blast no enemy produces — a fireball at a scale nothing else reaches, three staggered shockwaves
(the shield's own blue innermost and quickest, the white-hot full-screen wave last), and a long
"quake" shake channel separate from the fast jitter of a kill, so the screen heaves for seconds
rather than twitching.

The boom's sound is a **dedicated recording, not a pack variant**: a CC0 nuclear-explosion asset
(Freesound 745138, trimmed and normalised — `audio/SOURCES.md`), and it plays **alone**. The
shield's crack was retired with it — shield break *is* death, so there is no separate event left
for a crack to mark, and layered under the nuke it only muddied the boom. The first asset in this
role was a name-guess — a sub-bass whoomph the player heard as the shield-hit noise, which the
spectrum confirmed (−65 dB above 1.5 kHz). A name cannot be heard; the replacement was chosen by
measurement and then by the player's ear. The bomb's own detonation is deliberately not part of
the death sound either: that sound means *the bomb*, and borrowing it here would say the wrong
thing twice.

The game-over panel **waits for the blast**: it arrives about 1.5 s after the fatal hit, and a
restart mid-blast cancels the wait — the timer is module state, cleared by the restart, so an old
run's panel can never land on the new one. During the wait the hull, shield ring, bomb icons and
shadow are hidden every frame: what is left on the water is the scorch, not the ship.

### The music toggle

Visible during play, and it does not pause the game. Two constraints shape it rather than taste: a
browser will not start audio before a gesture, so the loop begins on the gesture that starts the run
and the saved choice is honoured from there rather than assumed "on"; and the choice persists in
`localStorage`, since a game you keep playing should not re-ask every session. Sound effects are not
gated by it — muting the music leaves guns and impacts audible.

### Vertical is thrust, not a direction

The ship rests on a floor line near the bottom of the field. Holding the thrust key climbs; releasing
it sinks the ship back at a steady rate **slower than the climb**, so letting go costs ground without
reading as punishment. There is deliberately no back key: the sink is the only backward motion, which
is why Down and S are unbound rather than mapped to zero.

Asymmetric speeds are the point, not a tuning artefact — a climb and a sink of equal rate would
restore the symmetry this model exists to break, and with it the reason to have a floor at all.

The ceiling is a third of the way down the field rather than the top edge. Hostiles appear just above
it and fly down, so a ship able to reach the spawn line would be spending its life to gain position
rather than choosing between two good positions.

**Touch diverges on purpose.** A drag flies the ship on both axes, because under a finger the ship *is*
where the finger is and a thrust model fights that. The two schemes differ by decision, not oversight.

*Post-mortem — the thrust key stuck.* The first build of this latched: one press of Up or W and the
ship climbed forever. `keydown` added a code under `MOVE[code] || THRUST.has(code)`, while `keyup`
deleted only under `MOVE[code]` — and vertical had just been moved out of `MOVE` into its own set. A
key must be removable by the same predicate that added it; the two were free to drift apart for one
release. It shipped because **every one of the 36 existing checks drove the ship through the input
override**, which writes the object main reads and never touches the browser's key handling. Nothing
in the suite had ever pressed a key. A check that never exercises a path cannot fail on it.

### The plume and the thruster bed are one signal

Under thrust the plumes lengthen **and narrow** — a plume that only grows gets fatter, and a fat one
reads as a pair of landing legs — and the engine bed gets louder, on a range wide enough that the
change is audible. Driven together because they are the same event: a long plume on a quiet engine
reads as a broken effect.

### Autofire is a held-key relief, not a difficulty setting

The cannons fire without the player holding anything, toggled from the HUD or `F` and remembered like
the music. **Off by default**: it exists so the game is playable by someone who cannot hold a key
down, which is a reason to offer it rather than a reason to make it the default for everyone who can.

### Pickups are lit metal with a flash, not a sprite

An unlit octahedron seen from straight above is a square with a colour on it, tumbling invisibly; a
`MeshBasicMaterial` is a flat colour, and its `emissive` is silently discarded because it is not a
property that material has. The gem is therefore lit metal in front of the scene's environment, with
a warm emissive floor — the environment at night is blue, so without one a gold gem reads as blue
chrome — and a crossed-spike flare that flashes on the fourth power of its spin, so it stays dark
most of the turn and snaps bright as a facet swings through the light. A round glow would read as a
lightbulb behind the gem; the spikes are what read as light catching an edge.

### The shield is a ring on the hull, not a bar in a corner

The shield's only readout is a ring drawn around the hull, co-located with the thing it measures. A bar
at the bottom of the screen was removed rather than kept beside it: reading a shield you are about to
lose meant looking somewhere the ship is not. It is also now the **whole** of the player's durability —
see above — so the ring is not one instrument among several but the run's own health bar.

Its arc is the level — a full circle at full shield, and a gap that grows as it is chewed through — and
it is measured from the nose, so the gap opens where the ship points. The colour holds the hull's blue
while there is margin and reddens as the level falls, reaching red only near empty; the reddening is a
ramp across the lower half rather than a threshold, because a switch that flips at one number is a
warning that arrives one hit too late. It pulses only once critical, so calm blue never blinks.

One full ring is built and partially drawn by the fragment shader rather than rebuilt as the level
changes — the level is a single float, so regenerating costs nothing and there is no geometry churn on
every hit. It follows the hull's position but **not** its roll: the ring is a child of nothing, so the
arc's origin stays at the nose in world terms instead of spinning with the bank.

The colour is written deeply saturated and deliberately dark. Additive blending raises the value and
the bloom pass desaturates whatever is brightest, so a pale blue written in the shader arrives white on
screen — the saturation is what has to survive both passes, not the brightness.

**Its radius is set by the hull's extent, and the first guess was wrong by half again.** The hull is
**wider than it is long** — span 1.21 units against a length of 1.0 — so the largest half-extent is
0.61 and the ring has to clear that plus a margin. The first pass used 1.16/1.34, which made the ring
2.3× the hull and, worse, pushed its lower edge past the floor line where the ship starts: the ring was
already being clipped by the bottom of the screen. That is not a cosmetic fault. It left no room outside
the ring for anything else, which is what the bomb rack needed.

### The bomb load rides with the hull

Bombs were pips in the bottom-right corner and are now small ordnance meshes under the tail, for the
same reason the shield moved: the corner is nowhere near the thing that spends it.

They are spread across an arc from **5 o'clock to 7 o'clock**, endpoints included, and the spread
follows the **current count** rather than filling a fixed five-slot grid. That is not a stylistic
choice. A fixed grid indexed from one end puts three bombs at 150/165/180 — all on one side of the
hull, which is not "either side of the ship" at all — and puts two at 150/165 instead of the 5 and
7 o'clock the placement was drawn around. Spreading across the full arc keeps the rack symmetric about
the centreline at every count and lands exactly on those two positions at two bombs.

The radius is bounded from below by the ring and from above by the floor line: the ship starts 1.21
units above the bottom of the field, the 6 o'clock bomb hangs a further 0.14 below its own centre, and
past about R = 1.0 the middle bomb is off the field at the floor line. These are consequences of the
hull's size and the floor margin, not taste.

Two things the meshes had to learn by being looked at: a near-black body on near-black water showed
only its nose, so each bomb read as a floating triangle; and at nearly half a hull long the cluster ran
off the bottom of the screen. Neither was visible to any assertion.

### The island's relief is painted, not sculpted

The camera looks straight down an orthographic axis and the light is above, so a triangle whose
normal points up is lit identically to its neighbour no matter how far below it sits. Real height
buys nothing here — and steep facets tall enough to shade would poke up through the turrets standing
on the rock and eventually through the hull. So the crags are **shaded into the vertices**: a
deterministic pseudo-normal per facet, baked to a vertex colour.

Two things this took three attempts to get right, and both are invisible in the diff:

- **Every triangle takes one shade, written to all three of its vertices.** A triangle whose corners
  disagree is interpolated across its face, which is a smooth gradient — it reads as light on water,
  not as a facet.
- **The facets are laid over several jittered rings, not fanned from one point.** A fan puts a long
  straight seam from the middle to every rim vertex; 26 of those read as a pinwheel. The rings turn
  against each other by large, non-monotonic offsets and each cell picks its own split diagonal,
  because same-count rings whose vertices line up *are* the radial seams.

The island materials are unlit for the same reason. The scene's lighting is blue moonlight, which
turned authoring grey rock and receiving blue rock back; under `MeshBasicMaterial` a vertex colour is
the colour you wrote.

### An island is a blob, not a star

Amplitude has to fall off steeply with frequency. The first outline was `0.30 * sin(a * 5)` plus an
eleventh harmonic — a five-lobed sine at that amplitude *is* a five-pointed star, which is what the
islands looked like. A coastline is dominated by its two lowest terms with everything above them only
nudging the edge; past about the fifth harmonic any amplitude reads as a point.

### A turret aims further than it fires

The barrel tracks the player within **half the screen width** — wider than firing range, so a turret
reads as having noticed you before it shoots. Gating the *aim* to the firing range was the original
bug, and it was invisible: every turret was born at `Math.random() * 2π` and only corrected inside
three hulls, so for most of its traverse it pointed wherever it started. Nothing threw; the turrets
simply never turned.

### Pace is one number

Every speed — the field's scroll, all three hostile classes, the hull's climb, sink and lateral
movement, and every bolt — is a multiple of the hull times `S.PACE`. Pacing is one felt quality, not
twelve: tuning the hull faster without the hostiles would make them slow, and tuning the hostiles
without it would just make the game harder.

### Enemy fire ramps with the wave, twice over

The director ramps *how many* ships arrive; `S.fireRate(wave)` ramps how chatty each one is. Either
alone leaves wave 1 wrong — count-only means the first wave is a calm trickle from ships that fire as
fast as the last, rate-only means it is sparse but just as dangerous.

### The bank reads through its shadow

A bank is one wingtip going up and one going down. From a straight-down orthographic camera that
movement **projects to zero pixels** — Y is the camera's own axis — so the roll is real and invisible.
What carries it is the shadow the hull casts on the water below: it slides toward the dipped wingtip
and stretches along the span.

Three post-mortems, in the order they were found:

- **Yaw was the visible half of the complaint.** Banking is a roll about the hull's nose axis; yaw is
  a rotation about the axis pointing at the viewer, so it spins the ship inside the screen. It was
  also signed wrong — steering right applied `+0.10`, swinging the nose toward screen *left*. There is
  no `yaw` parameter any more, removed rather than left at zero so it cannot come back.
- **A shadow drawn as a dark overlay was invisible**, because the water it falls on is already
  near-black and has nothing left to take. It is *multiplied* instead, as opaque greyscale rather than
  black-with-alpha: the gradient scales whatever is underneath, so it reads on the island rock and on
  brighter water and disappears on the darkest water exactly as a real shadow does.
- **Measuring it was the hard part.** Two separate runs differ by wherever the wave happened to be,
  and that swamps the effect; pausing will not do either, because a paused run skips the branch that
  moves the shadow. The honest comparison empties the field, parks the hull banked, and shoots twice a
  few frames apart.

### Aircraft bolts are drawn straight down

An enemy aircraft never turns — it noses down the screen — so a bolt leaving it at an angle looks like
it came from somewhere else aimed differently. Aircraft bolts are drawn vertical regardless of their
flight path; their *aim is unchanged*, so this costs nothing in difficulty. Turrets keep bolts aligned
to their flight, because a turret genuinely does rotate and barrel and bolt agreeing is what makes the
shot read as the turret's.

## Verification

`shmup/tools/check.mjs` is a headless Playwright harness in the manner of `kestrel/tools/shot.mjs`:
it serves the page, drives synthetic input, captures title / mid-wave / bomb / hit / game-over frames,
and asserts zero console errors. Frame capture is how a game that can be neither heard nor played by
a script still gets looked at — and it was looked at that the hull was a silhouette, that hostiles
flew backwards, and that debris were squares, none of which any assertion would have caught.

Nine of these were found by looking rather than by asserting: that the hull was a silhouette, that
hostiles flew backwards, that debris and pickups were flat squares, that the islands were five-pointed
stars, that the turrets never turned, that the bank's yaw was signed backwards, that the shield ring
came out white instead of blue because bloom was eating its saturation, and twice over on the bomb
meshes — invisible against the water, and too long to fit on the field. A fourth — that the pickup's
`emissive` was being thrown away — was invisible to every check and obvious in one frame.

**A check has to be deterministic to mean anything.** The first version asserted `score > 0` after a
scripted flight; it was flaky, because the score only moves if the choreography happens to carry the
ship into line with a hostile — it measured the dance, not the gun. It now parks the ship, places one
hostile directly ahead, and asks whether the cannons killed it. Movement is direct with no momentum,
so the parked position holds exactly.

The same rule shapes two more: the flight-model checks wait long enough for the **sink** to finish,
which is slower than the climb they are undoing — a check that fails because it stopped looking too
early is a check nobody trusts; and autofire is measured through a monotonic shot counter rather than
bullets in flight, which fall as fast as they rise and so measure the frame rather than the key.

## Unconfirmed

Audio is delegated as "free to use assets from the web"; the library and per-file licence are settled
in `audio/SOURCES.md` as they arrived, not reviewed here.