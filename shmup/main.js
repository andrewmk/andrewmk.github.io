/* KESTREL — Night Watch. Boot, camera, lights, the run loop.
 *
 * Everything that scales with the ship scales off one number: `unit`, the hull's own
 * length measured from the loaded glTF. The camera is fitted to that measurement, the
 * play field is derived from the camera, and every speed and hitbox in the game is a
 * multiple of it. A different hull would change the look and not the game.
 *
 * The camera is orthographic and locked straight down — the `top` view direction from
 * the showcase scene — because that is the angle the hull was designed to be read
 * from: a symmetric arrow, amber against cyan, on a dark field.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { loadShip } from './ship.js';
import { createField } from './field.js';
import { createActors } from './actors.js';
import { createFx } from './fx.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';
import * as S from './state.js';

const errBox = document.getElementById('err');
const bootBox = document.getElementById('boot');
function fail(msg) {
  errBox.style.display = 'block';
  errBox.textContent = msg;
  bootBox.classList.add('gone');
  console.error(msg);
}

/* ------------------------------------------------------------------ boot --- */
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setClearColor(0x04070c, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
// The composer renders several passes per frame and each one would otherwise reset
// the counters, leaving `renderer.info` reporting the final fullscreen quad rather
// than the frame. Reset once per frame instead, and the numbers mean something.
renderer.info.autoReset = false;

const scene = new THREE.Scene();

/* An environment for the metals to reflect.
 *
 * The airframe's material comes from the glTF and is metallic. Under direct lights
 * alone a metal has nothing to reflect and renders near-black, which is why the hull
 * read as a silhouette however bright the moon got. This is a painted night sky rather
 * than a photo: zenith, a brighter horizon band, and a cold water floor, so the
 * reflections say "over open sea at night" instead of "grey studio". */
function buildEnvironment(THREE) {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 256;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.00, '#050a14');   // zenith
  g.addColorStop(0.42, '#12283f');
  g.addColorStop(0.50, '#27527a');   // horizon
  g.addColorStop(0.58, '#0d1d2e');
  g.addColorStop(1.00, '#02060b');   // water floor
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  // The moon itself, so a metal edge catches a small hot reflection instead of a
  // uniform sheen.
  const moonG = ctx.createRadialGradient(150, 70, 0, 150, 70, 70);
  moonG.addColorStop(0.0, 'rgba(226,240,255,1)');
  moonG.addColorStop(0.12, 'rgba(150,190,235,0.55)');
  moonG.addColorStop(1.0, 'rgba(60,100,150,0)');
  ctx.fillStyle = moonG;
  ctx.fillRect(0, 0, 512, 256);

  const tex = new THREE.CanvasTexture(cv);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(tex).texture;
  pmrem.dispose();
  tex.dispose();
  return env;
}
scene.environment = buildEnvironment(THREE);
scene.environmentIntensity = 1.1;

// No fog. Every actor sits within a few units of one another under an orthographic
// camera 120 units up, so depth fog has nothing to separate; a near/far pair tuned
// for a perspective camera fogs the whole scene to its own colour, and the ship
// disappears into the water without an error anywhere.

let ship;
try {
  ship = await loadShip(THREE, renderer);
} catch (err) {
  fail(String(err && err.message ? err.message : err));
  throw err;
}

const unit = ship.size.z;          // hull length — the scale everything else hangs off

/* ------------------------------------------------------------ camera + view --- */
const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 400);
camera.up.set(0, 0, -1);           // screen-up is -Z, so the nose points up the screen
camera.position.set(0, 120, 0);
camera.lookAt(0, 0, 0);

const world = { top: 0, bottom: 0, side: 0, speed: 0, unit, pace: S.PACE, fireRate: S.fireRate(1) };

let field, actors, fx;
let viewW = 100, viewH = 100;

function layout() {
  const w = window.innerWidth, h = window.innerHeight;
  const aspect = w / h;
  // The visible *short* axis is fitted to the hull, so a portrait phone gets a tall
  // narrow field rather than a letterboxed one, and a laptop gets a wide one.
  const shortTarget = unit * 11;
  if (aspect >= 1) { viewH = shortTarget; viewW = shortTarget * aspect; }
  else { viewW = shortTarget; viewH = shortTarget / aspect; }

  world.top = -viewH / 2;
  world.bottom = viewH / 2;
  world.side = viewW / 2;

  camera.left = -viewW / 2; camera.right = viewW / 2;
  camera.top = viewH / 2; camera.bottom = -viewH / 2;
  camera.updateProjectionMatrix();

  const dpr = Math.min(window.devicePixelRatio || 1, quality.high ? 2 : 1.25);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  if (composer) composer.setSize(w, h);
}

const coarse = matchMedia('(hover: none) and (pointer: coarse)').matches;
const quality = { high: !(coarse && Math.min(screen.width, screen.height) < 500) };

/* ----------------------------------------------------------------- lights --- */
/* A night relight rather than the showcase's studio rig. The hull carries a baked
   weathering atlas and no lighting of its own, so this is the scene's choice, and a
   neutral product-shot key over black water would read as a screenshot pasted on. */
const hemi = new THREE.HemisphereLight(0x4a7299, 0x0a1018, 1.7);
scene.add(hemi);
const moon = new THREE.DirectionalLight(0xc8dcff, 3.1);
moon.position.set(-unit * 1.6, unit * 3.2, -unit * 2.0);
scene.add(moon);
// A cold bounce from the water so the underside of the wings is not pure black.
const bounce = new THREE.DirectionalLight(0x3d6488, 0.9);
bounce.position.set(unit * 1.2, -unit, unit * 0.8);
scene.add(bounce);
scene.add(new THREE.AmbientLight(0x1a3048, 1.15));

/* ------------------------------------------------------- post-processing --- */
let composer = null, bloom = null;
function buildComposer() {
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  bloom = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    // A high threshold, so only the emissive things bloom — the plume, tracers and
    // explosions. A low one catches the water and the whole field turns to haze.
    quality.high ? 1.15 : 0.75, 0.55, 0.72);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
}
buildComposer();

/* ------------------------------------------------------------- subsystems --- */
field = createField(THREE, scene, { viewW, viewH, quality: quality.high ? 1 : 0, unit });
fx = createFx(THREE, scene);
actors = createActors(THREE, scene, ship, world);
const audio = createAudio();
const input = createInput(canvas);

let run = S.newRun(S.loadBest());
let shipRig = null;
let autoFire = S.loadAutoFire();
let shipShadow = null;
let shieldRing = null;
let shieldFlash = 0;
let bombIcons = null;
let shieldGain = 0;

/* The bomb load, carried on the hull rather than counted in a corner.
 *
 * Same reasoning as the shield ring: a pip row in the bottom-right corner is nowhere near
 * the thing that spends it, and a glance cost more than the information was worth. The
 * bombs ride just outside the shield ring, under the tail, so the ship shows its own
 * ordnance and its own protection in one instrument.
 *
 * Five positions span 5 o'clock to 7 o'clock, the ends being the two the placement was
 * drawn around. Spreading them along that arc rather than stacking outward keeps every one
 * of them near the ship at full load — the fifth bomb in a radial column lands at the screen
 * edge, which is not where a player looks for their own ordnance.
 *
 * They are real geometry rather than a sprite because everything else on this field is: a
 * flat icon tumbling in a three-dimensional night reads as a HUD leak. A side-profile bomb
 * is the shape everyone knows, so the nose points forward along the hull and the fins sit
 * aft of it. */
function makeBombIcons() {
  const g = new THREE.Group();
  const u = world.unit;

  // Lit metal, as the pickups are — an unlit or basic material has nothing to reflect at
  // night and the whole cluster vanishes into the water. The amber nose is what makes the
  // silhouette read as a weapon rather than a float, and the emissive floor keeps it off
  // the water's own blue.
  /* Light steel, not the dark hull grey. The first pass used a near-black body on
     near-black water and only the amber nose showed, so each bomb read as a floating
     triangle. The nose stays warm so the cluster still reads as ordnance, but it is a
     pale brass rather than the pickup's gold — the two must not be mistaken for one
     another at a glance. */
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x7e8b9c, metalness: 0.7, roughness: 0.4,
    emissive: 0x1a2530, emissiveIntensity: 1.0,
  });
  const noseMat = new THREE.MeshStandardMaterial({
    color: 0xe0c078, metalness: 0.45, roughness: 0.45,
    emissive: 0x8a6a24, emissiveIntensity: 0.85,
  });

  const body = new THREE.SphereGeometry(u * 0.062, 12, 9);
  const nose = new THREE.ConeGeometry(u * 0.056, u * 0.082, 12);
  const fin = new THREE.BoxGeometry(u * 0.012, u * 0.07, u * 0.058);

  /* 0.14 units clear of the ring's outer edge at 0.86, and no further out than this.
     The ship starts 1.21 units above the bottom of the field (FLOOR_MARGIN of a view
     fitted to 11 hulls), the bomb at 6 o'clock hangs a further 0.14 below its own
     centre, and past about R = 1.0 the middle bomb is off the field at the floor line. */
  const R = u * 1.0;
  for (let i = 0; i < S.BOMBS_MAX; i++) {
    const b = new THREE.Group();

    const shell = new THREE.Mesh(body, bodyMat);
    shell.scale.set(1, 0.82, 1.25);
    b.add(shell);

    const tip = new THREE.Mesh(nose, noseMat);
    tip.rotation.x = -Math.PI / 2;          // the cone's +Y nose onto -Z, the way the hull flies
    tip.position.z = -u * 0.104;
    b.add(tip);

    // Three fins at 120 degrees, aft of the body — the tail that makes it read as a bomb
    // rather than a bullet.
    for (let k = 0; k < 3; k++) {
      const f = new THREE.Mesh(fin, bodyMat);
      f.position.z = u * 0.082;
      f.rotation.z = (k / 3) * Math.PI * 2;
      f.position.x = Math.sin(f.rotation.z) * u * 0.03;
      f.position.y = Math.cos(f.rotation.z) * u * 0.03;
      b.add(f);
    }

    b.visible = false;
    g.add(b);
  }

  // Below the hull and the ring, so neither is cut by it.
  g.position.y = -0.28;
  scene.add(g);
  return g;
}

/* 5 o'clock is 150 degrees round from twelve and 7 o'clock is 210; the bombs are spread
   evenly between those two, endpoints included.

   The spread follows the count rather than filling a fixed five-slot grid. Two reasons,
   and the second is the one that matters: a fixed grid puts three bombs at 150/165/180,
   all on one side of the hull, which is not "either side of the ship" at all — and with
   two bombs it puts them at 150/165 instead of the 5 and 7 o'clock the placement was
   drawn around. Spreading across the full arc keeps the rack symmetric about the
   centreline at every count, and lands exactly on those two positions at two bombs. */
function syncBombIcons() {
  if (!bombIcons) return;
  const n = run.bombs;
  const R = world.unit * 1.0;
  for (let i = 0; i < bombIcons.children.length; i++) {
    const b = bombIcons.children[i];
    b.visible = i < n;
    if (!b.visible) continue;
    const t = n === 1 ? 0.5 : i / (n - 1);
    const a = THREE.MathUtils.lerp(
      THREE.MathUtils.degToRad(150), THREE.MathUtils.degToRad(210), t,
    );
    b.position.set(Math.sin(a) * R, 0, -Math.cos(a) * R);
  }
}
let thrustDebug = false;
let spawnHold = false;
const muzzleOut = [];

/* ------------------------------------------------------------------- HUD --- */
const $ = id => document.getElementById(id);
const hud = {
  score: $('score'), best: $('best'), wave: $('wave'), weapon: $('weapon'),

  root: $('hud'), over: $('over'), title: $('ovTitle'), sub: $('ovSub'),
  body: $('ovBody'), cta: $('ovCta'), ovScore: $('ovScore'), ovBest: $('ovBest'),
  keys: $('ovKeys'), musicBtn: $('musicBtn'), autoBtn: $('autoBtn'), pauseBtn: $('pauseBtn'),
};

function pips(el, n, total, cls) {
  if (el.childElementCount !== total) {
    el.textContent = '';
    for (let i = 0; i < total; i++) {
      const d = document.createElement('div');
      d.className = `pip ${cls}`;
      el.appendChild(d);
    }
  }
  for (let i = 0; i < el.childElementCount; i++) el.children[i].classList.toggle('on', i < n);
}

function syncHud() {
  hud.score.textContent = run.score.toLocaleString();
  hud.best.textContent = run.best.toLocaleString();
  hud.wave.textContent = run.wave;
  pips(hud.weapon, run.weapon, S.WEAPON_MAX, '');
  // The shield is drawn in the field, around the hull; the HUD no longer carries it.
}

function showOverlay({ title, sub, body, cta, score, best, keys }) {
  hud.title.textContent = title;
  hud.sub.textContent = sub;
  hud.body.innerHTML = body;
  hud.cta.textContent = cta;
  hud.keys.style.display = keys ? '' : 'none';
  hud.ovScore.style.display = score === undefined ? 'none' : '';
  hud.ovBest.style.display = best === undefined ? 'none' : '';
  if (score !== undefined) hud.ovScore.textContent = score.toLocaleString();
  if (best !== undefined) hud.ovBest.textContent = best;
  hud.over.classList.remove('hidden');
}
const hideOverlay = () => hud.over.classList.add('hidden');

/* ------------------------------------------------------------ the run --- */
/* The ship's shadow, and the only cue a straight-down camera has that the hull is
 * tipping out of plane.
 *
 * The camera is orthographic and looks straight down an axis, so the wingtips moving up
 * and down — which is what a bank *is* — projects to zero pixels. Everything the bank
 * reads by has to come from what the roll does to something else, and the thing it moves
 * most legibly is the shadow the ship casts on the water below it. The shadow slides
 * toward the dipped wingtip and stretches along the span, which is where the gap to the
 * water has opened up.
 *
 * A quad with a soft edge rather than a shadow map: the water is a custom shader, so
 * real shadows would mean wiring light and shadow chunks into it, for a result this one
 * fake already reaches. */
const SHADOW_Y = -0.75;   // above the island rock (-0.85), well below the hull (0)

function makeShadow() {
  const N = 96;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const ctx = cv.getContext('2d');
  /* Opaque greyscale, not black-with-alpha, and that distinction is the whole trick.
     A shadow drawn as a dark overlay was invisible: the water it falls on is already
     near-black, so darkening it further has nothing left to take. Multiplied instead,
     the gradient *scales* whatever is underneath — the white rim is untouched, the core
     drops to a twelfth — so it reads on the island rock and on the brighter water, and
     disappears on the darkest water exactly as a real shadow would. */
  const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  g.addColorStop(0.00, 'rgb(20,20,20)');
  g.addColorStop(0.40, 'rgb(72,72,72)');
  g.addColorStop(0.70, 'rgb(172,172,172)');
  g.addColorStop(0.88, 'rgb(232,232,232)');
  g.addColorStop(1.00, 'rgb(255,255,255)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, N, N);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;

  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: tex, color: 0xdceaf6, transparent: true,
      depthWrite: false, blending: THREE.MultiplyBlending,
    }));
  m.renderOrder = 1;
  scene.add(m);
  return m;
}

/* The shield, as a ring around the hull rather than a bar in a corner.
 *
 * A bar at the bottom of the screen was in every way a worse instrument: the thing it
 * measures is the ship, and reading it meant looking somewhere the ship is not. The ring
 * is co-located with what it describes, and its arc is the level — full circle, and a
 * gap that grows as the shield is chewed through.
 *
 * One full ring, drawn partially, rather than geometry rebuilt on every change: the
 * fragment shader discards everything past `uFill`, so the level is a single float and
 * regenerating a shield costs nothing. The angle is measured from the nose, so the gap
 * opens where the ship is pointing and the arc retreats behind it. */
const SHIELD_VERT = `
  varying vec2 vP;
  void main() {
    vP = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const SHIELD_FRAG = `
  uniform float uFill;    // 0..1 of the circle that is still shield
  uniform float uHot;     // 0 cool blue .. 1 critical red
  uniform float uFlash;   // spikes on a hit, decays
  uniform float uGain;    // spikes on a pickup, decays more slowly
  uniform float uClock;
  varying vec2 vP;
  void main() {
    // Angle from the nose (-Z), clockwise seen from above: 0 at the nose, 0.25 at the
    // right wingtip, and so round. fract() folds the negative half onto the far side.
    float t = fract(atan(vP.x, -vP.y) / 6.28318530718 + 1.0);
    if (t > uFill) discard;

    // A soft trailing edge. A hard cut reads as a pie chart with a slice removed;
    // this reads as an arc running out.
    float edge = smoothstep(uFill, max(uFill - 0.045, 0.0), t);
    // The leading edge is the bright head of the arc.
    float head = smoothstep(0.035, 0.0, uFill - t);

    /* Deeply saturated, and deliberately not bright. Additive blending over the water
       already raises the value, and the bloom pass desaturates whatever is brightest —
       a pale blue written here arrives white on screen. The saturation is what has to
       survive both, so the colour starts dark and mostly blue and only the head of the
       arc is allowed toward white. */
    vec3 cool = vec3(0.10, 0.34, 1.00);
    vec3 hot  = vec3(1.00, 0.10, 0.12);
    vec3 c = mix(cool, hot, uHot);

    // A pulse only once it is critical, so calm blue never blinks at you.
    float pulse = 1.0 + uHot * 0.30 * sin(uClock * 11.0);
    // A pickup brightens the ring rather than flashing it white the way a hit does: the
    // two have to be told apart in a peripheral glance, not read from colour alone.
    vec3 outc = c * pulse + vec3(0.9, 0.95, 1.0) * (head * 0.16 + uFlash * 0.35)
              + vec3(0.45, 0.85, 1.0) * uGain * 0.5;
    gl_FragColor = vec4(outc, edge * (0.30 + 0.5 * uFlash + head * 0.22 + uGain * 0.35));
  }`;

/* Sized off the hull's own extent, not chosen by eye. The hull is **wider than it is
   long** — span 1.21 units against a length of 1.0 — so the largest half-extent is 0.61
   and a ring has to clear that plus a margin. The first pass used 1.16/1.34, which put
   the ring's diameter at 2.3× the hull and, worse, pushed its lower edge past the floor
   line where the ship starts: the ring was already being clipped by the bottom of the
   screen, which left no room at all outside it for anything else. */
function makeShieldRing() {
  const inner = world.unit * 0.74, outer = world.unit * 0.86;
  const geo = new THREE.RingGeometry(inner, outer, 128, 1).rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    vertexShader: SHIELD_VERT,
    fragmentShader: SHIELD_FRAG,
    uniforms: {
      uFill: { value: 1 },
      uHot: { value: 0 },
      uFlash: { value: 0 },
      uGain: { value: 0 },
      uClock: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(geo, mat);
  // Below the hull so the aircraft draws over it, above the shadow so it is not buried.
  m.position.y = -0.28;
  m.renderOrder = 2;
  scene.add(m);
  return m;
}

function makeShip() {
  if (!shipShadow) shipShadow = makeShadow();
  if (!shieldRing) shieldRing = makeShieldRing();
  if (!bombIcons) bombIcons = makeBombIcons();
  syncBombIcons();
  /* The group is hidden once, at the death that ends a run, and each new run re-shows
     it. The per-icon count is syncBombIcons's job above; this is the group itself. */
  bombIcons.visible = true;
  if (shipRig) shipRig.node.removeFromParent();
  shipRig = ship.buildPlayer();
  scene.add(shipRig.node);
  /* At the bottom line, on the floor the ship will settle onto — starting mid-screen
     would make the first thing a player does be fall. */
  shipRig.node.position.set(0, 0, world.bottom - viewH * S.FLOOR_MARGIN);
  return shipRig;
}

function startRun() {
  run = S.newRun(run.best);
  /* The run-scoped clocks, reset with the run. `directorT` in particular: it counts to 26
     to advance a wave, and a restart that inherits it opens the new run already past the
     threshold, so the wave ticks up on the first frame. Nothing throws and a short run
     never reaches 26, which is why this only surfaced in a long soak. */
  directorT = 0;
  spawnT = 1.2;
  fireT = 0;
  clearTimeout(overTimer); overTimer = 0;
  actors.clearAll();
  fx.clear();
  makeShip();
  seedTurrets();
  run.phase = 'playing';
  hideOverlay();
  hud.root.classList.add('on');
  audio.begin().then(() => {
    /* The engine bed needs a decoded buffer and the buffers arrive a moment after this
       frame — starting it here synchronously finds nothing and leaves the whole run
       silent. Await the load, then start it, honouring a pause taken in the meantime. */
    if (run.phase === 'paused') { audio.suspendMusic(); return; }
    audio.engineOn();
  });
}

let overTimer = 0;
function endRun() {
  run.phase = 'over';
  const record = S.settleBest(run);
  audio.engineOff();
  /* The death blast gets its moment: the panel arrives after the shockwave has crossed
     the water, not on top of it. The timer is module state, not run state, because a
     restart mid-blast has to cancel it or the old run's panel lands on the new one. */
  clearTimeout(overTimer);
  overTimer = setTimeout(() => {
    overTimer = 0;
    showOverlay({
      title: 'DOWN',
      sub: record ? 'NEW BEST' : 'NIGHT WATCH',
      body: record
        ? 'You put the best number of the night on the board.'
        : 'The Kestrel went into the water. The board remembers.',
      cta: 'PRESS ENTER OR TAP TO FLY AGAIN',
      score: run.score,
      best: `BEST ${run.best.toLocaleString()}`,
      keys: false,
    });
  }, 1500);
}

function showTitle() {
  run.phase = 'title';
  makeShip();
  hud.root.classList.remove('on');
  showOverlay({
    title: 'KESTREL',
    sub: 'NIGHT WATCH',
    body: 'Fly a twin-thrust interceptor down a black coast. Enemy aircraft, '
        + 'shore turrets and the patterns they lay down — thread it all.',
    cta: 'PRESS ENTER OR TAP TO LAUNCH',
    keys: true,
  });
}

function togglePause(force) {
  if (run.phase === 'playing' && force !== false) {
    run.phase = 'paused';
    audio.suspendMusic();
    // The engine bed goes with the music. It is a looping thruster drone under the
    // ship, so leaving it running while the field is frozen is the one sound that
    // would insist the ship is still flying.
    audio.engineOff();
    showOverlay({
      title: 'HELD', sub: 'PAUSED', body: '', cta: 'PRESS P TO RESUME', keys: false,
    });
  } else if (run.phase === 'paused') {
    run.phase = 'playing';
    audio.resumeMusic();
    audio.engineOn();
    hideOverlay();
  }
}

/* ------------------------------------------------------------- director --- */
let directorT = 0, spawnT = 1.2, fireT = 0;

function difficulty() { return 1 + (run.wave - 1) * 0.16; }

function spawnChunk() {
  const d = difficulty();
  const roll = Math.random();
  const x = (Math.random() - 0.5) * viewW * 0.7;

  if (roll < 0.42) {
    // A line of divers, evenly spaced, arriving as one shape.
    const n = 3 + Math.min(3, Math.floor(run.wave / 3));
    for (let i = 0; i < n; i++) {
      actors.spawnEnemy('diver', x + (i - (n - 1) / 2) * unit * 1.4,
        { z: world.top - 14 - Math.abs(i - (n - 1) / 2) * unit * 0.8 });
    }
  } else if (roll < 0.72) {
    const n = 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) actors.spawnEnemy('weaver', x + i * unit * 2, { z: world.top - 14 });
  } else if (roll < 0.88 || run.wave < 3) {
    actors.spawnEnemy('bomber', x, { z: world.top - 18 });
  } else {
    for (let i = 0; i < 2; i++) actors.spawnEnemy('bomber', x + (i - 0.5) * unit * 3, { z: world.top - 18 });
  }
  // A little slack so the density rises with the wave rather than staying constant.
  spawnT = Math.max(0.55, (2.3 - run.wave * 0.09) / d);
}

/** Turrets stand on the islands, so they are placed when an island is placed. */
function seedTurrets() {
  for (const isl of field.islands) placeTurrets(isl, true);
}

function placeTurrets(isl, initial) {
  // `spawnHold` gates turrets as well as aircraft. It exists so a measurement of one
  // thing is not contaminated by the wave laying down more of it, and a turret that
  // turns up uninvited during such a measurement invalidates it silently.
  if (!initial && (spawnHold || Math.random() > Math.min(0.62, 0.16 + run.wave * 0.05))) return;
  const count = 1 + (Math.random() < Math.min(0.5, run.wave * 0.06) ? 1 : 0);
  const patternRoll = Math.random();
  const pattern = patternRoll < 0.3 ? 'aim' : patternRoll < 0.78 ? 'fan' : 'spiral';
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = isl.radius * (0.25 + Math.random() * 0.4);
    const c = Math.cos(isl.group.rotation.y), s = Math.sin(isl.group.rotation.y);
    const ox = Math.cos(a) * r, oz = Math.sin(a) * r;
    actors.spawnTurret(
      isl.x + ox * c - oz * s,
      -0.9,
      isl.z + ox * s + oz * c,
      pattern);
  }
}

/* ------------------------------------------------------------- weapons --- */
function fireWeapon() {
  if (!shipRig) return;
  const ms = shipRig.muzzles(muzzleOut);
  const c = shipRig.node.position;
  const sp = unit * 3.1 * world.pace;
  const r = unit * 0.05;
  const lvl = run.weapon;

  const shot = (x, z, deg, size = 1) => {
    const a = deg * Math.PI / 180;
    actors.bullets.player.spawn(x, z, Math.sin(a) * sp, -Math.cos(a) * sp, r * size);
  };

  if (lvl === 1) {
    shot((ms[0].x + ms[1].x) / 2, ms[0].z, 0, 1.15);
  } else if (lvl === 2) {
    for (const m of ms) shot(m.x, m.z, 0);
  } else if (lvl === 3) {
    for (const m of ms) shot(m.x, m.z, 0);
    shot(c.x, c.z - unit * 0.2, 0, 1.3);
  } else {
    for (const m of ms) shot(m.x, m.z, 0);
    shot(ms[0].x, ms[0].z, -11, 0.85);
    shot(ms[1].x, ms[1].z, 11, 0.85);
  }
  run.shotsFired++;
  audio.play('laser', { gain: 0.85, rate: 0.98 + Math.random() * 0.06 });
}

function useBomb() {
  if (run.bombs <= 0 || run.phase !== 'playing') return;
  run.bombs--;
  syncBombIcons();
  const p = shipRig.node.position;
  actors.clearEnemyShots();
  fx.bomb(p.x, p.z, viewW * 0.75);
  audio.play('bomb');
  for (let i = actors.enemies.length - 1; i >= 0; i--) {
    const e = actors.enemies[i];
    e.hp -= 6;
    if (e.hp <= 0) { killEnemy(i, true); } else { fx.spark(e.x, e.z); }
  }
  for (let i = actors.turrets.length - 1; i >= 0; i--) {
    const t = actors.turrets[i];
    t.hp -= 6;
    if (t.hp <= 0) { fx.explode(t.x, t.z, 1.2); actors.destroyTurret(t); addScore(80); }
  }
  syncHud();
}

function addScore(n) { S.addScore(run, n); }

function killEnemy(index, scored) {
  const e = actors.enemies[index];
  if (!e) return;
  fx.explode(e.x, e.z, 0.8 + e.spec.scale, [1.0, 0.55, 0.2]);
  if (scored) {
    addScore(e.spec.score);
    // Bombers carry the pickups: the rare enemy is the reward for finding it.
    const chance = e.kind === 'bomber' ? 0.85 : 0.10;
    if (Math.random() < chance) actors.spawnPickup(e.x, e.z);
  }
  actors.kill(e);
  actors.enemies.splice(index, 1);
}

/* ----------------------------------------------------------- collisions --- */
function collide() {
  const p = shipRig.node.position;
  const playerR = unit * 0.085;      // smaller than the hull, as a shmup hitbox should be

  /* player shots against everything hostile */
  const pb = actors.bullets.player.live;
  for (let i = pb.length - 1; i >= 0; i--) {
    const b = pb[i];
    let hit = false;
    for (let j = actors.enemies.length - 1; j >= 0; j--) {
      const e = actors.enemies[j];
      const rr = e.r + b.r;
      if ((e.x - b.x) ** 2 + (e.z - b.z) ** 2 <= rr * rr) {
        e.hp -= 1;
        fx.spark(b.x, b.z, [0.7, 0.95, 1.0]);
        if (e.hp <= 0) killEnemy(j, true);
        hit = true;
        break;
      }
    }
    if (hit) { pb.splice(i, 1); continue; }
    for (let j = actors.turrets.length - 1; j >= 0; j--) {
      const t = actors.turrets[j];
      const rr = t.r + b.r;
      if ((t.x - b.x) ** 2 + (t.z - b.z) ** 2 <= rr * rr) {
        t.hp -= 1;
        fx.spark(b.x, b.z, [1.0, 0.8, 0.5]);
        if (t.hp <= 0) {
          fx.explode(t.x, t.z, 1.1, [1.0, 0.6, 0.25]);
          actors.destroyTurret(t);
          actors.turrets.splice(j, 1);
          addScore(80);
        }
        hit = true;
        break;
      }
    }
    if (hit) pb.splice(i, 1);
  }


  /* hostile shots against the ship */
  for (const pool of [actors.bullets.enemy, actors.bullets.turret]) {
    const list = pool.live;
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i];
      const rr = playerR + b.r;
      if ((p.x - b.x) ** 2 + (p.z - b.z) ** 2 <= rr * rr) {
        list.splice(i, 1);
        playerHit();
        return;
      }
    }
  }

  /* pickups */
  for (let i = actors.pickups.length - 1; i >= 0; i--) {
    const k = actors.pickups[i];
    const rr = playerR + k.r + unit * 0.1;   // generous: a pickup you miss is a bad feel
    if ((p.x - k.x) ** 2 + (p.z - k.z) ** 2 <= rr * rr) {
      actors.destroyPickup(k);
      actors.pickups.splice(i, 1);
      // The shield comes first: with no lives behind it, a pickup that heals is worth
      // more than one that only arms. The weapon and bomb grants still follow.
      S.takePickup(run);
      shieldGain = 1;
      if (run.weapon < S.WEAPON_MAX) run.weapon++;
      else if (run.bombs < S.BOMBS_MAX) { run.bombs++; syncBombIcons(); }
      addScore(50);
      audio.play('powerup');
      fx.ring(p.x, p.z, 1, unit * 0.9, 0.35, 1.0, 0.85, 0.35);
    }
  }
}

function playerHit() {
  const p = shipRig.node.position;
  const outcome = S.takeHit(run);
  shieldFlash = 1;

  if (outcome === 'none') {
    fx.shieldHit(p.x, p.z);
    audio.play('shield');
    fx.shake(0.25);
  } else {
    /* The shield is the whole of the player, so its going is the whole of the death:
       a blast no enemy produces, a long quake, and the mega-explosion recording —
       alone. Shield break *is* death now, so there is no separate shield-breaking
       event left for a crack to mark. The bomb's own detonation is not borrowed
       here either: that sound means *the bomb*. */
    fx.deathBlast(p.x, p.z);
    audio.play('death');
    endRun();
  }
  syncHud();
}

/* ----------------------------------------------------------------- loop --- */
let last = performance.now();
let clock = 0;
let fpsAccum = 0, fpsFrames = 0, fps = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000;
  const dt = Math.min(0.05, raw);
  last = now;
  clock += dt;
  // Measured against the raw delta, not the clamped one: the clamp is what keeps a
  // stalled tab from teleporting the ship, and reporting it would hide every slow frame.
  fpsAccum += raw; fpsFrames++;
  if (fpsAccum >= 0.5) { fps = fpsFrames / fpsAccum; fpsAccum = 0; fpsFrames = 0; }

  if (input.tapped('music')) { toggleMusic(); audio.play('click'); }
  if (input.tapped('autofire')) { toggleAutoFire(); audio.play('click'); }
  if (input.tapped('pause') && (run.phase === 'playing' || run.phase === 'paused')) togglePause();

  const playing = run.phase === 'playing';

  if (playing || run.phase === 'title') {
    world.speed = unit * (1.05 + Math.min(0.7, run.wave * 0.05)) * world.pace;
    world.fireRate = S.fireRate(run.wave);
    field.update(dt, world.speed, playing ? {
      onSpawn: isl => placeTurrets(isl, false),
      onRecycle: isl => {
        for (let i = actors.turrets.length - 1; i >= 0; i--) {
          const t = actors.turrets[i];
          if (Math.abs(t.z - isl.z) < 40 && Math.abs(t.x - isl.x) < isl.radius * 1.4) {
            actors.destroyTurret(t);
            actors.turrets.splice(i, 1);
          }
        }
      },
    } : {});
  }

  if (playing && shipRig) {
    const inp = input.read(viewW, viewH, dt);
    const p = shipRig.node.position;

    /* Vertical is thrust, not a direction.
     *
     * Holding the thrust key climbs; the instant it is released the ship sinks back at
     * a steady rate that is deliberately slower than the climb, so letting go costs
     * ground without feeling like a punishment. There is no back key — the sink is the
     * only backward motion, which is why Down is unbound.
     *
     * Touch keeps drag-to-follow on both axes: under a finger the ship *is* where the
     * finger is, and a thrust model would fight that. The two schemes are deliberately
     * different rather than accidentally so. */
    thrustDebug = inp.thrust > 0;
    const climb = unit * 1.7 * world.pace * S.SHIP_PACE;
    const sink = climb * S.SINK_RATIO;
    const thrusting = inp.thrust > 0;
    p.x += inp.x * climb * dt + inp.dragX;
    p.z += (thrusting ? -climb : sink) * dt + inp.dragZ;

    /* The ceiling is a third of the way down, not the top edge. Enemies appear just
       above it and fly down, so a ship that could reach the spawn line would be trading
       its life for position rather than making a choice. */
    const mx = viewW * 0.44;
    const mzCeil = world.top + viewH * S.CLIMB_FRACTION;
    const mzFloor = world.bottom - viewH * S.FLOOR_MARGIN;
    p.x = Math.max(-mx, Math.min(mx, p.x));
    p.z = Math.max(mzCeil, Math.min(mzFloor, p.z));

    // Bank into the turn; the surfaces follow, which is the read that makes the
    // ship feel flown rather than slid. Under thrust the nose lifts and the flaps
    // come down, so the hull agrees with what the engine is doing.
    shieldFlash = Math.max(0, shieldFlash - dt * 4.5);
    shieldGain = Math.max(0, shieldGain - dt * 2.2);
    const bank = -inp.x * 0.42;
    /* Slides toward the dipped wing and stretches along the span. `-bank` is the steering
       side: banking right dips the right wing, and the shadow travels right with it. */
    shipShadow.visible = shipRig.node.visible;
    /* Offset far enough to say which way the ship is tipping, not so far that it reads
       as a patch of water rather than the ship's shadow. */
    shipShadow.position.set(p.x - bank * world.unit * 0.95, SHADOW_Y, p.z + world.unit * 0.18);
    shipShadow.scale.set(
      world.unit * (1.95 + Math.abs(bank) * 3.2), 1, world.unit * 1.95);
    shipRig.setPose({
      roll: bank,
      pitch: thrusting ? -0.11 : 0.05,
      aileron: inp.x * 0.5,
      flap: thrusting ? 0 : 0.28,
    });
    // The plume and the thruster bed are driven by the same signal, because they are
    // the same event: a longer plume with a quiet engine reads as a broken effect.
    const shieldPct = Math.max(0, Math.min(1, run.shield / S.SHIELD_MAX));
    shieldRing.visible = true;
    shieldRing.position.set(p.x, -0.28, p.z);
    shieldRing.material.uniforms.uFill.value = shieldPct;
    // Reddening begins before critical and completes at empty, so the colour is a
    // rising warning rather than a switch that flips at one number.
    shieldRing.material.uniforms.uHot.value = 1 - Math.min(1, Math.max(0, (shieldPct - 0.12) / 0.43));
    shieldRing.material.uniforms.uFlash.value = shieldFlash;
    shieldRing.material.uniforms.uGain.value = shieldGain;
    shieldRing.material.uniforms.uClock.value = clock;
    // Follows the hull's position and ignores its roll, exactly as the ring does: an
    // ordnance rack that spun with the bank would read as a broken effect.
    bombIcons.position.set(p.x, -0.28, p.z);
    shipRig.setPlume(0.6 + 0.4 * Math.abs(Math.sin(clock * 9)), thrusting ? 1 : 0);
    shipRig.setStrobe(clock);
    audio.engineLevel(Math.min(1, Math.abs(inp.x) * 0.8 + (thrusting ? 1 : 0)));

    fireT -= dt;
    const wantFire = inp.firing || autoFire
      || (input.touch && (Math.abs(inp.x) > 0 || inp.dragX || inp.dragZ));
    if (wantFire && fireT <= 0) { fireT = 0.105; fireWeapon(); }

    if (input.takeBomb()) useBomb();


    S.tickShield(run, dt);
    directorT += dt;
    spawnT -= dt;
    if (spawnT <= 0 && !spawnHold) spawnChunk();
    if (directorT > 26) { directorT = 0; run.wave++; addScore(200 * run.wave); syncHud(); }

    actors.update(dt, { x: p.x, z: p.z }, (role, x, z, gain) => audio.play(role, { gain }));
    collide();
    syncHud();
  } else if (run.phase === 'title' && shipRig) {
    // The ship drifts behind the title so the first thing seen is the hull.
    /* The hull is the title screen's subject, so it is placed rather than left
       wherever the last run ended, and its engines are lit: a dead ship behind the
       logo is a screenshot, a running one is an invitation. */
    const tx = Math.sin(clock * 0.5) * viewW * 0.05;
    shipRig.node.position.set(tx, 0, world.bottom - viewH * S.FLOOR_MARGIN);
    shipRig.setPose({ roll: Math.sin(clock * 0.5) * 0.12, aileron: Math.sin(clock * 0.5) * 0.3 });
    if (shieldRing) {
      shieldRing.visible = true;
      shieldRing.position.set(tx, -0.28, world.bottom - viewH * S.FLOOR_MARGIN);
      shieldRing.material.uniforms.uFill.value = 1;
      shieldRing.material.uniforms.uHot.value = 0;
      shieldRing.material.uniforms.uFlash.value = 0;
      shieldRing.material.uniforms.uGain.value = 0;
      shieldRing.material.uniforms.uClock.value = clock;
    }
    if (bombIcons) bombIcons.position.set(tx, -0.28, world.bottom - viewH * S.FLOOR_MARGIN);
    // Follows the drifting hull, or it sits orphaned in the water beside a level ship.
    if (shipShadow) {
      shipShadow.visible = true;
      shipShadow.position.set(tx, SHADOW_Y, world.bottom - viewH * S.FLOOR_MARGIN + world.unit * 0.18);
      shipShadow.scale.set(world.unit * 1.95, 1, world.unit * 1.95);
    }
    shipRig.setPlume(0.72 + 0.28 * Math.abs(Math.sin(clock * 7)));
    shipRig.setStrobe(clock);
    shipRig.setPlume(0.6 + 0.4 * Math.sin(clock * 7));
    shipRig.setStrobe(clock);
  } else if (run.phase === 'over' && shipRig) {
    // The hull went up with the blast, so what is left on the water is the scorch, not
    // the ship. Every frame, not once: this is the read, and a restart rebuilds the
    // rig and re-shows the ring and icons through their own branches.
    shipRig.node.visible = false;
    if (shieldRing) shieldRing.visible = false;
    if (bombIcons) bombIcons.visible = false;
    if (shipShadow) shipShadow.visible = false;
  }

  fx.update(dt);
  syncOverlayTriggers();
  render();
}

function syncOverlayTriggers() {
  if (input.tapped('start')) {
    if (run.phase === 'title' || run.phase === 'over') startRun();
    else if (run.phase === 'paused') togglePause();
  }
  if (input.touch && (run.phase === 'title' || run.phase === 'over')) {
    // A tap on the overlay starts the run; the overlay itself is pointer-transparent
    // once hidden, so this only fires while it is up.
    if (overlayTapped) { overlayTapped = false; startRun(); }
  }
}

let overlayTapped = false;
hud.over.addEventListener('pointerdown', () => { overlayTapped = true; });

function render() {
  renderer.info.reset();
  if (composer) {
    // Shake is applied to the camera, not the scene, so nothing else has to know.
    camera.position.x = fx.shakeOffset.x;
    camera.position.z = fx.shakeOffset.z;
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

/* ----------------------------------------------------------------- wire --- */
/* Both toggles paint through one function. The label and `aria-pressed` are two views
   of the same state and writing them at four call sites is how they come to disagree. */
function paintToggles() {
  hud.musicBtn.setAttribute('aria-pressed', String(audio.musicOn));
  hud.musicBtn.textContent = audio.musicOn ? '♪ MUSIC' : '♪ OFF';
  hud.autoBtn.setAttribute('aria-pressed', String(autoFire));
  hud.autoBtn.textContent = autoFire ? '⚡ AUTO' : 'AUTO';
}

function toggleMusic() { audio.toggleMusic(); paintToggles(); }

/** Autofire is a held-key relief, not a difficulty setting: the cannons fire without the
 *  player holding anything. Off by default and remembered once chosen, like the music. */
function toggleAutoFire() { autoFire = !autoFire; S.saveAutoFire(autoFire); paintToggles(); }

hud.musicBtn.addEventListener('click', () => { toggleMusic(); audio.play('click'); });
hud.autoBtn.addEventListener('click', () => { toggleAutoFire(); audio.play('click'); });
hud.pauseBtn.addEventListener('click', () => togglePause());
paintToggles();

addEventListener('resize', layout);
layout();
showTitle();
syncHud();
bootBox.classList.add('gone');
requestAnimationFrame(frame);

if (audio.failed.length) fail(`some audio files did not load:\n${audio.failed.join('\n')}`);

/* ------------------------------------------------------------- harness --- */
/* What the headless driver needs and no player does: a way in without a keyboard. */
window.SHMUP = {
  THREE, scene, camera, world, run: () => run,
  start: startRun, pause: () => togglePause(), over: endRun, title: showTitle,
  spawn: (kind, x) => actors.spawnEnemy(kind, x || 0),
  turret: (x, z, pattern) => actors.spawnTurret(x || 0, -0.9, z || 0, pattern || 'fan'),
  pickup: (x, z) => actors.spawnPickup(x || 0, z || 0),
  /** Parks an island where a frame can actually see it. Islands are spawned off the top
     and recycled off the bottom, so a screenshot taken at random catches whatever part
     of one happens to be crossing the frame. */
  islandAt: (x, z, radius) => {
    const isl = field.islands[0];
    /* Deliberately not `placeIsland`: that picks its own random radius and seed, so the
       caller's size and shape were silently overwritten and the island never arrived
       where the frame asked for it. Recycling still re-seeds it when it leaves. */
    field.shapeIsland(isl, radius || world.unit * 1.5, 41.7);
    isl.x = x;
    isl.z = z;
    isl.group.position.set(x, isl.group.position.y, z);
    return isl;
  },
  hit: playerHit, bomb: useBomb, audio,
  turrets: () => actors.turrets.map(t => ({ x: t.x, z: t.z, spin: t.spin })),
  turretClear: () => { for (const t of actors.turrets) t.alive = false; },
  enemyClear: () => { for (const e of actors.enemies) e.alive = false; },
  /** Stops the director laying down ships of its own, so a measurement of how often one
     ship fires is a measurement of that ship and not of the wave. */
  holdSpawns: (v) => { spawnHold = !!v; },
  /** Puts the ship somewhere exact. Driving it there with input takes seconds and lands
     wherever the wind takes it, which no assertion about aim can tolerate. */
  /* Clamped here rather than left to the game loop's own clamp. That clamp lives in the
     branch that only runs while playing, so placing a ship outside the field on a run that
     has already ended leaves it parked at whatever was asked for — and the next check
     then measures an empty sky. */
  placeShip: (x, z) => {
    if (!shipRig) return;
    const mzCeil = world.top + viewH * S.CLIMB_FRACTION;
    const mzFloor = world.bottom - viewH * S.FLOOR_MARGIN;
    shipRig.node.position.set(x, 0, Math.max(mzCeil, Math.min(mzFloor, z)));
  },
  setWave: n => { run.wave = n; },
  setShield: v => { run.shield = Math.max(0, Math.min(S.SHIELD_MAX, v)); },
  shipVisible: () => (shipRig ? shipRig.node.visible : null),
  shake: () => fx.shakeState(),
  setWeapon: n => { run.weapon = n; },
  setBombs: n => { run.bombs = n; syncBombIcons(); },
  debug: {
    get input() { return { x: input.x, z: input.z, firing: input.firing }; },
    forceInput(o) { input.override(o); },
    clearInput() { input.clearOverride(); },
  },
  stats() {
    return {
      phase: run.phase, score: run.score, best: run.best,
      weapon: run.weapon, bombs: run.bombs, shield: Math.round(run.shield), shieldMax: S.SHIELD_MAX,
      wave: run.wave, unit, fps: Math.round(fps),
      shotsFired: run.shotsFired,
      thrust: thrustDebug,
      viewW, viewH,
      enemies: actors.enemies.length, turrets: actors.turrets.length,
      playerX: shipRig ? +shipRig.node.position.x.toFixed(2) : null,
      playerZ: shipRig ? +shipRig.node.position.z.toFixed(2) : null,
      pickups: actors.pickups.length,
      playerShots: actors.bullets.player.live.length,
      enemyShots: actors.bullets.enemy.live.length + actors.bullets.turret.live.length,
      shipNodes: shipRig ? shipRig.node.children.length : 0,
      audioFailed: audio.failed.slice(),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
    };
  },
};