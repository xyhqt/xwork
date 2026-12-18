window.XworkReconcile = ({
  node,
  button,
  api,
  price,
  number,
  table,
  row,
  confirmChange,
  accessFailure,
  current,
}) => {
  const panel = node('section', null, 'ai-box ledger')
  const head = node('div', null, 'ai-heading'),
    controls = node('div', null, 'ledger-controls'),
    out = node('div')
  const select = (name, items) => {
    const el = node('select')
    el.setAttribute('aria-label', name)
    for (const [value, label] of items) el.add(new Option(label, value))
    return el
  }
  const zone = select('账单范围', [
    ['UTC', 'OpenAI 组织 · UTC'],
    ['JST', '本站全部 · 日本时间'],
  ])
  const unit = select('账期类型', [
    ['month', '按月'],
    ['date', '按日'],
  ])
  const field = node('input')
  field.setAttribute('aria-label', '对账日期')
  let seq = 0,
    started = false
  function reset() {
    field.type = unit.value
    const day = new Date(Date.now() + (zone.value === 'UTC' ? 0 : 32400000))
      .toISOString()
      .slice(0, unit.value === 'month' ? 7 : 10)
    field.max = field.value = day
  }
  reset()
  const refresh = button('刷新对账', () => load())
  head.append(node('h2', '实际消费对账'), refresh)
  controls.append(zone, unit, field)
  panel.append(head, controls, out)
  zone.onchange = unit.onchange = () => {
    reset()
    load()
  }
  field.onchange = () => load()
  const label = {
    usage: '用量回执',
    estimate: '无回执估算',
    pending: '等待回执',
    interrupted: '中断预留',
    missing: '未计价',
    boundary: '跨日归属不明',
  }
  const signed = (n) => (n < 0 ? '−' : n > 0 ? '+' : '') + price(Math.abs(n))
  let lastBill
  async function organization(period) {
    const month = period.slice(0, 7)
    const now = Date.now()
    if (
      lastBill?.month === month &&
      now - lastBill.checkedAt < 300000 &&
      Math.floor(now / 86400000) === Math.floor(lastBill.checkedAt / 86400000)
    ) {
      return {
        ...lastBill,
        micros:
          period === month ? lastBill.total : (lastBill.days[period] ?? null),
      }
    }
    const bill = await api('openai-costs', { period })
    if (bill.days) lastBill = { ...bill, month }
    return bill
  }
  async function load(write) {
    const id = ++seq
    const period = field.value,
      utc = zone.value === 'UTC'
    if (!period || !field.validity.valid) {
      out.textContent = '请选择有效的账期。'
      return
    }
    const query = { period, zone: zone.value, ...write }
    out.textContent = write ? '正在保存…' : '正在核对账单…'
    const valid = () => seq === id && current()
    try {
      const [data, bill] = await Promise.all([
        api('lite', { reconcile: query }),
        utc
          ? organization(period).catch((e) => {
              if ([401, 403].includes(e.status)) throw e
              return { failed: true, limited: e.status === 429 }
            })
          : null,
      ])
      if (!valid()) return
      const { rows, statement } = data
      const settled = rows.filter((r) =>
        ['usage', 'estimate'].includes(r.source),
      )
      const sum = (list, k) => list.reduce((s, r) => s + r[k], 0)
      const cost = (r) => r.micros - (utc ? r.fee : 0)
      const local = settled.length
        ? settled.reduce((s, r) => s + cost(r), 0)
        : null
      const total = sum(
          rows.filter((r) => r.source !== 'boundary'),
          'calls',
        ),
        known = sum(settled, 'calls')
      const measured = rows.find((r) => r.source === 'usage')?.calls || 0
      const uncertain = rows.find((r) => r.source === 'boundary')?.calls || 0
      const coverage = (n) =>
        total ? ((100 * n) / total).toFixed(1) + '%' : '—'
      const auto = bill?.micros
      const actual = auto ?? statement?.amount
      const delta = actual != null && local != null ? actual - local : null
      const complete = known === total && !uncertain
      const pct =
        delta != null && actual > 0 && complete ? (100 * delta) / actual : null
      const stats = node('dl', null, 'ledger-stats')
      for (const [name, value, hint] of [
        [
          '本地已计价',
          local == null ? '—' : price(local),
          known + ' / ' + total + ' 次 · 覆盖率 ' + coverage(known),
        ],
        [
          '实际消费',
          actual == null ? '—' : signed(actual).replace(/^\+/, ''),
          auto != null
            ? 'OpenAI 组织账单'
            : statement
              ? '手动录入'
              : '等待账单',
        ],
        [
          '差额',
          delta == null ? '—' : signed(delta),
          pct == null
            ? '实际 − 本地已计价'
            : '占实际消费 ' + pct.toFixed(2) + '%',
        ],
      ]) {
        const box = node('div')
        box.append(node('dt', name), node('dd', value), node('small', hint))
        stats.append(box)
      }
      out.replaceChildren(stats)
      const note = (text, tone = 'muted') => out.append(node('p', text, tone))
      if (utc)
        note(
          bill.failed
            ? bill.limited
              ? 'OpenAI 暂时限制账单查询，请稍后再试。'
              : '自动查询失败，可稍后重试或录入同范围账单。'
            : !bill.configured
              ? '尚未配置 OpenAI 管理员密钥，可先手动录入。'
              : auto == null
                ? '未取得完整账单，暂不按零费用处理。'
                : '已同步 OpenAI 组织总额 · ' +
                  new Date(bill.checkedAt).toLocaleString('zh-CN') +
                  '（设备时间）',
          auto == null ? 'cost-warn' : 'muted',
        )
      if (bill?.through)
        note(
          '组织账单数据截至 ' + bill.through + '（UTC），查询结果缓存 5 分钟。',
        )
      if (bill?.partial != null && auto == null && period.length === 7)
        note(
          '已返回部分账单 ' + price(bill.partial) + '，暂不用于整月差额计算。',
          'cost-warn',
        )
      if (data.open) note('当前账期尚未结束，服务商入账可能延迟。')
      if (!complete)
        note(
          '存在未计价、预留或跨日记录，差额仅供参考，暂不计算偏差率。',
          'cost-warn',
        )
      else if (pct != null && Math.abs(pct) >= 5)
        note(
          '差额达到实际消费的 5%，请核对单价、账单范围和入账时间。',
          'cost-warn',
        )
      else if (actual === 0 && local > 0)
        note('实际消费为零，请核对入账时间和计价范围。', 'cost-warn')
      if (uncertain)
        note(
          uncertain + ' 次旧记录只有日本日期，无法确定所属 UTC 账期，已排除。',
        )
      note(
        '回执计价占比 ' +
          coverage(measured) +
          ' · ' +
          measured +
          ' 次按返回用量和配置单价计算。',
      )
      if (rows.length)
        out.append(
          table(
            ['计价依据', '调用次数', '金额（美元）'],
            rows.map((r) =>
              row([
                label[r.source] || '未知',
                number(r.calls),
                ['missing', 'boundary'].includes(r.source)
                  ? '—'
                  : price(cost(r)),
              ]),
            ),
          ),
        )
      else note('本期没有本地调用记录。')
      const tracked = sum(settled, 'tracked')
      note(
        tracked
          ? '缓存命中 ' +
              number(sum(settled, 'cached')) +
              ' Token · 预计节省 ' +
              price(sum(settled, 'saved')) +
              '（仅含 ' +
              tracked +
              ' 次有缓存明细的请求）'
          : '本期暂无缓存明细，旧记录不补算。',
      )
      note(
        utc
          ? '按请求发起时的 UTC 日期核对，不含外部搜索附加费。旧记录缺少服务商信息，按本站历史 OpenAI 用量归入。'
          : '按日本时间核对所有服务商及搜索附加费。',
      )
      const manual = node('details')
      manual.append(
        node(
          'summary',
          statement ? '手动账单 · ' + price(statement.amount) : '录入实际消费',
        ),
      )
      const amount = node('input')
      amount.type = 'text'
      amount.inputMode = 'decimal'
      amount.placeholder = '美元，最多 6 位小数'
      amount.setAttribute('aria-label', '实际消费（美元）')
      if (statement) amount.value = String(statement.amount / 1e6)
      const error = node('p', null, 'cost-warn')
      const save = button('保存账单', async () => {
        const v = amount.value.trim()
        if (!/^\d{1,7}(\.\d{1,6})?$/.test(v) || Number(v) > 1e6) {
          error.textContent = '请输入 0 至 100 万美元，最多 6 位小数。'
          return
        }
        if (
          (await confirmChange(
            '将 ' +
              period +
              '（' +
              query.zone +
              '）的手动账单' +
              (statement ? '从 ' + price(statement.amount) + ' 更新' : '保存') +
              '为 $' +
              v +
              '？',
          )) &&
          valid()
        )
          load({
            amount: Math.round(Number(v) * 1e6),
            revision: statement?.revision ?? 0,
          })
      })
      const form = node('div', null, 'ledger-controls')
      form.append(amount, save)
      manual.append(
        node(
          'p',
          '请录入同一账期和范围的美元总额。自动账单优先，手动金额仅用于对账，不改变预算。',
          'muted',
        ),
        form,
        error,
      )
      out.append(manual)
      if (write) note('手动账单已保存。')
    } catch (e) {
      if (!valid()) return
      if ([401, 403].includes(e.status)) return accessFailure(e)
      out.textContent =
        e.status === 409
          ? '账单已由其他管理员更新，请刷新核对。'
          : '无法完成对账，请刷新重试。'
    }
  }
  return {
    panel,
    open() {
      if (!started) {
        started = true
        load()
      }
    },
  }
}
