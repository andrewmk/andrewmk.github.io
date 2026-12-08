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
node tools/shot.mjs --help
```

Writes `<out>/<view>.png` plus a `manifest.json` carrying the clock, the resolved camera
direction, the rasteriser, and any console or page errors.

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