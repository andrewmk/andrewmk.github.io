---
id: kestrel-export
type: submodule-design
status: draft
title: Kestrel glTF export and its baked atlas
depends-on: [kestrel-geometry]
tags: [export, glb, texture]
---

## Responsibility

`kestrel/tools/export.mjs` (the driver) and `tools/bake.js` (the half that runs inside the page):
turning a scene that only exists as the result of running `build_fighter.html` into a file that
opens in Blender. Owns two contracts — the **atlas layout** and the **bake** — and the question of
what a static file can carry of a shader-built surface.

## Why the weathering has to be baked

The hull carries no UVs, and `kestrel-geometry` owns why that is right for the render path: every
map is sampled triplanar from the `aShip` attribute. glTF has no triplanar, so skin, panel seams,
rivets, grime, oil streaking and rust exist nowhere a `.glb` can put them — an unbaked export is a
grey hull. So the exporter renders the live shader into one albedo atlas and one
metallic-roughness atlas, and the whole weathered airframe collapses to a single material.

The UV layer this adds lives on a **clone** of the scene. The live hull still carries `(0,0)` UVs
and still samples triplanar: the no-UVs decision is scoped to the render path, not overturned.

## The layout is a projection, not an unwrap

Islands are `(mesh, dominant normal axis, facing)` triples, each projected isometrically onto the
plane it faces and shelf-packed into the one atlas pair. There is no unwrapper and no dependency,
and that is affordable only because of what the bake is: the weathering is a pure function of
ship-space position, face normal and the cavity attribute, so every texel evaluates it
independently at its own 3D point and **nothing has to be continuous across an island border**.
The layout only has to be injective.

The facing half of the triple is what makes it injective — a wing's upper and lower skin share a
dominant axis and would fight over the same texels otherwise. It costs each half the whole
footprint's bounding box, and that is the price of not unwrapping.

## Invariants

**The dominant-axis argmax has to be a real argmax.** An inverted branch here is silent: triangles
whose largest normal component is not the first one land on an axis nearly perpendicular to their
own face, project to slivers, and paint nothing. The atlas came out nine tenths black, the
export reported success, and every number it printed was correct. Measured on the shipped ship:
15 of 59 ship-units² of surface painted, against 56 once the branch was right — the difference is
atlas thrown away, and it is only visible by looking at the image.

**The derived face normal is re-signed before use.** The bake rebuilds `fn` from `dFdx/dFdy`, whose
sign follows the UV frame's handedness, so a mirrored island would invert every "faces down" term.
It is compared against the interpolated vertex normal per fragment instead of being patched in
both GLSL blocks.

**No mipmaps.** Neighbouring islands are unrelated surfaces, so any mip chain blends one panel's
colour into another's and the halo shows at exactly the grazing angles a hull is looked at from.
The pad ring around each island is filled by neighbour replication instead, which is what keeps
JPEG from laying a dark fringe along every panel edge.

**Albedo is encoded, data is not.** The shader works in linear and the render target stored it so;
a glTF image is sRGB, so albedo is encoded on the way out and roughness/metalness are not.

**Density is derived, not asked for.** The atlas is a fixed number of texels and the footprints are
fixed by the geometry, so `--atlas` is the only knob on detail; the packer shrinks density until
the islands fit rather than letting the caller pick a number that cannot pack. The shipped default
is 4096² albedo against 2048² metallic-roughness, which lands the file near 10 MB — noise
compresses badly as PNG, so both go out as JPEG.

## What the file carries

The airframe at rest — named parts and all, at 1 ship unit = 1 metre — with the weathering baked
in and the stencil decals intact, since those are the one geometry with real UVs. The nav-lamp
**fixtures** are airframe and stay, lenses and all; only their PointLights go, because a light is
not geometry. Also not carried: the exhaust glow (a shader-driven effect with a per-vertex alpha
ramp) and any animation — a model file should not arrive mid-bob, so the ship is settled to rest
first.

## Unconfirmed

- `status: draft` — not yet reviewed as a document.
- The atlas PNGs are diagnostics only and are not committed; whether they should be is open.