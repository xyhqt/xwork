const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)]
const paths = {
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
let run = 0,
  notice,
  busy = false,
  msgs = [],
  controller
const live = location.origin === 'https://tools.xyh.com.de'
const gateway = live ? 'https://chat.xyh.com.de' : ''
let sessionEpoch = 0,
  modelPicked = false,
  lastCheck = 0,
  checking = false
if (live) {
  $('#site-links').hidden = false
  $('#model').onchange = () => {
    modelPicked = true
  }
  $('#input').addEventListener('input', () => {
    if (Date.now() - lastCheck > 45000) warm()
  })
  window.addEventListener('focus', () => {
    if (Date.now() - lastCheck > 45000) warm()
  })
}
async function warm() {
  if (!live || owner === 'guest' || checking) return
  const epoch = sessionEpoch
  checking = true
  lastCheck = Date.now()
  try {
    const token = await window.XworkAuth.getToken()
    if (epoch !== sessionEpoch || owner !== window.XworkAuth.getUser()?.id)
      return
    const res = await fetch(gateway + '/v2/chat/config', {
      headers: { Authorization: 'Bearer ' + token },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(13000),
    })
    const data = await res.json()
    if (epoch !== sessionEpoch) return
    if (!res.ok) {
      if (!busy)
        $('#status').textContent =
          res.status === 403
            ? '聊天权限未开通或已暂停'
            : res.status === 401
              ? '登录已失效，请重新登录'
              : '暂时无法加载模型，可重试发送'
      return
    }
    const select = $('#model'),
      old = select.value
    select.replaceChildren(...data.models.map((m) => new Option(m, m)))
    select.value =
      (modelPicked || busy) && data.models.includes(old)
        ? old
        : data.defaultModel
  } catch {
    if (epoch === sessionEpoch) lastCheck = Date.now() - 35000
  } finally {
    if (epoch === sessionEpoch) checking = false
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
  if (e.key === 'Escape') $('#shade').click()
}
function render(append = false) {
  $('#thread').hidden = !msgs.length
  $('h1').hidden = !!msgs.length
  if (!probe) $('#prompts').hidden = !!msgs.length
  if (!append) $('#thread').replaceChildren()
  for (const [who, text] of append ? msgs.slice(-1) : msgs) {
    const a = document.createElement('article')
    if (who === '我') a.className = 'user'
    else {
      let s = document.createElement('small')
      s.textContent = who
      a.append(s)
    }
    a.append(document.createTextNode(text))
    $('#thread').append(a)
  }
  $('#thread').scrollTop = $('#thread').scrollHeight
}
function state(running, label = '临时对话') {
  busy = running
  $('#status').textContent = label
  $('#send').innerHTML = icon(busy ? 'stop' : 'up')
  $('#send').setAttribute('aria-label', busy ? '停止' : '发送')
  $('#model').disabled = busy
  if (!probe) $('#save').disabled = busy
}

$('#input').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    if (!busy) send()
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
let historyStore,
  owner,
  current,
  pinned = false,
  temporary = false,
  version
function pinLabel() {
  if (probe) return
  $('#save').hidden = temporary
  $('#save').innerHTML = icon('book') + (pinned ? '取消置顶' : '置顶')
  $('#save').setAttribute('aria-pressed', String(pinned))
}
function reset(row, temp = false, force = false) {
  if (!force && busy) return toast('请先停止或等待回复')
  if (
    !force &&
    !probe &&
    ($('#input').value || (temporary && msgs.length)) &&
    !confirm('未发送的草稿和临时对话会清除，继续吗？')
  )
    return
  run++
  current = row?.id || crypto.randomUUID()
  pinned = row?.pinned || false
  version = row?.version
  temporary = temp
  msgs = structuredClone(row?.messages ?? [])
  $('#stats').hidden = true
  $('#input').value = probe ? '请只回复 OK' : ''
  $('#input').readOnly = probe
  state(
    false,
    temporary ? '临时对话 · 不保存' : probe ? '测速 · 不保存' : '自动保存',
  )
  pinLabel()
  page()
  render()
}
function snapshot() {
  if (probe || temporary || !msgs.length || !historyStore) return
  version = crypto.randomUUID()
  historyStore.save({
    id: current,
    version,
    messages: structuredClone(msgs),
    pinned,
    removed: false,
  })
}
let historyLimit = 40
function books(rows) {
  const frag = document.createDocumentFragment()
  for (const row of rows.slice(0, historyLimit)) {
    const d = document.createElement('div'),
      b = document.createElement('button'),
      s = document.createElement('span')
    b.innerHTML = icon(row.pinned ? 'book' : 'chat')
    s.textContent = row.messages[0][1].slice(0, 50)
    b.append(s)
    b.onclick = () => reset(row)
    d.append(b)
    const x = document.createElement('button')
    x.className = 'del'
    x.innerHTML = icon('del')
    x.setAttribute('aria-label', '删除对话 ' + s.textContent)
    x.onclick = () => {
      if (busy) return toast('请先停止或等待回复')
      if (
        !confirm(
          owner === 'guest'
            ? '从本机删除这段对话？'
            : '删除这段对话？同步后其他设备也会删除。',
        )
      )
        return
      historyStore.save({
        id: row.id,
        version: crypto.randomUUID(),
        messages: [],
        removed: true,
        pinned: false,
      })
      if (row.id === current) reset(null, false, true)
    }
    d.append(x)
    frag.append(d)
  }
  if (rows.length > historyLimit) {
    const next = document.createElement('button')
    next.textContent = '显示更多'
    next.onclick = () => {
      historyLimit += 40
      books(rows)
    }
    frag.append(next)
  }
  $('#books').replaceChildren(frag)
}
function account() {
  const id = window.XworkAuth?.getUser()?.id || 'guest'
  if (owner === id) return
  controller?.abort()
  historyStore?.close()
  const pending = live && owner === 'guest' ? $('#input').value : ''
  owner = id
  sessionEpoch++
  checking = false
  modelPicked = false
  if (live) {
    $('#model').replaceChildren(
      new Option('gpt-6.2-sol'),
      new Option('gpt-5.4-mini'),
    )
    if (owner !== 'guest') setTimeout(warm, 0)
  }
  $('#books').replaceChildren()
  $('#sync').textContent =
    id === 'guest' ? '仅本机 · 登录后同步新对话' : '加载本机记录…'
  reset(null, false, true)
  if (live && id === 'guest') {
    historyStore = null
    $('#sync').textContent = '使用主站账号登录'
    $('#status').textContent = '登录后发送'
    return
  }
  if (pending) $('#input').value = pending
  historyStore = window.createHistory?.(id, {
    busy: () => busy,
    status: (text) => ($('#sync').textContent = text),
    list: books,
    received(row) {
      if (current !== row.id || busy) return
      if (row.removed) {
        const draft = $('#input').value
        reset(null, false, true)
        $('#input').value = draft
        toast('这段对话已在其他设备删除')
      } else {
        version = row.version
        pinned = row.pinned
        msgs = structuredClone(row.messages)
        render()
        pinLabel()
      }
    },
    fork(original, fork) {
      if (current === original.id && version === original.version) {
        current = fork.id
        version = fork.version
      }
      toast('多处同时修改，已保留两份对话')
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
    if (!msgs.length) return toast('先发一条消息，再置顶')
    pinned = !pinned
    pinLabel()
    snapshot()
  }
  window.addEventListener('xwork-auth-change', account)
  window.addEventListener('pagehide', () => {
    if (busy && msgs.at(-1)?.[0] !== '我') snapshot()
  })
  account()
} else reset()
const errors = {
  limit: '本次额度已用完',
  duplicate: '这条消息已经提交',
  busy: '上一条仍在处理',
  timeout: '等待模型超时',
  unauthorized: live ? '请重新登录' : '试用连接已失效',
  SESSION_EXPIRED: '登录已过期，请重新登录',
  AUTH_UNAVAILABLE: '登录服务暂时不可用，请重试',
  disabled: '聊天权限未开通或已暂停',
  EMAIL_NOT_VERIFIED: '请先验证登录邮箱',
  identity_conflict: '账号信息已变更，请联系管理员',
  provider_429: '上游限流，请稍后再试',
  context: '上下文超限，请新建对话',
  too_large: '消息过长，请缩短后再发',
  output_limit: '达到输出上限',
  interrupted: '连接中断',
  empty: '未收到文字',
  model_denied: '模型不可用',
  probe_only: '当前仅允许固定测速短句',
}
async function send() {
  const start = performance.now()
  if (busy) {
    controller.abort()
    return
  }
  const q = $('#input').value.trim()
  if (!q) return $('#input').focus()
  if (live && owner === 'guest') {
    await window.XworkAuth?.ready
    if (busy || $('#input').value.trim() !== q) return
    if (owner === 'guest') return window.XworkAuth?.open()
  }
  const turn = ++run
  const model = $('#model').value
  const messages = []
  if (!probe) {
    for (let i = msgs.length - 1; i > 0 && messages.length < 12; i--) {
      if (msgs[i][0] !== '我' && msgs[i - 1][0] === '我') {
        messages.unshift(
          { role: 'user', content: msgs[i - 1][1] },
          { role: 'assistant', content: msgs[i][1] },
        )
        i--
      }
    }
  }
  const clipped = messages.length < msgs.length && !probe
  messages.push({ role: 'user', content: q })
  const input = { id: crypto.randomUUID(), model, messages }
  controller = new AbortController()
  state(true, '正在发送…')
  $('#stats').hidden = true
  if (!probe) $('#input').value = ''
  $('#input').readOnly = true
  if (probe) msgs = []
  msgs.push(['我', q])
  render(!probe)
  let assistant,
    first,
    prep,
    ended = false,
    label = '临时对话',
    code
  try {
    const headers = { 'Content-Type': 'application/json' }
    if (live) {
      const token = await window.XworkAuth.getToken()
      if (turn !== run || owner !== window.XworkAuth.getUser()?.id) return
      headers.Authorization = 'Bearer ' + token
    } else headers['X-Xwork-Chat'] = '1'
    const res = await fetch(gateway + '/v2/chat/stream', {
      method: 'POST',
      headers,
      redirect: 'error',
      credentials: 'omit',
      body: JSON.stringify(input),
      signal: controller.signal,
    })
    if (turn !== run) return
    if (!res.ok) {
      code = (await res.json()).code
      if (live && code === 'model_denied') warm()
      throw Error('rejected')
    }
    let chunk = ''
    for await (const data of res.body.pipeThrough(new TextDecoderStream())) {
      if (turn !== run) return
      chunk += data
      const rows = chunk.split('\n')
      chunk = rows.pop()
      for (const row of rows) {
        if (!row.trim()) continue
        const ev = JSON.parse(row)
        if (ev.type === 'error') {
          code = ev.code
          throw Error('stream')
        }
        if (ev.type === 'accepted') {
          prep = ev.prep
          state(true, '正在等待 ' + model + '…')
        }
        if (ev.type === 'delta') {
          if (!assistant) {
            first = Math.round(performance.now() - start)
            assistant = [model, ev.text]
            msgs.push(assistant)
            render(true)
            state(true, '正在回复…')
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
            $('#thread').lastChild.lastChild.appendData(ev.text)
            $('#thread').scrollTop = $('#thread').scrollHeight
          }
        }
        if (ev.type === 'done') ended = true
      }
    }
    if (!ended || !assistant) {
      code = 'interrupted'
      throw Error('stream')
    }
    label = clipped ? '已使用最近的完整对话轮次' : '已完成'
  } catch (e) {
    if (turn !== run) return
    label = controller.signal.aborted
      ? '已停止'
      : errors[code || e?.code] || '连接失败，请稍后重试'
    if (!assistant) {
      msgs.pop()
      render()
      if (!probe) $('#input').value = q
    }
  } finally {
    if (turn === run) {
      $('#input').readOnly = probe
      state(false, temporary ? '临时 · ' + label : label)
      if (assistant) snapshot()
    }
  }
}
$('#send').onclick = send
