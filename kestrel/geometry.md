---
id: kestrel-geometry
type: submodule-design
status: draft
title: Kestrel mesh-spec layer and its winding contract
tags: ["geometry", "winding"]
---

## Responsibility

The mesh layer of `kestrel/build_fighter.html`: `Spec`, `loft`, `capFan`, `capForward`,
`barrelRing`, `addMesh`, `toGeometry` and `orientOutward`. It owns one thing above all —
**which way every surface faces, and what settles it** — because every material in the file is
front-sided, so a surface wound the wrong way is not mis-shaded, it is *gone*.

## The facing rule

Expanding `cross(v1-v0, v2-v0)` for a loft whose points run counter-clockwise gives a wall
quad a normal proportional to **(Δz, −(r1 − r0))** in the (radial, axial) plane. Everything
about winding in this file follows from that one pair:

| consequence | |
|---|---|
| a ring that moves **aft** along the step faces **outboard** | a proud surface is lofted forward-to-aft |
| a ring that moves **forward** faces inboard | which is what makes a cavity work |
| a ring that **grows** along the step faces **forward** | a face annulus is walked rim-outward |

Reverse the ring's winding and every one of those reverses with it.

## The two ends of a loft cannot share an index order

`tri(c, v[j], v[j+1])` carries the ring's own winding sign, so a fan emitted that way at both
ends agrees with the walls at one and opposes them at the other. **The end fan is the one that
already agrees; the start fan is the one to reverse.** That holds for every combination of ring
winding and step direction, which is what makes it safe on a mirrored build: negating x reverses
the winding, so on the mirrored side walls *and* both caps land inboard together, the spec is
consistently wound after all, and `orientOutward` can flip it outward.

## `orientOutward` repairs a consistent spec; it does not wind one

`addMesh` settles a spec's winding from its signed volume unless it is added `solid: false`.
That oracle has two preconditions, and both are easy to lose sight of:

- **The spec must be wound consistently.** Over a solid with one inverted cap the volume is a
  near-cancellation of that cap's contribution against the solid's — 0.014 measured where the
  true figure was 0.090 — so its sign is an accident of where the part happens to sit in world
  space. This is how a defect survived a safety net that appeared to cover it.
- **The surface must be closed.** An open surface has no volume to read, so the number says
  nothing about which way is out. Anything added `solid: false` is wound by hand instead.

## Cavities, and why their solids stay open

A duct or a bore has to be *looked into*, and its wall has to face the axis rather than away
from it. Two consequences, both load-bearing:

- The cavity's chain runs **aft-to-forward**, against a proud surface, for the reason in the
  facing table.
- The solid around it must **stay open at the mouth**, because a closed solid occludes its own
  interior — a cap across a bore hides the bore. That forfeits `orientOutward` for the outer
  spec, so its winding is settled by the direction it is lofted and it is added `solid: false`.

A free-standing cap that is not a loft end gets `capForward`, which walks the loop backwards;
`capFan` is only told which end of a *loft* it is closing.

## Mirroring

Negating x is orientation-reversing, and `kestrel-intake-assembly` records what that costs when
two halves are built separately and have to meet. Two ways to keep one frame, both in use:
build the side once and mirror the finished mesh and its winding together, or — where a part is
built per side anyway — walk the mirrored ring backwards so both sides come out counter-clockwise.
`barrelRing` does the latter. A twisted or inverted plate does not announce itself in a render at
30 px; it is found by measurement.

## The guard

`tools/shot.mjs` ends every run with a winding audit and exits 1. A closed mesh wound
consistently has every directed edge `(a→b)` matched by exactly one `(b→a)`; two faces crossing
a shared edge the same way round is an inverted patch, and culling eats one of them. Only closed
meshes are judged — an open surface has boundary edges by construction, and no edge count can say
which way is out there — but open meshes are counted and reported, so one that quietly stops
being closed is visible.

This check is the reason the contract above is written down. The defect it was built for was
invisible to a shader read: the geometry was well-formed, the materials were fine, and the only
thing that showed it was a render of the nose.

## Unconfirmed

- `status: draft` — new, and not yet reviewed as a document. The contract it states was measured
  on the live scene rather than assumed, but the document itself has not been read by the user.