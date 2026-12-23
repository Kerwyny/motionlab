# Third-party components

MotionLab's MIT license covers its original code. The components below retain their own terms.

| Component | Use | Distribution |
| --- | --- | --- |
| [Three.js 0.169.0](https://www.npmjs.com/package/three/v/0.169.0) | WebGL scene and 3D math | Installed by npm and copied to the build. [MIT](licenses/three.txt) |
| [MediaPipe Tasks Vision 0.10.21](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.21) | Pose inference and WebAssembly runtime | Installed by npm and copied to the build. [Apache-2.0](licenses/mediapipe.txt) |
| [Lucide 0.468.0](https://www.npmjs.com/package/lucide-static/v/0.468.0) | Selected SVG icons with adjusted stroke width in `src/icons.js` | [ISC](licenses/lucide.txt) and [MIT for inherited Feather portions](licenses/feather.txt) |
| [Pose Landmarker Lite](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker#models) | Pose model bundle, float16 version 1 | Fetched separately at build time. Consult the upstream model information and terms before redistributing the built site. |

The model weights are not part of the source repository. The [build script](scripts/build.mjs) pins the model URL and SHA-256 digest. The app serves a local copy at runtime.
