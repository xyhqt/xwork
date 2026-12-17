// Loaded only for a turn containing files. Raw files do not enter the search query.
const fail = (message) => {
  throw Error(message)
}
const suffix = (f) => f.name.toLowerCase().split('.').pop()
const lib = '/vendor/chat/'
async function photo(file, size) {
  let source = file
  if (/^(heic|heif)$/.test(suffix(file))) {
    const { heicTo } = await import(lib + 'heic-to.min.js')
    source = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.9 })
  }
  const img = new Image(),
    url = URL.createObjectURL(source)
  try {
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    const k = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight))
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const result = canvas.toDataURL('image/jpeg', 0.84)
    canvas.width = canvas.height = 0
    if (!result.startsWith('data:image/jpeg;')) fail('图片解码失败')
    return result
  } finally {
    URL.revokeObjectURL(url)
  }
}
async function office(file) {
  if (!window.fflate)
    await new Promise((ok, no) => {
      const s = document.createElement('script')
      s.src = lib + 'index.js'
      s.onload = ok
      s.onerror = no
      document.head.append(s)
    })
  let budget = 32 * 1024 * 1024
  const entries = window.fflate.unzipSync(
    new Uint8Array(await file.arrayBuffer()),
    {
      filter: (e) => {
        if (
          !/^(word\/document|ppt\/slides\/slide\d+|xl\/(sharedStrings|worksheets\/sheet\d+))\.xml$/.test(
            e.name,
          )
        )
          return false
        budget -= e.originalSize
        if (budget < 0) fail('文档展开后过大，请拆分')
        return true
      },
    },
  )
  const find = (el, key) => Array.from(el.getElementsByTagNameNS('*', key))
  const text = (el, key) =>
    find(el, key)
      .map((i) => i.textContent)
      .join('')
  let dictionary = [],
    out = ''
  for (const key of Object.keys(entries).sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  )) {
    const xml = new DOMParser().parseFromString(
      new TextDecoder().decode(entries[key]),
      'application/xml',
    )
    if (xml.querySelector('parsererror')) fail('文档不可读')
    if (key.includes('sharedStrings'))
      dictionary = find(xml, 'si').map((el) => text(el, 't'))
    else if (key.startsWith('xl/')) {
      out += key + '\n'
      for (const row of find(xml, 'row')) {
        out +=
          find(row, 'c')
            .map((c) => {
              const v = text(c, 'v') || text(c, 't')
              return (
                c.getAttribute('r') +
                '=' +
                (c.getAttribute('t') === 's' ? dictionary[+v] : v)
              )
            })
            .join('\t') + '\n'
        if (out.length > 99000) break
      }
    } else
      out +=
        find(xml, 'p')
          .map((p) => text(p, 't'))
          .join('\n') + '\n'
  }
  return out
}
async function pdf(file, signal) {
  const pdfjs = await import(lib + 'pdf.min.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = lib + 'pdf.worker.min.mjs'
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    useSystemFonts: true,
    standardFontDataUrl: lib + 'standard_fonts/',
    cMapUrl: lib + 'cmaps/',
    cMapPacked: true,
    isEvalSupported: false,
    useWasm: false,
    disableFontFace: true,
  })
  let out = ''
  try {
    const doc = await task.promise
    for (let i = 1; i <= doc.numPages; i++) {
      signal.throwIfAborted()
      const page = await doc.getPage(i)
      const text = (await page.getTextContent()).items
        .map((t) => t.str)
        .join(' ')
        .trim()
      if (text) out += '\n第' + i + '页\n' + text
      page.cleanup()
      if (out.length > 99000) break
    }
    return out
  } finally {
    await task.destroy()
  }
}
export async function extract(files, signal) {
  const parts = []
  let available = 98000,
    imageChars = 0
  const n = files.filter((f) =>
    /^(png|jpe?g|gif|webp|avif|heic|heif)$/.test(suffix(f)),
  ).length
  for (const f of files) {
    signal.throwIfAborted()
    const ext = suffix(f)
    if (/^(png|jpe?g|gif|webp|avif|heic|heif)$/.test(ext)) {
      const image = await photo(
        f,
        Math.min(1800, Math.floor(2550 / Math.sqrt(n))),
      )
      imageChars += image.length
      if (imageChars > 6000000) fail('图片较多，请分批发送')
      parts.push({ image })
    } else {
      let data
      if (['docx', 'pptx', 'xlsx'].includes(ext)) data = await office(f)
      else if (ext === 'pdf') data = await pdf(f, signal)
      else if (
        /^(txt|md|csv|tsv|json|xml|html?|log|css|js|ts|py|rtf)$/.test(ext)
      )
        data = await f.slice(0, 400000).text()
      else continue
      if (!data?.trim()) fail(f.name + ' 没有可读取的文字，扫描件请转为图片')
      const text = '附件 ' + f.name + '\n' + data
      available -= text.length
      if (available < 0) fail('文字合计超出 98000 字符，请拆分文档')
      parts.push({ text })
    }
  }
  return parts
}
