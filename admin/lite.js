window.XworkAdminLite = ({
  api,
  notify,
  confirmChange,
  accessFailure,
  node,
  row,
  time,
  context,
}) => {
  const root = document.getElementById('lite-root')
  let dirty = false,
    loading = false,
    loaded = false
  const reset = () => {
    dirty = loading = loaded = false
    root.replaceChildren()
  }
  const check = (text, on) => {
    const label = node('label', undefined, 'check-label'),
      box = node('input')
    box.type = 'checkbox'
    box.checked = on
    label.append(box, ' ' + text)
    return { label, box }
  }
  function cap(value, name) {
    const input = node('input')
    Object.assign(input, {
      type: 'number',
      min: 0,
      max: 1000000,
      step: 1,
      placeholder: '不限',
      value: value ?? '',
    })
    input.setAttribute('aria-label', name)
    return input
  }
  const limit = (input) => (input.value === '' ? null : input.valueAsNumber)
  function controls(data, label) {
    const group = node('div', undefined, 'toolbar')
    const fields = {}
    for (const [name, title] of [
      ['generate', '生图'],
      ['edit', '改图'],
      ['search', '联网'],
    ]) {
      const entry = check(title, data[name] !== false)
      entry.box.setAttribute('aria-label', label + ' ' + title)
      group.append(entry.label)
      fields[name] = entry.box
    }
    const images = cap(data.imageLimit, label + ' 图片每日上限')
    const text = node('label', '图片每日上限 ')
    text.append(images)
    group.append(text)
    return {
      group,
      values: () => ({
        imageLimit: limit(images),
        generate: fields.generate.checked,
        edit: fields.edit.checked,
        search: fields.search.checked,
      }),
    }
  }
  function draw(data) {
    dirty = false
    const form = node('form'),
      heading = node('section', undefined, 'section')
    const enabled = check('开放新版聊天', data.enabled)
    const global = cap(data.limit, '全站每日上限')
    const toolbar = node('div', undefined, 'toolbar')
    const label = node('label', '全站每日上限 ')
    label.append(global)
    toolbar.append(enabled.label, label)
    heading.append(
      node('h2', data.day + ' · 全站已用 ' + data.used + ' 次'),
      toolbar,
      node(
        'p',
        '按东京时间零点重置。留空不限，填 0 暂停。每次获准提交记一次，中断或模型报错也计入。',
        'muted',
      ),
    )
    const tools = controls(data, '全站')
    heading.append(
      node('h2', '图片与联网搜索'),
      tools.group,
      node(
        'p',
        '今日图片 ' +
          (data.images || 0) +
          ' 次 · 联网 ' +
          (data.searches || 0) +
          ' 次。生图与改图共用图片上限。所有工具请求也计入每日总次数，个人设置不能覆盖全站停用。',
        'muted',
      ),
    )
    const models = node('div', undefined, 'toolbar'),
      select = node('select')
    select.setAttribute('aria-label', '默认模型')
    const choices = data.available.map((model) => {
      const { label, box } = check(model, data.models.includes(model))
      models.append(label)
      box.addEventListener('change', () => options(select.value))
      return { model, box }
    })
    const allowed = () =>
      choices.filter((c) => c.box.checked).map((c) => c.model)
    function options(value) {
      const list = allowed()
      select.replaceChildren(...list.map((m) => new Option(m, m)))
      if (list.includes(value)) select.value = value
    }
    options(data.defaultModel)
    models.append('默认模型', select)
    heading.append(node('h2', '可用模型'), models)
    const group = node('section', undefined, 'section')
    const email = node('input')
    Object.assign(email, {
      type: 'email',
      placeholder: '已受邀的账号邮箱',
      maxLength: 254,
      autocomplete: 'off',
    })
    email.setAttribute('aria-label', '新增账号邮箱')
    const table = node('table'),
      head = node('thead'),
      tr = node('tr'),
      body = node('tbody'),
      wrap = node('div', '', 'table-wrap')
    for (const h of [
      '账号',
      '允许聊天',
      '今日已用',
      '每日上限',
      '工具权限与图片上限',
    ])
      tr.append(node('th', h))
    head.append(tr)
    table.append(head, body)
    wrap.append(table)
    const fields = []
    function add(u) {
      const enabled = check('允许', u.enabled),
        quota = cap(u.limit, u.email + ' 每日上限')
      enabled.box.setAttribute('aria-label', u.email + ' 允许聊天')
      const permissions = controls(u, u.email)
      body.append(
        row([
          u.email + (u.id ? '' : ' · 待关联'),
          enabled.label,
          String(u.used || 0) +
            ' 次（图片 ' +
            (u.images || 0) +
            ' · 联网 ' +
            (u.searches || 0) +
            '）',
          quota,
          permissions.group,
        ]),
      )
      fields.push({ email: u.email, enabled: enabled.box, quota, permissions })
    }
    data.users.forEach(add)
    const invite = node('div', undefined, 'toolbar'),
      button = node('button', '加入名单', 'table-action')
    button.type = 'button'
    button.onclick = () => {
      const value = email.value.trim().toLowerCase()
      if (
        !value ||
        !email.checkValidity() ||
        !value.split('@')[1]?.includes('.')
      )
        return notify('请输入有效邮箱。', true)
      if (fields.some((x) => x.email === value))
        return notify('账号已在名单中。', true)
      add({ email: value, enabled: true, limit: null })
      email.value = ''
      dirty = true
    }
    invite.append(email, button)
    group.append(
      node('h2', '账号权限'),
      node(
        'p',
        '新增账号须先在主站开通登录。这里只设置聊天权限，不发送邮件。保存后生效。',
        'muted',
      ),
      invite,
      wrap,
    )
    const save = node('button', '保存聊天设置', 'primary')
    save.type = 'submit'
    form.append(heading, group, save)
    form.oninput = () => (dirty = true)
    form.onsubmit = async (e) => {
      e.preventDefault()
      if (loading) return
      if (email.value) return notify('请先将输入的邮箱加入名单或清空。', true)
      if (!allowed().length) return notify('请至少保留一个模型。', true)
      const payload = {
        version: data.version,
        ...tools.values(),
        enabled: enabled.box.checked,
        limit: limit(global),
        models: allowed(),
        defaultModel: select.value,
        users: fields.map((f) => ({
          email: f.email,
          ...f.permissions.values(),
          enabled: f.enabled.checked,
          limit: limit(f.quota),
        })),
      }
      if (
        (await confirmChange(
          '保存新版聊天权限、模型和额度？设置对后续请求生效，今日用量保留。',
        )) &&
        form.isConnected
      )
        await request(payload)
    }
    const log = node('section', undefined, 'section')
    log.append(node('h2', '最近变更'))
    for (const v of data.changes)
      log.append(
        node(
          'p',
          time(v.at_ms) + ' · ' + v.actor + ' · 版本 ' + v.version,
          'muted',
        ),
      )
    if (!data.changes.length) log.append(node('p', '暂无变更', 'muted'))
    root.replaceChildren(form, log)
  }
  async function request(payload) {
    if (loading || !context().ready) return
    if (location.origin !== 'https://tools.xyh.com.de') {
      const a = node('a', '在主站管理新版聊天', 'table-action')
      a.href = 'https://tools.xyh.com.de/admin/#lite'
      root.replaceChildren(a)
      return
    }
    const generation = context().generation
    loading = true
    if (!loaded) root.textContent = '正在读取聊天设置…'
    root.inert = true
    try {
      const data = await api('lite', payload)
      if (generation !== context().generation) return
      draw(data)
      loaded = true
      if (payload) notify('新版聊天设置已保存。')
    } catch (e) {
      if (e.stale || generation !== context().generation) return
      if ([401, 403].includes(e.status)) return accessFailure(e)
      if (!loaded) root.textContent = '暂时无法读取聊天设置，请点击刷新重试。'
      notify(
        e.status === 409
          ? '其他管理员已更新设置，请刷新后重试。'
          : e.status === 400
            ? '请检查名单、额度和模型设置。'
            : '请求未确认，请刷新核对。',
        true,
      )
    } finally {
      if (generation === context().generation) {
        loading = false
        root.inert = false
      }
    }
  }
  return {
    reset: () => {
      reset()
      root.inert = false
    },
    open: () => {
      if (!loaded) request()
    },
    busy: () => dirty || loading,
    refresh: async () => {
      if (
        !dirty ||
        (await confirmChange('刷新将放弃未保存的聊天设置，是否继续？'))
      )
        await request()
    },
  }
}
