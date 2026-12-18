const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)]
const paths = {
  globe:
    'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20Z',
  picture: 'M3 4h18v16H3zM3 16l5-5 4 4 4-5 5 6M8 8h.1',
  plus: 'M12 3v18M3 12h18',
  chat: 'M21 11a9 8 0 0 1-12 7.5L3 21l1.5-5A9 8 0 1 1 21 11Z',
  layers: 'm2 7 10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  tag: 'M3 13 14 2h8v8L11 21a2 2 0 0 1-3 0l-5-5a2 2 0 0 1 0-3ZM17 7h.1',
  book: 'M5 21V4q0-2 2-2h10q2 0 2 2v17l-7-5Z',
  gear: 'm9 4 1-2h4l1 2 2 1 2-.3 2 3.5-1.5 2v3.6l1.5 2-2 3.5-2-.3-2 1-1 2h-4l-1-2-2-1-2 .3-2-3.5 1.5-2v-3.6L3 8.2l2-3.5L7 5ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  pen: 'm3 16 13-13q1-1 2 0l3 3q1 1 0 2L8 21l-6 1ZM14 5l5 5',
  lang: 'M1 5h13M7 2v3m4 0c-1 7-5 10-9 12m2-9 6 7m2 6 5-13 5 13m-8-5h6',
  calendar:
    'M5 4h14q2 0 2 2v13q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM7 2v4m10-4v4M3 10h18',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  up: 'M12 21V3M4 11l8-8 8 8',
  stop: 'M6 6h12v12H6Z',
  menu: 'M3 6h18M3 12h18M3 18h18',
  del: 'M6 6l12 12M18 6 6 18',
}
const icon = (k) =>
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' +
  paths[k] +
  '"/></svg>'
all('[data-i]').forEach((b) =>
  b.insertAdjacentHTML('afterbegin', icon(b.dataset.i)),
)
// An edge may serve the previous document with the current scripts during a rollout.
if (!$('#image-recovery')) {
  $('#entry').insertAdjacentHTML(
    'afterbegin',
    '<div id="image-recovery" hidden><button class="asset-action" id="retry-image"></button>' +
      '<button id="dismiss-image" aria-label="放弃图片重试">×</button></div>',
  )
}
if (!$('#reauth')) {
  $('#actions').insertAdjacentHTML(
    'beforebegin',
    '<button id="reauth" class="asset-action" hidden>重新登录</button>',
  )
}
let run = 0,
  notice,
  busy = false,
  msgs = [],
  controller
const live = location.origin === 'https://tools.xyh.com.de'
const gateway = live ? 'https://chat.xyh.com.de' : ''
// Keep local reading and cloud history independent of model availability.
let offline = live && !navigator.onLine
let reportGateway = () => {}
let checkConnection = () => {}
function offlineNotice() {
  if (!offline) return false
  toast('当前离线，联网后再操作')
  return true
}
function setupConnectivity() {
  const banner = document.createElement('div')
  banner.id = 'offline-status'
  banner.setAttribute('role', 'status')
  const text = document.createElement('span')
  const retry = document.createElement('button')
  retry.textContent = '重新连接'
  banner.append(text, retry)
  $('header').after(banner)
  let timer,
    issue = '',
    backoff = 5000,
    revision = 0
  function display() {
    document.documentElement.toggleAttribute('data-offline', offline)
    banner.hidden = !offline && !issue
    retry.hidden = !issue || !navigator.onLine || issue === '正在连接…'
    text.textContent = offline
      ? owner && owner !== 'guest'
        ? '离线 · 仅可查看本机记录，联网后自动同步'
        : '离线 · 需有效登录才能查看本机记录'
      : issue
    updatePlaceholder()
  }
  function retryGateway() {
    if (document.hidden || owner === 'guest' || checking) return
    if (offline) return resume()
    reportGateway('正在连接…')
    warm()
  }
  reportGateway = (message = '') => {
    revision++
    clearTimeout(timer)
    if (offline && !navigator.onLine) message = ''
    issue = message
    display()
    if (!message) backoff = 5000
    else if (!offline && message !== '正在连接…') {
      timer = setTimeout(retryGateway, backoff)
      backoff = Math.min(60000, backoff * 2)
    }
  }
  // A connected Wi-Fi interface does not establish reachability. Check the
  // static origin only after a transport failure, never on healthy startup.
  checkConnection = async () => {
    if (offline || !navigator.onLine) return
    reportGateway('连接不稳定，正在重试')
    const attempt = revision
    try {
      const response = await fetch('/chat-lite/manifest.webmanifest', {
        method: 'HEAD',
        credentials: 'omit',
        cache: 'no-store',
        signal: timeoutSignal(3500),
      })
      if (response.ok && response.headers.get('content-type')?.includes('json'))
        return
    } catch {}
    if (revision === attempt) {
      offline = true
      display()
    }
  }
  retry.onclick = retryGateway
  function disconnect() {
    offline = true
    reportGateway()
  }
  function resume() {
    if (!navigator.onLine) return disconnect()
    if (document.hidden) return
    if (!offline) {
      if (issue) retryGateway()
      return
    }
    offline = false
    historyStore?.refresh(80)
    if (owner === 'guest') {
      reportGateway()
      window.XworkAuth?.getToken().catch(() => {})
    } else {
      reportGateway('正在连接…')
      warm()
    }
  }
  window.addEventListener('offline', disconnect)
  window.addEventListener('online', resume)
  let accountEpoch = sessionEpoch
  window.addEventListener('xwork-auth-change', () => {
    if (accountEpoch !== sessionEpoch) {
      accountEpoch = sessionEpoch
      if (navigator.onLine) offline = false
      reportGateway()
      if (!offline && owner !== 'guest') warm()
    }
  })
  window.addEventListener('pageshow', resume)
  document.addEventListener('visibilitychange', resume)
  display()
  if (
    document.documentElement.hasAttribute('data-chat-worker') &&
    'serviceWorker' in navigator
  ) {
    window.addEventListener(
      'load',
      () => {
        navigator.serviceWorker
          .register('/chat-lite/sw.js', {
            scope: '/chat-lite/',
            updateViaCache: 'none',
          })
          .then(watchChatUpdates)
          .catch(() => {
            if (!offline) toast('离线启动暂不可用，仍可在线使用')
          })
      },
      { once: true },
    )
  }
}

function watchChatUpdates(registration) {
  const workers = navigator.serviceWorker
  const bar = document.createElement('div')
  bar.id = 'chat-update'
  bar.hidden = true
  bar.setAttribute('role', 'status')
  const label = document.createElement('span')
  label.textContent = '新版本已就绪'
  const later = document.createElement('button')
  later.textContent = '稍后'
  const apply = document.createElement('button')
  apply.textContent = '立即更新'
  bar.append(label, later, apply)
  $('header').after(bar)
  let applying, updateTimer
  function hasPendingWork() {
    return (
      offline ||
      busy ||
      imageJob ||
      submitting ||
      activeCheckpoint ||
      recovery ||
      retryImage ||
      refBlob ||
      mode ||
      $('#input').value ||
      (temporary && msgs.length) ||
      $('dialog[open]') ||
      extra?.files().length ||
      extra?.pendingUpdateWork?.() ||
      historyStore?.hasUnsaved?.()
    )
  }
  function showWaiting() {
    if (registration.waiting && workers.controller) {
      label.textContent = '新版本已就绪'
      bar.hidden = false
    }
  }
  function observe() {
    const worker = registration.installing
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') showWaiting()
    })
  }
  registration.addEventListener('updatefound', observe)
  let lastUpdate = Date.now()
  document.addEventListener('visibilitychange', () => {
    if (
      document.hidden ||
      offline ||
      registration.waiting ||
      registration.installing
    )
      return
    if (Date.now() - lastUpdate < 3600000) return
    lastUpdate = Date.now()
    registration.update().catch(() => {})
  })
  observe()
  showWaiting()
  later.onclick = () => {
    bar.hidden = true
  }
  function stop(message) {
    clearTimeout(updateTimer)
    applying = null
    apply.disabled = false
    label.textContent = message
  }
  workers.addEventListener('message', (event) => {
    if (
      applying &&
      event.source === applying &&
      event.data === 'chat-update-other-tabs'
    )
      stop('请先关闭其他 Chat 窗口')
  })
  workers.addEventListener('controllerchange', () => {
    if (applying && workers.controller === applying) {
      if (!hasPendingWork()) return location.reload()
      stop('新版本已就绪，请稍后重新打开')
    } else bar.hidden = true
  })
  apply.onclick = () => {
    if (offline) return stop('请联网后更新')
    if (hasPendingWork()) return stop('请先处理草稿或等待任务同步完成')
    if (!registration.waiting) return location.reload()
    applying = registration.waiting
    apply.disabled = true
    updateTimer = setTimeout(() => stop('更新尚未完成，请重试'), 12000)
    applying.postMessage('apply-chat-update')
  }
}
function updatePlaceholder() {
  $('#input').placeholder = offline
    ? '写下草稿，联网后手动发送…'
    : {
        generate: '描述想生成的图片…',
        edit: '描述要修改的地方…',
        search: '输入要联网查询的问题…',
      }[mode] || '输入问题…'
}
function timeoutSignal(ms) {
  if (AbortSignal.timeout) return AbortSignal.timeout(ms)
  const ctrl = new AbortController()
  setTimeout(() => ctrl.abort(), ms)
  return ctrl.signal
}
let sessionEpoch = 0,
  modelPicked = false,
  lastCheck = 0,
  configured = false,
  checking
if (live) {
  $('#site-links').hidden = false
  $('#model').onchange = () => {
    $('#model').title = $('#model').selectedOptions[0]?.title || ''
    modelPicked = true
  }
  const refreshIfStale = () => {
    if (!document.hidden && Date.now() - lastCheck > 45000) warm()
  }
  $('#input').addEventListener('input', refreshIfStale)
  $('#input').addEventListener('focus', refreshIfStale)
  window.addEventListener('focus', refreshIfStale)
  document.addEventListener('visibilitychange', refreshIfStale)
}
function warm() {
  if (!live || offline || owner === 'guest') return
  return (checking ??= loadModels(sessionEpoch))
}
async function loadModels(epoch) {
  lastCheck = Date.now()
  const slow = setTimeout(() => {
    if (epoch === sessionEpoch && !offline)
      reportGateway('连接较慢，仍可阅读本机记录')
  }, 2500)
  try {
    const token = await tokenFor(timeoutSignal(13000))
    if (epoch !== sessionEpoch || owner !== window.XworkAuth.getUser()?.id)
      return
    const res = await fetch(gateway + '/v2/chat/config', {
      headers: { Authorization: 'Bearer ' + token },
      credentials: 'omit',
      redirect: 'error',
      signal: timeoutSignal(13000),
    })
    if (epoch !== sessionEpoch || offline) return
    if (res.status >= 500) return reportGateway('聊天服务暂不可用')
    if (!res.ok) {
      reportGateway()
      if (res.status === 401) requireLogin()
      if (!busy)
        $('#status').textContent =
          res.status === 403
            ? '聊天权限未开通或已暂停'
            : res.status === 401
              ? '登录已失效，请重新登录'
              : '暂时无法加载模型，可重试发送'
      return
    }
    const data = await res.json()
    if (epoch !== sessionEpoch || offline) return
    if (!data.models?.includes(data.defaultModel))
      return reportGateway('模型配置暂不可用')
    reportGateway()
    if ($('#status').textContent === '暂时无法加载模型，可重试发送')
      $('#status').textContent = ''
    const select = $('#model'),
      old = select.value
    $('#reauth').hidden = true
    extra?.configure(data)
    select.replaceChildren(
      ...data.models.map((m) => {
        const entry = data.catalog?.find((x) => x.id === m)
        const option = new Option(entry?.label || m, m)
        option.title = entry?.description || ''
        return option
      }),
    )
    select.value =
      (modelPicked || (configured && busy)) && data.models.includes(old)
        ? old
        : data.defaultModel
    select.title = select.selectedOptions[0]?.title || ''
    configured = true
  } catch (error) {
    if (epoch === sessionEpoch) {
      lastCheck = Date.now() - 35000
      if (loginError(error.code)) {
        reportGateway()
        requireLogin()
      } else checkConnection()
    }
  } finally {
    clearTimeout(slow)
    if (epoch === sessionEpoch) checking = undefined
  }
}
const probe = document.documentElement.dataset.mode === 'probe'
if (!probe && document.documentElement.dataset.limit) {
  $('#hint').textContent =
    '真实模型 · 发送会消耗 API 额度 · 本机试用每日上限 ' +
    document.documentElement.dataset.limit +
    ' 次'
}
if (probe) {
  $('#hint').textContent = '真实模型测速 · 每次仅发送「请只回复 OK」 · 不带历史'
  $('#input').value = '请只回复 OK'
  $('#input').readOnly = true
  $('#prompts').remove()
  $('#save').remove()
  $('aside small').remove()
  $('#temp').remove()
  $('#account-bar').hidden = true
}
function toast(s) {
  const sheet = $('dialog.sheet[open]')
  if (sheet) {
    let n = sheet.querySelector('.inline-notice')
    if (!n) {
      n = document.createElement('p')
      n.className = 'inline-notice'
      sheet.prepend(n)
    }
    n.textContent = s
    setTimeout(() => n.remove(), 4000)
    return
  }
  clearTimeout(notice)
  $('#toast').hidden = false
  $('#toast').textContent = s
  notice = setTimeout(() => ($('#toast').hidden = true), 2800)
}
function page() {
  document.body.classList.remove('open')
}
all('[data-page]').forEach((b) => (b.onclick = () => page(b.dataset.page)))
$('#menu').onclick = () => document.body.classList.add('open')
$('#shade').onclick = () => document.body.classList.remove('open')
document.onkeydown = (e) => {
  if (e.key === 'Escape' && !$('dialog[open]')) $('#shade').click()
}
// Images never enter the text prompt, the sync outbox or the URL.
let mode = '',
  refBlob,
  refURL,
  retryImage,
  imageJob,
  artDirty = false
const artCache = new Map(),
  urls = new Set()
function selectMode(next = '', blob) {
  if (refURL) URL.revokeObjectURL(refURL)
  refBlob = blob
  refURL = blob ? URL.createObjectURL(blob) : null
  mode = next
  $('#reference').hidden = !blob
  const preview = $('#reference img')
  if (blob) {
    preview.src = refURL
    $('#reference span').textContent = '参考图 · 仅用于此次改图'
  } else preview.removeAttribute('src')
  for (const btn of all('[data-tool]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.tool === mode))
  updatePlaceholder()
  if (!probe && live)
    $('#hint').textContent =
      mode === 'search'
        ? '仅把本次问题发送至搜索服务，不发送历史记录'
        : mode
          ? '每次生成一张，使用图片额度' +
            (temporary ? ' · 临时图片不保存' : ' · 原图同步到我的文件')
          : ''
}
function chooseImage(blob) {
  if (extra?.files().length) return toast('请先移除问答附件')
  if (!blob) return
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(blob.type) ||
    !blob.size ||
    blob.size > 8388608
  )
    return toast('请选择 8 MB 以内的 PNG、JPEG 或 WebP 图片')
  if (refBlob && !confirm('替换已选择的参考图？')) return
  selectMode('edit', blob)
  $('#input').focus()
}
if (live) {
  $('#tools').hidden = false
  for (const btn of all('[data-tool]'))
    btn.onclick = () => {
      if (busy) return toast('请等待本次回复完成')
      const tool = btn.dataset.tool
      if (extra?.files().length && tool === 'edit')
        return extra.toEdit().catch(() => toast('图片读取失败'))
      if (extra?.files().length && tool !== 'search')
        return toast('请先移除问答附件，再选择生图或改图')
      if (refBlob && !confirm('切换工具会移除当前参考图，继续吗？')) return
      if (mode === tool) selectMode()
      else if (tool === 'edit') {
        $('#choose-image').click()
        return
      } else selectMode(tool)
      $('#input').focus()
    }
  $('#choose-image').onchange = (e) => {
    chooseImage(e.target.files[0])
    e.target.value = ''
  }
  $('#remove-ref').onclick = () => selectMode()
  $('#input').addEventListener('paste', (e) => {
    const blob = e.clipboardData?.files?.[0]
    if (blob && !busy) {
      e.preventDefault()
      chooseImage(blob)
    }
  })
}
function asset(uid, id, action, value) {
  return new Promise((resolve, reject) => {
    const db = indexedDB.open('xwork.lite.images.' + uid, 1)
    db.onupgradeneeded = () => db.result.createObjectStore('images')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const conn = db.result
      const tx = conn.transaction(
        'images',
        action === 'get' ? 'readonly' : 'readwrite',
      )
      const store = tx.objectStore('images')
      const op = action === 'put' ? store.put(value, id) : store[action](id)
      tx.oncomplete = () => {
        conn.close()
        const result = op.result
        resolve(
          action === 'get' && result?.bytes instanceof ArrayBuffer
            ? new Blob([result.bytes], { type: result.type })
            : result,
        )
      }
      tx.onabort = () => {
        conn.close()
        reject(tx.error)
      }
    }
  })
}
function revokeImages() {
  for (const url of urls) URL.revokeObjectURL(url)
  urls.clear()
}
function clearTools() {
  imageJob?.controller.abort()
  imageJob = undefined
  artDirty = false
  artCache.clear()
  revokeImages()
  selectMode()
  setImageRetry()
  $('#more').hidden = true
}
function toolButton(title, fn) {
  const b = document.createElement('button')
  b.textContent = title
  b.className = 'asset-action'
  b.onclick = fn
  return b
}
async function showArt(a, id) {
  a.textContent = '正在读取图片…'
  const uid = owner
  const blob =
    artCache.get(id) ||
    (await asset(uid, id, 'get').catch(() => null)) ||
    (!offline && !temporary && (await extra?.original(id).catch(() => null)))
  if (!a.isConnected || owner !== uid) return
  if (!blob) {
    a.textContent = '原图已删除、尚未同步或暂时无法读取'
    a.className = 'note'
    return
  }
  const url = URL.createObjectURL(blob)
  urls.add(url)
  const img = document.createElement('img'),
    link = document.createElement('a')
  img.className = 'artwork'
  img.alt = '生成的图片'
  img.onload = () => {
    if (a === $('#thread').lastChild)
      $('#thread').scrollTop = $('#thread').scrollHeight
  }
  img.src = url
  if (extra) {
    img.tabIndex = 0
    img.setAttribute('role', 'button')
    img.setAttribute('aria-label', '放大生成的图片')
    img.onclick = () =>
      extra.preview(blob, 'Xwork-' + id + '.' + blob.type.split('/')[1])
    img.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') img.click()
    }
  }
  link.className = 'asset-action'
  link.textContent = '下载图片'
  link.download = 'Xwork-' + id + '.' + (blob.type.split('/')[1] || 'jpg')
  link.href = url
  a.replaceChildren(
    img,
    link,
    toolButton('继续改图', () => {
      if (!busy) chooseImage(blob)
    }),
  )
  const note = document.createElement('div')
  note.className = 'note'
  note.textContent = temporary
    ? '临时图片，请及时下载'
    : '可在我的文件中查看已同步的原图'
  a.append(note)
}
function showSources(a, text) {
  let list
  try {
    list = JSON.parse(text)
  } catch {
    return
  }
  if (!Array.isArray(list)) return
  for (const [i, source] of list.slice(0, 10).entries()) {
    try {
      const url = new URL(source.url)
      if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password
      )
        continue
      const link = document.createElement('a')
      link.href = url.href
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.className = 'source'
      link.textContent =
        '[' + (i + 1) + '] ' + source.title + ' · ' + url.hostname
      a.append(link)
    } catch {}
  }
}
// Stop waiting immediately without cancelling Supabase's shared refresh.
async function tokenFor(signal, withModels = false) {
  if (signal.aborted) throw Error('stopped')
  let cancel, timer
  const interrupted = new Promise((_, reject) => {
    cancel = () => reject(Error('stopped'))
    signal.addEventListener('abort', cancel, { once: true })
    timer = setTimeout(() => {
      reject(Object.assign(Error('auth timeout'), { code: 'AUTH_UNAVAILABLE' }))
    }, 15000)
  })
  try {
    const auth = window.XworkAuth.getToken()
    if (!withModels) return await Promise.race([auth, interrupted])
    const [token] = await Promise.race([
      Promise.all([auth, warm()]),
      interrupted,
    ])
    if (!configured)
      throw Object.assign(Error('models'), {
        code: $('#reauth').hidden ? 'config_unavailable' : 'SESSION_EXPIRED',
      })
    return token
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}
// If a cancel travels more slowly than the next send, that send can replace
// only the exact request this tab already stopped. Never persist credentials.
const stoppedHere = new Map()
function stopKey(lane) {
  return 'xwork.stop.' + owner + '.' + lane
}
function predecessor(lane) {
  if (!live) return
  const key = stopKey(lane)
  let old = stoppedHere.get(key)
  try {
    old ??= JSON.parse(sessionStorage.getItem(key))
  } catch {}
  if (old?.until > Date.now()) return old.id
}
function trackStop(ctrl, id, token, lane) {
  const key = stopKey(lane)
  const stop = () => {
    const old = { id, until: Date.now() + 330000 }
    stoppedHere.set(key, old)
    try {
      sessionStorage.setItem(key, JSON.stringify(old))
    } catch {}
    fetch(gateway + '/v2/chat/cancel', {
      method: 'POST',
      keepalive: true,
      credentials: 'omit',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id }),
      signal: timeoutSignal(12000),
    }).catch(() => {})
  }
  if (ctrl.signal.aborted) throw Error('stopped')
  ctrl.signal.addEventListener('abort', stop, { once: true })
  return () => ctrl.signal.removeEventListener('abort', stop)
}
function offerReplace(conflict, lane) {
  if (
    !live ||
    typeof conflict !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(conflict)
  )
    return
  const button = $('#replace')
  button.hidden = false
  button.textContent =
    lane === 'image' ? '停止旧图片任务并发送' : '停止上一条并发送'
  button.onclick = () => {
    if (busy) return
    const selected = mode === 'generate' || mode === 'edit' ? 'image' : 'text'
    if (selected !== lane) {
      button.hidden = true
      return toast('工具已切换，请重新发送')
    }
    if (!$('#input').value.trim()) return $('#input').focus()
    send(conflict)
  }
}
function setImageRetry(task) {
  retryImage = task
  $('#image-recovery').hidden = !task
  const button = $('#retry-image')
  button.textContent = task
    ? (task.conflict ? '停止旧图片任务并' : '') +
      (task.blob ? '重试改图' : '重试生图')
    : ''
  button.title = task?.q || ''
}
$('#dismiss-image').onclick = () => setImageRetry()
$('#retry-image').onclick = () => {
  if (busy || imageJob || !retryImage) return
  if (!$('#reauth').hidden) return $('#reauth').click()
  drawImage(retryImage.q, retryImage.conflict, retryImage)
}
async function drawImage(q, replaces, retry) {
  if (imageJob) return toast('已有图片正在生成，可以先发送文字消息')
  if (!retry && retryImage && !confirm('开始新的图片任务并放弃上次重试？'))
    return
  setImageRetry()
  state(false)
  $('#more').hidden = true
  const id = crypto.randomUUID(),
    uid = owner,
    blob = retry ? retry.blob : refBlob,
    kind = retry ? retry.kind : mode
  const job = { id, controller: new AbortController(), q, kind, blob }
  imageJob = job
  const marker = ['图片任务', id]
  msgs.push(['我', q], marker)
  if (!retry) {
    $('#input').value = ''
    selectMode()
  }
  render()
  const form = new FormData()
  const previous = replaces || predecessor('image')
  if (previous) form.set('replaces', previous)
  form.set('id', id)
  form.set('kind', kind)
  form.set('prompt', q)
  if (blob) form.set('image', blob, 'input')
  let code, untrack, conflict, timer
  try {
    const token = await tokenFor(job.controller.signal)
    if (imageJob !== job) return
    if (window.XworkAuth.getUser()?.id !== uid) throw Error('account changed')
    untrack = trackStop(job.controller, id, token, 'image')
    timer = setTimeout(() => {
      code = 'timeout'
      job.controller.abort()
    }, 315000)
    const res = await fetch(gateway + '/v2/chat/image', {
      method: 'POST',
      body: form,
      headers: { Authorization: 'Bearer ' + token },
      credentials: 'omit',
      redirect: 'error',
      signal: job.controller.signal,
    })
    if (!res.ok) {
      const error = await res.json().catch(() => ({}))
      code = res.status === 401 ? 'unauthorized' : error.code
      conflict = error.conflict
      throw Error()
    }
    let result
    for (const line of (await res.text()).split('\n')) {
      if (!line.trim()) continue
      const event = JSON.parse(line)
      if (event.type === 'error') {
        code = event.code
        throw Error()
      }
      if (event.type === 'image') result = event
    }
    if (
      !result ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(result.mime)
    )
      throw Error()
    if (imageJob !== job) return
    const picture = new Blob(
      [
        Uint8Array.fromBase64
          ? Uint8Array.fromBase64(result.b64)
          : Uint8Array.from(atob(result.b64), (x) => x.charCodeAt(0)),
      ],
      { type: result.mime },
    )
    // Publish the history reference only after its separate blob transaction
    // finishes. A text reply can still stream and save during the write.
    let keepImage = temporary
    if (!temporary) {
      try {
        await asset(uid, id, 'put', picture)
      } catch (error) {
        // Some WebKit storage modes reject Blob values but support binary data.
        try {
          if (error?.name === 'QuotaExceededError') throw error
          await asset(uid, id, 'put', {
            type: picture.type,
            bytes: await picture.arrayBuffer(),
          })
        } catch {
          keepImage = true
          if (imageJob === job) toast('图片未保存到本机，请立即下载')
        }
      }
      if (imageJob !== job) return
    }
    if (!temporary) extra?.mirror(id, picture)
    if (keepImage) artCache.set(id, picture)
    marker[0] = '图片'
  } catch (e) {
    if (imageJob !== job) return
    if (loginError(code || e?.code)) requireLogin()
    marker[0] = '图片提示'
    marker[1] =
      code === 'timeout'
        ? '生成图片超时，请重试'
        : job.controller.signal.aborted
          ? '已停止生成图片'
          : errors[code || e?.code] || '生成图片失败，请稍后重试'
    const canRestore = !busy && !$('#input').value && !mode
    const stopped = job.controller.signal.aborted && code !== 'timeout'
    // Roll back only this pair. Keep a newer draft separate from the retry.
    const index = msgs.indexOf(marker)
    if (index > 0) msgs.splice(index - 1, 2)
    render(false, true)
    if (canRestore) {
      $('#input').value = q
      selectMode(kind, blob)
      state(false, marker[1])
      if (code === 'image_busy') offerReplace(conflict, 'image')
    } else {
      if (!stopped)
        setImageRetry({
          q,
          kind,
          blob,
          conflict: code === 'image_busy' ? conflict : null,
        })
      toast(marker[1])
    }
  } finally {
    clearTimeout(timer)
    untrack?.()
    if (imageJob === job) {
      imageJob = undefined
      const a = $('#thread').querySelector('[data-job]')
      if (a) {
        delete a.dataset.job
        if (marker[0] === '图片') showArt(a, id)
        else a.textContent = marker[1]
      }
      if (!busy) {
        extra?.repair()
        $('#more').hidden = !continuation()
        extra?.decorate()
      }
      if (busy) artDirty = true
      else snapshot()
      historyStore?.idle?.()
    }
  }
}

const answerRole = (who) =>
  !!who &&
  (who.startsWith('gpt-') || who.startsWith('AI · ') || who === 'ChatGPT')
let extra
let firstVisible = 0
function earlier() {
  if (busy) return toast('回复完成后可展开更早消息')
  const thread = $('#thread'),
    h = thread.scrollHeight,
    top = thread.scrollTop
  const end = firstVisible
  firstVisible = Math.max(0, firstVisible - 60)
  render(false, true, end)
  thread.scrollTop = top + thread.scrollHeight - h
}
const continuation = () => msgs.at(-1)?.[0] === '续写'
function nearEnd(thread) {
  return thread.scrollHeight - thread.clientHeight - thread.scrollTop < 24
}
function render(append = false, keepPosition = false, end) {
  const fragment = document.createDocumentFragment()
  const pictures = []
  const thread = $('#thread')
  const follow = !keepPosition || nearEnd(thread)
  const top = thread.scrollTop
  $('#thread').hidden = !msgs.length
  $('h1').hidden = !!msgs.length
  if (!probe) $('#prompts').hidden = !!msgs.length
  if (end !== undefined) $('#older')?.remove()
  else if (!append) {
    revokeImages()
    $('#thread').replaceChildren()
  }
  if (!append && firstVisible && extra) {
    firstVisible = Math.min(firstVisible, Math.max(0, msgs.length - 60))
    if (firstVisible) {
      const older = toolButton('加载更早消息', earlier)
      older.id = 'older'
      fragment.append(older)
    }
  }
  for (const [who, text] of append
    ? msgs.slice(-1)
    : msgs.slice(firstVisible, end)) {
    const a = document.createElement('article')
    if (who === '设置') continue
    if (who === '附件') {
      fragment.append(a)
      extra?.attachments(a, text)
      continue
    }
    if (who === '续写') {
      a.className = 'note'
      a.textContent = text === 'output_limit' ? '已达到输出上限' : '回复中断'
      fragment.append(a)
      continue
    }
    if (who === '图片' || who === '图片任务' || who === '来源') {
      fragment.append(a)
      if (who === '图片') pictures.push([a, text])
      if (who === '来源') showSources(a, text)
      if (who === '图片任务') {
        a.textContent = '图片任务已中断'
        if (imageJob?.id === text) {
          a.dataset.job = text
          a.replaceChildren(
            '正在生成图片，可继续聊天 ',
            toolButton('停止生图', () => imageJob?.controller.abort()),
          )
        }
      }
      continue
    }
    if (who === '我') a.className = 'user'
    else if (who === '提示' || who === '图片提示') a.className = 'note'
    else {
      let s = document.createElement('small')
      s.textContent = who
      a.append(s)
    }
    a.append(document.createTextNode(text))
    fragment.append(a)
  }
  if (end !== undefined) thread.prepend(fragment)
  else thread.append(fragment)
  for (const [article, id] of pictures) showArt(article, id)
  if (!busy) extra?.decorate(end)
  extra?.resize()
  thread.scrollTop = follow ? thread.scrollHeight : top
}
function state(running, label = '') {
  busy = running
  $('#retry-image').disabled = busy
  $('#status').textContent = temporary
    ? label
      ? '临时 · ' + label
      : '临时对话 · 不保存'
    : label
  $('#send').disabled = busy
  $('#stop').hidden = !busy
  $('#model').disabled = busy
  if (!probe) $('#save').disabled = busy
  extra?.resize()
}

$('#entry').onclick = (e) => {
  if (e.target.closest('button, textarea, input, #reference')) return
  if (window.getSelection()?.isCollapsed === false) return
  $('#input').focus()
}
$('#input').onkeydown = (e) => {
  if (
    !busy &&
    e.key === 'Enter' &&
    !e.shiftKey &&
    !e.isComposing &&
    e.keyCode !== 229
  ) {
    e.preventDefault()
    if (!e.repeat) send()
  }
}
function draft(text) {
  if (busy) return toast('请先停止或等待回复')
  page('chat')
  let t = $('#input')
  t.value = [t.value, text].filter(Boolean).join('\n')
  t.focus()
}
all('#prompts button').forEach(
  (b, i) =>
    (b.onclick = () =>
      draft(
        [
          '帮我写一封简短的邮件，内容是',
          '请把这段话翻译成英文',
          '帮我制定一个东京周末计划',
        ][i],
      )),
)
let activeCheckpoint
let historyStore,
  owner,
  current,
  pinned = false,
  temporary = false,
  savedMessages = new Set(),
  version
function pinLabel() {
  if (probe) return
  $('#save').hidden = temporary
  $('#save').innerHTML = icon('book') + (pinned ? '取消置顶' : '置顶')
  $('#save').setAttribute('aria-pressed', String(pinned))
}
let openTicket = 0,
  listTicket = 0
function reset(row, temp = false, force = false) {
  openTicket++
  if (!force && imageJob)
    return toast('请等待图片完成或停止生图，可继续在这里聊天')
  if (!force && busy) return toast('请先停止或等待回复')
  if (
    !force &&
    !probe &&
    ($('#input').value ||
      refBlob ||
      retryImage ||
      extra?.files().length ||
      (temporary && msgs.length)) &&
    !confirm(
      retryImage
        ? '切换对话会清除图片重试、草稿和临时对话，继续吗？'
        : refBlob
          ? '切换对话会清除参考图、未发送的草稿和临时对话，继续吗？'
          : '未发送的草稿和临时对话会清除，继续吗？',
    )
  )
    return
  clearTools()
  $('#replace').hidden = true
  run++
  current = row?.id || crypto.randomUUID()
  pinned = row?.pinned || false
  version = row?.version
  temporary = temp
  extra?.resetExtras(force)
  msgs = structuredClone(row?.messages ?? [])
  firstVisible = extra ? Math.max(0, msgs.length - 60) : 0
  savedMessages = new Set(msgs)
  $('#stats').hidden = true
  $('#input').value = probe ? '请只回复 OK' : ''
  $('#input').readOnly = probe
  state(false, probe ? '测速 · 不保存' : '')
  pinLabel()
  page()
  render()
  $('#more').hidden = !continuation()
  return true
}
function snapshot(interrupted = false, turnId) {
  if (probe || temporary || !msgs.length || !historyStore) return
  // Pinning and parallel text replies can save while an image is pending.
  // Keep its prompt and placeholder in the UI until we have the actual result.
  const pending = imageJob
    ? msgs.findIndex(([who, id]) => who === '图片任务' && id === imageJob.id)
    : -1
  const messages =
    pending > 0
      ? [...msgs.slice(0, pending - 1), ...msgs.slice(pending + 1)]
      : msgs
  if (!messages.length) return
  const expected = version
  version = crypto.randomUUID()
  const snapshot = structuredClone(messages)
  extra?.resolveRefs(snapshot)
  if (interrupted && answerRole(snapshot.at(-1)?.[0]))
    snapshot.push(['续写', 'interrupted'])
  // A completed image can be inserted before text that was already saved.
  // Pair identity, unlike array length or content, also handles repeated prompts.
  const appended = snapshot.filter((_, i) => !savedMessages.has(messages[i]))
  savedMessages = new Set(messages)
  return historyStore.save(
    {
      id: current,
      version,
      messages: snapshot,
      pinned,
      removed: false,
    },
    expected,
    appended,
    turnId,
  )
}
let historyLimit = 40
function books(rows, oversized) {
  const ticket = ++listTicket
  const store = historyStore
  const cancelled = () => ticket !== listTicket || store !== historyStore
  const visible = extra ? extra.filterRows(rows, oversized) : rows
  if (!extra?.query) return drawBooks(visible, oversized)
  store
    .search(visible, extra.query, cancelled)
    .then((matches) => {
      if (!cancelled()) drawBooks(matches, oversized)
    })
    .catch(() => {
      if (!cancelled()) toast('搜索失败，请重试')
    })
}
function drawBooks(rows, oversized) {
  const frag = document.createDocumentFragment()
  for (const row of rows.slice(0, historyLimit)) {
    const d = document.createElement('div'),
      b = document.createElement('button'),
      s = document.createElement('span')
    b.innerHTML = icon(row.pinned ? 'book' : 'chat')
    s.textContent = row.summary
      ? (row.summary.star ? '★ ' : '') + row.summary.title
      : extra
        ? (extra.meta(row.messages).star ? '★ ' : '') +
          extra.title(row.messages)
        : row.messages[0][1].slice(0, 50)
    if (oversized?.has(row)) s.textContent = '仅本机 · ' + s.textContent
    b.append(s)
    b.onclick = async () => {
      if (row.messages) return reset(row)
      const ticket = ++openTicket,
        store = historyStore,
        turn = run
      try {
        const full = await store.load(row)
        if (ticket === openTicket && store === historyStore && turn === run)
          reset(full)
      } catch {
        if (ticket === openTicket && store === historyStore)
          toast('对话已更新或读取失败，请重试')
      }
    }
    d.append(b)
    const x = document.createElement('button')
    x.className = 'del'
    x.innerHTML = icon('del')
    x.setAttribute('aria-label', '删除对话 ' + s.textContent)
    x.onclick = () => {
      if (offlineNotice()) return
      if (busy || imageJob) return toast('请先停止或等待回复')
      const message =
        owner === 'guest'
          ? '从本机删除这段对话？'
          : '删除这段对话？同步后其他设备也会删除。'
      const warning =
        row.id === current && refBlob ? '未发送的参考图也会清除。' : ''
      if (
        !confirm(
          message +
            warning +
            (extra ? ' 保存在我的文件中的附件需单独删除。' : ''),
        )
      )
        return
      historyStore.save(
        {
          id: row.id,
          version: crypto.randomUUID(),
          messages: [],
          removed: true,
          pinned: false,
        },
        row.version,
      )
      if (row.id === current) {
        reset(null, false, true)
        extra?.saveDraft()
      }
    }
    d.append(x)
    frag.append(d)
  }
  if (rows.length > historyLimit) {
    const next = document.createElement('button')
    next.textContent = '显示更多'
    next.onclick = () => {
      historyLimit += 40
      drawBooks(rows, oversized)
    }
    frag.append(next)
  }
  $('#books').replaceChildren(frag)
}
let recovery,
  submitting,
  explicitLogout = false
function loginError(code) {
  return ['unauthorized', 'SESSION_EXPIRED', 'LOGIN_REQUIRED'].includes(code)
}
function requireLogin() {
  if (live && owner !== 'guest') $('#reauth').hidden = false
}
// Drafts never enter persistent storage or a different account's composer.
function rememberDraft() {
  const text = $('#input').value
  const fallback = !text && !mode && (submitting || imageJob)
  recovery = {
    owner,
    temporary,
    thread: {
      id: current,
      version,
      pinned,
      messages: busy || imageJob ? [...savedMessages] : msgs,
    },
    model: modelPicked ? $('#model').value : '',
    text: text || fallback?.q || '',
    tool: mode || fallback?.kind || '',
    file: refBlob || fallback?.blob,
    retry: retryImage,
    files: extra?.files(),
  }
}
$('#auth-signout').addEventListener('click', () => {
  explicitLogout = true
  recovery = undefined
})
$('#reauth').onclick = async () => {
  if (busy || imageJob) return toast('请先停止或等待当前任务完成')
  const button = $('#reauth')
  if (button.disabled || button.hidden) return
  button.disabled = true
  rememberDraft()
  try {
    await window.XworkAuth.expire()
  } catch {
    toast('暂时无法打开登录，请重试')
  } finally {
    button.disabled = false
  }
}
function account() {
  const id = window.XworkAuth?.getUser()?.id || 'guest'
  if (owner === id) return
  if (live && id === 'guest' && owner && !explicitLogout) rememberDraft()
  explicitLogout = false
  const restore = recovery?.owner === id ? recovery : null
  if (id !== 'guest') recovery = undefined
  submitting = undefined
  $('#reauth').hidden = true
  controller?.abort()
  historyStore?.close()
  const signingIn = live && owner === 'guest' && id !== 'guest'
  const keepTemporary = signingIn && temporary
  const pending = signingIn ? $('#input').value : ''
  const pendingMode = signingIn ? mode : '',
    pendingFile = pendingMode ? refBlob : null
  extra?.accountChange(owner, id)
  owner = id
  sessionEpoch++
  checking = undefined
  configured = false
  modelPicked = false
  $('#model').title = ''
  if (live) {
    $('#model').replaceChildren(
      new Option('默认模型', ''),
      new Option('gpt-6.2-sol'),
      new Option('gpt-5.4-mini'),
    )
    $('#model').options[0].disabled = true
    $('#model').value = ''
    if (owner !== 'guest') warm()
  }
  $('#books').replaceChildren()
  $('#sync').textContent =
    id === 'guest' ? '仅本机 · 登录后同步新对话' : '加载本机记录…'
  reset(null, keepTemporary, true)
  if (live && id === 'guest') {
    historyStore = null
    $('#sync').textContent = '使用主站账号登录'
    $('#status').textContent = '登录后发送'
    return
  }
  if (pending) $('#input').value = pending
  if (pendingMode) selectMode(pendingMode, pendingFile)
  if (restore && !pending && !pendingMode && !temporary) {
    reset(restore.thread, restore.temporary, true)
    if (
      restore.model &&
      [...$('#model').options].some((o) => o.value === restore.model)
    ) {
      $('#model').value = restore.model
      $('#model').title = $('#model').selectedOptions[0]?.title || ''
      modelPicked = true
    }
    $('#input').value = restore.text
    if (restore.tool) selectMode(restore.tool, restore.file)
    if (restore.retry) setImageRetry(restore.retry)
    if (restore.files) extra?.restore(restore.files)
    state(false)
    pinLabel()
  }
  historyStore = window.createHistory?.(id, {
    offline: live ? () => offline : undefined,
    busy: () => busy || !!imageJob,
    current: () => !temporary && current,
    summary: extra?.summaryRow,
    draftID: extra?.draftID,
    windowId: extra?.windowId,
    interrupted: extra?.interrupted,
    unprotected: () => toast('本机暂时无法保存进度，请勿关闭页面'),
    recovered(row, expected) {
      if (current === row.id && version === expected)
        this.received(row, expected)
      else if (
        !busy &&
        !imageJob &&
        !temporary &&
        !$('#input').value &&
        !refBlob &&
        !retryImage &&
        !extra.files().length &&
        !msgs.length
      ) {
        reset(row, false, true)
      }
      toast('已保存到历史，未自动发送')
    },
    staleDelete: () => toast('对话已更新，未删除，请核对后再操作'),
    discard: (key) => {
      asset(id, key, 'delete').catch(() => {})
    },
    status: (text) => ($('#sync').textContent = text),
    list(...args) {
      books(...args)
      extra?.restoreDraft()
    },
    resume(row) {
      if (restore && row && row.id === restore.thread.id) this.received(row)
    },
    received(row, expected) {
      if (current !== row.id || busy || imageJob || row.version === version)
        return
      if (expected !== undefined && expected !== version) return
      if (row.removed) {
        const draft = $('#input').value
        const tool = mode
        const file = refBlob,
          selected = extra?.files()
        reset(null, false, true)
        $('#input').value = draft
        if (tool) selectMode(tool, file)
        if (selected) extra?.restore(selected)
        toast('这段对话已在其他设备删除')
      } else {
        version = row.version
        pinned = row.pinned
        msgs = structuredClone(row.messages)
        firstVisible = extra ? Math.max(0, msgs.length - 60) : 0
        savedMessages = new Set(msgs)
        render()
        $('#more').hidden = !continuation()
        pinLabel()
      }
    },
    fork(original, fork, deleted) {
      if (current === original.id && version === original.version) {
        current = fork.id
        version = fork.version
        if (deleted) {
          // Preserve an in-flight task's actual marker, including its position.
          const kept = new Set(fork.messages)
          const saved = [...savedMessages].filter((_, i) =>
            kept.has(original.messages[i]),
          )
          const remaining = new Set(saved)
          msgs = msgs.filter((m) => !savedMessages.has(m) || remaining.has(m))
          savedMessages = remaining
          pinned = fork.pinned
          pinLabel()
          render()
          $('#more').hidden = busy || !continuation()
        }
      }
      toast(
        deleted ? '原对话已删除，新消息已另存' : '多处同时修改，已保留两份对话',
      )
    },
  })
  if (!historyStore) $('#sync').textContent = '历史组件不可用 · 未保存'
}
$('#new').onclick = () => reset()
if (!probe) {
  $('#temp').onclick = () => reset(null, true)
  $('#sync').onclick = () =>
    owner === 'guest' ? window.XworkAuth?.open() : historyStore?.refresh()
  $('#save').onclick = () => {
    if (offlineNotice()) return
    if (!msgs.length) return toast('先发一条消息，再置顶')
    pinned = !pinned
    pinLabel()
    snapshot()
  }
  window.addEventListener('xwork-auth-change', account)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) activeCheckpoint?.flush()
  })
  window.addEventListener('pagehide', () => {
    if (activeCheckpoint) {
      activeCheckpoint.leaving = true
      activeCheckpoint.flush()
    }
    if (live) {
      if (busy) controller?.abort()
      imageJob?.controller.abort()
    }
    if (busy && !activeCheckpoint && msgs.at(-1)?.[0] !== '我') snapshot(true)
  })
  if (live && window.createExtras) extra = createExtras()
  account()
  if (live) setupConnectivity()
} else reset()
const errors = {
  invalid_file: '附件格式不支持',
  budget: 'AI 预算不足，请联系管理员或等待额度重置',
  unpriced: '当前模型或本期用量未定价，请联系管理员',
  search_limit: '今日搜索上限已用完',
  storage_full: '附件空间不足',
  limit: '本次额度已用完',
  duplicate: '这条消息已经提交',
  busy: '同一账号有未结束的回复，可等待或停止后发送',
  cancelled: '已停止，草稿已保留',
  capacity: '同时使用的人较多，请稍后再试',
  timeout: '等待模型超时',
  unauthorized: live ? '请重新登录' : '试用连接已失效',
  SESSION_EXPIRED: '登录已过期，请重新登录',
  config_unavailable: '模型列表加载失败，请重试或手动选模型',
  AUTH_UNAVAILABLE: '登录服务暂时不可用，请重试',
  disabled: '聊天权限未开通或已暂停',
  EMAIL_NOT_VERIFIED: '请先验证登录邮箱',
  identity_conflict: '账号信息已变更，请联系管理员',
  provider_429: '上游限流，请稍后再试',
  context: '上下文超限，请新建对话',
  too_large: '消息过长，请缩短后再发',
  output_limit: '本段已结束，可继续生成',
  image_busy: '同一账号有未结束的图片任务，可等待或停止后发送',
  invalid_image: '参考图格式不正确，请重新选择',
  image_limit: '今日图片额度已用完',
  image_400: '图片请求未通过，请调整描述或参考图',
  image_403: '图片接口无权访问，请联系管理员',
  image_429: '图片接口繁忙或额度不足',
  tool_disabled: '此工具已停用，请联系管理员',
  search_empty: '没有找到相关网页，请更换关键词',
  search_failed: '联网搜索失败，请稍后重试',
  interrupted: '连接中断',
  empty: '未收到文字',
  model_denied: '模型不可用',
  probe_only: '当前仅允许固定测速短句',
}
// Match the original serialized UTF-8 limit without repeatedly encoding
// a shrinking conversation. Each retained pair adds two separating commas.
function trimContext(input, limit) {
  const { messages } = input
  if (messages.length <= 1) return false
  const encoder = new TextEncoder()
  const size = (value) => encoder.encode(JSON.stringify(value)).length
  let used = size({ ...input, messages: [messages.at(-1)] })
  for (let i = messages.length - 3; i >= 0; i -= 2) {
    used += size(messages[i]) + size(messages[i + 1]) + 2
    if (used > limit) {
      messages.splice(0, i + 2)
      return true
    }
  }
  return false
}
async function send(replaces, retryId) {
  if (offlineNotice()) return
  const start = performance.now()
  if (busy) return
  if (!$('#reauth').hidden) return $('#reauth').click()
  let q = $('#input').value.trim()
  if (extra?.storageOnly()) return extra.saveOnly()
  if (!q && extra?.files().length) q = '请分析这次附加的内容。'
  if (!q) return $('#input').focus()
  if (live && owner === 'guest') {
    await window.XworkAuth?.ready
    if (busy || $('#input').value.trim() !== q) return
    if (owner === 'guest') return window.XworkAuth?.open()
  }
  if (extra && q.length > 32768) {
    if (!extra.convertLong(q)) return
    q = '请阅读并处理所附长文本中的请求。'
  }
  if (q.length > 4000 && (mode === 'generate' || mode === 'edit'))
    return toast('图片描述最多 4000 字，请缩短后发送')
  if (q.length <= 4000) extra?.route(q)
  retryId ??= extra?.retryFor(q)
  extra?.hideRetry()
  $('#replace').hidden = true
  if (mode === 'generate' || mode === 'edit') return drawImage(q, replaces)
  const web = mode === 'search' || !!extra?.always()
  const batch = extra?.take() || []
  const ephemeral = temporary
  submitting = { q, kind: web ? 'search' : '' }
  if (web) selectMode()
  $('#more').hidden = true
  const turn = ++run
  let model = $('#model').value
  const messages = []
  const depth = extra ? 48 : 12
  if (!probe) {
    for (let i = msgs.length - 1; i > 0 && messages.length < depth; i--) {
      if (answerRole(msgs[i][0]) && msgs[i - 1][0] === '我') {
        messages.unshift(
          {
            role: 'user',
            content: msgs[i - 1][1].slice(extra ? -32768 : -8192),
          },
          { role: 'assistant', content: msgs[i][1].slice(-8192) },
        )
        i--
      }
    }
  }
  let clipped = messages.length === depth && msgs.length > depth
  messages.push({ role: 'user', content: q })
  const input = {
    id: retryId || crypto.randomUUID(),
    model,
    messages,
    ...(web ? { web: true } : {}),
    ...(extra?.agent() ? { persona: extra.agent() } : {}),
    replaces: replaces || predecessor('text'),
  }
  if (trimContext(input, extra ? 170000 : 65000)) clipped = true
  const ctrl = new AbortController()
  controller = ctrl
  const protection =
    live && !probe && !ephemeral && extra
      ? historyStore?.checkpoint?.(current, version, q, batch.length > 0)
      : null
  activeCheckpoint = protection
  state(true, '正在发送…')
  $('#stats').hidden = true
  if (!probe) $('#input').value = ''
  if (probe) msgs = []
  const filesPair = batch.length
    ? ['附件', JSON.stringify(batch.map(extra.summary))]
    : null
  if (filesPair) msgs.push(filesPair)
  msgs.push(['我', q])
  extra?.saveDraft()
  render(filesPair ? false : !probe)
  let assistant,
    stoppedByUser = false,
    untrack,
    timer,
    reader,
    conflict,
    sources,
    first,
    prep,
    dispatched = false,
    receivedHeaders = false,
    ended = false,
    label = '',
    code
  // The first piece is rendered immediately. Coalesce later scroll and DOM
  // writes without delaying the transcript, error recovery, or the final text.
  let frame = 0,
    pendingText = '',
    timing = false,
    preparedAt,
    acceptedAt,
    visibleAt,
    reportToken,
    replyNode
  const flushText = () => {
    frame = 0
    if (turn !== run || !pendingText) return
    const content = pendingText
    pendingText = ''
    const thread = $('#thread')
    if (!replyNode?.isConnected) return
    const follow = nearEnd(thread)
    replyNode.appendData(content)
    if (follow) thread.scrollTop = thread.scrollHeight
  }
  try {
    const headers = { 'Content-Type': 'application/json' }
    if (live) {
      const awaitingDefault = !configured && !modelPicked
      if (awaitingDefault) state(true, '正在加载默认模型…')
      const token = await tokenFor(ctrl.signal, awaitingDefault)
      if (turn !== run || owner !== window.XworkAuth.getUser()?.id) return
      if (awaitingDefault) input.model = model = $('#model').value
      if (batch.length) {
        state(true, '正在处理附件…')
        try {
          input.parts = await extra.prepare(batch, ctrl.signal, ephemeral)
          if (turn !== run || ctrl.signal.aborted) throw Error('stopped')
          filesPair[1] = JSON.stringify(batch.map(extra.summary))
          if (ephemeral) extra.refreshFiles()
          else extra.upload(batch)
          state(true, '正在发送…')
        } catch (e) {
          if (turn === run && !ctrl.signal.aborted)
            toast(e.message || '附件处理失败')
          throw e
        }
      }
      // Overlap the initial local write with auth and attachment preparation.
      if (protection) await protection.initial
      if (turn !== run || ctrl.signal.aborted) throw Error('stopped')
      untrack = trackStop(ctrl, input.id, token, 'text')
      headers.Authorization = 'Bearer ' + token
    } else headers['X-Xwork-Chat'] = '1'
    timer = setTimeout(() => {
      code = 'timeout'
      ctrl.abort()
    }, 315000)
    dispatched = true
    preparedAt = Math.round(performance.now() - start)
    reportToken = headers.Authorization
    const res = await fetch(gateway + '/v2/chat/stream', {
      method: 'POST',
      headers,
      redirect: 'error',
      credentials: 'omit',
      body: JSON.stringify(input),
      signal: ctrl.signal,
    })
    receivedHeaders = true
    if (turn !== run) return
    if (res.ok && live && !offline) reportGateway()
    if (!res.ok) {
      if (live && res.status >= 500) reportGateway('聊天服务暂不可用')
      const error = await res.json().catch(() => ({}))
      code = res.status === 401 ? 'unauthorized' : error.code
      conflict = error.conflict
      if (live && code === 'model_denied') warm()
      throw Error('rejected')
    }
    // getReader works even when WebKit lacks async iteration on ReadableStream.
    const decoder = new TextDecoder()
    reader = res.body?.getReader?.()
    let chunk = reader ? '' : await res.text()
    for (;;) {
      const { done, value } = reader ? await reader.read() : { done: true }
      if (turn !== run) return
      if (ctrl.signal.aborted) throw Error('stopped')
      chunk += done
        ? decoder.decode() + '\n'
        : decoder.decode(value, { stream: true })
      const rows = chunk.split('\n')
      chunk = rows.pop()
      for (const row of rows) {
        if (!row.trim()) continue
        const ev = JSON.parse(row)
        if (ev.type === 'error') {
          code = ev.code
          throw Error('stream')
        }
        if (ev.type === 'searching') state(true, '正在搜索网页…')
        if (ev.type === 'sources') {
          sources = ev.items
          state(true, '正在整理 ' + sources.length + ' 条来源…')
        }
        if (ev.type === 'accepted') {
          acceptedAt = Math.round(performance.now() - start)
          prep = ev.prep
          timing =
            !!ev.timing && live && !probe && !ephemeral && !document.hidden
          state(true, '正在等待 ' + model + '…')
        }
        if (ev.type === 'delta') {
          if (!assistant) {
            first = Math.round(performance.now() - start)
            assistant = [
              model.startsWith('gpt-') ? model : 'AI · ' + model,
              ev.text,
            ]
            msgs.push(assistant)
            protection?.update(assistant)
            render(true, true)
            state(true, '正在回复…')
            replyNode = $('#thread').lastChild.lastChild
            if (timing)
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  if (turn === run && !document.hidden)
                    visibleAt = Math.round(performance.now() - start)
                }),
              )
            if (live && !probe) continue
            const stats = $('#stats')
            stats.hidden = false
            stats.textContent =
              '首段到达 ' +
              first +
              ' ms · 服务准备 ' +
              prep +
              ' ms · 模型首段 ' +
              ev.first +
              ' ms'
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                if (run !== turn) return
                const paint = Math.round(performance.now() - start)
                stats.textContent =
                  model +
                  ' · 首字显示约 ' +
                  paint +
                  ' ms · 首段到达 ' +
                  first +
                  ' ms · 服务准备 ' +
                  prep +
                  ' ms · 模型首段 ' +
                  ev.first +
                  ' ms'
              })
            })
          } else {
            assistant[1] += ev.text
            protection?.update(assistant)
            pendingText += ev.text
            if (!frame) frame = requestAnimationFrame(flushText)
          }
        }
        if (ev.type === 'done') ended = true
      }
      if (done) break
    }
    if (!ended || !assistant) {
      code = 'interrupted'
      throw Error('stream')
    }
    if (clipped) label = '已使用最近的完整对话轮次'
    else if (!live || probe) label = '已完成'
  } catch (e) {
    if (turn !== run) return
    stoppedByUser = ctrl.signal.aborted && code !== 'timeout'
    if (live && dispatched && !receivedHeaders && !stoppedByUser)
      checkConnection()
    if (loginError(code || e?.code)) requireLogin()
    label =
      code === 'timeout'
        ? errors.timeout
        : ctrl.signal.aborted
          ? '已停止'
          : errors[code || e?.code] || '连接失败，请稍后重试'
    // Before headers the gateway may already have reserved this ID. Reuse
    // it for explicit retry instead of cancelling and charging a new ID.
    if (untrack && receivedHeaders && (!code || code === 'interrupted'))
      ctrl.abort()
    if (!assistant) {
      if (filesPair) {
        const at = msgs.indexOf(filesPair)
        if (at >= 0) msgs.splice(at, 1)
        extra.restore(batch)
      }
      if (!probe && $('#input').value) {
        // Keep the earlier question available to copy. Never overwrite the next draft.
        msgs.push(['提示', label])
      } else {
        msgs.pop()
        if (web && !extra?.always()) selectMode('search')
        if (!probe) $('#input').value = q
        if (code === 'busy') offerReplace(conflict, 'text')
      }
      render()
    }
  } finally {
    clearTimeout(timer)
    reader?.releaseLock()
    untrack?.()
    if (frame) cancelAnimationFrame(frame)
    flushText()
    if (timing && reportToken && first != null && ended) {
      const account = owner,
        revision = sessionEpoch
      setTimeout(() => {
        if (
          !visibleAt ||
          account !== owner ||
          revision !== sessionEpoch ||
          busy
        )
          return
        fetch(gateway + '/v2/chat/timing', {
          method: 'POST',
          headers: {
            Authorization: reportToken,
            'Content-Type': 'application/json',
          },
          credentials: 'omit',
          priority: 'low',
          redirect: 'error',
          signal: timeoutSignal(4000),
          body: JSON.stringify({
            id: input.id,
            prepare: preparedAt,
            accepted: acceptedAt,
            arrival: first,
            paint: visibleAt,
          }),
        }).catch(() => {})
      }, 350)
    }
    if (activeCheckpoint === protection) activeCheckpoint = undefined
    if (turn !== run) protection?.finish(null, false)
    if (turn === run) {
      submitting = undefined
      const resumable = assistant && !ended && !stoppedByUser
      state(false, resumable ? '' : label)
      if (assistant && sources) {
        msgs.push(['来源', JSON.stringify(sources)])
        render(true, true)
      }
      if (resumable) {
        msgs.push(['续写', code === 'output_limit' ? code : 'interrupted'])
        render(true, true)
      }
      $('#more').hidden = !continuation()
      const saved =
        (assistant || artDirty) && !protection?.leaving
          ? snapshot(false, protection?.id)
          : null
      // Keep an uncertain question if a newer draft already owns the composer.
      const keep =
        protection?.leaving ||
        (!assistant &&
          !stoppedByUser &&
          dispatched &&
          !conflict &&
          $('#input').value.trim() !== q)
      protection?.finish(saved, !keep)

      if (
        !assistant &&
        !stoppedByUser &&
        !conflict &&
        $('#reauth').hidden &&
        (!dispatched || (!receivedHeaders && !code) || code === 'capacity')
      )
        extra?.offerRetry(q, input.id)
      extra?.repair()
      extra?.decorate()
      extra?.saveDraft()
      extra?.resize()
      if (assistant && ended) {
        extra?.releaseParts()
        extra?.titleJob()
      }
      artDirty = false
      historyStore?.idle?.()
    }
  }
}
$('#more').onclick = () => {
  if (offlineNotice()) return
  if (busy) return
  if ($('#input').value || mode) return toast('请先清空草稿并取消工具选择')
  $('#input').value = '请紧接上次中断的位置继续，避免重复已经输出的内容。'
  send()
}
$('#send').onclick = () => send()
$('#stop').onclick = () => {
  if (busy) controller.abort()
}

// Some keyboards change only the visible area and can also pan the page.
function watchChatViewport() {
  const viewport = window.visualViewport
  const input = $('#input')
  const root = document.documentElement
  const thread = $('#thread')
  if (!navigator.maxTouchPoints && !matchMedia('(pointer: coarse)').matches)
    return
  let frame = 0
  let timers = []
  function update() {
    frame = 0
    const height = Math.floor(viewport?.height ?? window.innerHeight)
    if (!height || Math.abs((viewport?.scale ?? 1) - 1) > 0.01) return
    const top = Math.max(0, Math.round(viewport?.offsetTop || 0))
    const follow = height < root.clientHeight - 1 || top > 0
    const editing = document.activeElement === input
    const atEnd =
      !thread.hidden &&
      thread.scrollHeight - thread.clientHeight - thread.scrollTop < 4
    root.toggleAttribute('data-chat-viewport', follow)
    root.toggleAttribute('data-chat-short', editing && height < 460)
    root.toggleAttribute('data-chat-tight', editing && height < 335)
    if (follow) {
      root.style.setProperty('--chat-height', height + 'px')
      root.style.setProperty('--chat-top', top + 'px')
    }
    extra?.resize()
    if (atEnd) thread.scrollTop = thread.scrollHeight
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update)
  }
  function settle() {
    schedule()
    timers.forEach((timer) => clearTimeout(timer))
    timers = [120, 360, 700].map((ms) => setTimeout(schedule, ms))
  }
  viewport?.addEventListener('resize', schedule)
  viewport?.addEventListener('scroll', schedule)
  for (const event of ['resize', 'orientationchange', 'pageshow'])
    window.addEventListener(event, settle)
  input.addEventListener('focus', settle)
  input.addEventListener('blur', settle)
  input.addEventListener('click', settle)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) settle()
  })
  schedule()
}
watchChatViewport()
