# kestrel/tools

Development tooling for the KESTREL-VII scene. Nothing here is needed to view the ship —
`build_fighter.html` is self-contained — and none of it is loaded by the page.

## shot.mjs — headless renders

Screenshots the live scene so a change can be checked by looking at an image rather than by
reasoning about a shader. The scene already exposes `window.RENDER` (`freeze`, `setPose`,
`setView`, `draw`, `hideUI`, `orbit`, `stats`), and the navigation strobe runs off
`anim.clock` rather than wall-clock time, so a shot taken at a named clock is the same frame
every run. That determinism is what makes a before/after comparison mean something.

```sh
node tools/shot.mjs                       # all seven views + a below-horizon shot
node tools/shot.mjs --views side,rear34   # a subset
node tools/shot.mjs --clock 0.03          # strobe at its plateau
node tools/shot.mjs --out renders/after   # a second set to diff against
node tools/shot.mjs --bank 0.4            # mid-bank
node tools/shot.mjs --no-winding          # renders only, skip the audit
node tools/shot.mjs --help
```

Writes `<out>/<view>.png` plus a `manifest.json` carrying the clock, the resolved camera
direction, a hash of the canvas pixels, the rasteriser, the winding audit, and any console
or page errors. Exits 1 if the audit finds an inverted patch.

### Why the pose is set before the camera is framed

`setView()` ends in `fitDistance()`, which measures the ship's world bounding box to solve
for a camera distance — so the framing depends on the pose the ship is in at that instant,
and `applyPose()` sets that pose from `anim.clock`. Until something is frozen the rAF loop
advances that clock, so framing first and freezing second fits the camera to whatever
animation time the load happened to reach.

That is not a theoretical concern: it put two runs of identical code up to 170/255 apart,
more than most of the effects this harness exists to measure, and the difference showed up
as thin lines along every edge of the ship with the flat areas untouched. The harness now
freezes and sets the pose before any view is framed. Each PNG's manifest carries a canvas
hash so two runs can be checked for agreement rather than assumed to.

```sh
node tools/shot.mjs --out renders/a
node tools/shot.mjs --out renders/b
python3 -c "import json;a=json.load(open('renders/a/manifest.json'));b=json.load(open('renders/b/manifest.json'));print([s['hash'] for s in a['shots']]==[s['hash'] for s in b['shots']])"
```

### Rendering is hardware

Chromium answers a GPU request it cannot honour by falling back to SwiftShader without a
word, so the backend is an explicit flag (`--angle`, default `vulkan`) and the rasteriser is
read back off the page through `WEBGL_debug_renderer_info` and **asserted**. A software
rasteriser aborts the run with exit 1 rather than producing slow, subtly different images
that read as a scene regression.

This is not theoretical. On an RTX 5060 Ti, the same eight shots take **3.96 s** on the GPU
and **134.93 s** on SwiftShader — 34× slower — and `--angle gl` on that machine silently
resolves to SwiftShader anyway. `--angle vulkan` is the one that reaches the driver.

```sh
node tools/shot.mjs --angle gl             # aborts: rasteriser is software
node tools/shot.mjs --allow-software       # deliberate opt-in, warns on stderr
```

Playwright is not a dependency of this repo, which has no `package.json` and stays that way.
Point at an existing install; a node_modules directory, the package itself, or a bun
`.bun/playwright@<ver>/node_modules/playwright` store all work:

```sh
KESTREL_PLAYWRIGHT=/path/to/node_modules node tools/shot.mjs
node tools/shot.mjs --playwright /path/to/playwright
```

### Isolating one light: `--lamps off`

The exhaust pulse and the nav strobe are both functions of `anim.clock`, so two shots at
different clocks cannot separate them. `--lamps off` removes the two nav PointLights from
the scene at an otherwise identical clock, so an on/off pair isolates their contribution:

```sh
node tools/shot.mjs --views side --clock 0.03 --lamps on  --out renders/diag/on
node tools/shot.mjs --views side --clock 0.03 --lamps off --out renders/diag/off
```

The lights are **detached, not zeroed**. `frame()` calls `applyPose()` on every rAF tick
whether or not the clock is frozen — `freeze()` only stops the clock advancing — so a light
left in the scene has its intensity restored to `NAV_LIGHT * strobe` before the screenshot
is taken, and the pair comes out pixel-identical. A detached light keeps taking that
assignment harmlessly and is simply not in the render.

### Framings the HUD cannot reach

All seven presets in `VIEWS` sit above the horizon (`dir.y` > 0), so the underside of the
ship is only reachable by dragging the camera under it. The harness does that with real
pointer events — `orbit.el += dy * rotSpeed` and `orbitDir` reads `phi - el`, so dragging
*up* pushes phi toward `maxPhi`. `--no-below` skips it.

The same trick reaches framings too close for any preset. `intake` is one such, and it is the
reason `--views intake` exists: the whole-hull presets put a 0.30-unit engine mouth at about
30 px, which is too small to judge whether a duct has depth in it.

```sh
node tools/shot.mjs --views intake --out renders/after
```

**These are not `VIEWS` entries, and must not become them.** Every key in `VIEWS` becomes a HUD
button, so adding one changes what the page shows a visitor in order to serve a diagnostic. `CLOSEUPS`
maps a harness-only name to a base preset plus pixel drags and a wheel total, and the views loop
resolves it separately from the page's own list.

The camera cannot be placed from outside — `window.RENDER.orbit()` is a getter — so a close-up is
driven with the real events a hand produces: a drag to aim, a wheel to zoom to `ORBIT.minZoom`.
Because it is driven that way, **where it lands depends on how far the pole clamp lets the drags
carry**, so every shot records the `az`/`el`/`zoom`/`dir` it actually resolved to rather than
asserting the numbers asked for. Compare two runs by those fields, not by the ones in `CLOSEUPS`.

The target stays the hull's centre, so the mouth sits off-axis rather than centred. That is fine for
a diagnostic, because the point is to crop it: render at `--width 3840 --height 2880` and crop, which
is how the intake defect was found and how the fix was measured.

### The winding audit

Every run ends by walking the scene and checking each **closed** mesh: a mesh wound consistently
has every directed edge `(a→b)` matched by exactly one `(b→a)`, so a mesh where two faces cross a
shared edge the same way round carries an inverted patch, and back-face culling then eats one of
those faces. The run exits 1.

This exists because of a defect nothing else could have caught. `capFan` wound both ends of a loft
with one index order, which cannot face both ends out, so one end of every capped solid was
inside-out — and the safety net meant to settle winding, `orientOutward`, reasons from a signed
volume, which over an inconsistently-wound solid is a near-cancellation whose sign depends on where
the part sits in world space. The forward bulkhead of both gun pods stayed culled at once. The
geometry was well-formed, the materials were fine, the shader was not involved, and a render was the
only thing that showed it. Reintroducing the bug flags 21 of 37 closed meshes, both pods among them.

**Only closed meshes are judged.** A decal, a duct, or the uncapped gun barrels has boundary edges
by construction, and on an open surface no edge count can say which way is out. Those are counted
and reported rather than dropped, so a mesh that quietly stops being closed is visible.
## export.mjs — the glb

The ship is generated code: there is no model file in the repo to convert, because the geometry,
the materials and the weathering only exist once `build_fighter.html` has run. This drives the page
in headless Chromium and asks it for the file — `tools/bake.js` is the half that runs inside the
page. The contract it works to is `export.md`; this section is only about operating it.

```sh
node tools/export.mjs                          # → export/kestrel.glb
node tools/export.mjs --dump                   # also both atlases as PNGs
node tools/export.mjs --atlas 2048 --mr 1024   # a smaller, faster run
node tools/export.mjs --out /tmp/k.glb
node tools/export.mjs --help
```

Writes `export/kestrel.glb` and prints what went in: mesh count, triangle total, island count,
density, which slots baked and which were dropped. Those counts are the check that the mesh layer
did not change under the exporter — the ship is 66,406 triangles today, and a run that reports
something else has found something.

Playwright resolves the same way `shot.mjs` resolves it:

```sh
KESTREL_PLAYWRIGHT=/path/to/node_modules node tools/export.mjs
```

### The file is checked by reading it back

`--dump` writes the atlases beside the `.glb`, because a baked noise image can be looked at
directly and an atlas that is nine tenths black is obvious in a second. It was: the layout's
dominant-axis argmax had an inverted branch, which projected a third of the triangles edge-on so
they painted nothing, and **every number the run printed was still correct** — 9% of the island
area painted where it should have been 30%. A black atlas is the only signal, which is why the
dump exists.

The stronger check is the round trip: load the `.glb` back with `GLTFLoader` and render it, then
compare against `shot.mjs` from the page's own camera direction. Two things that look like export
bugs are not — the `NO STEP` stencils read mirrored from above in the live scene too, and the
exported hull is darker than a page render because the page has a studio the viewer does not.
