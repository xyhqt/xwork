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
      ['attachments', '附件'],
      ['agents', '私人助手'],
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
    const searches = cap(data.searchLimit, label + ' 搜索每日上限'),
      storage = cap(data.storageMB ?? 250, label + ' 文件空间 MB')
    storage.max = 4096
    storage.required = true
    group.append('搜索每日上限', searches, '文件空间 MB', storage)
    return {
      group,
      values: () => ({
        imageLimit: limit(images),
        searchLimit: limit(searches),
        storageMB: limit(storage),
        attachments: fields.attachments.checked,
        agents: fields.agents.checked,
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
    function btn(text, fn) {
      const b = node('button', text, 'table-action')
      b.type = 'button'
      b.onclick = fn
      return b
    }
    const choices = (
      data.catalog ||
      data.available.map((id) => ({ id, label: id, provider: 'openai' }))
    ).map((m) => ({ ...m, on: data.models.includes(m.id) }))
    const allowed = () => choices.filter((c) => c.on).map((c) => c.id)
    const naming = node('select')
    function options(value, title = naming.value) {
      const list = allowed()
      for (const [s, old] of [
        [select, value],
        [naming, title],
      ]) {
        s.replaceChildren(...list.map((m) => new Option(m, m)))
        if (list.includes(old)) s.value = old
      }
    }
    function redraw() {
      const value = select.value
      models.replaceChildren()
      for (const [i, c] of choices.entries()) {
        const group = node('div', null, 'toolbar')
        const e = check(c.provider + ' · ' + c.id, c.on)
        e.box.onchange = () => {
          c.on = e.box.checked
          options(select.value)
        }
        const name = node('input')
        name.value = c.label
        name.setAttribute('aria-label', c.id + ' 显示名称')
        name.maxLength = 80
        name.required = true
        name.oninput = () => (c.label = name.value.trim())
        const note = node('input')
        note.value = c.description || ''
        note.placeholder = '模型说明（可选）'
        note.setAttribute('aria-label', c.id + ' 模型说明')
        note.maxLength = 300
        note.oninput = () => (c.description = note.value.trim())
        const move = (k) => {
          if (i + k < 0 || i + k >= choices.length) return
          choices.splice(i, 1)
          choices.splice(i + k, 0, c)
          dirty = true
          redraw()
        }
        group.append(
          e.label,
          name,
          note,
          btn('↑', () => move(-1)),
          btn('↓', () => move(1)),
          btn('移除', () => {
            choices.splice(i, 1)
            dirty = true
            redraw()
          }),
        )
        models.append(group)
      }
      options(value)
    }
    redraw()
    options(data.defaultModel, data.titleModel)
    const addModel = node('div', null, 'toolbar'),
      provider = node('select'),
      identifier = node('input')
    for (const p of ['openai', 'anthropic', 'google'])
      provider.add(new Option(p, p))
    identifier.placeholder = '模型 ID'
    addModel.append(
      provider,
      identifier,
      btn('添加模型', () => {
        const id = identifier.value.trim()
        if (
          !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(id) ||
          choices.some((c) => c.id === id)
        )
          return notify('请填写未重复的模型 ID。', true)
        choices.push({ id, label: id, provider: provider.value, on: true })
        identifier.value = ''
        dirty = true
        redraw()
      }),
    )
    const config = node('div', null, 'toolbar'),
      settings = {},
      secrets = {}
    function setting(name, label, values, initial) {
      const n = node('select')
      for (const v of values) n.add(new Option(String(v), String(v)))
      n.value = data[name] ?? initial
      n.setAttribute('aria-label', label)
      config.append(label, n)
      settings[name] = () =>
        Number.isInteger(initial) ? Number(n.value) : n.value
    }
    setting('quality', '生图质量', ['auto', 'low', 'medium', 'high'], 'auto')
    setting(
      'size',
      '生图尺寸',
      ['auto', '1024x1024', '1536x1024', '1024x1536'],
      'auto',
    )
    setting('searchProvider', '搜索服务', ['keenable', 'tavily'], 'keenable')
    setting('results', '来源数', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5)
    setting('searchTimeout', '搜索超时（秒）', [5, 10, 15, 20, 30, 60], 15)
    for (const [key, label] of [
      ['titles', '自动标题（每次消耗一次总额度）'],
      ['defaultSearch', '默认持续联网'],
    ]) {
      const c = check(label, !!data[key])
      config.append(c.label)
      settings[key] = () => c.box.checked
    }
    const system = node('textarea')
    system.maxLength = 4000
    system.placeholder = '通用助手指令'
    system.value = data.instructions || ''
    config.append('标题模型', naming, system)
    const creds = node('details')
    creds.append(node('summary', '服务商密钥 · 留空保留原值'))
    creds.append(
      node(
        'p',
        '测试已保存的密钥，仅查询模型列表或用量。连接成功不代表具备所有模型权限。',
        'muted',
      ),
    )
    for (const key of ['openai', 'image', 'anthropic', 'google', 'tavily']) {
      const n = node('input')
      n.type = 'password'
      n.autocomplete = 'new-password'
      n.placeholder =
        key +
        ' · ' +
        (data.keys?.[key]
          ? '已配置'
          : key === 'image'
            ? '跟随 OpenAI'
            : key === 'openai'
              ? '沿用设备配置'
              : '未配置')
      n.setAttribute('aria-label', key + ' 密钥')
      const line = node('div', null, 'toolbar')
      const reset = check(
        key === 'image'
          ? '跟随 OpenAI'
          : key === 'openai'
            ? '恢复设备配置'
            : '清除密钥',
        false,
      )
      const result = node('span', '', 'muted')
      result.setAttribute('role', 'status')
      reset.box.onchange = () => {
        n.disabled = reset.box.checked
        n.value = ''
        result.textContent = ''
      }
      n.oninput = () => (result.textContent = '')
      const test = btn('测试连接', async () => {
        if (n.value || reset.box.checked)
          return notify('请先保存密钥设置。', true)
        test.disabled = true
        result.textContent = '测试中…'
        try {
          const r = await api('lite', { testProvider: key })
          result.textContent = !r.configured
            ? '未配置密钥'
            : r.status >= 200 && r.status < 300
              ? '连接成功'
              : r.status
                ? '服务商返回 HTTP ' + r.status
                : '无法连接，请稍后重试'
        } catch (e) {
          if (e.stale || !line.isConnected) return
          if ([401, 403].includes(e.status)) return accessFailure(e)
          result.textContent = '测试失败，请稍后重试'
        } finally {
          test.disabled = false
        }
      })
      test.setAttribute('aria-label', key + ' 测试连接')
      line.append(n, test)
      if (data.keys?.[key]) line.append(reset.label)
      line.append(result)
      creds.append(line)
      secrets[key] = n
    }
    heading.append(
      node('h2', '可用模型'),
      models,
      addModel,
      '默认模型',
      select,
      node('h2', '助手、生成与搜索'),
      config,
      creds,
    )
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
      if (identifier.value.trim())
        return notify('请先添加模型或清空输入。', true)
      if (!allowed().length) return notify('请至少保留一个模型。', true)
      const payload = {
        version: data.version,
        ...tools.values(),
        enabled: enabled.box.checked,
        limit: limit(global),
        models: allowed(),
        catalog: choices.map(({ id, label, provider, description }) => ({
          description,
          id,
          label,
          provider,
        })),
        instructions: system.value,
        titleModel: naming.value,
        ...Object.fromEntries(
          Object.entries(settings).map(([k, f]) => [k, f()]),
        ),
        secrets: Object.fromEntries(
          Object.entries(secrets)
            .filter(([, i]) => i.disabled || i.value.trim())
            .map(([k, i]) => [k, i.disabled ? null : i.value.trim()]),
        ),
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
          Object.entries(payload.secrets)
            .filter(([, v]) => v === null)
            .map(([k]) => '将移除 ' + k + ' 的自定义密钥。')
            .join('') +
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
    const storage = node('section', null, 'section')
    function display(info) {
      const current = context().generation
      const stats = info.storage || {}
      const commands = node('div', null, 'toolbar'),
        list = node('div'),
        ids = new Set()
      const execute = async (action, offset = 0) => {
        if (loading || current !== context().generation) return
        if (
          action !== 'list' &&
          (!ids.size ||
            !(await confirmChange(
              {
                backup: '在 R4S 上备份',
                restore: '从 R4S 副本恢复',
                delete: '从 R4S 删除',
              }[action] +
                '选中的 ' +
                ids.size +
                ' 个文件？' +
                (action === 'delete'
                  ? '同盘副本会删除，已生成的云盘快照会保留。'
                  : ''),
            )))
        )
          return
        if (current !== context().generation) return
        loading = true
        storage.inert = true
        try {
          const result = await api('lite', {
            fileAdmin: { action, ids: [...ids], offset },
          })
          if (current === context().generation) display({ ...result, offset })
        } catch {
          notify('操作未确认，请刷新列表核对。', true)
        } finally {
          loading = false
          storage.inert = false
        }
      }
      commands.append(
        btn('加载附件', () => execute('list')),
        btn('本机备份', () => execute('backup')),
        btn('本机恢复', () => execute('restore')),
        btn('删除所选', () => execute('delete')),
      )
      if (info.offset)
        commands.append(btn('上一页', () => execute('list', info.offset - 100)))
      if (info.files?.length === 100)
        commands.append(
          btn('下一页', () => execute('list', (info.offset || 0) + 100)),
        )
      for (const f of info.files || []) {
        const account = data.users.find((x) => x.id === f.uid)?.email || f.uid
        const c = check(
          account +
            ' · ' +
            f.name +
            ' · ' +
            Math.ceil(f.size / 1024) +
            ' KB' +
            (f.backup ? ' · 已本机备份' : ''),
          false,
        )
        c.box.onchange = () =>
          c.box.checked ? ids.add(f.id) : ids.delete(f.id)
        list.append(c.label, node('br'))
      }
      storage.replaceChildren(
        node(
          'h2',
          '新版附件 · ' +
            (stats.n || 0) +
            ' 个 · ' +
            Math.ceil((stats.bytes || 0) / 1048576) +
            ' MB',
        ),
        node(
          'p',
          '这里仅管理 R4S 同盘副本，不包含阿里云盘快照。已本机备份 ' +
            (stats.saved || 0) +
            ' 个。',
          'muted',
        ),
        commands,
        list,
      )
      for (const item of info.fileLog || [])
        storage.append(
          node(
            'p',
            time(item.at) +
              ' · ' +
              item.actor +
              ' · ' +
              item.action +
              ' × ' +
              item.n,
            'muted',
          ),
        )
    }
    display(data)
    root.replaceChildren(form, storage, log)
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
            ? '请检查名单、额度、模型及已启用服务的密钥。'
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
