window.XworkOperations = ({
  api,
  context,
  node,
  notify,
  confirmChange,
  accessFailure,
}) => {
  const el = (id) => document.getElementById('ops-' + id)
  const messages = {
    upstream: '近 15 分钟至少 10 次请求，失败率达到 30%，请检查模型和联网服务',
    copies: 'R4S 留有包含明文密钥的隔离恢复副本，请在核验后清理',
    verify: '超过 100 天没有成功校验快照，请检查季度恢复任务',
    monitor: '巡检已中断，请检查 R4S 定时任务',
    gateway: '聊天网关连续两次检查失败',
    memory: '聊天容器内存连续 3 次达到 90%，请检查内存趋势',
    oom: '近 2 小时聊天容器因内存不足终止过进程',
    memoryMonitor: '聊天容器内存采集失败，请检查巡检脚本',
    disk: 'R4S 剩余空间低于 15% 或 2 GB，请清理磁盘',
    schedule: '未检测到每日备份任务',
    backup: '云盘备份失败，请检查授权、空间和网络后重试',
    late: '近 30 小时没有成功备份',
    cleanup: '历史清理未完成，下次备份时重试',
    job: '上次手动任务失败，请检查云盘授权与空间后重试',
    stalled: '任务已超时，请检查 R4S',
    offline: '无法读取聊天状态，请检查网络或网关',
  }
  const labels = {
    backup: '立即备份',
    verify: '校验快照',
    recover: '恢复缺失附件',
    restore: '隔离恢复整份快照',
  }
  const details = {
    backup:
      '将当前已保存的聊天设置和普通附件加密备份到阿里云盘。聊天正文和临时文件不会上传。',
    verify: '下载并校验所选快照。校验后清除临时文件。',
    recover:
      '将所选快照中缺失的附件恢复到原账号，包括曾主动删除的文件。跳过已有文件、停用账号及超出额度的文件。不会改动权限和密钥。',
    restore:
      '在 R4S 私有目录生成独立的明文恢复副本，含密钥和后台配置。不会覆盖当前服务。需由服务器管理员在使用后清理。',
  }
  const when = (ms) =>
    ms
      ? new Intl.DateTimeFormat('zh-CN', {
          timeZone: 'Asia/Shanghai',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).format(ms)
      : '暂无'
  let timer,
    epoch = 0,
    pending = false,
    current,
    last = '',
    failures = 0
  const active = () =>
    context().ready && location.origin === 'https://tools.xyh.com.de'
  function reset() {
    clearTimeout(timer)
    epoch++
    pending = false
    current = null
    last = ''
    failures = 0
    for (const id of ['panel', 'banner', 'summary']) {
      el(id).replaceChildren()
      el(id).hidden = true
      el(id).inert = false
    }
  }
  function draw(s) {
    const summary = el('summary'),
      banner = el('banner'),
      panel = el('panel')
    const alerts = s.alerts.map((k) => messages[k]).filter(Boolean)
    const selected = el('snapshot')?.value
    const state = alerts.length
      ? '需要处理'
      : s.busy
        ? '任务进行中'
        : '运行正常'
    const badge = () =>
      node('span', state, 'state ' + (alerts.length ? 'off' : 'good'))
    const link = node('a', '查看监控', 'table-action')
    link.href = '#lite'
    summary.replaceChildren(
      node('strong', '聊天服务'),
      node('span',s.total ? 'R4S 磁盘剩余 ' + (s.free / 1e9).toFixed(1) + ' GB' : '磁盘数据暂不可用', 'muted'),
      badge(),
      node(
        'span',
        s.success
          ? '最近备份 ' + when(s.success.at) + '（北京时间）'
          : '暂无成功备份记录',
        'muted',
      ),
      link,
    )
    summary.hidden = false
    banner.hidden = !alerts.length
    banner.replaceChildren(...alerts.map((m) => node('div', m)))
    const signal = alerts.join('。')
    if (
      signal &&
      last !== signal &&
      window.Notification?.permission === 'granted' &&
      localStorage.getItem('xwork-ops-alert') === 'on'
    ) {
      try {
        new Notification('Xwork 管理提醒', { body: signal, tag: 'xwork-ops' })
      } catch {}
    }
    last = signal
    panel.hidden = false
    const head = node('div', null, 'ops-row')
    const button = (label, fn, disabled = false) => {
      const b = node('button', label, 'table-action')
      b.type = 'button'
      b.disabled = disabled
      b.onclick = fn
      return b
    }
    head.append(
      node('h2', '运行监控与备份'),
      badge(),
      button('刷新状态', () => poll()),
    )
    if (!s.total) {
      panel.replaceChildren(head)
      return
    }
    const grid = node('div', null, 'ops-grid')
    const metric = (title, value, caption) => {
      const card = node('div')
      card.append(
        node('span', title),
        node('strong', value),
        node('small', caption),
      )
      grid.append(card)
    }
    metric(
      '聊天网关',
      s.alerts.includes('monitor')
        ? '巡检中断'
        : s.failures
          ? '检查失败'
          : '正常',
      '最近检查 ' + when(s.pulse),
    )
    const mib = (n) => (n / 1048576).toFixed(1)
    for (const [key, label] of [['gateway', '网关内存'], ['tunnel', '隧道内存']]) {
      if (!s.memory) continue
      const m = s.memory[key]
      if (!m) {
        metric(label, '暂无数据', '等待下次采集')
        continue
      }
      metric(
        label,
        mib(m.current) + ' / ' + mib(m.limit) + ' MiB',
        '峰值 ' + mib(m.peak) + ' MiB · 累计 OOM 终止 ' + m.oomKills + ' 次',
      )
    }
    const gb = (n) => (n / 1e9).toFixed(1) + ' GB'
    metric(
      'R4S 可用空间',
      gb(s.free) + ' / ' + gb(s.total),
      '剩余 ' +
        Math.round((100 * s.free) / s.total) +
        '% · 低于 15% 或 2 GB 提醒',
    )
    const ok = s.success
    metric(
      '阿里云盘 · 最近成功',
      when(ok?.at),
      ok
        ? '附件 ' +
            ok.files +
            ' 个 · 新增 ' +
            ok.uploaded +
            ' 个 · 清理 ' +
            (ok.expired || 0) +
            ' 份'
        : '等待备份',
    )
    metric(
      '最近恢复校验',
      when(s.verified?.at),
      s.verified ? '通过 · 已检查 ' + s.verified.files + ' 个附件' : '等待校验',
    )
    const controls = node('div', null, 'ops-row'),
      select = node('select')
    select.id = 'ops-snapshot'
    select.setAttribute('aria-label', '选择云盘快照')
    for (const h of s.snapshots)
      select.add(
        new Option(
          when(h.at) +
            ' · ' +
            h.files +
            ' 个附件' +
            (h.pinned ? ' · 已保留' : ''),
          h.name,
        ),
      )
    if (
      s.snapshots.some((h) => h.name === selected) &&
      selected !== panel.dataset.latest
    )
      select.value = selected
    panel.dataset.latest = s.snapshots[0]?.name || ''
    const blocked = !!s.busy || s.alerts.includes('monitor')
    const submit = (a) =>
      button(
        labels[a],
        () => run(a, select.value),
        blocked || (a !== 'backup' && !select.value),
      )
    select.disabled = blocked || !select.value
    controls.append(
      submit('backup'),
      select,
      submit('verify'),
      submit('recover'),
    )
    controls.firstElementChild.classList.add('ops-backup')
    const extra = node('details')
    extra.append(
      node('summary', '高级恢复与保留规则'),
      node(
        'p',
        '每天北京时间 04:27 加密备份。快照保留 30 天且至少保留最近 7 份。升级前的快照和仍被引用的附件会保留。此处列出最近 120 份。',
        'muted',
      ),
      node(
        'p',
        '整份恢复仅在 R4S 的 offsite-v1/data/restore-* 目录生成独立副本，包含明文密钥。当前配置不会改变。',
        'muted',
      ),
      submit('restore'),
    )
    if (s.lastDown)
      extra.append(node('p', '上次本机检查失败 ' + when(s.lastDown), 'muted'))
    const job = s.job
    const text = s.busy
      ? labels[s.busy] + ' · 已排队或执行中，完成后自动刷新'
      : job
        ? labels[job.action] +
          ' · ' +
          when(job.at) +
          ' · ' +
          ({ success: '完成', failed: '失败', running: '处理中' }[job.result] ||
            '待确认') +
          (job.imported != null
            ? ' · 已恢复 ' + job.imported + ' 个，跳过 ' + job.skipped + ' 个'
            : '')
        : ''
    const notes = node('div', null, 'ops-row')
    notes.append(node('small', '北京时间 · 每分钟巡检 · 每日 04:27 备份'))
    if (window.Notification) {
      const enabled = () =>
        Notification.permission === 'granted' &&
        localStorage.getItem('xwork-ops-alert') === 'on'
      const title = () => (enabled() ? '关闭浏览器提醒' : '开启浏览器提醒')
      const b = button(title(), async () => {
        if (enabled()) localStorage.removeItem('xwork-ops-alert')
        else if ((await Notification.requestPermission()) === 'granted')
          localStorage.setItem('xwork-ops-alert', 'on')
        else return notify('浏览器没有授予通知权限，后台仍会显示提醒。', true)
        b.textContent = title()
        notify(
          enabled() ? '已开启提醒，需保持管理页面打开。' : '已关闭浏览器提醒。',
        )
      })
      notes.append(b)
    }
    const perf = node('details', null, 'ops-latency')
    perf.open = !!panel.querySelector('.ops-latency')?.open
    const samples = s.latency || []
    const count = samples.reduce((sum, v) => sum + v.count, 0)
    perf.append(
      node(
        'summary',
        '聊天响应速度 · ' + (count ? count + ' 次请求' : '等待实际请求'),
      ),
    )
    perf.append(
      node(
        'p',
        '网关重启后最近 24 小时，最多 512 次。耗时按中位数和第 95 百分位显示，单位为秒。各阶段存在重叠，不能直接相加。浏览器首字为估计值，仅统计成功回传的样本。',
        'muted',
      ),
    )
    const pair = (d) =>
      d ? (d.p50 / 1000).toFixed(2) + ' / ' + (d.p95 / 1000).toFixed(2) : '—'
    for (const group of samples) {
      const mode = { text: '文字', file: '附件', search: '联网' }[group.kind]
      const title = node('strong', group.model + ' · ' + mode)
      const line = node(
        'p',
        group.count +
          ' 次 · 失败 ' +
          group.failures +
          ' 次（含超时 ' +
          group.timeouts +
          ' 次） · 首字显示 ' +
          (group.paint?.n || 0) +
          ' 个样本',
        'muted',
      )
      perf.append(title, line)
      if (group.connections)
        perf.append(node('p', '上游连接 · 复用 ' + group.connections.reused +
          ' · 预热 ' + group.connections.warmed + ' · 新建 ' +
          group.connections.cold, 'muted'))
      const stats = node('dl')
      for (const [key, label] of Object.entries({
        prepare: '发送准备',
        accepted: '发送至受理回执',
        gateway: '网关准备',
        auth: '其中 · 身份校验',
        search: '搜索',
        modelFirst: '上游首段总等待',
        connect: '其中 · 建立连接',
        upstreamHeaders: '上游请求至响应头',
        bodyWait: '响应头至首段',
        arrival: '首段到达',
        paint: '首字显示',
        render: '到达至显示',
        total: '网关总耗时',
      })) {
        if (key === 'search' && group.kind !== 'search') continue
        const entry = node('div')
        entry.append(node('dt', label), node('dd', pair(group[key])))
        stats.append(entry)
      }
      perf.append(stats)
    }
    const opened = panel.querySelector('details:not(.ops-latency)')?.open
    extra.open = !!opened
    panel.replaceChildren(
      head,
      grid,
      controls,
      ...(text ? [node('p', text, 'ops-result')] : []),
      notes,
      perf,
      extra,
    )
  }
  function later() {
    clearTimeout(timer)
    timer = setTimeout(poll, current?.busy ? 8000 : 60000)
  }
  async function poll(input) {
    if (!active() || pending) return
    if (
      !input &&
      document.hidden &&
      window.Notification?.permission !== 'granted'
    ) {
      later()
      return
    }
    const id = epoch
    pending = true
    try {
      const data = await api('ops', input)
      if (id !== epoch || !active()) return
      if (!Array.isArray(data.alerts)) throw Error('offline')
      failures = 0
      const changed = JSON.stringify(data) !== JSON.stringify(current)
      current = data
      if (changed || input) draw(data)
      if (input) notify('任务已提交，通常在一分钟内开始。')
    } catch (e) {
      if (id !== epoch || e.stale) return
      if ([401, 403].includes(e.status)) return accessFailure(e)
      if (input)
        notify(
          e.status === 409
            ? '已有任务正在运行。'
            : '未确认是否提交，请先刷新状态。',
          true,
        )
      if (!input && (!current || ++failures >= 2)) {
        current = null
        draw({ alerts: ['offline'] })
      }
    } finally {
      if (id === epoch) {
        pending = false
        el('panel').inert = false
        if (active()) later()
      }
    }
  }
  async function run(action, name) {
    if (!current || pending || current.busy) return
    const id = epoch,
      chosen = current.snapshots.find((h) => h.name === name)
    const desc =
      (action !== 'backup' && chosen
        ? '所选快照 ' + when(chosen.at) + '（北京时间）。'
        : '') + details[action]
    if (
      !(await confirmChange(desc, labels[action])) ||
      id !== epoch ||
      !active()
    )
      return
    if (pending) return notify('正在更新状态，请稍后重试。', true)
    el('panel').inert = true
    await poll({
      action,
      confirm: true,
      ...(action === 'backup' ? {} : { name }),
    })
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && active()) poll()
  })
  return { reset, refresh: () => poll() }
}
