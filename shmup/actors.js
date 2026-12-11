/* Everything that moves and can kill: shots, enemy aircraft, island turrets, pickups.
 *
 * Shots are three InstancedMesh pools rather than one mesh per bullet. A bullet-hell
 * wave is hundreds of objects living for under a second each, and a mesh apiece means
 * a draw call apiece; three pools cover every shot in the game with three.
 *
 * The pools are sized once and never grow. Running out of instances is the failure
 * this design accepts: a shot that cannot spawn is a shot the player does not see,
 * which is a far smaller fault than a frame hitch from reallocating mid-wave.
 */

/* Quad lying in the XZ plane. The camera looks straight down, so this is the one
   orientation a bullet is ever seen in, and it means no billboarding at all. */
function shotGeometry(THREE) {
  return new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
}

/* The falloff a shot is drawn with. A bare quad is a hard-edged rectangle, and once it
   is rotated to face its travel it reads as a spinning piece of paper; the gradient
   makes the same geometry read as light, which is what a shot should be. */
function shotTexture(THREE) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.00, 'rgba(255,255,255,1)');
  g.addColorStop(0.34, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.68, 'rgba(255,255,255,0.26)');
  g.addColorStop(1.00, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* `aligned` says whether a bolt is drawn along its own flight path or always straight
   down the screen.

   Only the aircraft's are set to false, and the reason is the airframe rather than the
   physics: an enemy aircraft never turns, it always noses down the screen, so a bolt
   leaving it at an angle looks like it came from somewhere else aimed differently. The
   turrets keep `aligned` because they genuinely do rotate to track — the barrel's angle
   and the bolt's angle agree, which is what makes the shot read as the turret's. */
function makePool(THREE, scene, capacity, color, y, drawWidth = 1, aligned = true) {
  const geo = shotGeometry(THREE);
  // Per-pool, because THREE arrives as a parameter and there is no module-level
  // instance to reach for — and because a shared axis would be mutated by whichever
  // pool happened to write to it last.
  const axis = new THREE.Vector3(0, 1, 0);
  const mat = new THREE.MeshBasicMaterial({
    color, map: shotTexture(THREE), transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;      // instances move every frame; the bounds are meaningless
  mesh.count = 0;
  mesh.name = 'Shots';
  scene.add(mesh);
  return {
    mesh, capacity, y,
    live: [],
    spawn(x, z, vx, vz, radius, ttl = 6) {
      if (this.live.length >= this.capacity) return null;
      const b = { x, z, vx, vz, r: radius, ttl, alive: true };
      this.live.push(b);
      return b;
    },
    clear() { this.live.length = 0; this.mesh.count = 0; },
    update(dt, world) {
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      const p = new THREE.Vector3();
      let n = 0;
      for (let i = this.live.length - 1; i >= 0; i--) {
        const b = this.live[i];
        b.x += b.vx * dt;
        b.z += b.vz * dt;
        b.ttl -= dt;
        if (b.ttl <= 0 || b.z > world.bottom + 30 || b.z < world.top - 30
            || Math.abs(b.x) > world.side + 30) {
          this.live.splice(i, 1);
          continue;
        }
      }
      for (const b of this.live) {
        /* Drawn narrower than `b.r`, which stays the collision radius: a shot you can
           thread between should look threadable, and a wide slab invites the player to
           steer around rather than into it. The length is measured in drawn widths, so
           the streak keeps its proportion at any hull size. */
        const sp = Math.hypot(b.vx, b.vz) || 1;
        const w = b.r * drawWidth;
        const len = w * 2 * (2.2 + Math.min(6, sp / (world.unit * 1.1)));
        p.set(b.x, this.y, b.z);
        s.set(w * 2, 1, len);
        q.setFromAxisAngle(axis, aligned ? Math.atan2(b.vx, -b.vz) : 0);
        m.compose(p, q, s);
        this.mesh.setMatrixAt(n++, m);
      }
      this.mesh.count = n;
      this.mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

export function createActors(THREE, scene, ship, world) {
  const bullets = {
    // The player's own fire is drawn as a thin bright needle; hostile fire stays wider
    // on purpose, because a threat you cannot see coming is not difficulty, it is noise.
    player: makePool(THREE, scene, 420, 0x8ff2ff, 0.6, 0.40),
    enemy: makePool(THREE, scene, 700, 0xff5566, 0.55, 0.80, false),
    turret: makePool(THREE, scene, 400, 0xffa53a, 0.55, 0.80),
  };

  /* ------------------------------------------------------------- enemies --- */
  const enemyRoot = new THREE.Group();
  enemyRoot.name = 'Enemies';
  scene.add(enemyRoot);
  const enemies = [];

  /* Every speed and radius below is a multiple of `world.unit` — the ship's own
     length in world units, measured from the loaded glTF. Nothing here may hardcode
     an absolute: the camera is fitted to the hull, so a hull of a different size
     would otherwise change how fast the game plays. */
  const ENEMY_KINDS = {
    diver: { hp: 2, scale: 0.5, speed: 1.15, score: 100, fire: 1.5, aimed: 1 },
    weaver: { hp: 3, scale: 0.55, speed: 0.88, score: 150, fire: 1.1, aimed: 1 },
    bomber: { hp: 6, scale: 0.8, speed: 0.58, score: 300, fire: 2.2, aimed: 5 },
  };

  function spawnEnemy(kind, x, opts = {}) {
    const spec = ENEMY_KINDS[kind] || ENEMY_KINDS.diver;
    const node = ship.buildEnemy();
    node.scale.setScalar(spec.scale);
    node.position.set(x, 0, opts.z !== undefined ? opts.z : world.top - 20);
    enemyRoot.add(node);
    const e = {
      kind, node, spec,
      hp: spec.hp,
      r: world.unit * 0.26 * spec.scale,
      x, z: node.position.z,
      phase: Math.random() * Math.PI * 2,
      drift: (Math.random() - 0.5) * world.unit * 0.5,
      fireT: 0.6 + Math.random() * spec.fire,
      alive: true,
    };
    enemies.push(e);
    return e;
  }

  /* ------------------------------------------------------------- turrets --- */
  const turretRoot = new THREE.Group();
  turretRoot.name = 'Turrets';
  scene.add(turretRoot);
  const turrets = [];

  // Shared turret geometry: a base, a collar and a barrel. Built once and cloned,
  // so a field with nine turrets allocates nine small groups and nothing else.
  const turretGeo = {
    base: new THREE.CylinderGeometry(1.5, 1.9, 0.9, 10).translate(0, 0.45, 0),
    collar: new THREE.TorusGeometry(1.35, 0.22, 6, 14).rotateX(-Math.PI / 2).translate(0, 1.0, 0),
    barrel: new THREE.BoxGeometry(0.5, 0.5, 2.6).translate(0, 1.15, -1.5),
  };
  const turretMat = new THREE.MeshStandardMaterial({
    color: 0x54677d, roughness: 0.55, metalness: 0.45,
    emissive: 0x101c28, emissiveIntensity: 1.0,
  });
  const turretGlow = new THREE.MeshBasicMaterial({ color: 0xff8a2a });

  function spawnTurret(x, y, z, pattern) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(turretGeo.base, turretMat));
    g.add(new THREE.Mesh(turretGeo.collar, turretGlow));
    const barrel = new THREE.Mesh(turretGeo.barrel, turretMat);
    g.add(barrel);
    g.position.set(x, y, z);
    // The geometry is authored at a nominal hull of 30 units; this puts the base at
    // about a sixth of the real hull, which is as large as a turret can be
    // and still leave the water readable around it.
    g.scale.setScalar(world.unit * 0.085);
    turretRoot.add(g);
    const t = {
      node: g, barrel, x, y, z,
      pattern: pattern || 'fan',
      hp: 5,
      // Matches the drawn base, now large enough to read as a turret at all.
      r: world.unit * 0.16,
      fireT: 1.0 + Math.random(),
      // Down the screen, the way everything on this field travels. A random start made
      // every turret look like it had been caught mid-turn.
      spin: 0,
      alive: true,
    };
    turrets.push(t);
    return t;
  }

/* A four-point sparkle, drawn once: a warm core with two crossed spikes. A round glow
   would read as a lightbulb behind the gem; the spikes are what read as light catching
   an edge, which is the difference between a glow and a glint. */
function glintTexture(THREE) {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d');
  const core = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  core.addColorStop(0.00, 'rgba(255,248,214,1)');
  core.addColorStop(0.18, 'rgba(255,214,120,0.70)');
  core.addColorStop(0.50, 'rgba(255,180,60,0.14)');
  core.addColorStop(1.00, 'rgba(255,160,40,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, S, S);

  ctx.globalCompositeOperation = 'lighter';
  const spike = S * 0.045;
  for (const vertical of [false, true]) {
    const lg = vertical
      ? ctx.createLinearGradient(S / 2, 0, S / 2, S)
      : ctx.createLinearGradient(0, S / 2, S, S / 2);
    lg.addColorStop(0.00, 'rgba(255,240,190,0)');
    lg.addColorStop(0.50, 'rgba(255,246,208,0.9)');
    lg.addColorStop(1.00, 'rgba(255,240,190,0)');
    ctx.fillStyle = lg;
    if (vertical) ctx.fillRect(S / 2 - spike / 2, 0, spike, S);
    else ctx.fillRect(0, S / 2 - spike / 2, S, spike);
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

  /* ------------------------------------------------------------ pickups --- */
  const pickupRoot = new THREE.Group();
  pickupRoot.name = 'Pickups';
  scene.add(pickupRoot);
  const pickups = [];
  const pickupGeo = new THREE.OctahedronGeometry(1.6, 0);
  /* Gold, and lit.
   *
   * A MeshBasicMaterial here is a flat colour — `emissive` is not even a property it has,
   * so the first version's glow was silently discarded — and an unlit octahedron seen
   * from straight above is a square with a colour on it, tumbling invisibly. Metal in
   * front of the scene's environment is what makes the facets catch light as it turns.
   *
   * The emissive is not decoration: the environment a metal reflects at night is blue, so
   * without a warm floor the gem reads as blue chrome rather than gold. `flatShading`
   * keeps the facets crisp instead of blending them into a smooth blob. */
  const pickupMat = new THREE.MeshStandardMaterial({
    color: 0xffd166, metalness: 0.9, roughness: 0.17,
    emissive: 0xb0730f, emissiveIntensity: 0.85, flatShading: true,
  });
  const pickupRing = new THREE.TorusGeometry(2.3, 0.16, 5, 16).rotateX(-Math.PI / 2);
  const pickupRingMat = new THREE.MeshBasicMaterial({ color: 0xfff0a0, transparent: true, opacity: 0.8 });
  const glintGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const glintTex = glintTexture(THREE);

  function spawnPickup(x, z) {
    const g = new THREE.Group();
    /* Three children, and only the gem turns. Rotating the group would carry the ring
       and the flare out of the field plane, and a flare seen edge-on is a line rather
       than a glint. */
    const gem = new THREE.Mesh(pickupGeo, pickupMat);
    const ring = new THREE.Mesh(pickupRing, pickupRingMat);
    const glint = new THREE.Mesh(glintGeo, new THREE.MeshBasicMaterial({
      map: glintTex, color: 0xfff3d0, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    }));
    glint.renderOrder = 3;
    g.add(ring, glint, gem);
    g.position.set(x, 0.8, z);
    pickupRoot.add(g);
    const p = {
      node: g, gem, glint, x, z,
      r: world.unit * 0.13, spin: Math.random() * Math.PI * 2, alive: true,
    };
    pickups.push(p);
    return p;
  }

  /* ------------------------------------------------------------- update --- */
  function updateEnemies(dt, player, fire) {
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (!e.alive) { enemies.splice(i, 1); continue; }

      e.z += e.spec.speed * world.unit * world.pace * dt;
      // Weavers cross the screen; divers hold their line. The phase is per-ship so a
      // formation does not arrive as one rigid block.
      if (e.kind === 'weaver') e.x += Math.cos(e.phase + e.z * 0.045) * e.drift * dt * 3.0 * world.pace;
      else e.x += e.drift * dt * 0.25;      e.x = Math.max(-world.side, Math.min(world.side, e.x));
      e.node.position.set(e.x, 0, e.z);

      // Bank into the drift, the same read the player's ship gives.
      e.node.rotation.z = e.kind === 'weaver'
        ? Math.sin(e.phase + e.z * 0.045) * 0.45
        : e.node.rotation.z * 0.9;

      if (e.z > world.bottom + world.unit) { kill(e); continue; }

      e.fireT -= dt;
      if (e.fireT <= 0 && e.z > world.top && e.z < player.z - 6) {
        e.fireT = e.spec.fire * world.fireRate * (0.75 + Math.random() * 0.5);
        fireEnemy(e, player, fire);
      }
    }
  }

  function fireEnemy(e, player, fire) {
    const n = e.spec.aimed;
    const base = Math.atan2(player.x - e.x, -(player.z - e.z));
    for (let i = 0; i < n; i++) {
      const spread = n === 1 ? 0 : (i / (n - 1) - 0.5) * 0.9;
      const a = base + spread;
      const sp = 1.4 * world.unit * world.pace;
      // Radii are multiples of the hull, like every other size here. An absolute one
      // is a bullet the size of a car on any hull larger than the one it was tuned on.
      bullets.enemy.spawn(e.x, e.z + 2, Math.sin(a) * sp, -Math.cos(a) * sp, world.unit * 0.05, 7);
    }
    fire('enemyLaser', e.x, e.z, 0.5);
  }

  function updateTurrets(dt, player, fire) {
    for (let i = turrets.length - 1; i >= 0; i--) {
      const t = turrets[i];
      if (!t.alive) { turrets.splice(i, 1); continue; }
      t.z += world.speed * dt;               // rides the field with its island
      t.node.position.z = t.z;
      if (t.z > world.bottom + world.unit * 1.5) { destroyTurret(t); continue; }

      const dx = player.x - t.x, dz = player.z - t.z;
      const dist = Math.hypot(dx, dz);
      /* The barrel tracks the player whenever it is within half a screen width — wider
         than firing range, so a turret reads as having noticed you before it shoots.
         Gating the *aim* to the firing range was the original bug: every turret was born
         at a random angle and only corrected inside three hulls, so for most of its
         traverse it pointed wherever it started, and a turret that never turns reads as
         a rock with a pipe on it. */
      if (dist < world.side) {
        // Shortest way round, or a target crossing from one side to the other spins the
        // barrel the long way through two hundred degrees.
        let d = Math.atan2(dx, -dz) - t.spin;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        t.spin += d * Math.min(1, dt * 5);
        t.node.rotation.y = t.spin;
      }

      t.fireT -= dt;
      if (t.fireT <= 0 && dist < world.unit * 3 && t.z > world.top) {
        t.fireT = (t.pattern === 'spiral' ? 0.16 : 1.7 + Math.random() * 0.8) * world.fireRate;
        fireTurret(t, player, fire);
      }
    }
  }

  function fireTurret(t, player, fire) {
    const sp = 1.27 * world.unit * world.pace;
    const base = base0(t, player);
    if (t.pattern === 'spiral') {
      const a = (performance.now() * 0.0022) % (Math.PI * 2);
      for (let k = 0; k < 2; k++) {
        const aa = a + k * Math.PI;
        bullets.turret.spawn(t.x, t.z, Math.sin(aa) * sp, -Math.cos(aa) * sp, world.unit * 0.045, 7);
      }
    } else if (t.pattern === 'aim') {
      bullets.turret.spawn(t.x, t.z, Math.sin(base) * sp, -Math.cos(base) * sp, world.unit * 0.06, 7);
    } else {
      for (let i = 0; i < 5; i++) {
        const a = base + (i / 4 - 0.5) * 0.7;
        bullets.turret.spawn(t.x, t.z, Math.sin(a) * sp, -Math.cos(a) * sp, world.unit * 0.05, 7);
      }
    }
    fire('enemyLaser', t.x, t.z, 0.45);
  }

  const base0 = (t, player) => Math.atan2(player.x - t.x, -(player.z - t.z));

  function updatePickups(dt) {
    for (let i = pickups.length - 1; i >= 0; i--) {
      const p = pickups[i];
      if (!p.alive) { pickups.splice(i, 1); continue; }
      p.z += world.speed * dt * 0.55;
      p.spin += dt * 2.2;
      p.node.position.set(p.x, 0.8 + Math.sin(p.spin * 1.7) * 0.35, p.z);
      p.gem.rotation.y = p.spin;
      p.gem.rotation.x = p.spin * 0.6;
      /* A glint is a flash, not a shimmer: the fourth power holds it dark most of the
         turn and snaps it bright when a facet swings through the light. */
      const flash = Math.pow(Math.abs(Math.sin(p.spin * 1.3)), 4);
      p.glint.material.opacity = 0.16 + 0.84 * flash;
      p.glint.scale.setScalar(world.unit * (0.55 + 0.55 * flash));
      if (p.z > world.bottom + world.unit) { destroyPickup(p); }
    }
  }

  function kill(e) {
    e.alive = false;
    e.node.removeFromParent();
  }
  function destroyTurret(t) { t.alive = false; t.node.removeFromParent(); }
  function destroyPickup(p) {
    p.alive = false;
    p.node.removeFromParent();
    p.glint.material.dispose();   // per-pickup; the geometry and gem material are shared
  }

  return {
    bullets, enemies, turrets, pickups,
    spawnEnemy, spawnTurret, spawnPickup,
    kill, destroyTurret, destroyPickup,
    update(dt, player, fire) {
      updateEnemies(dt, player, fire);
      updateTurrets(dt, player, fire);
      updatePickups(dt);
      bullets.player.update(dt, world);
      bullets.enemy.update(dt, world);
      bullets.turret.update(dt, world);
    },
    /** Wipes every hostile shot — what a bomb does, and what a respawn clears. */
    clearEnemyShots() { bullets.enemy.clear(); bullets.turret.clear(); },
    clearAll() {
      for (const e of enemies) e.node.removeFromParent();
      for (const t of turrets) t.node.removeFromParent();
      for (const p of pickups) p.node.removeFromParent();
      enemies.length = turrets.length = pickups.length = 0;
      bullets.player.clear(); bullets.enemy.clear(); bullets.turret.clear();
    },
  };
}