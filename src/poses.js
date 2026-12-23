export const types = {
  squat: {
    name: '深蹲',
    eng: 'Squat',
    hint: '从侧面或斜前方拍，确保髋、膝和双脚入镜。',
    axis: [23, 25, 27],
    joint: '膝',
    muscle: '股四头肌、臀肌',
  },
  deadlift: {
    name: '硬拉',
    eng: 'Deadlift',
    hint: '从侧面拍摄，起拉前留出一秒，确保肩、髋和脚都入镜。',
    axis: [11, 23, 25],
    joint: '髋',
    muscle: '臀肌、大腿后侧、背部',
  },
  bench: {
    name: '卧推',
    eng: 'Bench press',
    hint: '从斜侧面拍摄，让肩、肘和手腕避开杠铃片的遮挡。',
    axis: [11, 13, 15],
    joint: '肘',
    muscle: '胸肌、肱三头肌',
  },
  press: {
    name: '肩推',
    eng: 'Overhead press',
    hint: '从斜前方拍摄，头顶留出双手完全伸直的空间。',
    axis: [11, 13, 15],
    joint: '肘',
    muscle: '三角肌、肱三头肌',
  },
  pullup: {
    name: '引体向上',
    eng: 'Pull-up',
    hint: '尽量拍到固定的双手、肩肘和整个躯干。',
    axis: [11, 13, 15],
    joint: '肘',
    muscle: '背部、肱二头肌',
  },
  pushup: {
    name: '俯卧撑',
    eng: 'Push-up',
    hint: '手机放低，从侧面或斜侧面拍到头、手和脚。',
    axis: [11, 13, 15],
    joint: '肘',
    muscle: '胸肌、肱三头肌',
  },
}
export const lerp = (a, b, t) => a + (b - a) * t,
  clamp = (v, a, b) => Math.max(a, Math.min(v, b))
const rad = Math.PI / 180
export function interior(a, b, c) {
  const A = a.map((v, i) => v - b[i]),
    B = c.map((v, i) => v - b[i])
  return (
    Math.acos(
      clamp(
        A.reduce((r, v, i) => r + v * B[i], 0) / (Math.hypot(...A) * Math.hypot(...B) || 1),
        -1,
        1,
      ),
    ) / rad
  )
}
// Local axes: subject left, up, forward. The preview rig uses fixed thigh and shin lengths.
export function sample(ex, t) {
  let q = 0.5 - 0.5 * Math.cos(t * Math.PI * 2),
    p = Array(33),
    sn = Math.sin,
    cs = Math.cos
  const hinge = ex === 'deadlift',
    floor = ex === 'pushup',
    flat = ex === 'bench',
    hang = ex === 'pullup',
    oh = ex === 'press',
    sq = ex === 'squat'
  for (let i = 0; i <= 1; i++) {
    const s = i ? -1 : 1,
      at = (k, x, y, z) => (p[k + i] = [s * x, y, z])
    const shank = (sq ? 3 + 27 * q : hinge ? 1 + 12 * q : 1) * rad,
      fem = (sq ? 6 + 98 * q : hinge ? 4 + 47 * q : 3) * rad
    const tilt = (sq ? 4 + 33 * q : hinge ? 5 + 58 * q : 1.7) * rad
    let ky = 0.095 + 0.436 * cs(shank),
      kz = 0.436 * sn(shank)
    let hy = ky + 0.452 * cs(fem),
      hz = kz - 0.452 * sn(fem),
      sy = hy + 0.535 * cs(tilt),
      sz = hz + 0.535 * sn(tilt),
      v = 0.5
    let foot = 0.18,
      px = 0.12,
      pt = 0.205
    if (hang) {
      let u = 0.46 * q + 0.14
      ky += u
      hy += u
      sy += u
      foot = 0.115
    }
    if (flat) {
      sy = 0.61
      sz = -0.38
      hy = 0.55
      hz = 0.135
      ky = 0.525
      kz = 0.58
      foot = 0.26
    }
    if (floor) {
      sy = 0.605 - 0.365 * q
      sz = 0.6
      hy = 0.43 - 0.204 * q
      hz = 0.076
      ky = 0.27 - 0.1 * q
      kz = -0.343
      foot = 0.12
    }
    at(11, pt, sy, sz)
    at(23, px, hy, hz)
    at(25, sq ? 0.155 + 0.088 * q : flat ? 0.22 : hinge ? 0.16 : 0.124, ky, kz)
    at(
      27,
      foot,
      hang ? 0.235 + 0.46 * q : floor ? 0.175 : 0.095,
      flat ? 0.51 : floor ? -0.767 : hang ? -0.09 : 0,
    )
    const A = p[27 + i]
    at(29, foot, A[1] - (floor ? -0.018 : 0.055), A[2] - 0.07)
    at(
      31,
      foot + (sq ? 0.074 : 0.022),
      A[1] - (floor ? 0.15 : 0.063),
      A[2] + (floor ? 0.095 : 0.17),
    )
    if (sq) {
      at(13, 0.315, sy - 0.206 + 0.028 * q, sz - 0.182 - 0.028 * q)
      at(15, 0.382, sy + 0.048, sz - 0.077)
    }
    if (hinge) {
      at(13, 0.23, sy - 0.286, sz + 0.022)
      at(15, 0.259, sy - 0.575, sz + 0.03)
    }
    if (oh) {
      let a = (103 - 99 * q) * rad
      at(13, 0.212 + 0.29 * sn(a), sy + 0.29 * cs(a), sz + 0.046)
      at(15, 0.358, sy + 0.29 * cs(a) + 0.252, sz + 0.107)
    }
    if (hang) {
      const dy = 2.19 - sy,
        dx = 0.224,
        d = Math.hypot(dx, dy),
        b = Math.min(d, 0.605),
        a = (0.315 ** 2 - 0.29 ** 2 + b * b) / (2 * b),
        h = Math.sqrt(Math.max(0, 0.315 ** 2 - a * a))
      at(13, pt + (a * dx + h * dy) / d, sy + (a * dy - h * dx) / d, 0.006)
      at(15, 0.429, 2.19, 0.1)
    }
    if (flat) {
      at(13, 0.286 + 0.195 * q, sy + 0.29 - 0.308 * q, sz + 0.04 + 0.16 * q)
      at(15, 0.374, sy + 0.567 - 0.354 * q, sz + 0.005 + 0.13 * q)
    }
    if (floor) {
      at(13, 0.26 + 0.112 * q, sy - 0.277 + 0.27 * q, sz - 0.056 - 0.222 * q)
      at(15, 0.335, 0.074, 0.545)
    }
    const r = p[15 + i]
    for (let k of [17, 19, 21]) at(k, Math.abs(r[0]), r[1], r[2] + 0.06)
    let ny = sy + 0.202 * cs(tilt * 0.58),
      nz = sz + 0.202 * sn(tilt * 0.58) + 0.038
    if (flat) {
      ny = sy + 0.034
      nz = sz - 0.202
    }
    if (floor) {
      ny = sy - 0.02
      nz = sz + 0.22
    }
    at(7, 0.073, ny, nz)
    at(
      9,
      0.03,
      ny - (flat ? -0.092 : floor ? 0.085 : 0.052),
      nz + (flat ? -0.022 : floor ? 0.025 : 0.092),
    )
    p[0] = [0, ny + (flat ? 0.112 : floor ? -0.119 : 0), nz + (floor || flat ? 0 : 0.112)]
  }
  return p
}
export function fromFrame(frame, kind, rotation = null) {
  const w = frame.w || frame.lm
  const p = w.map((k) => (rotation ? rotation([k.x, -k.y, -k.z]) : [k.x, -k.y, -k.z]))
  const upper = kind === 'pullup',
    lying = kind === 'bench' || kind === 'pushup'
  const base = upper ? [15, 16] : [27, 28],
    avg = (i, j, k) => (p[i][k] + p[j][k]) / 2
  let x = avg(...base, 0),
    z = avg(...base, 2),
    y = avg(...base, 1) - (upper ? 2.19 : 0.095)
  if (lying) {
    x = avg(23, 24, 0)
    z = avg(23, 24, 2)
    y = Math.min(...[27, 28, 29, 30, 31, 32].map((i) => p[i][1])) - 0.025
  }
  return p.map((a) => [a[0] - x, a[1] - y, a[2] - z])
}
// Display-only shoe directions. Use the median signed offset from the
// subject's forward axis to keep yaw continuous across the +/-π seam.
export function squatSoles(poses, camYaw = 0) {
  const fx = -Math.sin(camYaw),
    fz = Math.cos(camYaw)
  return [0, 1].map((i) => {
    const angles = []
    for (const p of poses) {
      const heel = p?.[29 + i],
        toe = p?.[31 + i]
      if (!heel || !toe) continue
      const x = toe[0] - heel[0],
        z = toe[2] - heel[2],
        d = Math.hypot(x, z)
      if (!(d >= 0.055 && d <= 0.35)) continue
      const offset = Math.atan2(x * fz - z * fx, x * fx + z * fz)
      if (Math.abs(offset) <= Math.PI / 3) angles.push(offset)
    }
    if (!angles.length) return [fx, 0, fz]
    angles.sort((a, b) => a - b)
    const k = angles.length >> 1,
      angle = (angles[k] + angles[(angles.length - 1) >> 1]) / 2
    return [Math.sin(angle - camYaw), 0, Math.cos(angle - camYaw)]
  })
}
export function groundedPose(p, dirs) {
  if (!p || !dirs) return p
  const q = p.slice()
  for (let i = 0; i < 2; i++) {
    const [x, , z] = p[27 + i],
      [dx, , dz] = dirs[i]
    // Sole ellipsoid center is 22 mm below this line, vertical radius 33 mm.
    q[29 + i] = [x - 0.055 * dx, 0.055, z - 0.055 * dz]
    q[31 + i] = [x + 0.16 * dx, 0.055, z + 0.16 * dz]
  }
  return q
}
export function currentFrame(frames, t) {
  let lo = 0,
    hi = frames.length - 1
  while (lo < hi) {
    let m = (lo + hi) >> 1
    if (frames[m].t < t) lo = m + 1
    else hi = m
  }
  let a = frames[Math.max(lo - 1, 0)],
    b = frames[lo],
    near = Math.abs(a.t - t) < Math.abs(b.t - t) ? a : b
  if (Math.abs(near.t - t) > 0.28) return null
  if (a === b || b.t - a.t > 0.32 || !a.w || !b.w) return near
  let u = clamp((t - a.t) / (b.t - a.t), 0, 1)
  let interp = (m, n) =>
    m.map((r, i) => ({
      x: lerp(r.x, n[i].x, u),
      y: lerp(r.y, n[i].y, u),
      z: lerp(r.z, n[i].z, u),
      visibility: r.visibility,
    }))
  return {
    ...near,
    lm: interp(a.lm, b.lm),
    w: interp(a.w, b.w),
    angle: a.angle != null && b.angle != null ? lerp(a.angle, b.angle, u) : near.angle,
  }
}
