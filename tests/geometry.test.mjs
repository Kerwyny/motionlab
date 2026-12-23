import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calibratedRotation,
  heading,
  initialCamera,
  offsetAngle,
  projection,
  shotGeometry,
} from '../src/camera.js'
import { analyze } from '../src/kinematics.js'
import { fromFrame, sample } from '../src/poses.js'

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≉ ${expected}`)
}

// Generate landmarks in detector coordinates from the procedural demo.
// One 2-second squat sampled at 10 Hz reaches its deepest point at 1 s.
function squatClip(cycles = 1, holdFrames = 0) {
  return Array.from({ length: 20 * cycles + holdFrames + 1 }, (_, i) => {
    const phase = (i - Math.min(holdFrames, Math.max(0, i - 10))) / 20
    const w = sample('squat', phase).map(([x, y, z]) => ({
      x,
      y: -y,
      z: -z,
      visibility: 1,
    }))
    const lm = w.map(({ x, y }) => ({ x: 0.5 + x / 2, y: 1 + y / 2, visibility: 1 }))
    return { t: i / 10, w, lm, aspect: 1 }
  })
}

test('a fixed optical heading can miss the center without moving the phone', () => {
  const camera = { ...initialCamera('squat'), az: 330, distance: 2 }
  const centered = shotGeometry(camera)
  assert.equal(heading(camera), 150)
  close(centered.aim[0], 0)
  close(centered.aim[2], 0)

  const fixed = { ...camera, heading: 180 }
  const { pos, aim } = shotGeometry(fixed)
  assert.deepEqual(pos, centered.pos)
  assert.equal(offsetAngle(fixed), 30)
  close(aim[0], 1)
  close(aim[2], pos[2] - 2)
  assert.equal(offsetAngle({ ...fixed, az: 30 }), -30)
  assert.equal(offsetAngle({ az: 170, heading: 0 }), 10)
})

test('off-axis framing covers the clip and warns when facing away', () => {
  const poses = squatClip().map((frame) => fromFrame(frame, 'squat'))
  const camera = { ...initialCamera('squat'), az: 330, heading: 180 }
  const { pos, fovScale } = projection(camera, poses, 'squat', false)
  // The level, south-facing lens looks down the negative Z axis.
  for (const pose of poses) {
    for (const i of [0, 11, 12, 23, 24, 25, 26, 27, 28]) {
      const [x, y, z] = pose[i]
      const depth = pos[2] - z
      assert.ok(depth > 0)
      assert.ok(Math.abs(x - pos[0]) / depth <= fovScale.x)
      assert.ok(Math.abs(y - pos[1]) / depth <= fovScale.y)
    }
  }
  const away = projection({ ...camera, heading: 0 }, poses, 'squat', false)
  assert.equal(away.fovScale, null)
  assert.ok(away.warning)
})

test('varying camera pitch leaves the entire calibrated squat unchanged', () => {
  const clip = squatClip()
  const low = { ...initialCamera('squat'), az: 45, height: 20 }
  const high = { ...low, height: 160 }
  assert.ok(shotGeometry(low).elev < 0)
  assert.ok(shotGeometry(high).elev > 0)
  const a = calibratedRotation(low, clip)
  const b = calibratedRotation(high, clip)
  close(a([0, 1, 0])[1], 1)
  for (const frame of clip) {
    assert.deepEqual(fromFrame(frame, 'squat', a), fromFrame(frame, 'squat', b))
  }
})

test('two complete squats have separate, correctly timed peaks', () => {
  const { reps, frames } = analyze(squatClip(2), 'squat')
  assert.equal(reps.length, 2)
  assert.ok(reps[0].end <= reps[1].start)
  for (const [i, rep] of reps.entries()) {
    close(rep.peak, 1 + i * 2, 0.11)
    assert.ok(rep.start < rep.peak && rep.peak < rep.end)
    const bottom = frames.find((frame) => frame.t === rep.peak)
    assert.equal(bottom.source, 'world')
    assert.ok(bottom.angle < 65)
  }
})

test('a two-second hold at the bottom counts once, centered on the hold', () => {
  const { reps } = analyze(squatClip(1, 20), 'squat')
  assert.equal(reps.length, 1)
  close(reps[0].peak, 2, 0.11)
})

test('a long detection gap does not stitch two partial movements into a rep', () => {
  const interrupted = squatClip().filter(({ t }) => t < 0.8 || t > 1.2)
  const { frames, reps } = analyze(interrupted, 'squat')
  assert.equal(frames.length, interrupted.length)
  assert.equal(reps.length, 0)
})
