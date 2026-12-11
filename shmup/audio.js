/* Sound: short effects as decoded buffers, music as a streaming loop.
 *
 * The two are deliberately on different mechanisms, and the reason is memory. A
 * 89-second stereo track decoded into an AudioBuffer is roughly 30 MB of RAM, which
 * is fine on a laptop and not fine on a phone; an <audio> element streams it instead.
 * Effects are the opposite case — sub-second, fired dozens of times a second — and
 * those are cheap as buffers and far cheaper to retrigger than an element each.
 *
 * Autoplay policy shapes the whole file: nothing can make a sound before a user
 * gesture. So the context is created lazily on the first one, and the music's initial
 * state is honoured from that gesture rather than assumed to be "on".
 */

import { loadMusicOn, saveMusicOn } from './state.js';

/* Every sound in the game, by role. The filenames are the only place this is
   spelled out, and audio/SOURCES.md records where each file came from and which
   pack variant it is — the mapping was chosen by name, not by ear, so swapping a
   role for another variant of the same sound is a one-line change here. The one
   exception is `death`: its first asset was a name-guess that the player heard as
   the shield-hit family, so it was replaced by measurement and by ear. */
const FILES = {
  laser: 'laser.ogg',
  enemyLaser: 'enemy-laser.ogg',
  explosion: 'explosion.ogg',
  bomb: 'bomb.ogg',
  death: 'death.ogg',
  shield: 'shield.ogg',
  powerup: 'powerup.ogg',
  click: 'click.ogg',
  engine: 'engine.ogg',
};

const BASE = 'audio/';

/* Bump when an asset changes: a tab opened before a swap holds decoded buffers for
   its lifetime, and a cached copy survives a reload, so without this a swap can
   leave players hearing the old sound with no way to tell. */
const ASSET_V = '2';

/* Roles that fire faster than their own file is long. Without a ceiling, a held
   trigger stacks twenty copies of a 0.34 s shot into one clipping burst. */
const VOICES = { laser: 3, enemyLaser: 4, explosion: 5, shield: 2 };
const GAIN = {
  /* The death asset is a peak-normalised nuclear recording, ~10 dB hotter in RMS
     than anything else here; 0.55 keeps the summed boom under the master's headroom. */
  laser: 0.30, enemyLaser: 0.22, explosion: 0.55, bomb: 0.65, death: 0.55,
  shield: 0.4, powerup: 0.4, click: 0.3, engine: 0.0,
};

export function createAudio() {
  let ctx = null;
  const buffers = new Map();
  const live = new Map();     // role -> concurrent count
  let musicOn = loadMusicOn();
  let music = null;
  let musicGain = null;
  let sfxGain = null;
  let engine = null;
  let started = false;
  const failed = [];
  const active = new Set();   // one-shot sources still sounding

  function ensureContext() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    sfxGain = ctx.createGain();
    sfxGain.gain.value = 0.9;
    sfxGain.connect(ctx.destination);
    return ctx;
  }

  /** Loads every effect. Called once, on the gesture that launches the run — before
   *  that there is no context to decode into, and no point paying for the fetch. */
  async function load() {
    if (started) return;
    started = true;
    if (!ensureContext()) { failed.push('Web Audio is unavailable'); return; }
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (_) { /* ignored */ } }
    await Promise.all(Object.entries(FILES).map(async ([role, file]) => {
      try {
        const res = await fetch(BASE + file + '?v=' + ASSET_V);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        buffers.set(role, await ctx.decodeAudioData(await res.arrayBuffer()));
      } catch (err) {
        // One missing file must not silence the game; it is reported instead.
        failed.push(`${file}: ${err.message}`);
      }
    }));
    startMusic();
  }

  function play(role, { gain = 1, rate = 1 } = {}) {
    if (!ctx) return;
    const buf = buffers.get(role);
    if (!buf) return;
    const cap = VOICES[role] ?? 8;
    const n = live.get(role) || 0;
    if (n >= cap) return;
    live.set(role, n + 1);
    lastPlayed.push(role);
    if (lastPlayed.length > 8) lastPlayed.shift();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = (GAIN[role] ?? 0.5) * gain;
    src.connect(g).connect(sfxGain);
    active.add(src);
    src.onended = () => {
      active.delete(src);
      live.set(role, (live.get(role) || 1) - 1);
    };
    src.start();
  }

  /** Stops every one-shot still sounding. A death boom is six seconds long and a
   *  restart can come inside that; without this the old run's nuclear tail rumbles
   *  over the first seconds of the new one. */
  function stopOneShots() {
    for (const src of active) { try { src.stop(); } catch (_) { /* already ended */ } }
    active.clear();
  }

  /* ---------------------------------------------------------------- music --- */
  function startMusic() {
    if (music || !ctx) return;
    music = new Audio();
    music.src = BASE + 'music.ogg';
    music.loop = true;
    music.preload = 'auto';
    music.volume = 0.62;
    try {
      // Routed through Web Audio so the toggle is a gain ramp rather than a stop
      // and start, which would throw away the position in the loop.
      const srcNode = ctx.createMediaElementSource(music);
      musicGain = ctx.createGain();
      musicGain.gain.value = 0;
      srcNode.connect(musicGain).connect(ctx.destination);
    } catch (_) {
      musicGain = null;   // element plays directly; the toggle then sets .volume
    }
  }

  function applyMusic() {
    if (!music) return;
    if (musicOn) {
      const p = music.play();
      if (p && p.catch) p.catch(() => { /* a blocked play() is not an error worth surfacing */ });
      if (musicGain) ramp(musicGain.gain, 0.62, 0.5);
      else music.volume = 0.62;
    } else {
      if (musicGain) { ramp(musicGain.gain, 0, 0.25); setTimeout(() => { if (!musicOn) music.pause(); }, 300); }
      else music.pause();
    }
  }

  function ramp(param, to, secs) {
    if (!ctx) return;
    const t = ctx.currentTime;
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(to, t + secs);
  }

  /* -------------------------------------------------------------- engine --- */
  /** The thruster bed. Looped under the ship and pulled back when it decelerates,
   *  which is most of what makes movement feel like flight rather than sliding. */
  function engineOn() {
    if (!ctx || engine) return;
    const buf = buffers.get('engine');
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(g).connect(sfxGain);
    src.start();
    engine = { src, g };
    ramp(g.gain, 0.16, 0.8);
  }
  function engineLevel(v) {
    /* A wide range, because the bed is the audible answer to the thrust key: at idle it
       is a whisper under the music and under thrust it is the loudest thing in the mix.
       The old 0.10–0.20 span was inaudible as a change. */
    if (engine && ctx) engine.g.gain.setTargetAtTime(0.05 + 0.22 * v, ctx.currentTime, 0.12);
  }
  function engineOff() {
    if (!engine) return;
    const { src, g } = engine;
    engine = null;
    ramp(g.gain, 0, 0.3);
    setTimeout(() => { try { src.stop(); } catch (_) { /* already stopped */ } }, 400);
  }

  /* The recent one-shots, oldest first. The buffers themselves are not observable,
     * so which one-shot the fatal hit played is checked through this record. */
  const lastPlayed = [];

  return {
    load, play, engineOn, engineLevel, engineOff,
    get failed() { return failed; },
    get lastPlayed() { return lastPlayed; },
    get musicOn() { return musicOn; },
    /** Toggles the music and remembers the choice — a game you keep playing should
     *  not re-ask every session. */
    toggleMusic() {
      musicOn = !musicOn;
      saveMusicOn(musicOn);
      if (started) applyMusic();
      return musicOn;
    },
    /** Called on the gesture that begins a run: loads, then honours the saved choice. */
    async begin() {
      stopOneShots();
      await load();
      if (started && musicOn) applyMusic();
    },
    /** A role's decoded length in seconds, 0 when it never loaded. The death boom is
     *  deliberately longer than every other effect; this is the only way to check that
     *  without an ear. */
    duration(role) { const b = buffers.get(role); return b ? b.duration : 0; },
    /** Whether the thruster bed is running. Observed rather than assumed: a paused run
     *  that still drones reads as a ship that is still flying. */
    get engineActive() { return !!engine; },
    /** The bed's current gain. Thrust is meant to be audible, and a number is the only
     *  way to check that without an ear. */
    get engineGain() { return engine && ctx ? engine.g.gain.value : null; },
    suspendMusic() { if (music) music.pause(); },
    resumeMusic() { if (music && musicOn) applyMusic(); },
  };
}