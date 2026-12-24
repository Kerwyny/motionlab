import { wait } from './engine.js'
import { manualTransfer } from './transfer.js'

// Suggestions are untrusted. Never infer a timestamp from their order.
export function suggestions(response, selected) {
  if (!Array.isArray(response?.frames)) throw Error('未找到 frames 列表，请粘贴完整的 JSON。')
  const rows = []
  for (const frame of selected) {
    if (frame.locked) continue
    const matches = response.frames.filter((f) => f?.id === frame.id)
    if (matches.length !== 1) continue
    const p = matches[0].points
    if (
      !Array.isArray(p) ||
      p.length !== 4 ||
      !p.every(
        (q, i) =>
          Array.isArray(q) &&
          q.length === 2 &&
          q.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
          (!i || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > 0.005),
      )
    )
      continue
    rows.push({ t: frame.t, points: p, source: 'gpt' })
  }
  if (!rows.length) throw Error('没有可用的四关节点。请检查帧编号、可见度和坐标范围。')
  return rows
}

function preview(frame, proposal) {
  const thumb = document.createElement('canvas'),
    ctx = thumb.getContext('2d')
  const { width: w, height: h } = frame.canvas
  thumb.width = w
  thumb.height = h
  ctx.drawImage(frame.canvas, 0, 0)
  const unit = Math.max(1, Math.min(w, h) / 95)
  for (const [points, color] of [
    [frame.points, '#65ece1'],
    [proposal?.points, '#d0a0ff'],
  ]) {
    if (!points) continue
    ctx.lineWidth = unit
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.beginPath()
    for (const [x, y] of points) ctx.lineTo(x * w, y * h)
    ctx.stroke()
    for (const [x, y] of points) {
      ctx.beginPath()
      ctx.arc(x * w, y * h, unit * 1.7, 0, 2 * Math.PI)
      ctx.fill()
    }
  }
  return thumb
}

export async function capture(video, items, signal) {
  const decoder = document.createElement('video')
  decoder.muted = true
  decoder.playsInline = true
  decoder.preload = 'auto'
  try {
    const loaded = wait(decoder, 'loadeddata', 15000)
    decoder.src = video.currentSrc || video.src
    await loaded
    const scale = Math.min(1, 860 / Math.max(video.videoWidth, video.videoHeight))
    const frames = []
    for (const [index, item] of items.entries()) {
      if (signal.aborted) break
      if (Math.abs(decoder.currentTime - item.t) > 0.0001) {
        const done = wait(decoder, 'seeked')
        decoder.currentTime = Math.min(item.t, decoder.duration - 0.01)
        await done
      }
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(video.videoWidth * scale)
      canvas.height = Math.round(video.videoHeight * scale)
      canvas.getContext('2d').drawImage(decoder, 0, 0, canvas.width, canvas.height)
      frames.push({ ...item, id: index + 1, canvas, image: canvas.toDataURL('image/jpeg', 0.84) })
    }
    return frames
  } finally {
    decoder.removeAttribute('src')
    decoder.load()
  }
}

export async function askGPT({ video, exercise, items, commit }) {
  const modal = document.getElementById('gptDialog')
  if (modal.open) return
  modal.innerHTML = `<div class="between"><h2>GPT 辅助标点</h2><button class="small" id="gClose">关闭</button></div>
 <p id="gIntro">正在本机提取关键帧…</p>
 <div id="gGrid"></div>
 <p role="status" id="gStatus"></p>
 <div id="gMethods" hidden>
   <div id="gApi" hidden><p>把勾选的截图和坐标发送至 OpenAI API，可能产生费用。请留意人脸及路人。</p><button class="primary small" id="gSend">发送所选画面给 GPT</button></div>
   <div id="gBridge" hidden><p>仅将勾选的截图和坐标暂存到私人站点，供 ChatGPT 的 MotionLab 插件读取。请先检查人脸及路人。任务 15 分钟后失效，提交标点后移除暂存截图，过期的未完成任务在后续上传时清理。</p><button class="primary small" id="gShare">创建 ChatGPT 标点任务</button></div>
   <details id="gExport"><summary>复制图片到 ChatGPT，粘贴标点结果</summary><div id="gTransfer"></div></details>
 </div>
 <div id="gWait" hidden><p>复制下方请求，粘贴到已连接 MotionLab 插件的 ChatGPT 对话中。保留本窗口，结果会自动显示在这里。</p>
 <textarea readonly id="gRequest" aria-label="发给 ChatGPT 的请求"></textarea><div class="row wrap"><button class="small" id="gCopy">复制请求</button><button class="text" id="gStop">撤回任务</button></div></div>
 <div class="between" id="gReview" hidden><button class="small" id="gBack">重新选择</button><button class="primary small" id="gAccept">应用勾选的建议</button></div>`
  const $ = (id) => modal.querySelector('#' + id)
  let frames = [],
    selected = [],
    ticket = '',
    timer = 0,
    run = 0
  const ctl = new AbortController(),
    signal = ctl.signal
  const status = (s) => {
    $('gStatus').textContent = s
  }
  const message = (e) => {
    if (!signal.aborted) status(e?.message || '暂时无法获取标点，请重试。')
  }
  const remove = async (id = ticket) => {
    clearTimeout(timer)
    ticket = ''
    if (id)
      try {
        await fetch('/api/bridge/' + id, { method: 'DELETE', keepalive: true })
      } catch {}
  }
  function exit() {
    ctl.abort()
    run++
    remove()
    window.removeEventListener('pagehide', exit)
  }
  modal.onclose = () => {
    exit()
    modal.replaceChildren()
  }
  window.addEventListener('pagehide', exit)
  $('gClose').onclick = () => modal.close()
  modal.showModal()

  function grid(list, proposals = null) {
    const checks = []
    $('gGrid').replaceChildren()
    for (const f of list) {
      const suggestion = proposals?.find((k) => k.t === f.t)
      const label = document.createElement('label'),
        check = document.createElement('input'),
        caption = document.createElement('span')
      check.type = 'checkbox'
      check.disabled = f.locked || (!!proposals && !suggestion)
      check.checked =
        !check.disabled && (proposals ? true : checks.filter((x) => x.check.checked).length < 6)
      caption.textContent =
        (f.id === 1 ? '当前 · ' : '') +
        f.t.toFixed(1) +
        ' s' +
        (f.locked ? ' · 手动锁定' : proposals && !suggestion ? ' · 跳过' : '')
      label.append(preview(f, suggestion), check, caption)
      $('gGrid').append(label)
      checks.push({ check, f, suggestion })
    }
    function update() {
      const chosen = checks.filter((x) => x.check.checked)
      if (proposals) {
        $('gAccept').disabled = !chosen.length
        $('gAccept').textContent = '应用 ' + chosen.length + ' 帧建议'
        $('gAccept').onclick = () => {
          modal.close()
          commit(chosen.map((x) => x.suggestion))
        }
        return
      }
      selected = chosen.map((x) => x.f)
      $('gShare').disabled = $('gSend').disabled = !selected.length
      for (const entry of checks)
        entry.check.disabled = entry.f.locked || (!entry.check.checked && chosen.length >= 6)
      status('已选 ' + selected.length + ' / 6 帧 · 不发送整段视频')
      manualTransfer($('gTransfer'), exercise, selected, review)
    }
    for (const c of checks) c.check.onchange = update
    update()
  }
  function review(data) {
    if (signal.aborted) return
    const proposals = suggestions(data, selected)
    $('gIntro').textContent =
      '青色为现有标点，紫色为 GPT 建议。取消勾选可跳过，应用后仍能拖动修正。'
    $('gWait').hidden = $('gMethods').hidden = true
    $('gReview').hidden = false
    status('可用建议 ' + proposals.length + ' / ' + selected.length + ' 帧')
    grid(selected, proposals)
  }
  function choose() {
    $('gIntro').textContent = '勾选要检查的画面，最多 6 帧。青色为现有标点，手动修正过的帧已锁定。'
    $('gWait').hidden = $('gReview').hidden = true
    $('gMethods').hidden = false
    $('gGrid').inert = false
    grid(frames)
  }
  $('gBack').onclick = choose
  $('gStop').onclick = () => {
    run++
    remove()
    choose()
  }
  $('gCopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('gRequest').value)
      status('已复制，请到 ChatGPT 发送。')
    } catch {
      $('gRequest').select()
      status('请复制选中的请求。')
    }
  }
  async function poll(id, n) {
    if (signal.aborted || run !== n) return
    try {
      const res = await fetch('/api/bridge/' + id, { signal, cache: 'no-store' })
      if (signal.aborted || run !== n) return
      if (res.status === 404) {
        remove()
        choose()
        status('任务已过期或已撤回，请重新创建。')
        return
      }
      if (!res.ok) throw Error()
      const data = await res.json()
      if (signal.aborted || run !== n) return
      if (!data.pending) {
        remove()
        try {
          review(data)
        } catch (e) {
          choose()
          message(e)
        }
        return
      }
    } catch {
      if (signal.aborted || run !== n) return
      status('等待连接恢复…')
    }
    timer = setTimeout(() => poll(id, n), 3500)
  }
  async function send(bridge) {
    const n = ++run
    $('gGrid').inert = true
    $('gMethods').hidden = true
    status(bridge ? '正在创建临时任务…' : 'GPT 正在检查标点…')
    try {
      const body = JSON.stringify({
        exercise,
        frames: selected.map(({ id, image, points }) => ({ id, image, points })),
      })
      const res = await fetch(bridge ? '/api/bridge' : '/api/landmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-MotionLab': '1' },
        body,
        signal,
        redirect: 'error',
      })
      const data = await res.json()
      if (!res.ok) throw Error(data.error || '请求失败，请重试。')
      if (!bridge) return review(data)
      if (!/^[0-9a-f]{32}$/.test(data.ticket)) throw Error('未能创建任务，请使用复制图片方式。')
      if (signal.aborted) return remove(data.ticket)
      ticket = data.ticket
      $('gRequest').value =
        '请用 MotionLab 插件的 get_frames 读取任务 ' +
        ticket +
        '，对照图片修正同一侧肩、髋、膝、踝，按插件格式调用 submit_landmarks 回填所有帧。遮挡无法判断时填 null。'
      $('gWait').hidden = false
      status('等待 ChatGPT 回填…')
      poll(ticket, n)
    } catch (e) {
      if (!signal.aborted) {
        choose()
        message(e)
      }
    }
  }
  $('gSend').onclick = () => send(false)
  $('gShare').onclick = () => send(true)
  try {
    const config = fetch(new URL('./api/landmarks', location.href), { signal, cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
    frames = await capture(video, items, signal)
    const { enabled, bridge } = await config
    if (signal.aborted) return
    $('gApi').hidden = !enabled
    $('gBridge').hidden = !bridge
    $('gExport').open = !enabled && !bridge
    choose()
  } catch (e) {
    message(e)
    if (!signal.aborted) $('gIntro').textContent = '无法截取这些画面，可关闭后继续在本机调整。'
  }
}
