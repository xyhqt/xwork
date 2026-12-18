window.XworkAccounts = ({
  api,
  node,
  row,
  time,
  button,
  number,
  context,
  reload,
  toggle,
  confirmChange,
  notify,
  invalidate,
  accessFailure,
}) => {
  const $ = (id) => document.getElementById(id)
  const dialog = $('account-dialog'),
    body = $('account-body'),
    root = $('cost-root')
  const picked = new Set()
  const perPage = 20
  let pageIndex = 0,
    filterKey = '',
    directoryOk = false
  const chatByEmail = new Map(),
    monthly = new Map()
  const expiring = (u) =>
    u.registered &&
    !disabled(u) &&
    u.expires &&
    u.expires <= Date.now() + 7 * 86400000
  const memberFilters = [
    'member-state',
    'group-filter',
    'access-filter',
    'chat-filter',
    'member-order',
  ]
  function resetFilters() {
    for (const id of memberFilters) $(id).selectedIndex = 0
    $('user-search').value = ''
    filterKey = ''
    pageIndex = 0
    picked.clear()
  }
  let records = [],
    chat,
    version = 0,
    busy = false,
    visible = [],
    period = 'month',
    costView = 'uid'
  const admin = (u) => context().administrators.includes(u.email)
  const group = (u) =>
    admin(u) ? '管理员' : u.registered ? u.group || '普通用户' : '仅权限记录'
  const disabled = (u) =>
    u.disabled || u.banned || (u.expires && u.expires <= Date.now())
  const status = (u) =>
    !u.registered
      ? directoryOk
        ? '未注册'
        : '目录不可用'
      : disabled(u)
        ? '已停用'
        : u.lastLogin
          ? '已登录过'
          : '未登录过'
  const price = (n) =>
    '$' +
    (n / 1e6).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    })
  const cap = (n) => (n == null ? '不限' : '$' + n)
  const chatUser = (email) => chatByEmail.get(email)
  function table(headings, rows) {
    const wrap = node('div', undefined, 'table-wrap'),
      t = node('table')
    const tr = t.createTHead().insertRow()
    headings.forEach((h) => tr.append(node('th', h)))
    for (const tr of rows) {
      for (const [i, cell] of Array.from(tr.cells).entries())
        cell.dataset.label = headings[i]
    }
    t.createTBody().append(...rows)
    wrap.append(t)
    return wrap
  }
  function sum(rows) {
    const out = {}
    for (const k of [
      'calls',
      'input',
      'output',
      'micros',
      'images',
      'searches',
      'missing',
      'estimated',
      'pending',
    ])
      out[k] = rows.reduce((n, r) => n + (r[k] || 0), 0)
    return out
  }
  function money(label, value, max = 1000000) {
    const input = node('input'),
      el = node('label', label)
    Object.assign(input, {
      type: 'number',
      min: 0,
      max,
      step: 'any',
      value: value ?? '',
      placeholder: '不限',
    })
    el.append(input)
    return {
      el,
      input,
      read: () => (input.value === '' ? null : input.valueAsNumber),
    }
  }
  function reset() {
    version++
    picked.clear()
    costView = 'uid'
    period = 'month'
    records = []
    chat = null
    busy = false
    visible = []
    resetFilters()
    chatByEmail.clear()
    monthly.clear()
    directoryOk = false
    $('member-overview').replaceChildren()
    $('pick-all').checked = false
    $('directory-state').textContent = ''
    root.replaceChildren()
    dialog.close()
    body.replaceChildren()
    $('account-title').textContent = $('account-error').textContent = ''
  }
  async function load(page) {
    const rev = ++version
    if (page === 'users') {
      $('directory-state').textContent = '正在同步账号与聊天权限…'
      records = []
      directoryOk = false
      chat = null
      chatByEmail.clear()
      monthly.clear()
      picked.clear()
      draw()
    } else root.textContent = '正在读取本月用量…'
    const [directory, gateway] = await Promise.allSettled([
      page === 'users' ? api('directory') : null,
      api('lite'),
    ])
    if (rev !== version || !context()) return
    for (const r of [directory, gateway]) {
      if ([401, 403].includes(r.reason?.status)) return accessFailure(r.reason)
    }
    chat = gateway.value || null
    if (page === 'costs') return costs()
    directoryOk = !!directory.value
    for (const u of chat?.users || []) chatByEmail.set(u.email, u)
    for (const r of chat?.costs || []) {
      const total = monthly.get(r.uid) || { calls: 0, missing: 0, micros: 0 }
      for (const key of ['calls', 'missing', 'micros'])
        total[key] += r[key] || 0
      monthly.set(r.uid, total)
    }
    const all = new Map(context().users.map((u) => [u.email, { ...u }]))
    for (const u of directory.value?.users || [])
      all.set(u.email, { downloadAccess: false, ...all.get(u.email), ...u })
    for (const u of chat?.users || [])
      if (!all.has(u.email))
        all.set(u.email, { email: u.email, downloadAccess: false })
    records = [...all.values()]
    picked.clear()
    $('directory-state').textContent = [
      !directory.value ? '无法读取注册目录，当前仅显示权限记录。' : '',
      !chat ? '聊天用量暂不可用。' : '',
    ]
      .join(' ')
      .trim()
    draw()
  }
  const eligible = (u) => u.registered && !admin(u)
  function selection() {
    const items = visible.filter(eligible)
    $('pick-all').disabled = !items.length || busy
    $('pick-all').checked =
      !!items.length && items.every((u) => picked.has(u.email))
    $('pick-all').indeterminate =
      !$('pick-all').checked && items.some((u) => picked.has(u.email))
    $('apply-members').disabled = busy || !picked.size
    $('apply-members').textContent = '批量应用（' + picked.size + '）'
  }
  function draw(saving = false) {
    if (!context()) return
    const search = $('user-search').value.trim().toLowerCase()
    const key = JSON.stringify([
      search,
      ...memberFilters.map((id) => $(id).value),
    ])
    if (key !== filterKey) {
      filterKey = key
      pageIndex = 0
      picked.clear()
    }
    const [state, g, download, ai, order] = memberFilters.map(
      (id) => $(id).value,
    )
    const matches = (filter, flag) =>
      filter === 'all' || !!flag === (filter === 'enabled')
    const filtered = records.filter(
      (u) =>
        u.email.includes(search) &&
        (g === '全部' || g === group(u)) &&
        (state === '全部' ||
          (state === '即将到期' ? expiring(u) : state === status(u))) &&
        matches(download, u.downloadAccess) &&
        (ai === 'all' || (chat && matches(ai, chatUser(u.email)?.enabled))),
    )
    const usage = (u) => monthly.get(chatUser(u.email)?.id || u.id)
    const value = (u) => {
      if (order === 'recent') return Date.parse(u.lastLogin) || 0
      if (order === 'registered') return Date.parse(u.registered) || 0
      if (order === 'expires') return -(u.expires || Number.MAX_SAFE_INTEGER)
      if (order === 'calls') return chatUser(u.email)?.used || 0
      if (order === 'cost') return usage(u)?.micros || 0
      return 0
    }
    filtered.sort(
      (a, b) => value(b) - value(a) || a.email.localeCompare(b.email),
    )
    const pages = Math.max(1, Math.ceil(filtered.length / perPage))
    pageIndex = Math.min(pageIndex, pages - 1)
    visible = filtered.slice(pageIndex * perPage, (pageIndex + 1) * perPage)
    for (const email of picked)
      if (!visible.some((u) => u.email === email)) picked.delete(email)
    $('users-page').textContent = pageIndex + 1 + ' / ' + pages
    $('users-prev').disabled = pageIndex === 0
    $('users-next').disabled = pageIndex + 1 >= pages
    $('users-page').parentElement.hidden = pages === 1
    $('user-count').textContent =
      filtered.length + ' / ' + records.length + ' 条记录'
    const stats = $('member-overview')
    stats.replaceChildren()
    for (const [title, count] of [
      [
        '注册用户',
        directoryOk ? records.filter((u) => u.registered).length : null,
      ],
      [
        '今日使用 AI',
        chat ? records.filter((u) => chatUser(u.email)?.used > 0).length : null,
      ],
      ['7 天内到期', directoryOk ? records.filter(expiring).length : null],
      [
        '已停用',
        directoryOk
          ? records.filter((u) => u.registered && disabled(u)).length
          : null,
      ],
    ]) {
      const item = node('div')
      item.append(node('dt', title), node('dd', number(count)))
      stats.append(item)
    }
    const rows = visible.map((u) => {
      const cell = node('div'),
        box = node('input'),
        info = chatUser(u.email)
      box.type = 'checkbox'
      box.checked = picked.has(u.email)
      box.disabled = !eligible(u)
      box.setAttribute('aria-label', '选择 ' + u.email)
      box.onchange = () => {
        if (box.checked) picked.add(u.email)
        else picked.delete(u.email)
        selection()
      }
      cell.append(
        box,
        button(u.email, () => details(u)),
        node('small', group(u)),
      )
      const badge = node('div')
      badge.append(
        node(
          'span',
          status(u),
          'state ' + (disabled(u) ? 'off' : u.lastLogin ? 'good' : ''),
        ),
      )
      if (u.registered)
        badge.append(
          node(
            'small',
            u.expires ? time(u.expires).split(' ')[0] + ' 到期' : '长期',
            expiring(u) ? 'cost-warn' : '',
          ),
        )
      const total = usage(u)
      const aiCost =
        !chat || !chat.costs
          ? '—'
          : total?.calls && total.calls === total.missing
            ? '未计价'
            : price(total?.micros || 0)
      const action = button(u.downloadAccess ? '停用下载' : '开通下载', () =>
        toggle(u),
      )
      action.disabled = saving || busy
      const controls = node('div')
      controls.append(
        button('详情', () => details(u)),
        action,
      )
      return row([
        cell,
        badge,
        u.lastLogin ? time(u.lastLogin) : '—',
        !chat
          ? '—'
          : (info?.enabled ? '已开通' : '未开通') +
            ' / ' +
            number(info?.used || 0),
        aiCost,
        (u.downloadAccess ? '已开通' : '未开通') + ' / ' + number(u.used),
        controls,
      ])
    })
    if (!rows.length) {
      const tr = node('tr'),
        td = node('td', '暂无匹配账号', 'empty-cell')
      td.colSpan = 7
      tr.append(td)
      rows.push(tr)
    }
    $('user-rows').replaceChildren(...rows)
    selection()
  }
  for (const id of memberFilters)
    if (id !== 'access-filter') $(id).onchange = () => draw()
  $('clear-members').onclick = () => {
    resetFilters()
    draw()
  }
  for (const [id, step] of [
    ['users-prev', -1],
    ['users-next', 1],
  ])
    $(id).onclick = () => {
      pageIndex = Math.max(0, pageIndex + step)
      picked.clear()
      draw()
      $('user-count').scrollIntoView({ block: 'start' })
    }
  $('pick-all').onchange = () => {
    for (const u of visible.filter(eligible)) {
      if ($('pick-all').checked) picked.add(u.email)
      else picked.delete(u.email)
    }
    draw()
  }
  $('account-close').onclick = () => dialog.close()
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault()
  }
  async function run(question, task, success = '已保存') {
    const s = context()
    if (
      busy ||
      !s ||
      !(await confirmChange(question, '确认')) ||
      s !== context()
    )
      return
    busy = true
    body.inert = root.inert = true
    $('apply-members').disabled = true
    $('account-error').textContent = ''
    try {
      await task()
      if (context() !== s) return
      dialog.close()
      invalidate()
      await reload()
      if (context()) notify(success)
    } catch (e) {
      if (e.stale || s !== context()) return
      const msg =
        e.status === 409
          ? '设置已变更，请关闭后刷新再试。'
          : e.message || '操作未确认，请刷新核对。'
      if (dialog.open) $('account-error').textContent = msg
      else notify(msg, true)
    } finally {
      busy = false
      body.inert = root.inert = false
      selection()
    }
  }
  const act = (u, action, extra) =>
    api('account', {
      id: u.id,
      email: u.email,
      action,
      version: u.version || 0,
      ...extra,
    })
  function changeChat(items, enabled) {
    if (!chat) throw Error('请刷新聊天设置后重试。')
    const users = chat.users.map((u) => ({ ...u }))
    for (const item of items) {
      const existing = users.find((u) => u.email === item.email)
      if (existing) existing.enabled = enabled
      else if (enabled)
        users.push({ email: item.email, enabled: true, limit: null })
    }
    return api('lite', { version: chat.version, users })
  }
  $('apply-members').onclick = () => {
    const select = $('member-action'),
      value = select.value
    const items = visible.filter((u) => eligible(u) && picked.has(u.email))
    if (!items.length) return
    run(
      '确认对 ' +
        items.length +
        ' 个账号应用“' +
        select.selectedOptions[0].text +
        '”？\n' +
        items.map((u) => u.email).join('\n'),
      async () => {
        if (value.endsWith('chat')) return changeChat(items, value === 'chat')
        let done = 0
        const original = context()
        for (const u of items) {
          if (original !== context()) throw Error('会话已变更，已中止。')
          try {
            if (value.endsWith('download'))
              await api('permissions', {
                email: u.email,
                enabled: value === 'download',
              })
            else
              await act(u, 'profile', {
                group: value,
                expires: u.expires || null,
              })
            done++
          } catch {
            throw Error('已完成 ' + done + ' 个，剩余操作未确认，请刷新核对。')
          }
        }
      },
    )
  }
  function details(u) {
    if (busy) return
    $('account-title').textContent = u.email
    $('account-error').textContent = ''
    body.replaceChildren()
    const info = chatUser(u.email)
    const invited =
      u.invited ||
      context().audit.find(
        (a) => a.action === 'invite.sent' && a.detail.email === u.email,
      )?.at
    body.append(
      node(
        'p',
        [group(u), status(u), u.confirmed ? '邮箱已确认' : '邮箱未确认'].join(
          ' · ',
        ),
      ),
      node(
        'p',
        '注册 ' +
          (u.registered ? time(u.registered) : '—') +
          '　最近登录 ' +
          (u.lastLogin ? time(u.lastLogin) : '—'),
      ),
      node(
        'p',
        '最近邀请 ' +
          (invited ? time(invited) : '无记录') +
          '　有效期 ' +
          (u.expires ? time(u.expires) : '长期'),
      ),
      node(
        'p',
        '图片下载' +
          (u.downloadAccess ? '已开通' : '未开通') +
          ' · 今日 ' +
          number(u.used) +
          ' 次',
      ),
    )
    if (invited && !u.message)
      body.append(
        node('p', '历史邀请未保存投递编号，无法查询投递结果。', 'muted'),
      )
    if (eligible(u)) {
      const tools = node('div', undefined, 'toolbar')
      if (u.message) {
        const result = node('span')
        tools.append(
          button('查投递状态', async () => {
            result.textContent = '查询中…'
            try {
              const { status } = await act(u, 'delivery')
              result.textContent =
                {
                  delivered: '已投递',
                  sent: '已发送',
                  bounced: '退信',
                  failed: '失败',
                  delayed: '延迟',
                  delivery_delayed: '延迟',
                  opened: '已打开',
                  clicked: '已点击',
                  complained: '被投诉',
                  suppressed: '已拦截',
                }[status] || '暂无回执'
            } catch {
              result.textContent = '查询失败'
            }
          }),
          result,
        )
      }
      if (!u.lastLogin && !disabled(u))
        tools.append(
          button('重发邀请', () =>
            run(
              '向 ' + u.email + ' 发送邀请邮件？',
              () => act(u, 'resend'),
              '邀请邮件已提交',
            ),
          ),
        )
      tools.append(
        button(
          disabled(u) ? '恢复账号' : '停用账号',
          () =>
            run(
              (disabled(u)
                ? '恢复登录和原权限，已过期的有效期将清除。'
                : '禁止新登录、下载和聊天。已验证的聊天会话最多缓存 60 秒，已开始的请求可能继续。') +
                '\n' +
                u.email,
              () => act(u, disabled(u) ? 'enable' : 'disable'),
            ),
          'table-action danger',
        ),
      )
      body.append(tools)
      const form = node('form', undefined, 'toolbar'),
        select = node('select'),
        date = node('input')
      select.setAttribute('aria-label', '用户分组')
      for (const name of ['普通用户', 'VIP'])
        select.add(new Option(name, name, false, name === group(u)))
      date.type = 'date'
      if (u.expires)
        date.value = new Date(u.expires + 32400000 - 1)
          .toISOString()
          .slice(0, 10)
      const expiry = node('label', '有效期至（当天结束）')
      expiry.append(date)
      form.append(select, expiry, node('button', '保存分组和有效期'))
      form.onsubmit = (e) => {
        e.preventDefault()
        const expires = date.value
          ? Date.parse(date.value + 'T00:00:00+09:00') + 86400000
          : null
        if (expires && expires <= Date.now()) {
          $('account-error').textContent = '请选择今天或未来日期。'
          return
        }
        run('保存 ' + u.email + ' 的分组及有效期？留空表示长期有效。', () =>
          act(u, 'profile', { group: select.value, expires }),
        )
      }
      body.append(form)
    }
    body.append(node('h3', 'AI 聊天'))
    if (!chat) body.append(node('p', '暂时无法读取聊天权限。'))
    else {
      if (u.registered)
        body.append(
          button(info?.enabled ? '停用聊天' : '开通聊天', () =>
            run(
              (info?.enabled ? '停用 ' : '开通 ') + u.email + ' 的聊天权限？',
              () => changeChat([u], !info?.enabled),
            ),
          ),
        )
      if (info) {
        body.append(
          node(
            'p',
            '今日调用 ' +
              number(info.used) +
              ' / ' +
              (info.limit ?? '不限') +
              ' · 图片 ' +
              number(info.images) +
              ' · 搜索 ' +
              number(info.searches),
          ),
        )
        if (chat.billing) {
          const personal = chat.costs.filter((r) => r.uid === (info.id || u.id))
          const total = sum(personal)
          body.append(
            node(
              'p',
              '本月 ' +
                number(total.calls) +
                ' 次 · ' +
                number(total.input + total.output) +
                ' Token · 预估 ' +
                (total.calls && total.calls === total.missing
                  ? '未计价'
                  : price(total.micros)) +
                ' · 未计价 ' +
                total.missing +
                ' 次',
            ),
          )
          const models = new Map()
          for (const r of personal) {
            if (!models.has(r.model)) models.set(r.model, [])
            models.get(r.model).push(r)
          }
          if (models.size) {
            const usage = node('details', null, 'member-models')
            usage.append(node('summary', '本月分模型用量'))
            for (const [id, list] of models) {
              const t = sum(list)
              usage.append(
                node(
                  'p',
                  id +
                    ' · ' +
                    number(t.calls) +
                    ' 次 · ' +
                    number(t.input + t.output) +
                    ' Token · ' +
                    (t.calls === t.missing ? '未计价' : price(t.micros)),
                ),
              )
            }
            body.append(usage)
          }
          body.append(budgetForm(u.email))
        }
      }
    }
    dialog.showModal()
  }
  function budgetForm(email) {
    const source = chat,
      data = email ? source.billing.people[email] || {} : source.billing
    const form = node('form'),
      rates = {},
      checks = []
    const daily = money('每日预算（美元）', data.daily),
      monthly = money('每月预算（美元）', data.monthly)
    const fields = node('div', undefined, 'toolbar')
    fields.append(daily.el, monthly.el)
    form.append(
      node('h3', email ? '个人预算和模型' : '全站预算'),
      fields,
      node(
        'p',
        '留空不限，0 暂停。个人与全站预算同时生效，余额不足时拒绝新请求。',
        'muted',
      ),
    )
    let search
    if (email) {
      const follow = node('input'),
        label = node('label', '', 'check-label')
      follow.type = 'checkbox'
      follow.checked = !data.models
      label.append(follow, '跟随全站可用模型')
      form.append(label)
      for (const id of source.models) {
        const label = node('label', '', 'check-label'),
          toggle = node('input')
        toggle.type = 'checkbox'
        toggle.checked = !data.models || data.models.includes(id)
        toggle.value = id
        toggle.disabled = follow.checked
        label.append(toggle, id)
        form.append(label)
        checks.push(toggle)
      }
      follow.onchange = () =>
        checks.forEach((c) => {
          c.disabled = follow.checked
        })
    } else {
      const details = node('section', null, 'cost-rates')
      details.append(
        node('h3', '模型价格与搜索成本'),
        node(
          'p',
          '单价单位为美元 / 百万 Token。启用预算后，未定价模型无法调用。调价只影响后续请求。',
          'muted',
        ),
      )
      for (const [id, rate] of Object.entries(data.rates)) {
        rates[id] = ['输入', '缓存', '输出', '图片输入']
          .slice(0, rate?.length || 3)
          .map((label, i) => {
            const { el, input, read } = money(label, rate?.[i], 10000)
            input.setAttribute('aria-label', id + ' ' + label)
            input.placeholder = '未定价'
            return { el, input, read }
          })
        const line = node('div', null, 'cost-rate')
        line.append(node('strong', id), ...rates[id].map((f) => f.el))
        details.append(line)
      }
      search = money('每次联网搜索附加费（美元）', data.search)
      search.input.required = true
      details.append(search.el)
      form.append(details)
    }
    const save = node(
      'button',
      email ? '保存个人预算和模型' : '保存预算及价格',
      'primary',
    )
    if (email) form.append(save)
    else {
      form.className = 'ai-box'
      const footer = node('div', null, 'ai-save')
      const status = node('span', '设置已同步', 'muted')
      status.setAttribute('role', 'status')
      save.disabled = true
      form.oninput = () => {
        save.disabled = false
        status.textContent = '有未保存的修改'
      }
      footer.append(status, save)
      form.append(footer)
    }
    form.onsubmit = (e) => {
      e.preventDefault()
      const budget = { daily: daily.read(), monthly: monthly.read() }
      const warn = (text) => {
        if (email) $('account-error').textContent = text
        else notify(text, true)
      }
      if (email) {
        budget.email = email
        budget.models = checks[0]?.disabled
          ? null
          : checks.filter((c) => c.checked).map((c) => c.value)
        if (!budget.models?.length && budget.models !== null)
          return warn('请至少选择一个模型。')
      } else {
        budget.search = search.read()
        budget.rates = {}
        for (const [id, fields] of Object.entries(rates)) {
          const values = fields.map((f) => f.read())
          if (values.every((v) => v === null) && !data.rates[id])
            budget.rates[id] = null
          else if (values.includes(null) || !values[0] || !values[2]) {
            fields
              .find(
                (f, i) =>
                  values[i] === null || ((i === 0 || i === 2) && !values[i]),
              )
              .input.focus()
            return warn(id + ' 请填写完整价格，输入和输出单价应大于零。')
          } else budget.rates[id] = values
        }
      }
      run(
        (email || '全站') +
          ' · 每日 ' +
          cap(budget.daily) +
          ' · 每月 ' +
          cap(budget.monthly) +
          '。确认保存并对后续请求生效？',
        () => api('lite', { version: source.version, budget }),
      )
    }
    return form
  }
  function costs() {
    if (!chat?.billing || !chat.costs) {
      root.textContent = '暂时无法获取 AI 成本，请刷新重试。'
      return
    }
    const byUid = new Map(chat.users.filter((u) => u.id).map((u) => [u.id, u]))
    const rows = chat.costs,
      today = rows.filter((r) => r.today),
      totals = sum(rows),
      now = sum(today)
    const metrics = node('dl', null, 'cost-summary')
    for (const [label, value, limit] of [
      ['今日预估', now, chat.billing.daily],
      ['本月预估', totals, chat.billing.monthly],
    ]) {
      const block = node('div')
      const heading = node('dt', label)
      heading.append(node('span', number(value.calls) + ' 次调用'))
      const amount = node(
        'dd',
        value.calls && value.calls === value.missing
          ? '未计价'
          : price(value.micros),
      )
      block.append(heading, amount)
      if (limit == null) block.append(node('small', '预算不限'))
      else if (limit === 0)
        block.append(node('small', '预算为 $0 · 已暂停', 'cost-alert'))
      else {
        const max = Math.round(limit * 1e6)
        const spent = value.micros
        const progress = node('progress')
        progress.setAttribute('aria-label', label + '预算使用比例')
        progress.max = Math.max(1, max)
        progress.value = Math.min(spent, max)
        const tone =
          spent >= max ? 'cost-alert' : spent >= max * 0.8 ? 'cost-warn' : ''
        progress.className = tone
        if (tone === 'cost-warn')
          heading.append(
            node(
              'span',
              '已用 ' + Math.floor((100 * spent) / max) + '%',
              'cost-warn',
            ),
          )
        block.append(
          progress,
          node(
            'small',
            '预算 ' +
              cap(limit) +
              ' · ' +
              (spent >= max ? '预算已用完' : '剩余 ' + price(max - spent)),
            tone,
          ),
        )
      }
      if (value.missing)
        block.append(
          node('small', number(value.missing) + ' 次未计价', 'cost-warn'),
        )
      if (value.calls)
        block.append(
          node(
            'small',
            '计价覆盖率 ' +
              (((value.calls - value.missing) * 100) / value.calls).toFixed(1) +
              '% · 回执 ' +
              number(
                (label === '今日预估' ? today : rows).reduce(
                  (n, r) => n + (r.receipts || 0),
                  0,
                ),
              ) +
              ' 次',
          ),
        )
      metrics.append(block)
    }
    const tokens = node('div')
    tokens.append(
      node('dt', '本月 Token'),
      node('dd', number(totals.input + totals.output)),
      node(
        'small',
        '输入 ' + number(totals.input) + ' · 输出 ' + number(totals.output),
      ),
    )
    metrics.append(tokens)
    const nav = node('div', null, 'cost-nav')
    nav.setAttribute('role', 'group')
    nav.setAttribute('aria-label', '费用分区')
    const rank = node('section', null, 'ai-box')
    const heading = node('div', null, 'ai-heading')
    const title = node('h2')
    const periods = node('div', null, 'cost-period')
    const breakdown = node('div')
    heading.append(title, periods)
    rank.append(heading, breakdown)
    const trend = window.XworkTrends({
      api,
      node,
      number,
      price,
      button,
      accessFailure,
      current: () => root.contains(trend.panel) && !!context(),
    })
    const ledger = window.XworkReconcile({
      node,
      button,
      api,
      price,
      number,
      table,
      row,
      confirmChange,
      accessFailure,
      current: () => root.contains(ledger.panel) && !!context(),
    })
    const budget = budgetForm()
    const history = node('div')
    function display() {
      for (const tab of nav.children)
        tab.setAttribute('aria-pressed', String(tab.value === costView))
      budget.hidden = costView !== 'budget'
      history.hidden = costView !== 'history'
      trend.panel.hidden = costView !== 'trend'
      if (!trend.panel.hidden) trend.open()
      ledger.panel.hidden = costView !== 'reconcile'
      if (!ledger.panel.hidden) ledger.open()
      rank.hidden =
        !ledger.panel.hidden ||
        !budget.hidden ||
        !history.hidden ||
        !trend.panel.hidden
      if (rank.hidden) return
      for (const el of periods.children)
        el.setAttribute('aria-pressed', String(el.value === period))
      const selected = period === 'day' ? today : rows
      const overall = sum(selected)
      const users = costView === 'uid'
      title.textContent = users ? '用户消费排行' : '模型用量与费用占比'
      breakdown.replaceChildren()
      if (!selected.length) {
        breakdown.append(node('p', '本期还没有调用记录。', 'muted'))
        return
      }
      breakdown.append(
        node(
          'p',
          '共 ' +
            number(overall.calls) +
            ' 次调用 · 估算用量 ' +
            overall.estimated +
            ' 次 · 未计价 ' +
            overall.missing +
            ' 次 · 预留中 ' +
            overall.pending +
            ' 次',
          'muted',
        ),
      )
      const grouped = new Map()
      for (const r of selected) {
        const id = r[costView]
        if (!grouped.has(id)) grouped.set(id, [])
        grouped.get(id).push(r)
      }
      const sorted = [...grouped]
        .map(([id, list]) => [id, sum(list)])
        .sort((a, b) => b[1].micros - a[1].micros)
      breakdown.append(
        table(
          [
            users ? '用户' : '模型',
            '预估费用',
            '费用占比',
            '调用',
            '图片 / 搜索',
            '输入 Token',
            '输出 Token',
            '未计价',
          ],
          sorted.map(([id, t]) => {
            const name = users
              ? byUid.get(id)?.email || '未关联 · ' + id.slice(0, 8)
              : id
            const unpriced = t.calls === t.missing
            const share = node('div', '—', 'cost-share')
            if (overall.micros && !unpriced) {
              const bar = node('progress')
              bar.max = overall.micros
              bar.value = t.micros
              bar.setAttribute('aria-hidden', 'true')
              share.replaceChildren(
                ((100 * t.micros) / overall.micros).toFixed(1) + '%',
                bar,
              )
            }
            return row([
              name,
              unpriced ? '—' : price(t.micros),
              share,
              number(t.calls),
              t.images + ' / ' + t.searches,
              number(t.input),
              number(t.output),
              t.missing,
            ])
          }),
        ),
      )
    }
    for (const [container, items] of [
      [
        nav,
        [
          ['uid', '用户排行'],
          ['model', '模型排行'],
          ['trend', '使用趋势'],
          ['reconcile', '消费对账'],
          ['history', '调用明细'],
          ['budget', '预算与定价'],
        ],
      ],
      [
        periods,
        [
          ['month', '本月'],
          ['day', '今日'],
        ],
      ],
    ]) {
      for (const [id, label] of items) {
        const tab = button(
          label,
          () => {
            if (container === nav) costView = id
            else period = id
            display()
          },
          '',
        )
        tab.value = id
        container.append(tab)
      }
    }
    const note = node(
      'p',
      '金额为美元估算，以服务商账单为准。每日和每月 1 日按日本时间零点重置。',
      'muted cost-note',
    )
    root.replaceChildren(
      metrics,
      note,
      nav,
      rank,
      trend.panel,
      ledger.panel,
      history,
      budget,
    )
    history.className = 'ai-box'
    const historyHead = node('div', null, 'ai-heading')
    const historyTabs = node('div', null, 'cost-period')
    const historyTitle = node('h2')
    const records = node('div')
    historyHead.append(historyTitle, historyTabs)
    history.append(historyHead, records)
    for (const [label, title, headers, items] of [
      [
        '每日汇总',
        '近 30 天有调用的日期',
        ['日期', '调用', '已计价部分（估算）', '未计价次数'],
        chat.daily?.map((r) =>
          row([
            r.day,
            r.calls,
            r.micros == null ? '—' : price(r.micros),
            r.missing,
          ]),
        ),
      ],
      [
        '最近调用',
        '最近 20 次调用',
        ['日期', '用户', '模型或操作', '预估费用', '计价依据'],
        chat.recent?.map((r) =>
          row([
            r.day,
            byUid.get(r.uid)?.email || '未关联',
            r.model,
            r.micros == null ? '—' : price(r.micros),
            r.micros == null
              ? '未计价'
              : {
                  usage: '用量回执',
                  estimate: '估算',
                  pending: '预留',
                  interrupted: '中断预留',
                }[r.source] || '—',
          ]),
        ),
      ],
    ]) {
      const tab = button(
        label,
        () => {
          historyTitle.textContent = title
          records.replaceChildren(
            items?.length
              ? table(headers, items)
              : node('p', '暂无调用记录。', 'muted'),
          )
          for (const other of historyTabs.children)
            other.setAttribute('aria-pressed', String(other === tab))
        },
        '',
      )
      historyTabs.append(tab)
    }
    historyTabs.lastElementChild.click()
    root.append(
      node(
        'p',
        '统计包含自动标题、联网与图片请求。未计价调用只计次数，缺少 Token 回执时按内容长度或图片估算。预算按预估费用控制。',
        'muted cost-note',
      ),
    )
    display()
  }
  return { load, reset, draw }
}
