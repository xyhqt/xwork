window.XworkDashboard = ({
  api,
  notify,
  confirmChange,
  node,
  number,
  time,
  accessFailure,
  context,
}) => {
  const root = document.getElementById('dashboard')
  const alertState = document.getElementById('alert-state')
  const test = document.getElementById('alert-test')
  const cost = (n) =>
    '$' +
    (n / 1e6).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    })
  let revision = 0,
    testing = false,
    recipient
  function reset() {
    revision++
    root.replaceChildren()
    alertState.replaceChildren()
    recipient = null
    test.disabled = true
  }
  function alerts(info) {
    recipient = info?.ready ? info.recipient : null
    test.disabled = !recipient || testing
    const status = !info
      ? '暂时无法读取告警状态'
      : !info.ready
        ? '未配置'
        : info.failed
          ? '邮件待重试'
          : info.limited
            ? '今日自动提醒已达上限'
            : !info.checked
              ? '等待首次巡检'
              : Date.now() - info.checked > 900000
                ? '巡检已延迟'
                : info.active.length
                  ? '有待处理提醒'
                  : '巡检正常'
    const line = node('div', null, 'dash-status')
    line.append(
      node('span', status, 'state ' + (status === '巡检正常' ? 'good' : 'off')),
    )
    if (recipient) line.append(node('strong', recipient))
    for (const [key, label] of [
      ['checked', '上次巡检'],
      ['lastSent', '最近告警'],
      ['lastTest', '最近测试'],
    ]) {
      if (info?.[key]) line.append(node('span', label + ' ' + time(info[key])))
    }
    alertState.replaceChildren(line)
    for (const issue of info?.active || [])
      alertState.append(node('div', issue, 'dash-warning'))
  }
  test.onclick = async () => {
    const current = context()
    if (
      !current ||
      !recipient ||
      testing ||
      !(await confirmChange(
        '向 ' +
          recipient +
          ' 发送一封告警测试邮件？将使用一封发信额度，每小时最多测试一次。',
        '确认发送',
      )) ||
      context() !== current
    )
      return
    testing = true
    test.disabled = true
    try {
      const data = await api('alerts/test', {})
      if (current !== context()) return
      alerts(data)
      notify('测试邮件已提交至发信服务。')
    } catch (e) {
      if (e.stale || current !== context()) return
      if ([401, 403].includes(e.status)) return accessFailure(e)
      notify(e.status ? e.message : '未确认邮件提交，请稍后检查。', true)
    } finally {
      testing = false
      test.disabled = !recipient
    }
  }
  function trend(chat) {
    const wrap = node('section', null, 'ai-box')
    const header = node('div', null, 'ai-heading')
    const link = node('a', '成本与预算 →', 'table-action')
    link.href = '#costs'
    header.append(node('h2', '近 7 天 AI 调用'), link)
    wrap.append(header)
    if (!chat?.daily || !chat.day) {
      wrap.append(node('p', '暂无趋势数据。', 'muted'))
      return wrap
    }
    const days = Array.from({ length: 7 }, (_, i) => {
      const day = new Date(
        Date.parse(chat.day + 'T00:00:00Z') - (6 - i) * 86400000,
      )
        .toISOString()
        .slice(0, 10)
      return { day, calls: chat.daily.find((r) => r.day === day)?.calls || 0 }
    })
    const peak = Math.max(1, ...days.map((d) => d.calls))
    const chart = node('ol', null, 'dash-chart')
    for (const { day, calls } of days) {
      const item = node('li')
      const meter = node('div'),
        bar = node('div')
      bar.style.height = (100 * calls) / peak + '%'
      meter.append(bar)
      item.append(
        node('strong', number(calls)),
        meter,
        node(
          'span',
          day === chat.day ? '今天' : day.slice(5).replace('-', '/'),
        ),
      )
      item.title = day + ' · ' + number(calls) + ' 次'
      chart.append(item)
    }
    wrap.append(
      chart,
      node(
        'p',
        '合计 ' +
          number(days.reduce((n, d) => n + d.calls, 0)) +
          ' 次 · 按日本时间统计',
        'muted',
      ),
    )
    return wrap
  }
  function render(directory, chat) {
    const list = directory?.users
    const metrics = node('dl', null, 'ai-summary')
    const today = chat?.costs?.filter((r) => r.today)
    const sum = (key) => today?.reduce((n, r) => n + (r[key] || 0), 0)
    const calls = sum('calls'),
      missing = sum('missing')
    for (const [label, value, caption, href] of [
      [
        '注册用户',
        number(list?.length),
        list
          ? '已登录 ' + number(list.filter((u) => u.lastLogin).length) + ' 人'
          : '目录暂不可用',
        '#users',
      ],
      [
        '今日 AI 调用',
        number(calls),
        today
          ? '活跃用户 ' + new Set(today.map((r) => r.uid)).size + ' 人'
          : '用量暂不可用',
        '#lite',
      ],
      [
        '今日预估费用',
        !today
          ? '—'
          : calls && missing === calls
            ? '未计价'
            : cost(sum('micros')),
        !today
          ? '费用暂不可用'
          : missing
            ? missing + ' 次未计价'
            : '美元 · 含预留',
        '#costs',
      ],
      [
        '本月预估费用',
        !today
          ? '—'
          : chat.costs.length && chat.costs.every((r) => r.calls === r.missing)
            ? '未计价'
            : cost(chat.costs.reduce((n, r) => n + r.micros, 0)),
        !today
          ? '费用暂不可用'
          : chat.billing?.monthly == null
            ? '月预算不限'
            : '月预算 $' + chat.billing.monthly,
        '#costs',
      ],
    ]) {
      const card = node('div'),
        heading = node('dt'),
        a = node('a', label)
      a.href = href
      heading.append(a)
      card.append(heading, node('dd', value), node('small', caption))
      metrics.append(card)
    }
    root.replaceChildren(metrics, trend(chat))
  }
  async function load() {
    const stamp = ++revision,
      current = context()
    if (!current) return
    if (!root.children.length) root.textContent = '正在汇总账号与用量…'
    const safe = async (path) => {
      try {
        return await api(path)
      } catch (e) {
        if (
          stamp === revision &&
          current === context() &&
          [401, 403].includes(e.status)
        )
          accessFailure(e)
        return null
      }
    }
    const valid = () => stamp === revision && current === context()
    const status = safe('alerts').then((data) => {
      if (valid() && !testing) alerts(data)
    })
    const [directory, chat] = await Promise.all([
      safe('directory'),
      safe('lite'),
    ])
    if (valid()) render(directory, chat)
    await status
  }
  function refresh() {
    if (!document.hidden && context() && !root.closest('[data-panel]').hidden)
      load()
  }
  setInterval(refresh, 300000)
  document.addEventListener('visibilitychange', refresh)
  return { load, reset }
}
