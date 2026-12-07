# KESTREL-VII — procedural bullet-hell fighter
**Design idea.** A twin-thrust interceptor composed for a top-down shooter: chiselled nose with a painted
flash, twin cannon pods flanking it, faceted bubble canopy, then two shoulder engine blocks that carry the
cranked swept wings, canted fins and dorsal intake slots, ending in twin nozzles. From above it reads as a
symmetric arrow; amber markings against cyan exhaust keep the silhouette legible on a dark field.
**Build.** One HTML file, three.js r160 from a CDN, no assets. Every vertex comes from in-script lofts,
rounded profiles, plates and conformal decal patches; crease-angle normal splitting keeps panels hard and
curves smooth. Studio = five fixed lights plus a PMREM environment baked from script-built softbox panels;
an in-script bright-pass/blur/ACES composite draws the backdrop and bloom, identically for every render.
**Budget.** 11,676 triangles; 6 PBR materials — HullCeramic, UndersideSlate, MarkingAmber, MachinedAlloy,
CanopyGlass, ExhaustGlow (additive emissive). Markings are material zones plus decal patches: no text,
logos or real-world insignia. Choices noted: flaps exist as extra named parts, and the guns are nose-flanking
pods rather than underwing so they stay visible from directly overhead.
**Parts (14).** Body, Canopy, Wing_L, Wing_R, Aileron_L, Aileron_R, Flap_L, Flap_R, Engine_L, Engine_R,
Exhaust_L, Exhaust_R, Gun_L, Gun_R. Pivots: CG for Body, front hinge for Canopy, root leading edge for the
wings, hinge axes for ailerons/flaps, intake lip for the engines, nozzle exit for the exhausts, pylon root
for the guns.
**Animation.** Buttons Idle / Bank Left / Bank Right. Idle is a seamless 2 s loop (pose at t=0 equals t=2
exactly) with exhaust pulse, nozzle light, hover bob and roll wander. Each bank runs 0.80 s: 30° roll,
differential ailerons, flaps down, yaw and slide into the turn, then return.
**Time and iterations.** ~40 minutes wall clock, 7 render-and-fix rounds. Fixed along the way: a NaN in a
decal sampler, part pivots applied twice, fin cant shearing about Y=0, belly details above the centreline,
a nacelle taller than the fuselage, an intake poking through its own cowl, mirror-identical rather than
differential aileron deflection.
**With more time:** baked AO/curvature in the hull material, nozzle petal geometry and heat shimmer,
decal LOD, and a wing-flex vertex shader.
