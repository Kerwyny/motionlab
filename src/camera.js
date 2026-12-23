// The subject's local axes are left, up, forward. Azimuth increases toward
// the subject's right. A phone above the target has positive elevation.
export const degrees = Math.PI / 180
export const wrap = (a) => ((a % 360) + 360) % 360
export const directions = [
  '正前方',
  '右前方',
  '右侧',
  '右后方',
  '正后方',
  '左后方',
  '左侧',
  '左前方',
]
export const direction = (a) => {
  const n = wrap(a),
    q = Math.round(n / 90)
  return Math.abs(n - 90 * q) <= 4
    ? directions[(q * 2) % 8]
    : directions[2 * Math.floor(n / 90) + 1]
}
// Heading, unlike azimuth, points out from the lens. In the plan view
// "north" is the athlete's forward direction. Null follows the athlete.
export const heading = (c) => wrap(c.heading ?? c.az + 180)
export const offsetAngle = (c) => wrap(heading(c) - c.az) - 180
const compass = (a) => {
  const n = wrap(a),
    names = ['北', '东', '南', '西']
  if (n % 90 === 0) return names[n / 90]
  return (
    (n < 90 ? '北偏东' : n < 180 ? '南偏东' : n < 270 ? '南偏西' : '北偏西') +
    ' ' +
    Math.min(n, Math.abs(n - 180), 360 - n) +
    '°'
  )
}
export function shotGeometry(c) {
  const { yaw, elev } = angles(c),
    h = heading(c) * degrees,
    r = c.distance
  const pos = [-Math.sin(yaw) * r, c.height / 100, Math.cos(yaw) * r]
  const aim = [pos[0] - Math.sin(h) * r, c.target / 100, pos[2] + Math.cos(h) * r]
  return { pos, aim, opticalYaw: h - Math.PI, elev }
}
export function initialCamera(kind) {
  const target = { bench: 55, pushup: 35, press: 110, pullup: 110 }[kind] ?? 95
  return { az: 0, height: target, distance: 2.5, target }
}
export function angles(c) {
  if (!c) return { yaw: 0, elev: 0 }
  return { yaw: wrap(c.az) * degrees, elev: Math.atan2(c.height - c.target, c.distance * 100) }
}
export function toSubject({ yaw, elev }) {
  const ca = Math.cos(yaw),
    sa = Math.sin(yaw),
    ce = Math.cos(elev),
    se = Math.sin(elev)
  return ([x, y, z]) => {
    const d = ce * z - se * y
    return [ca * x - sa * d, ce * y + se * z, sa * x + ca * d]
  }
}
export function caption(c) {
  return c
    ? direction(c.az) +
        ' ' +
        wrap(c.az) +
        '°' +
        (c.heading == null ? '' : ' · 朝向 ' + heading(c) + '°') +
        ' · 高 ' +
        c.height +
        ' cm'
    : '自动'
}
export function tilt(c) {
  const e = angles(c).elev / degrees
  return Math.abs(e) < 0.05 ? '平拍 0°' : (e < 0 ? '仰拍 ' : '俯拍 ') + Math.abs(e).toFixed(1) + '°'
}
export function picker() {
  const $ = (id) => document.getElementById(id)
  const box = $('cameraDialog'),
    dial = $('dial'),
    pointer = $('pin'),
    form = $('cameraForm')
  let data,
    apply,
    active = null,
    turning = false
  const labels = ['正前', '右前', '右侧', '右后', '正后', '左后', '左侧', '左前']
  const presets = []
  const step = (a, r) => [150 + r * Math.sin(a * degrees), 150 - r * Math.cos(a * degrees)]
  $('tickRing').innerHTML = Array.from(
    { length: 72 },
    (_, i) =>
      '<line x1="' +
      step(i * 5, 94)[0] +
      '" y1="' +
      step(i * 5, 94)[1] +
      '" x2="' +
      step(i * 5, i % 9 ? (i % 3 ? 98 : 101) : 106)[0] +
      '" y2="' +
      step(i * 5, i % 9 ? (i % 3 ? 98 : 101) : 106)[1] +
      '" stroke="' +
      (i % 9 ? '#67747a' : '#aab5bb') +
      '" />',
  ).join('')
  labels.forEach((name, i) => {
    const b = document.createElement('button'),
      a = i * 45
    b.type = 'button'
    b.className = 'direction'
    b.textContent = name
    b.setAttribute('aria-label', directions[i] + ' ' + a + '°')
    const pos = step(a, 129)
    b.style.left = pos[0] / 3 + '%'
    b.style.top = pos[1] / 3 + '%'
    b.onclick = () => {
      data.az = a
      draw()
    }
    $('dialWrap').append(b)
    presets.push(b)
  })
  const limits = {
    az: [0, 360],
    heading: [0, 360],
    height: [0, 350],
    distance: [0.5, 15],
    target: [0, 300],
  }
  function draw(skip = '') {
    const a = wrap(data.az),
      h = heading(data),
      delta = offsetAngle(data),
      auto = data.heading == null
    pointer.setAttribute('transform', 'rotate(' + a + ' 150 150)')
    $('optics').setAttribute('transform', 'rotate(' + delta + ' 150 56)')
    $('cameraIcon').setAttribute('transform', 'rotate(' + delta + ' 150 56)')
    $('aimAuto').setAttribute('aria-pressed', String(auto))
    $('headingText').textContent = compass(h)
    $('headingRange').setAttribute('aria-valuetext', compass(h) + ' ' + h + ' 度')
    const warning = Math.abs(delta) > 75
    $('guideRay').style.visibility = delta ? 'visible' : 'hidden'
    $('dialWrap').classList.toggle('outside', warning)
    $('aimStatus').classList.toggle('warning', warning)
    $('aimStatus').textContent = warning
      ? '镜头偏离人物过远，回放将改用居中视角。'
      : !delta
        ? auto
          ? '镜头随手机位置自动对准人物'
          : '镜头朝向固定，人物位于画面中央'
        : '固定朝向 · 人物在画面' +
          (delta > 0 ? '左' : '右') +
          '侧，水平偏角 ' +
          Math.abs(delta) +
          '°'
    document
      .querySelectorAll('[data-bearing]')
      .forEach((b) => b.classList.toggle('picked', !auto && +b.dataset.bearing === h))
    dial.setAttribute('aria-valuenow', a)
    dial.setAttribute('aria-valuetext', direction(a) + ' ' + a + ' 度')
    // If the lens faces outward, leave room for the arrow between labels.
    const [cx, cy] = step(a, 94),
      [tx, ty] = step(h, 39)
    presets.forEach((b, i) => {
      const angle = i * 45,
        [x, y] = step(angle, 129)
      let dx = 0,
        dy = 0
      if (warning && Math.hypot(cx + tx - 150 - x, cy + ty - 150 - y) < 36) {
        const shift = wrap(Math.atan2(cx + tx - 300, 300 - cy - ty) / degrees - angle + 180) - 180
        const [mx, my] = step(angle + (shift > 0 ? -17 : 17), 129)
        dx = mx - x
        dy = my - y
      }
      b.style.left = (x + dx) / 3 + '%'
      b.style.top = (y + dy) / 3 + '%'
      b.classList.toggle('current', a === angle)
    })
    $('azText').textContent = direction(a)
    for (let key of Object.keys(limits)) {
      const value = key === 'heading' ? h : data[key]
      if (skip !== key) $(key + 'Num').value = value
      const range = $(key + 'Range')
      if (range) {
        range.value = value
        range.style.setProperty(
          '--fill',
          (100 * (range.value - range.min)) / (range.max - range.min) + '%',
        )
      }
    }
    document
      .querySelectorAll('[data-height]')
      .forEach((b) => b.classList.toggle('picked', +b.dataset.height === data.height))
    $('tiltText').textContent = tilt(data)
    const profileHeight = Math.max(182, data.height + 12, data.target + 12),
      s = Math.min(84 / profileHeight, 211 / (100 * data.distance)),
      y = 98 - data.height * s,
      yt = 98 - data.target * s,
      x = 25 + data.distance * 100 * s
    const b = Math.min(13, Math.max(3, (x - 25) * 0.055))
    $('sight').setAttribute('d', 'M 25 ' + y + ' L ' + x + ' ' + yt)
    $('lensPath').setAttribute(
      'd',
      'M 25 ' + y + ' L ' + x + ' ' + (yt - b) + ' L ' + x + ' ' + (yt + b) + ' Z',
    )
    $('post').setAttribute('d', 'M 25 ' + y + ' V 98')
    $('lens').setAttribute(
      'transform',
      'translate(25 ' + y + ') rotate(' + Math.atan2(yt - y, x - 25) / degrees + ')',
    )
    $('targetMark').setAttribute('cx', x)
    $('targetMark').setAttribute('cy', yt)
    $('person').setAttribute('transform', 'translate(' + x + ' 98) scale(' + s + ')')
  }
  function at(e) {
    const rect = dial.getBoundingClientRect(),
      [cx, cy] = turning ? step(data.az, 94) : [150, 150]
    const x = (300 * (e.clientX - rect.left)) / rect.width - cx,
      y = (300 * (e.clientY - rect.top)) / rect.height - cy
    if (Math.hypot(x, y) < (turning ? 12 : 24)) return
    data[turning ? 'heading' : 'az'] = wrap(Math.round(Math.atan2(x, -y) / degrees))
    draw()
  }
  let start
  dial.onpointerdown = (e) => {
    if (e.button !== 0 || active != null) return
    turning = !!e.target.closest('#turnHandle')
    start = turning || e.target.closest('#cameraIcon') ? [e.clientX, e.clientY] : null
    dial.setPointerCapture(e.pointerId)
    active = e.pointerId
    if (!start) at(e)
  }
  dial.onpointermove = (e) => {
    if (e.pointerId !== active) return
    if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 3) return
    start = null
    at(e)
  }
  dial.onpointerup = (e) => {
    if (e.pointerId === active) {
      if (!start) at(e)
      active = null
    }
  }
  dial.onlostpointercapture = dial.onpointercancel = () => {
    active = null
  }
  dial.onkeydown = (e) => {
    const n = e.shiftKey ? 15 : 1
    const val = {
      ArrowRight: data.az + n,
      ArrowUp: data.az + n,
      ArrowLeft: data.az - n,
      ArrowDown: data.az - n,
      Home: 0,
      End: 359,
      PageUp: data.az + 45,
      PageDown: data.az - 45,
    }[e.key]
    if (val != null) {
      e.preventDefault()
      data.az = wrap(val)
      draw()
    }
  }
  for (let [key, bounds] of Object.entries(limits)) {
    const el = $(key + 'Num'),
      range = $(key + 'Range')
    function read(final) {
      let v = el.valueAsNumber
      if (!Number.isFinite(v)) {
        if (final) draw()
        return
      }
      if (key === 'heading' && final && data.heading == null && v === heading(data)) return
      const [min, max] = bounds
      if (!final && (v < min || v > max)) return
      v = Math.min(max, Math.max(min, v))
      data[key] = key === 'distance' ? Math.round(v * 10) / 10 : Math.round(v)
      if ((key === 'az' || key === 'heading') && final) data[key] = wrap(data[key])
      draw(final ? '' : key)
    }
    el.oninput = () => read(false)
    el.onchange = () => read(true)
    el.onblur = () => read(true)
    if (range)
      range.oninput = () => {
        data[key] = +range.value
        draw()
      }
  }
  document.querySelectorAll('[data-height]').forEach((b) => {
    b.onclick = () => {
      data.height = +b.dataset.height
      draw()
    }
  })
  document.querySelectorAll('[data-bearing]').forEach((b) => {
    b.onclick = () => {
      data.heading = +b.dataset.bearing
      draw()
    }
  })
  $('aimAuto').onclick = () => {
    data.heading = data.heading == null ? heading(data) : null
    draw()
  }
  $('cameraClose').onclick = () => box.close()
  $('cameraAuto').onclick = () => {
    box.close()
    apply(null)
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    for (let key of Object.keys(limits)) $(key + 'Num').onblur()
    data.az = wrap(data.az)
    box.close()
    apply({ ...data })
  }
  return (current, kind, manual, onapply) => {
    apply = onapply
    data = { ...(current || initialCamera(kind)) }
    $('cameraTip').textContent =
      '以你面朝的方向为图上方（北 0°）。拖动绿色相机选位置，拖动白色箭头转镜头。' +
      (manual ? '手动标点仍按侧拍显示。' : '')
    $('cameraAuto').textContent = current ? '恢复自动' : '使用自动机位'
    draw()
    box.showModal()
    box.scrollTop = 0
  }
}

// Estimate the focal framing once per clip so that playback never zooms
// in and out as the athlete moves. Distance is horizontal, not line of sight.
export function projection(config, poses, kind, isDemo) {
  const { pos, aim, opticalYaw: yaw, elev } = shotGeometry(config)
  if (Math.abs(offsetAngle(config)) > 75)
    return { ...config, fovScale: null, warning: '镜头偏离人物，已切换为居中视角' }
  const sa = Math.sin(yaw),
    ca = Math.cos(yaw),
    se = Math.sin(elev),
    ce = Math.cos(elev)
  const ratios = []
  for (const p of poses) {
    let sx = 0,
      sy = 0
    function include(point, margin) {
      const x = point[0] - pos[0],
        y = point[1] - pos[1],
        z = point[2] - pos[2]
      const u = ca * x + sa * z,
        d = ca * z - sa * x
      const depth = -ce * d - se * y
      if (depth < 0.16) {
        sx = sy = Infinity
        return
      }
      sx = Math.max(sx, (Math.abs(u) + margin) / depth)
      sy = Math.max(sy, (Math.abs(ce * y - se * d) + margin) / depth)
    }
    for (let k of [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32])
      include(p[k], k < 10 ? 0.14 : k > 28 ? 0.055 : 0.08)
    if (isDemo && !['pushup', 'pullup'].includes(kind) && Math.abs(ca) > 0.33)
      for (let x of [-0.77, 0.77]) include([x, p[15][1], p[15][2]], 0.205)
    ratios.push([sx, sy])
  }
  let quant = (k) =>
    ratios.map((a) => a[k]).sort((a, b) => a - b)[Math.floor((ratios.length - 1) * 0.985)]
  let x = quant(0) * 1.13,
    y = quant(1) * 1.13
  if (!Number.isFinite(x + y) || Math.max(x, y) > 3)
    return { ...config, fovScale: null, warning: '取景范围不足，已切换为居中视角' }
  return { ...config, pos, aim, fovScale: { x, y } }
}

// Align the whole clip with one fixed heading. Never force a symmetric pose
// frame by frame. The same rotation is applied to every point and trajectory.
export function calibratedRotation(config, frames) {
  // Phone pitch describes the view, not a measured gravity vector in
  // landmark space. Only align the horizontal axes of the estimated pose.
  const location = { yaw: angles(config).yaw, elev: 0 },
    toFloor = toSubject(location),
    axes = []
  for (let f of frames) {
    for (let i of [11, 23]) {
      const l = f.w[i],
        r = f.w[i + 1],
        vis = Math.min(f.lm[i].visibility ?? 0.6, f.lm[i + 1].visibility ?? 0.6)
      const [x, , z] = toFloor([l.x - r.x, r.y - l.y, r.z - l.z])
      const n = Math.hypot(x, z)
      if (n < 0.075 || vis < 0.3) continue
      axes.push([x / n, z / n, vis * vis * Math.min(1, n / (i === 11 ? 0.31 : 0.2))])
    }
  }
  let yaw = 0
  for (let step = 0; step < 3; step++) {
    let a = 0,
      b = 0,
      total = 0
    for (let [x, z, w] of axes) {
      const cos = x * Math.cos(yaw) + z * Math.sin(yaw)
      const v = step === 0 ? w : w * Math.max(0, cos) ** 4
      a += x * v
      b += z * v
      total += v
    }
    if (total <= 0 || Math.hypot(a, b) < 0.25 * total) break
    yaw = Math.atan2(b, a)
  }
  return toSubject({ yaw: location.yaw - yaw, elev: 0 })
}
