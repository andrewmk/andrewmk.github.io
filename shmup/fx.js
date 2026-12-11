/* Effects: explosions, sparks, shockwave rings, screen shake.
 *
 * Every effect here is additive geometry lying in the XZ plane, for the same reason
 * the shots are: the camera is locked straight down, so a quad on that plane is the
 * only orientation that is ever seen and nothing has to be billboarded.
 *
 * Fading is done by darkening the instance colour toward black rather than by
 * changing alpha. Under additive blending those are the same thing visually, and the
 * first one is available per instance — `InstancedMesh` has `instanceColor` but no
 * per-instance opacity, so a fade-by-alpha design would need one mesh per particle.
 */

const MAX_PARTICLES = 900;

/* A soft radial falloff, drawn once. Without it every particle is a hard-edged square
   and a bomb reads as a field of confetti rather than fire; the gradient is what makes
   additive debris look like light rather than paper. */
function glowTexture(THREE) {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0.00, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,255,255,0.78)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.20)');
  g.addColorStop(1.00, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* A shockwave band, textured rather than flat.

   The ring is built by hand so its UVs run *around* the circumference (u) and *across*
   the band (v). THREE.RingGeometry's UVs are a square projection, which cannot carry a
   radial pattern. With that mapping the texture can be periodic in u — integer harmonics,
   so it is seamless where the seam falls — and give the front the broken, streaky edge
   of a real pressure wave instead of a clean vinyl band. */
function shockRingGeometry(THREE, segments, inner) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    pos.push(c * inner, 0, s * inner); uv.push(i / segments, 0);
    pos.push(c, 0, s);                 uv.push(i / segments, 1);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function shockRingTexture(THREE) {
  const W = 1024, H = 64, TAU = Math.PI * 2;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let x = 0; x < W; x++) {
    const u = x / W;
    // Integer harmonics only, so the pattern wraps with no visible join. The top two
    // are fine grain: without them the streaks stretch to hundreds of pixels once the
    // front is screen-wide and the texture stops reading as texture at all.
    let k = 0.60
      + 0.22 * Math.sin(TAU * 4 * u + 0.7)
      + 0.17 * Math.sin(TAU * 11 * u + 2.1)
      + 0.12 * Math.sin(TAU * 29 * u + 4.4)
      + 0.08 * Math.sin(TAU * 73 * u + 1.3)
      + 0.05 * Math.sin(TAU * 179 * u + 5.9);
    k = Math.max(0, Math.min(1, k));
    k = k * k * (3 - 2 * k);            // deepen the valleys: a wave breaks, it does not shimmer
    for (let y = 0; y < H; y++) {
      const v = y / (H - 1);
      const a = Math.pow(Math.sin(Math.PI * v), 1.35) * k;   // soft at both band edges
      const i = (y * W + x) * 4;
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255;
      d[i + 3] = Math.round(255 * a);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createFx(THREE, scene) {
  const group = new THREE.Group();
  group.name = 'Fx';
  scene.add(group);

  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffffff, map: glowTexture(THREE),
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const points = new THREE.InstancedMesh(geo, mat, MAX_PARTICLES);
  points.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  points.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
  points.instanceColor.setUsage(THREE.DynamicDrawUsage);
  points.frustumCulled = false;
  points.count = 0;
  group.add(points);

  /* Ring pool. Each ring owns a material, because the fade is per ring and there are
     only ever a handful alive at once. */
  const rings = [];
  /* The band is a fixed *fraction* of its own radius, which is what keeps a
     full-screen shockwave from drawing a band hundreds of pixels thick — and the
     texture is what stops that fraction reading as a flat plastic hoop. */
  const ringGeo = shockRingGeometry(THREE, 128, 0.93);
  const ringTex = shockRingTexture(THREE);
  for (let i = 0; i < 10; i++) {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, map: ringTex, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    m.visible = false;
    group.add(m);
    rings.push({ mesh: m, t: 0, ttl: 0, r0: 0, r1: 0, alive: false });
  }

  const parts = [];
  let shakeAmt = 0;
  /* The quake is the second shake channel: slower to decay and larger, so a death
     holds the screen for seconds while ordinary kills only twitch it for a moment. */
  let quakeAmt = 0;
  const shakeOffset = new THREE.Vector3();

  function emit(x, y, z, vx, vz, size, ttl, r, g, b, drag = 2.2) {
    if (parts.length >= MAX_PARTICLES) return;
    parts.push({ x, y, z, vx, vz, size, ttl, life: ttl, r, g, b, drag });
  }

  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpP = new THREE.Vector3();
  const tmpS = new THREE.Vector3();
  const AXIS = new THREE.Vector3(0, 1, 0);

  return {
    shakeOffset,

    shake(amount) { shakeAmt = Math.min(2.6, shakeAmt + amount); },
    quake(amount) { quakeAmt = Math.min(6, quakeAmt + amount); },
    /** The current shake levels, for checks that need to see the screen move. */
    shakeState() { return { shake: shakeAmt, quake: quakeAmt }; },

    /** A kill. `scale` grows the whole event, so a bomber going up is visibly more
     *  than a diver: debris count, ring size, flash and shake all scale together. */
    explode(x, z, scale = 1, tint = [1.0, 0.62, 0.22]) {
      const n = Math.round(18 * scale);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = (12 + Math.random() * 34) * scale;
        emit(x, 0.7, z, Math.cos(a) * sp, Math.sin(a) * sp,
          (0.9 + Math.random() * 1.5) * scale, 0.35 + Math.random() * 0.5,
          tint[0], tint[1], tint[2], 3.0);
      }
      // A short-lived white core reads as the flash before the fire is visible.
      for (let i = 0; i < Math.round(5 * scale); i++) {
        emit(x, 0.7, z, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6,
          (2.4 + Math.random() * 2.0) * scale, 0.14, 1, 0.95, 0.85, 5.0);
      }
      this.ring(x, z, 1.5 * scale, 16 * scale, 0.42, 1.0, 0.75, 0.45);
      this.shake(0.5 * scale);
    },

    /** A hit that did not kill: a few sparks and no shake, so the screen only moves
     *  when something actually died. */
    spark(x, z, tint = [0.6, 0.95, 1.0]) {
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 8 + Math.random() * 18;
        emit(x, 0.7, z, Math.cos(a) * sp, Math.sin(a) * sp, 0.6, 0.22, tint[0], tint[1], tint[2], 4.0);
      }
    },

    ring(x, z, r0, r1, ttl, r, g, b) {
      const slot = rings.find(rr => !rr.alive);
      if (!slot) return;
      slot.alive = true; slot.t = 0; slot.ttl = ttl; slot.r0 = r0; slot.r1 = r1;
      slot.mesh.visible = true;
      slot.mesh.position.set(x, 0.75, z);
      slot.mesh.scale.setScalar(r0);
      slot.mesh.material.color.setRGB(r, g, b);
      slot.mesh.material.opacity = 0.9;
    },

    /** The shell that appears when the shield takes a hit. */
    shieldHit(x, z) {
      this.ring(x, z, 5, 13, 0.35, 0.45, 0.85, 1.0);
      for (let i = 0; i < 10; i++) {
        const a = Math.random() * Math.PI * 2;
        emit(x, 0.7, z, Math.cos(a) * 22, Math.sin(a) * 22, 0.8, 0.3, 0.5, 0.9, 1.0, 4.5);
      }
    },

    /** Bomb: the widest ring in the game, plus enough debris to cover the screen. */
    bomb(x, z, radius) {
      this.ring(x, z, 4, radius, 0.6, 1.0, 0.95, 0.8);
      this.ring(x, z, 2, radius * 0.6, 0.42, 0.6, 0.9, 1.0);
      this.shake(2.2);
    },

    /** The player's death: a multi-layer blast nothing else in the game produces.
     *  The fireball itself, three staggered shockwaves — the shield's own blue the
     *  innermost and quickest, the fire's orange in the middle, and a white-hot
     *  full-screen wave last — a white core that reads as the moment before the
     *  fire is visible, and the long quake that holds the screen. */
    deathBlast(x, z) {
      this.explode(x, z, 4.5, [1.0, 0.6, 0.25]);
      this.ring(x, z, 2, 26, 0.55, 0.55, 0.85, 1.0);
      this.ring(x, z, 5, 48, 0.85, 1.0, 0.7, 0.35);
      this.ring(x, z, 8, 72, 1.25, 1.0, 0.96, 0.88);
      for (let i = 0; i < 10; i++) {
        emit(x, 0.7, z, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4,
          6 + Math.random() * 4, 0.28, 1, 0.97, 0.9, 4.0);
      }
      this.quake(5);
    },

    update(dt) {
      /* particles */
      let n = 0;
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life -= dt;
        if (p.life <= 0) { parts.splice(i, 1); continue; }
        const damp = Math.exp(-p.drag * dt);
        p.vx *= damp; p.vz *= damp;
        p.x += p.vx * dt; p.z += p.vz * dt;
      }
      for (const p of parts) {
        const k = p.life / p.ttl;
        tmpP.set(p.x, p.y, p.z);
        tmpS.setScalar(p.size * (0.35 + 0.65 * k));
        tmpM.compose(tmpP, tmpQ.identity(), tmpS);
        points.setMatrixAt(n, tmpM);
        points.instanceColor.setXYZ(n, p.r * k, p.g * k, p.b * k);
        n++;
      }
      points.count = n;
      points.instanceMatrix.needsUpdate = true;
      points.instanceColor.needsUpdate = true;

      /* rings */
      for (const r of rings) {
        if (!r.alive) continue;
        r.t += dt;
        const k = r.t / r.ttl;
        if (k >= 1) { r.alive = false; r.mesh.visible = false; r.mesh.material.opacity = 0; continue; }
        r.mesh.scale.setScalar(r.r0 + (r.r1 - r.r0) * k);
        r.mesh.material.opacity = 0.9 * (1 - k) * (1 - k);
      }

      /* shake — decays exponentially, and the offset is what main.js adds to the camera */
      shakeAmt *= Math.exp(-6.5 * dt);
      if (shakeAmt < 0.002) shakeAmt = 0;
      /* The quake decays far slower and rumbles at a lower frequency: a fast jitter
         for a kill, a slow heave for a death. */
      quakeAmt *= Math.exp(-2.2 * dt);
      if (quakeAmt < 0.002) quakeAmt = 0;
      const t = performance.now() * 0.001;
      shakeOffset.set(
        Math.sin(t * 47.0) * shakeAmt + Math.sin(t * 9.0) * quakeAmt * 0.28,
        0,
        Math.cos(t * 39.0) * shakeAmt + Math.cos(t * 7.0) * quakeAmt * 0.28,
      );
    },

    clear() {
      parts.length = 0;
      points.count = 0;
      for (const r of rings) { r.alive = false; r.mesh.visible = false; }
      shakeAmt = 0;
      quakeAmt = 0;
      shakeOffset.set(0, 0, 0);
    },
  };
}