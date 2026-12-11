/* The field: dark water at night, and the islands that scroll through it.
 *
 * The camera is orthographic and locked straight down, so world XZ *is* screen space
 * and the water can be a single flat plane whose shading scrolls — there is no
 * perspective to fake and nothing to displace.
 *
 * The water is deliberately quiet. It is the surface every tracer, explosion and
 * enemy silhouette has to read against, so the highlights are narrow, cool and few;
 * a busier sea would cost readability for nothing.
 *
 * Islands are scenery, not terrain: the ship flies over them. They exist so the
 * ground turrets have somewhere to stand and so the night field has landmarks to
 * read distance and speed against — a flat scrolling sea alone gives the eye nothing
 * to measure motion with.
 */

const WATER_VERT = /* glsl */`
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = /* glsl */`
  precision highp float;
  uniform float uTime;
  uniform float uScroll;
  uniform float uOct;        // octaves for the ripple normal; lowered on weak GPUs
  uniform vec3  uDeep;
  uniform vec3  uCrest;
  uniform vec3  uGlint;
  uniform vec2  uMoon;       // screen-space direction the moon glitter trails from
  varying vec3 vWorld;

  /* Gradient noise, not value noise. A sin-hash value noise at this frequency puts a
     visible axis-aligned square on every cell — the field reads as tiling, not water.
     A gradient has no cell to show: it interpolates direction as well as height, so
     the surface is smooth at every octave. */
  vec2 hash2(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
  }

  float gnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);   // quintic: no second derivative at the cell edge
    float a = dot(hash2(i),                    f);
    float b = dot(hash2(i + vec2(1.0, 0.0)),   f - vec2(1.0, 0.0));
    float c = dot(hash2(i + vec2(0.0, 1.0)),   f - vec2(0.0, 1.0));
    float d = dot(hash2(i + vec2(1.0, 1.0)),   f - vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  /* Two scales: a long slow swell that gives the sea a grain, and a short chop that
     carries the specular. Both scroll, at different rates, so the pattern never
     appears to translate as a whole. */
  float height(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      if (float(i) >= uOct) break;
      s += a * gnoise(p);
      p *= 2.07;
      a *= 0.5;
    }
    return s * 0.5 + 0.5;          // back to 0..1 for the colour ramp
  }

  float swell(vec2 p) {
    return gnoise(p * 0.022 + vec2(uScroll * 0.006, uScroll * 0.014)) * 0.5 + 0.5;
  }

  void main() {
    vec2 p = vWorld.xz;
    vec2 drift = vec2(uScroll * 0.16, uScroll * 0.42);   // chop runs with the current
    // The scale matters more than anything else in this shader. At a fine scale the
    // ripples are smaller than a pixel and every one of them becomes a specular
    // spike, which reads as foam or snow rather than as water at night.
    vec2 q = p * 0.115 + drift * 0.02;

    float e = 0.18;
    float h  = height(q);
    float hx = height(q + vec2(e, 0.0));
    float hz = height(q + vec2(0.0, e));

    vec3 N = normalize(vec3((h - hx) * 1.4, 1.0, (h - hz) * 1.4));

    // Straight-down camera: the view vector is constant, which is what makes the
    // specular cheap and stable.
    vec3 V = vec3(0.0, 1.0, 0.0);
    vec3 L = normalize(vec3(-0.42, 0.72, -0.55));
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 34.0);

    float s = swell(p);
    vec3 col = mix(uDeep, uCrest, smoothstep(0.35, 0.95, h * 0.75 + s * 0.45));

    // The glitter path: a broad band the moon rakes along, masked so it reads as a
    // reflection on water rather than as a spotlight on a floor. Kept dim on purpose
    // — this is the surface every tracer and enemy has to read against.
    float band = exp(-pow((p.x - uMoon.x) * 0.028, 2.0));
    col += uGlint * spec * (0.10 + 0.85 * band);

    // A faint horizon-free vignette keeps the frame's edges from competing with the HUD.
    col *= 1.0 - 0.35 * smoothstep(0.55, 1.0, length(vWorld.xz) / 260.0);

    gl_FragColor = vec4(col, 1.0);
  }
`;

/** An island outline: a closed loop whose radius wanders, so no two look alike and
 *  none reads as a circle stamped on the water.
 *
 *  The target is an irregular blob. Amplitude must fall off steeply with frequency —
 *  see the comment on the harmonics below, which is where a star came from.
 *
 *  THREE is a parameter throughout this module rather than an import: the field is
 *  built with whatever instance main.js loaded, and reaching for a module-scope
 *  binding here would be a `THREE is not defined` at the worst possible moment. */
function islandOutline(THREE, seed, radius, points = 26) {
  // A cheap deterministic hash so a given seed always rebuilds the same island —
  // recycling reuses the geometry rather than regenerating it.
  const rnd = (i) => {
    const x = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const pts = [];
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2;
    /* Amplitudes fall off hard with frequency, and that falloff is the whole difference
       between a coastline and a star. The first build used `0.30 * sin(a * 5)` plus a
       thirteenth-harmonic wobble — a five-lobed sine at that amplitude IS a five-pointed
       star, which is what the islands looked like. A real shore is dominated by its two
       lowest terms (a broad elongation) with everything above it only nudging the edge;
       past about the fifth harmonic any amplitude reads as a point. */
    const r = radius * (1
      + 0.17 * Math.sin(a + rnd(1) * 6.283)
      + 0.10 * Math.sin(a * 2 + rnd(2) * 6.283)
      + 0.055 * Math.sin(a * 3 + rnd(3) * 6.283)
      + 0.028 * Math.sin(a * 5 + rnd(4) * 6.283)
      + 0.018 * (rnd(i + 5) - 0.5));
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  return pts;
}

/* Why the island's relief is painted rather than sculpted.
 *
 * The camera looks straight down and the light is above, so a triangle whose normal is
 * straight up is lit identically to its neighbour no matter how far below it sits — real
 * height buys nothing here, and steep facets tall enough to shade would poke up through
 * the turrets that stand on the rock and eventually through the ship. So the crags are
 * *shaded into the vertices*: a jittered pseudo-normal per facet, dotted with one fixed
 * light direction, baked to a vertex colour. It reads as broken stone from directly
 * above, costs no height, and cannot occlude anything.
 *
 * A shared, deterministic hash keeps a recycled island identical to itself, and the
 * `shade` values are what make the facets read at all: without them the interior is a
 * flat grey polygon with a seam pattern on it. */
function facetHash(seed, i) {
  const x = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Flat ring between two loops, each vertex coloured by `shade` (0..1) through `lo`→`hi`.
 *  Two loops' worth of segments, wound so the face points up (+Y). */
function ringGeometry(THREE, inner, outer, y, shades, lo, hi, outerFade) {
  const n = inner.length;
  const pos = [], col = [];
  const c = new THREE.Color();
  const put = (p, shade) => {
    pos.push(p.x, y, p.y);
    c.copy(lo).lerp(hi, Math.max(0, Math.min(1, shade)));
    col.push(c.r, c.g, c.b);
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = inner[i], b = inner[j], d = outer[i], e = outer[j];
    /* Per-segment shading, with the outer edge pulled toward `lo` by `outerFade`. The
       fade is what makes a ring a *shore* rather than a stripe: sand is lit by the rock
       behind it and dims as it runs out into the water, and surf is brightest exactly
       where it breaks and gone a boat's length later. */
    const si = (shades[i] + shades[j]) * 0.5;
    const so = shades[j] * outerFade;
    const sd = shades[i] * outerFade;
    put(a, si); put(e, so); put(b, si);
    put(a, si); put(d, sd); put(e, so);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** The rock interior: irregular flat-shaded facets, not a fan.
 *
 *  Two things had to be true for this to read as stone and both were got wrong first.
 *  Every triangle takes ONE shade, written to all three of its vertices — a triangle
 *  whose corners disagree is interpolated across its face, which is a smooth gradient
 *  and looks like light on water, not a facet. And the facets are laid out over several
 *  jittered rings rather than fanned from one point: a fan puts a long straight seam
 *  from the middle to every rim vertex, and 26 of those read as a pinwheel or a paper
 *  fan rather than as broken ground.
 *
 *  Rings sample the island's own lobed outline, so every band keeps the coastline's
 *  shape instead of degenerating into concentric circles. */
function rockGeometry(THREE, loop, y, seed) {
  const n = loop.length;
  const pos = [], col = [];
  const c = new THREE.Color();
  const LO = new THREE.Color(0x2c343d);   // shadowed face
  const HI = new THREE.Color(0x77838f);   // face turned to the moon

  const sample = (t) => {
    const x = t * n;
    const i = Math.floor(x) % n, j = (i + 1) % n;
    const f = x - Math.floor(x);
    return {
      x: loop[i].x + (loop[j].x - loop[i].x) * f,
      z: loop[i].y + (loop[j].y - loop[i].y) * f,
    };
  };

  /* Four bands: a jittered centre, two intermediate rings, and the rim. Each ring is
     rotated against the last and its radius wandered, which is what stops the vertices
     lining up into radial seams. */
  /* The `turn` values are offsets in units of one segment, and they are deliberately
     large and non-monotonic. Every band has the same vertex count, so if they turn by
     similar small amounts their vertices line up ring after ring — and those aligned
     columns are exactly the radial seams that made the interior read as a pinwheel or a
     faceted gem rather than as ground. */
  const bands = [
    { scale: 0.00, turn: 0.00, wob: 0.00 },
    { scale: 0.42, turn: 0.44, wob: 0.09 },
    { scale: 0.74, turn: 0.17, wob: 0.07 },
    { scale: 1.00, turn: 0.61, wob: 0.05 },
  ].map((b, k) => {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const t = i / n + b.turn / n;
      const p = sample(t);
      const w = 1 + (facetHash(seed, k * 97 + i * 3 + 5) - 0.5) * 2 * b.wob;
      if (k === 0) {
        pts.push({ x: (facetHash(seed, 91) - 0.5) * 0.5, z: (facetHash(seed, 92) - 0.5) * 0.5 });
      } else {
        pts.push({ x: p.x * b.scale * w, z: p.z * b.scale * w });
      }
    }
    return pts;
  });

  /* One shade per facet, from a hash — never from the vertex positions, or neighbouring
     facets drift together into the same tone and the relief flattens out again. */
  let tri = 0;
  const facetShade = () => 0.08 + facetHash(seed, 500 + (tri++) * 17) * 0.92;
  const pushTri = (a, b2, d) => {
    c.copy(LO).lerp(HI, facetShade());
    for (const p of [a, b2, d]) {
      pos.push(p.x, y, p.z);
      col.push(c.r, c.g, c.b);
    }
  };
  for (let k = 1; k < bands.length; k++) {
    const inner = bands[k - 1], outer = bands[k];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      /* Which diagonal each cell splits on is per-cell, not uniform. Splitting every cell
         the same way lays a continuous crease from the centre to the rim; choosing it at
         random leaves the interior reading as broken plate. */
      if (facetHash(seed, 900 + k * 53 + i * 7) > 0.5) {
        pushTri(inner[i], outer[i], inner[j]);
        pushTri(outer[i], outer[j], inner[j]);
      } else {
        pushTri(inner[i], outer[i], outer[j]);
        pushTri(inner[i], outer[j], inner[j]);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function createField(THREE, scene, { viewW, viewH, quality = 1, unit = 5 }) {
  const group = new THREE.Group();
  group.name = 'Field';
  scene.add(group);

  const span = Math.max(viewW, viewH) * 2.6;

  const waterMat = new THREE.ShaderMaterial({
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uScroll: { value: 0 },
      uOct: { value: quality > 0.6 ? 4 : 3 },
      uDeep: { value: new THREE.Color(0x04080f) },
      uCrest: { value: new THREE.Color(0x0b1826) },
      uGlint: { value: new THREE.Color(0x4a7a9c) },
      uMoon: { value: new THREE.Vector2(-viewW * 0.18, 0) },
    },
    depthWrite: true,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(span, span, 1, 1), waterMat);
  water.rotation.x = -Math.PI / 2;   // PlaneGeometry is in XY; lay it into XZ
  water.position.y = -2.0;
  water.name = 'Water';
  group.add(water);

  /* Island materials. Shared across every island — the outlines differ, the
     surface does not, and one material means one draw call per island part. */
  /* Greys, not blues: the whole field is blue, and a blue island disappears into it.
     Every one of these is `vertexColors`, because the shading the island reads by is
     baked into the vertices — see the note above `facetHash`. The colours stay under
     the ship's and the hostiles' brightness on purpose; scenery that competes with the
     thing it frames is worse than scenery that is too dim. */
  /* Unlit, and that is the point rather than a shortcut. The facet shading is already
     baked into the vertex colours, so scene lighting adds nothing but a cast — and the
     scene's cast is blue moonlight, which turned authoring grey rock and getting blue
     rock back. Under `MeshBasicMaterial` a vertex colour is the colour you wrote. */
  const rockMat = new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide,
  });
  const sandMat = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.9, side: THREE.DoubleSide,
  });
  /* Surf, not a rim. Additive so a bright crest actually burns against the water rather
     than sitting on it as pale paint, and the outer vertices fade to the water's own
     blue so the ring dissolves instead of ending on a drawn edge. */
  const foamMat = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.30,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const SAND_IN = new THREE.Color(0x9a8a68);   // lit sand, where it meets the rock
  const SAND_OUT = new THREE.Color(0x252b34);  // gone dark where it meets the water
  const SURF_IN = new THREE.Color(0xd8ecf8);
  const SURF_OUT = new THREE.Color(0x000000);  // additive black is no light at all

  const islands = [];
  /* Fourteen, small enough to be scenery. The first count that filled the frame did
     the opposite of its intent: an island wide enough to sit in the middle of the
     play area hides the hostiles it is supposed to be framing. */
  const ISLANDS = 14;
  const spawnGap = (viewH + 120) / ISLANDS;

  function makeIsland(i) {
    const g = new THREE.Group();
    g.name = 'Island';
    const body = new THREE.Mesh(new THREE.BufferGeometry(), rockMat);
    const shell = new THREE.Mesh(new THREE.BufferGeometry(), sandMat);
    const foam = new THREE.Mesh(new THREE.BufferGeometry(), foamMat);
    g.add(foam, shell, body);
    g.position.y = -1.2;
    group.add(g);
    return { group: g, body, shell, foam, radius: 0, seed: 0, x: 0, z: 0, turrets: [] };
  }

  /** Re-shapes an island in place. Geometry is rebuilt rather than deformed: seven
   *  small buffers on a recycle is nothing, and it keeps the outline honest. */
  function shapeIsland(isl, radius, seed) {
    const loop = islandOutline(THREE, seed, radius);
    const grow = (f) => loop.map(p => p.clone().multiplyScalar(f));
    /* Three rings, out from the middle: faceted rock, a sand beach to the waterline, and
       surf breaking just outside it. The rock is inset to 0.68 so the beach is wide
       enough to see — at the old 0.72 with everything the same colour it was a smudge. */
    const rock = grow(0.76);
    const shades = [];
    for (let i = 0; i < loop.length; i++) shades.push(0.25 + facetHash(seed, i * 3 + 11) * 0.75);
    // Surf wants a crest all the way round, not per-facet variation, so it gets a flat 1.
    const crest = shades.map(() => 1);

    isl.body.geometry.dispose();
    isl.shell.geometry.dispose();
    isl.foam.geometry.dispose();
    isl.body.geometry = rockGeometry(THREE, rock, 0.35, seed);
    isl.shell.geometry = ringGeometry(
      THREE, rock, grow(1.02), 0.05, shades, SAND_OUT, SAND_IN, 0.14);
    isl.foam.geometry = ringGeometry(
      THREE, grow(1.01), grow(1.13), -0.05, crest, SURF_OUT, SURF_IN, 0.0);
    isl.radius = radius;
    isl.seed = seed;
  }

  function placeIsland(isl, z) {
    const radius = unit * (0.7 + Math.random() * 1.2);
    shapeIsland(isl, radius, Math.random() * 1000);
    // Keep islands off the exact centre line often enough that the middle of the
    // screen is not permanently blocked, but never so rarely the field feels empty.
    const side = Math.random() < 0.5 ? -1 : 1;
    isl.x = side * (viewW * (0.08 + Math.random() * 0.38));
    isl.z = z;
    isl.group.position.set(isl.x, -1.2, isl.z);
    isl.group.rotation.y = Math.random() * Math.PI * 2;
  }

  for (let i = 0; i < ISLANDS; i++) {
    const isl = makeIsland(i);
    placeIsland(isl, -viewH * 0.6 - i * spawnGap - Math.random() * 20);
    islands.push(isl);
  }

  let scroll = 0;
  const api = {
    group, islands, waterMat, placeIsland, shapeIsland,

    /** Moves the world toward the player. Islands that leave the bottom are
     *  recycled to the top and reported, so whatever was attached to them goes too. */
    update(dt, speed, hooks = {}) {
      scroll += speed * dt;
      waterMat.uniforms.uScroll.value = scroll;
      waterMat.uniforms.uTime.value += dt;

      const top = -viewH * 0.62 - 20;
      const bottom = viewH * 0.62 + 60;
      for (const isl of islands) {
        isl.z += speed * dt;
        isl.group.position.z = isl.z;
        if (isl.z > bottom) {
          if (hooks.onRecycle) hooks.onRecycle(isl);
          placeIsland(isl, top - Math.random() * 30);
          if (hooks.onSpawn) hooks.onSpawn(isl);
        }
      }
    },

    setQuality(q) { waterMat.uniforms.uOct.value = q > 0.6 ? 4 : 3; },
    dispose() {
      for (const isl of islands) {
        isl.body.geometry.dispose(); isl.shell.geometry.dispose(); isl.foam.geometry.dispose();
      }
      water.geometry.dispose(); waterMat.dispose();
      rockMat.dispose(); sandMat.dispose(); foamMat.dispose();
    },
  };
  return api;
}