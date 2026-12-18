// Only the requested period is read. Chart controls reuse this page's aggregates.
window.XworkTrends = ({
  api,
  node,
  number,
  price,
  button,
  accessFailure,
  current,
}) => {
  const panel = node('section', null, 'ai-box trends')
  const head = node('div', null, 'ai-heading')
  const range = node('div', null, 'cost-period')
  const content = node('div')
  head.append(node('h2', 'AI 使用趋势'), range)
  panel.append(head, content)
  const results = new Map()
  let days = 7,
    metric = 'micros',
    selected
  const measures = {
    micros: '预估费用',
    calls: '调用次数',
    active: '活跃用户',
    tokens: 'Token',
  }
  const fmt = (key, value) =>
    value == null ? '未计价' : key === 'micros' ? price(value) : number(value)
  function switcher(container, items, active, change) {
    container.replaceChildren()
    for (const [key, title] of items) {
      const b = button(title, () => change(key), '')
      b.setAttribute('aria-pressed', String(active === key))
      container.append(b)
    }
  }
  function draw(data) {
    const points = Array.from({ length: days }, (_, i) => {
      const day = new Date(
        Date.parse(data.today + 'T00:00:00Z') - (days - 1 - i) * 86400000,
      )
        .toISOString()
        .slice(0, 10)
      return (
        data.daily.find((r) => r.day === day) || {
          day,
          calls: 0,
          active: 0,
          tokens: 0,
          micros: 0,
          missing: 0,
        }
      )
    })
    const sum = (k) => points.reduce((n, r) => n + (r[k] || 0), 0)
    const calls = sum('calls'),
      missing = sum('missing')
    const totals = {
      calls,
      active: data.active,
      tokens: sum('tokens'),
      micros: calls && missing === calls ? null : sum('micros'),
    }
    const cards = node('div', null, 'trend-cards')
    const chart = node('div', null, 'trend-chart')
    const readout = node('div', null, 'trend-day')
    const note = node(
      'p',
      points[0].day +
        ' 至 ' +
        data.today +
        ' · 日本时间 · 活跃用户按调用账号去重',
      'muted',
    )
    content.replaceChildren(note, cards, chart, readout)
    if (missing)
      content.append(
        node(
          'p',
          number(missing) +
            ' 次未计价，费用仅统计已计价部分。整日未计价时费用曲线断开。',
          'muted',
        ),
      )
    if (!calls) content.append(node('p', '本期没有调用记录。', 'muted'))
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', '0 0 1000 160')
    svg.setAttribute('preserveAspectRatio', 'none')
    svg.setAttribute('aria-hidden', 'true')
    const max = Math.max(0, ...points.map((r) => r[metric] || 0))
    const x = (i) => (1000 * i) / (days - 1)
    const y = (v) => 152 - (144 * v) / (max || 1)
    let path = '',
      start = true
    points.forEach((r, i) => {
      if (r[metric] == null) {
        start = true
        return
      }
      path += (start ? 'M' : 'L') + x(i) + ' ' + y(r[metric])
      start = false
      const dot = document.createElementNS(ns, 'circle')
      dot.setAttribute('cx', x(i))
      dot.setAttribute('cy', y(r[metric]))
      dot.setAttribute('r', days === 7 ? 4 : 2.5)
      svg.append(dot)
    })
    const line = document.createElementNS(ns, 'path')
    line.setAttribute('d', path)
    line.setAttribute('vector-effect', 'non-scaling-stroke')
    svg.prepend(line)
    const plot = node('div', null, 'trend-plot')
    const cursor = node('div', null, 'trend-cursor')
    const slider = node('input')
    Object.assign(slider, {
      type: 'range',
      min: 0,
      max: days - 1,
      value: selected ?? days - 1,
    })
    slider.setAttribute('aria-label', '选择趋势日期')
    function inspect(i) {
      selected = i
      slider.value = i
      cursor.style.left = x(i) / 10 + '%'
      const r = points[i]
      const text =
        r.day +
        ' · ' +
        number(r.calls) +
        ' 次 · ' +
        number(r.active) +
        ' 人 · ' +
        number(r.tokens) +
        ' Token · ' +
        fmt('micros', r.micros)
      slider.setAttribute('aria-valuetext', text)
      readout.textContent = text
    }
    slider.oninput = () => inspect(slider.valueAsNumber)
    plot.onclick = (e) =>
      inspect(
        Math.max(
          0,
          Math.min(
            days - 1,
            Math.round(
              ((e.clientX - plot.getBoundingClientRect().left) /
                plot.clientWidth) *
                (days - 1),
            ),
          ),
        ),
      )
    plot.append(svg, cursor)
    const labels = node('div', null, 'ai-heading')
    labels.append(
      node('span', points[0].day.slice(5)),
      node('span', data.today.slice(5)),
    )
    chart.append(
      node(
        'small',
        measures[metric] +
          ' · 峰值 ' +
          (points.every((r) => r[metric] == null)
            ? '未计价'
            : fmt(metric, max)),
      ),
      plot,
      slider,
      labels,
    )
    inspect(Number(slider.value))
    for (const [key, label] of Object.entries(measures)) {
      const b = button(
        '',
        () => {
          metric = key
          draw(data)
        },
        '',
      )
      b.append(node('span', label), node('strong', fmt(key, totals[key])))
      b.setAttribute('aria-pressed', String(metric === key))
      cards.append(b)
    }
    if (!calls) return
    const models = node('div', null, 'trend-models')
    models.append(node('h3', '模型调用占比'))
    const rows = [...data.models]
    const other = calls - rows.reduce((n, m) => n + m.calls, 0)
    if (other > 0) rows.push({ model: '其他模型', calls: other })
    for (const m of rows) {
      const item = node('div')
      const bar = node('progress')
      bar.max = calls
      bar.value = m.calls
      bar.setAttribute('aria-label', m.model + ' 调用占比')
      item.append(
        node('span', m.model),
        bar,
        node(
          'span',
          number(m.calls) +
            ' 次 · ' +
            ((100 * m.calls) / calls).toFixed(1) +
            '%',
        ),
      )
      models.append(item)
    }
    content.append(models)
  }
  async function open() {
    switcher(
      range,
      [
        [7, '近 7 天'],
        [30, '近 30 天'],
      ],
      days,
      (d) => {
        if (d !== days) {
          days = d
          selected = undefined
          open()
        }
      },
    )
    const expected = days
    content.textContent = '正在读取汇总数据…'
    if (!results.has(days)) results.set(days, api('lite', { trendDays: days }))
    try {
      const data = await results.get(expected)
      if (!current() || days !== expected) return
      if (
        data.days !== expected ||
        !Array.isArray(data.daily) ||
        !Array.isArray(data.models)
      )
        throw Error()
      draw(data)
    } catch (e) {
      results.delete(expected)
      if (!current() || e.stale || days !== expected) return
      if ([401, 403].includes(e.status)) return accessFailure(e)
      content.replaceChildren(
        node('p', '暂时无法获取趋势。'),
        button('重试', open),
      )
    }
  }
  return { panel, open }
}
