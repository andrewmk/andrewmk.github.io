# KESTREL-VII — procedural bullet-hell fighter
**Design idea.** A twin-thrust interceptor composed for a top-down shooter: chiselled nose with a painted
flash, twin cannon pods flanking it, faceted bubble canopy, then two shoulder engine blocks that carry the
cranked swept wings, canted fins and dorsal intake slots, ending in twin nozzles. From above it reads as a
symmetric arrow; amber markings against cyan exhaust keep the silhouette legible on a dark field.
**Build.** One HTML file, three.js r160 from a CDN, no assets. Every vertex comes from in-script lofts,
rounded profiles, plates and conformal decal patches; crease-angle normal splitting keeps panels hard and
curves smooth. Studio = five fixed lights plus a PMREM environment baked from script-built softbox panels;
an in-script bright-pass/blur/ACES composite draws the backdrop and bloom, identically for every render.
**Surface detail.** *(Describes the detail layer as built; the layer was deleted at the 10k landing —
see **Reduction** below.)* Everything below is generated on the same parametric surfaces that define the hull,
wings and nacelles, so nothing floats: panel-line networks (circumferential and longitudinal on the hull,
spanwise and chordwise on the wings, circumferential and stringer lines on the blocks) each flanked by
fastener rows held at a constant pitch, so density stays physically consistent however long a seam runs;
vortex-generator rows tripping the boundary layer ahead of the spars and the cooling gills; cable conduits
and hydraulic runs swept along the skin and clipped down with P-clips; blade antennas, sensor blisters and
static ports; access hatches with hinge barrels, straps and latch dogs; nozzle flame-holder petals,
actuator fairings and an aft heat shield; and intake splitter vanes that break up what would otherwise read
as a flat black mouth.
**Weathering.** A shader injected into the opaque PBR materials, with no UVs and no image assets: triplanar
grime weighted by the face normal, panel-to-panel tone break-up so a large surface never reads as one flat
sheet, fine grain the studio lights pick up once they rake across, oil running aft with the noise stretched
along Z, broad blotchy oil staining aft of the machinery bays, damp grime held in recesses, and heat bloom
around the nozzle axes. Effects sample a ship-space `aShip` vertex attribute rather than object space, so
weathering stays put on a part that animates and lines up continuously across part boundaries.
**Budget.** 9,894 triangles at the 10k landing (see **Reduction** below); 17 of the 18 material slots
in use — the seven original PBR slots minus PaintedFastener, whose fastener population now lives only in
the skin maps — plus eight stencil slots (one per sticker image), two navigation-lens slots and FanAlloy.
Markings are material zones plus decal patches.

**Reduction.** The first build was 67,642 triangles. A review asked for 10k without losing the ship; the
measurement said no — at moderate density the structural skins, the named gun pods and the fans alone are
~14k triangles, and an aggressive pass floors near 15–16k with every named part intact. The user chose
≤10k anyway, accepting a clean airframe. Two passes landed it at 9,894: an identity pass to 24,382 (rivet
relief gone — the skin maps carry the rows and panel seams as texture; lofts de-tessellated), then the
landing itself, which deleted the detail programs outright — the whole surface layer described in
**Surface detail** above: greebles, panel networks, hardware runs, nozzle gear, splitter vanes, service
panels, gills and the fin/flank/winglet stripes — and coarsened the structural lofts a second time. What
survives: hull, wings, control surfaces, canopy, nacelles, intakes with ducts and 26-blade fans, gun pods
with bores, exhausts with throat/core/plume/shock, fins and winglets, the wing chevrons and stencil sets,
nav and tail lamps. The deleted programs are in git history. Against the first build the whole-ship views
move 0.5–3.5% of pixels and the intake close-up 13.2% — that close-up is the accepted cost.

**Navigation lights.** Red to port, green to starboard, flashing on one shared circuit so the pair
strikes together — which way round they go is the convention, not a palette choice, and it is the
one marking here that would be actively *wrong* if swapped, because the coloured pair is how a pilot
reads another aircraft's aspect. Each is a real fixture rather than a coloured dot: a housing bedded
into the skin, a rolled bezel, and a faceted lens whose axis leans outboard of the surface normal,
read off the wing parametrization rather than assumed, since the tip carries dihedral and camber and
a fixture laid out along world Y would bed into one wing and float over the other.

The blink is a **xenon envelope, not a sine**: near-vertical attack, brief plateau, then exponential
decay as the tube empties, then darkness. That asymmetry is most of what makes it read as a strobe
rather than a pulsing bulb. The period is 1.0 s — about 60 flashes per minute, inside the range real
equipment runs at, and a divisor of the 2 s idle loop so the ship still closes on itself.
`NAV_FLOOR` is deliberately not a dim strobe; it is the **lens**. An unlit position light is still a
piece of dark coloured glass, so without a floor the lamp would blink between "very bright" and "a
hole in the wing". Each lamp also throws real light: the flash washes the tip and the leading edge
around it in its own colour, which is what sells it as a light rather than as bright paint. That wash
is now a shader term rather than a `PointLight`, for the reason given below. Either way each lamp
rides the same spanwise vertex bend as the skin it sits on, or it would drift off the tip as the wing
loaded up in a bank.

**Two bugs the lights exposed, both found by measurement rather than by eye.**
(i) Tracking the tip surfaced that the "seamless" 2 s idle loop was **not** seamless: the wing-gust
harmonics were 1.7 and 3.1, and a harmonic that is not an integer does not complete a whole number
of cycles per loop, so the wing sat in a slightly different place at t=0 than at t=2. The flex is
only a hundredth of a ship unit, which is why nobody had seen it; on a light it became visible.
Now 2 and 3, and the seam measures exactly zero across 1,625 sampled values.
(ii) The lamps were updated *before* `uFlex` was assigned in the same frame, so the wash lagged the
fixture it came from by a frame — invisible at rest, wrong on a wing that moves every frame. The
block now runs after the flex is set. A related trap: capturing each lamp's rest height lazily on
first `applyPose` made the result depend on which frame ran first, so it is captured at build time
instead.

**The tip lamps used to bleed through the wing, and the fix is occlusion rather than a shorter
range.** This was recorded as an accepted limitation — *"nothing in the scene casts shadows, so the
tip lamps bleed faintly onto the wing underside… shortening the light range does not help, because
the leak is transmission through a thin wing"* — and it is worth naming what the measurement added
to that. The first question was whether it was a wiring fault at all: raycasting every surface the
lamps can reach, from below the ship where the leak shows, **all twelve have the wing's own top skin
between them and the lamp**. The lamp sits 0.082 above the top skin at the tip and the wing runs a
further 0.188 outboard of it, so a conduit or sensor blister hanging below the span is well inside
the 1.5 cutoff at dotNL 0.32–0.43. Missing occlusion, not a lamp on the wrong side of the airframe.

Shadow maps were the honest fix and are not available here. Switching on `renderer.shadowMap` makes
every material in the scene fail to compile — the weathering and flex passes inject GLSL through
`onBeforeCompile`, and the shadowmap chunks do not survive it — so the frame renders black and does
not recover when it is switched back off. Light layers are no help either: three.js tests a light's
layers against the **camera**, not against candidate receivers, so moving a lamp to another layer
removes it from the whole ship.

So the wash is computed in the same injected fragment stage as the weathering, from a uniform per
lamp, and it is gated: a surface takes the lamp only if its ship-space normal faces the same way as
the skin the lamp is actually mounted on, which `navFixture` already derives from `wingSurf`. That is
a statement about the fixture rather than a tuned threshold, and both sides of the comparison live in
ship space, so it holds as the ship rolls. The falloff reproduces three.js's own point-light window
and the term is multiplied by albedo like any other diffuse light, so it reads the same as the lamps
it replaced.

What that bought, measured from below the ship with lamps on versus off: **448 px of wash where it
should not be, down to 145** at the gain the file ships with — and those 145 are the fixture itself
and the winglet edge, not transmission. From above, comparing against the original at the same clock and resolution, **every
one of the 31,232 changed pixels falls on the wingtip columns**; nothing on the hull moved, so the
look the report asked for is intact. Two things worth recording about the tuning. The wash is driven
by the same `strobe` envelope as the lens, which is checkable rather than assumable: at the dark
point of the cycle the gain is irrelevant, and gain 0 renders pixel-identical to any other gain.
And the gain is not free — pushing the wash from a fifth to four-fifths of the original's footprint
took the below-ship leak only from 87 px to 145, because the gate closes the transmission path no
matter how hot the lamp runs.

Choices noted: flaps exist as extra named parts, and the guns are nose-flanking pods rather
than underwing so they stay visible from directly overhead.

**Texture pass.** The brief changed from "no assets" to "use textures, however many": rivets,
panel lines, smoke and oil staining, and stencilled placards, for the look of more greebles
without more geometry. Every map is sampled **triplanar from the existing `aShip` ship-space
attribute**, so none of it needed UVs, stays put on a part that animates, and lines up
continuously across part boundaries exactly as the procedural grime already did. Two sources,
split by what each is actually good at. Downloaded **CC0 maps from ambientCG** (PaintedMetal002,
Metal046B, Metal021, PaintedMetal006) carry irregular organic staining — scratches, grime,
dust, corrosion — which procedural noise does badly. Structure is **authored and committed
under `textures/skin/`** instead: a seamless 1024 px height and roughness set of panel seams
and rivet rows at constant pitch, because the downloaded plate maps could not supply a layout
that reads as aircraft panelling.

**Three things the textures taught, each found by rendering rather than by reading.**
(1) *Albedo is the wrong channel.* Multiplying colour by the grime, dust and scratch maps at
first produced camouflage, not weathering; the terms now sit at a fraction of their original
strength and the maps carry **roughness and relief** instead, which is what actually kills a
uniform plastic sheen. (2) *Bump does not survive triplanar sampling.* Perturbing the shading
normal from the height field's screen-space gradient — the three.js bumpMap approach — covered
the hull in speckle, because the triplanar blend weights shift as the dominant projection
changes, so the gradient swings wildly over geometrically flat surfaces. Relief is therefore
read from the height **value**: seams darkened, rivet crowns lifted. Stable, because it depends
only on what is under the pixel. (3) *Per-panel value break is not the same as noise.*
Continuous noise shades a panel but never makes two adjacent panels differ; a quantised
low-frequency field gives the blocky per-panel tone change a real airframe has from respraying
and part replacement.

**Markings are paint, not hardware.** Every orange marking on the ship is now either a material
zone or a conformal decal patch offset a few thousandths off the skin — there is no raised marking
geometry left anywhere. The last two holdouts were plates stood on the winglet and the engine-shoulder
fin, and converting them exposed a real bug that predated them: `decal()` with `solid: false` skips
`orientOutward`, and the accent material is single-sided, so *every* solid accent decal — the wing
chevrons and tip band included — was being back-face culled and had been invisible all along. The codebase
had already hit this for stencils and fixed it with `DoubleSide`; the same fix applied to the solid accent
slot brought the whole marking set back.

**Fins have sections, not slab edges.** The winglets and all four tail fins were extruded outlines with
constant thickness, so the leading edge was as blunt as the middle of the blade and the trailing edge was
a square cut. `finPlate` now takes a `section` flag and builds an airfoil instead: thickness follows a
NACA-style polynomial, normalised so the peak stays at the plate's full depth, thinning to 13% at the
leading edge and 4% at the trailing one. Both ends are floored rather than allowed to close, because a
true knife edge produces zero-area triangles the renderer drops and the eye reads as a gap.

The interesting part was not the airfoil but *where along the chord each outline point sits*. The corners
of these outlines are far too sparse to carry a curve — a winglet has four points and all four are either
a leading or a trailing corner — and reading chord position off the geometry failed twice. Normalising raw
Z breaks on sweep, since the winglet's leading edge runs 29% of chord from root to tip and would hand the
whole leading edge nearly full thickness. Scanning each point's own height for the two edges sounds better
and still fails: it cannot see behind a root edge that is itself sloping, so on the dorsal fin every point
along the root chord lands on the scan's own lower bound and returns t=0, which just moves the blunt edge
to the root. What works is reading the chord position off the outline's **winding**, which every caller in
the file already writes the same way round — corner 0 leading at the root, corner 1 trailing at the root,
then up the trailing edge, across the tip and back down the leading edge. The winding has no such
degeneracy: a side is either an edge or a chord, and it says so by where it sits in the list.

Sectioning the fins broke their markings, which is how the shared `sectionSurf()` helper came about. A mark
laid on a constant-thickness plate can be a flat patch, but a mark on a sectioned fin has to follow the
surface or it floats off the thin parts and buries in the deep ones — the old winglet plate sat just
forward of the trailing edge, precisely where the section is thinnest, which is why it read as a block
hovering beside the fin. Three fins now carry marks, so the face transform is computed once from the same
outline and options the plate was built from rather than re-derived inline each time; the first two
callers had each copied it, and one had already drifted to a half-thickness that only agreed by luck.

**Stencils.** Eight decals — NO STEP, DANGER, CAUTION, hazard chevrons, airframe serial,
walkway arrow, rescue hoist point, panel ID — drawn with Arial Narrow Bold, committed as PNGs
under `textures/decals/`, and then eroded, because legible text is not something a grime
texture can contain. The first erosion pass was too strong and "NO STEP" read as "NO ST"; a stencil you cannot read
is damage, not weathering, so the ink is now kept near-opaque and knocked back with fine
pinholes plus edge-weighted flaking. Stencils are the one thing on the ship with real UVs:
`Spec` gained a `uv` channel and `stencil()` records the patch's parametric coordinates, so a
texture can be laid over a conformal patch. Two placement bugs worth naming: the port wing is
built by mirroring the starboard parametrization, which reverses surface handedness and read the
text backwards on one wing until U was flipped for that side; and the walkway arrow pointed
across the spine until its two parametrization arguments were swapped to rotate the decal a
quarter turn. Patch aspect is matched to the source image, or the letters squash.

**file:// needs a server.** Chrome will not upload a `file://` image into a WebGL texture — it
is blocked as cross-origin — so double-clicking the HTML requested twenty-odd maps, failed every
one, and spammed CORS errors while the hull quietly rendered bare. The texture layer is now
switched off up front on `file:` rather than failing per map, so the page still loads and still
reads as a ship (9,894 tris, zero console errors) instead of half-working. The count is the same
over http — the texture layer is a set of maps, not geometry. Textures total 4.5 MB across 27
files; provenance and licences are in `textures/SOURCES.md`, including the seven downloaded
sets that were inspected, rejected for looking synthetic, and deleted.

**Parts (14).** Body, Canopy, Wing_L, Wing_R, Aileron_L, Aileron_R, Flap_L, Flap_R, Engine_L, Engine_R,
Exhaust_L, Exhaust_R, Gun_L, Gun_R. Pivots: CG for Body, front hinge for Canopy, root leading edge for the
wings, hinge axes for ailerons/flaps, intake lip for the engines, nozzle exit for the exhausts, pylon root
for the guns.
**Animation.** Buttons Idle / Bank Left / Bank Right. Idle is a seamless 2 s loop (pose at t=0 equals t=2
exactly) with exhaust pulse, nozzle light, hover bob and roll wander. Each bank runs 0.80 s: 30° roll,
differential ailerons, flaps down, yaw and slide into the turn, then return.
**Detail-pass bugs.** Four real defects surfaced once detail got dense, each found by cropping a render
rather than by reading code. `toGeometry` looped over a hardcoded six material slots, so adding a seventh
silently discarded every triangle tagged with it — the whole rivet population vanished with no error.
Fasteners had been assigned near-mirror bare metal, which reflected the cool softbox panels and turned
every head into a cyan pinpoint; real fasteners on a painted airframe are painted, so they now carry their
own low-reflectance slot and read as relief. Hinge barrels were swept from a ring mapped onto itself,
producing zero-area quads. And recessed equipment plates were filled with the darkest material, reading as
holes punched through the hull rather than as flush panels.
**Camera.** Seven preset framings, each auto-fitted by iterating the distance until the hull just fills
the frame. The scene also takes direct input: drag to orbit, scroll to zoom, double-click to snap back to
the current preset, and pinch to zoom on touch. Orbit offsets are layered on top of the preset framing
rather than replacing it, so a preset button always returns to a known composition, and the fit always
solves at zoom 1 so a resize re-frames correctly without throwing away where the user has taken the
camera. Two edges needed care: the top-down preset sits essentially on the +Y pole, where a normal polar
clamp tilts it off vertical, so the clamp yields to the base direction; and dragging into that pole used to
bank an offset it could not use, leaving the camera sticky until the user dragged back far enough to
unwind it, so the accumulated offset is now clamped to the range the clamp can actually reach.
**The intakes were sealed shut, and the seal was not in the duct.** Each engine mouth read as a hole
punched in the block rather than as a duct, and the reason was a surface nobody was looking at: the
nacelle loft capped its own front ring with a flat `UndersideSlate` fan, and that fan sat **0.004
behind the intake lip**. So the first thing behind the rim was a flat dark plate spanning the whole
opening, and everything authored to be seen inside it was unreachable — including the duct's own rear
cap, and the compressor face built deeper still, which had been invisible from the day it was written.
Two sealed mouths, one of them hiding a part.

So the nose is opened and the intake is built as one assembly that fills the hole it leaves: a face
plate with a hole in it, a lip **rolled** forward off that hole rather than laid flat on the face (a
flat annulus with both its rings at the same z reads as a frame glued to the skin however metal it
is), an unsealed duct converging slightly so its wall changes angle to the light along its length,
and a fan at the bottom. `Engine_*_Compressor` is gone: the fan replaced it, and leaving it would
have been the same fault again, dead geometry nobody can see.

**The first fan was a disc, and it was wrong twice over.** It was built as concentric bands in value
breaks rather than shapes, on the reasoning that at the framings that show the intake it is about 20 px
across and modelled blades would alias into moiré. Both halves of that were wrong. The value breaks
let the skin's panel seams and rivet rows run straight across it — the skin maps are sampled triplanar
from ship space at a per-material weight, `MachinedAlloy` carries one at 0.50, and on a surface a few
tenths of a ship unit across a seam lands in the middle of it. `?notex` proved the attribution in one
render: the page's own hook zeroes the photographic terms, and the seam cross and every rivet vanished
with them, which also cleared the procedural per-panel tone break, since that is not behind the hook.
And "too small for blades" was a guess about legibility, not a measurement — at 26 blades the pitch is
about 20 px at the tip in the close-up, so they were never going to moiré.

So the fan is now blades. Four things had to be got right, and three of them were found by looking
rather than by reasoning:

- **The chord's angle decides whether they read at all.** The first build gave each blade a chord whose
  axial rise was 2.6× its tangential run, which puts the blade's normal on the tangential rather than
  the axial axis — so from the front every blade is a thin line and twenty-six of them are a whirlpool
  of edges. The chord now sits at 34° to the plane of rotation.
- **The chord must not fill the pitch.** At a chord that just reaches the next blade the twenty-six
  close into a solid disc with slits in it — the flat fan face this replaced, wearing a different coat.
  A flat-emissive diagnostic render settled that this was a proportion problem and not missing
  geometry: the ring came out complete and evenly spaced. The chord now covers 0.72 of the pitch.
- **The spinner's rim has to sit behind the blade roots.** Built flush with them, twenty-six roots
  crossed it and the silhouette came out sawtoothed. A short collar running aft of the roots hides the
  rim, so the blades grow out of the spinner's flank.
- **The fan is machinery, so it got its own material.** `FanAlloy` is machined like `MachinedAlloy`
  with the skin term at zero. Zeroing the weight on `MachinedAlloy` itself would have been a smaller
  diff and would also have stripped panelling from the nozzle ring, the tail trim band, the canopy
  rails, every polished leading edge and the nose shoulder.

The blades are built in their own spec, because each is a closed solid and `orientOutward` can settle
their winding from the signed volume — worth more here than anywhere else, since a blade's rings are
cross-sections perpendicular to the radius and neither winding rule above was derived for that shape.
The mirror-then-flip is one helper applied to both specs, so the intake and the blades cannot drift
apart.

**Verified against the committed build.** Nine views re-rendered at identical settings on hardware
(ANGLE/NVIDIA Vulkan, RTX 5060 Ti): `gamecam`, `side`, `rear34`, `bankCam`, `exhaust`, `top` and
`below_horizon` are **pixel-identical**; `front34` differs by 39 px in an 8×11 box at the port intake;
`intake` by 6,792 px (0.63%), all inside the mouth. 63,738 → 67,002 tris, 17 → 18 materials, zero
console errors.

**Two things the intakes taught.** (i) *A duct's wall faces the axis, not outward.* Every other
surface in this file is wound outward and `addMesh` settles the winding from the spec's signed volume;
a cavity is the one surface whose correct facing is the opposite, so the intake is wound by hand and
added `solid: false`. Two rules fall out of `cross(v1-v0, v2-v0)` for a loft whose points run
counter-clockwise — a ring that **grows** along the step faces forward, and a ring that moves **aft**
faces outboard — so a cavity is lofted aft-to-forward and a proud surface forward-to-aft. Get one
backwards and the surface is simply culled, which looks exactly like the old flat mouth. (ii) *Build
one side and mirror it, don't build each side.* Negating x is orientation-reversing, so a loop written
`x * side` comes out indexed in the opposite direction to the mirrored nose ring it has to meet. The
first version did that and the port plate's quads twisted into a pinwheel. Nothing in a render said so;
the measurement did — the port plate's normals averaged **-0.53** forward against the starboard's
**-0.72**, and 3,542 of its 3,888 vertices were not the starboard's mirror. Both numbers are equal now.
Mirroring a finished mesh and its winding together is the whole fix.

**The gun pods were hollow, and the hole was not in the pods.** Both cannon pods read as open tubes
from ahead — the warm shape behind the barrels is not a surface, it is the view straight through a
missing forward bulkhead to the far side of the ship, panel seams and rivets and all. Measured on the
live scene, **40 of 40** front-bulkhead triangles faced the wrong way on *both* pods, while all 320
wall triangles and all 40 aft-cap triangles were correct.

The cause was one line of shared geometry. `capFan` emitted both ends of a loft with the same index
order, `tri(c, v[j], v[j+1])`, and a fan written that way carries the ring's own winding sign — so it
agrees with the walls at one end and opposes them at the other. **One end of every capped loft in the
file was inside-out.** A directed-edge audit found the same seam in **25 of 39** closed meshes: hull,
wings, control surfaces, canopy, exhaust throats, intake vanes, fan blades, and the pods. Only the
pods had an inverted cap facing the camera, which is why this was the one anyone saw.

The safety net did not catch it because it cannot. `orientOutward` settles a spec's winding from its
signed volume, and a volume over an inconsistently-wound solid is a near-cancellation — **0.014**
measured where the true figure was **0.090** — so its sign came out an accident of where the part
happened to sit in world space. On the starboard pod that accident preserved the defect; on the port
pod the x-negation reversed everything, the volume went negative, and the flip repaired the walls and
landed the front cap in the same wrong place. Reversing the *start* fan is correct for every
combination of winding and step direction, which is what makes it safe on a mirrored build: there
walls and caps land inboard together, the spec is consistent, and the oracle works. **0 of 37** closed
meshes carry a seam now.

**A hole is a bad thing to leave one check for.** `tools/shot.mjs` ends every run with a winding audit
and exits 1: a closed mesh wound consistently has every directed edge `(a→b)` matched by exactly one
`(b→a)`. Reintroducing the bug flags 21 of 37 closed meshes with both pods among them. Only closed
meshes are judged — an open surface has boundary edges by construction — but open ones are counted and
reported, so a mesh that quietly stops being closed is visible too.

**A pod is a shoulder, not a slab.** Closing the bulkhead stopped the hole but the pod still read as a
flat plate flanking the nose. Three reshapes of `GUN_TAB` were rendered from one identical camera — an
ogive, a bulb, and the chisel that was chosen — so the shape was picked by looking rather than by
description. Its forward section is machined alloy under the pod's existing z-threshold, which the
reshape widens; that was raised and accepted, the gun mount being machinery in the same reading that
gives the fan its own slot.

**The muzzle is a bore, so the barrel stays open.** A closed solid occludes its own interior, so a cap
across the mouth hides the bore: the barrel loft now stops at the rim, runs muzzle-to-pod — the
direction a proud surface wants, and the opposite of the order its stations are written in — and is
added `solid: false`, because an open surface has no volume for `orientOutward` to read and the loft's
direction is what settles its winding. The bore is a hand-wound cavity in its own spec, one chain doing
three jobs: an aft-to-forward wall at constant radius, a *growing* annulus for the face, and
`capForward` for the floor. **80/80 wall, 80/80 annulus and 40/40 floor triangles face correctly on
each side** — and they only do so because `barrelRing` walks the mirrored ring backwards, since a bore
built for a counter-clockwise ring came out inside-out on the port side while the starboard one was
right. Nothing at normal render size shows that.

**Verified.** Seven views re-rendered before and after at one clock on hardware (ANGLE/NVIDIA Vulkan,
RTX 5060 Ti): the winding fix moved 0.00–0.09% of pixels per view, the most on `front34`, and that
change is the pod fronts closing; the gun reshapes moved a further 0.24% there and 0.00% at the
nozzles. Zero console errors throughout.

**Time and iterations.** ~40 minutes wall clock for the base ship, then a further detail pass across 10
render-and-fix rounds. Fixed along the way: a NaN in a decal sampler, part pivots applied twice, fin cant
shearing about Y=0, belly details above the centreline, a nacelle taller than the fuselage, an intake
poking through its own cowl, mirror-identical rather than differential aileron deflection, and the four
detail-pass defects above.
**With more time:** decal LOD. Three items formerly listed here have since landed and are no longer
outstanding: baked cavity/curvature (`vCav`, a mean curvature read off the vertex Laplacian, worn
into the recess-darkening and edge-burnished terms), heat shimmer off the nozzles (a composite-pass
refraction driven by the same throttle pulse), and the wing-flex vertex shader (`uFlex`, shared by
the skin and the tip lamps). The triangle and material counts above were re-measured against the
current file rather than carried forward.