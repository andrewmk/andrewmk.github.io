# Audio sources and licences

Every file below is committed and every one of them is CC0 / public domain, so no attribution is
required — it is recorded here for the record rather than as an obligation, and so that a file can be
traced back to the pack it came from if one is ever swapped.

Nothing here was synthesised for this project. All of it was downloaded free-to-use, which is what
`audio/SOURCES.md` exists to prove.

## Sound effects — Kenney, CC0

Two packs, both by **Kenney (www.kenney.nl)**, both **CC0**:

| pack | fetched from | licence |
|---|---|---|
| Sci-Fi Sounds (70 OGG) | `https://opengameart.org/sites/default/files/sci-fi_sounds.zip` | CC0 |
| Digital SFX Set (63 MP3) | `https://opengameart.org/sites/default/files/Digital_SFX_Set.zip` | CC0 |
| UI SFX Set (51 WAV) | `https://opengameart.org/sites/default/files/UI_SFX_Set.zip` | CC0 |

Each committed file is one file from its pack, re-encoded to OGG where the source was MP3 or WAV
(`libvorbis -q:a 5`); the OGG sources are copied byte-for-byte. Durations are the source's, untrimmed.

### Which file plays for which event

`shmup/audio.js` holds the whole map in one object, and **every entry below is a guess made by name,
not by ear** — the author of this file cannot hear audio, so nothing here was chosen by listening.
Swapping a sound is a one-line change to that object plus a bump of `ASSET_V` in `audio.js` —
without the bump, a cached copy or a tab opened before the swap keeps the old bytes and the
player hears the old sound with no way to tell; the packs are full of near-identical variants
(`laserSmall` has five, `powerUp` has twelve) that would each read differently.

| file | source file | role | duration |
|---|---|---|---|
| `laser.ogg` | Sci-Fi `laserSmall_002` | player cannon | 0.34 s |
| `enemy-laser.ogg` | Sci-Fi `laserRetro_001` | enemy and turret fire | 0.24 s |
| `explosion.ogg` | Sci-Fi `explosionCrunch_001` | enemy destroyed | 1.36 s |
| `bomb.ogg` | Sci-Fi `explosionCrunch_003` | bomb detonation | 1.55 s |
| `death.ogg` | Freesound 745138, modusmogulus (see below) | player destroyed | 6.0 s (trimmed from 12.25) |
| `shield.ogg` | Sci-Fi `forceField_001` | shield hit absorbed | 0.95 s |
| `engine.ogg` | Sci-Fi `spaceEngineSmall_001` | thruster bed, looped | 5.00 s |
| `powerup.ogg` | Digital `powerUp5` | pickup collected | 0.37 s |
| `click.ogg` | UI `click2` | menu and toggle | 0.06 s |

## The death boom — Freesound, CC0

The first asset in this role was the Sci-Fi pack's `lowFrequency_explosion_000`, chosen by name like
the rest of the table. The player heard it as **the shield-hit noise** — and the measurement agrees
with the ear: the file's above-1.5 kHz energy sat at −65 dB, a pure sub-bass whoomph in the same
timbral family as the force-field hit. A name-guess cannot hear timbre; this one needed an ear.

The replacement is *"Crispy Nuclear Bomb Sound Cartoon"* by **modusmogulus**, CC0,
`https://freesound.org/people/modusmogulus/sounds/745138/`, taken from Freesound's HQ preview
(207 kbps stereo, 48 kHz — the original 32-bit WAV is behind a login). It is not trimmed-by-name
either: it was picked by measurement — RMS −3.0 dB and sub-band −3.7 dB against the old file's
−18.0 / −18.6 — and then confirmed by the player's ear in playtest.

Processing, recorded here because it is the one file in this directory that is not the source's
unmodified bytes: trimmed to **6.0 s** (the source's own envelope is silent past ~7 s; a 12-second
tail would rumble over a restarted run), a **1 s fade-out**, peak-normalised to −1 dBFS (the source
is hot at 0 dBFS and the Vorbis encode overshoots slightly). Encoded `libvorbis -q:a 5` like the
rest of the table.

The shield's crack (`forceField_003`, formerly `shield-break.ogg`) was retired with this swap and
the file removed: shield break *is* death now, so there is no separate shield-breaking event for a
crack to mark, and layered under the nuke it only muddied the boom. The death plays alone.

## Music — MintoDog, CC0

| file | track | author | licence | duration |
|---|---|---|---|---|
| `music.ogg` | Cool Highway (bpm 140) | MintoDog | CC0 | 89.1 s |

`https://opengameart.org/content/cool-highway`, fetched from
`https://opengameart.org/sites/default/files/cool_highway_bpm140.ogg` and re-encoded to OGG at
128 kbps stereo, which took it from 2.98 MB to 1.32 MB. The author describes it as *"techno music for
racing and action games … created with the image of a highway at night … loopable"*, which is the
brief this game asked for: a driving loop over water at night.

**The alternative that was downloaded and then not shipped:** *Midnight Drive* by congusbongus,
CC0, `https://opengameart.org/content/midnight-drive` (203.6 s). It was fetched alongside Cool
Highway and deleted rather than committed, because it is 3.5 MB of a track the game does not play.
It is the swap to try first if the loop is judged too insistent — same licence, same one-line change
in `audio.js`.

## What is deliberately not here

No engine roar per enemy, no voice lines, no alarm klaxon: the death sound covers
those events and a klaxon would have needed a fourth pack. The `UI_SFX_Set` pack's 36 switch sounds
were not mined further than the single click.