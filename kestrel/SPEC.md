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

**The duct must stay uncapped.** `loft()` takes no `capEnd` on the duct. A rear cap is a flat fan, and
a flat fan at the bottom of a mouth is the defect this assembly exists to remove.

**The fan face is round in a rectangular duct.** Every zone is a circle inscribed in the duct's rear
ring, not a scaled copy of its rounded rectangle — concentric rounded squares read as a badge, not as
a fan. It is built in value breaks rather than shapes: at the framings that show the intake the face
is about 20 px across, where modelled blades alias into moiré.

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

## Unconfirmed

- `status: draft` — this spec is new and has not been reviewed as a document. The behaviour it
  describes was confirmed by the user before it was built.
- The repo has no other spec. This is the first node; `kestrel/report.md` remains the build narrative
  and is not indexed by the spec graph, so nothing links to it from here.