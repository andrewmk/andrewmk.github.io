#!/usr/bin/env node
/* KESTREL-VII render harness.
 *
 * Screenshots the live scene headlessly so a change to the ship can be checked by
 * looking at an image rather than by reasoning about the shader. The scene already
 * exposes window.RENDER — freeze / setPose({clock}) / setView / draw / hideUI — and
 * the navigation strobe runs off anim.clock rather than wall-clock time, so a shot
 * taken at a named clock is the *same* frame every run. That determinism is the whole
 * point: it is what makes a before/after comparison mean something.
 *
 * Usage:
 *   node tools/shot.mjs                        # every view, plus a below-horizon shot
 *   node tools/shot.mjs --views side,rear34
 *   node tools/shot.mjs --clock 0.09           # strobe at its plateau
 *   node tools/shot.mjs --out renders/after    # a second set to diff against
 *   node tools/shot.mjs --bank 0.4             # mid-bank
 *
 * Rendering is hardware, always. Chromium silently falls back to SwiftShader unless the
 * ANGLE backend is named explicitly, so the backend is a flag (--angle, default vulkan)
 * and the resolved rasteriser is read back off the page and asserted: a software
 * rasteriser aborts the run rather than producing slow, slightly different images that
 * look like a scene regression. --allow-software exists for a machine with no GPU.
 *
 * Playwright is resolved in this order, so the repo stays dependency-free:
 *   --playwright <root>  →  $KESTREL_PLAYWRIGHT  →  bare 'playwright'  →  'playwright-core'
 * A root may be the package itself or a node_modules directory; bun's content-addressed
 * store is searched too. Otherwise point at an existing install:
 *   KESTREL_PLAYWRIGHT=/path/to/node_modules node tools/shot.mjs
 */

import { createServer } from 'node:http';
import { createReadStream, readFileSync, readdirSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { mkdir, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const ROOT = resolve(HERE, '..');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.css': 'text/css',
};

/* ------------------------------------------------------------------ arguments --- */
function parseArgs(argv) {
  const a = {
    views: null, clock: 0.35, bank: undefined, width: 1200, height: 900,
    out: 'renders/out', port: 0, playwright: null, below: true, keepUI: false,
    angle: 'vulkan', allowSoftware: false, lamps: 'on', winding: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    switch (arg) {
      case '--views': a.views = next().split(',').map(s => s.trim()).filter(Boolean); break;
      case '--clock': a.clock = Number(next()); break;
      case '--bank': a.bank = Number(next()); break;
      case '--width': a.width = Number(next()); break;
      case '--height': a.height = Number(next()); break;
      case '--out': a.out = next(); break;
      case '--port': a.port = Number(next()); break;
      case '--playwright': a.playwright = next(); break;
      case '--angle': a.angle = next(); break;
      case '--lamps': a.lamps = next(); break;
      case '--no-winding': a.winding = false; break;
      case '--allow-software': a.allowSoftware = true; break;
      case '--no-below': a.below = false; break;
      case '--keep-ui': a.keepUI = true; break;
      case '--help': case '-h': printHelp(); process.exit(0);
      default: fail(`unknown argument ${arg}`, 'run with --help');
    }
  }
  if (!Number.isFinite(a.clock)) fail('--clock needs a number', '');
  return a;
}
function printHelp() {
  process.stdout.write(`shot.mjs — headless renders of the KESTREL-VII scene

  --views <a,b,c>   named views to capture (default: all seven)
                    plus the harness-only "intake" close-up, which is not a page view
                    and adds no HUD button
  --clock <s>       animation clock for every shot, so runs are comparable (0.35)
  --bank <t>        bank timeline position; omit for idle
  --width / --height  render size (1200 x 900)
  --out <dir>       where to write, relative to kestrel/ (renders/out)
  --port <n>        static server port (0 = any free port)
  --angle <backend> ANGLE backend: vulkan (default) | gl | d3d11 | metal
  --lamps <on|off>  zero the nav PointLights at the same clock, so an on/off pair
                    isolates the lamps' contribution from the exhaust pulse, which
                    runs off the same clock and would otherwise ride along in a diff
  --allow-software  accept a software rasteriser instead of aborting
  --playwright <p>  path to a playwright install
  --no-below        skip the below-horizon shot
  --no-winding      skip the winding audit (it runs after the shots by default)
  --keep-ui         leave the HUD in frame
`);
}
function fail(msg, hint) {
  process.stderr.write(`shot.mjs: ${msg}${hint ? `\n  ${hint}` : ''}\n`);
  process.exit(1);
}

/* ------------------------------------------------- playwright, resolved loosely --- */
/* This repo has no package.json and stays that way, so playwright cannot be assumed
   installed beside the file. ESM will not import a bare directory either, so a root
   the caller supplies has to be walked down to a real entry file: the package itself,
   `<root>/playwright`, `<root>/node_modules/playwright`, or bun's content-addressed
   `.bun/playwright@<ver>/node_modules/playwright`. */
function entryOf(dir) {
  let pkg;
  try { pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); } catch (_) { return null; }
  const ex = pkg.exports?.['.'] ?? pkg.exports;
  const cands = [];
  if (typeof ex === 'string') cands.push(ex);
  else if (ex && typeof ex === 'object') {
    for (const k of ['import', 'require', 'default']) if (typeof ex[k] === 'string') cands.push(ex[k]);
  }
  cands.push(pkg.module, pkg.main, 'index.mjs', 'index.js');
  for (const c of cands) {
    if (!c) continue;
    const p = resolve(dir, c);
    try { if (statSync(p).isFile()) return p; } catch (_) { /* next */ }
  }
  return null;
}

function packageDirsUnder(root) {
  const out = [];
  const isPkg = d => { try { return statSync(join(d, 'package.json')).isFile(); } catch (_) { return false; } };
  if (isPkg(root)) out.push(root);
  for (const sub of ['playwright', 'playwright-core', join('node_modules', 'playwright')]) {
    const d = resolve(root, sub);
    if (isPkg(d)) out.push(d);
  }
  let names = [];
  try { names = readdirSync(resolve(root, '.bun')); } catch (_) { /* not a bun store */ }
  for (const n of names) {
    if (!/^playwright(@|\+|-)/.test(n)) continue;
    const d = resolve(root, '.bun', n, 'node_modules', 'playwright');
    if (isPkg(d)) out.push(d);
  }
  return out;
}

async function loadPlaywright(override) {
  const roots = [override, process.env.KESTREL_PLAYWRIGHT].filter(Boolean);
  const tried = [];
  for (const root of roots) {
    for (const dir of packageDirsUnder(root)) {
      const entry = entryOf(dir);
      if (!entry) { tried.push(`${dir} (no entry)`); continue; }
      try { return { mod: await import(pathToFileURL(entry).href), from: entry }; }
      catch (e) { tried.push(`${entry} (${e.code || e.message})`); }
    }
  }
  for (const bare of ['playwright', 'playwright-core']) {
    tried.push(bare);
    try { return { mod: await import(bare), from: bare }; } catch (_) { /* next */ }
  }
  fail(
    `cannot resolve playwright — tried:\n    ${tried.join('\n    ')}`,
    'point at an install: KESTREL_PLAYWRIGHT=/path/to/node_modules node tools/shot.mjs',
  );
}

/* --------------------------------------------------------------- static server --- */
function serve(port) {
  const server = createServer(async (req, res) => {
    const rel = normalize(decodeURIComponent((req.url || '/').split('?')[0])).replace(/^([/\\])+/, '');
    const path = resolve(join(ROOT, rel || 'build_fighter.html'));
    // Refuse to serve anything above the kestrel root.
    if (path !== ROOT && !path.startsWith(ROOT + sep)) {
      res.writeHead(403).end('forbidden'); return;
    }
    try {
      const s = await stat(path);
      if (s.isDirectory()) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, {
        'content-type': MIME[extname(path).toLowerCase()] || 'application/octet-stream',
        'content-length': s.size, 'cache-control': 'no-store',
      });
      createReadStream(path).pipe(res);
    } catch (_) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    }
  });
  return new Promise((res, rej) => {
    server.once('error', rej);
    server.listen(port, '127.0.0.1', () => res({ server, port: server.address().port }));
  });
}

/* -------------------------------------------------------------- rasteriser check -- */
/* Read back what the browser actually rasterises with. UNMASKED_RENDERER is the only
   honest answer: the launch flags say what was *asked* for, and Chromium answers a
   request it cannot honour by falling back to SwiftShader without a word. */
const GLINFO = () => {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) return null;
  const d = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    vendor: d ? gl.getParameter(d.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    renderer: d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    webgl2: !!window.WebGL2RenderingContext,
  };
};
const isSoftware = r => /swiftshader|llvmpipe|softpipe|swangle|software/i.test(`${r.vendor} ${r.renderer}`);

function launchArgs(angle, allowSoftware) {
  // --ignore-gpu-blocklist keeps the driver off Chromium's blocklist; without an
  // explicit --use-angle the same driver resolves to SwiftShader anyway.
  const base = [`--use-gl=angle`, `--use-angle=${angle}`, '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization', '--disable-lcd-text', '--hide-scrollbars'];
  if (allowSoftware) base.push('--enable-unsafe-swiftshader');
  return base;
}

/* ------------------------------------------------------------------------ main --- */
const args = parseArgs(process.argv.slice(2));
const { mod: pw, from: pwFrom } = await loadPlaywright(args.playwright);
const chromium = pw.chromium || pw.default?.chromium;
if (!chromium) fail('the resolved playwright package exposes no chromium', '');

const browser = await chromium.launch({ headless: true, args: launchArgs(args.angle, args.allowSoftware) });

// Probe on a blank page first: finding out after a 62k-triangle load that the run is
// on SwiftShader wastes the load as well as the render.
const probe = await browser.newPage();
await probe.setContent('<canvas></canvas>');
const gl = await probe.evaluate(GLINFO);
await probe.close();
if (!gl) fail('the browser exposed no WebGL context at all',
  'check the driver and /dev/dri; try --angle gl');
if (isSoftware(gl) && !args.allowSoftware) {
  await browser.close();
  // Suggest a backend that is not the one that just failed — "try --angle gl" while
  // --angle gl was the failing argument is not a hint, it is a loop.
  const ALTS = ['vulkan', 'gl', 'egl'].filter(b => b !== args.angle);
  fail(
    `rasteriser is software: ${gl.vendor} | ${gl.renderer}`,
    `--angle ${args.angle} did not reach the GPU. Try ${ALTS.map(b => `--angle ${b}`).join(', ')}, ` +
    `or --allow-software if this machine genuinely has none.`,
  );
}
if (isSoftware(gl)) {
  process.stderr.write(`shot.mjs: WARNING — rendering on software: ${gl.vendor} | ${gl.renderer}\n`);
}

const { server, port } = await serve(args.port);
const outDir = resolve(ROOT, args.out);
await mkdir(outDir, { recursive: true });

const page = await browser.newPage({ viewport: { width: args.width, height: args.height } });
const errors = [], warnings = [];
page.on('console', m => {
  const t = m.type();
  if (t === 'error') errors.push(m.text());
  else if (t === 'warning') warnings.push(m.text());
});
page.on('pageerror', e => errors.push(String(e && e.message || e)));

const url = `http://127.0.0.1:${port}/build_fighter.html`;
await page.goto(url, { waitUntil: 'load' });

// The scene builds ~62k triangles of geometry and bakes a PMREM environment before it
// announces itself; wait on its own flag rather than a guessed timeout.
await page.waitForFunction(() => window.RENDER && window.RENDER.ready === true, null, {
  timeout: 60_000,
}).catch(() => fail('window.RENDER never became ready', 'open the page by hand and read the console'));

/* RENDER.ready means the script has run, not that it has finished. Every map is loaded
   by an asynchronous TextureLoader with no barrier, so a shot taken here can catch the
   hull with some of its skin, grime and stencils applied and some not — and two runs of
   identical code then differ by up to 165/255 in a pixel, which is larger than most of
   the effects this harness exists to measure. Wait for the texture count to stop moving
   instead of guessing a delay: that is the actual condition, and it costs nothing on a
   warm cache. */
async function waitSettled(label, get, { polls = 12, stableFor = 4, timeoutMs = 20_000 } = {}) {
  let last = null, steady = 0;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await page.evaluate(get);
    if (v === last) { if (++steady >= stableFor) return v; }
    else { last = v; steady = 0; }
    await page.waitForTimeout(100);
  }
  warnings.push(`${label} never settled at ${last}; shots may not be comparable`);
  return last;
}
const settledTextures = await waitSettled('textures',
  () => window.RENDER.renderer.info.memory.textures);
const settledPrograms = await waitSettled('programs',
  () => window.RENDER.renderer.info.programs.length);

const stats = await page.evaluate(() => window.RENDER.stats());
if (!args.keepUI) await page.evaluate(() => window.RENDER.hideUI());
await page.evaluate(({ w, h }) => window.RENDER.setSize(w, h), { w: args.width, h: args.height });

/* Real input events, because the camera only moves through the page's own handlers:
   window.RENDER.orbit() is a getter, so there is no way to place the camera from
   outside except to be a hand. Dragging is what the below-horizon shot already does. */
async function dragBy(dx, dy, steps = 12) {
  const cx = args.width / 2, cy = args.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(cx + (dx * i) / steps, cy + (dy * i) / steps);
  await page.mouse.up();
}
/* The wheel handler reads e.deltaY and folds it into zoom exponentially, so the total
   matters and its distribution does not. Split anyway: one very large deltaY can be
   clamped or coalesced by the compositor, and a clamped zoom is silent. */
async function wheelBy(deltaY, steps = 8) {
  await page.mouse.move(args.width / 2, args.height / 2);
  for (let i = 0; i < steps; i++) await page.mouse.wheel(0, deltaY / steps);
}

/* Harness-only framings, reached by driving those events.

   A framing here is deliberately NOT a key in the page's VIEWS: every key in VIEWS
   becomes a HUD button, so adding one would change what the page shows a visitor. This
   is a diagnostic camera, not a feature.

   The numbers are pixel drags and a wheel total, not angles, because that is the unit
   the handlers speak — and the landing spot then depends on how far ORBIT's pole clamp
   lets a drag carry. So each shot records the az/el/zoom/dir it actually resolved to
   rather than asserting the numbers asked for. minZoom is the floor: 0.30 of the
   whole-hull fit distance is as close as the page will let an outside driver get. */
const CLOSEUPS = {
  /* The port intake, looked at from just off the nose. front34 stands front-starboard;
     dragging left turns theta onto the intake axis and the wheel to minZoom brings a
     0.30-unit mouth up to a few hundred pixels — the smallest size at which a duct
     depth can actually be judged. The target stays the hull's centre, so the mouth sits
     off-axis rather than centred; that is fine here, because the point is to crop it. */
  intake: { base: 'front34', dragX: -188, dragY: -61, deltaY: -926 },
};

/* Set the clock, the pose and the camera, then force one draw. freeze() first so the
   rAF loop cannot advance the clock between our setPose and our draw. */
async function shoot(name, { clock, bank, dragUpPx = 0, aim = null }) {
  await page.evaluate(({ clock, bank, lamps }) => {
    window.RENDER.freeze();
    window.RENDER.setPose(bank === undefined ? { clock } : { clock, bank });
    /* Isolating the lamps at a fixed clock. setPose just recomputed every light
       intensity from the clock, including the exhaust pulse, so a second shot at a
       different clock cannot separate the two — this removes the nav wash and nothing
       else, which is the only way an on/off pair means "the lamps did this". Found by
       colour because window.RENDER does not expose the nav lamps: the exhaust lights
       are cyan and are deliberately left alone.

       Detached, not zeroed. frame() calls applyPose on every rAF tick whether or not
       the clock is frozen — freeze() only stops the clock advancing — so a light left
       in the scene gets its intensity restored to NAV_LIGHT * strobe before the
       screenshot is taken, and the pair comes out pixel-identical. A detached light
       keeps taking that assignment harmlessly and is simply not in the render. */
    if (lamps === 'off') {
      /* Collect, then remove. removeFromParent splices the parent's children array,
         and traverse walks that same array by index — detaching mid-walk skips the
         sibling that moved into the slot and then reads undefined. */
      const doomed = [];
      window.RENDER.scene.traverse(o => {
        const h = o.isPointLight ? o.color.getHex() : 0;
        if (h === 0x2bff62 || h === 0xff2a16) doomed.push(o);
      });
      for (const o of doomed) o.removeFromParent();
      window.__lampsRemoved = doomed.map(o => o.color.getHex().toString(16));
    }
  }, { clock, bank: args.bank, lamps: args.lamps });

  if (dragUpPx) {
    // Drag *up*: orbit.el += dy * rotSpeed and orbitDir reads phi - el, so a negative
    // dy pushes phi toward maxPhi — under the ship. All seven presets sit above the
    // horizon, so this is the only way to reach the framing the bleed lives in.
    await dragBy(0, -dragUpPx);
  }
  if (aim) {
    await dragBy(aim.dragX, aim.dragY);
    if (aim.deltaY) await wheelBy(aim.deltaY);
  }

  await page.evaluate(() => window.RENDER.draw());
  // Two frames of settle: the composite pass reads the scene target, and the textures
  // finish uploading asynchronously.
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

  const file = join(outDir, `${name}.png`);
  await page.locator('#view').screenshot({ path: file });
  /* A hash of the canvas taken in-page, recorded next to the PNG. Two runs whose hashes
     agree but whose PNGs do not have a capture problem; two whose hashes differ have a
     scene-state problem. Without this the two are indistinguishable from the outside,
     and a before/after comparison built on either is guesswork. */
  const hash = await page.evaluate(() => {
    const el = window.RENDER.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = el.width; c.height = el.height;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(el, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let h = 2166136261;
    for (let i = 0; i < d.length; i += 4) {
      h ^= d[i]; h = Math.imul(h, 16777619);
      h ^= d[i + 1]; h = Math.imul(h, 16777619);
      h ^= d[i + 2]; h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  });
  const orbit = await page.evaluate(() => window.RENDER.orbit());
  const removed = await page.evaluate(() => window.__lampsRemoved || []);
  /* az/el/zoom travel with the shot: a harness framing is reached by drags, so the only
     honest record of where the camera ended up is where it says it is. */
  return {
    name, file, hash, dirY: +orbit.dir[1].toFixed(4), view: orbit.view,
    az: +orbit.az.toFixed(4), el: +orbit.el.toFixed(4), zoom: +orbit.zoom.toFixed(4),
    lampsRemoved: removed,
  };
}

/* Freeze and set the pose BEFORE any view is framed, not inside shoot().

   setView() ends in fitDistance(), which measures the ship's world bounding box to solve
   for a camera distance — so the framing depends on the pose the ship is in at that
   instant. applyPose() sets that pose from anim.clock, and before anything is frozen the
   rAF loop is advancing the clock. Framing first and freezing second therefore fit the
   camera to whatever animation time the load happened to reach, which is different in
   every run: two runs of identical code came out up to 170/255 apart, more than most of
   the effects this harness measures. Freezing first makes the pose the same in every run,
   so the fit is too. */
async function freezeAt(clock, bank) {
  await page.evaluate(({ clock, bank, lamps }) => {
    window.RENDER.freeze();
    window.RENDER.setPose(bank === undefined ? { clock } : { clock, bank });
  }, { clock, bank, lamps: args.lamps });
}

const shots = [];
const views = args.views || stats.views;
await freezeAt(args.clock, args.bank);
for (const v of views) {
  const cu = CLOSEUPS[v];
  if (cu) {
    // A close-up starts from a real preset — its fit distance and up vector come from
    // there — and then moves the camera from that framing with input events.
    await page.evaluate(n => window.RENDER.setView(n), cu.base);
    shots.push(await shoot(v, { clock: args.clock, aim: cu }));
    continue;
  }
  if (!stats.views.includes(v)) fail(`no such view "${v}"`, `available: ${stats.views.join(', ')}`);
  await page.evaluate(n => window.RENDER.setView(n), v);
  shots.push(await shoot(v, { clock: args.clock }));
}

if (args.below) {
  // Reach below the horizon, then re-frame from there. iterated because the exact
  // pixel count depends on the view's own polar angle and on clampOrbit's reach.
  await page.evaluate(() => window.RENDER.setView('side'));
  let reached = null;
  for (const px of [520, 260, 260, 260]) {
    const before = await page.evaluate(() => window.RENDER.orbit());
    if (before.dir[1] < -0.15) { reached = before; break; }
    const cx = args.width / 2, cy = args.height / 2;
    await page.mouse.move(cx, cy + px / 2);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(cx, cy + px / 2 - (px * i) / 10);
    await page.mouse.up();
    const after = await page.evaluate(() => window.RENDER.orbit());
    if (after.dir[1] < -0.15) { reached = after; break; }
  }
  if (reached) {
    shots.push(await shoot('below_horizon', { clock: args.clock }));
    shots[shots.length - 1].reached = reached;
  } else {
    warnings.push('could not drag the camera below the horizon — the bleed framing was not captured');
  }
}

/* ---------------------------------------------------------------- winding audit ---
   A closed mesh wound consistently has every directed edge (a->b) matched by exactly one
   (b->a); two faces crossing a shared edge the same way round is an inverted patch, and
   culling then eats one of them. Only closed meshes are judged — an open surface has
   boundary edges by construction — but open meshes are counted, so one that quietly stops
   being closed is visible. Positions are bucketed because toGeometry splits vertices at
   creases by design. The contract being guarded is kestrel/geometry.md. */
async function auditWinding() {
  return page.evaluate(() => {
    const BUCKET = 1e5;
    const out = [];
    window.RENDER.scene.traverse(o => {
      if (!o.isMesh || !o.geometry) return;
      const g = o.geometry, P = g.attributes.position, I = g.index;
      const n = I ? I.count : P.count;
      if (!n || n % 3) return;
      const key = i => `${Math.round(P.getX(i) * BUCKET)},${Math.round(P.getY(i) * BUCKET)},${Math.round(P.getZ(i) * BUCKET)}`;
      const dir = new Map(), undir = new Map();
      for (let t = 0; t < n; t += 3) {
        const vs = [0, 1, 2].map(k => key(I ? I.getX(t + k) : t + k));
        for (let k = 0; k < 3; k++) {
          const u = vs[k], v = vs[(k + 1) % 3];
          if (u === v) continue;
          const dk = `${u}>${v}`;
          dir.set(dk, (dir.get(dk) || 0) + 1);
          const uk = u < v ? `${u}|${v}` : `${v}|${u}`;
          undir.set(uk, (undir.get(uk) || 0) + 1);
        }
      }
      let boundary = 0, clash = 0;
      for (const [uk, uses] of undir) {
        if (uses === 1) { boundary++; continue; }
        const [u, v] = uk.split('|');
        // every use running one way means the faces across that edge disagree
        if ((dir.get(`${u}>${v}`) || 0) === uses || (dir.get(`${v}>${u}`) || 0) === uses) clash++;
      }
      out.push({ name: o.name || (o.parent && o.parent.name) || '?', tris: n / 3, boundary, clash });
    });
    return out;
  });
}

let winding = null;
if (args.winding) {
  const rows = await auditWinding();
  const closed = rows.filter(r => r.boundary === 0);
  winding = {
    meshes: rows.length, closed: closed.length,
    open: rows.length - closed.length,
    offenders: closed.filter(r => r.clash > 0),
  };
}

await writeFile(join(outDir, 'manifest.json'), JSON.stringify({
  takenAt: new Date().toISOString(), url, clock: args.clock, bank: args.bank ?? null,
  size: { width: args.width, height: args.height },
  playwright: pwFrom, gl, angle: args.angle, lamps: args.lamps,
  settledTextures, settledPrograms,
  triangles: stats.triangles, materials: stats.materials,
  shots, winding, errors, warnings,
}, null, 2));

await browser.close();
server.close();

process.stdout.write(`\n${gl.renderer}\n`);
process.stdout.write(`${shots.length} shots → ${outDir}\n`);
for (const s of shots) {
  process.stdout.write(`  ${s.name.padEnd(16)} dir.y=${String(s.dirY).padStart(7)}  ${s.file}\n`);
}
if (errors.length) {
  process.stdout.write(`\n${errors.length} console/page errors:\n`);
  for (const e of errors.slice(0, 12)) process.stdout.write(`  ! ${e}\n`);
} else {
  process.stdout.write('\nno console errors\n');
}
if (winding) {
  const bad = winding.offenders;
  if (bad.length) {
    process.stdout.write(`\nWINDING: ${bad.length} of ${winding.closed} closed meshes carry inverted patches\n`);
    for (const r of bad.sort((a, b) => b.clash - a.clash).slice(0, 12)) {
      process.stdout.write(`  ! ${r.name.padEnd(30)} ${String(r.tris).padStart(5)} tris, ${r.clash} same-direction edges\n`);
    }
    process.stdout.write('  Two faces crossing a shared edge the same way round: one of them is culled,\n'
      + '  and the surface it belongs to reads as a hole. Winding is settled by loft() and\n'
      + '  capFan(); see the winding audit in this file for the rules.\n');
  } else {
    process.stdout.write(`\nwinding: ${winding.closed} closed meshes, no inverted patches (${winding.open} open surfaces not judged)\n`);
  }
}
if (warnings.length) {
  process.stdout.write(`\n${warnings.length} warnings:\n`);
  for (const w of warnings.slice(0, 8)) process.stdout.write(`  ~ ${w}\n`);
}

/* Last, and only after everything else has been printed: the shots and the diagnostics are
   still worth having on a failed run. The renders stay on disk either way. */
if (winding && winding.offenders.length) process.exit(1);