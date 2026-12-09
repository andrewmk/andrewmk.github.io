---
id: kestrel-exhaust-shimmer
type: submodule-design
status: draft
title: Kestrel exhaust heat shimmer
tags: ["shimmer", "composite"]
---

## Responsibility

The refraction the exhaust plumes bend, in the bloom composite of `kestrel/build_fighter.html`
(`compMat`, `hazeWarp`, `hazeInFront`). Owns the contract that the shimmer moves **only what is seen
through the gas**, and the two descriptions of the plume that have to agree for that to hold.

## Boundary

Inside the composite pass: the screen-space cone, the depth gate, and the axis stations they read.
Out of scope, by decision: the backdrop gradient, the bright-pass/blur bloom, ACES and the film grain,
which share the pass but are not refraction; and the plume geometry itself (`buildExhaust()`), which
is the thing described rather than the effect.

## Invariants

**Refraction is depth-ordered.** A density gradient bends light that passed through it, so a surface
nearer the camera than the gas must not move, however much of the hull the cone happens to cover on
screen. The screen-space cone decides *where* the shimmer may act; `hazeInFront()` decides *whether*
it acts, by comparing the pixel's unprojected surface against the plume's axis along that pixel's
view ray.

Without the gate the effect is anchored to the screen, and the anchoring shows: from a view where the
plume trails behind the hull — `front34` above all — the cone falls across the engine blocks, the
dorsal fin and the fuselage panel network, and all of it ripples with the gas nowhere near them. It
was found by measuring the cone's footprint against the hull rather than by reading the shader, and
the views that measured clean were exactly the ones where the plume genuinely is in front.

**The footprint stays in screen space.** Rebuilding the cone as a world-space volume — real plume
geometry, or a haze-proxy depth pass — would make the region a true 3D shape and let occlusion fall
out of the depth buffers, but it throws away the width and the two fades, which are hand-set numbers
rather than anything derived, and buys nothing here: the fault was the missing depth ordering, not
the footprint. Rejected for that reason.

**The depth rides the scene target, not a second pass.** `rtScene` carries a `DepthTexture` and
three.js blits `DEPTH_BUFFER_BIT` out of its 4× multisample target into it, so the gate reads a
resolved depth with no extra geometry pass and no change to how the scene is antialiased. A separate
haze-depth target would have answered the same question for one more pass and one more resource.

**Strength is throttle-scaled travel, not a fixed offset.** The displacement is one constant times
the cone mask times `clamp(anim.pulse * 0.55, 0, 1.2)`, so the same value buys roughly 1 px per
1,000 px of window width at idle and roughly 2.3 px at full bank power — and most of what reads as
strong is that swell with throttle, not the calm moment. Scaling the constant scales the whole
envelope and keeps the swell.

The level is set by eye rather than by arithmetic, and the user settled it as *visible but subtle*
from rendered candidates at one frozen ship pose, the only difference between them being the
constant. That is the method to repeat: at this size the gap between "present" and "gone" is under
a pixel, so reasoning about the number does not settle it. It sits 58% below the value it was first
built at.

**Two descriptions of one plume.** The cone's axis is the pair of stations in `plumeAxis()` — the
nozzle exit and a station down the plume — and both restate `buildExhaust()`'s exit and plume length
as literals. Nothing checks that they agree: move the nozzle or lengthen the plume and the shimmer
keeps drawing its old cone, detached from the gas it stands in for.

## Known limitations

- **The backdrop never ripples.** The composite builds its gradient from `vUv` rather than from the
  warped lookup, so against empty sky the shimmer reads only through the bloom. Settled with the user
  as the intended behaviour rather than fixed: warping the backdrop would change how it reads, and
  the complaint was about the hull. The consequence they accepted is that from a view where the
  plume is behind the whole ship there is nothing left to refract, and the hull stays still.
- **The plume's own emission ripples.** Where the gas is drawn against sky its pixels carry
  far-plane depth, so the gate passes and the glow shifts. Pre-existing, and it reads as turbulence
  in the gas rather than as a fault.
- **Looking straight down a plume is approximate.** There the ray and the axis are nearly parallel
  and the closest point is indeterminate; the gate falls back to the nearer end of the segment.

## Unconfirmed

- `status: draft` — new, and not yet reviewed as a document. The depth-ordered behaviour it describes
  was confirmed by the user before it was built, and so was the strength level; the two limitations
  above are the ones the fix leaves standing, not ones they were asked about.