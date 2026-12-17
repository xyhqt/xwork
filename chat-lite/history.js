// One IndexedDB record is both the local snapshot and the durable outbox entry.
// base is the last acknowledged remote version. A fresh UUID identifies each edit.
window.createHistory = function createHistory(owner, ui) {
  const local = owner === 'guest'
  const stop = new AbortController()
  const aborted = () => stop.signal.aborted
  const items = new Map()
  const pending = new Set()
  let channel
  try {
    // Share invalidations only. Always read the actual row from IndexedDB.
    channel = new BroadcastChannel('xwork.threads.v2.' + owner)
    channel.onmessage = ({ data }) => {
      if (typeof data !== 'string' || aborted()) return
      pending.add(data)
      refreshLocal()
    }
  } catch {
    /* Focus and cloud sync also reconcile the active thread. */
  }
  // A replacement row (including a deletion) gets a fresh upload attempt.
  const oversized = new WeakSet()
  const newID = () => crypto.randomUUID()
  let db,
    timer,
    syncing = false,
    retry = 3000,
    changed = false,
    writes = Promise.resolve()
  // Keep failed writes in order. A cloud poll cannot clear a local write error.
  const outbox = []
  let writeFailed = false
  const notify = (text) => {
    if (!aborted())
      ui.status(writeFailed ? '本机写入失败 · 请勿关闭页面，点击重试' : text)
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
  // Real IDs are strings. Array keys form a disjoint, disposable index in
  // the same transaction domain, without upgrading or replacing the database.
  const indexKey = (id) => ['list-v1', id]
  function compact(row) {
    if (
      !ui.summary ||
      row.dirty ||
      row.removed ||
      row.messages.some(([kind]) => kind === '附件' || kind === '图片')
    )
      return row
    const { id, version, base, pinned, edited_ms } = row
    return {
      id,
      version,
      base,
      pinned,
      edited_ms,
      summary: ui.summary(row.messages),
    }
  }
  async function readList() {
    const active = new Set([ui.current?.(), ui.draftID?.()])
    const strings = IDBKeyRange.upperBound([], true)
    await transaction('readwrite', (store) => {
      const keys = store.getAllKeys(strings)
      const index = store.getAll(IDBKeyRange.bound(indexKey(''), indexKey([])))
      index.onsuccess = () => {
        const cached = new Map()
        for (const { id, value } of index.result) {
          if (
            value?.id === id[1] &&
            typeof value.version === 'string' &&
            Number.isSafeInteger(value.edited_ms) &&
            typeof value.summary?.title === 'string'
          )
            cached.set(value.id, value)
        }
        function accept(row) {
          if (!valid(row)) return
          const entry = compact(row)
          if (entry === row && cached.has(row.id))
            store.delete(indexKey(row.id))
          if (entry !== row && cached.get(row.id)?.version !== row.version)
            store.put({ id: indexKey(row.id), value: entry })
          items.set(row.id, active.has(row.id) ? row : entry)
        }
        if (!cached.size) {
          store.getAll(strings).onsuccess = (e) =>
            e.target.result.forEach(accept)
          return
        }
        for (const id of keys.result) {
          if (cached.has(id) && !active.has(id)) items.set(id, cached.get(id))
          else store.get(id).onsuccess = (e) => accept(e.target.result)
        }
      }
    })
  }
  async function load(entry) {
    if (entry.messages) return entry
    let row
    await transaction('readonly', (store) => {
      store.get(entry.id).onsuccess = (e) => {
        row = e.target.result
      }
    })
    if (aborted() || !valid(row)) throw Error('storage')
    if (
      row.version !== entry.version ||
      row.removed ||
      items.get(entry.id)?.version !== entry.version
    ) {
      pending.add(entry.id)
      refreshLocal()
      throw Error('changed')
    }
    return row
  }
  async function search(rows, query, cancelled) {
    const matches = []
    for (let i = 0; i < rows.length; i += 40) {
      if (aborted() || cancelled()) return []
      const batch = rows.slice(i, i + 40)
      const found = new Set()
      await transaction('readonly', (store) => {
        function test(row) {
          if (
            valid(row) &&
            !row.removed &&
            row.messages.some((pair) => pair[1].toLowerCase().includes(query))
          )
            found.add(row.id)
        }
        for (const row of batch) {
          if (row.messages) test(row)
          else store.get(row.id).onsuccess = (e) => test(e.target.result)
        }
      })
      matches.push(...batch.filter((row) => found.has(row.id)))
    }
    return matches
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
    let indexed = false
    if (ui.summary) {
      try {
        await readList()
        indexed = true
      } catch {
        // A quota failure building the optional index must never hide history.
        items.clear()
      }
    }
    if (!indexed)
      await transaction('readonly', (s) => {
        s.getAll().onsuccess = (e) => {
          for (const r of e.target.result) if (valid(r)) items.set(r.id, r)
        }
      })
    if (!aborted()) ui.resume?.(items.get(ui.current?.()))
    show()
    notify(local ? '仅本机 · 登录后同步新对话' : '本机已就绪 · 待同步')
    schedule(250)
  })()
  ready.catch(() => notify('本机存储不可用 · 未保存'))
  async function refreshLocal() {
    if (aborted() || ui.busy()) return
    try {
      await ready
      await writes
      for (const id of [...pending]) {
        if (aborted() || ui.busy()) return
        pending.delete(id)
        const before = items.get(id)
        let row
        await transaction('readonly', (store) => {
          store.get(id).onsuccess = (e) => {
            row = e.target.result
          }
        })
        if (aborted() || !valid(row) || before !== items.get(id)) continue
        if (ui.busy()) {
          pending.add(id)
          continue
        }
        if (row.version !== before?.version || row.base !== before?.base) {
          items.set(id, row)
          show()
        }
        ui.received(row, before?.version)
      }
    } catch {
      notify('本机记录读取失败，请刷新')
    }
  }
  // Compare inside a read/write transaction so late responses cannot clobber a newer edit.
  async function commit(row, expected, additions, fork) {
    let ok = false,
      actual
    await transaction('readwrite', (store) => {
      store.get(row.id).onsuccess = (e) => {
        actual = e.target.result
        if (actual?.version !== expected) return
        // A sibling tab may have acknowledged this same version since render.
        if (additions && actual) {
          row.base = actual.base
          // Only send a suffix when the entire acknowledged prefix still
          // matches. Edits, image insertions and repaired handles can change it.
          const count = actual.dirty ? actual.prefix : actual.messages.length
          row.prefix =
            actual.base &&
            count > 0 &&
            !row.removed &&
            row.messages.length >= count &&
            actual.messages
              .slice(0, count)
              .every(
                ([k, v], i) =>
                  row.messages[i][0] === k && row.messages[i][1] === v,
              )
              ? count
              : 0
          row.parents = actual.dirty
            ? [...(actual.parents || []), actual.version].slice(-32)
            : []
        }
        // Local-only version tags track unsynced inserts, including images which
        // finish before or after a later text turn. Never send tags to Supabase.
        if (additions && !local && !row.removed) {
          let i = 0
          row.added = row.messages.map((m) =>
            additions.has(m) ? row.version : (actual?.added?.[i++] ?? null),
          )
        }
        if (fork) store.add(fork)
        // Invalidate atomically. Index creation is optional and must never
        // compete for quota in the transaction saving a real message.
        store.delete(indexKey(row.id))
        store.put(row)
        ok = true
      }
    })
    if (ok && fork) {
      items.set(fork.id, fork)
      if (!aborted()) channel?.postMessage(fork.id)
    }
    if (ok && row.removed && actual?.messages) {
      for (const [who, key] of actual.messages) {
        if (
          who === '图片' &&
          ![...items.values()].some(
            (r) =>
              r.id !== row.id &&
              !r.removed &&
              r.messages?.some(([kind, id]) => kind === '图片' && id === key),
          )
        )
          ui.discard?.(key)
      }
    }
    if (ok) {
      items.set(row.id, ui.current?.() === row.id ? row : compact(row))
      if (!aborted() && (expected !== row.version || actual?.base !== row.base))
        channel?.postMessage(row.id)
    } else if (actual) {
      items.set(row.id, actual)
      pending.add(row.id)
    }
    show()
    return ok
  }
  function save(snapshot, expected, appended = []) {
    const legacy = arguments.length === 1
    outbox.push({ snapshot, expected, appended, legacy })
    notify('正在保存到本机…')
    flush()
  }
  function flush() {
    writes = writes
      .then(async () => {
        if (!outbox.length) return
        await ready
        while (outbox.length) {
          let { snapshot, expected, appended, legacy } = outbox[0]
          const prior = items.get(snapshot.id)
          // Older callers did not pass the version displayed by the editor.
          if (legacy && !prior?.removed) expected = prior?.version
          const row = {
            ...snapshot,
            owner_id: owner,
            edited_ms: Date.now(),
            base: prior?.base ?? null,
            dirty: !local,
          }
          if (!valid(row)) throw Error('format')
          // Use the version the editor actually displayed, not a newer cache entry.
          if (!(await commit(row, expected, new Set(appended)))) {
            const latest = items.get(row.id)
            if (row.removed) {
              if (latest && !latest.removed && !aborted()) ui.staleDelete?.()
            } else if (
              latest?.removed &&
              !appended.some(([k]) => k !== '设置')
            ) {
              if (!aborted()) ui.received(latest)
            } else {
              const fork = {
                ...row,
                id: newID(),
                base: null,
                messages: latest?.removed ? appended : row.messages,
              }
              await commit(fork, undefined)
              if (!aborted()) ui.fork(row, fork, latest?.removed)
            }
          }
          outbox.shift()
        }
        writeFailed = false
        notify(local ? '已存本机 · 登录后同步新对话' : '已存本机 · 待同步')
        schedule(700)
      })
      .catch(() => {
        writeFailed = true
        notify()
        schedule(5000)
      })
    return writes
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
  function check(allowBusy = false) {
    if (
      aborted() ||
      window.XworkAuth?.getUser()?.id !== owner ||
      (!allowBusy && ui.busy())
    )
      throw Error('paused')
  }
  async function cloud(params, method = 'GET', body, delta = false) {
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
      const r = await fetch(
        config.url +
          (delta
            ? '/rest/v1/rpc/xwork_append_history'
            : '/rest/v1/xwork_chat_history?' + query),
        {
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
        },
      )
      if (delta && r.status === 404) return undefined
      if (r.status === 409 && method === 'POST') return []
      if (body && !body.removed && r.status === 413) return null
      if (body && !body.removed && r.status === 400) {
        const error = await r.json().catch(() => null)
        if (error?.code === '23514') return null
      }
      if (!r.ok) throw Error('cloud')
      const data = await r.json()
      if (!Array.isArray(data)) throw Error('format')
      // A write already accepted by the server must be acknowledged even
      // when a new reply started while the response was in flight.
      check(!!body)
      return data
    } finally {
      clearTimeout(timer)
      stop.signal.removeEventListener('abort', cancel)
    }
  }
  async function ack(row) {
    const task = writes.then(async () => {
      const current = items.get(row.id)
      if (!current?.messages || current.base !== row.base) return
      const parents = current.parents || []
      const index = parents.indexOf(row.version)
      if (current.version !== row.version && index < 0) return
      await commit(
        {
          ...current,
          base: row.version,
          prefix: 0,
          dirty: current.version !== row.version,
          parents: index < 0 ? [] : parents.slice(index + 1),
          added:
            index < 0
              ? undefined
              : current.added?.map((tag) =>
                  tag === current.version || parents.indexOf(tag) > index
                    ? tag
                    : null,
                ),
        },
        current.version,
      )
    })
    writes = task.catch(() => {})
    await task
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
    if (bytes + separators > 8388608) {
      oversized.add(row)
      return
    }
    const payload = { version, edited_ms, pinned, removed, messages }
    let result
    if (base && !removed && row.prefix > 0 && row.prefix <= messages.length) {
      result = await cloud(
        {},
        'POST',
        {
          p_id: id,
          p_base: base,
          p_next: version,
          p_count: row.prefix,
          p_edited: edited_ms,
          p_pinned: pinned,
          p_tail: messages.slice(row.prefix),
        },
        true,
      )
    }
    // During a rolling deploy an older database may not expose the RPC.
    // Never fall back on a version conflict or an uncertain network result.
    if (result === undefined)
      result = base
        ? await cloud(
            { id: 'eq.' + id, version: 'eq.' + base, select: 'version' },
            'PATCH',
            payload,
          )
        : await cloud({ select: 'version' }, 'POST', {
            owner_id,
            id,
            ...payload,
          })
    if (result === null) oversized.add(row)
    else if (result[0]?.version === version) await ack(row)
    else changed = true
  }
  // A user can leave the conversation before its background upload ends.
  // Apply only handle substitutions, under the same revision guard as edits.
  function resolveFiles(active, resolve) {
    if (local || aborted()) return
    const task = writes.then(async () => {
      await ready
      if (aborted()) return
      for (const row of items.values()) {
        if (
          row.removed ||
          row.id === active ||
          row.id === ui.current?.() ||
          !row.messages?.some(([k, v]) => k === '附件' && v.includes('local:'))
        )
          continue
        const messages = structuredClone(row.messages)
        if (!resolve(messages)) continue
        const next = {
          ...row,
          messages,
          prefix: 0,
          dirty: true,
          version: newID(),
          parents: row.dirty
            ? [...(row.parents || []), row.version].slice(-32)
            : [],
        }
        if (await commit(next, row.version)) {
          ui.received?.(next, row.version)
          schedule(700)
        }
      }
    })
    writes = task.catch(() => notify('附件记录更新失败，请从我的文件查看'))
  }
  async function reconcile(remote, detail) {
    let prior = items.get(remote.id)
    if (prior?.version === remote.version) {
      if (prior.dirty) await ack(prior)
      return
    }
    if (prior?.base === remote.version) return
    // Retry a lost acknowledgement as an update, not a divergent edit.
    if (prior?.dirty && prior.parents?.includes(remote.version)) {
      await ack({ ...prior, version: remote.version })
      return
    }
    const row =
      detail || (await cloud({ id: 'eq.' + remote.id, select: '*' }))[0]
    if (!valid(row) || row.id !== remote.id) throw Error('format')
    if (prior !== items.get(row.id)) {
      changed = true
      return
    }
    if (prior?.version === row.version) {
      await ack(prior)
      return
    }
    let fork
    if (prior?.dirty && !prior.removed) {
      // A remote deletion wins over the shared prefix and pin changes. Rescue
      // only messages added locally since the last acknowledged version.
      const messages = row.removed
        ? prior.messages.filter((_, i) => prior.added?.[i])
        : prior.messages
      if (messages.some(([k]) => k !== '设置')) {
        fork = {
          ...prior,
          id: newID(),
          version: newID(),
          base: null,
          parents: [],
          added: undefined,
          messages,
          pinned: row.removed ? false : prior.pinned,
        }
      }
    } else if (prior?.dirty && !row.removed) {
      await commit({ ...prior, base: row.version, prefix: 0 }, prior.version)
      return
    }
    const clean = { ...row, dirty: false, base: row.version }
    // Commit the fork and the remote version together, even across tabs.
    if (await commit(clean, prior?.version, undefined, fork)) {
      if (fork && !aborted()) ui.fork(prior, fork, row.removed)
      if (!aborted()) ui.received(clean, prior?.version)
    } else await refreshLocal()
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
      if (outbox.length) await flush()
      if (writeFailed) {
        changed = false
        delay = 5000
        return
      }
      await refreshLocal()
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
          limit: 1000,
          ...(after ? { id: 'gt.' + after } : {}),
        })
        // Fetch only changed documents. A page of identifiers still catches
        // deletions and clocks that differ across devices. Reconcile against
        // the same local version that preceded each network read.
        const missing = []
        for (const remote of page) {
          check()
          const here = items.get(remote.id)
          if (!here?.dirty && here?.version === remote.version) continue
          if (
            here?.version === remote.version ||
            here?.base === remote.version ||
            (here?.dirty && here.parents?.includes(remote.version))
          )
            await reconcile(remote)
          else missing.push(remote)
        }
        for (let i = 0; i < missing.length; i += 10) {
          const batch = missing.slice(i, i + 10)
          if (batch.length === 1) {
            await reconcile(batch[0])
            continue
          }
          const before = batch.map((r) => items.get(r.id))
          const ids = batch.map((r) => r.id)
          if (!ids.every((id) => /^[0-9a-f-]{36}$/i.test(id)))
            throw Error('format')
          const details = await cloud({
            id: 'in.(' + ids.join(',') + ')',
            select: '*',
          })
          const byID = new Map(details.map((row) => [row.id, row]))
          for (const [j, remote] of batch.entries()) {
            check()
            if (items.get(remote.id) !== before[j]) {
              changed = true
              continue
            }
            const detail = byID.get(remote.id)
            if (!detail) throw Error('format')
            await reconcile(remote, detail)
          }
        }
        // Keep the previous minimum page size for servers with a lower cap.
        if (page.length < 100) break
        if (page.at(-1).id === after) throw Error('pagination')
        after = page.at(-1).id
      }
      const rows = [...items.values()]
      changed =
        pending.size > 0 || rows.some((r) => r.dirty && !oversized.has(r))
      const skipped = rows.filter((r) => oversized.has(r)).length
      retry = 3000
      notify(
        skipped
          ? skipped + ' 段对话超限，仅存本机'
          : changed
            ? '已存本机 · 待同步'
            : '云端已同步',
      )
    } catch (error) {
      changed = error.message === 'paused'
      if (changed) notify('已存本机 · 待同步')
      else {
        notify('同步暂停 · 自动重试')
        delay = retry
        retry = Math.min(120000, retry * 2)
      }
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
    if (writeFailed) flush()
    const id = ui.current?.()
    if (id) pending.add(id)
    refreshLocal()
    schedule(300)
  }
  window.addEventListener('online', refresh, { signal: stop.signal })
  window.addEventListener('focus', refresh, { signal: stop.signal })
  return {
    load,
    search,
    resolveFiles,
    save,
    refresh,
    idle() {
      if (pending.size) refreshLocal()
    },
    close() {
      stop.abort()
      channel?.close()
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
