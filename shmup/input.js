/* Keyboard and touch, reduced to one small object the game reads each frame.
 *
 * The repo's other demos are keyboard-only — flight.html uses arrows/WASD/Space and
 * flight2.html adds a pointer — so the keyboard half follows that convention exactly.
 * Touch is additive: a drag flies the ship and the screen fires while it is down.
 *
 * Two things this deliberately does not do:
 *   - it never binds a bare letter that a browser shortcut already owns;
 *   - it does not preventDefault on a key it does not use, so devtools still work.
 */

/* Lateral only. Vertical is not a direction any more: the thrust key climbs while it
   is held and the ship sinks the moment it is released, so there is nothing for a
   back key to do and Down is deliberately unbound. */
const MOVE = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
};
const THRUST = new Set(['ArrowUp', 'KeyW']);

export function createInput(dom) {
  const keys = new Set();
  const taps = { start: false, pause: false, music: false, autofire: false };
  const out = { x: 0, z: 0, thrust: 0, firing: false, bomb: false, touch: false };

  let dragging = false;
  let anchorX = 0, anchorZ = 0;   // world point under the finger at grab time
  let dragDX = 0, dragDZ = 0;     // accumulated drag, in world units

  const isTouch = matchMedia('(hover: none) and (pointer: coarse)').matches;
  out.touch = isTouch;

  /* Test hook. The harness has to fly the ship without a keyboard, and it cannot do
     that by writing to the object `read()` returns — `read()` rebuilds x, z and the
     firing flag from the key set every frame, so anything written from outside is
     gone by the next frame. An override is merged in instead, and wins. */
  const override = { active: false, x: 0, z: 0, thrust: 0, firing: false, dragX: 0, dragZ: 0 };

  /* ------------------------------------------------------------ keyboard --- */
  addEventListener('keydown', e => {
    if (e.repeat) { if (MOVE[e.code] || THRUST.has(e.code)) e.preventDefault(); return; }
    if (MOVE[e.code] || THRUST.has(e.code)) { keys.add(e.code); e.preventDefault(); return; }
    switch (e.code) {
      case 'Space': out.firing = true; e.preventDefault(); break;
      case 'ShiftLeft': case 'ShiftRight': out.bomb = true; e.preventDefault(); break;
      case 'KeyP': taps.pause = true; break;
      case 'KeyM': taps.music = true; break;
      case 'KeyF': taps.autofire = true; break;
      case 'Enter': taps.start = true; e.preventDefault(); break;
      case 'Escape': taps.pause = true; break;
    }
  });
  addEventListener('keyup', e => {
    /* Both sets, because a key that was added has to be removable by the same predicate
       that added it. Testing only MOVE here is how the thrust keys came to stick: they
       were added by `MOVE[code] || THRUST.has(code)` and deleted by `MOVE[code]`, so
       every press of Up or W latched the ship into permanent climb. */
    if (MOVE[e.code] || THRUST.has(e.code)) keys.delete(e.code);
    if (e.code === 'Space') out.firing = false;
  });
  // A key released while the tab is hidden never fires keyup, and a ship left
  // sticking to one direction is the kind of bug nobody reproduces.
  addEventListener('blur', () => { keys.clear(); out.firing = false; dragging = false; });

  /* --------------------------------------------------------------- touch --- */
  // The ship follows the finger with an offset upward on the screen, so the finger
  // never sits on the ship it is flying. Relative drags are used rather than
  // absolute positioning for the same reason: the hand can start anywhere.
  const OFFSET_Y = 0.16;   // fraction of the viewport height the ship sits above the finger

  const worldPerPixel = () => {
    const r = dom.getBoundingClientRect();
    return { sx: out._spanX / r.width, sz: out._spanZ / r.height };
  };

  const begin = (t) => {
    dragging = true;
    anchorX = t.clientX; anchorZ = t.clientY;
    dragDX = 0; dragDZ = 0;
    out.firing = true;
  };
  const move = (t) => {
    if (!dragging) return;
    const { sx, sz } = worldPerPixel();
    dragDX += (t.clientX - anchorX) * sx;
    dragDZ += (t.clientY - anchorZ) * sz;
    anchorX = t.clientX; anchorZ = t.clientY;
  };
  const end = () => { dragging = false; out.firing = false; dragDX = 0; dragDZ = 0; };

  dom.addEventListener('touchstart', e => {
    out.touch = true;
    if (e.touches.length >= 2) { out.bomb = true; return; }   // two fingers: bomb
    begin(e.touches[0]); e.preventDefault();
  }, { passive: false });
  dom.addEventListener('touchmove', e => { move(e.touches[0]); e.preventDefault(); }, { passive: false });
  dom.addEventListener('touchend', e => { if (!e.touches.length) end(); }, { passive: true });
  dom.addEventListener('touchcancel', end, { passive: true });

  // A mouse drag does the same thing, so the game is playable on a laptop trackpad.
  dom.addEventListener('mousedown', e => { if (e.button === 0) begin(e); });
  addEventListener('mousemove', e => { if (dragging) move(e); });
  addEventListener('mouseup', () => { if (dragging) end(); });

  return {
    /** `span` is the visible world size, set each frame by main so a resize or an
     *  aspect change keeps the drag the same physical distance on the glass. */
    read(spanX, spanZ, dt) {
      out._spanX = spanX; out._spanZ = spanZ;
      if (override.active) {
        out.x = override.x; out.z = override.z; out.thrust = override.thrust;
        out.firing = override.firing;
        out.dragX = override.dragX; out.dragZ = override.dragZ;
        override.dragX = 0; override.dragZ = 0;
        return out;
      }
      let x = 0, thrust = 0;
      for (const code of keys) {
        const m = MOVE[code];
        if (m) x += m[0];
        if (THRUST.has(code)) thrust = 1;
      }
      out.x = x; out.z = 0; out.thrust = thrust;
      if (dragging) { out.dragX = dragDX; out.dragZ = dragDZ; dragDX = 0; dragDZ = 0; }
      else { out.dragX = 0; out.dragZ = 0; }
      return out;
    },
    /** One-shot presses, cleared when read. */
    tapped(name) { if (taps[name]) { taps[name] = false; return true; } return false; },
    takeBomb() { const b = out.bomb; out.bomb = false; return b; },
    override(o) { Object.assign(override, o); override.active = true; },
    clearOverride() { override.active = false; },
    get offsetUpFrac() { return OFFSET_Y; },
  };
}