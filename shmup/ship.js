/* The airframe: loading `kestrel/export/kestrel.glb`, and turning it into the two
 * things the game needs from it.
 *
 * Two rigs come out of one file, and they are different on purpose:
 *
 *   - the **player** keeps the full glTF hierarchy, because the control surfaces are
 *     driven from input and a merged mesh cannot flap;
 *   - every **enemy** is a single merged airframe mesh plus a plume, two draw calls,
 *     because a swarm of forty ships at forty-nine meshes each is two thousand.
 *
 * Node names are the contract. `kestrel-export` lists what the file carries but the
 * game depends on a narrower set, and a rename upstream would otherwise fail as a
 * control surface that silently stops moving — so the set is asserted at load and a
 * miss is reported by name rather than discovered in play.
 */

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';

const GLB_URL = 'kestrel/export/kestrel.glb';

/* What the game reads by name. Anything here that goes missing is a bug in the
   export, not something the game can route around. */
const REQUIRED = [
  'Body', 'Canopy', 'Wing_L', 'Wing_R',
  'Aileron_L', 'Aileron_R', 'Flap_L', 'Flap_R',
  'Engine_L', 'Engine_R', 'Exhaust_L', 'Exhaust_R', 'Gun_L', 'Gun_R',
  'Exhaust_L_Plume', 'Exhaust_R_Plume',
  'Gun_L_Muzzle', 'Gun_R_Muzzle',
  'Wing_L_NavLamp', 'Wing_R_NavLamp',
];

const PLUME_MESHES = new Set(['Exhaust_L_Plume', 'Exhaust_R_Plume']);
const AIRFRAME_MAT = 'KestrelAirframe';

function findByName(root, name) {
  let hit = null;
  root.traverse(o => { if (!hit && o.name === name) hit = o; });
  return hit;
}

/** Xenon strobe envelope, not a sine: near-vertical attack, a short plateau, then an
 *  exponential decay as the tube empties. `report.md` is where that shape is argued
 *  for — the asymmetry is most of what makes it read as a lamp rather than a bulb. */
function strobe(phase) {
  if (phase < 0.045) return phase / 0.045;
  if (phase < 0.11) return 1;
  if (phase < 0.55) return Math.exp(-(phase - 0.11) * 13);
  return 0;
}
/* An unlit position light is still a piece of dark coloured glass, so the lens keeps
   a floor: without it the lamp blinks between very bright and a hole in the wing. */
const NAV_FLOOR = 0.22;

/** A soft radial glow, drawn once into a canvas. The alternative — a flat quad —
 *  reads as a rectangle of light, and a sprite sheet would be an asset this project
 *  does not otherwise ship. */
function glowTexture(THREE) {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0.00, 'rgba(255,255,255,1)');
  g.addColorStop(0.30, 'rgba(170,242,255,0.60)');
  g.addColorStop(0.65, 'rgba(90,190,255,0.18)');
  g.addColorStop(1.00, 'rgba(60,150,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export async function loadShip(THREE, renderer) {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(GLB_URL);
  const root = gltf.scene;

  const missing = REQUIRED.filter(n => !findByName(root, n));
  if (missing.length) {
    throw new Error(
      `kestrel.glb is missing the node(s) this game is built on: ${missing.join(', ')}.\n` +
      `Regenerate the export with kestrel/tools/export.mjs, or update REQUIRED in shmup/ship.js.`);
  }

  /* ------------------------------------------------------------ materials --- */
  // The export collapses the whole weathered airframe into one material, which is
  // exactly what a game wants — but it also collapses the exhaust glow into it, so
  // the plume geometry arrives as opaque grey hull. One material assignment fixes it.
  const plumeMat = new THREE.MeshBasicMaterial({
    color: 0x9df3ff, transparent: true, opacity: 0.8,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });

  const navMats = [];
  root.traverse(o => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (m && m.name === 'NavPortRed') navMats.push({ mat: m, side: -1 });
      if (m && m.name === 'NavStarGreen') navMats.push({ mat: m, side: 1 });
    }
  });
  for (const { mat } of navMats) {
    mat.emissive = mat.emissive || new THREE.Color(0x000000);
    mat.emissiveIntensity = 1;
  }

  // Swap the plume's material on the live hierarchy.
  for (const name of PLUME_MESHES) {
    const node = findByName(root, name);
    if (node) node.traverse(o => { if (o.isMesh) o.material = plumeMat; });
  }

  /* ------------------------------------------------------- enemy template --- */
  // Bake every airframe mesh into one geometry in ship space. Only position, normal
  // and uv survive the merge, so any mesh missing one of them gets it filled rather
  // than dropped — mergeGeometries refuses a mismatched attribute set outright.
  const bodyParts = [];
  const plumeParts = [];
  root.updateMatrixWorld(true);
  const shipRoot = findByName(root, 'Ship') || root;
  const toShip = new THREE.Matrix4().copy(shipRoot.matrixWorld).invert();

  root.traverse(o => {
    if (!o.isMesh) return;
    const inPlume = PLUME_MESHES.has(o.name) || isUnderPlume(o);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const isAirframe = mats.some(m => m && m.name === AIRFRAME_MAT);
    if (!inPlume && !isAirframe) return;      // stencils, glass and nav lenses are not carried

    let g = o.geometry.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    // mergeGeometries refuses a batch where some geometries are indexed and some are
    // not, and the glTF mixes both. Dropping to non-indexed everywhere costs a little
    // vertex count on one ship's worth of geometry and removes the whole class of failure.
    if (g.index) {
      const flat = g.toNonIndexed();
      g.dispose();
      g = flat;
    }
    if (!g.getAttribute('uv')) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    }
    // Keep exactly the three attributes the merge will agree on.
    for (const key of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv'].includes(key)) g.deleteAttribute(key);
    }
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toShip, o.matrixWorld));
    (inPlume ? plumeParts : bodyParts).push(g);
  });

  function isUnderPlume(o) {
    let p = o.parent;
    while (p) { if (PLUME_MESHES.has(p.name)) return true; p = p.parent; }
    return false;
  }

  const enemyBodyGeo = bodyParts.length ? BufferGeometryUtils.mergeGeometries(bodyParts, false) : null;
  const enemyPlumeGeo = plumeParts.length ? BufferGeometryUtils.mergeGeometries(plumeParts, false) : null;

  /* Turn the hostiles around. The airframe is authored nose-forward along -Z, which is
     the direction the *player* flies; enemies come down the screen along +Z, so without
     this they fly backwards — nose up, exhaust toward the player. Rotating the merged
     geometry once, here, costs nothing per enemy and leaves the player rig untouched. */
  if (enemyBodyGeo) enemyBodyGeo.rotateY(Math.PI);
  if (enemyPlumeGeo) enemyPlumeGeo.rotateY(Math.PI);
  for (const g of bodyParts.concat(plumeParts)) g.dispose();

  if (!enemyBodyGeo) throw new Error('no airframe geometry found in kestrel.glb — the merge produced nothing');

  const hostileMat = new THREE.MeshStandardMaterial({
    color: 0x9c2536, roughness: 0.5, metalness: 0.3,
    emissive: 0x4d0a16, emissiveIntensity: 1.5,
  });

  // Shared by every engine glow in the game, player and enemy alike.
  const glowTex = glowTexture(THREE);
  const glowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  /* --------------------------------------------------------------- bounds --- */
  const box = new THREE.Box3().setFromObject(shipRoot);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  return {
    root, shipRoot, box, size, center,
    plumeMat, hostileMat,
    enemyGeo: { body: enemyBodyGeo, plume: enemyPlumeGeo },
    navMats,

    /** A fresh player airframe. Each run gets its own so a destroyed ship can be
     *  swapped without disturbing the next. */
    buildPlayer() {
      const clone = shipRoot.clone(true);
      const parts = {};
      for (const name of REQUIRED) parts[name] = findByName(clone, name);

      // Materials are shared with the source scene, so flashing one clone's nav lamp
      // would flash every ship on screen. Clone the two that get written to, in place,
      // preserving whether the mesh carried an array or a single material.
      const lamps = [];
      clone.traverse(o => {
        if (!o.isMesh) return;
        const wasArray = Array.isArray(o.material);
        const mats = wasArray ? o.material.slice() : [o.material];
        const idx = mats.findIndex(m => m && (m.name === 'NavPortRed' || m.name === 'NavStarGreen'));
        if (idx < 0) return;
        const mine = mats[idx].clone();
        const side = mats[idx].name === 'NavPortRed' ? -1 : 1;
        mats[idx] = mine;
        o.material = wasArray ? mats : mats[0];
        lamps.push({ mat: mine, side });
      });

      const node = new THREE.Group();
      node.name = 'PlayerShip';
      node.add(clone);

      /* Engine glow. The glb carries the plume as geometry, and from a camera locked
         straight down that geometry is a cone seen edge-on — a sliver at best. A soft
         additive sprite at each nozzle is what actually reads as an engine from above,
         and it is the one effect the export explicitly does not carry. */
      const glows = [];
      // The export's own plume meshes, lengthened under thrust. Their origins sit at the
      // nozzles, so scaling on Z grows them aft rather than about their centres.
      const plumeMeshes = [];
      clone.traverse(o => {
        if (o.isMesh && o.material === plumeMat) {
          o.userData.plumeZ = o.scale.z;
          plumeMeshes.push(o);
        }
      });
      for (const side of ['Exhaust_L', 'Exhaust_R']) {
        const anchor = parts[side];
        if (!anchor) continue;
        const m = new THREE.Mesh(glowGeo, new THREE.MeshBasicMaterial({
          map: glowTex, color: 0x9df0ff, transparent: true, opacity: 0.0,
          blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
        }));
        m.position.set(0, 0, size.z * 0.10);   // just aft of the nozzle
        m.scale.set(size.z * 0.26, 1, size.z * 0.26);
        m.renderOrder = 4;
        anchor.add(m);
        m.userData = { glowLen: size.z * 0.26, glowW: size.z * 0.26, glowZ0: size.z * 0.10 };
        glows.push(m);
      }

      return {
        node,
        parts,
        /** Muzzle positions in world space, for spawning shots. */
        muzzles(out) {
          out.length = 0;
          for (const n of [parts.Gun_L_Muzzle, parts.Gun_R_Muzzle]) {
            out.push(n.getWorldPosition(new THREE.Vector3()));
          }
          return out;
        },
        /** Roll is the ship banking into a turn; the control surfaces follow it.
         *  Written to the wrapper rather than to the clone, so a transform the glTF
         *  root already carries is not overwritten. */
        /* No yaw, and not merely unused: the camera looks straight down an orthographic
           axis, so yaw is a rotation about the axis pointing at the viewer — it spins the
           ship inside the screen rather than tipping it. Banking is a roll about the
           ship's own nose axis, which lifts one wingtip toward the camera and drops the
           other away from it. A yaw added alongside reads as the nose swinging somewhere
           the ship is not going. */
        setPose({ roll = 0, pitch = 0, aileron = 0, flap = 0 }) {
          node.rotation.set(pitch, 0, roll);
          if (parts.Aileron_L) parts.Aileron_L.rotation.x = aileron;
          if (parts.Aileron_R) parts.Aileron_R.rotation.x = -aileron;
          if (parts.Flap_L) parts.Flap_L.rotation.x = flap;
          if (parts.Flap_R) parts.Flap_R.rotation.x = -flap;
        },
        /** `v` breathes the plume; `thrust` (0..1) is how hard the engines are working
         *  and is what stretches them. Length and brightness are driven together because
         *  they are one event — a long plume on a quiet engine reads as a broken effect. */
        setPlume(v, thrust = 0) {
          plumeMat.opacity = 0.35 + 0.55 * v;
          const stretch = 1 + thrust * 1.7;
          for (const m of plumeMeshes) m.scale.z = m.userData.plumeZ * stretch;
          for (const g of glows) {
            g.material.opacity = 0.30 + 0.55 * v + thrust * 0.25;
            // Grows aft: the extra length is paid for by moving the centre back by half
            // of it, so the nozzle end stays put instead of the whole quad sliding.
            const len = g.userData.glowLen * (1 + thrust * 2.4);
            // Narrowing as it stretches: a plume that only grows gets fatter, and a fat
            // one reads as a pair of landing legs rather than exhaust.
            g.scale.set(g.userData.glowW * (1 - thrust * 0.32), 1, len);
            g.position.z = g.userData.glowZ0 + (len - g.userData.glowLen) / 2;
          }
        },
        setStrobe(t) {
          const s = Math.max(NAV_FLOOR, strobe((t % 1) ));
          for (const l of lamps) {
            l.mat.emissiveIntensity = 0.15 + 5.0 * s;
          }
        },
        setVisible(v) { clone.visible = v; },
      };
    },

    /** One enemy aircraft: two draw calls, geometry shared with every other. */
    buildEnemy() {
      const g = new THREE.Group();
      const body = new THREE.Mesh(enemyBodyGeo, hostileMat);
      g.add(body);
      if (enemyPlumeGeo) {
        const plume = new THREE.Mesh(enemyPlumeGeo, plumeMat);
        g.add(plume);
      }
      // No reorientation here: the merged geometry above is already turned to face
      // +Z, the direction these fly. Only a scale.
      return g;
    },
  };
}