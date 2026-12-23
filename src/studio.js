import * as T from './vendor/three.js'
import { clamp, sample, types, interior } from './poses.js'
const V = (...a) => new T.Vector3(...a),
  mid = (a, b, u = 0.5) => a.clone().lerp(b, u),
  axis = (a, b) => b.clone().sub(a).normalize(),
  offset = (a, d, s) => a.clone().addScaledVector(d, s),
  Y = V(0, 1, 0),
  X = V(1, 0, 0),
  Z = V(0, 0, 1),
  pi = Math.PI
export class Studio {
  constructor(host) {
    this.host = host
    this.scene = new T.Scene()
    this.camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.02, 40)
    this.mode = 0
    this.kind = 'squat'
    this.trace = true
    this.reset()
    this.demo = true
    this.bar = false
    const canvas = document.createElement('canvas')
    host.append(canvas)
    try {
      const gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
      })
      if (gl) {
        this.ren = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
        this.ren.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
      }
    } catch (e) {
      console.warn('WebGL', e)
    }
    this.overlay = document.createElement('canvas')
    host.append(this.overlay)
    this.pen = this.overlay.getContext('2d')
    const sky = new T.HemisphereLight(0xf3f9ff, 0xa9bdcc, 1.53)
    this.scene.add(sky)
    const light = (c, p, intensity) => {
      let l = new T.DirectionalLight(c, intensity)
      l.position.set(...p)
      this.scene.add(l)
    }
    light(0xfffff6, [-3, 6, 3], 2.2)
    light(0xc8d6ff, [3, 3, -3], 2.1)
    light(0xceffa7, [-1, 1, -3], 0.65)
    this.meshes = []
    this.mat = new Map()
    this.geo = new Map()
    this.pool = new T.Group()
    this.scene.add(this.pool)
    this.ground = new T.Group()
    this.scene.add(this.ground)
    const seg = (ps, c, o) => {
      let m = new T.LineBasicMaterial({
        color: c,
        transparent: true,
        opacity: o,
        depthWrite: false,
      })
      this.ground.add(new T.Line(new T.BufferGeometry().setFromPoints(ps), m))
    }
    for (let i = -16; i <= 16; i++)
      for (let d of [0, 1])
        seg(
          [-3, 3].map((v) => (d ? V(i * 0.2, -0.009, v) : V(v, -0.009, i * 0.2))),
          0x9aaab1,
          0.103,
        )
    for (const r of [0.715, 0.757, 0.97])
      seg(
        Array.from({ length: 161 }, (_, i) =>
          V(r * Math.sin((i * pi) / 80), -0.004, r * Math.cos((i * pi) / 80)),
        ),
        0xbdced1,
        r === 0.715 ? 0.35 : 0.14,
      )
    for (let i = 0; i < 120; i++) {
      const u = V(Math.sin((i * pi) / 60), 0, Math.cos((i * pi) / 60))
      seg(
        [u.clone().multiplyScalar(0.728), u.clone().multiplyScalar(i % 5 === 0 ? 0.78 : 0.744)],
        0xd1e1df,
        i % 5 === 0 ? 0.52 : 0.22,
      )
    }
    const sh = document.createElement('canvas')
    sh.width = sh.height = 128
    const c = sh.getContext('2d'),
      g = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, '#000d')
    g.addColorStop(0.42, '#0007')
    g.addColorStop(1, '#0000')
    c.fillStyle = g
    c.fillRect(0, 0, 128, 128)
    this.shadows = [0, 1, 2].map((x, i) => {
      let a = new T.Mesh(
        new T.PlaneGeometry(i === 2 ? 1.28 : 0.38, i === 2 ? 1.12 : 0.53),
        new T.MeshBasicMaterial({
          map: new T.CanvasTexture(sh),
          transparent: true,
          depthWrite: false,
        }),
      )
      a.rotation.x = -pi / 2
      this.ground.add(a)
      return a
    })
    const points = new Map()
    let sep = 0
    host.onpointerdown = (e) => {
      host.setPointerCapture(e.pointerId)
      points.set(e.pointerId, [e.clientX, e.clientY])
      if (points.size === 2) sep = this.sep(points)
    }
    host.onpointermove = (e) => {
      if (!points.has(e.pointerId)) return
      const last = points.get(e.pointerId)
      points.set(e.pointerId, [e.clientX, e.clientY])
      if (points.size === 2) {
        let d = this.sep(points)
        if (sep > 0) this.zoom = clamp((this.zoom * d) / sep, 0.55, 2.7)
        sep = d
      } else {
        this.leaveShot()
        this.yaw += (e.clientX - last[0]) * 0.009
        this.elev = clamp(this.elev + (e.clientY - last[1]) * 0.008, -1.49, 1.49)
      }
      this.render()
    }
    host.onlostpointercapture =
      host.onpointerup =
      host.onpointercancel =
        (e) => points.delete(e.pointerId)
    host.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey && Math.abs(e.deltaY) > 0) {
          e.preventDefault()
          this.zoom = clamp(this.zoom * Math.exp(-e.deltaY * 0.001), 0.55, 2.7)
          this.render()
        }
      },
      { passive: false },
    )
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.resize()
  }
  sep(pts) {
    let [a, b] = [...pts.values()]
    return Math.hypot(a[0] - b[0], a[1] - b[1])
  }
  leaveShot() {
    this.shot = null
    this.onLeaveShot?.()
  }
  reset() {
    this.leaveShot()
    this.yaw = 0.605
    this.elev = 0.195
    this.zoom = 1
  }
  resize() {
    let w = this.host.clientWidth,
      h = this.host.clientHeight
    if (!w || !h) return
    this.w = w
    this.h = h
    this.ren?.setSize(w, h, false)
    let r = Math.min(devicePixelRatio, 2)
    this.overlay.width = w * r
    this.overlay.height = h * r
    this.pen.setTransform(r, 0, 0, r, 0, 0)
    this.render()
  }
  obj(type, color) {
    let geo = this.geo.get(type)
    if (!geo) {
      if (type === 'sphere') geo = new T.SphereGeometry(1, 24, 16)
      else if (type === 'stick') geo = new T.CylinderGeometry(1, 1, 1, 32)
      else {
        const profile = {
          shin: [0.54, 0.62, 0.7, 0.84, 1, 1.09, 1.07, 0.91, 0.79, 0.76],
          thigh: [0.64, 0.72, 0.82, 0.95, 1.045, 1.08, 1.13, 1.08, 0.88, 0.63],
          arm: [0.66, 0.79, 0.98, 1.03, 1, 0.89, 0.85],
          body: [0.66, 0.84, 0.79, 0.74, 0.71, 0.74, 0.82, 0.94, 1.04, 1.06, 0.99, 0.75, 0.31],
          head: [0.32, 0.63, 0.76, 0.86, 0.92, 0.98, 1, 0.97, 0.9, 0.77, 0.55, 0.05],
          pants: [0.94, 1.03, 1.09, 1.08, 1.02, 0.82],
          neck: [1.3, 1, 0.84, 0.92, 0.97],
        }[type]
        let v = profile.map((k, i) => new T.Vector2(k, i / (profile.length - 1) - 0.5))
        geo = new T.LatheGeometry([new T.Vector2(0.001, -0.5), ...v, new T.Vector2(0.001, 0.5)], 32)
      }
      this.geo.set(type, geo)
    }
    let mat = this.mat.get(color)
    if (!mat) {
      mat = new T.MeshStandardMaterial({
        color,
        roughness: color === '#899198' ? 0.34 : 0.62,
        metalness: color === '#899198' ? 0.7 : 0.085,
        side: T.DoubleSide,
      })
      this.mat.set(color, mat)
    }
    let m = this.meshes[this.count]
    if (!m) {
      m = new T.Mesh(geo, mat)
      this.meshes.push(m)
      this.pool.add(m)
    }
    m.visible = true
    m.geometry = geo
    m.material = mat
    this.count++
    return m
  }
  shape(a, b, x, z, color, type = 'sphere', right = X) {
    let m = this.obj(type, color),
      d = axis(a, b)
    let f = V().crossVectors(right, d)
    if (f.length() < 0.001) f.crossVectors(Z, d)
    f.normalize()
    let r = V().crossVectors(d, f).normalize()
    m.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(r, d, f))
    m.position.copy(mid(a, b))
    m.scale.set(x, Math.max(a.distanceTo(b) * (type === 'sphere' ? 0.5 : 1), 0.001), z)
    return m
  }
  ball(p, r, c, z = r, y = r) {
    let b = this.obj('sphere', c)
    b.position.copy(p)
    b.scale.set(r, y, z)
    b.quaternion.identity()
    return b
  }
  build(P) {
    this.count = 0
    let p = P.map((a) => V(...a)),
      sk = this.mode === 1,
      mu = this.mode === 2,
      ex = this.kind
    const torso = mid(p[23], p[24]),
      shoulders = mid(p[11], p[12]),
      up = axis(torso, shoulders),
      right = axis(p[12], p[11]),
      fw = V().crossVectors(right, up).normalize(),
      body = (t, x = 0, y = 0) =>
        mid(torso, shoulders, t).addScaledVector(right, x).addScaledVector(fw, y)
    const white = '#c2c9cf',
      bone = '#dfe6e9',
      highlight = '#baf94f',
      soft = '#8a969f',
      matte = '#202830',
      gear = '#303944',
      trim = '#55626d',
      multi = '#fe7851',
      hot = '#e4fa6f',
      shade = '#64717d',
      wear = mu ? shade : white
    const edges = (a, b, r, c = bone) => this.shape(a, b, r, r, c, 'stick', right)
    const active = (k) => (mu && k.includes(ex) ? multi : wear)
    const span = (a, b, r, s, c = wear, t = 'sphere') => this.shape(a, b, r, s, c, t, right)
    const skull = mid(p[7], p[8]),
      neck = body(1.025),
      face = axis(skull, p[0]),
      headUp = V().crossVectors(face, right).normalize()
    if (headUp.dot(up) < 0) headUp.negate()
    if (!headUp.length()) headUp.copy(up)
    const hp = (v, x, z) =>
      skull.clone().addScaledVector(headUp, v).addScaledVector(right, x).addScaledVector(face, z)
    if (sk) {
      edges(p[23], p[24], 0.017)
      edges(p[11], p[12], 0.015)
      edges(torso, shoulders, 0.015)
      edges(shoulders, skull, 0.014)
      for (let i = 1; i < 12; i++) this.ball(body(i / 12), 0.023, soft)
      for (let i = 0; i < 6; i++)
        for (const s of [-1, 1]) {
          let t = 0.44 + i * 0.083,
            w = 0.11 + 0.039 * Math.sin(i * 0.54)
          edges(body(t), body(t - 0.047, s * w, 0.026), 0.007)
          edges(body(t - 0.047, s * w, 0.026), body(t - 0.1, 0, 0.093), 0.007)
        }
    } else {
      span(body(-0.08), body(1.112), 0.199, 0.118, mu ? shade : '#c2c9cc', 'body')
      span(body(0.99), skull, 0.062, 0.06, white, 'neck')
      for (let s of [1, -1]) {
        span(
          body(0.68, s * 0.079, 0.08),
          body(0.97, s * 0.103, 0.073),
          0.093,
          0.045,
          active(['bench', 'pushup']),
        )
        span(
          body(0.36, s * 0.088, -0.046),
          body(1, s * 0.122, -0.05),
          0.077,
          0.064,
          active(['deadlift', 'pullup']),
        )
        span(body(0.91, s * 0.194, 0), body(1.088, s * 0.022, 0), 0.037, 0.068, wear)
        for (let j = 0; j < 3; j++)
          span(
            body(0.305 + 0.104 * j, s * 0.034, 0.078 + 0.008 * j),
            body(0.445 + 0.104 * j, s * 0.037, 0.078 + 0.008 * j),
            0.037,
            0.023,
            wear,
          )
      }
      span(body(-0.115), body(0.15), 0.166, 0.124, matte, 'pants')
      span(body(0.098), body(0.15), 0.161, 0.118, gear, 'stick')
    }
    span(hp(-0.104, 0, 0.018), hp(0.123, 0, -0.006), 0.082, 0.096, sk ? bone : white, 'head')
    if (!sk) {
      span(hp(-0.038, 0, 0.099), hp(0.021, 0, 0.088), 0.016, 0.019, white)
      for (const s of [-1, 1])
        span(hp(-0.039, s * 0.076, 0), hp(0.022, s * 0.079, 0), 0.012, 0.018, soft)
    }
    for (let i = 0; i < 2; i++) {
      let s = i ? -1 : 1,
        S = p[11 + i],
        E = p[13 + i],
        W = p[15 + i],
        H = p[23 + i],
        K = p[25 + i],
        A = p[27 + i],
        heel = p[29 + i],
        toe = p[31 + i]
      let f = axis(heel, toe)
      if (!f.length()) f.copy(fw)
      let footbase = mid(heel, toe)
      this.shadows[i].position.set(footbase.x, 0.002, footbase.z)
      this.shadows[i].visible = !['pullup'].includes(ex)
      if (sk) {
        for (const [a, b, r] of [
          [S, E, 0.015],
          [E, W, 0.014],
          [H, K, 0.024],
          [K, A, 0.019],
          [A, heel, 0.016],
          [heel, toe, 0.017],
        ]) {
          edges(a, b, r)
          span(mid(a, b, 0.2), mid(a, b, 0.8), r * 1.1, r * 1.1, bone)
        }
        for (let q of [S, E, W, H, K, A])
          this.ball(
            q,
            q === H || q === K ? 0.041 : 0.03,
            [S, E, H, K].includes(q) ? highlight : soft,
          )
      } else {
        span(E, S, 0.054, 0.053, wear, 'arm')
        span(mid(E, S, 0.45), mid(E, S, 1.22), 0.079, 0.079, active(['press']))
        span(
          offset(mid(E, S, 0.06), fw, 0.02),
          offset(mid(E, S, 0.8), fw, 0.019),
          0.047,
          0.05,
          active(['pullup']),
        )
        span(
          offset(mid(E, S, 0.035), fw, -0.027),
          offset(mid(E, S, 0.87), fw, -0.033),
          0.043,
          0.043,
          active(['bench', 'press', 'pushup']),
        )
        this.ball(E, 0.043, soft)
        span(W, E, 0.043, 0.047, white, 'shin')
        span(mid(W, E, 0.03), mid(W, E, 0.16), 0.035, 0.036, matte, 'stick')
        this.ball(W, 0.043, gear, 0.046, 0.052)
        span(K, H, 0.083, 0.091, wear, 'thigh')
        span(mid(K, H, 0.49), mid(K, H, 1.07), 0.094, 0.107, mu ? shade : matte, 'pants')
        if (!mu) span(mid(K, H, 0.458), mid(K, H, 0.506), 0.092, 0.103, gear, 'stick')
        let fem = axis(K, H),
          fv = V().crossVectors(right, fem).normalize()
        if (mu) {
          for (let j of [-1, 1])
            span(
              offset(offset(mid(K, H, 0.025), right, 0.032 * j), fv, 0.044),
              offset(offset(mid(K, H, 0.98), right, 0.037 * j), fv, 0.063),
              0.057,
              0.059,
              active(['squat']),
            )
          span(offset(K, fv, -0.047), offset(H, fv, -0.068), 0.079, 0.066, active(['deadlift']))
        }
        span(
          body(-0.158, s * 0.084, -0.058),
          body(0.165, s * 0.083, -0.05),
          0.087,
          0.099,
          mu ? active(['squat', 'deadlift']) : matte,
        )
        this.ball(K, 0.059, white, 0.059, 0.059)
        span(A, K, 0.057, 0.064, wear, 'shin')
        span(A, mid(A, K, 0.22), 0.045, 0.045, gear, 'stick')
        const planted = ex === 'squat' && this.opts?.feet
        const floor = planted ? Y : axis(footbase, A)
        if (floor.y < 0) floor.negate()
        const lateral = planted ? V().crossVectors(Y, f).normalize() : right
        const shoe = (t, h) => offset(mid(heel, toe, t), floor, h)
        this.shape(shoe(-0.23, 0.004), shoe(1.23, 0.004), 0.061, 0.049, gear, 'sphere', lateral)
        this.shape(shoe(-0.19, -0.022), shoe(1.21, -0.022), 0.062, 0.033, soft, 'sphere', lateral)
        for (let j = 0; j < 3; j++)
          this.shape(
            shoe(0.37 + j * 0.097, 0.017),
            shoe(0.4 + j * 0.097, 0.017),
            0.054,
            0.042,
            j === 0 ? highlight : trim,
            'stick',
            lateral,
          )
      }
    }
    this.shadows[2].position.set(torso.x * 0.25, 0, torso.z * 0.25)
    if (
      ((this.bar && ex === 'squat') || this.demo) &&
      ['bench', 'squat', 'deadlift', 'press', 'pullup'].includes(ex)
    ) {
      let m = mid(p[15], p[16]),
        rod = (x) => offset(m, right, x)
      if (ex === 'pullup') {
        edges(rod(-0.9), rod(0.9), 0.021, soft)
      } else {
        let clear =
          Math.abs(Math.cos(this.yaw - (this.opts.refYaw ?? 0))) < (ex === 'bench' ? 0.47 : 0.33)
        edges(rod(clear ? -0.46 : -0.916), rod(clear ? 0.46 : 0.916), 0.016, '#899198')
        if (!clear)
          for (const d of [-1, 1]) {
            const disc = (a, b, r, c) => edges(rod(d * a), rod(d * b), r, c)
            disc(0.57, 0.87, 0.027, soft)
            disc(0.57, 0.61, 0.034, trim)
            disc(0.61, 0.68, 0.194, '#1e252b')
            disc(0.68, 0.69, 0.188, trim)
            disc(0.69, 0.75, 0.192, '#29333b')
            disc(0.75, 0.755, 0.163, '#161e24')
            disc(0.755, 0.758, 0.146, '#303940')
            disc(0.758, 0.76, 0.086, '#20282e')
            disc(0.76, 0.78, 0.047, soft)
            disc(0.78, 0.806, 0.031, highlight)
          }
      }
    }
    if (ex === 'bench' && this.demo) {
      span(V(0, 0.405, -0.74), V(0, 0.405, 0.36), 0.2, 0.066, gear, 'stick')
      for (const z of [-0.6, 0.24]) {
        edges(V(0, 0.04, z), V(0, 0.407, z), 0.036, trim)
        edges(V(-0.242, 0.034, z), V(0.242, 0.034, z), 0.03, gear)
      }
    }
    for (let i = this.count; i < this.meshes.length; i++) this.meshes[i].visible = false
  }
  update(p, ex, demo, opts = {}) {
    this.kind = ex
    this.pose = p
    this.demo = demo
    this.opts = opts
    this.render()
  }
  render() {
    if (!this.w || !this.h) return
    const c = this.pen,
      w = this.w,
      h = this.h,
      asp = w / h,
      m = this.kind,
      demo = this.demo
    const p = this.pose
    c.clearRect(0, 0, w, h)
    if (!p) {
      this.ren?.clear()
      return
    }
    const flat = ['pushup', 'bench'].includes(m),
      tall = ['press', 'pullup'].includes(m)
    let cy = flat ? (m === 'bench' ? 0.66 : 0.36) : tall ? 1.13 : 0.84
    let height = Math.max(flat ? 1.73 : tall ? 2.95 : 2.25, (flat ? 2.22 : 2.04) / asp) / this.zoom
    if (demo && m === 'squat') {
      let drop = clamp((1.49 - p[11][1]) / 0.54, 0, 1)
      cy -= drop * 0.2
      height = Math.max(2.19 - drop * 0.35, 1.97 / asp) / this.zoom
    }
    if (!demo) {
      const o = this.opts.fit || {}
      cy = o.cy ?? cy
      height = Math.max(o.h || height, (o.width || 2.04) / asp) / this.zoom
    }
    let cam = this.camera
    cam.left = (-height * asp) / 2
    cam.right = -cam.left
    cam.top = height / 2
    cam.bottom = -cam.top
    cam.updateProjectionMatrix()
    let az = this.yaw,
      el = this.elev
    cam.position.set(
      -Math.sin(az) * Math.cos(el) * 6,
      cy + Math.sin(el) * 6,
      Math.cos(az) * Math.cos(el) * 6,
    )
    cam.lookAt(0, cy, 0)
    cam.updateMatrixWorld()
    // At the selected shooting position use a pinhole camera. The field of
    // view is sized for the whole set. A near-plane intersection falls back to
    // the parallel projection at the same viewing angles.
    if (this.shot && this.shot.fovScale) {
      const spec = this.shot
      cam = this.lens || (this.lens = new T.PerspectiveCamera(48, asp, 0.02, 60))
      cam.position.set(...spec.pos)
      cam.lookAt(...spec.aim)
      cam.aspect = asp
      const k = Math.max(spec.fovScale.y, spec.fovScale.x / asp)
      cam.fov = Math.min(156, (Math.atan(k / this.zoom) * 360) / Math.PI)
      cam.updateProjectionMatrix()
      cam.updateMatrixWorld()
    }
    if (this.ren) {
      this.build(p)
      this.ren.render(this.scene, cam)
    }
    let project = (q) => {
      let d = V(...q).project(cam)
      return [((1 + d.x) * w) / 2, ((1 - d.y) * h) / 2, d.z]
    }
    const pt = p.map(project)
    if (!this.ren) {
      const bones = [
        [11, 12],
        [11, 23],
        [12, 24],
        [23, 24],
        [11, 13],
        [13, 15],
        [12, 14],
        [14, 16],
        [23, 25],
        [25, 27],
        [24, 26],
        [26, 28],
        [27, 31],
        [28, 32],
        [11, 0],
        [12, 0],
      ]
      c.lineCap = 'round'
      for (const [i, j] of bones) {
        c.beginPath()
        c.moveTo(...pt[i])
        c.lineTo(...pt[j])
        c.strokeStyle = this.mode === 2 && types[m].axis.includes(i) ? '#ff8751' : '#bbc6ce'
        c.lineWidth = ((this.mode === 1 ? 0.02 : 0.068) * h) / height
        c.stroke()
      }
      for (const k of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
        c.fillStyle = k ? '#d3ff75' : '#cbd5da'
        c.beginPath()
        c.arc(pt[k][0], pt[k][1], (h / height) * (k === 0 ? 0.09 : 0.027), 0, 2 * pi)
        c.fill()
      }
    }
    if (!this.trace) return
    const ids = types[m].axis.map(
        (i) =>
          i + (this.opts.side ?? (pt[types[m].axis[1]][2] > pt[types[m].axis[1] + 1][2] ? 1 : 0)),
      ),
      j = ids[1]
    let end = pt[j]
    let trace = demo
      ? Array.from({ length: 41 }, (_, k) => sample(m, k / 80)[j])
      : this.opts.trail || []
    c.beginPath()
    c.strokeStyle = '#c5fb61'
    c.lineWidth = 1.9
    c.setLineDash([3, 4])
    for (const q of trace) {
      if (q) {
        let l = project(q)
        c.lineTo(...l)
      }
    }
    c.stroke()
    c.setLineDash([])
    c.beginPath()
    for (const z of ids) c.lineTo(...pt[z])
    c.lineWidth = 1.7
    c.strokeStyle = '#bcf95fda'
    c.stroke()
    for (const z of ids) {
      let [x, y] = pt[z]
      c.beginPath()
      c.arc(x, y, z === j ? 5 : 3.2, 0, 2 * pi)
      c.fillStyle = '#cdff6b'
      c.strokeStyle = '#19220f'
      c.lineWidth = 1.3
      c.fill()
      c.stroke()
    }
    c.beginPath()
    c.arc(end[0], end[1], 9, 0, pi * 2)
    c.strokeStyle = '#d4ff83'
    c.stroke()
    const measure = demo || this.opts.fitted ? interior(...ids.map((i) => p[i])) : this.opts.angle
    if (!Number.isFinite(measure) || w < 245) return
    if (!this.labelDir) this.labelDir = end[0] < w * 0.5 ? 1 : -1
    if (end[0] + 110 > w) this.labelDir = -1
    else if (end[0] < 110) this.labelDir = 1
    const dir = this.labelDir
    const ox = end[0] + dir * 29,
      oy = clamp(end[1] - 39, 40, h - 31),
      x = clamp(ox + (dir > 0 ? 12 : -81), 6, w - 78)
    c.strokeStyle = '#cbff76ad'
    c.lineWidth = 1
    c.beginPath()
    c.moveTo(end[0] + dir * 7, end[1] - 7)
    c.lineTo(ox, oy)
    c.lineTo(x + (dir > 0 ? 0 : 72), oy)
    c.stroke()
    c.fillStyle = '#1b231bfa'
    c.beginPath()
    c.roundRect(x, oy - 15, 71, 30, 7)
    c.fill()
    c.stroke()
    c.font = '600 14px system-ui,sans-serif'
    c.fillStyle = '#cefb79'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(types[m].joint + ' ' + Math.round(measure) + '°', x + 36, oy + 0.5)
  }
}
