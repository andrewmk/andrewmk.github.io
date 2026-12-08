---
id: kestrel-intake-assembly
type: submodule-design
status: draft
title: Kestrel engine intake assembly
---

## Responsibility

The twin shoulder intakes on the KESTREL-VII scene (`kestrel/build_fighter.html`, `buildEngine()`).
Owns the contract that an engine mouth is a **duct you can look into** — not a dark opening — and the
two geometry rules that keep it that way.

## Boundary

Inside `buildEngine()`: the block's nose ring, the intake assembly that fills the hole an opened nose
leaves, and nothing else. Out of scope, by decision: the **dorsal intake slot** on top of each block
and its splitter vanes, which are decal mouths on solid geometry and read flat-black in the same way
but are a different fault; and the warm cast `MachinedAlloy` picks up from the PMREM softbox.

## Invariants

**The nose must stay open.** The nacelle loft has no `capStart`. Its front ring used to be fanned shut
with a flat `UndersideSlate` plate sitting 0.004 behind the lip, and that plate is what made the mouth
read as a hole: everything authored to be seen inside it — the duct, and a compressor face built
deeper still — was unreachable. The intake assembly closes the opening instead.

**Nothing may close the mouth.** The duct's rear ring carries an annulus out to the ring itself and a
short throat and dark floor behind it, so the space behind the fan reads as depth. What that invariant
forbids is a cap at the *lip*, or any surface close enough to the mouth to read as a plate laid across
it — which is the defect this assembly exists to remove. A floor well behind the fan is not that, and
is required: without one the throat opens into the nacelle's inside, and the nacelle loft is
front-sided, so the eye falls through it.

**The fan is round in a rectangular duct.** Every zone is a circle inscribed in the duct's rear ring,
not a scaled copy of its rounded rectangle — concentric rounded squares read as a badge, not as a fan.

**The fan is blades, and the chord is what makes them read.** Each blade is a lofted plate whose chord
sits at a stagger angle to the plane of rotation. That angle is the one number that decides whether the
fan reads: a chord lying *in* that plane has its normal along the axis and shows a broad lit face from
the front, while a chord standing *out* of it has its normal tangential and shows a thin line — twenty-six
of which look like a whirlpool of edges. The first build put the axial rise well above the tangential run
and got exactly that. Two more numbers carry the rest: the chord covers 0.72 of the blade pitch, because
at 1.0 the blades touch and the fan closes into a solid disc with slits in it; and the spinner's base
carries a short collar running aft of the blade roots, because without it the roots cross the rim and
the silhouette comes out sawtoothed.

## Machinery carries no panelling

The weathering pass gives each material its own weight per photographic term, and the skin maps are
sampled triplanar from `aShip`. `MachinedAlloy` carries them at 0.50, which is right for the hull and
the nacelles — it reads as machined panelling — but the fan face is a few tenths of a ship unit across,
so the same seams land straight through it and it reads as skin rather than as machinery.

**The rotating assembly gets its own slot rather than sharing one.** `FanAlloy` is machined like
MachinedAlloy with `skin: 0`. Zeroing the weight on MachinedAlloy instead would be a smaller diff, and
would also strip panelling from the nozzle ring, the tail trim band, the canopy rails, every polished
leading edge and the intake nose shoulder — six other surfaces the fan's fault was never about.

This is a per-material decision, so it holds for any future machinery surface: anything small enough
that a ship-space panel seam would cross it needs its own slot. `toGeometry` derives its groups from
`MATS.length` rather than a fixed count, so adding a slot cannot silently drop triangles — which is the
failure that lost the whole rivet population when the seventh slot was added.

## The two winding rules

Every surface in this file is wound outward, and `addMesh` settles a spec's winding from its signed
volume. **A duct is the exception**: its wall must face the axis to be seen from the mouth, so the
intake is wound by hand and added `solid: false`. Expanding `cross(v1-v0, v2-v0)` for a loft whose
points run counter-clockwise:

| rule | consequence |
|---|---|
| facing.z ~ -(r1 - r0) | a ring that **grows** along the step faces forward |
| facing.xy ~ (z1 - z0) | a ring that moves **aft** along the step faces outboard |

So a cavity is lofted aft-to-forward and a proud surface forward-to-aft. Get one backwards and the
surface is culled — which looks exactly like the original flat mouth, so it fails silently.

## Build one side and mirror it

The port intake is the starboard assembly mirrored, and **negating x is orientation-reversing**: a
loop written `x * side` comes out indexed in the opposite direction to the mirrored nose ring it has
to meet, and the band between them twists. So the whole assembly is built in one canonical frame —
the starboard one, where the rules above were derived — and mirrored once at the end, positions and
winding together.

A twisted plate does not announce itself in a render at 30 px. It was found by measurement: the port
plate's normals averaged -0.53 forward against the starboard's -0.72, and 3,542 of its 3,888 vertices
were not the starboard's mirror. Both figures are equal now, and that pair — mean normal-z per
material, and a sorted mirror comparison of the two vertex sets — is the check to repeat if this
assembly is ever reworked.

The mirror-then-flip is one helper applied to both specs the assembly produces — the intake and the
blades — so the two cannot drift apart. The blades are built in their own spec because each is a closed
solid: `orientOutward` settles their winding from the signed volume, which is worth more here than
anywhere else in the assembly, since a blade's rings are cross-sections perpendicular to the radius and
neither rule above was derived for that shape.

## Unconfirmed

- `status: draft` — this spec is new and has not been reviewed as a document. The behaviour it
  describes was confirmed by the user before it was built.
- The repo has no other spec. This is the first node; `kestrel/report.md` remains the build narrative
  and is not indexed by the spec graph, so nothing links to it from here.
- The fan does not rotate. That was settled with the user and left alone; nothing here assumes it.

## Deferred

The rivet rows that run across the **duct wall** are the same skin term at `UndersideSlate`'s weight of
0.70. On a wall they read as a weld seam rather than as a mistake, so they stay; the user scoped the
complaint to the fan disks.