/**
 * Side-view manual reconstruction. Mark the SAME visible shoulder, hip, knee,
 * ankle on each frame. Image measurements define the sagittal plane. An
 * oblique view stays foreshortened. Symmetry, depth, limb scale, hands, head
 * and feet are visual priors, never independent observations.
 *
 * Returns [{t, lm, w}], 10 Hz from first to last time plus the exact end.
 * lm uses media-pipe normalized image coordinates (depth in image widths).
 * w is centered at the hip midpoint, meters, +x right, +y down, +z away.
 * mode can be 'squat', 'deadlift' or 'free' (changes arm illustration only).
 */
export function manualSamples(keys, aspect, mode = 'squat') {
  if (!(Number.isFinite(aspect) && aspect > 0) || !Array.isArray(keys)) return []
  const tau = Math.PI * 2
  const unwrap = (x, base = 0) => x - tau * Math.round((x - base) / tau)
  const rows = []
  for (const key of keys) {
    if (
      !key ||
      !Number.isFinite(key.t) ||
      !Array.isArray(key.points) ||
      key.points.length !== 4 ||
      !key.points.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    )
      continue
    // Isotropic coordinates, measured in units of image height.
    const pts = key.points.map(([x, y]) => [x * aspect, y])
    const len = [],
      a = []
    for (let j = 0; j < 3; j++) {
      const x = pts[j + 1][0] - pts[j][0],
        y = pts[j + 1][1] - pts[j][1]
      len.push(Math.hypot(x, y))
      a.push(Math.atan2(x, y))
    }
    if (len.some((x) => x < 1e-5)) continue
    if (rows.length && key.t < rows.at(-1).t) continue
    if (rows.length && key.t - rows.at(-1).t < 1e-7) rows.pop()
    const prev = rows.at(-1)?.v
    // Preserve knee/hip angles under interpolation instead of shortening
    // links between widely separated key poses.
    const v = [
      ...pts[3],
      ...len,
      unwrap(a[2], prev?.[5]),
      unwrap(a[1] - a[2], prev?.[6]),
      unwrap(a[1] - a[0], prev?.[7]),
    ]
    rows.push({ t: key.t, v })
  }
  if (!rows.length) return []

  const median = (a) => {
    a.sort((x, y) => x - y)
    return 0.5 * (a[(a.length - 1) >> 1] + a[a.length >> 1])
  }
  const lengths = [2, 3, 4].map((j) => median(rows.map((r) => r.v[j])))
  // Estimate only a nominal scale. Keep bone lengths fixed throughout the set.
  const unit = 1.4 / (lengths[0] + lengths[1] + lengths[2])
  const meters = lengths.map((n) => n * unit)
  // Positive flexion in these coordinates means facing image right.
  let vote = 0
  for (const { v } of rows) {
    const k = unwrap(v[6]),
      h = unwrap(v[7])
    vote += k * Math.abs(k) + 0.4 * h * Math.abs(h)
  }
  const face = vote < 0 ? -1 : 1
  // Shape-preserving cubic Hermite. Zero derivatives at reversals prevent
  // invented extra depth. Start/end derivatives use one-sided secants.
  const slope = (a, b, j) => (b.v[j] - a.v[j]) / (b.t - a.t)
  const deriv = rows.map((b, i) =>
    b.v.map((_, j) => {
      const a = rows[i - 1],
        c = rows[i + 1]
      if (!a) return c ? slope(b, c, j) : 0
      if (!c) return slope(a, b, j)
      const l = slope(a, b, j),
        r = slope(b, c, j)
      if (l * r <= 0) return 0
      const p = 2 * (c.t - b.t) + (b.t - a.t),
        q = c.t - b.t + 2 * (b.t - a.t)
      return (p + q) / (p / l + q / r)
    }),
  )
  let cursor = 0
  function pose(t) {
    while (cursor + 1 < rows.length && t >= rows[cursor + 1].t) cursor++
    const i = cursor,
      a = rows[i],
      b = rows[i + 1]
    if (!b) return a.v
    const dt = b.t - a.t,
      s = (t - a.t) / dt,
      r = 1 - s
    return a.v.map(
      (y, j) =>
        y * r * r * (1 + 2 * s) +
        b.v[j] * s * s * (1 + 2 * r) +
        dt * s * r * (r * deriv[i][j] - s * deriv[i + 1][j]),
    )
  }

  function sample(t) {
    const v = pose(t),
      shank = v[5],
      thigh = shank + v[6],
      torso = thigh - v[7]
    const dirs = [torso, thigh, shank].map((a) => [Math.sin(a), Math.cos(a)])
    const move = ([x, y], [dx, dy], n) => [x + n * dx, y + n * dy]
    const image = [null, null, null, [v[0], v[1]]],
      world = [null, [0, 0]]
    for (let j = 2; j >= 0; j--) image[j] = move(image[j + 1], dirs[j], -v[j + 2])
    world[0] = move(world[1], dirs[0], -meters[0])
    world[2] = move(world[1], dirs[1], meters[1])
    world[3] = move(world[2], dirs[2], meters[2])
    const lm = Array(33),
      w = Array(33)
    // Offsets and nominal bilateral separation are given in meters.
    function put(idx, base, dx, dy, z, visibility = 0.1) {
      const [u, vv] = image[base],
        [x, y] = world[base]
      lm[idx] = {
        x: (u + dx / unit) / aspect,
        y: vv + dy / unit,
        z: z / (unit * aspect),
        visibility,
      }
      w[idx] = { x: x + dx, y: y + dy, z, visibility }
    }
    const headX = -dirs[0][0] * 0.115 + face * 0.016,
      headY = -dirs[0][1] * 0.115 - 0.088
    put(0, 0, headX + face * 0.1, headY + 0.008, 0)
    for (let side = 0; side <= 1; side++) {
      // MP left even offset from odd shoulder/hip indices. A right-facing
      // lifter shows their anatomical right side to the camera.
      const sign = face * (side === 0 ? 1 : -1)
      const vis = sign < 0 ? 0.95 : 0.2
      put(11 + side, 0, 0, 0, sign * 0.19, vis)
      put(23 + side, 1, 0, 0, sign * 0.125, vis)
      put(25 + side, 2, 0, 0, sign * 0.125, vis)
      put(27 + side, 3, 0, 0, sign * 0.125, vis)
      put(29 + side, 3, -face * 0.055, 0.07, sign * 0.125)
      put(31 + side, 3, face * 0.185, 0.07, sign * 0.165)
      for (let j = 0; j < 3; j++)
        put(1 + side * 3 + j, 0, headX + 0.075 * face, headY - 0.018, sign * (0.022 + 0.011 * j))
      put(7 + side, 0, headX - 0.012 * face, headY, sign * 0.076)
      put(9 + side, 0, headX + 0.078 * face, headY + 0.044, sign * 0.024)
      const squat = mode === 'squat',
        pull = mode === 'deadlift'
      const wristX = face * (squat ? -0.055 : pull ? -0.025 : 0.09),
        wristY = squat ? -0.03 : 0.555
      const handZ = sign * (squat ? 0.335 : 0.235)
      put(
        13 + side,
        0,
        face * (squat ? -0.147 : pull ? -0.015 : -0.02),
        squat ? 0.218 : 0.28,
        sign * (squat ? 0.29 : 0.22),
      )
      put(15 + side, 0, wristX, wristY, handZ)
      for (let j = 0; j < 3; j++)
        put(
          17 + 2 * j + side,
          0,
          wristX + face * (0.01 + 0.02 * j),
          wristY + (squat ? -0.04 : 0.07),
          handZ,
        )
    }
    return { t, lm, w }
  }
  const first = rows[0].t,
    last = rows.at(-1).t,
    out = []
  // Keep the exact time of edits made between detector samples.
  const times = []
  for (let j = 0; first + j / 10 < last - 1e-8; j++) times.push(first + j / 10)
  for (const k of keys)
    if (['manual', 'gpt'].includes(k?.source) && k.t > first && k.t < last - 1e-8) times.push(k.t)
  for (const t of times.sort((a, b) => a - b))
    if (!out.length || t - out.at(-1).t > 1e-7) out.push(sample(t))
  out.push(sample(last))
  return out
}
