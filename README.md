# MotionLab

[简体中文](README.zh-CN.md)

Review a strength training set from a single phone video. Scrub the original footage and a rotatable 3D model together, jump to a rep, or follow a joint through the angle chart. The interface is in Simplified Chinese.

MotionLab supports squats, deadlifts, bench presses, overhead presses, pull-ups and push-ups. By default, MediaPipe estimates poses in the browser and Three.js renders the replay. No API key is required.

## Run locally

Use Node.js 22 or newer, npm and a modern browser with WebGL 2. From the project root, run

```sh
npm ci
npm start
```

Open [127.0.0.1:4173](http://127.0.0.1:4173). Set `PORT` to change the port. The first build downloads Pose Landmarker Lite from Google, verifies its SHA-256 digest and caches it. To supply the same model locally, set `MOTIONLAB_POSE_MODEL` to the path of the matching `.task` file before starting.

## Review a set

1. Choose an exercise, select a video (**选择视频**) and trim to one set. Try H.264 MP4 if your browser cannot decode the clip.
2. Optionally set the camera (**拍摄机位**). The phone's position and the direction the lens points are independent. You can also specify height, distance and aim height.
3. Select **生成 3D 回放**. Drag to rotate the model, scrub the chart or click a rep. Toggle **稳定骨架** to compare the fitted skeleton with the original pose estimates.
4. For a side-view squat or deadlift, use the landmark editor to track the clip locally. Drag the visible shoulder, hip, knee or ankle on frames that need correction. Check the same side throughout the set. For a stationary foot and camera, **固定踝点** applies the current ankle point to the full clip. Unlock it to examine foot motion.

**保存到本机** saves the video and analysis in this browser's IndexedDB. Clearing site data removes those copies.

### Optional GPT assistance

After ordinary 3D analysis of any of the six exercises, use **GPT / 手动 · 全身标点复核** to choose up to six frames. Review anatomical left/right shoulders, elbows, wrists, hips, knees and ankles; drag individual points and explicitly apply selected corrections. The API is optional; manual correction remains local. This experimental mode adjusts nearby observations and approximates changes in 3D using the original pose depth and a fitted image-plane scale. It cannot recover missing depth or guarantee improved accuracy; compare with the original replay using **恢复原始回放**. If the scale fit is unreliable, only 2D observations change. Only selected stills are sent, not the video. Returned token counts are shown when available. The existing four-point side-view and ChatGPT plugin workflows remain unchanged.

Review the selected frames before sharing them. They may include faces or bystanders.

- **ChatGPT** — Copy the selected images and prompt into ChatGPT, then paste the JSON response back into the editor. This also works on static hosts.
- **Local API integration** — Set `OPENAI_API_KEY` in the server environment before `npm start`. Optionally set `MOTIONLAB_GPT_MODEL` to a compatible vision model. When you request GPT annotation, the local server forwards the selected images to OpenAI. API charges may apply. Keep the key out of browser code and the repository.
- **Private ChatGPT plugin** — [scripts/bridge.mjs](scripts/bridge.mjs) is an optional adapter for an authenticated, owner-only Worker with private R2 storage. It is excluded from the default server. Mount it on `/api/bridge`, `/api/bridge/*` and `/mcp`, and return `{"enabled":false,"bridge":true}` from `GET /api/landmarks`. Restrict all routes to the owner. One task contains up to six stills. Its ticket expires after 15 minutes. Submission replaces the images with coordinates. The next upload sweeps expired objects in bounded batches. Configure a bucket lifecycle policy if you need guaranteed removal of abandoned batches.

Check every suggested correction against the video. GPT can misplace joints, especially when a plate or rack blocks the view.

## Interpreting the replay

A single view leaves depth ambiguous. Stabilization constrains bone lengths and may mirror the visible side. Fitted hands and bar position are illustrative. The angle chart can combine observations from both sides, while the fitted model shows one side. Angles and rep counts are estimates. Muscle colors identify anatomical regions only.

## Build and contribute

Run `npm run build` and serve only `dist/` over HTTP(S). Serve `.mjs` as JavaScript and `.wasm` as `application/wasm`. Static hosting supports local tracking and the ChatGPT copy workflow.

Run `npm test` for synthetic tests or `npm run check` for tests and a build. Include a small synthetic reproduction with bug fixes. Keep personal recordings, frame exports and credentials out of issues and pull requests.

Original code is licensed under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY.md) for dependencies and model terms.
