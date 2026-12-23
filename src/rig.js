// Kinematic model for display. Estimate dimensions once per recording; never
// remeasure the avatar on a frame where a limb turns toward the camera.
import { clamp } from './poses.js'
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const norm = (v) => Math.sqrt(dot(v, v))
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const mix = (a, b, u) => add(mul(a, 1 - u), mul(b, u))
const mid = (p, i) => mix(p[i], p[i + 1], 0.5)
const unit = (v, fallback = [0, 1, 0]) => (norm(v) > 1e-6 ? mul(v, 1 / norm(v)) : fallback)
const reject = (a, b) => sub(a, mul(b, dot(a, b)))
const visibility = (f, ...ids) => Math.min(...ids.map((i) => f.lm[i]?.visibility ?? 0.6))
const percentile = (values, q = 0.5) =>
  values.slice().sort((a, b) => a - b)[Math.floor((values.length - 1) * q)]
const medianVec = (vs) => [0, 1, 2].map((i) => percentile(vs.map((v) => v[i])))
const down = [0, -1, 0],
  up = [0, 1, 0]
const zero = [0, 0, 0]
function dimensions(frames, raw) {
  const pool = {
    trunk: [],
    across: [],
    pelvis: [],
    thigh: [],
    shin: [],
    arm: [],
    fore: [],
    neck: [],
  }
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i],
      p = raw[i]
    if (visibility(f, 11, 12, 23, 24) > 0.48) {
      pool.trunk.push(norm(sub(mid(p, 11), mid(p, 23))))
      pool.across.push(norm(sub(p[11], p[12])))
      pool.pelvis.push(norm(sub(p[23], p[24])))
      pool.neck.push(norm(sub(mid(p, 7), mid(p, 11))))
    }
    for (let s = 0; s < 2; s++) {
      for (let [key, a, b] of [
        ['thigh', 23, 25],
        ['shin', 25, 27],
        ['arm', 11, 13],
        ['fore', 13, 15],
      ]) {
        if (visibility(f, a + s, b + s) < 0.55) continue
        pool[key].push(norm(sub(p[a + s], p[b + s])))
      }
    }
  }
  const len = (key, lo, def, hi, q = 0.5) =>
    clamp(pool[key].length >= 5 ? percentile(pool[key], q) : def, lo, hi)
  const trunk = len('trunk', 0.395, 0.48, 0.59)
  const rel = (k, l, d, h, q) => len(k, l * trunk, d * trunk, h * trunk, q)
  return {
    trunk,
    across: rel('across', 0.57, 0.67, 0.85, 0.62),
    pelvis: rel('pelvis', 0.34, 0.42, 0.55),
    thigh: rel('thigh', 0.7, 0.8, 0.98, 0.68),
    shin: rel('shin', 0.68, 0.78, 0.96, 0.6),
    arm: rel('arm', 0.46, 0.52, 0.69, 0.65),
    fore: rel('fore', 0.42, 0.49, 0.61, 0.65),
    neck: rel('neck', 0.27, 0.365, 0.48),
  }
}
// Solve the confidence-weighted sequence fit plus a second-difference
// penalty with a banded LDL^T factorization, one independent run per cut.
function temporal(values, weights, groups, lambda) {
  const n = values.length,
    D = weights.map((w) => Math.max(0.04, w)),
    B = Array(n).fill(0),
    C = B.slice()
  const out = values.map((v, i) => mul(v, D[i]))
  for (let i = 2; i < n; i++) {
    if (groups[i] !== groups[i - 2]) continue
    D[i - 2] += lambda
    D[i - 1] += 4 * lambda
    D[i] += lambda
    B[i - 1] -= 2 * lambda
    B[i] -= 2 * lambda
    C[i] += lambda
  }
  for (let i = 1; i < n; i++) {
    if (i > 1) {
      C[i] /= D[i - 2]
      B[i] -= C[i] * B[i - 1] * D[i - 2]
      D[i] -= C[i] * C[i] * D[i - 2]
      out[i] = sub(out[i], mul(out[i - 2], C[i]))
    }
    B[i] /= D[i - 1]
    D[i] -= B[i] * B[i] * D[i - 1]
    out[i] = sub(out[i], mul(out[i - 1], B[i]))
  }
  for (let i = n - 1; i >= 0; i--) {
    out[i] = mul(out[i], 1 / D[i])
    if (i < n - 1) out[i] = sub(out[i], mul(out[i + 1], B[i + 1]))
    if (i < n - 2) out[i] = sub(out[i], mul(out[i + 2], C[i + 2]))
  }
  return out
}
// Require ground contact evidence across a time interval. A raised leg,
// walkout or changing stance releases the anchor. All thresholds use the
// person's projected torso as the scale, independent of video resolution.
function stance(frames, poses, groups, kind, right, dim) {
  const anchors = frames.map(() => null)
  if (!['squat', 'deadlift', 'press'].includes(kind)) return anchors
  const available = frames.map((f, i) => {
    const p = poses[i],
      l = f.lm
    if (Math.abs(p[27][1] - p[28][1]) > 0.11 || Math.min(p[23][1], p[24][1]) < 0.19) return false
    if (
      Math.max(visibility(f, 27), visibility(f, 28)) < 0.4 ||
      dot(sub(p[27], p[28]), right) < 0.045
    )
      return false
    const torso = 0.5 * Math.abs(l[23].y + l[24].y - l[11].y - l[12].y)
    if (torso < 0.06) return false
    let matches = 0,
      total = 0
    for (let k = Math.max(0, i - 4); k <= Math.min(i + 4, frames.length - 1); k++) {
      if (groups[k] !== groups[i]) continue
      let moved = false,
        seen = false
      for (let j of [27, 28]) {
        if (Math.min(visibility(f, j), visibility(frames[k], j)) < 0.35) continue
        const a = l[j],
          b = frames[k].lm[j]
        seen = true
        if (Math.hypot((a.x - b.x) * 0.68, a.y - b.y) > 0.12 * torso) moved = true
      }
      total++
      if (seen && !moved) matches++
    }
    return total >= 4 && matches >= 0.68 * total
  })
  for (let i = 0; i < frames.length; ) {
    if (!available[i]) {
      i++
      continue
    }
    let end = i,
      span = []
    for (
      let j = i;
      j < frames.length && groups[j] === groups[i] && frames[j].t - frames[end].t < 0.41;
      j++
    ) {
      if (!available[j]) continue
      const delta = sub(poses[j][27], poses[j][28])
      if (span.length && norm(sub(span[0], delta)) > 0.16) break
      span.push(delta)
      end = j
    }
    if (span.length >= 7 && frames[end].t - frames[i].t >= 0.58) {
      const base = medianVec(span)
      base[1] = 0
      if (norm(base) > 0.25 * dim.pelvis && norm(base) < 3.5 * dim.pelvis) {
        for (let j = i; j <= end; j++) {
          const blend = Math.min(
            1,
            (frames[j].t - frames[i].t + 0.1) / 0.36,
            (frames[end].t - frames[j].t + 0.1) / 0.36,
          )
          anchors[j] = { base, blend }
        }
      }
    }
    i = end + 1
  }
  return anchors
}
// Two-link inverse kinematics. The measured bend plane selects a point
// on the intersection of the two joint spheres. A prior is used at full
// extension where that plane is poorly determined.
function hinge(a, b, first, last, bend, fallback) {
  let step = sub(b, a),
    axis = unit(step),
    len = clamp(norm(step), Math.abs(first - last) + 0.00001, first + last - 0.00001)
  const d = (len * len + first * first - last * last) / (2 * len)
  const pole = reject(bend, axis),
    prior = unit(reject(fallback, axis), [0, 0, 1])
  const lateral = unit(mix(prior, unit(pole, prior), clamp(norm(pole) / 0.09, 0, 1)), prior)
  return add(add(a, mul(axis, d)), mul(lateral, Math.sqrt(Math.max(0, first * first - d * d))))
}
export function rig(frames, raw, targets, groups, kind, yaw) {
  const dim = dimensions(frames, raw),
    axis = [Math.cos(yaw), 0, Math.sin(yaw)],
    front = cross(axis, up)
  const anchored = stance(frames, targets, groups, kind, axis, dim)
  const step = percentile(frames.slice(1).map((f, i) => f.t - frames[i].t)) || 0.1
  const dtScale = clamp((0.1 / step) ** 4, 0.24, 8)
  const track = (fn, ids, strength) =>
    temporal(
      targets.map(fn),
      frames.map((f) => visibility(f, ...ids) ** 1.5),
      groups,
      strength * dtScale,
    )
  const vertical = ['squat', 'deadlift', 'press'].includes(kind)
  const lateral = track(
    (p, i) => {
      let direction = unit(add(sub(p[11], p[12]), sub(p[23], p[24])), axis)
      if (!vertical) return direction
      // A profile view can collapse the projected torso width. In this case
      // use both the far knee and elbow to assess self-occlusion. The detector
      // may report high confidence for both shoulders even under a weight plate.
      const f = frames[i]
      const far = visibility(f, 13, 14, 25, 26)
      const trust = 0.22 + 0.78 * clamp((far - 0.08) / 0.65, 0, 1)
      return unit(mix(axis, direction, trust), axis)
    },
    [11, 12, 23, 24],
    3.2,
  )
  const spine = track((p) => unit(sub(mid(p, 11), mid(p, 23))), [11, 12, 23, 24], 0.82)
  const neck = track((p) => unit(sub(mid(p, 7), mid(p, 11))), [7, 8, 11, 12], 1.4)
  const gaze = track((p) => unit(sub(p[0], mid(p, 7)), front), [0, 7, 8], 1.85)
  const leg = [0, 1].map((s) => ({
    upper: track((p) => unit(sub(p[23 + s], p[25 + s])), [23 + s, 25 + s], 0.26),
    lower: track((p) => unit(sub(p[25 + s], p[27 + s])), [25 + s, 27 + s], 0.34),
    bend: track(
      (p) => sub(p[25 + s], mix(p[23 + s], p[27 + s], 0.5)),
      [23 + s, 25 + s, 27 + s],
      1.7,
    ),
  }))
  const arm = [0, 1].map((s) => ({
    upper: track((p) => unit(sub(p[13 + s], p[11 + s])), [11 + s, 13 + s], 0.36),
    lower: track((p) => unit(sub(p[15 + s], p[13 + s])), [13 + s, 15 + s], 0.37),
  }))
  const poses = targets.map((p, i) => {
    const f = frames[i],
      q = p.slice(),
      plant = anchored[i],
      u = unit(spine[i])
    let r = unit(lateral[i], axis)
    r = unit(reject(r, u), axis)
    const fw = unit(cross(r, u), front)
    let pelvis = mid(p, 23)
    const hipDelta = mul(unit([r[0], vertical ? 0.32 * r[1] : r[1], r[2]], axis), dim.pelvis * 0.5)
    const H = [hipDelta, mul(hipDelta, -1)],
      A = [p[27], p[28]]
    if (vertical) {
      let goal = zero,
        total = 0
      for (let s = 0; s < 2; s++) {
        if (plant)
          A[s] = mix(A[s], add([0, 0.095, 0], mul(plant.base, s ? -0.5 : 0.5)), plant.blend)
        const confidence = visibility(f, 23 + s, 25 + s, 27 + s)
        const weight = 0.035 + confidence ** 2
        let estimate = add(
          A[s],
          add(mul(unit(leg[s].lower[i]), dim.shin), mul(unit(leg[s].upper[i]), dim.thigh)),
        )
        goal = add(goal, mul(sub(estimate, H[s]), weight))
        total += weight
      }
      pelvis = mix(pelvis, mul(goal, 1 / total), 0.68)
      // Project the common pelvis into the intersection of both reach sets.
      // This leaves the legs free to bend differently and never pins the bar.
      for (let pass = 0; pass < 4; pass++)
        for (let s = 0; s < 2; s++) {
          const end = sub(add(pelvis, H[s]), A[s]),
            length = norm(end)
          const reach = clamp(
            length,
            Math.abs(dim.thigh - dim.shin) + 0.002,
            dim.thigh + dim.shin - 0.002,
          )
          if (length !== reach) pelvis = add(pelvis, mul(unit(end), reach - length))
        }
    }
    const shoulders = add(pelvis, mul(u, dim.trunk))
    for (let s = 0; s < 2; s++) {
      const sign = s ? -1 : 1
      q[23 + s] = add(pelvis, H[s])
      q[11 + s] = add(shoulders, mul(r, sign * dim.across * 0.5))
      q[13 + s] = add(q[11 + s], mul(unit(arm[s].upper[i], down), dim.arm))
      q[15 + s] = add(q[13 + s], mul(unit(arm[s].lower[i], down), dim.fore))
      if (vertical) {
        q[27 + s] = A[s]
        q[25 + s] = hinge(
          A[s],
          q[23 + s],
          dim.shin,
          dim.thigh,
          leg[s].bend[i],
          add(front, mul(axis, sign * 0.2)),
        )
      } else {
        q[25 + s] = sub(q[23 + s], mul(unit(leg[s].upper[i]), dim.thigh))
        q[27 + s] = sub(q[25 + s], mul(unit(leg[s].lower[i]), dim.shin))
      }
      for (let j of [29, 31]) q[j + s] = add(q[27 + s], sub(p[j + s], p[27 + s]))
    }
    const skull = add(shoulders, mul(unit(neck[i], u), dim.neck))
    q[7] = add(skull, mul(r, 0.072))
    q[8] = sub(skull, mul(r, 0.072))
    q[0] = add(skull, mul(unit(gaze[i], fw), 0.11))
    if (kind === 'pullup') {
      const offset = sub([0, 2.19, 0], mid(q, 15))
      return q.map((v) => add(v, offset))
    }
    return q
  })
  return { poses, dim, anchored }
}
// Attach the hands to one shared line behind the shoulders. Return new
// points so switching views cannot change the underlying observations.
export function backRack(p, amount, grip, dim) {
  if (!(amount > 0)) return p
  const r = unit(sub(p[11], p[12])),
    center = mid(p, 11)
  const front = unit(cross(r, up), [0, 0, 1]),
    out = p.slice()
  const barCenter = add(center, add(mul(front, -0.076), mul(up, 0.039)))
  for (let i = 0; i < 2; i++) {
    const sign = i ? -1 : 1,
      w = add(barCenter, mul(r, sign * grip)),
      elbow = hinge(p[11 + i], w, dim.arm, dim.fore, add(down, mul(front, -0.42)), down)
    out[15 + i] = mix(p[15 + i], w, amount)
    out[13 + i] = mix(p[13 + i], elbow, amount)
  }
  return out
}

// A near-profile recording cannot resolve the far leg reliably. In this
// explicit illustration mode solve in the sagittal plane of the more visible
// side. Do not report the illustrated far side as a new measurement.
export function profileFit(frames, targets, groups, poses, dim, yaw, aspect) {
  const indices = frames
    .map((_, i) => i)
    .filter((i) => frames[i].quality > 0.42 && frames[i].angle != null)
  if (indices.length < 10 || indices.filter((i) => frames[i].angle < 126).length < 3) return null
  const med = (fn) => percentile(indices.map((i) => fn(frames[i])))
  const horizontal = med(
    (f) =>
      Math.abs(f.w[11].x - f.w[12].x) /
      Math.max(0.05, Math.hypot(f.w[11].x - f.w[12].x, f.w[11].z - f.w[12].z)),
  )
  const width = med(
    (f) =>
      (Math.abs(f.lm[11].x - f.lm[12].x) * aspect) /
      Math.max(0.055, Math.abs(f.lm[11].y - f.lm[23].y)),
  )
  const clear = [0, 1].map((s) => med((f) => visibility(f, 25 + s, 27 + s)))
  if (horizontal > 0.45 || width > 0.295 || Math.min(...clear) > 0.54 || Math.max(...clear) < 0.5)
    return null
  const side = clear[0] > clear[1] ? 0 : 1
  const sign = med((f) => f.w[12].z - f.w[11].z) > 0 ? -1 : 1
  const axis = [Math.cos(yaw), 0, Math.sin(yaw)],
    forward = cross(axis, up)
  const proj = (v) => unit([0, v[1], dot(v, forward)])
  const project = (v, angle = 0) =>
    add(
      mul(up, v[1] * Math.cos(angle) - v[2] * Math.sin(angle)),
      mul(forward, v[1] * Math.sin(angle) + v[2] * Math.cos(angle)),
    )
  const dt = percentile(frames.slice(1).map((f, i) => f.t - frames[i].t)) || 0.1
  const timeScale = clamp((0.1 / dt) ** 4, 0.24, 8)
  function direction(a, b, weight) {
    const input = [],
      conf = []
    for (let i = 0; i < frames.length; i++) {
      const l = frames[i].lm,
        A = l[a],
        B = l[b]
      const d = [0, B.y - A.y, sign * (A.x - B.x) * aspect],
        p = targets[i]
      const seen = visibility(frames[i], a, b)
      const torso = Math.max(0.055, Math.abs(l[11 + side].y - l[23 + side].y))
      const trust = clamp(norm(d) / torso / 0.58, 0.05, 1) * seen
      const world = proj(sub(p[a], p[b]))
      input.push(unit(mix(world, unit(d, world), 0.55 * trust)))
      conf.push(trust * trust)
    }
    return temporal(input, conf, groups, weight * timeScale).map((v) => unit(v))
  }
  const shin = direction(25 + side, 27 + side, 1.05),
    femur = direction(23 + side, 25 + side, 0.84),
    torso = direction(11 + side, 23 + side, 1.5)
  const top = indices.filter((i) => frames[i].angle >= 154 && frames[i].quality > 0.55)
  let bias = 0
  if (top.length >= 7) {
    const lean = top.map((i) => {
      const v = add(add(mul(shin[i], dim.shin), mul(femur[i], dim.thigh)), mul(torso[i], dim.trunk))
      return Math.atan2(v[2], v[1])
    })
    const ref = percentile(lean)
    if (
      Math.abs(ref) > 0.04 &&
      Math.abs(ref) < 0.26 &&
      percentile(lean.map((a) => Math.abs(a - ref))) < 0.062
    )
      bias = clamp(-ref, -0.16, 0.16)
  }
  // The unobserved stance width is only for the illustration.
  const widthFit = clamp(
    percentile(
      indices.map((i) => norm(sub(targets[i][27], targets[i][28]))),
      0.7,
    ),
    dim.pelvis * 1.12,
    dim.pelvis * 1.85,
  )
  const legOffset = (widthFit - dim.pelvis) * 0.25
  const make = (angle) =>
    poses.map((p, i) => {
      const q = p.slice(),
        ankle = [0, 0.095, 0]
      const knee = add(
        ankle,
        mul(project(shin[i], angle), Math.sqrt(dim.shin ** 2 - legOffset ** 2)),
      )
      const hip = add(
        knee,
        mul(project(femur[i], angle), Math.sqrt(dim.thigh ** 2 - legOffset ** 2)),
      )
      const shoulder = add(hip, mul(project(torso[i], angle), dim.trunk))
      for (let s = 0; s < 2; s++) {
        const dir = s ? -1 : 1
        q[27 + s] = add(ankle, mul(axis, dir * widthFit * 0.5))
        q[25 + s] = add(knee, mul(axis, dir * (dim.pelvis + widthFit) * 0.25))
        q[23 + s] = add(hip, mul(axis, dir * dim.pelvis * 0.5))
        q[11 + s] = add(shoulder, mul(axis, dir * dim.across * 0.5))
        for (let j of [13, 15]) {
          const v = sub(p[j + side], p[11 + side])
          q[j + s] = add(q[11 + s], add(mul(axis, dir * Math.abs(dot(v, axis))), reject(v, axis)))
        }
        for (let j of [29, 31]) q[j + s] = add(q[27 + s], sub(p[j + s], p[27 + s]))
      }
      const skull = add(shoulder, mul(project(proj(sub(mid(p, 7), mid(p, 11))), angle), dim.neck))
      q[7] = add(skull, mul(axis, 0.072))
      q[8] = sub(skull, mul(axis, 0.072))
      q[0] = add(skull, mul(project(proj(sub(p[0], mid(p, 7))), angle), 0.11))
      return q
    })
  const neutral = make(0)
  return {
    side,
    bias: (bias * 180) / Math.PI,
    stable: neutral,
    corrected: bias ? make(bias) : neutral,
  }
}
