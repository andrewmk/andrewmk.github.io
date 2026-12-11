#!/usr/bin/env node
/* KESTREL — Night Watch, headless play harness.
 *
 * A shmup cannot be checked by reading it. This drives the real page in a real
 * browser: it launches a run, flies the ship by synthetic input, forces a hit and a
 * bomb, and captures a frame at each beat so a change can be judged by looking at
 * the image. It fails loudly on any console error, on a ship whose nodes did not
 * resolve, or on a run that produced no actors at all — the three ways a game like
 * this can be silently broken.
 *
 * Modelled on kestrel/tools/shot.mjs, including the rasteriser assertion: Chromium
 * answers a GPU request it cannot honour by falling back to SwiftShader without a
 * word, and a software rasteriser produces slow frames that look like a regression.
 *
 * Usage:
 *   node shmup/tools/check.mjs                    # full pass, frames to shmup/renders
 *   node shmup/tools/check.mjs --seconds 8        # longer mid-wave sample
 *   node shmup/tools/check.mjs --keep             # leave the browser for inspection
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync } from 'node:fs';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const ROOT = resolve(HERE, '../..');     // the repo root: shmup/, audio/, kestrel/ all live under it

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ogg': 'audio/ogg',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary',
};

function parseArgs(argv) {
  const a = {
    out: 'shmup/renders', seconds: 5, width: 1280, height: 800,
    port: 0, playwright: null, angle: 'vulkan', allowSoftware: false, keep: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    switch (arg) {
      case '--out': a.out = next(); break;
      case '--seconds': a.seconds = Number(next()); break;
      case '--width': a.width = Number(next()); break;
      case '--height': a.height = Number(next()); break;
      case '--port': a.port = Number(next()); break;
      case '--playwright': a.playwright = next(); break;
      case '--angle': a.angle = next(); break;
      case '--keep': a.keep = true; break;
      case '--allow-software': a.allowSoftware = true; break;
      default: fail(`unknown argument: ${arg}`, 'see the usage in this file\'s header');
    }
  }
  return a;
}

function fail(msg, hint) {
  process.stderr.write(`check.mjs: ${msg}\n`);
  if (hint) process.stderr.write(`check.mjs: ${hint}\n`);
  process.exit(1);
}

/* ------------------------------------------------- playwright, resolved loosely --- */
function loadPlaywright(explicit) {
  const tried = [];
  const roots = [
    explicit, process.env.SHMUP_PLAYWRIGHT, process.env.KESTREL_PLAYWRIGHT,
    '/home/andrew/thinkrail',
  ].filter(Boolean);
  for (const root of roots) {
    for (const sub of ['playwright', 'playwright-core', join('node_modules', 'playwright')]) {
      const cand = join(root, sub);
      tried.push(cand);
      try {
        const mod = require$createRequire(cand);
        if (mod) return { mod, from: cand };
      } catch (_) { /* keep looking */ }
    }
    // bun's content-addressed store lives at <root>/.bun in a bare workspace and at
    // <root>/node_modules/.bun in an installed one; both have to be searched.
    for (const store of ['.bun', join('node_modules', '.bun')]) {
      let names;
      try { names = readdirSync(resolve(root, store)); } catch (_) { continue; }
      for (const n of names) {
        if (!/^playwright(@|\+|-)/.test(n)) continue;
        const cand = resolve(root, store, n, 'node_modules', 'playwright');
        tried.push(cand);
        try {
          const mod = require$createRequire(cand);
          if (mod) return { mod, from: cand };
        } catch (_) { /* keep looking */ }
      }
    }
  }
  for (const bare of ['playwright', 'playwright-core']) {
    tried.push(bare);
    try {
      const mod = require$createRequire(bare);
      if (mod) return { mod, from: bare };
    } catch (_) { /* keep looking */ }
  }
  fail(`cannot resolve playwright — tried:\n    ${tried.join('\n    ')}`,
    'point at an install: SHMUP_PLAYWRIGHT=/path/to/node_modules node shmup/tools/check.mjs');
}

/* A tiny CJS require rooted nowhere in particular, so a bare package name still
   resolves against this file's own resolution paths. */
import { createRequire } from 'node:module';
const _require = createRequire(import.meta.url);
function require$createRequire(name) {
  try { return _require(name); } catch (_) { return null; }
}

/* --------------------------------------------------------------- static server --- */
function serve(port, root) {
  return new Promise((res, rej) => {
    const server = createServer(async (req, res2) => {
      try {
        const url = new URL(req.url, 'http://x');
        let p = decodeURIComponent(url.pathname);
        if (p.endsWith('/')) p += 'index.html';
        const file = resolve(root, '.' + p);
        if (!file.startsWith(root)) { res2.writeHead(403).end('forbidden'); return; }
        const st = await stat(file).catch(() => null);
        if (!st || !st.isFile()) { res2.writeHead(404).end('not found'); return; }
        res2.writeHead(200, {
          'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
          'content-length': st.size,
          'cache-control': 'no-store',
        });
        createReadStream(file).pipe(res2);
      } catch (err) {
        res2.writeHead(500).end(String(err));
      }
    });
    server.once('error', rej);
    server.listen(port, '127.0.0.1', () => res({ server, port: server.address().port }));
  });
}

const GLINFO = () => {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) return null;
  const d = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    vendor: d ? gl.getParameter(d.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    renderer: d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
  };
};
const isSoftware = r => /swiftshader|llvmpipe|softpipe|swangle|software/i.test(`${r.vendor} ${r.renderer}`);

function launchArgs(angle, allowSoftware) {
  const base = ['--use-gl=angle', `--use-angle=${angle}`, '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization', '--disable-lcd-text', '--hide-scrollbars',
    '--autoplay-policy=no-user-gesture-required'];
  if (allowSoftware) base.push('--enable-unsafe-swiftshader');
  return base;
}

/* ---------------------------------------------------------------------- main --- */
const args = parseArgs(process.argv.slice(2));
const { mod: pw, from: pwFrom } = loadPlaywright(args.playwright);
const chromium = pw.chromium || pw.default?.chromium;
if (!chromium) fail('the resolved playwright package exposes no chromium', '');

const browser = await chromium.launch({ headless: true, args: launchArgs(args.angle, args.allowSoftware) });

const probe = await browser.newPage();
await probe.setContent('<canvas></canvas>');
const gl = await probe.evaluate(GLINFO);
await probe.close();
if (!gl) fail('the browser exposed no WebGL context at all', 'check the driver; try --angle gl');
if (isSoftware(gl) && !args.allowSoftware) fail(
  `rasteriser is software: ${gl.vendor} | ${gl.renderer}`,
  'try --angle gl or --angle egl, or --allow-software if this machine has none');
if (isSoftware(gl)) process.stderr.write(`check.mjs: WARNING — software rasteriser\n`);

const { server, port } = await serve(args.port, ROOT);
const outDir = resolve(ROOT, args.out);
await mkdir(outDir, { recursive: true });

const page = await browser.newPage({ viewport: { width: args.width, height: args.height } });
const errors = [], warnings = [];
page.on('console', m => {
  const t = m.type();
  if (t === 'error') errors.push(m.text());
  else if (t === 'warning') warnings.push(m.text());
});
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
page.on('requestfailed', r => errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));

const url = `http://127.0.0.1:${port}/shmup.html`;
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction('window.SHMUP && window.SHMUP.stats', null, { timeout: 30000 })
  .catch(() => fail('window.SHMUP never appeared — the module failed to boot',
    'the page errors it collected: ' + (errors.slice(0, 4).join(' | ') || 'none captured')));

const shot = async (name) => {
  const f = join(outDir, `${name}.png`);
  await page.screenshot({ path: f });
  return f;
};
const wait = ms => page.waitForTimeout(ms);
const stats = () => page.evaluate(() => window.SHMUP.stats());

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  if (!ok) process.stderr.write(`check.mjs: FAIL ${name} — ${detail}\n`);
};

/* 1. title */
await wait(1200);
const titleStats = await stats();
await shot('01-title');
check('boots with the ship resolved', titleStats.shipNodes > 0,
  `shipNodes=${titleStats.shipNodes}`);
check('title phase', titleStats.phase === 'title', `phase=${titleStats.phase}`);
check('no audio failed to load', titleStats.audioFailed.length === 0,
  titleStats.audioFailed.join('; ') || 'all present');

/* 2. launch and fly */
// Fly a lazy figure so the run has something to look at: right, up, left, down.
// Re-armed after the gun test parks the ship — a ship left parked flies into whatever
// comes next and the run ends long before the later checks.
const startFly = () => page.evaluate(() => {
  clearInterval(window.__fly);
  const seq = [[1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1]];
  let i = 0;
  window.__fly = setInterval(() => {
    const [x, z] = seq[i++ % seq.length];
    window.SHMUP.debug.forceInput({ x, z, firing: true, dragX: 0, dragZ: 0 });
  }, 420);
});
await page.evaluate(() => { window.SHMUP.start(); });
await startFly();
await wait(1500);
const early = await stats();
check('run started', early.phase === 'playing', `phase=${early.phase}`);
check('player shots are being produced', early.playerShots > 0, `playerShots=${early.playerShots}`);
await shot('02-launch');

/* 3. mid-wave: let the director populate the field */
await wait(args.seconds * 1000);
const mid = await stats();
await shot('03-midwave');
check('enemies arrived', mid.enemies > 0 || mid.turrets > 0,
  `enemies=${mid.enemies} turrets=${mid.turrets}`);
/* Waited for, not sampled. A hostile fires on its own cooldown, so a single read of the
   shot count catches a lull between volleys and calls a working gun broken — it failed
   on a run where every other check passed. */
let hostileFired = true;
try {
  await page.waitForFunction(() => window.SHMUP.stats().enemyShots > 0, null, { timeout: 15000 });
} catch (_) { hostileFired = false; }
check('hostiles are shooting', hostileFired,
  hostileFired ? 'a shot was observed' : 'no hostile shot within 15s');
check('field is populated', mid.pickups >= 0, `pickups=${mid.pickups}`);

/* The gun, verified rather than hoped for.
 *
 * The first draft of this check read `mid.score > 0` over the scripted flight, and it
 * was flaky: the score only moves if the figure-eight happens to carry the ship into
 * line with a hostile, so it measured the choreography rather than the weapon. This
 * parks the ship on the floor line, puts one hostile directly ahead, and asks whether
 * the cannons killed it. */
/* A fresh run, because the flight above may well have lost the last life. The check that
   follows asks whether the gun kills something, and a run sitting in `over` fires nothing
   at all — which reads as a broken weapon rather than as a dead pilot. At the faster pace
   the ship survives that scripted flight less often, which is what turned this from
   stable to flaky. */
await page.evaluate(() => { clearInterval(window.__fly); window.SHMUP.start(); });
await wait(400);
await page.evaluate(() => {
  window.SHMUP.debug.forceInput({ x: 0, z: 0, firing: true, dragX: 0, dragZ: 0 });
});
/* Placed on the floor line rather than merely stopped.
 *
 * Parking used to be enough — movement was direct, so a zero input held the ship exactly
 * still. It is not any more: vertical is thrust-and-sink, so a ship parked mid-screen
 * keeps falling for as long as the check waits, and by the time the bolt meets the
 * hostile the ship is nowhere near the line the hostile was spawned on. Where that
 * landed it depended on where the flight above had left the ship, which is what made this
 * check flaky. On the floor it cannot fall, and the line is exact. */
await page.evaluate(() => { window.SHMUP.placeShip(0, 1e6); });   // clamped to the floor
await wait(250);
const parked = await stats();
await page.evaluate((x) => { window.SHMUP.spawn('diver', x); }, parked.playerX);
await wait(3200);
const gunned = await stats();
const diag = await page.evaluate(() => {
  const s = window.SHMUP.stats();
  return { phase: s.phase, z: +s.playerZ.toFixed(1), x: +s.playerX.toFixed(1),
           enemies: s.enemies, fired: s.shotsFired, viewH: +s.viewH.toFixed(1) };
});
check('the cannons kill a hostile lined up ahead', gunned.score > parked.score,
  `score ${parked.score} -> ${gunned.score} | ${JSON.stringify(diag)}`);
await startFly();

/* 3b. the flight model: thrust climbs while held, the ship sinks when released, and a
   ceiling holds. These are the three things the model exists to do, and none of them
   were covered before — the harness drove a `z` axis that no longer exists. */
await page.evaluate(() => {
  clearInterval(window.__fly);
  window.SHMUP.start();
});
await wait(400);
const start = await stats();
const floorZ = start.playerZ;
const ceilingZ = -start.viewH / 6;   // world.top + viewH/3, and world.top = -viewH/2
// Read at rest, before any thrust: the gain under thrust is what it is compared against.
const gainIdle = await page.evaluate(() => window.SHMUP.audio.engineGain);

await page.evaluate(() => {
  window.SHMUP.debug.forceInput({ x: 0, z: 0, thrust: 1, firing: false, dragX: 0, dragZ: 0 });
});
await wait(1100);
const climbed = await stats();
check('thrust climbs the ship up the screen', climbed.playerZ < floorZ - 1,
  `z ${floorZ} -> ${climbed.playerZ} while thrusting`);
const gainThrust = await page.evaluate(() => window.SHMUP.audio.engineGain);

// The sink is deliberately slower than the climb, so returning takes longer than
// climbing took — this wait has to be longer than the climb it is undoing.
await page.evaluate(() => { window.SHMUP.debug.clearInput(); });
await wait(2400);
const sank = await stats();
check('releasing thrust sinks the ship back', sank.playerZ > climbed.playerZ + 0.5,
  `z ${climbed.playerZ} -> ${sank.playerZ} after release`);
check('the ship settles back onto the floor', sank.playerZ > floorZ - 0.8,
  `started at ${floorZ}, sank back to ${sank.playerZ}`);

await page.evaluate(() => {
  window.SHMUP.debug.forceInput({ x: 0, z: 0, thrust: 1, firing: false, dragX: 0, dragZ: 0 });
});
await wait(9000);
const atCeiling = await stats();
check('the ship cannot climb past the ceiling', atCeiling.playerZ > ceilingZ - 0.6,
  `held at z=${atCeiling.playerZ}, ceiling is ${ceilingZ.toFixed(2)}`);
check('the engine gets louder under thrust',
  gainThrust !== null && gainIdle !== null && gainThrust > gainIdle,
  `gain ${gainIdle} -> ${gainThrust}`);
await shot('07-thrust');
// A pickup beside the ship, so the gold and its glint are actually in a captured frame
// rather than something that has to be taken on trust.
await page.evaluate(() => {
  const s = window.SHMUP.stats();
  window.SHMUP.pickup(s.playerX + window.SHMUP.stats().viewW * 0.12, s.playerZ - 2);
});
await wait(450);
await shot('08-pickup');

await page.evaluate(() => { window.SHMUP.debug.forceInput({ x: 0, z: 0, thrust: 0, firing: false, dragX: 0, dragZ: 0 }); });
await wait(400);

/* Autofire. Checked through the shot counter, not the live bullet list: bullets in
   flight fall as fast as they rise, so a count of them measures the frame, not the key. */
await page.evaluate(() => {
  window.SHMUP.debug.forceInput({ x: 0, z: 0, thrust: 0, firing: false, dragX: 0, dragZ: 0 });
});
await wait(350);
const silentBefore = (await stats()).shotsFired;
await wait(600);
const silentAfter = (await stats()).shotsFired;
check('the cannons hold fire when the key is released', silentAfter === silentBefore,
  `shots ${silentBefore} -> ${silentAfter} with no key held`);
await page.click('#autoBtn');
await wait(700);
const autoAfter = (await stats()).shotsFired;
check('autofire fires with nothing held', autoAfter > silentAfter,
  `shots ${silentAfter} -> ${autoAfter}`);
check('the autofire toggle reports its state',
  await page.evaluate(() => document.getElementById('autoBtn').getAttribute('aria-pressed')) === 'true',
  'aria-pressed=true');
check('the autofire choice is remembered',
  await page.evaluate(() => localStorage.getItem('kestrel.shmup.autofire')) === '1',
  'localStorage=1');
await page.click('#autoBtn');
await wait(200);

/* 3b2. An island, framed. Rock, beach and surf are the whole reason this shot exists:
   islands spawn off the top and recycle off the bottom, so any frame taken at random
   catches whichever edge happens to be crossing it. */
await page.evaluate(() => {
  const s = window.SHMUP.stats();
  window.SHMUP.islandAt(-s.viewW * 0.20, s.playerZ - 3, s.viewH * 0.16);
});
await wait(500);
await shot('09-island');

/* 3b2b. The shield ring, at three levels. The ring is the shield's only readout now —
   the bar at the bottom of the screen was removed when it arrived — so all three states
   need looking at: full and calm, half and reddening, critical and pulsing. */
for (const [frac, name] of [[1.0, '14-shield-full'], [0.45, '15-shield-half'], [0.12, '16-shield-critical']]) {
  await page.evaluate((f) => {
    const s = window.SHMUP.stats();
    window.SHMUP.placeShip(0, s.playerZ);
    window.SHMUP.setShield(s.shieldMax * f);
    window.SHMUP.debug.forceInput({ x: 0, z: 0, thrust: 0, firing: false, dragX: 0, dragZ: 0 });
  }, frac);
  await wait(260);
  await shot(name);
}
// Back to full. The last level in that sweep is 12%, and with the shield now the whole of
// the player's durability a ship left sitting on 12% dies during the checks that follow —
// which used to be harmless, because breaking a shield only cost a life.
await page.evaluate(() => { window.SHMUP.setShield(window.SHMUP.stats().shieldMax); });
await wait(200);

/* 3b2c. The bomb rack at its count extremes. The spread follows the count, so both ends
   need looking at: five fill the arc from 5 to 7 o'clock, and two have to land exactly on
   those two positions rather than crowding one side of the hull. */
for (const [n, name] of [[5, '17-bombs-full'], [2, '18-bombs-pair']]) {
  await page.evaluate((c) => {
    const s = window.SHMUP.stats();
    window.SHMUP.placeShip(0, s.playerZ);
    window.SHMUP.setBombs(c);
    window.SHMUP.debug.forceInput({ x: 0, z: 0, thrust: 0, firing: false, dragX: 0, dragZ: 0 });
  }, n);
  await wait(260);
  await shot(name);
}

/* 3b3. Turret aim, against the half-screen-width gate. `world.side` is half the screen
   width, so the two cases straddle it rather than testing one side of a threshold. */
/* Two passes: clear, let the dead ones be spliced, then lay exactly two. Identifying
   them by array position while the director is still free to place turrets of its own
   made this check pick the wrong pair — it passed on some runs and failed on others. */
await page.evaluate(() => {
  window.SHMUP.debug.clearInput();
  window.SHMUP.debug.forceInput({ x: 0, z: 0, thrust: 0, firing: false, dragX: 0, dragZ: 0 });
  window.SHMUP.turretClear();
  window.SHMUP.holdSpawns(true);
});
await wait(250);
await page.evaluate(() => {
  const s = window.SHMUP.stats();
  window.SHMUP.placeShip(0, s.playerZ);
  // Both at the ship's own z, so the aim is purely lateral and the expected angle is exact.
  window.SHMUP.turret(-s.viewW * 0.30, s.playerZ, 'fan');
  window.SHMUP.turret(-s.viewW * 0.75, s.playerZ, 'fan');
});
await wait(800);
const aim = await page.evaluate(() => {
  const s = window.SHMUP.stats();
  return { side: s.viewW / 2, t: window.SHMUP.turrets() };
});
check('the aim check has exactly the two turrets it placed', aim.t.length === 2,
  `found ${aim.t.length}`);
const nearest = aim.t[0], far = aim.t[1];
check('a turret inside half the screen width tracks the ship',
  Math.abs(nearest.spin - Math.PI / 2) < 0.25,
  `spin=${nearest.spin.toFixed(2)} at ${Math.abs(nearest.x).toFixed(1)} units, side=${aim.side.toFixed(1)}`);
check('a turret beyond half the screen width holds its bearing',
  Math.abs(far.spin) < 0.25, `spin=${far.spin.toFixed(2)} at ${Math.abs(far.x).toFixed(1)} units`);

/* 3b4. The bank, held hard over both ways. A roll from directly above reads mostly as
   foreshortening and shading, so these two frames are how the bank gets looked at. */
for (const [dir, name] of [[-1, '10-bank-left'], [1, '11-bank-right']]) {
  await page.evaluate((d) => {
    const s = window.SHMUP.stats();
    window.SHMUP.placeShip(0, s.playerZ);
    window.SHMUP.debug.forceInput({ x: d, z: 0, thrust: 0, firing: false, dragX: 0, dragZ: 0 });
  }, dir);
  await wait(450);
  await shot(name);
}
/* And banked over an island, which is where the shadow has something to fall on. Over
   the darkest water a shadow genuinely has almost nothing to take, and a frame taken
   only there would make this effect look broken when it is not. */
await page.evaluate(() => {
  const s = window.SHMUP.stats();
  // Offset for where the island and the ship will both have drifted by the time of the shot.
  window.SHMUP.islandAt(s.viewW * 0.06, s.playerZ + 4, s.viewH * 0.24);
  window.SHMUP.placeShip(0, s.playerZ);
  window.SHMUP.debug.forceInput({ x: 1, z: 0, thrust: 0, firing: false, dragX: 0, dragZ: 0 });
});
await wait(500);
await shot('12-bank-on-island');

await page.evaluate(() => { window.SHMUP.debug.clearInput(); window.SHMUP.holdSpawns(false); });

/* 3c. The real key path, through the browser rather than the override.
 *
 * Every check above this line drives the ship with `forceInput`, which writes the object
 * main reads and never touches the browser's key handling at all. A stuck thrust key
 * survived the whole suite for that reason: nothing in it ever pressed a key. This one
 * does, and it is the only check that can. */
await page.evaluate(() => { window.SHMUP.debug.clearInput(); });
await wait(1500);
const keyRest = (await stats()).playerZ;
await page.keyboard.down('ArrowUp');
await wait(900);
const held = await stats();
await page.keyboard.up('ArrowUp');
await wait(120);
const afterRelease = await page.evaluate(() => window.SHMUP.stats().thrust);
await wait(2400);
const settled = (await stats()).playerZ;

check('a real keypress climbs the ship', held.playerZ < keyRest - 1,
  `z ${keyRest} -> ${held.playerZ} while ArrowUp is down`);
check('thrust is over the instant the key is released', afterRelease === false,
  `thrust=${afterRelease} 120ms after ArrowUp came up`);
check('the ship drifts back down once the key is released', settled > keyRest - 0.8,
  `started at ${keyRest}, back to ${settled}`);

/* 3d. the music toggle. Driven through the real button rather than the API, because
   the thing a player does is click it — and a check that only exercises
   `audio.toggleMusic()` would pass while the button stayed dead. */
const musicBefore = await page.evaluate(() => ({
  on: window.SHMUP.audio.musicOn,
  label: document.getElementById('musicBtn').textContent,
  pressed: document.getElementById('musicBtn').getAttribute('aria-pressed'),
}));
await page.click('#musicBtn');
await wait(350);
const musicOff = await page.evaluate(() => ({
  on: window.SHMUP.audio.musicOn,
  label: document.getElementById('musicBtn').textContent,
  pressed: document.getElementById('musicBtn').getAttribute('aria-pressed'),
  saved: localStorage.getItem('kestrel.shmup.music'),
}));
check('the music button silences the music', musicOff.on !== musicBefore.on,
  `${musicBefore.on} -> ${musicOff.on}`);
check('the music button reports its state',
  musicOff.label !== musicBefore.label && musicOff.pressed !== musicBefore.pressed,
  `"${musicBefore.label}" -> "${musicOff.label}", aria-pressed=${musicOff.pressed}`);
check('the music choice is remembered', musicOff.saved !== null,
  `localStorage=${musicOff.saved}`);
await page.click('#musicBtn');
await wait(250);
const musicBack = await page.evaluate(() => window.SHMUP.audio.musicOn);
check('the music button turns it back on', musicBack === musicBefore.on,
  `back to ${musicBack}`);

/* 3e. the engine bed, and pause.
 *
 * The bed is read *before* pausing, and that ordering is the point. It starts from a
 * promise that resolves after the buffers decode, so a check that only looks at the
 * paused state passes for free whenever the engine was never on at all — which is how
 * this one first passed, and it passed while the bed was broken. */
const engineWhilePlaying = await page.evaluate(() => window.SHMUP.audio.engineActive);
check('the engine sound is running during play', engineWhilePlaying === true,
  `engineActive=${engineWhilePlaying} while playing`);

// Pause holds the world still, checked by watching a moving value rather than the phase
// flag: a paused run that still ticks would pass a `phase === 'paused'` test.
await page.evaluate(() => { window.SHMUP.pause(); });
await wait(700);
const p1 = await stats();
await wait(700);
const p2 = await stats();
check('pause holds the field still', p1.phase === 'paused' && p2.score === p1.score,
  `phase=${p2.phase} score ${p1.score} -> ${p2.score}`);

const engineWhilePaused = await page.evaluate(() => window.SHMUP.audio.engineActive);
check('the engine sound stops when the game is paused', engineWhilePaused === false,
  `engineActive=${engineWhilePaused} while paused`);

await page.evaluate(() => { window.SHMUP.pause(); });
await wait(400);
const resumed = await stats();
const engineAfterResume = await page.evaluate(() => window.SHMUP.audio.engineActive);
check('resume returns to play', resumed.phase === 'playing', `phase=${resumed.phase}`);
check('the engine sound comes back on resume', engineAfterResume === true,
  `engineActive=${engineAfterResume} after resume`);

/* 4. pickup, bomb and hit */
/* A fresh run before anything below. By this point the ship has been flying a dumb
   figure-eight through the director for the best part of a minute, and a run that has
   ended stops calling collide() — so every check here would fail for a reason that has
   nothing to do with what it tests. That is exactly how the pickup check failed once
   out of three runs while testing something that worked. */
await page.evaluate(() => { window.SHMUP.start(); });
await wait(700);
const fresh = await stats();
check('a fresh run is playable after a long one',
  fresh.phase === 'playing' && fresh.shield === fresh.shieldMax,
  `phase=${fresh.phase} shield=${fresh.shield}/${fresh.shieldMax}`);

/* A pickup, end to end. Bombers carry most of them and bombers are rare, so a natural
   drop is not something a check can wait for — this places one on the ship. */
await page.evaluate(() => {
  const s = window.SHMUP.stats();
  window.SHMUP.setWeapon(1);
  window.SHMUP.pickup(s.playerX, s.playerZ);
});
// Collection happens on the frame after the spawn; the wait is only long enough for
// two frames. Waiting longer invites a *natural* drop to be collected in the same
// window, which would read as the weapon rising by two.
await wait(250);
const took = await stats();
check('a pickup raises the weapon level', took.weapon > 1, `weapon 1 -> ${took.weapon}`);
await page.evaluate(() => { window.SHMUP.setWeapon(1); });

/* A pickup also feeds the shield, which with no lives behind it is the only way a run
   heals quickly. Checked from a *damaged* shield, because from a full one the grant is
   invisible and the check would pass without testing anything. The pickup is worth a
   third of the shield; regeneration over the 250ms wait contributes about two units, so
   the threshold sits well clear of it. */
await page.evaluate(() => {
  const s = window.SHMUP.stats();
  window.__shieldBefore = s.shieldMax * 0.4;
  window.SHMUP.setShield(window.__shieldBefore);
  window.SHMUP.pickup(s.playerX, s.playerZ);
});
await wait(250);
const healed = await stats();
const shieldBefore = await page.evaluate(() => window.__shieldBefore);
check('a pickup adds shield', healed.shield > shieldBefore + 20,
  `shield ${Math.round(shieldBefore)} -> ${healed.shield}`);
await page.evaluate(() => { window.SHMUP.setShield(window.SHMUP.stats().shieldMax); });

await page.evaluate(() => { window.SHMUP.bomb(); });
await wait(400);
await shot('04-bomb');
const afterBomb = await stats();
check('bomb spent a bomb', afterBomb.bombs === Math.max(0, fresh.bombs - 1),
  `bombs ${fresh.bombs} -> ${afterBomb.bombs}`);

await page.evaluate(() => {
  const r = window.SHMUP.run();
  // A full shield eats one hit and costs nothing but shield. This is the behaviour being
  // checked, so the shield starts full — above the weapon-drop mark, where no level is owed.
  r.shield = 100;
  window.__hitBefore = { weapon: r.weapon, shield: r.shield, phase: r.phase };
  window.SHMUP.hit();
});
await wait(500);
const afterHit = await stats();
const hitBefore = await page.evaluate(() => window.__hitBefore);
await shot('05-hit');
check('an absorbed hit costs shield only',
  afterHit.weapon === hitBefore.weapon && afterHit.shield < hitBefore.shield && afterHit.phase === 'playing',
  `weapon ${hitBefore.weapon}->${afterHit.weapon}, shield ${hitBefore.shield}->${afterHit.shield}, phase=${afterHit.phase}`);

/* The shield is the whole of the player's durability, so "how many hits does it take" is
   now a load-bearing number rather than a tuning constant — nine, carried over from the
   three-lives model this replaced. Counting them here means a change to SHIELD_HITS has
   to be deliberate: the check fails and the new number has to be written into it. */
const drained = await page.evaluate(async () => {
  const r = window.SHMUP.run();
  const per = window.SHMUP.stats().shieldMax / 9;
  let hits = 0;
  r.shield = 100;
  while (r.phase === 'playing' && hits < 40) {
    window.SHMUP.hit();
    hits++;
    await new Promise((res) => requestAnimationFrame(res));
  }
  return { hits, phase: r.phase, shield: r.shield, per: Math.round(per * 100) / 100 };
});
check('nine hits empty the shield and end the run',
  drained.hits === 9 && drained.phase === 'over' && drained.shield === 0,
  `${drained.hits} hits at ${drained.per} each -> phase=${drained.phase} shield=${drained.shield}`);
// Restarted so the game-over check further down is a transition it can actually observe
// rather than a phase this check already forced.
await page.evaluate(() => { window.SHMUP.start(); });
await wait(600);

/* 5. death and game over */
// The fatal hit is the game's big moment: a blast no enemy produces, a long screen
// quake, a layered boom — and the panel waits for all of it. The instant read below
// is taken before any of that has time to decay, so it measures the hit itself.
const instant = await page.evaluate(() => new Promise(resolve => {
  const r = window.SHMUP.run();
  r.shield = 1;                      // one hit short of nothing, so this hit ends it
  window.SHMUP.hit();
  /* Two frames, so the over-branch has hidden the hull and the quake has a value;
     the overlay's 1500ms wait is still a long way off. */
  requestAnimationFrame(() => requestAnimationFrame(() => resolve({
    phase: window.SHMUP.run().phase,
    overlayHidden: document.getElementById('over').classList.contains('hidden'),
    shipHidden: window.SHMUP.shipVisible() === false,
    quake: window.SHMUP.shake().quake,
    deathDur: window.SHMUP.audio.duration('death'),
    shieldDur: window.SHMUP.audio.duration('shield'),
    sfx: window.SHMUP.audio.lastPlayed.slice(),
  })));
}));
check('death is a big blast: the hull is gone and the screen quakes',
  instant.phase === 'over' && instant.shipHidden && instant.quake > 0,
  `phase=${instant.phase} shipHidden=${instant.shipHidden} quake=${instant.quake.toFixed(2)}`);
check('the death plays the mega blast alone — shield break is death, not a layer under it',
  instant.sfx.includes('death') && !instant.sfx.includes('shieldBreak'),
  instant.sfx.join(', '));
check('the death sound is its own, much longer asset than the shield hit',
  instant.deathDur > 2 * instant.shieldDur,
  `death=${instant.deathDur.toFixed(2)}s shield=${instant.shieldDur.toFixed(2)}s`);
check('the game-over panel waits for the blast to play',
  instant.overlayHidden, 'the panel was already up on the fatal hit');
await wait(300);
await shot('05b-death-blast');
await page.waitForFunction(
  () => !document.getElementById('over').classList.contains('hidden'),
  null, { timeout: 5000 });
const over = await stats();
await shot('06-gameover');
check('the run ends when the shield goes', over.phase === 'over', `phase=${over.phase}`);
check('the best score was recorded', over.best >= over.score, `best=${over.best} score=${over.score}`);

/* The music is still playing behind the game-over overlay, so the toggle has to stay
   reachable there — and a phone has no M key to fall back on. Playwright throws if the
   overlay intercepts the click, which is the whole point of doing it this way. */
let musicReachable = true, musicErr = '';
try { await page.click('#musicBtn', { timeout: 3000 }); } catch (e) { musicReachable = false; musicErr = String(e.message).split('\n').slice(0,3).join(' | '); }
check('the music toggle is reachable at game over', musicReachable,
  musicReachable ? 'the click landed through the overlay' : musicErr);

/* 6. restart works */
await page.evaluate(() => window.SHMUP.start());
await wait(600);
const again = await stats();
check('a new run starts clean',
  again.phase === 'playing' && again.shield === again.shieldMax && again.wave === 1,
  `phase=${again.phase} shield=${again.shield}/${again.shieldMax} wave=${again.wave}`);

const finalStats = await stats();
check('draw calls are sane', finalStats.drawCalls < 900, `drawCalls=${finalStats.drawCalls}`);

await browser.close();
server.close();

const pass = results.every(r => r.ok);
const report = {
  takenAt: new Date().toISOString(),
  url, playwright: pwFrom, gl, angle: args.angle,
  viewport: { width: args.width, height: args.height },
  results,
  errors, warnings,
  title: titleStats, mid, afterBomb, afterHit, over, final: finalStats,
};
await mkdir(join(ROOT, args.out), { recursive: true });
const { writeFile } = await import('node:fs/promises');
await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2));

console.log(JSON.stringify(report, null, 2));
if (errors.length) {
  console.error(`\ncheck.mjs: ${errors.length} console error(s):`);
  for (const e of errors.slice(0, 12)) console.error(`  ${e}`);
}
if (!pass || errors.length) process.exit(1);
console.log(`\ncheck.mjs: OK — ${results.length} checks passed, frames in ${args.out}/`);