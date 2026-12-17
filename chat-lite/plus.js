// The classic script shares the existing editor bindings. No parser or file request
// runs on startup. The module is mounted only on the authenticated site's UI.
function createExtras() {
  const el = (tag, text, cls) => {
    const n = document.createElement(tag)
    if (text != null) n.textContent = text
    if (cls) n.className = cls
    return n
  }
  const action = (name, fn, cls) => {
    const n = el('button', name, cls)
    n.type = 'button'
    n.onclick = async (e) => {
      if (n.disabled) return
      n.disabled = true
      try {
        await fn(e)
      } catch (error) {
        toast(error.message || '操作失败，请重试')
      } finally {
        n.disabled = false
      }
    }
    return n
  }
  const field = (placeholder, value = '', tag = 'input') => {
    const i = el(tag)
    i.placeholder = placeholder
    i.setAttribute('aria-label', placeholder)
    i.value = value
    return i
  }
  const option = (choices, v) => {
    const n = el('select')
    for (const [k, label] of choices) n.add(new Option(label, k))
    n.value = v
    return n
  }
  const pick = (title, fn) => {
    const b = action('', fn, 'tiny')
    b.title = title
    b.setAttribute('aria-label', title)
    return b
  }
  const parse = (s, d = {}) => {
    try {
      const v = JSON.parse(s)
      return v && typeof v === 'object' && Array.isArray(v) === Array.isArray(d)
        ? v
        : d
    } catch {
      return d
    }
  }
  const meta = (list = msgs) => parse(list.find((p) => p[0] === '设置')?.[1])
  const title = (list) =>
    meta(list).title ||
    list.find((p) => p[0] === '我')?.[1]?.slice(0, 50) ||
    '未命名对话'
  const input = $('#input'),
    dialog = el('dialog', null, 'sheet'),
    body = el('div', null, 'sheet-body'),
    caption = el('strong'),
    head = el('div', null, 'sheet-head')
  head.append(
    caption,
    action('关闭', () => dialog.close()),
  )
  dialog.append(head, body)
  document.body.append(dialog)
  // Backdrop clicks target the dialog itself, just like clicks on its padding.
  function dismissOnBackdrop(panel) {
    let startedOutside = false
    function outside(event) {
      if (panel.classList.contains('photo-view'))
        return event.target.matches('.photo-scroll, .sheet-body, .photo-view')
      if (event.target !== panel) return false
      const rect = panel.getBoundingClientRect()
      return (
        event.clientX < rect.left ||
        event.clientX >= rect.right ||
        event.clientY < rect.top ||
        event.clientY >= rect.bottom
      )
    }
    panel.addEventListener('pointerdown', (event) => {
      startedOutside = event.isPrimary && event.button === 0 && outside(event)
    })
    panel.addEventListener('pointercancel', () => (startedOutside = false))
    panel.addEventListener('click', (event) => {
      const dismiss = startedOutside && outside(event)
      startedOutside = false
      if (dismiss) panel.close()
    })
  }
  dismissOnBackdrop(dialog)
  dismissOnBackdrop($('#auth-dialog'))
  const show = (name, ...content) => {
    caption.textContent = name
    body.replaceChildren(...content)
    if (!dialog.open) dialog.showModal()
  }
  const close = () => dialog.close()
  const note = (text) => el('p', text, 'explain')
  const signed = () => {
    if (owner === 'guest') {
      close()
      window.XworkAuth.open()
      return false
    }
    return true
  }
  const locked = () => {
    if (offlineNotice()) return true
    if (busy || imageJob) {
      toast('请先等待回复完成')
      return true
    }
    return false
  }
  const tag = () => 'xwork.composer.v3.' + owner
  let files = [],
    rows = [],
    over,
    filter = '',
    query = '',
    prefs = {},
    agent,
    settings = {},
    draftRequested = false,
    autoTitle = '',
    tempFiles = new Map()
  const defaults = { auto: true, always: false }
  const prefsKey = () => 'xwork.prefs.v3.' + owner
  function preference(changes) {
    Object.assign(prefs, changes)
    try {
      localStorage.setItem(prefsKey(), JSON.stringify({ auto: prefs.auto }))
      if (!temporary && 'always' in changes)
        localStorage.setItem(
          prefsKey() + '.' + current,
          changes.always ? '1' : '0',
        )
    } catch {}
    updateHint()
  }
  function theme(value) {
    document.documentElement.classList.toggle('night', value === 'dark')
    $('meta[name="theme-color"]')?.setAttribute(
      'content',
      value === 'dark' ? '#151b1b' : '#00554d',
    )
    try {
      localStorage.setItem('xwork.theme', value)
    } catch {}
  }
  try {
    theme(localStorage.getItem('xwork.theme') || 'light')
  } catch {}
  // Installation is optional. Keep the live composer and session in place.
  const standalone = matchMedia('(display-mode: standalone)')
  let installEvent,
    installed = false
  const install = action('安装 Chat', async () => {
    if (installEvent) {
      const event = installEvent
      installEvent = null
      try {
        await event.prompt()
        return
      } catch {
        // A browser can revoke a previously offered installation prompt.
      }
    }
    show(
      '安装 Xwork Chat',
      el('strong', 'iPhone 或 iPad'),
      note('用 Safari 打开此页，点“分享” → “添加到主屏幕”。如果有“作为网页 App 打开”，请开启后点“添加”。'),
      el('strong', 'Android 或电脑'),
      note('打开浏览器菜单，选择“安装应用”或“添加到主屏幕”。电脑也可以使用地址栏的安装图标。'),
      note('请先联网打开并登录。离线时可查看本机已有的对话，发送和同步需要联网。'),
    )
  })
  install.id = 'install-chat'
  $('#site-links').append(install)
  function updateInstall() {
    install.hidden =
      installed || standalone.matches || navigator.standalone === true
  }
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    installEvent = event
  })
  window.addEventListener('appinstalled', () => {
    installed = true
    installEvent = null
    updateInstall()
  })
  standalone.addEventListener?.('change', updateInstall)
  updateInstall()
  const errorText = {
    storage_full: '文件空间不足，请先清理文件',
    tool_disabled: '此功能尚未开放',
    missing_file: '文件已删除或无权访问',
    invalid_file: '文件格式或大小不支持',
    invalid_share: '分享链接无效',
  }
  async function api(payload, signal, blob, name, art) {
    if (offline) throw Error('当前离线，联网后再操作')
    const epoch = sessionEpoch
    const token = await tokenFor(signal || timeoutSignal(15000))
    if (epoch !== sessionEpoch || owner !== window.XworkAuth.getUser()?.id)
      throw Error('账号已更换')
    const r = await fetch(gateway + '/v2/chat/' + (blob ? 'upload' : 'files'), {
      method: 'POST',
      priority: blob ? 'low' : 'auto',
      credentials: 'omit',
      redirect: 'error',
      signal: signal || timeoutSignal(65000),
      headers: {
        Authorization: 'Bearer ' + token,
        ...(blob
          ? {
              ...(art ? { 'X-Xwork-Art': art } : {}),
              'X-Xwork-File': encodeURIComponent(name),
              'X-Xwork-Size': String(blob.size),
              'Content-Type': 'application/octet-stream',
            }
          : { 'Content-Type': 'application/json' }),
      },
      body: blob || JSON.stringify(payload),
    })
    if (r.status === 401 && epoch === sessionEpoch) requireLogin()
    if (!r.ok) {
      const e = await r.json().catch(() => ({}))
      throw Error(errorText[e.code] || '文件或设置处理失败，请重试')
    }
    const result = await (payload?.action === 'get' ? r.blob() : r.json())
    if (epoch !== sessionEpoch) throw Error('账号已更换')
    return result
  }
  const folderAllowed = 'webkitdirectory' in document.createElement('input')
  const fileBar = el('div', null, 'filebar'),
    chip = el('button', null, 'context-chip')
  $('#entry').prepend(chip, fileBar)
  function updateHint() {
    const info = []
    if (agent) info.push(agent.name)
    if (prefs.always) info.push('持续联网')
    const ratio = usage()
    if (ratio >= 90) info.push('上下文 ' + ratio + '%')
    chip.hidden = !info.length
    chip.textContent = info.join(' · ')
  }
  const usage = () =>
    msgs.filter((p) => answerRole(p[0])).length >= 24
      ? 100
      : Math.min(
          100,
          Math.round(
            100 *
              Math.max(
                new TextEncoder().encode(
                  JSON.stringify(
                    msgs.filter((p) => p[0] === '我' || answerRole(p[0])),
                  ),
                ).length / 170000,
                msgs.filter((p) => answerRole(p[0])).length / 24,
              ),
          ),
        )
  chip.onclick = () => menu()
  function saveDraft() {
    if (!owner || owner === 'guest' || temporary) return
    try {
      if (!input.value && !files.length && !mode)
        return sessionStorage.removeItem(tag())
      sessionStorage.setItem(
        tag(),
        JSON.stringify({
          text: input.value,
          id: current,
          tool: mode === 'edit' ? '' : mode,
          files: files
            .map(canonical)
            .filter((f) => f.id && !localKey(f.id))
            .map(summary),
        }),
      )
    } catch {}
  }
  input.addEventListener('input', saveDraft)
  window.addEventListener('pagehide', saveDraft)
  function accountChange(old, id) {
    interrupted([])
    pendingFiles.clear()
    remoteIds.clear()
    needsRepair = false
    clearTimeout(repairTimer)
    uploads = Promise.resolve()
    releasePreview()
    if (old) {
      try {
        sessionStorage.removeItem('xwork.composer.v3.' + old)
      } catch {}
    }
    close()
    body.replaceChildren()
    rows = []
    filter = ''
    filterBox.value = ''
    query = ''
    search.value = ''
    settings = {}
    agent = null
    autoTitle = ''
    prefs = { ...defaults }
    try {
      Object.assign(
        prefs,
        JSON.parse(localStorage.getItem('xwork.prefs.v3.' + id)),
      )
    } catch {}
    draftRequested = !old || old === 'guest'
    if (id === 'guest') clear()
  }
  function restoreDraft() {
    if (
      !draftRequested ||
      owner === 'guest' ||
      temporary ||
      busy ||
      msgs.length ||
      input.value ||
      files.length
    )
      return
    draftRequested = false
    try {
      const draft = JSON.parse(sessionStorage.getItem(tag()))
      if (!draft) return
      const row = rows.find((r) => r.id === draft.id)
      if (row) reset(row, false, true)
      input.value = draft.text || ''
      if (draft.tool) selectMode(draft.tool)
      files = draft.files || []
      paintFiles()
    } catch {}
  }
  function clear() {
    releaseThumbs()
    hideRetry()
    pinnedFiles = []
    pinBar.hidden = true
    discardWarmup()
    lastParts = null
    files = []
    tempFiles.clear()
    fileBar.replaceChildren()
    autoTitle = ''
    agent = null
    updateHint()
  }
  function resetExtras(force) {
    reviewButton.hidden = temporary || !unfinished.length
    clear()
    prefs.always = !!settings.defaultSearch
    try {
      const setting = localStorage.getItem(prefsKey() + '.' + current)
      if (setting !== null) prefs.always = setting === '1'
    } catch {}
    updateHint()
    $('#send').setAttribute('aria-label', '发送')
    if (!force && owner !== 'guest')
      try {
        sessionStorage.removeItem(tag())
      } catch {}
  }
  const ext = (name) => name.split('.').pop().toLowerCase()
  const supported =
    /\.(?:png|jpe?g|webp|gif|avif|heic|heif|pdf|docx?|xlsx?|pptx?|xml|json|csv|txt|md|log|tsv|html?|css|js|py|ts|rtf|mp3|ogg|wav|m4a|aac|flac|zip|7z|tar|gz)$/i
  const isImage = (name) =>
    /\.(?:png|jpe?g|webp|gif|avif|heic|heif)$/i.test(name)
  const stored = (name) =>
    /\.(?:mp3|ogg|wav|m4a|aac|flac|zip|7z|tar|gz|doc|xls|ppt)$/i.test(name)
  const summary = ({ id, name, size }) => ({ id, name, size })
  const sizeLabel = (n) =>
    n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB'
  function paintFiles() {
    const thread = $('#thread'),
      follow = nearEnd(thread)
    hideRetry()
    releaseThumbs()
    pinBar.hidden = !pinnedFiles.length
    pinBar.textContent = files.length
      ? '本次仅使用新附件 · 取消固定 ×'
      : '已固定 ' + pinnedFiles.length + ' 个附件 · 每次追问附带 ×'
    $('#send').setAttribute(
      'aria-label',
      storageOnly() ? '保存到我的文件' : '发送',
    )
    resize()
    fileBar.replaceChildren(
      ...files.map((f) => {
        const b = action(
          (stored(f.name) ? '仅保存 · ' : '') + f.name + ' ×',
          () => {
            files = files.filter((x) => x !== f)
            warmFiles()
            paintFiles()
          },
        )
        b.title = f.name + ' · ' + sizeLabel(f.size)
        if (!isImage(f.name)) return b
        const wrap = el('span', null, 'thumb-wrap')
        const open = pick('预览 ' + f.name, async () =>
          preview(await materialize(f), f.name),
        )
        open.textContent = '查看'
        if (f.file && !/\.hei[cf]$/i.test(f.name)) {
          const img = el('img')
          img.alt = ''
          const url = URL.createObjectURL(f.file)
          thumbs.add(url)
          img.src = url
          img.onerror = () => (open.textContent = '查看')
          open.replaceChildren(img)
        }
        wrap.append(open, b)
        return wrap
      }),
    )
    if (follow) thread.scrollTop = thread.scrollHeight
    saveDraft()
  }
  function addFiles(items) {
    if (busy || !items.length) return
    if (refBlob || mode === 'generate') return toast('请先取消当前图片工具')
    const next = files.concat(items)
    if (next.length > 100 || next.reduce((n, f) => n + f.size, 0) > 52428800)
      return toast('每次最多 100 个文件，合计 50 MB')
    if (temporary && items.some((f) => stored(f.name)))
      return toast('临时聊天不保存附件，请选图片或可解析文档')
    files = next
    warmFiles()
    paintFiles()
    close()
    page()
  }
  function accept(list) {
    if (offlineNotice()) return
    if (!signed()) return
    const all = Array.from(list)
    const valid = all.filter((f) => f.size && supported.test(f.name))
    if (valid.length !== all.length)
      toast('已跳过空文件或不支持的格式，视频暂未开放')
    addFiles(
      valid.map((file) => ({
        name: file.webkitRelativePath || file.name,
        file,
        size: file.size,
      })),
    )
  }
  function picker(folder) {
    const n = el('input')
    n.type = 'file'
    n.multiple = true
    n.hidden = true
    if (folder) n.setAttribute('webkitdirectory', '')
    n.onchange = () => {
      accept(n.files)
      n.value = ''
    }
    document.body.append(n)
    return n
  }
  const openFile = picker(false),
    openFolder = picker(true)
  input.addEventListener(
    'paste',
    (e) => {
      if (!live || busy || mode === 'edit' || !e.clipboardData?.files?.length)
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      accept(e.clipboardData.files)
    },
    true,
  )
  $('#chat').addEventListener('dragover', (e) => e.preventDefault())
  $('#chat').addEventListener('drop', (e) => {
    e.preventDefault()
    accept(e.dataTransfer.files)
  })
  async function materialize(f, signal) {
    f = canonical(f)
    if (f.file) return f.file
    if (localKey(f.id)) {
      const task = pendingFiles.get(f.id)
      if (!task) throw Error('上次上传未完成，请重新选择文件')
      return task.file.file
    }
    if (tempFiles.has(f.id)) return tempFiles.get(f.id)
    const timeout = timeoutSignal(65000)
    const blob = await api(
      { action: 'get', ids: [f.id] },
      signal && AbortSignal.any
        ? AbortSignal.any([signal, timeout])
        : signal || timeout,
    )
    return new File([blob], f.name, {
      type:
        {
          png: 'image/png',
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          webp: 'image/webp',
        }[ext(f.name)] || blob.type,
    })
  }
  const download = (blob, name) => {
    const a = el('a')
    a.download = name.split('/').pop()
    a.href = URL.createObjectURL(blob)
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60000)
  }
  // Local handles keep the composer and the transcript usable during upload.
  // Never submit the Blob, local handle or cache to a different account.
  const pendingFiles = new Map(),
    remoteIds = new Map()
  let uploads = Promise.resolve(),
    pinnedFiles = [],
    lastParts,
    repairTimer,
    needsRepair = false
  window.addEventListener('beforeunload', (event) => {
    if ([...pendingFiles.values()].some((task) => task.active)) {
      event.preventDefault()
      event.returnValue = true
    }
  })
  const localKey = (id) => typeof id === 'string' && id.startsWith('local:')
  const canonical = (f) =>
    remoteIds.has(f.id) ? { ...f, id: remoteIds.get(f.id) } : f
  const refsKey = (batch) => JSON.stringify(batch.map((f) => canonical(f).id))
  const storageOnly = () =>
    files.length > 0 && files.every((f) => stored(f.name))
  function convertLong(q) {
    if (
      mode === 'generate' ||
      mode === 'edit' ||
      q.length > 97000 ||
      files.length >= 100
    ) {
      toast('文字超出容量，请拆分后发送，原文已保留')
      return false
    }
    const file = new File([q], '长文本.txt', { type: 'text/plain' })
    const before = files.length
    addFiles([{ file, size: file.size, name: file.name }])
    return files.length > before
  }
  async function saveOnly() {
    if (busy || temporary) return
    const epoch = sessionEpoch
    const batch = files.slice()
    state(true, '仅保存到我的文件…')
    const ctrl = (controller = new AbortController())
    try {
      for (const f of batch) {
        if (!f.id)
          Object.assign(f, await api(null, ctrl.signal, f.file, f.name))
        if (epoch !== sessionEpoch) return
        files = files.filter((x) => x !== f)
        paintFiles()
      }
      toast('已保存到我的文件，未调用模型')
    } catch (e) {
      if (epoch === sessionEpoch)
        toast(ctrl.signal.aborted ? '已停止保存' : e.message)
    } finally {
      if (epoch === sessionEpoch) state(false)
    }
  }
  function resolveRefs(list) {
    let changed = false
    for (const pair of list) {
      if (pair[0] !== '附件' || !pair[1].includes('local:')) continue
      const batch = parse(pair[1], [])
      if (!batch.some((f) => remoteIds.has(f?.id))) continue
      pair[1] = JSON.stringify(batch.map(canonical))
      changed = true
    }
    return changed
  }
  function visibleMessages() {
    return msgs.slice(firstVisible).filter((p) => p[0] !== '设置')
  }
  function refreshFiles() {
    const list = visibleMessages()
    const thread = $('#thread'),
      follow = nearEnd(thread)
    thread.querySelectorAll('article').forEach((node, i) => {
      if (list[i]?.[0] === '附件') attachments(node, list[i][1])
    })
    if (follow) thread.scrollTop = thread.scrollHeight
  }
  function repair() {
    if (!needsRepair) return
    clearTimeout(repairTimer)
    repairTimer = setTimeout(() => {
      if (busy || imageJob) return
      needsRepair = false
      if (resolveRefs(msgs)) {
        refreshFiles()
        snapshot()
      }
      historyStore?.resolveFiles?.(current, resolveRefs)
    }, 160)
  }
  function upload(batch) {
    const epoch = sessionEpoch
    for (const f of batch) {
      if (
        !localKey(f.id) ||
        remoteIds.has(f.id) ||
        !f.file ||
        pendingFiles.get(f.id)?.active
      )
        continue
      const key = f.id
      const task = { file: f, active: true }
      pendingFiles.set(key, task)
      uploads = uploads.then(async () => {
        if (epoch !== sessionEpoch) return
        try {
          const result = await api(null, null, f.file, f.name)
          if (epoch !== sessionEpoch) return
          remoteIds.set(key, result.id)
          needsRepair = true
          pendingFiles.delete(key)
          f.id = result.id
          repair()
        } catch (e) {
          task.error = e.message
        } finally {
          task.active = false
          if (epoch === sessionEpoch) {
            refreshFiles()
            saveDraft()
          }
        }
      })
    }
    refreshFiles()
  }
  // Warm one local batch at a time. Nothing is uploaded or saved here.
  let upcoming
  function discardWarmup() {
    if (!upcoming) return
    clearTimeout(upcoming.timer)
    upcoming.controller.abort()
    upcoming = null
  }
  function warmFiles() {
    discardWarmup()
    if (
      !files.length ||
      storageOnly() ||
      files.some((f) => !f.file) ||
      files.reduce((n, f) => n + f.size, 0) > 16 * 1024 * 1024
    )
      return
    const batch = files,
      controller = new AbortController()
    const job = (upcoming = { batch, controller, epoch: sessionEpoch })
    job.timer = setTimeout(() => {
      if (job !== upcoming || job.epoch !== sessionEpoch || files !== batch)
        return
      job.promise = import('./documents.js?v=3')
        .then((docs) =>
          docs.extract(
            batch.map((f) => f.file),
            controller.signal,
          ),
        )
        .catch(() => null)
    }, 180)
  }
  async function prepare(batch, signal, ephemeral) {
    const epoch = sessionEpoch
    const warm = upcoming
    let parts
    if (warm?.batch === batch && warm.epoch === epoch && warm.promise) {
      const stop = () => warm.controller.abort()
      signal.addEventListener('abort', stop, { once: true })
      try {
        parts = await warm.promise
      } finally {
        signal.removeEventListener('abort', stop)
      }
    }
    if (warm === upcoming) discardWarmup()
    signal.throwIfAborted()
    if (epoch !== sessionEpoch) throw Error('账号已更换')
    if (!parts && lastParts && refsKey(lastParts.batch) === refsKey(batch))
      parts = lastParts.parts
    if (!parts) {
      const docs = await import('./documents.js?v=3')
      const originals = []
      for (const f of batch) originals.push(await materialize(f, signal))
      parts = await docs.extract(originals, signal)
    }
    if (epoch !== sessionEpoch) throw Error('账号已更换')
    signal.throwIfAborted()
    if (ephemeral)
      for (const f of batch)
        if (!f.id) {
          f.id = crypto.randomUUID()
          tempFiles.set(f.id, f.file)
        }
    lastParts = { batch: batch.map(summary), parts }
    return parts
  }
  const pinBar = action('', () => {
    pinnedFiles = []
    lastParts = null
    paintFiles()
  })
  pinBar.className = 'pinned-files'
  pinBar.hidden = true
  fileBar.before(pinBar)
  function pinBatch(group) {
    if (locked()) return
    pinnedFiles = group.filter((f) => !stored(f.name)).map(canonical)
    paintFiles()
    input.focus()
  }
  function attachments(a, text) {
    a.className = 'filebar'
    a.replaceChildren()
    const group = parse(text, [])
      .filter((f) => typeof f?.name === 'string')
      .map(canonical)
    const saving = group.filter((f) => pendingFiles.get(f.id)?.active).length
    if (saving) {
      a.append(el('small', '正在上传 · 剩余 ' + saving + ' 个', 'upload-count'))
    }
    for (const f of group) {
      const task = pendingFiles.get(f.id)
      const missing = localKey(f.id) && !task
      const b = action(
        f.name +
          (task?.active
            ? ' ↑'
            : missing
              ? ' · 请重新选择'
              : task
                ? ' · 重试上传'
                : ''),
        async () => {
          if (missing) return toast('上传已中断，请从本机或我的文件重新选择')
          if (task && !task.active) {
            if (task.error) toast(task.error + '，正在重试')
            return upload([task.file])
          }
          const file = await materialize(f)
          if (isImage(f.name)) return preview(file, f.name)
          download(file, f.name)
        },
      )
      if (task?.active) b.setAttribute('aria-label', f.name + ' 上传中')
      b.disabled = !f.id
      if (task?.error) b.title = task.error
      a.append(b)
    }
    const usable = group.filter(
      (f) =>
        f.id && !stored(f.name) && (!localKey(f.id) || pendingFiles.has(f.id)),
    )
    if (usable.length) {
      const control = action('固定附件', () => pinBatch(usable), 'pin-files')
      a.prepend(control)
    }
  }
  // The recovery prompt is independent of the current composer and its draft.
  let unfinished = []
  let windowId = crypto.randomUUID()
  try {
    const key = 'xwork.turn.window'
    windowId = sessionStorage.getItem(key) || windowId
    sessionStorage.setItem(key, windowId)
  } catch {}
  const reviewButton = action(
    '查看中断记录',
    () => {
      if (locked()) return
      const store = historyStore
      const content = [
        note(
          '中断记录保存在本机。保存到历史后将尝试同步，原对话有变动时会另存本轮。不会自动重发。',
        ),
      ]
      for (const row of unfinished) {
        const resolve = async (discard) => {
          if (store !== historyStore || locked()) return
          if (discard && !confirm('仅放弃这条本机中断记录？')) return
          close()
          await store.recover(row, discard)
        }
        const buttons = el('div', null, 'flex-actions')
        buttons.append(
          action('保存到历史', () => resolve(false), 'solid'),
          action('复制问题', () => navigator.clipboard.writeText(row.question)),
          action('放弃记录', () => resolve(true)),
        )
        content.push(
          el('strong', new Date(row.at).toLocaleString()),
          el('pre', row.question),
          row.answer
            ? el('pre', row.answer)
            : note('发送结果未确认，重发可能再次消耗额度。'),
        )
        if (row.attachments) content.push(note('仅恢复文字，附件需重新选择。'))
        content.push(buttons)
      }
      show('中断记录', ...content)
    },
    'asset-action',
  )
  reviewButton.id = 'review-turns'
  reviewButton.hidden = true
  $('#input').before(reviewButton)
  function interrupted(records) {
    unfinished = records
    reviewButton.hidden = temporary || !records.length
  }
  let retryId, retryQuestion
  const retryButton = action(
    '重试发送',
    () => {
      if (busy || retryButton.hidden || offlineNotice()) return
      const id = retryId
      hideRetry()
      return send(undefined, id)
    },
    'asset-action',
  )
  retryButton.id = 'retry-text'
  retryButton.hidden = true
  $('#actions').before(retryButton)
  const hideRetry = () => {
    retryButton.hidden = true
    retryId = undefined
    retryQuestion = undefined
  }
  const offerRetry = (q, id) => {
    retryId = id
    retryQuestion = q
    retryButton.hidden =
      input.value.trim() !== q || (!!mode && mode !== 'search')
  }
  const jump = action('↓ 回到底部', () => {
    const t = $('#thread')
    t.scrollTop = t.scrollHeight
  })
  jump.id = 'jump-end'
  jump.hidden = true
  $('#entry').before(jump)
  const updateJump = () => {
    const t = $('#thread')
    jump.hidden = t.hidden || t.scrollHeight - t.scrollTop - t.clientHeight < 96
  }
  $('#thread').addEventListener('scroll', updateJump, { passive: true })
  const longInfo = el('small', null, 'long-note')
  input.before(longInfo)
  let resizeFrame
  function resize() {
    if (resizeFrame) return
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0
      const t = $('#thread'),
        follow = nearEnd(t)
      const n = input.value.length
      longInfo.hidden = n <= 32768
      if (!longInfo.hidden)
        longInfo.textContent =
          n > 97000 ? '请拆分长文本后发送' : '发送时将转成文本附件'
      input.style.height = ''
      if (n && !document.documentElement.hasAttribute('data-chat-tight')) {
        const min = input.clientHeight
        const limit = Math.min(
          190,
          Math.floor((window.visualViewport?.height || innerHeight) * 0.25),
        )
        if (input.scrollHeight > min + 2)
          input.style.height =
            Math.max(min, Math.min(limit, input.scrollHeight)) + 'px'
      }
      if (follow) t.scrollTop = t.scrollHeight
      updateJump()
    })
  }
  input.addEventListener('input', () => {
    hideRetry()
    resize()
  })
  const thumbs = new Set()
  function releaseThumbs() {
    for (const url of thumbs) URL.revokeObjectURL(url)
    thumbs.clear()
  }
  let previewURL
  const releasePreview = () => {
    if (previewURL) URL.revokeObjectURL(previewURL)
    previewURL = null
    dialog.classList.remove('photo-view')
  }
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    releasePreview()
    body.replaceChildren()
  })
  async function preview(file, name) {
    const epoch = sessionEpoch
    let blob = file
    if (/\.hei[cf]$/i.test(name)) {
      const { heicTo } = await import('/vendor/chat/heic-to.min.js')
      blob = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.9 })
    }
    if (epoch !== sessionEpoch) return
    releasePreview()
    previewURL = URL.createObjectURL(blob)
    const img = el('img')
    img.alt = name
    img.src = previewURL
    img.onerror = () => toast('无法预览，请下载原图')
    const viewer = el('div', null, 'photo-scroll')
    viewer.append(img)
    const zoom = action('放大', () => {
      const large = viewer.classList.toggle('zoomed')
      zoom.textContent = large ? '适应屏幕' : '放大'
    })
    img.onclick = () => zoom.click()
    const bar = el('div', null, 'flex-actions')
    bar.append(
      zoom,
      action('保存原图', () => download(file, name)),
    )
    dialog.classList.add('photo-view')
    show(name, viewer, bar)
  }
  function holdMenu(a, buttons) {
    let timer, x, y
    const cancel = () => clearTimeout(timer)
    a.addEventListener('pointerdown', (e) => {
      cancel()
      if (e.pointerType === 'mouse' || e.target.closest('button,a,pre')) return
      x = e.clientX
      y = e.clientY
      timer = setTimeout(() => {
        if (!a.isConnected || dialog.open) return
        const actions = [...buttons.children].filter((btn) => !offline || btn === buttons.firstElementChild).map((btn) =>
          action(btn.getAttribute('aria-label'), () => {
            close()
            btn.click()
          }),
        )
        show('消息操作', ...actions)
      }, 550)
    })
    a.addEventListener('pointermove', (e) => {
      if (Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 10) cancel()
    })
    for (const event of ['pointerup', 'pointercancel', 'pointerleave'])
      a.addEventListener(event, cancel)
  }
  async function library(term = '', offset = 0) {
    if (!signed()) return
    const result = await api({ action: 'list', term, offset })
    const q = field('搜索文件名', term)
    const items = el('div', null, 'library')
    const selected = new Set()
    for (const f of result.files) {
      const line = el('label'),
        c = el('input')
      c.type = 'checkbox'
      c.onchange = () => (c.checked ? selected.add(f) : selected.delete(f))
      line.append(
        c,
        el('span', f.name),
        el('small', sizeLabel(f.size)),
        action('下载', async (e) => {
          e.preventDefault()
          download(await materialize(f), f.name)
        }),
      )
      items.append(line)
    }
    const nav = el('div', null, 'flex-actions')
    nav.append(
      action('查找', () => library(q.value)),
      action('使用所选', () => addFiles([...selected]), 'solid'),
      action('删除所选', async () => {
        if (
          !selected.size ||
          !confirm(
            '删除所选文件和 R4S 上的副本？历史消息将无法下载它们，已生成的云盘快照会保留。',
          )
        )
          return
        await api({ action: 'delete', ids: [...selected].map((x) => x.id) })
        const deleted = new Set([...selected].map((x) => x.id))
        lastParts = null
        pinnedFiles = pinnedFiles.filter((f) => !deleted.has(canonical(f).id))
        files = files.filter((f) => !deleted.has(canonical(f).id))
        paintFiles()
        await library(term)
      }),
    )
    if (offset) nav.append(action('上一页', () => library(term, offset - 100)))
    if (result.files.length === 100)
      nav.append(action('下一页', () => library(term, offset + 100)))
    show(
      '我的文件',
      q,
      nav,
      items,
      ...(!result.files.length ? [note('没有可用文件')] : []),
    )
  }
  async function agents() {
    if (!signed()) return
    const { agents: list } = await api({ action: 'profile' })
    const panel = el('div', null, 'list-actions')
    const update = async (next) => {
      await api({ action: 'profile', agents: next })
      await agents()
    }
    function edit(a) {
      const name = field('助手名称', a?.name),
        prompt = field('用途和指令', a?.instructions, 'textarea')
      name.maxLength = 60
      prompt.maxLength = 4000
      const model = option(
        [['', '跟随聊天模型'], ...(settings.models?.map((m) => [m, m]) || [])],
        a?.model || '',
      )
      show(
        '编辑私人助手',
        name,
        prompt,
        model,
        action(
          '保存',
          () => {
            if (!name.value.trim() || !prompt.value.trim())
              return toast('请填写名称和指令')
            const next = list.slice()
            next[a ? list.indexOf(a) : list.length] = {
              name: name.value.trim(),
              instructions: prompt.value,
              model: model.value,
            }
            return update(next)
          },
          'solid',
        ),
      )
    }
    for (const a of list) {
      const line = el('div', null, 'flex-actions')
      line.append(
        action(a.name, () => {
          if (a.model && !settings.models?.includes(a.model))
            return toast('模型不可用，请编辑助手')
          if (a.model) {
            $('#model').value = a.model
            modelPicked = true
          }
          agent = a
          updateHint()
          close()
          page()
        }),
        action('编辑', () => edit(a)),
        action('删除', () => {
          if (confirm('删除这个助手？'))
            return update(list.filter((x) => x !== a))
        }),
      )
      panel.append(line)
    }
    show(
      '私人助手',
      panel,
      action('新建助手', () => edit(), 'solid'),
      action('切回普通聊天', () => {
        agent = null
        updateHint()
        close()
      }),
    )
  }
  function toggle(label, key) {
    const line = el('label', null, 'toggle'),
      c = el('input')
    c.type = 'checkbox'
    c.checked = !!prefs[key]
    c.onchange = () => preference({ [key]: c.checked })
    line.append(label, c)
    return line
  }
  function menu() {
    const list = el('div', null, 'menu-grid')
    list.append(
      action('图片或文件', () => {
        if (signed()) openFile.click()
      }),
      action('整个文件夹', () => {
        if (!folderAllowed) return toast('浏览器不支持文件夹，请多选文件')
        if (signed()) openFolder.click()
      }),
      action('我的文件', () => library()),
      action('私人助手', agents),
    )
    show(
      '添加与工具',
      list,
      note(
        '每条最多 100 个文件，共 50 MB。图片可提问，PDF 和新版 Office 文件读取文字。音频、压缩包和旧版 Office 文件仅保存。' +
          (temporary
            ? '临时对话不保存文件。'
            : '普通附件发送后存入我的文件，可加密备份到阿里云盘。'),
      ),
      toggle('本对话持续联网', 'always'),
      toggle('自动识别生图、改图和联网请求', 'auto'),
      note(
        '当前上下文约 ' + usage() + '% · 最多保留最近 24 轮，按请求大小裁剪。',
      ),
    )
  }
  const plus = pick('添加附件与工具', menu)
  plus.id = 'add-files'
  plus.innerHTML = icon('plus')
  $('#tools').prepend(plus)
  const more = action('•••', conversation, 'border')
  more.id = 'details'
  more.setAttribute('aria-label', '对话操作')
  $('header').append(more)
  const search = field('搜索聊天或标签')
  search.id = 'history-query'
  search.oninput = () => {
    query = search.value.trim().toLowerCase()
    books(rows, over)
  }
  const filterBox = option(
    [
      ['', '全部'],
      ['star', '收藏'],
      ['archive', '归档'],
    ],
    '',
  )
  filterBox.setAttribute('aria-label', '对话分类')
  filterBox.onchange = () => {
    filter = filterBox.value
    books(rows, over)
  }
  const find = el('div', null, 'find')
  find.append(search, filterBox)
  $('aside small').replaceWith(find)
  const side = el('div', null, 'side-more')
  side.append(
    action('文件', () => library()),
    action('导入', imports),
    action('外观', () =>
      theme(
        document.documentElement.classList.contains('night') ? 'light' : 'dark',
      ),
    ),
  )
  $('#site-links').before(side)
  function filterRows(all, oversized) {
    rows = all
    over = oversized
    return rows.filter((row) => {
      const m = row.summary || meta(row.messages)
      return filter === 'archive'
        ? m.archived
        : !m.archived && (filter !== 'star' || m.star)
    })
  }
  function setMeta(m) {
    if (offlineNotice()) return
    if (firstVisible && !msgs.some((p) => p[0] === '设置')) firstVisible++
    msgs = msgs.filter((p) => p[0] !== '设置')
    msgs.unshift(['设置', JSON.stringify(m)])
    snapshot()
  }
  function conversation() {
    if (locked()) return
    const m = meta(),
      name = field('对话名称', title(msgs)),
      tags = field('标签，用逗号分隔', m.tags || '')
    name.maxLength = 90
    tags.maxLength = 180
    const star = el('input'),
      archive = el('input')
    star.type = archive.type = 'checkbox'
    star.checked = !!m.star
    archive.checked = !!m.archived
    const choices = el('div', null, 'flex-actions')
    for (const [key, n] of [
      ['收藏', star],
      ['归档', archive],
    ]) {
      const l = el('label')
      l.append(n, key)
      choices.append(l)
    }
    const contents = []
    if (msgs.length && !temporary)
      contents.push(
        name,
        tags,
        choices,
        action(
          '保存对话信息',
          () => {
            if (locked()) return
            setMeta({
              ...m,
              title: name.value.trim() || title(msgs),
              tags: tags.value.trim(),
              star: star.checked,
              archived: archive.checked,
            })
            close()
          },
          'solid',
        ),
      )
    if (msgs.length) {
      const formats = el('div', null, 'flex-actions')
      for (const type of ['md', 'txt', 'json'])
        formats.append(
          action('导出 ' + type.toUpperCase(), () => {
            const data =
              type === 'json'
                ? JSON.stringify(
                    { title: title(msgs), messages: msgs },
                    null,
                    2,
                  )
                : msgs
                    .filter((m) => !['设置', '续写'].includes(m[0]))
                    .map(
                      ([k, v]) => (type === 'md' ? '## ' : '') + k + '\n\n' + v,
                    )
                    .join('\n\n')
            download(
              new Blob([data], { type: 'text/plain;charset=utf-8' }),
              'Xwork.' + type,
            )
          }),
        )
      contents.push(
        formats,
        action('复制文字分享链接', async () => {
          const body = JSON.stringify({
            title: title(msgs),
            messages: msgs.filter((p) => p[0] === '我' || answerRole(p[0])),
          })
          if (body.length > 9000) return toast('内容较长，请改用导出')
          if (!confirm('链接包含对话文字，获得链接的人均可阅读。确认复制？'))
            return
          await navigator.clipboard.writeText(
            location.origin +
              location.pathname +
              '#import=' +
              encodeURIComponent(body),
          )
          close()
          toast('链接已复制')
        }),
      )
    }
    show(
      '对话操作',
      ...contents,
      action('从链接或文件导入', imports),
      action('私人助手', agents),
      action('切换浅色 / 深色', () =>
        theme(
          document.documentElement.classList.contains('night')
            ? 'light'
            : 'dark',
        ),
      ),
      note(
        '上下文约 ' +
          usage() +
          '% · ' +
          msgs.filter((p) => answerRole(p[0])).length +
          ' 轮文字回复',
      ),
    )
  }
  function imports() {
    const source = field(
      '粘贴本站或 ChatGPT 分享链接，或 Xwork JSON',
      '',
      'textarea',
    )
    const file = el('input')
    file.type = 'file'
    file.accept = '.json'
    file.onchange = async () => {
      if (file.files[0]?.size <= 1048576)
        source.value = await file.files[0].text()
      else toast('文件过大')
    }
    show(
      '导入聊天',
      source,
      file,
      action(
        '预览',
        async () => {
          let value = source.value.trim(),
            data
          if (value.startsWith('https://')) {
            const u = new URL(value)
            if (
              u.hostname === 'chatgpt.com' &&
              u.pathname.startsWith('/share/')
            ) {
              if (!signed()) return
              data = await api({
                action: 'import',
                id: u.pathname.split('/')[2],
              })
            } else if (
              u.origin === location.origin &&
              u.hash.startsWith('#import=')
            )
              value = decodeURIComponent(u.hash.slice(8))
            else if (
              u.hostname === 'chat.xyh.com.de' &&
              /^\/share\/[a-f\d-]+$/i.test(u.pathname)
            ) {
              if (!signed()) return
              data = await api({
                action: 'legacy',
                id: u.pathname.split('/')[2],
              })
            }
          }
          data ??= parse(value)
          if (
            !Array.isArray(data.messages) ||
            data.messages.length > 1200 ||
            !data.messages.every(
              (p) =>
                Array.isArray(p) &&
                p.length === 2 &&
                p.every((t) => typeof t === 'string'),
            )
          )
            return toast('无法识别此对话')
          const turns = data.messages
            .filter((p) => p[0] === '我' || answerRole(p[0]))
            .map(([k, v]) => [k === '我' ? '我' : 'AI · 导入', v])
          if (
            !turns.length ||
            new TextEncoder().encode(JSON.stringify(turns)).length > 990000
          )
            return toast('没有可导入的文字或内容过长')
          const preview = el(
            'pre',
            turns.map((p) => p.join(' · ')).join('\n\n'),
          )
          show(
            '导入 ' + turns.length + ' 条文字消息',
            preview,
            action(
              '确认导入',
              () => {
                if (!signed() || locked()) return
                if (!reset()) return
                if (location.hash.startsWith('#import='))
                  history.replaceState(null, '', location.pathname)
                msgs = turns
                firstVisible = Math.max(0, turns.length - 60)
                render()
                setMeta({
                  title: String(data.title || '导入对话').slice(0, 90),
                })
                close()
              },
              'solid',
            ),
          )
        },
        'solid',
      ),
    )
    if (location.hash.startsWith('#import=')) source.value = location.href
  }
  if (location.hash.startsWith('#import=')) setTimeout(imports, 0)
  let md
  function markdown() {
    return (md ??= new Promise((ok, no) => {
      const s = el('script')
      s.src = '/vendor/chat/markdown-it.min.js'
      s.onload = () => {
        const parser = window
          .markdownit({ html: false, breaks: true })
          .disable('image')
        ok(parser)
      }
      s.onerror = () => {
        md = null
        no()
      }
      document.head.append(s)
    }))
  }
  async function rich(a, text) {
    if (!/[#*`_>\[|~\n]/.test(text) || text.length > 180000) return
    const parser = await markdown().catch(() => null)
    if (!parser || !a.isConnected || a.querySelector('.rich')) return
    const node = el('div', null, 'rich')
    node.innerHTML = parser.render(text)
    for (const link of node.querySelectorAll('a')) {
      if (!/^https?:\/\//i.test(link.getAttribute('href')))
        link.removeAttribute('href')
      link.rel = 'noopener noreferrer'
      link.target = '_blank'
    }
    for (const pre of node.querySelectorAll('pre')) {
      const code = pre.textContent
      pre.prepend(
        action('复制代码', async () => {
          await navigator.clipboard.writeText(code)
          toast('已复制代码')
        }),
      )
    }
    const end = nearEnd($('#thread'))
    const raw = [...a.childNodes].find((n) => n.nodeType === 3)
    raw?.replaceWith(node)
    if (end) $('#thread').scrollTop = $('#thread').scrollHeight
  }
  function message(a, pair) {
    if (a.querySelector('.msg-buttons')) return
    const [who, text] = pair
    if (who !== '我' && !answerRole(who)) return
    const buttons = el('div', null, 'msg-buttons')
    const copy = pick('复制消息', async () => {
      await navigator.clipboard.writeText(text)
      toast('已复制')
    })
    copy.dataset.glyph = '⧉'
    buttons.append(copy)
    const user = who === '我'
    const index = msgs.indexOf(pair)
    const pos = user ? index : index - 1
    if (msgs[pos]?.[0] === '我' && (!user || answerRole(msgs[pos + 1]?.[0]))) {
      const edit = pick(user ? '编辑并另存' : '重新生成', async () => {
        if (locked()) return
        if (input.value || files.length || refBlob)
          return toast('请先处理当前草稿')
        if (
          !confirm(
            user
              ? '从这里编辑，原对话保留。'
              : '从这里重新生成，原对话保留，会使用一次额度。',
          )
        )
          return
        const pos = msgs.indexOf(pair) - (user ? 0 : 1)
        if (pos < 0) return
        const prior = msgs[pos - 1]?.[0] === '附件'
        const selected = prior ? parse(msgs[pos - 1][1], []) : []
        const q = msgs[pos][1],
          context = msgs
            .slice(0, pos - (prior ? 1 : 0))
            .filter((p) => p[0] !== '设置')
        if (temporary) return toast('临时对话请复制问题后重新发送')
        reset(null, false, true)
        msgs = context
        firstVisible = Math.max(0, context.length - 60)
        input.value = q
        files = selected
        paintFiles()
        render()
        if (user) input.focus()
        else await send()
      })
      edit.dataset.glyph = user ? '✎' : '↻'
      buttons.append(edit)
    }
    a.append(buttons)
    holdMenu(a, buttons)
    if (!user) rich(a, text)
  }
  function decorate(end) {
    const thread = $('#thread'),
      follow = nearEnd(thread)
    let i = 0
    const children = $('#thread').querySelectorAll('article')
    for (const p of msgs.slice(firstVisible, end))
      if (p[0] !== '设置') {
        if (children[i]) message(children[i], p)
        i++
      }
    updateHint()
    if (follow) thread.scrollTop = thread.scrollHeight
  }
  async function titleJob() {
    if (offline) return
    if (
      temporary ||
      !settings.titles ||
      !settings.titleModel ||
      meta().title ||
      busy ||
      imageJob ||
      autoTitle === current ||
      msgs.filter((p) => answerRole(p[0])).length !== 1
    )
      return
    const key = current,
      epoch = sessionEpoch
    autoTitle = key
    try {
      const token = await tokenFor(timeoutSignal(8000))
      if (current !== key || epoch !== sessionEpoch) return
      const r = await fetch(gateway + '/v2/chat/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        credentials: 'omit',
        redirect: 'error',
        signal: timeoutSignal(20000),
        body: JSON.stringify({
          title: true,
          id: crypto.randomUUID(),
          model: settings.titleModel,
          messages: [{ role: 'user', content: title(msgs) }],
        }),
      })
      if (!r.ok) return
      const name = (await r.text())
        .split('\n')
        .map((l) => parse(l))
        .filter((o) => o.type === 'delta')
        .map((o) => o.text)
        .join('')
        .trim()
        .slice(0, 60)
      if (
        name &&
        current === key &&
        epoch === sessionEpoch &&
        !busy &&
        !imageJob &&
        !meta().title
      )
        setMeta({ ...meta(), title: name })
    } catch {}
  }
  function configure(data) {
    settings = data
    if (!temporary && !msgs.length) {
      try {
        if (localStorage.getItem(prefsKey() + '.' + current) === null)
          prefs.always = !!data.defaultSearch
      } catch {}
    }
    updateHint()
  }
  function route(q) {
    if (mode || !prefs.auto) return
    // Text extraction, chart code and help questions should never buy an image.
    const ask =
      /提取|识别|读出|转写|翻译|解释|代码|脚本|教程|怎么|如何|步骤|分析|描述|提示词|列出|总结|转成文字|转为文字|OCR|python|javascript|mermaid|echarts|svg|html|[?？]/i.test(
        q,
      )
    if (
      !ask &&
      !files.length &&
      !pinnedFiles.length &&
      /^(?:请|帮我|请帮我|给我|麻烦)?(?:画一|画个|绘制一|生成一(?:张|幅|个|份).{0,15}(?:图片|海报|插画|图像|照片|图(?!表|解|例|标说明))|生图)/.test(
        q,
      )
    )
      selectMode('generate')
    else if (
      !ask &&
      files.length === 1 &&
      isImage(files[0].name) &&
      /^(?:请|帮我|请帮我)?(?:改图|修改这张图|(?:把|将)这张图.{0,30}(?:改成|换成|变成|调亮|调暗|去掉|移除|替换|加上|换背景|美化|修复))/.test(
        q,
      ) &&
      files[0].file &&
      ['image/jpeg', 'image/png', 'image/webp'].includes(files[0].file.type) &&
      files[0].size <= 8388608
    ) {
      selectMode('edit', files.shift().file)
      paintFiles()
    } else if (
      /^(?:请|帮我|请帮我)?(?:联网|上网搜|搜一下|搜索一下|查一下最新)/.test(q)
    )
      selectMode('search')
  }
  let mirrors = 0
  async function mirror(id, blob) {
    mirrors++
    const epoch = sessionEpoch
    try {
      await api(
        null,
        null,
        blob,
        'Xwork-' + id + '.' + blob.type.split('/')[1],
        id,
      )
    } catch {
      if (epoch === sessionEpoch) toast('这张图片尚未同步，请下载保存')
    } finally {
      mirrors--
    }
  }
  async function original(id) {
    const b = await api({ action: 'get', ids: [id] })
    const sig = new Uint8Array(await b.slice(0, 12).arrayBuffer())
    const type =
      sig[0] === 255
        ? 'jpeg'
        : sig[0] === 137
          ? 'png'
          : sig[0] === 82
            ? 'webp'
            : ''
    if (type) return b.slice(0, b.size, 'image/' + type)
  }
  async function toEdit() {
    if (
      files.length !== 1 ||
      !isImage(files[0].name) ||
      files[0].size > 8388608
    )
      return toast('改图请只保留一张 8 MB 以内的参考图')
    const item = files[0],
      file = await materialize(item)
    if (item !== files[0] || busy) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      return toast('改图支持 PNG、JPEG、WebP')
    files = []
    paintFiles()
    selectMode('edit', file)
    input.focus()
  }
  return {
    pendingUpdateWork: () =>
      mirrors > 0 || needsRepair || pendingFiles.size > 0 || pinnedFiles.length > 0,
    retryFor: (q) =>
      !retryButton.hidden && q === retryQuestion ? retryId : undefined,
    toEdit,
    resize,
    preview,
    refreshFiles,
    resolveRefs,
    repair,
    upload,
    storageOnly,
    saveOnly,
    convertLong,
    offerRetry,
    hideRetry,
    mirror,
    original,
    prepare,
    attachments,
    route,
    agent: () => agent?.instructions,
    always: () => prefs.always,
    configure,
    clear,
    resetExtras,
    accountChange,
    saveDraft,
    restoreDraft,
    windowId,
    interrupted,
    draftID() {
      try {
        return JSON.parse(sessionStorage.getItem(tag()))?.id
      } catch {
        return null
      }
    },
    summaryRow(list) {
      const { star, archived } = meta(list)
      return { title: title(list), star: !!star, archived: !!archived }
    },
    get query() {
      return query
    },
    releaseParts() {
      if (!pinnedFiles.length) lastParts = null
    },
    filterRows,
    title,
    meta,
    decorate,
    titleJob,
    addFiles,
    files: () => files,
    take() {
      const result = files.length ? files : pinnedFiles.map(canonical)
      for (const f of result)
        if (!f.id && !temporary) f.id = 'local:' + crypto.randomUUID()
      files = []
      paintFiles()
      return result
    },
    restore(list) {
      files = list
      paintFiles()
    },
    stored,
    summary,
  }
}
