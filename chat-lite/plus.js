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
    try {
      localStorage.setItem('xwork.theme', value)
    } catch {}
  }
  try {
    theme(localStorage.getItem('xwork.theme') || 'light')
  } catch {}
  const errorText = {
    storage_full: '文件空间不足，请先清理文件',
    tool_disabled: '此功能尚未开放',
    missing_file: '文件已删除或无权访问',
    invalid_file: '文件格式或大小不支持',
    invalid_share: '分享链接无效',
  }
  async function api(payload, signal, blob, name, art) {
    const epoch = sessionEpoch
    const token = await tokenFor(signal || timeoutSignal(15000))
    if (epoch !== sessionEpoch || owner !== window.XworkAuth.getUser()?.id)
      throw Error('账号已更换')
    const r = await fetch(gateway + '/v2/chat/' + (blob ? 'upload' : 'files'), {
      method: 'POST',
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
    Math.min(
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
          files: files.filter((f) => f.id).map(summary),
        }),
      )
    } catch {}
  }
  input.addEventListener('input', saveDraft)
  window.addEventListener('pagehide', saveDraft)
  function accountChange(old, id) {
    if (old) {
      try {
        sessionStorage.removeItem('xwork.composer.v3.' + old)
      } catch {}
    }
    close()
    body.replaceChildren()
    rows = []
    filter = ''
    filterBox.value=''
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
    files = []
    tempFiles.clear()
    fileBar.replaceChildren()
    autoTitle = ''
    agent = null
    updateHint()
  }
  function resetExtras(force) {
    clear()
    prefs.always = !!settings.defaultSearch
    try {
      const setting = localStorage.getItem(prefsKey() + '.' + current)
      if (setting !== null) prefs.always = setting === '1'
    } catch {}
    updateHint()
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
    fileBar.replaceChildren(
      ...files.map((f) => {
        const b = action(
          (stored(f.name) ? '仅保存 · ' : '') + f.name + ' ×',
          () => {
            files = files.filter((x) => x !== f)
            paintFiles()
          },
        )
        b.title = f.name + ' · ' + sizeLabel(f.size)
        return b
      }),
    )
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
    paintFiles()
    close()
    page()
  }
  function accept(list) {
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
    if (f.file) return f.file
    if (tempFiles.has(f.id)) return tempFiles.get(f.id)
    const blob = await api({ action: 'get', ids: [f.id] }, signal)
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
  async function prepare(batch, signal, ephemeral) {
    const docs = await import('./documents.js?v=1')
    const originals = []
    for (const f of batch) originals.push(await materialize(f, signal))
    const parts = await docs.extract(originals, signal)
    for (const f of batch) {
      signal.throwIfAborted()
      if (f.id) continue
      if (ephemeral) {
        f.id = crypto.randomUUID()
        tempFiles.set(f.id, f.file)
      } else Object.assign(f, await api(null, signal, f.file, f.name))
    }
    return parts
  }
  function attachments(a, text) {
    a.className = 'filebar'
    for (const f of parse(text, [])) {
      if (typeof f?.name !== 'string' || typeof f.id !== 'string') continue
      a.append(
        action(f.name, async () => download(await materialize(f), f.name)),
      )
    }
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
          !confirm('永久删除所选文件及服务器备份？历史消息中的文件将无法下载。')
        )
          return
        await api({ action: 'delete', ids: [...selected].map((x) => x.id) })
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
            : '普通附件在发送时保存到我的文件。'),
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
      const m = meta(row.messages)
      if (
        filter === 'archive'
          ? !m.archived
          : m.archived || (filter === 'star' && !m.star)
      )
        return false
      return (
        !query ||
        row.messages.some((pair) => pair[1].toLowerCase().includes(query))
      )
    })
  }
  function setMeta(m) {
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
    const index = msgs.indexOf(pair)
    const buttons = el('div', null, 'msg-buttons')
    const copy = pick('复制消息', async () => {
      await navigator.clipboard.writeText(text)
      toast('已复制')
    })
    copy.dataset.glyph = '⧉'
    buttons.append(copy)
    const user = who === '我'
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
        const prior = msgs[pos - 1]?.[0] === '附件'
        const selected = prior ? parse(msgs[pos - 1][1], []) : []
        const q = msgs[pos][1],
          context = msgs
            .slice(0, pos - (prior ? 1 : 0))
            .filter((p) => p[0] !== '设置')
        if (temporary) return toast('临时对话请复制问题后重新发送')
        reset(null, false, true)
        msgs = context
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
    if (!user) rich(a, text)
  }
  function decorate() {
    let i = 0
    const children = $('#thread').children
    for (const p of msgs)
      if (p[0] !== '设置') {
        if (children[i]) message(children[i], p)
        i++
      }
    updateHint()
  }
  async function titleJob() {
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
    if (
      !files.length &&
      /^(?:请|帮我|请帮我|给我|麻烦)?(?:画一|画个|绘制一|生成一.{0,15}(?:图|海报|插画)|生图)/.test(
        q,
      )
    )
      selectMode('generate')
    else if (
      files.length === 1 &&
      isImage(files[0].name) &&
      /^(?:请|帮我|请帮我)?(?:改图|修改这张图|把这张图|将这张图)/.test(q) &&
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
  async function mirror(id, blob) {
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
    toEdit,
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
    filterRows,
    title,
    meta,
    decorate,
    titleJob,
    addFiles,
    files: () => files,
    take() {
      const result = files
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
