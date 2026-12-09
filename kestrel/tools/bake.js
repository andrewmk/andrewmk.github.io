/* KESTREL export — the in-page half of tools/export.mjs.
 *
 * export.mjs serves the page, injects this file and calls `window.kestrelExport(opts)`.
 * Everything it works from is already published: `window.KESTREL` (the THREE instance,
 * the weathering GLSL, the texture library) and `window.RENDER` (the scene). The page
 * never loads this file and does not know it exists.
 *
 * Four steps, in order:
 *
 *   1. settle the ship at rest,
 *   2. lay the airframe out in a texture atlas,
 *   3. bake the weathering shader into that atlas,
 *   4. hand the result to GLTFExporter and POST the .glb back to the tool.
 *
 * WHY AN ATLAS AT ALL. The hull carries no UVs and never will: every map is sampled
 * triplanar from the `aShip` attribute, which is a fragment-shader idea with no
 * equivalent in glTF. Baking is the only way an exported model can carry the skin, the
 * panel seams and the rivet rows at all.
 *
 * WHY THE LAYOUT CAN BE NAIVE. The weathering is a pure function of ship-space position,
 * face normal and the baked cavity attribute — every texel evaluates it at its own point.
 * Nothing therefore has to be *continuous* across an island boundary, which is what
 * separates this from unwrapping: an island only has to be injective, never seamless. A
 * packer over axis-aligned projections replaces an unwrap algorithm.
 *
 * WHY THE BAKE CANNOT DRIFT. Steps 2 and 3 consume `window.KESTREL.glsl` and each
 * material's `userData.weather` — the same strings and the same weights the live material
 * compiles with. Retuning the weathering on the page reaches the exporter without anyone
 * having to remember the exporter exists.
 */
window.kestrelExport = async function (opts) {
  const K = window.KESTREL, R = window.RENDER, THREE = K.three, GLSL = K.glsl;
  const t0 = performance.now();
  const warnings = [];

  /* ------------------------------------------------------------------ rest ---
     The page's pose is an animation: the ship bobs, rolls a fraction of a degree and
     flexes its wings off a clock. A model file should be the ship sitting still, so the
     root transform is zeroed after the pose is applied. Part pivots are left alone —
     they are structure — and control surfaces come off the graph as they stand, so a
     deflected one exports as the deflected control rather than as a guess. */
  R.freeze();
  R.setPose({ clock: opts.clock === undefined ? 0 : opts.clock });
  const ship = R.ship;
  ship.position.set(0, 0, 0);
  ship.rotation.set(0, 0, 0);
  ship.updateMatrixWorld(true);

  /* --------------------------------------------------------------- gather --- */
  const MATS = R.MATS;
  const slotOf = (name) => {
    const i = MATS.findIndex(m => m.name === name);
    if (i < 0) throw new Error('no material named ' + name);
    return i;
  };
  /* Dropped slots. ExhaustGlow is the whole effect family — nozzle core, plume, shock
     diamonds, tail lamp, HUD, muzzle flash — an additive shader effect carrying a
     per-vertex alpha ramp that no file format can express. Dropping the *slot* rather
     than the exhaust *parts* keeps the nozzle and throat geometry, which is airframe. */
  const DROP = new Set(opts.drop || [slotOf('ExhaustGlow')]);
  const BAKED = [];
  MATS.forEach((m, i) => { if (m.userData && m.userData.weather) BAKED.push(i); });
  const isBaked = new Set(BAKED);

  const meshes = [];
  ship.traverse(o => { if (o.isMesh && o.geometry && o.geometry.attributes.aShip) meshes.push(o); });

  /* One record per kept triangle. `ship` is the aShip triple — the frame the weathering
     samples — `nrm` the creased vertex normals, `cav` the baked curvature, `pos` the
     part-local position the exported geometry keeps. */
  const tris = [];
  const meshTris = [];
  let droppedTris = 0;
  for (const mesh of meshes) {
    const g = mesh.geometry, P = g.attributes.position, N = g.attributes.normal;
    const S = g.attributes.aShip, C = g.attributes.aCav;
    const mine = [];
    for (const grp of g.groups) {
      const skip = DROP.has(grp.materialIndex);
      for (let s = grp.start; s < grp.start + grp.count; s += 3) {
        if (skip) { droppedTris += 1; continue; }
        const i0 = s, i1 = s + 1, i2 = s + 2;
        const rec = {
          gi: g.groups.indexOf(grp), mat: grp.materialIndex,
          ship: [S.getX(i0), S.getY(i0), S.getZ(i0), S.getX(i1), S.getY(i1), S.getZ(i1), S.getX(i2), S.getY(i2), S.getZ(i2)],
          nrm: [N.getX(i0), N.getY(i0), N.getZ(i0), N.getX(i1), N.getY(i1), N.getZ(i1), N.getX(i2), N.getY(i2), N.getZ(i2)],
          cav: [C.getX(i0), C.getX(i1), C.getX(i2)],
          pos: [P.getX(i0), P.getY(i0), P.getZ(i0), P.getX(i1), P.getY(i1), P.getZ(i1), P.getX(i2), P.getY(i2), P.getZ(i2)],
          uv: [g.attributes.uv.getX(i0), g.attributes.uv.getY(i0),
               g.attributes.uv.getX(i1), g.attributes.uv.getY(i1),
               g.attributes.uv.getX(i2), g.attributes.uv.getY(i2)],
        };
        /* Dominant axis and facing, from the averaged vertex normal: stable where a face
           normal is degenerate, and it is the normal the bake's sign guard compares
           against, so the two agree about which way a surface is turned.

           The argmax below has to be a real argmax. An inverted branch here is silent:
           every triangle whose largest component is not the first one lands on an axis
           nearly perpendicular to its own face, projects to a sliver, and paints nothing
           — the atlas comes out three quarters black and still exports without an error. */
        const ax = (rec.nrm[0] + rec.nrm[3] + rec.nrm[6]) / 3;
        const ay = (rec.nrm[1] + rec.nrm[4] + rec.nrm[7]) / 3;
        const az = (rec.nrm[2] + rec.nrm[5] + rec.nrm[8]) / 3;
        const d = [Math.abs(ax), Math.abs(ay), Math.abs(az)];
        const a = d[0] >= d[1] ? (d[0] >= d[2] ? 0 : 2) : (d[1] >= d[2] ? 1 : 2);
        rec.axis = a;
        rec.sign = [ax, ay, az][a] >= 0 ? 1 : -1;
        rec.i1 = (a + 1) % 3; rec.i2 = (a + 2) % 3;
        mine.push(tris.length);
        tris.push(rec);
      }
    }
    meshTris.push(mine);
  }
  const trisOfSlot = MATS.map(() => []);
  tris.forEach((t, i) => trisOfSlot[t.mat].push(i));

  /* -------------------------------------------------------------- islands ---
     An island is (mesh, dominant axis, facing). The facing half is what makes the
     projection injective: a wing's upper and lower skin share a dominant axis, and
     without the sign split they would fight over the same texels. The cost is that each
     half carries the whole footprint's bounding box — measured at 3.2x the surface area,
     against 1.8x without the split — and that is the price of not unwrapping. */
  const islands = new Map();
  for (let mi = 0; mi < meshes.length; mi++) {
    for (const ti of meshTris[mi]) {
      const t = tris[ti];
      const key = mi + '|' + t.axis + '|' + t.sign;
      let I = islands.get(key);
      if (!I) {
        I = { axis: t.axis, i1: t.i1, i2: t.i2, name: meshes[mi].name,
              minu: Infinity, maxu: -Infinity, minv: Infinity, maxv: -Infinity, tris: [] };
        islands.set(key, I);
      }
      for (let k = 0; k < 3; k++) {
        const u = t.ship[k * 3 + t.i1], v = t.ship[k * 3 + t.i2];
        if (u < I.minu) I.minu = u; if (u > I.maxu) I.maxu = u;
        if (v < I.minv) I.minv = v; if (v > I.maxv) I.maxv = v;
      }
      I.tris.push(ti);
    }
  }
  const isl = [...islands.values()];

  /* ---------------------------------------------------------------- pack ---
     Shelf packing in UV space. Density is solved rather than chosen: the atlas is a fixed
     number of texels and the footprints are fixed by the geometry, so the only free
     variable is how many texels per ship unit the layout can afford. The loop re-solves
     when the first guess overflows, which is the normal case. */
  const atlas = opts.atlas | 0 || 4096;
  const mrSize = opts.mr | 0 || 2048;
  const pad = opts.pad === undefined ? 2 : opts.pad;
  const padUV = pad / atlas;
  let bboxArea = 0;
  for (const I of isl) bboxArea += (I.maxu - I.minu) * (I.maxv - I.minv);

  function pack(D) {
    const items = isl.map(I => ({
      I,
      w: Math.max((I.maxu - I.minu) * D, 0) + 2 * padUV,
      h: Math.max((I.maxv - I.minv) * D, 0) + 2 * padUV,
    }));
    items.sort((a, b) => b.h - a.h);
    let x = 0, y = 0, shelfH = 0, maxX = 0;
    for (const it of items) {
      if (x > 0 && x + it.w > 1) { x = 0; y += shelfH; shelfH = 0; }
      it.x = x; it.y = y;
      x += it.w;
      if (it.h > shelfH) shelfH = it.h;
      if (x > maxX) maxX = x;
    }
    return { items, fits: maxX <= 1 && (y + shelfH) <= 1 };
  }

  let D = Math.sqrt((opts.fill || 0.80) / bboxArea);      // UV per ship unit
  let packed = null;
  for (let i = 0; i < 12; i++) {
    packed = pack(D);
    if (packed.fits) break;
    D *= 0.9;
  }
  if (!packed) throw new Error('the layout did not pack');
  if (!packed.fits) {
    throw new Error(`islands will not pack into a ${atlas}px atlas at any density`);
  }
  for (const it of packed.items) {
    it.I.uvX = it.x; it.I.uvY = it.y; it.I.uvW = it.w; it.I.uvH = it.h;
  }
  const texelsPerUnit = D * atlas;
  /* Assign UVs. Pixel y grows downward while glTF's texture v grows upward, so the second
     projected axis is flipped here: that is what lets the readback rows land in the canvas in
     the order the image needs, with no second flip anywhere downstream. */
  const triUV = new Array(tris.length);
  for (const I of isl) {
    for (const ti of I.tris) {
      const t = tris[ti], out = new Float32Array(6);
      for (let k = 0; k < 3; k++) {
        out[k * 2] = I.uvX + padUV + (t.ship[k * 3 + I.i1] - I.minu) * D;
        out[k * 2 + 1] = I.uvY + padUV + (I.maxv - t.ship[k * 3 + I.i2]) * D;
      }
      triUV[ti] = out;
    }
  }


  /* --------------------------------------------------------------- bake ---
     One pass per weathered slot, all of them writing into the same two atlases. The
     islands do not overlap, so a pass only ever touches its own texels: each target is
     cleared once, before the loop, and never again.

     The vertex stage throws the camera away and rasterises in atlas space. The fragment
     stage is the live shader's own GLSL, run against a locally declared `diffuseColor`
     and `roughnessFactor`, which is what lets the blocks be consumed verbatim instead of
     restated. */
  const renderer = R.renderer;
  const rtOpts = {
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
    depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
  };
  const rtAlbedo = new THREE.WebGLRenderTarget(atlas, atlas, rtOpts);
  const rtMR = new THREE.WebGLRenderTarget(mrSize, mrSize, rtOpts);
  const bakeCam = new THREE.Camera();

  const WX_DEFS = (w) => {
    let d = '';
    if (w.skin > 0) d += '#define FX_SKIN\n';
    if (w.paint > 0) d += '#define FX_PAINT\n';
    if (w.grime > 0) d += '#define FX_GRIME\n';
    if (w.dust > 0) d += '#define FX_DUST\n';
    if (w.rust > 0) d += '#define FX_RUST\n';
    return d;
  };

  const bakeVert = `
attribute vec3 aShip;
attribute float aCav;
varying vec3 vShip;
varying float vCav;
varying vec3 vNrm;
void main() {
  vShip = aShip;
  vCav = aCav;
  vNrm = normal;
  /* position carries the atlas UV. The camera is not part of this rasterisation, and
     reusing the attribute three.js always requires keeps the draw call honest. */
  gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
}`;

  /* dFdx/dFdy are how the live shader derives its face normal, and in atlas space they are
     taken across atlas texels rather than screen pixels. The plane they describe is the
     same; the *sign* is not, because it follows the handedness of the UV frame — and a
     mirrored island would flip every "faces down" term in both blocks. Comparing against
     the interpolated vertex normal settles it per fragment, so the guard is a wrapper
     rather than an edit to the shared GLSL: both blocks derive `fn` the same way, and one
     substitution covers them. */
  const GUARD_GLSL = `
vec3 wFaceNormal(vec3 sp) {
  vec3 n = normalize(cross(dFdx(sp), dFdy(sp)));
  return dot(n, normalize(vNrm)) < 0.0 ? -n : n;
}`;
  const FN_CALL = /vec3 fn = normalize\(cross\(dFdx\(sp\), dFdy\(sp\)\)\);/g;

  const bakeFrag = (w) => (`${WX_DEFS(w)}
uniform vec3 uBase;
uniform float uMetal, uRough, uMode;
varying vec3 vNrm;
${GUARD_GLSL}
${GLSL.pars}
void main() {
  vec4 diffuseColor = vec4(uBase, 1.0);
${GLSL.albedo}
  float roughnessFactor = uRough;
${GLSL.roughness}
  if (uMode < 0.5) {
    gl_FragColor = vec4(diffuseColor.rgb, 1.0);
  } else {
    /* glTF packs roughness in G and metalness in B of one texture. */
    gl_FragColor = vec4(1.0, clamp(roughnessFactor, 0.0, 1.0), uMetal, 1.0);
  }
}`).replace(FN_CALL, 'vec3 fn = wFaceNormal(sp);');

  const bufAlbedo = new Uint8Array(atlas * atlas * 4);
  const bufMR = new Uint8Array(mrSize * mrSize * 4);
  const bakeScene = new THREE.Scene();
  const wasAutoClear = renderer.autoClear;
  renderer.autoClear = false;
  renderer.setRenderTarget(rtAlbedo); renderer.clearColor();
  renderer.setRenderTarget(rtMR); renderer.clearColor();

  for (const si of BAKED) {
    const mat = MATS[si], w = mat.userData.weather;
    const pos = [], nrm = [], shp = [], cav = [];
    for (const ti of trisOfSlot[si]) {
      const t = tris[ti], uv = triUV[ti];
      for (let k = 0; k < 3; k++) {
        pos.push(uv[k * 2], uv[k * 2 + 1], 0);
        nrm.push(t.nrm[k * 3], t.nrm[k * 3 + 1], t.nrm[k * 3 + 2]);
        shp.push(t.ship[k * 3], t.ship[k * 3 + 1], t.ship[k * 3 + 2]);
        cav.push(t.cav[k]);
      }
    }
    if (!pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('aShip', new THREE.Float32BufferAttribute(shp, 3));
    g.setAttribute('aCav', new THREE.Float32BufferAttribute(cav, 1));

    const uniforms = {
      uBase: { value: mat.color.clone() },
      uMetal: { value: mat.metalness }, uRough: { value: mat.roughness }, uMode: { value: 0 },
      uWSeed: { value: w.seed }, uWStreak: { value: w.streak }, uWScorch: { value: w.scorch },
      uWGrain: { value: w.grain }, uWTone: { value: w.tone }, uWBatch: { value: w.batch },
      uWWear: { value: w.wear }, uWSeedT: { value: w.seed },
      uSkinW: { value: w.skin }, uSkinScale: { value: w.skinScale },
      uPaintW: { value: w.paint }, uGrimeW: { value: w.grime },
      uDustW: { value: w.dust }, uRustW: { value: w.rust },
    };
    /* The same maps the live material samples, by reference. A weight of zero means the
       #define is absent and the sampler is never read, so a map this slot does not use is
       simply not bound. */
    for (const [k, v] of [['uSkinH', K.tex.skinH], ['uSkinR', K.tex.skinR],
      ['uPaintC', K.tex.paintC], ['uPaintR', K.tex.paintR], ['uGrimeC', K.tex.grimeC],
      ['uDustC', K.tex.dustC], ['uRustC', K.tex.rustC]]) {
      if (v) uniforms[k] = { value: v };
    }
    const bm = new THREE.ShaderMaterial({
      vertexShader: bakeVert, fragmentShader: bakeFrag(w), uniforms,
      side: THREE.DoubleSide, extensions: { derivatives: true },
    });
    const mesh = new THREE.Mesh(g, bm);
    mesh.frustumCulled = false;
    bakeScene.add(mesh);

    for (const pass of [[rtAlbedo, 0, bufAlbedo, atlas], [rtMR, 1, bufMR, mrSize]]) {
      uniforms.uMode.value = pass[1];
      renderer.setRenderTarget(pass[0]);
      renderer.render(bakeScene, bakeCam);
      renderer.readRenderTargetPixels(pass[0], 0, 0, pass[3], pass[3], pass[2]);
    }
    bakeScene.remove(mesh);
    g.dispose(); bm.dispose();
  }
  renderer.setRenderTarget(null);
  renderer.autoClear = wasAutoClear;

  /* The packer leaves a pad ring around every island and rasterisation does not always
     reach the edge of one. Linear filtering at an island border would then sample that
     ring — black, and after JPEG compression a dark fringe along every panel edge. Two
     passes of neighbour replication fill it with the island's own colour. */
  function dilate(buf, size, passes) {
    const stride = size * 4;
    for (let p = 0; p < passes; p++) {
      const src = buf.slice();
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = y * stride + x * 4;
          if (src[i + 3] !== 0) continue;
          let near = -1;
          if (x > 0 && src[i - 4 + 3] !== 0) near = i - 4;
          else if (x < size - 1 && src[i + 4 + 3] !== 0) near = i + 4;
          else if (y > 0 && src[i - stride + 3] !== 0) near = i - stride;
          else if (y < size - 1 && src[i + stride + 3] !== 0) near = i + stride;
          if (near < 0) continue;
          buf[i] = src[near]; buf[i + 1] = src[near + 1];
          buf[i + 2] = src[near + 2]; buf[i + 3] = 255;
        }
      }
    }
  }
  dilate(bufAlbedo, atlas, 2);
  dilate(bufMR, mrSize, 2);

  /* ---- linear -> sRGB -------------------------------------------------------
     The shader works in linear space and the render target stored it that way; an image
     in a glTF file is sRGB. Encoding it here is what makes the exported colour the colour
     on screen, and it is also what keeps 8-bit albedo from banding across the dark half
     of the hull. Roughness and metalness are data and stay linear. */
  const toSRGB = (c) => {
    const l = c / 255;
    const s = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(s * 255)));
  };
  for (let i = 0; i < bufAlbedo.length; i += 4) {
    bufAlbedo[i] = toSRGB(bufAlbedo[i]);
    bufAlbedo[i + 1] = toSRGB(bufAlbedo[i + 1]);
    bufAlbedo[i + 2] = toSRGB(bufAlbedo[i + 2]);
    bufAlbedo[i + 3] = 255;
  }

  /* ---- encode ---------------------------------------------------------- */
  const quality = opts.quality === undefined ? 0.92 : opts.quality;
  function canvasOf(buf, size) {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    img.data.set(buf);
    ctx.putImageData(img, 0, 0);
    return c;
  }
  const cAlbedo = canvasOf(bufAlbedo, atlas);
  const cMR = canvasOf(bufMR, mrSize);

  function bakedTexture(canvas, name, srgb, mime) {
    const t = new THREE.CanvasTexture(canvas);
    t.name = name;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    /* flipY stays false: the readback rows already land in image order, and the exporter
       flips the canvas whenever flipY is true, which would mirror the whole atlas. */
    t.flipY = false;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    /* No mipmaps on purpose. Neighbouring islands are unrelated surfaces, so any mip
       chain blends one panel's colour into another's, and the halo shows up at exactly
       the grazing angles a hull is looked at from. */
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.userData.mimeType = mime;
    return t;
  }
  const texAlbedo = bakedTexture(cAlbedo, 'kestrel_albedo', true, 'image/jpeg');
  const texMR = bakedTexture(cMR, 'kestrel_metallicRoughness', false, 'image/jpeg');

  /* ----------------------------------------------------------- export scene --- */
  const airframeMat = new THREE.MeshStandardMaterial({
    name: 'KestrelAirframe', color: 0xffffff, metalness: 1.0, roughness: 1.0,
    map: texAlbedo, metalnessMap: texMR, roughnessMap: texMR, side: THREE.DoubleSide,
  });
  /* One export material per source slot. Every weathered slot collapses onto the airframe
     material, because what separates them — base colour, metalness, roughness and all
     fourteen weathering weights — is already in the texels. */
  const exportMat = new Array(MATS.length).fill(null);
  for (const si of BAKED) exportMat[si] = airframeMat;
  for (let si = 0; si < MATS.length; si++) {
    if (exportMat[si] || DROP.has(si)) continue;
    const src = MATS[si];
    const m = new THREE.MeshStandardMaterial({
      name: src.name, color: src.color.clone(),
      metalness: src.metalness, roughness: src.roughness,
      map: src.map || null, transparent: !!src.transparent, opacity: src.opacity,
      side: src.side,
      emissive: src.emissive ? src.emissive.clone() : new THREE.Color(0x000000),
      /* The lamps' own emissiveIntensity is driven by the strobe envelope and is zero at
         rest, which would export as two dark lenses. A standing value reads as a lamp. */
      emissiveIntensity: src.emissive ? 0.5 : 0,
    });
    exportMat[si] = m;
  }

  /* Mirror the scene graph, so the file opens with the same named parts the page has. */
  const root = new THREE.Group();
  root.name = 'Kestrel';
  const meshTrisOf = new Map(meshes.map((m, i) => [m, meshTris[i]]));
  const nodeFor = (o, parent) => {
    let node = null;
    if (o.isMesh) {
      const g = o.geometry, P = g.attributes.position, N = g.attributes.normal;
      const U = g.attributes.uv;
      const mine = meshTrisOf.get(o) || [];
      const byGroup = new Map();
      for (const ti of mine) {
        const gi = tris[ti].gi;
        if (!byGroup.has(gi)) byGroup.set(gi, []);
        byGroup.get(gi).push(ti);
      }
      const pos = [], nrm = [], uv = [];
      const keep = [];
      let vOff = 0;
      for (const [gi, list] of [...byGroup.entries()].sort((a, b) => a[0] - b[0])) {
        const grp = g.groups[gi];
        for (let s = grp.start; s < grp.start + grp.count; s++) {
          pos.push(P.getX(s), P.getY(s), P.getZ(s));
          nrm.push(N.getX(s), N.getY(s), N.getZ(s));
        }
        const si = grp.materialIndex;
        for (const ti of list) {
          const t = tris[ti];
          if (isBaked.has(si)) uv.push(triUV[ti][0], triUV[ti][1], triUV[ti][2], triUV[ti][3], triUV[ti][4], triUV[ti][5]);
          else uv.push(t.uv[0], t.uv[1], t.uv[2], t.uv[3], t.uv[4], t.uv[5]);
        }
        keep.push({ start: vOff, count: grp.count, mat: exportMat[si] });
        vOff += grp.count;
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      eg.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
      if (uv.length) eg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      const mats = [];
      for (const k of keep) if (k.mat && !mats.includes(k.mat)) mats.push(k.mat);
      const idxOf = new Map(mats.map((m, i) => [m, i]));
      for (const k of keep) if (k.mat) eg.addGroup(k.start, k.count, idxOf.get(k.mat));
      node = new THREE.Mesh(eg, mats.length === 1 ? mats[0] : mats);
      node.name = o.name || 'Mesh';
    } else {
      node = new THREE.Group();
      node.name = o.name || '';
    }
    node.position.copy(o.position);
    node.quaternion.copy(o.quaternion);
    node.scale.copy(o.scale);
    parent.add(node);
    for (const c of o.children) {
      if (c.isLight) continue;
      if (c.isMesh && !meshTrisOf.has(c)) continue;
      nodeFor(c, node);
    }
  };
  nodeFor(ship, root);

  /* ---------------------------------------------------------------- export ---
     GLTFExporter is not on the page — build_fighter.html imports three as a module and
     loads no addons — and it cannot simply be imported by URL either: it declares
     `from 'three'`, which a browser cannot resolve, and unpkg's `?module` rewrite answers
     that with `three@latest`, i.e. a second copy of the library at a version nobody chose.
     So the module is fetched, its specifiers rewritten to absolute URLs, and imported from
     a blob — recursively, because the addon's own sibling module has the same bare import.
     Pinning to `K.threeUrl` is what keeps the exporter working on the scene's own classes. */
  const ADDON = 'https://unpkg.com/three@0.160.1/examples/jsm/exporters/GLTFExporter.js';
  /* THREE.REVISION is the minor segment of a 0.x build — '160' for three@0.160.1 — so the
     comparison is against that segment and not the whole version. */
  const pinned = /three@(?:0\.)?(\d+)\//.exec(K.threeUrl || '');
  if (pinned && pinned[1] !== String(THREE.REVISION)) {
    throw new Error(`the page's three build is r${THREE.REVISION} but it publishes ${K.threeUrl}`);
  }
  const blobOf = new Map();
  const inFlight = new Set();
  async function loadPinned(url) {
    if (blobOf.has(url)) return blobOf.get(url);
    if (inFlight.has(url)) throw new Error('circular addon import at ' + url);
    inFlight.add(url);
    try {
      const src = await (await fetch(url)).text();
      let out = src;
      for (const m of src.matchAll(/\bfrom\s*(['"])([^'"]+)\1/g)) {
        const spec = m[2];
        let target = null;
        if (spec === 'three') target = K.threeUrl;
        else if (spec.startsWith('./') || spec.startsWith('../')) {
          target = await loadPinned(new URL(spec, url).href);
        }
        if (!target) continue;
        const esc = spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp(`(\\bfrom\\s*)(['"])${esc}\\2`, 'g'), (_, kw, q) => `${kw}'${target}'`);
      }
      const blob = URL.createObjectURL(new Blob([out], { type: 'text/javascript' }));
      blobOf.set(url, blob);
      return blob;
    } finally {
      inFlight.delete(url);
    }
  }
  const mod = await import(await loadPinned(ADDON));
  const glb = await new mod.GLTFExporter().parseAsync(root, { binary: true });
  await fetch('/__out/kestrel.glb', { method: 'POST', body: glb });

  const usedUV = packed.items.reduce((s, it) => s + it.I.uvW * it.I.uvH, 0);
  const report = {
    ms: Math.round(performance.now() - t0),
    meshes: meshes.length,
    triangles: { kept: tris.length, dropped: droppedTris },
    islands: isl.length,
    atlas: {
      albedo: atlas, mr: mrSize, pad,
      texelsPerUnit: +texelsPerUnit.toFixed(1),
      mmPerTexel: +(1000 / texelsPerUnit).toFixed(2),
      usedFraction: +usedUV.toFixed(3),
    },
    bakedSlots: BAKED.map(i => MATS[i].name),
    droppedSlots: [...DROP].map(i => MATS[i].name),
    glbBytes: glb.byteLength,
    warnings,
  };
  if (opts.dump) {
    for (const [name, canvas] of [['kestrel-albedo.png', cAlbedo], ['kestrel-mr.png', cMR]]) {
      const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
      await fetch('/__out/' + name, { method: 'POST', body: blob });
    }
  }
  return report;
};