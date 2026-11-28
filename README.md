# Strike Fear

A horror bowling game for the browser. The roles are reversed: **you are a giant living bowling pin, and the pins are people.**
Ten of them stand at the end of a dark alley. Their feet are stuck to the deck. When the ball comes for them, they know.

**Play:** https://mhb8898.github.io/strike-fear/

## How to play
- **Swipe up** (mouse or finger) to bowl. A faster swipe throws a faster ball.
- **Bend the end of the swipe** to hook the ball.
- **◀ ▶** or **A / D** to move along the approach. **Space** throws a straight ball.
- Ten frames with standard scoring (strikes, spares, 10th frame bonus balls).
- Play with sound on: every scream, whimper and heartbeat is synthesized live with WebAudio.

## How it is made
- **Models:** built by script in Blender (`blender/build.py`), headless:
  ```
  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P blender/build.py
  ```
  This writes `blender/*.blend` and `assets/*.glb` (human, pin bowler + spectators, ball, alley). The lane wood and the ball's marble textures are generated with numpy inside Blender.
- **Game:** plain ES modules + [three.js](https://threejs.org) from a CDN, no build step. Humans are rigid parts animated in code: they tremble, cover their faces, then throw their arms up and try to run as the ball's predicted path closes in on them.
- **Audio:** `src/audio.js` makes the screams from a saw/square/breath source through vowel formant filters with vibrato and jitter.

Run locally with any static server, e.g. `python3 -m http.server` in this folder.
