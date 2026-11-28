# Strike Fear

A horror bowling game for the browser. The roles are reversed: **you are a giant living bowling pin, and the pins are people.**
Ten of them stand at the end of a dark alley. Their feet are stuck to the deck. When the ball comes for them, they know.

**Play:** https://mhb8898.github.io/strike-fear/

## How to play
- Pick a ball from the rack: Old Faithful, Brother Bones (skull), The Watcher (an eyeball that slides and stares), Black Hole (pulls bodies back in), Bloodmoon (lava, chars them) or Jack (pumpkin). Each has its own weight, hook and speed.
- **Drag the lane** to aim (the glowing dots show the path), **◀ ▶** to move, **⟲ ⟳** to set the hook.
- **Hold** the button (or Space) to charge power and release. Releasing in the green zone gives a PERFECT throw.
- Keys: A/D move, Q/E aim, Z/X spin, hold Space to bowl.
- Ten frames with standard scoring.

## The people
Every person is generated with a name, an age, a job, a look and one of twelve personalities: the Screamer, the Prayer (drops to their knees and chants), the Tough Guy (fists up, then shrieks at the last second), the Giggler, the Weeper, the Fainter (passes out before the ball even arrives, which still counts), the Dodger, the Diva (sings an aria), the Denier (whistles and looks away), the Monk (hums, then breaks), the Shiverer (teeth chattering) and the Big Baby.
Hard hits break bones, bend limbs the wrong way and can take limbs off. Blood stays on the lane for the whole game. People who go down are replaced by new people in the next rack. Survivors are hauled up on ropes during the sweep and come back, more scared each time.

## Secrets
Some people say the pins in the stands are watching how you play. Some people say you shouldn't be too kind to the people at the end of the lane.

## How it is made
- **Models:** built by script in Blender (`blender/build.py`), headless:
  ```
  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P blender/build.py
  ```
  This writes `blender/*.blend` and `assets/*.glb` (human, pin bowler + spectators, ball, alley). The lane wood and the ball's marble textures are generated with numpy inside Blender.
- **Game:** plain ES modules + [three.js](https://threejs.org) from a CDN, no build step. Humans are rigid parts animated in code: they tremble, cover their faces, then throw their arms up and try to run as the ball's predicted path closes in on them.
- **Audio:** `src/audio.js` makes the screams from a saw/square/breath source through vowel formant filters with vibrato and jitter.

Run locally with any static server, e.g. `python3 -m http.server` in this folder.
