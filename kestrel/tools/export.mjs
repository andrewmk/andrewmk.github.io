#!/usr/bin/env node
/* Kestrel model exporter — turns the live scene into a .glb.
 *
 * The Kestrel is not a model file. It is the result of running `build_fighter.html`, so
 * there is nothing here to convert: the geometry, the materials and the weathering only
 * exist once the page has executed. This drives the page in headless Chromium and asks it
 * for the file — see tools/bake.js, which is the half that runs inside the page.
 *
 * What the file carries, and what it cannot:
 *
 *   - the airframe at rest, named parts and all, at 1 ship unit = 1 metre;
 *   - the weathering baked into one albedo atlas and one metallic-roughness atlas, since
 *     triplanar sampling is a fragment-shader idea with no glTF equivalent;
 *   - the stencil decals, which are the one geometry with real UVs, exported as-is;
 *   - NOT the exhaust glow, the nav-lamp lights or any animation. Those are effects.
 *
 * Usage:
 *   node tools/export.mjs                        → export/kestrel.glb
 *   node tools/export.mjs --dump                 → also the two atlases as PNGs
 *   node tools/export.mjs --atlas 2048 --mr 1024 → a smaller, faster run
 *   node tools/export.mjs --out /tmp/k.glb
 *
 * Playwright is not a dependency of this repo, which has no package.json and stays that
 * way. It is resolved the same way tools/shot.mjs resolves it:
 *   --playwright <root>  →  $KESTREL_PLAYWRIGHT  →  bare 'playwright'  →  'playwright-core'
 */

import { createServer } from 'node:http';
import { createReadStream, readFileSync, readdirSync, existsSync } from 'node:fs';
import { stat, mkdir, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const ROOT = resolve(HERE, '..');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
};

/* GLTFExporter is not on the page and cannot be imported by URL as it stands — see the
   loader in tools/bake.js, which fetches it, pins its `three` import to the build the page
   is actually running, and imports it from a blob. */

const fail = (msg, hint) => {
  process.stderr.write(`export.mjs: ${msg}\n` + (hint ? `    ${hint}\n` : ''));
  process.exit(1);
};

const HELP = `
kestrel/tools/export.mjs — export the live scene to a .glb

  --out <path>       where the .glb goes            (default export/kestrel.glb)
  --atlas <px>       albedo atlas edge, in texels   (default 4096)
  --mr <px>          metallic-roughness atlas edge  (default 2048)
  --pad <px>         padding around each island     (default 2)
  --quality <0..1>   JPEG quality for the maps      (default 0.92)
  --dump             also write both atlases as PNGs beside the .glb
  --verbose          echo the page's console
  --clock <t>        the page's animation clock     (default 0)
  --port <n>         port for the local server      (default: any free)
  --playwright <p>   path to a playwright install
  --help

Density is derived, not asked for: the atlas is a fixed number of texels and the
footprints are fixed by the geometry, so --atlas is the only knob on detail.
`.trim();

function parseArgs(argv) {
  const a = {
    out: 'export/kestrel.glb', atlas: 4096, mr: 2048, pad: 2, quality: 0.92,
    dump: false, clock: 0, port: 0, playwright: null, verbose: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    switch (arg) {
      case '--out': a.out = next(); break;
      case '--atlas': a.atlas = Number(next()); break;
      case '--mr': a.mr = Number(next()); break;
      case '--pad': a.pad = Number(next()); break;
      case '--quality': a.quality = Number(next()); break;
      case '--dump': a.dump = true; break;
      case '--verbose': a.verbose = true; break;
      case '--clock': a.clock = Number(next()); break;
      case '--port': a.port = Number(next()); break;
      case '--playwright': a.playwright = next(); break;
      case '--help': case '-h': process.stdout.write(HELP + '\n'); process.exit(0);
      default: fail(`unknown argument ${arg}`, 'run with --help');
    }
  }
  if (!Number.isFinite(a.atlas) || a.atlas <= 0) fail('--atlas must be a positive number', '');
  if (!Number.isFinite(a.mr) || a.mr <= 0) fail('--mr must be a positive number', '');
  return a;
}

/* ------------------------------------------------- playwright, resolved loosely ---
   Same resolution as tools/shot.mjs, for the same reason: this repo has no package.json,
   so playwright can only be pointed at an existing install. */
async function loadPlaywright(explicit) {
  const tried = [];
  const roots = [explicit, process.env.KESTREL_PLAYWRIGHT].filter(Boolean);
  for (const root of roots) {
    for (const sub of ['playwright', 'playwright-core', join('node_modules', 'playwright')]) {
      const p = resolve(root, sub);
      tried.push(p);
      if (existsSync(join(p, 'package.json'))) {
        try { return { mod: await import(pathToFileURL(p + '/index.mjs').href), from: p }; } catch (_) { }
      }
    }
    if (existsSync(join(root, '.bun'))) {
      for (const n of readdirSafe(join(root, '.bun'))) {
        if (!/^playwright(@|\+|-)/.test(n)) continue;
        const d = resolve(root, '.bun', n, 'node_modules', 'playwright');
        tried.push(d);
        if (existsSync(join(d, 'package.json'))) {
          try { return { mod: await import(pathToFileURL(d + '/index.mjs').href), from: d }; } catch (_) { }
        }
      }
    }
  }
  for (const bare of ['playwright', 'playwright-core']) {
    tried.push(bare);
    try { return { mod: await import(bare), from: bare }; } catch (_) { }
  }
  fail('cannot resolve playwright',
    `tried:\n    ${tried.join('\n    ')}\n` +
    'point at an install:  KESTREL_PLAYWRIGHT=/path/to/node_modules node tools/export.mjs');
}

function readdirSafe(dir) {
  try { return readdirSync(dir); } catch (_) { return []; }
}

/* ------------------------------------------------------------------ server --- */
/* Two jobs: serve the page and its textures (the page switches its whole texture layer
   off under file://, so a bake taken there would be a bake of nothing), and take the
   artefacts back. The .glb and the atlases are posted rather than returned through
   page.evaluate — a 10 MB geometry buffer over a JSON channel is slow and pointless. */
async function serve(port, outDir) {
  await mkdir(outDir, { recursive: true });
  const written = [];
  const server = createServer(async (req, res) => {
    const url = (req.url || '/').split('?')[0];
    if (req.method === 'POST' && url.startsWith('/__out/')) {
      const name = normalize(decodeURIComponent(url.slice('/__out/'.length)));
      if (!name || name.includes('..') || name.includes(sep)) {
        res.writeHead(400).end('bad name'); return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const buf = Buffer.concat(chunks);
      await writeFile(join(outDir, name), buf);
      written.push({ name, bytes: buf.length });
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    const rel = normalize(decodeURIComponent(url)).replace(/^([/\\])+/, '');
    const path = resolve(join(ROOT, rel || 'build_fighter.html'));
    if (path !== ROOT && !path.startsWith(ROOT + sep)) { res.writeHead(403).end('forbidden'); return; }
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
  await new Promise((res, rej) => {
    server.once('error', rej);
    server.listen(port, '127.0.0.1', () => res());
  });
  return { server, port: server.address().port, written };
}

/* ------------------------------------------------------------------- main --- */
const args = parseArgs(process.argv.slice(2));

const { mod: pw, from: pwFrom } = await loadPlaywright(args.playwright);
const chromium = pw.chromium || pw.default?.chromium;
if (!chromium) fail('the resolved playwright package exposes no chromium', '');

const outPath = resolve(ROOT, args.out);
const outDir = resolve(outPath, '..');

const browser = await chromium.launch({
  headless: true,
  /* The bake is a render. Chromium answers a GPU request it cannot honour by falling back
     to SwiftShader without a word, and a 4096² bake on a software rasteriser is minutes
     of nothing, so the backend is named explicitly and the resolved one is read back. */
  args: ['--use-gl=angle', '--use-angle=vulkan', '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization', '--hide-scrollbars'],
});

const probe = await browser.newPage();
await probe.setContent('<canvas></canvas>');
const glinfo = await probe.evaluate(() => {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) return null;
  const d = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    vendor: d ? gl.getParameter(d.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    renderer: d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
  };
});
await probe.close();
if (!glinfo) fail('the browser exposed no WebGL context at all', 'the bake has nothing to render into');
if (/swiftshader|llvmpipe|softpipe|swangle|software/i.test(`${glinfo.vendor} ${glinfo.renderer}`)) {
  process.stderr.write(`export.mjs: WARNING — baking on software: ${glinfo.vendor} | ${glinfo.renderer}\n`);
}

const { server, port, written } = await serve(args.port, outDir);
const page = await browser.newPage();
const errors = [];
page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text());
    else if (args.verbose) process.stdout.write('  [page] ' + m.text() + '\n');
  });
page.on('pageerror', e => errors.push(String((e && e.message) || e)));

await page.goto(`http://127.0.0.1:${port}/build_fighter.html`, { waitUntil: 'load' });
await page.waitForFunction(() => window.RENDER && window.RENDER.ready === true, null, { timeout: 60_000 })
  .catch(() => fail('window.RENDER never became ready', 'open the page by hand and read the console'));

/* RENDER.ready means the script has run, not that it has finished. Every map loads through
   an asynchronous TextureLoader with no barrier, and the bake samples those very maps —
   a bake taken mid-load bakes blank skin into the atlas and writes a perfectly valid file
   that is simply wrong. Wait for the count to stop moving rather than guessing a delay. */
let last = -1, steady = 0;
const deadline = Date.now() + 30_000;
while (Date.now() < deadline && steady < 4) {
  const n = await page.evaluate(() => {
    const t = Object.values(window.KESTREL.tex);
    return t.filter(x => x && x.image).length + '/' + t.length;
  });
  if (n === last) steady++; else { last = n; steady = 0; }
  await page.waitForTimeout(100);
}
if (steady < 4) {
  const missing = await page.evaluate(() => Object.entries(window.KESTREL.tex)
    .filter(([, t]) => !t || !t.image).map(([k]) => k));
  fail(`textures never settled; missing: ${missing.join(', ') || '(unknown)'}`,
    'the bake would sample blank maps — check the server and the textures/ directory');
}

await page.addScriptTag({ content: readFileSync(join(HERE, 'bake.js'), 'utf8') });
const report = await page.evaluate((o) => window.kestrelExport(o), {
  atlas: args.atlas, mr: args.mr, pad: args.pad, quality: args.quality,
  dump: args.dump, clock: args.clock,
});
await browser.close();
server.close();

if (errors.length) {
  process.stderr.write('export.mjs: console errors from the page:\n');
  for (const e of errors.slice(0, 10)) process.stderr.write('  ' + e.slice(0, 300) + '\n');
}

const glbWritten = written.find(w => w.name === 'kestrel.glb');
if (!glbWritten) fail('the page never posted a .glb', 'read the console errors above');

process.stdout.write(`\nkestrel.glb → ${args.out}\n`);
process.stdout.write(`  ${report.meshes} meshes, ${report.triangles.kept.toLocaleString()} triangles`
  + ` (${report.triangles.dropped.toLocaleString()} effect triangles dropped)\n`);
process.stdout.write(`  ${report.islands} atlas islands, ${report.atlas.albedo}px albedo + `
  + `${report.atlas.mr}px metallic-roughness\n`);
process.stdout.write(`  density ${report.atlas.texelsPerUnit} texels per ship unit `
  + `(${report.atlas.mmPerTexel} mm/texel), ${(report.atlas.usedFraction * 100).toFixed(0)}% of the atlas used\n`);
process.stdout.write(`  baked slots: ${report.bakedSlots.join(', ')}\n`);
process.stdout.write(`  dropped slots: ${report.droppedSlots.join(', ')}\n`);
process.stdout.write(`  ${(report.glbBytes / 1048576).toFixed(1)} MB in ${report.ms} ms\n`);
for (const w of report.warnings) process.stderr.write(`export.mjs: ${w}\n`);
for (const w of written.filter(w => w.name !== 'kestrel.glb')) {
  process.stdout.write(`  ${w.name} ${(w.bytes / 1048576).toFixed(1)} MB\n`);
}
if (errors.length) process.exitCode = 1;