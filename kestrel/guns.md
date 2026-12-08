---
id: kestrel-gun-assembly
type: submodule-design
status: draft
title: Kestrel cannon pod assembly
depends-on: ["kestrel-geometry"]
tags: ["geometry"]
---

## Responsibility

The twin cannon pods flanking the nose (`kestrel/build_fighter.html`, `buildGun()`, `GUN_TAB`).
Owns two shape decisions and one construction requirement that the rest of the file's conventions
do not settle on their own. The winding rules they depend on belong to `kestrel-geometry`.

## The pod is a shoulder, not a slab

The pod's forward end is a **chisel**: a blunt station stepped ahead of the one the barrels leave
from, pulled in on every side. Without it the pod's forward section is the same as its middle and
the part reads as a flat slab flanking the nose — the barrels look stuck to an end plate rather
than growing out of a fairing.

**An ogive and a bulb were rendered and rejected.** Both were built as candidate `GUN_TAB` tables
and shot from one identical camera; the chisel was chosen for its smaller change to the ship's
established nose silhouette. The taper is a decision, not an oversight, so a future pass should not
"smooth it out" without re-rendering the alternatives.

`xOuter` never drops below the outboard barrel's radius at the station the barrels cross, so no
barrel leaves the pod through its own shoulder.

**The forward band is machined, and that is intended.** A z-threshold sends any pod band forward
of −2.00 to `MachinedAlloy`, so the reshaped nose puts more of the pod in that slot and it reads
warm against the painted hull. This was raised and accepted: the gun mount is machinery, in the
same reading that gives the fan and the nozzle ring their own slots.

## The muzzle is a bore, so the barrel stays open

Each barrel ends in a recessed bore rather than a capped disc. That has a consequence the rest of
the file does not: **a closed solid occludes its own interior**, so a cap across the mouth hides
the bore. The barrel loft therefore stops at the rim with no cap there.

Forfeiting that cap forfeits `orientOutward` for the barrel spec — an open surface has no signed
volume to reason about — so the loft is run **forward-to-aft**, the direction `kestrel-geometry`
prescribes for a proud surface, and added `solid: false`. It used to run pod-to-muzzle and only
looked right because the safety net flipped it afterwards.

The bore itself is a hand-wound cavity in its own `solid: false` spec: one chain doing three jobs
— aft-to-forward at constant radius for the inward-facing wall, a *growing* annulus at the muzzle
plane for the face — plus `capForward` for the floor.

## Both sides, one frame

`barrelRing` walks the mirrored ring backwards so a bore built once holds on both sides. Without
it the port bore came out inside-out while the starboard one was right, which is the failure
`kestrel-geometry` describes and which no render at normal size shows.

## Deferred

- `buildGun` is still built per side rather than built once and mirrored, the way
  `kestrel-intake-assembly` does it. With the cap rule corrected `orientOutward` now settles a
  mirrored side correctly, so the pattern is no longer needed here for correctness — only for
  consistency with the intakes.

## Unconfirmed

- `status: draft` — new, and not yet reviewed as a document.
- The warm `MachinedAlloy` saddle now sits between the barrels at the pod's shoulder. It was
  accepted as the cost of widening that band, but it has not been looked at in isolation.