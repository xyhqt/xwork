// One IndexedDB record is both the local snapshot and the durable outbox entry.
// base is the last acknowledged remote version. A fresh UUID identifies each edit.
window.createHistory = function createHistory(owner, ui) {
  const local = owner === 'guest'
  const stop = new AbortController()
  const aborted = () => stop.signal.aborted
  const items = new Map()
  // A replacement row (including a deletion) gets a fresh upload attempt.
  const oversized = new WeakSet()
  const newID = () => crypto.randomUUID()
  let db,
    timer,
    syncing = false,
    retry = 3000,
    changed = false,
    writes = Promise.resolve()
  const notify = (text) => {
    if (!aborted()) ui.status(text)
  }
  const show = () => {
    if (aborted()) return
    ui.list(
      [...items.values()]
        .filter((r) => !r.removed)
        .sort(
          (a, b) =>
            Number(b.pinned) - Number(a.pinned) || b.edited_ms - a.edited_ms,
        ),
      oversized,
    )
  }
  function valid(row) {
    return (
      row &&
      row.owner_id === owner &&
      typeof row.id === 'string' &&
      typeof row.version === 'string' &&
      Number.isSafeInteger(row.edited_ms) &&
      Array.isArray(row.messages) &&
      (row.removed || row.messages.length > 0) &&
      row.messages.every(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          pair.every((x) => typeof x === 'string'),
      )
    )
  }
  function transaction(mode, work) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('threads', mode)
      const store = tx.objectStore('threads')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error || Error('storage'))
      work(store)
    })
  }
  const ready = (async () => {
    db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('xwork.threads.v2.' + owner, 1)
      open.onupgradeneeded = () =>
        open.result.createObjectStore('threads', { keyPath: 'id' })
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    if (aborted()) return
    if (local) {
      // Old manual snapshots have no verified owner. Import only to the guest partition.
      const key = 'xwork.lite.saved.v1'
      let old
      try {
        old = JSON.parse(localStorage.getItem(key))
      } catch {}
      if (Array.isArray(old) && old.length) {
        const imported = old.map((row, i) => ({
          owner_id: owner,
          id: newID(),
          version: newID(),
          edited_ms: Date.now() - i,
          messages: row.msgs,
          pinned: true,
          removed: false,
        }))
        if (imported.every(valid)) {
          await transaction('readwrite', (s) =>
            imported.forEach((r) => s.add(r)),
          )
          try {
            localStorage.removeItem(key)
          } catch {}
        }
      }
    }
    await transaction('readonly', (s) => {
      s.getAll().onsuccess = (e) => {
        for (const r of e.target.result) if (valid(r)) items.set(r.id, r)
      }
    })
    show()
    notify(local ? '仅本机 · 登录后同步新对话' : '本机已就绪 · 待同步')
    schedule(250)
  })()
  ready.catch(() => notify('本机存储不可用 · 未保存'))
  // Compare inside a read/write transaction so late responses cannot clobber a newer edit.
  async function commit(row, expected) {
    let ok = false,
      actual
    await transaction('readwrite', (store) => {
      store.get(row.id).onsuccess = (e) => {
        actual = e.target.result
        if (actual?.version !== expected) return
        store.put(row)
        ok = true
      }
    })
    if (ok && row.removed && actual?.messages) {
      for (const [who, key] of actual.messages) {
        if (
          who === '图片' &&
          ![...items.values()].some(
            (r) =>
              r.id !== row.id &&
              !r.removed &&
              r.messages.some(([kind, id]) => kind === '图片' && id === key),
          )
        )
          ui.discard?.(key)
      }
    }
    if (ok) items.set(row.id, row)
    else if (actual) items.set(row.id, actual)
    show()
    return ok
  }
  function save(snapshot) {
    notify('正在保存到本机…')
    writes = writes
      .then(async () => {
        await ready
        let prior = items.get(snapshot.id)
        if (prior?.removed) return
        const row = {
          ...snapshot,
          owner_id: owner,
          edited_ms: Date.now(),
          base: prior?.base ?? null,
          dirty: !local,
        }
        if (!valid(row)) throw Error('format')
        if (!(await commit(row, prior?.version))) {
          const latest = items.get(row.id)
          if (latest?.removed) return
          if (row.removed) {
            if (
              !(await commit(
                { ...row, base: latest?.base ?? null },
                latest?.version,
              ))
            )
              throw Error('conflict')
          } else {
            const fork = { ...row, id: newID(), base: null }
            await commit(fork, undefined)
            if (!aborted()) ui.fork(row, fork)
          }
        }
        notify(local ? '已存本机 · 登录后同步新对话' : '已存本机 · 待同步')
        schedule(700)
      })
      .catch(() => notify('本机写入失败 · 请勿关闭页面'))
  }
  function schedule(ms) {
    if (local || aborted()) return
    if (syncing) {
      changed = true
      return
    }
    clearTimeout(timer)
    timer = setTimeout(sync, ms)
  }
  function check() {
    if (aborted() || window.XworkAuth?.getUser()?.id !== owner || ui.busy())
      throw Error('paused')
  }
  async function cloud(params, method = 'GET', body) {
    check()
    const token = await window.XworkAuth.getToken()
    check()
    const config = window.XWORK_AUTH
    const query = new URLSearchParams({ ...params, owner_id: 'eq.' + owner })
    if (method === 'POST') query.delete('owner_id')
    const request = new AbortController()
    const cancel = () => request.abort()
    const timer = setTimeout(cancel, 10000)
    stop.signal.addEventListener('abort', cancel, { once: true })
    try {
      const r = await fetch(config.url + '/rest/v1/xwork_chat_history?' + query, {
        method,
        body: body ? JSON.stringify(body) : undefined,
        priority: 'low',
        redirect: 'error',
        signal: request.signal,
        headers: {
          apikey: config.publishableKey,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          ...(body ? { Prefer: 'return=representation' } : {}),
        },
      })
      if (r.status === 409 && method === 'POST') return []
      if (body && !body.removed && r.status === 413) return null
      if (body && !body.removed && r.status === 400) {
        const error = await r.json().catch(() => null)
        if (error?.code === '23514') return null
      }
      if (!r.ok) throw Error('cloud')
      const data = await r.json()
      if (!Array.isArray(data)) throw Error('format')
      check()
      return data
    } finally {
      clearTimeout(timer)
      stop.signal.removeEventListener('abort', cancel)
    }
  }
  async function ack(row) {
    const current = items.get(row.id)
    if (!current || current.base !== row.base) return
    await commit(
      { ...current, base: row.version, dirty: current.version !== row.version },
      current.version,
    )
  }
  async function push(row) {
    const {
      id,
      owner_id,
      version,
      edited_ms,
      pinned,
      removed,
      messages,
      base,
    } = row
    // The SQL constraint counts UTF-8 bytes of messages::text. PostgreSQL
    // inserts one space after each comma between pairs and inside each pair.
    const separators = Math.max(0, 2 * messages.length - 1)
    const bytes = new TextEncoder().encode(JSON.stringify(messages)).length
    if (bytes + separators > 1048576) {
      oversized.add(row)
      return
    }
    const payload = { version, edited_ms, pinned, removed, messages }
    const result = base
      ? await cloud(
          { id: 'eq.' + id, version: 'eq.' + base, select: 'version' },
          'PATCH',
          payload,
        )
      : await cloud({ select: 'version' }, 'POST', { owner_id, id, ...payload })
    if (result === null) oversized.add(row)
    else if (result[0]?.version === version) await ack(row)
    else changed = true
  }
  async function reconcile(remote) {
    let prior = items.get(remote.id)
    if (prior?.version === remote.version) {
      if (prior.dirty) await ack(prior)
      return
    }
    if (prior?.base === remote.version) return
    const [row] = await cloud({ id: 'eq.' + remote.id, select: '*' })
    if (!valid(row) || row.id !== remote.id) throw Error('format')
    if (prior !== items.get(row.id)) {
      changed = true
      return
    }
    if (prior?.version === row.version) {
      await ack(prior)
      return
    }
    if (prior?.dirty && !row.removed) {
      if (prior.removed) {
        await commit({ ...prior, base: row.version }, prior.version)
        return
      }
      // Preserve concurrent edits as a new conversation. Never revive remote deletions.
      const fork = { ...prior, id: newID(), version: newID(), base: null }
      await commit(fork, undefined)
      if (!aborted()) ui.fork(prior, fork)
    }
    const clean = { ...row, dirty: false, base: row.version }
    if (await commit(clean, prior?.version)) {
      if (!aborted()) ui.received(clean)
    } else changed = true
  }
  async function sync() {
    if (aborted() || local) return
    if (ui.busy()) {
      schedule(1200)
      return
    }
    if (syncing) {
      changed = true
      return
    }
    syncing = true
    changed = false
    let delay = 60000
    try {
      await ready
      check()
      if (!navigator.onLine) throw Error('offline')
      notify('正在同步…')
      // Upload first. On collision fetch the remote version before deciding how to merge.
      for (const row of [...items.values()]) {
        if (!row.dirty || oversized.has(row)) continue
        check()
        await push(row)
        if (oversized.has(row)) show()
      }
      let after
      for (;;) {
        const page = await cloud({
          select: 'id,version',
          order: 'id.asc',
          limit: 100,
          ...(after ? { id: 'gt.' + after } : {}),
        })
        for (const remote of page) {
          check()
          await reconcile(remote)
        }
        if (page.length < 100) break
        after = page.at(-1).id
      }
      const rows = [...items.values()]
      changed = rows.some((r) => r.dirty && !oversized.has(r))
      const skipped = rows.filter((r) => oversized.has(r)).length
      retry = 3000
      notify(
        skipped
          ? skipped + ' 段对话超限，仅存本机'
          : changed ? '已存本机 · 待同步' : '云端已同步',
      )
    } catch {
      changed = false
      notify('同步暂停 · 自动重试')
      delay = retry
      retry = Math.min(120000, retry * 2)
    } finally {
      syncing = false
      if (changed) delay = 1000
      if (!aborted()) {
        clearTimeout(timer)
        timer = setTimeout(sync, delay)
      }
    }
  }
  function refresh() {
    schedule(300)
  }
  window.addEventListener('online', refresh, { signal: stop.signal })
  window.addEventListener('focus', refresh, { signal: stop.signal })
  return {
    save,
    refresh,
    close() {
      stop.abort()
      clearTimeout(timer)
      writes.finally(() =>
        ready.then(
          () => db?.close(),
          () => db?.close(),
        ),
      )
    },
  }
}
