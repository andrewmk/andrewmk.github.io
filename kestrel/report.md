# KESTREL-VII — procedural bullet-hell fighter
**Design idea.** A twin-thrust interceptor composed for a top-down shooter: chiselled nose with a painted
flash, twin cannon pods flanking it, faceted bubble canopy, then two shoulder engine blocks that carry the
cranked swept wings, canted fins and dorsal intake slots, ending in twin nozzles. From above it reads as a
symmetric arrow; amber markings against cyan exhaust keep the silhouette legible on a dark field.
**Build.** One HTML file, three.js r160 from a CDN, no assets. Every vertex comes from in-script lofts,
rounded profiles, plates and conformal decal patches; crease-angle normal splitting keeps panels hard and
curves smooth. Studio = five fixed lights plus a PMREM environment baked from script-built softbox panels;
an in-script bright-pass/blur/ACES composite draws the backdrop and bloom, identically for every render.
**Surface detail.** Everything below is generated on the same parametric surfaces that define the hull,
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
**Budget.** 59,950 triangles; 7 PBR materials — HullCeramic, UndersideSlate, MarkingAmber, MachinedAlloy,
PaintedFastener, CanopyGlass, ExhaustGlow (additive emissive). Markings are material zones plus decal
patches: no text, logos or real-world insignia. Choices noted: flaps exist as extra named parts, and the
guns are nose-flanking pods rather than underwing so they stay visible from directly overhead.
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
**Time and iterations.** ~40 minutes wall clock for the base ship, then a further detail pass across 10
render-and-fix rounds. Fixed along the way: a NaN in a decal sampler, part pivots applied twice, fin cant
shearing about Y=0, belly details above the centreline, a nacelle taller than the fuselage, an intake
poking through its own cowl, mirror-identical rather than differential aileron deflection, and the four
detail-pass defects above.
**With more time:** baked AO/curvature in the hull material, heat shimmer off the nozzles, decal LOD,
and a wing-flex vertex shader.
