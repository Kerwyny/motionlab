import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = join(root, 'dist')
const cache = join(root, '.cache', 'pose_landmarker_lite.task')
const url =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'
const expected = '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a'

function verified(bytes) {
  const hash = createHash('sha256').update(bytes).digest('hex')
  if (hash !== expected)
    throw new Error('Unexpected pose model checksum. Verify the source and clear the cached model.')
  return bytes
}

async function modelBytes() {
  const local = process.env.MOTIONLAB_POSE_MODEL
  if (local) return verified(await readFile(resolve(local)))
  try {
    return verified(await readFile(cache))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  console.log('Fetching the pinned Pose Landmarker Lite model from Google…')
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) })
  if (!response.ok) throw new Error('Model download failed, HTTP ' + response.status)
  const bytes = verified(Buffer.from(await response.arrayBuffer()))
  await mkdir(dirname(cache), { recursive: true })
  await writeFile(cache, bytes)
  return bytes
}

async function copy(source, target) {
  const path = join(out, target)
  await mkdir(dirname(path), { recursive: true })
  await copyFile(join(root, source), path)
}

// Only these application and runtime assets belong on the static host.
const files = [
  'index.html',
  'style.css',
  'camera.css',
  'mark.svg',
  'app.js',
  'engine.js',
  'manual.js',
  'editor.js',
  'landmarks.js',
  'transfer.js',
  'suggest.js',
  'pose-review.js',
  'camera.js',
  'studio.js',
  'poses.js',
  'icons.js',
  'kinematics.js',
  'rig.js',
  'playback.js',
]
const model = await modelBytes()
await rm(out, { recursive: true, force: true })
for (const file of files) await copy('src/' + file, file)
await copy('node_modules/three/build/three.module.min.js', 'vendor/three.js')
const vision = 'node_modules/@mediapipe/tasks-vision/'
await copy(vision + 'vision_bundle.mjs', 'vendor/mp/vision_bundle.mjs')
for (const simd of ['', '_nosimd']) {
  for (const ext of ['js', 'wasm']) {
    const name = 'wasm/vision_wasm' + simd + '_internal.' + ext
    await copy(vision + name, 'vendor/mp/' + name)
  }
}
await writeFile(join(out, 'vendor/mp/pose.task'), model)
for (const name of [
  'LICENSE',
  'THIRD_PARTY.md',
  'licenses/lucide.txt',
  'licenses/three.txt',
  'licenses/mediapipe.txt',
  'licenses/feather.txt',
])
  await copy(name, name)
console.log('Static site built in dist/')
