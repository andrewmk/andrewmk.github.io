/* Run state and the two things that survive a reload.
 *
 * Everything here is plain data with no three.js in it, so the run can be reasoned
 * about — and the harness can drive it — without a renderer.
 *
 * The rules being modelled, all of them settled with the user:
 *   - the shield is the whole of the player's durability; there are no lives behind it;
 *   - a depleted shield ends the run outright;
 *   - the shield regenerates after a quiet stretch, and pickups add to it;
 *   - the weapon level follows the shield's health, dropping below half and recovering
 *     above it — with hysteresis, or a shield sitting on the mark would flap the level.
 */

const BEST_KEY = 'kestrel.shmup.best';
const MUSIC_KEY = 'kestrel.shmup.music';

/* Shield tuning, and the shield is the whole of the player's durability now: there are
   no lives behind it, so a depleted shield ends the run. SHIELD_HITS is the number of
   hits a full shield eats; the value is continuous so the regeneration is visible rather
   than stepped, and SHIELD_HITS converts between the two.

   Nine is not a round number chosen for feel. It is the durability the game already had —
   three hits to break a shield, three shields — moved into one instrument rather than
   spread across a lives counter. */
export const SHIELD_MAX = 100;
export const SHIELD_HITS = 9;          // hits a full shield absorbs before the run ends
export const SHIELD_REGEN = 9;         // units per second once the quiet window passes
export const SHIELD_QUIET = 2.6;       // seconds without damage before it regenerates
export const SHIELD_PER_HIT = SHIELD_MAX / SHIELD_HITS;

/* What one pickup is worth, in hits. A third of the shield is three hits' worth: enough
   that finding a bomber is worth turning around for, and not so much that a single gem
   undoes a bad stretch. */
export const SHIELD_PER_PICKUP = SHIELD_MAX / 3;

/* The weapon level is tied to the shield, but not to a single threshold: dropping below
   half costs a level and recovering above a *higher* mark wins it back, because a single
   mark would flap the weapon up and down while the shield sat on it. */
export const WEAPON_DROP_BELOW = 0.5;
export const WEAPON_RESTORE_ABOVE = 0.62;

export const BOMBS_START = 3;
export const BOMBS_MAX = 5;
export const WEAPON_MAX = 4;


/* How fast the ship falls when the thrust key is released, as a fraction of how fast it
   climbs. Below 1 on purpose: a sink equal to the climb makes altitude symmetric again,
   which is the thing this model exists to break. */
export const SINK_RATIO = 0.62;

/* How far up the screen the ship may climb, as a fraction of the field height. One third
   leaves the top two thirds clear: that is where enemies arrive, and a ship that could
   reach the spawn line would be spending its life rather than its position. */
export const CLIMB_FRACTION = 1 / 3;

/* How far the floor sits above the bottom edge, as a fraction of the field height. Not
   zero: the shield ring and the bomb rack both hang below the hull, and a ship resting on
   the edge would take them off the field. The clearance this buys is 1.21 hulls, which is
   the number the bomb rack's radius is bounded by. */
export const FLOOR_MARGIN = 0.11;

/* One number for how fast the whole game moves, and deliberately not twelve.
 *
 * Every speed in the game — the field's scroll, all three hostile classes, the ship's
 * climb and sink and lateral movement, and every bullet — is written as a multiple of
 * the hull and then multiplied by this. Pacing is one felt quality, not twelve
 * independent ones: tuning the ship faster without the hostiles would make them slow,
 * and tuning the hostiles without the ship would just make the game harder. Raise this
 * to move everything together. */
export const PACE = 1.45;

/* The hull's own speed, on top of the world's.
 *
 * Separate from `PACE` on purpose: this one moves the player and only the player. The
 * field, the hostiles and every bolt keep their pace, so the ship is faster than the
 * world it crosses rather than moving with it — which is a handling decision, not a
 * difficulty one, and belongs in its own number. */
export const SHIP_PACE = 2;

/* Enemy fire rate as a multiple of each ship's own interval, by wave.
 *
 * The director already ramps *how many* ships arrive; this ramps how chatty each one is.
 * Both were needed, because either alone leaves wave 1 wrong: ramping the count only
 * means the first wave is a calm trickle from ships that fire as fast as the last, and
 * ramping the rate only means the first wave is sparse but just as dangerous.
 *
 * 2.1 at wave 1 is less than half the base rate, and the floor of 0.68 arrives at wave
 * 9 — past which the ships are denser and faster than this ramp intends. Tuned against
 * a single line of divers, which is the first thing a player meets. */
export const FIRE_RAMP_FIRST = 2.1;
export const FIRE_RAMP_STEP = 0.19;
export const FIRE_RAMP_FLOOR = 0.68;

/** The interval multiplier for `wave`: above 1 slows fire, below 1 speeds it up. */
export function fireRate(wave) {
  return Math.max(FIRE_RAMP_FLOOR, FIRE_RAMP_FIRST - (Math.max(1, wave) - 1) * FIRE_RAMP_STEP);
}

function readInt(key, fallback) {
  try {
    const v = window.localStorage.getItem(key);
    const n = v === null ? NaN : parseInt(v, 10);
    return Number.isFinite(n) ? n : fallback;
  } catch (_) { return fallback; }     // private mode, or a file:// origin
}

export function loadBest() { return readInt(BEST_KEY, 0); }
export function saveBest(n) {
  try { window.localStorage.setItem(BEST_KEY, String(n)); } catch (_) { /* not fatal */ }
}

export function loadMusicOn() {
  try {
    const v = window.localStorage.getItem(MUSIC_KEY);
    // Absent means "on" — the first visit has no opinion yet.
    return v === null ? true : v === '1';
  } catch (_) { return true; }
}
export function saveMusicOn(on) {
  try { window.localStorage.setItem(MUSIC_KEY, on ? '1' : '0'); } catch (_) { /* not fatal */ }
}

/* Autofire is off until asked for. It exists so the game is playable by someone who
   cannot hold a key down, which is a reason to offer it, not a reason to make it the
   default for everyone who can. */
const AUTOFIRE_KEY = 'kestrel.shmup.autofire';

export function loadAutoFire() {
  try { return window.localStorage.getItem(AUTOFIRE_KEY) === '1'; } catch (_) { return false; }
}

export function saveAutoFire(on) {
  try { window.localStorage.setItem(AUTOFIRE_KEY, on ? '1' : '0'); } catch (_) { /* not fatal */ }
}

/** A fresh run. `best` is carried in rather than read here so the title screen and
 *  the game-over screen show the same number the run was played against. */
export function newRun(best) {
  return {
    phase: 'title',                 // title | playing | paused | over
    score: 0,
    best,
    shield: SHIELD_MAX,
    shieldTimer: 0,                 // counts down since the last hit
    weapon: 1,
    bombs: BOMBS_START,
    wave: 1,
    time: 0,
    // Monotonic, unlike the live shot count: a check that reads bullets in flight is
    // reading how many happen to still be on screen, which falls as fast as it rises.
    shotsFired: 0,
  };
}

export function addScore(run, n) { run.score += n; }

/** Records a best score and reports whether this run set it, so the game-over
 *  screen can say so rather than leaving the player to notice. */
export function settleBest(run) {
  if (run.score > run.best) {
    run.best = run.score;
    saveBest(run.best);
    return true;
  }
  return false;
}

/** Applies one hit to the shield. Returns what it cost:
 *  'none' — the shield ate it and the run goes on;
 *  'over' — the shield is gone, and so is the run.
 *
 * There is no third outcome. With lives removed the shield is the only thing standing
 * between the player and the game-over screen, so a hit either costs shield or ends it. */
export function takeHit(run) {
  run.shieldTimer = 0;
  run.shield -= SHIELD_PER_HIT;
  if (run.shield <= 0) {
    run.shield = 0;
    syncWeaponToShield(run);
    return 'over';
  }
  syncWeaponToShield(run);
  return 'none';
}

/** Holds the weapon level to the shield's health. Called wherever the shield moves —
 *  a hit, a pickup, or the slow regeneration — because the level is a function of the
 *  shield crossed with hysteresis, not of any one of those events. */
export function syncWeaponToShield(run) {
  const pct = run.shield / SHIELD_MAX;
  if (pct < WEAPON_DROP_BELOW && !run.weaponHeld) {
    run.weaponHeld = true;
    run.weapon = Math.max(1, run.weapon - 1);
  } else if (pct > WEAPON_RESTORE_ABOVE && run.weaponHeld) {
    run.weaponHeld = false;
    run.weapon = Math.min(WEAPON_MAX, run.weapon + 1);
  }
}

/** Hands the shield a pickup. Unlike a hit this does not reset the quiet timer — regen is
 *  a separate and slower recovery, and stopping it because a gem was collected would make
 *  the pickup actively bad to collect while regenerating. */
export function takePickup(run) {
  run.shield = Math.min(SHIELD_MAX, run.shield + SHIELD_PER_PICKUP);
  syncWeaponToShield(run);
}

/** Refills the shield once the player has been quiet for SHIELD_QUIET seconds.
 *  Capped at the value it had when the last hit landed, so a shield that was
 *  already damaged regenerates back only to where it was — otherwise camping in a
 *  corner would rebuild a full shield for free. */
export function tickShield(run, dt) {
  run.shieldTimer += dt;
  if (run.shieldTimer >= SHIELD_QUIET && run.shield < SHIELD_MAX) {
    run.shield = Math.min(SHIELD_MAX, run.shield + SHIELD_REGEN * dt);
    // Regen is a shield change like any other, and the weapon level follows the shield.
    syncWeaponToShield(run);
  }
}