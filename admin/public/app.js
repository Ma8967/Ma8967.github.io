'use strict'

const $ = (sel) => document.querySelector(sel)
const $$ = (sel) => Array.from(document.querySelectorAll(sel))

let kind = 'post'
let items = []
let current = null
let currentData = {}
let settingsCache = { site: '', theme: '' }
let building = false
let pages = []
let currentPage = null

/* ------------------------------ 基础工具 ------------------------------ */

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  })
  const type = res.headers.get('content-type') || ''
  const body = type.includes('application/json') ? await res.json() : await res.text()
  if (!res.ok) throw new Error((body && body.error) || res.statusText)
  return body
}

let toastTimer
function toast(message, isError) {
  const el = $('#toast')
  el.textContent = message
  el.className = 'toast show' + (isError ? ' error' : '')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { el.className = 'toast' }, 2600)
}

function splitList(value) {
  return String(value || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function toInputValue(value) {
  const s = String(value || '')
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s)
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : ''
}

function fromInputValue(value) {
  return value ? value.replace('T', ' ') + ':00' : ''
}

function isFuture(value) {
  if (!value) return false
  const t = new Date(String(value).replace(' ', 'T')).getTime()
  return Number.isFinite(t) && t > Date.now()
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

/* ------------------------------ 富文本编辑器 ------------------------------ */

const COLORS = ['#161209', '#c94a4a', '#e07b39', '#c9a227', '#1a9f7a', '#2d96bd', '#5b6ec9', '#9b51e0', '#ef3982', '#6b7280', '#9b968e', '#ffffff']

function createRichEditor(host) {
  host.innerHTML = `
    <div class="format-toolbar">
      <select class="tb-select tb-block" title="段落样式">
        <option value="p">正文</option>
        <option value="h1">标题 1</option>
        <option value="h2">标题 2</option>
        <option value="h3">标题 3</option>
        <option value="blockquote">引用</option>
      </select>
      <select class="tb-select tb-size" title="字号">
        <option value="">字号</option>
        <option value="12">12 px</option>
        <option value="14">14 px</option>
        <option value="16">16 px</option>
        <option value="18">18 px</option>
        <option value="20">20 px</option>
        <option value="24">24 px</option>
        <option value="28">28 px</option>
        <option value="32">32 px</option>
      </select>
      <div class="color-wrap">
        <button type="button" class="tb-btn tb-color" title="字体颜色"><span></span></button>
        <div class="color-menu">
          ${COLORS.map((c) => `<button type="button" data-color="${c}" style="background:${c}" title="${c}"></button>`).join('')}
        </div>
      </div>
      <span class="tb-sep"></span>
      <button type="button" class="tb-btn" data-cmd="bold" title="粗体"><b>B</b></button>
      <button type="button" class="tb-btn" data-cmd="italic" title="斜体"><i>I</i></button>
      <button type="button" class="tb-btn" data-cmd="underline" title="下划线"><u>U</u></button>
      <button type="button" class="tb-btn" data-cmd="strikeThrough" title="中划线"><s>S</s></button>
      <button type="button" class="tb-btn tb-emdot" title="着重号">着重</button>
      <span class="tb-sep"></span>
      <button type="button" class="tb-btn" data-cmd="insertUnorderedList" title="项目符号">• 列表</button>
      <button type="button" class="tb-btn" data-cmd="insertOrderedList" title="编号列表">1. 列表</button>
      <button type="button" class="tb-btn tb-quote" title="引用">引用</button>
      <button type="button" class="tb-btn tb-code" title="代码块">代码块</button>
      <button type="button" class="tb-btn tb-link" title="插入链接">链接</button>
      <button type="button" class="tb-btn tb-clear" title="清除格式">清除格式</button>
      <span class="tb-sep"></span>
      <button type="button" class="tb-btn" data-cmd="undo" title="撤销">撤销</button>
      <button type="button" class="tb-btn" data-cmd="redo" title="重做">重做</button>
      <span class="spacer"></span>
      <div class="mode-switch">
        <button type="button" data-mode="rich" class="active">富文本</button>
        <button type="button" data-mode="md">Markdown</button>
      </div>
    </div>
    <div class="rich-editor" contenteditable="true" spellcheck="false" data-placeholder="在这里写作，像 Word 一样直接排版…"></div>
    <textarea class="body-input hidden" spellcheck="false" placeholder="Markdown 源码"></textarea>
  `

  const editor = host.querySelector('.rich-editor')
  const textarea = host.querySelector('.body-input')
  const toolbar = host.querySelector('.format-toolbar')
  const blockSelect = host.querySelector('.tb-block')
  const sizeSelect = host.querySelector('.tb-size')
  const colorWrap = host.querySelector('.color-wrap')
  const colorMenu = host.querySelector('.color-menu')
  const modeBtns = Array.from(host.querySelectorAll('.mode-switch button'))

  let mode = 'rich'
  let savedRange = null

  function saveSelection() {
    const sel = window.getSelection()
    if (sel && sel.rangeCount) savedRange = sel.getRangeAt(0).cloneRange()
  }

  function restoreSelection() {
    editor.focus()
    if (!savedRange) return
    try {
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(savedRange)
    } catch (e) { /* ignore */ }
  }

  function exec(cmd, value) {
    restoreSelection()
    document.execCommand(cmd, false, value)
    saveSelection()
    editor.focus()
  }

  function wrapStyle(apply) {
    restoreSelection()
    const sel = window.getSelection()
    if (!sel || !sel.rangeCount) return
    const range = sel.getRangeAt(0)
    if (range.collapsed) return

    const span = document.createElement('span')
    apply(span)
    try {
      range.surroundContents(span)
    } catch (e) {
      span.appendChild(range.extractContents())
      range.insertNode(span)
    }
    const r = document.createRange()
    r.selectNodeContents(span)
    sel.removeAllRanges()
    sel.addRange(r)
    savedRange = r.cloneRange()
    editor.focus()
  }

  function insertHtml(html) {
    restoreSelection()
    document.execCommand('insertHTML', false, html)
    saveSelection()
    editor.focus()
  }

  function clearFormat() {
    restoreSelection()
    document.execCommand('removeFormat')
    const sel = window.getSelection()
    if (!sel || !sel.rangeCount) return
    const range = sel.getRangeAt(0)
    const root = range.commonAncestorContainer.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement
    if (!root) return
    const spans = Array.from(root.querySelectorAll('span'))
    if (root.tagName === 'SPAN') spans.unshift(root)
    spans.forEach((span) => {
      try {
        if (range.intersectsNode(span)) span.replaceWith(...Array.from(span.childNodes))
      } catch (e) { /* ignore */ }
    })
    editor.focus()
  }

  /* 工具栏按钮：阻止 mousedown 抢走选区 */
  toolbar.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault())
  })

  toolbar.querySelectorAll('[data-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => exec(btn.dataset.cmd))
  })

  blockSelect.addEventListener('change', () => {
    exec('formatBlock', blockSelect.value)
    blockSelect.value = 'p'
  })

  sizeSelect.addEventListener('change', () => {
    const px = sizeSelect.value
    sizeSelect.value = ''
    if (!px) return
    wrapStyle((span) => { span.style.fontSize = px + 'px' })
  })

  host.querySelector('.tb-color').addEventListener('click', (e) => {
    e.stopPropagation()
    colorMenu.classList.toggle('show')
  })

  colorMenu.querySelectorAll('[data-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      wrapStyle((span) => { span.style.color = btn.dataset.color })
      colorMenu.classList.remove('show')
    })
  })

  host.querySelector('.tb-emdot').addEventListener('click', () => {
    wrapStyle((span) => { span.className = 'em-dot' })
  })

  host.querySelector('.tb-quote').addEventListener('click', () => exec('formatBlock', 'blockquote'))

  host.querySelector('.tb-link').addEventListener('click', () => {
    const url = prompt('链接地址：', 'https://')
    if (!url) return
    restoreSelection()
    const sel = window.getSelection()
    if (sel && sel.isCollapsed) {
      insertHtml(`<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`)
    } else {
      exec('createLink', url)
    }
  })

  host.querySelector('.tb-code').addEventListener('click', () => {
    restoreSelection()
    const sel = window.getSelection()
    const text = sel && !sel.isCollapsed ? sel.toString() : '代码'
    insertHtml(`<pre><code>${escapeHtml(text)}</code></pre><p><br></p>`)
  })

  host.querySelector('.tb-clear').addEventListener('click', clearFormat)

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode).catch((e) => toast(e.message, true)))
  })

  async function setMode(next) {
    if (next === mode) return
    if (next === 'md') {
      const res = await api('/api/markdown', {
        method: 'POST',
        body: JSON.stringify({ html: editor.innerHTML })
      })
      textarea.value = res.markdown
      editor.classList.add('hidden')
      textarea.classList.remove('hidden')
    } else {
      const res = await api('/api/render', {
        method: 'POST',
        body: JSON.stringify({ markdown: textarea.value })
      })
      editor.innerHTML = res.html
      editor.classList.remove('hidden')
      textarea.classList.add('hidden')
    }
    mode = next
    toolbar.classList.toggle('md-mode', mode === 'md')
    modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode))
  }

  /* 粘贴/拖拽图片或视频：图片先暂存在编辑器，视频直接上传 */
  function isVideoFile(file) {
    return !!file && (String(file.type || '').indexOf('video/') === 0 || /\.(mp4|webm|ogv|ogg|m4v|mov)$/i.test(file.name || ''))
  }

  async function uploadVideoAndInsert(files) {
    for (const file of files) {
      try {
        toast('视频上传中…')
        const res = await uploadVideoFile(file)
        insertHtml(videoHtml(res.url))
        toast('视频已上传')
      } catch (e) {
        toast(e.message, true)
      }
    }
  }

  editor.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.items
    if (!items) return
    const imageFiles = []
    const videoFiles = []
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile()
        if (!f) continue
        if (item.type.indexOf('image/') === 0) imageFiles.push(f)
        else if (item.type.indexOf('video/') === 0) videoFiles.push(f)
      }
    }
    if (imageFiles.length || videoFiles.length) {
      e.preventDefault()
      saveSelection()
      if (imageFiles.length) insertImageFiles(imageFiles, editorApi)
      if (videoFiles.length) uploadVideoAndInsert(videoFiles)
    }
  })

  editor.addEventListener('dragover', (e) => e.preventDefault())

  editor.addEventListener('drop', (e) => {
    const allFiles = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
    const imageFiles = allFiles.filter((f) => f.type.indexOf('image/') === 0)
    const videoFiles = allFiles.filter((f) => isVideoFile(f))
    if (!imageFiles.length && !videoFiles.length) return
    e.preventDefault()
    const range = document.caretRangeFromPoint
      ? document.caretRangeFromPoint(e.clientX, e.clientY)
      : null
    if (range) {
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
      savedRange = range.cloneRange()
    } else {
      saveSelection()
    }
    if (imageFiles.length) insertImageFiles(imageFiles, editorApi)
    if (videoFiles.length) uploadVideoAndInsert(videoFiles)
  })

  editor.addEventListener('keyup', saveSelection)
  editor.addEventListener('mouseup', saveSelection)
  editor.addEventListener('input', saveSelection)

  document.addEventListener('selectionchange', () => {
    if (document.activeElement !== editor) return
    saveSelection()
    toolbar.querySelectorAll('[data-cmd]').forEach((btn) => {
      if (!['bold', 'italic', 'underline', 'strikeThrough'].includes(btn.dataset.cmd)) return
      let active = false
      try { active = document.queryCommandState(btn.dataset.cmd) } catch (e) { /* ignore */ }
      btn.classList.toggle('active', active)
    })
  })

  document.addEventListener('click', (e) => {
    if (!colorWrap.contains(e.target)) colorMenu.classList.remove('show')
  })

  const editorApi = {
    host,
    editor,
    textarea,
    getMode: () => mode,
    focus: () => editor.focus(),
    setContent(html, markdown) {
      editor.innerHTML = html || ''
      textarea.value = markdown || ''
    },
    getPayload() {
      return mode === 'rich' ? { html: editor.innerHTML } : { body: textarea.value }
    },
    setMarkdown(md) {
      textarea.value = md || ''
    },
    insertImage(html, md) {
      if (mode === 'rich') {
        insertHtml(html)
      } else {
        const start = textarea.selectionStart
        const end = textarea.selectionEnd
        textarea.value = textarea.value.slice(0, start) + md + textarea.value.slice(end)
        textarea.selectionStart = textarea.selectionEnd = start + md.length
        textarea.focus()
      }
    }
  }
  return editorApi
}

const postEditor = createRichEditor($('#editor-body-post'))
const pageEditor = createRichEditor($('#editor-body-page'))

/* ------------------------------ 待上传图片管理 ------------------------------ */

const IMAGE_DEFAULTS_KEY = 'chic-local-image-defaults'
const IMAGE_DEFAULT_PRESET = { format: 'webp', maxEdge: 0, quality: 92 }
const IMAGE_FORMAT_META = {
  webp: { mime: 'image/webp', ext: 'webp', label: 'WebP' },
  jpeg: { mime: 'image/jpeg', ext: 'jpg', label: 'JPEG' },
  png: { mime: 'image/png', ext: 'png', label: 'PNG' }
}
const IMAGE_EXT_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/x-icon': 'ico'
}

let pendingImages = []
let pendingImageSeq = 0
let imageDefaults = loadImageDefaults()

function normalizeImageSettings(input) {
  const src = input || {}
  const format = ['webp', 'jpeg', 'png', 'original'].includes(src.format) ? src.format : 'webp'
  let maxEdge = Math.round(Number(src.maxEdge))
  if (!Number.isFinite(maxEdge) || maxEdge <= 0) maxEdge = 0
  else maxEdge = Math.max(16, Math.min(8192, maxEdge))
  let quality = Math.round(Number(src.quality))
  if (!Number.isFinite(quality)) quality = IMAGE_DEFAULT_PRESET.quality
  quality = Math.max(50, Math.min(100, quality))
  return { format, maxEdge, quality }
}

function loadImageDefaults() {
  try {
    const saved = JSON.parse(localStorage.getItem(IMAGE_DEFAULTS_KEY) || 'null')
    if (saved) return normalizeImageSettings(saved)
  } catch (e) { /* ignore */ }
  return Object.assign({}, IMAGE_DEFAULT_PRESET)
}

function saveImageDefaults(settings) {
  imageDefaults = normalizeImageSettings(settings)
  try { localStorage.setItem(IMAGE_DEFAULTS_KEY, JSON.stringify(imageDefaults)) } catch (e) { /* ignore */ }
}

function isUncompressibleImage(file) {
  const type = String(file && file.type || '').toLowerCase()
  const name = String(file && file.name || '')
  return type === 'image/gif' || type === 'image/svg+xml' || /\.(gif|svg)$/i.test(name)
}

function imageExtOf(file) {
  const m = /\.([a-zA-Z0-9]+)$/.exec(file.name || '')
  const fromMime = IMAGE_EXT_BY_MIME[String(file.type || '').toLowerCase()]
  return String(m ? m[1] : fromMime || 'png').toLowerCase().replace(/^jpeg$/, 'jpg')
}

function imageBaseNameOf(file) {
  const raw = String(file.name || 'image').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '-').trim()
  return raw || ('image-' + Date.now())
}

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('无法读取图片'))
    img.src = url
  })
}

async function processImageFile(file, rawSettings) {
  const settings = normalizeImageSettings(rawSettings)
  const locked = isUncompressibleImage(file)
  const originalUrl = URL.createObjectURL(file)
  let img
  try {
    img = await loadImageElement(originalUrl)
  } catch (e) {
    URL.revokeObjectURL(originalUrl)
    throw new Error('无法读取图片，请确认图片文件有效')
  }
  const ow = img.naturalWidth || 0
  const oh = img.naturalHeight || 0
  const origExt = imageExtOf(file)
  const base = imageBaseNameOf(file)

  if (settings.format === 'original' || locked) {
    URL.revokeObjectURL(originalUrl)
    const outFile = new File([file], base + '.' + origExt, { type: file.type || ('image/' + origExt) })
    return {
      file: outFile, blob: file, width: ow, height: oh, originalWidth: ow, originalHeight: oh,
      size: outFile.size, format: 'original', ext: origExt, extLabel: origExt.toUpperCase(),
      qualityUsed: null, maxEdgeUsed: 0
    }
  }

  const meta = IMAGE_FORMAT_META[settings.format]
  let scale = 1
  if (settings.maxEdge > 0 && Math.max(ow, oh) > settings.maxEdge) {
    scale = settings.maxEdge / Math.max(ow, oh)
  }
  const tw = Math.max(1, Math.round(ow * scale))
  const th = Math.max(1, Math.round(oh * scale))
  let blob = null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = tw
    canvas.height = th
    const ctx = canvas.getContext('2d')
    if (settings.format === 'jpeg') {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, tw, th)
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, tw, th)
    blob = await new Promise((resolve) => {
      canvas.toBlob(resolve, meta.mime, settings.format === 'png' ? undefined : settings.quality / 100)
    })
  } catch (e) {
    blob = null
  }
  URL.revokeObjectURL(originalUrl)
  if (!blob) throw new Error('浏览器无法转换该图片，请尝试选择「原格式（不压缩）」')
  const outFile = new File([blob], base + '.' + meta.ext, { type: meta.mime })
  return {
    file: outFile, blob, width: tw, height: th, originalWidth: ow, originalHeight: oh,
    size: outFile.size, format: settings.format, ext: meta.ext, extLabel: meta.label,
    qualityUsed: settings.format === 'png' ? null : settings.quality, maxEdgeUsed: settings.maxEdge
  }
}

async function createPendingImage(file) {
  if (!file || !(/^image\//i.test(file.type || '') || /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(file.name || ''))) {
    throw new Error('请选择图片文件')
  }
  const locked = isUncompressibleImage(file)
  let settings = locked ? normalizeImageSettings({ format: 'original', maxEdge: 0, quality: imageDefaults.quality }) : Object.assign({}, imageDefaults)
  let output
  let warning = ''
  try {
    output = await processImageFile(file, settings)
  } catch (e) {
    warning = '默认设置处理失败，已保留原图：' + (e.message || e)
    settings = normalizeImageSettings({ format: 'original', maxEdge: 0, quality: imageDefaults.quality })
    output = await processImageFile(file, settings)
  }
  const item = {
    id: 'pimg-' + (++pendingImageSeq) + '-' + Date.now(),
    file,
    alt: file.name || 'image',
    originalSize: file.size,
    originalWidth: output.originalWidth,
    originalHeight: output.originalHeight,
    settings,
    output,
    locked,
    previewUrl: URL.createObjectURL(output.file),
    uploadedUrl: '',
    uploadedName: '',
    busy: false,
    statusText: '',
    warning
  }
  pendingImages.push(item)
  return item
}

function escapeMarkdownAlt(text) {
  return String(text || 'image').replace(/[\\\[\]]/g, '\\$&')
}

async function insertImageFiles(files, editorApi) {
  const defer = editorApi === postEditor
  for (const file of files) {
    try {
      if (defer) {
        const item = await createPendingImage(file)
        renderPendingPanel()
        editorApi.insertImage(
          `<img src="${item.previewUrl}" alt="${escapeHtml(item.alt)}" data-pending-id="${item.id}">`,
          `![${escapeMarkdownAlt(item.alt)}](${item.previewUrl})`
        )
        if (item.warning) toast(item.warning, true)
        else toast('图片已插入，可在上方调整参数，保存时上传')
      } else {
        const res = await uploadFile(file)
        editorApi.insertImage(
          `<img src="${res.url}" alt="${escapeHtml(file.name || 'image')}">`,
          `![${file.name || 'image'}](${res.url})`
        )
        toast('图片已上传')
      }
    } catch (e) {
      toast(e.message, true)
    }
  }
}

function pendingStatsText(item) {
  const o = item.output
  const ow = item.originalWidth
  const oh = item.originalHeight
  const origDims = ow && oh ? `${ow}×${oh}` : '原始尺寸'
  const dims = o.width && o.height ? `${o.width}×${o.height}` : '原始尺寸'
  const fmt = o.format === 'original' ? (o.extLabel || '原格式') : `${o.extLabel}${o.qualityUsed != null ? ' ' + o.qualityUsed + '%' : ''}`
  const diff = item.originalSize > 0 ? Math.round((1 - o.size / item.originalSize) * 100) : 0
  const diffText = diff > 0 ? `，-${diff}%` : (diff < 0 ? `，+${Math.abs(diff)}%` : '')
  const extra = item.locked ? ' · GIF/SVG 保留原文件' : (o.format === 'original' ? ' · 不重压缩' : '')
  return `原图 ${origDims} · ${formatBytes(item.originalSize)} → 输出 ${dims} · ${formatBytes(o.size)}（${fmt}${diffText}${extra}）`
}

function findPendingCardElement(item) {
  return document.getElementById('pending-item-' + item.id)
}

function renderPendingPanel() {
  const panel = $('#pending-images')
  const list = $('#pending-list')
  if (!panel || !list) return
  const count = $('#pending-count')
  if (count) count.textContent = String(pendingImages.length)
  panel.classList.toggle('hidden', pendingImages.length === 0)
  const prevTop = panel.scrollTop
  list.innerHTML = ''
  pendingImages.forEach((item) => list.appendChild(buildPendingCard(item)))
  panel.scrollTop = prevTop
}

function buildPendingCard(item) {
  const card = document.createElement('div')
  card.className = 'pending-item' + (item.busy ? ' busy' : '')
  card.id = 'pending-item-' + item.id

  const thumb = document.createElement('img')
  thumb.className = 'pending-thumb'
  thumb.src = item.previewUrl
  thumb.alt = item.alt
  thumb.title = '在编辑器中定位这张图片'
  thumb.addEventListener('click', () => {
    const img = postEditor.editor.querySelector(`img[data-pending-id="${item.id}"]`)
    if (img) img.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })

  const body = document.createElement('div')
  body.className = 'pending-body'

  const top = document.createElement('div')
  top.className = 'pending-top'
  const name = document.createElement('span')
  name.className = 'pending-name'
  name.textContent = item.alt
  name.title = item.alt
  const status = document.createElement('span')
  status.className = 'pending-status' + (item.uploadedUrl ? ' uploaded' : '')
  status.textContent = item.busy
    ? (item.statusText || '处理中…')
    : (item.uploadedUrl ? '已上传，等待提交文章' : '保存文章时上传')
  top.appendChild(name)
  top.appendChild(status)

  const stats = document.createElement('div')
  stats.className = 'pending-stats'
  stats.textContent = pendingStatsText(item)

  const controls = document.createElement('div')
  controls.className = 'pending-controls'

  const formatLabel = document.createElement('label')
  formatLabel.textContent = '格式'
  const formatSelect = document.createElement('select')
  const formatOptions = [
    ['webp', 'WebP'],
    ['jpeg', 'JPEG'],
    ['png', 'PNG'],
    ['original', '原格式（不压缩）']
  ]
  formatOptions.forEach(([value, text]) => {
    const opt = document.createElement('option')
    opt.value = value
    opt.textContent = text
    formatSelect.appendChild(opt)
  })
  formatSelect.value = item.settings.format
  formatSelect.disabled = item.locked || item.busy
  formatSelect.addEventListener('change', () => {
    updatePendingImageSettings(item, { format: formatSelect.value })
  })
  formatLabel.appendChild(formatSelect)

  const edgeLabel = document.createElement('label')
  edgeLabel.textContent = '长边'
  const edgeInput = document.createElement('input')
  edgeInput.type = 'number'
  edgeInput.min = '16'
  edgeInput.max = '8192'
  edgeInput.step = '1'
  edgeInput.placeholder = '原始'
  edgeInput.value = item.settings.maxEdge ? String(item.settings.maxEdge) : ''
  edgeInput.title = '留空或 0 表示保持原始分辨率；只缩小不放大'
  edgeInput.disabled = item.locked || item.busy || item.settings.format === 'original'
  edgeInput.addEventListener('change', () => {
    let value = Math.round(Number(edgeInput.value))
    if (!Number.isFinite(value) || value <= 0) value = 0
    else value = Math.max(16, Math.min(8192, value))
    updatePendingImageSettings(item, { maxEdge: value })
  })
  edgeLabel.appendChild(edgeInput)
  const edgeUnit = document.createElement('span')
  edgeUnit.textContent = 'px'
  edgeLabel.appendChild(edgeUnit)

  const qualityLabel = document.createElement('label')
  qualityLabel.textContent = '质量'
  const qualityRange = document.createElement('input')
  qualityRange.type = 'range'
  qualityRange.min = '50'
  qualityRange.max = '100'
  qualityRange.step = '1'
  qualityRange.value = String(item.settings.quality)
  qualityRange.disabled = item.locked || item.busy || item.settings.format === 'original' || item.settings.format === 'png'
  qualityRange.title = 'WebP / JPEG 有损压缩质量，越高越清晰、文件越大'
  const qualityVal = document.createElement('span')
  qualityVal.className = 'pending-quality-val'
  qualityVal.textContent = item.settings.quality + '%'
  qualityRange.addEventListener('input', () => {
    qualityVal.textContent = qualityRange.value + '%'
  })
  qualityRange.addEventListener('change', () => {
    updatePendingImageSettings(item, { quality: Number(qualityRange.value) })
  })
  qualityLabel.appendChild(qualityRange)
  qualityLabel.appendChild(qualityVal)

  const actions = document.createElement('span')
  actions.className = 'pending-actions'
  const defaultBtn = document.createElement('button')
  defaultBtn.type = 'button'
  defaultBtn.className = 'pending-btn'
  defaultBtn.textContent = '设为默认'
  defaultBtn.title = '把当前格式、长边和质量用于之后插入的图片'
  defaultBtn.disabled = item.busy || item.locked
  defaultBtn.addEventListener('click', () => {
    saveImageDefaults(item.settings)
    toast('已设为默认图片设置')
  })
  const removeBtn = document.createElement('button')
  removeBtn.type = 'button'
  removeBtn.className = 'pending-btn danger'
  removeBtn.textContent = '移除'
  removeBtn.disabled = item.busy
  removeBtn.addEventListener('click', () => removePendingImage(item))
  actions.appendChild(defaultBtn)
  actions.appendChild(removeBtn)

  controls.appendChild(formatLabel)
  controls.appendChild(edgeLabel)
  controls.appendChild(qualityLabel)
  controls.appendChild(actions)

  body.appendChild(top)
  body.appendChild(stats)
  body.appendChild(controls)
  card.appendChild(thumb)
  card.appendChild(body)
  return card
}

function replacePendingImageUrl(item, oldUrl, newUrl) {
  if (!oldUrl || !newUrl || oldUrl === newUrl) return
  postEditor.editor.querySelectorAll('img').forEach((img) => {
    if (img.getAttribute('src') === oldUrl) img.setAttribute('src', newUrl)
  })
  postEditor.textarea.value = postEditor.textarea.value.split(oldUrl).join(newUrl)
}

function removePendingImageFromEditor(item) {
  postEditor.editor.querySelectorAll('img').forEach((img) => {
    if (img.getAttribute('src') === item.previewUrl || img.getAttribute('data-pending-id') === item.id) img.remove()
  })
  const escaped = item.previewUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp('!\\[[^\\]]*\\]\\(\\s*' + escaped + '(?:\\s+"[^"]*")?\\s*\\)', 'g')
  postEditor.textarea.value = postEditor.textarea.value.replace(re, '')
}

function discardPendingItem(item, removeFromEditor) {
  if (!item) return
  if (removeFromEditor) removePendingImageFromEditor(item)
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  pendingImages = pendingImages.filter((x) => x !== item)
}

function removePendingImage(item) {
  if (!item || item.busy) return
  discardPendingItem(item, true)
  renderPendingPanel()
  toast('已移除待上传图片')
}

function clearPendingImages() {
  pendingImages.forEach((item) => {
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  })
  pendingImages = []
  renderPendingPanel()
}

function confirmDiscardPendingImages() {
  if (!pendingImages.length) return true
  if (!confirm(`当前有 ${pendingImages.length} 张待上传图片尚未保存，切换后将丢失，仍要继续吗？`)) return false
  clearPendingImages()
  return true
}

async function updatePendingImageSettings(item, patch) {
  if (!item || item.busy || !pendingImages.includes(item)) return
  const previous = Object.assign({}, item.settings)
  const next = normalizeImageSettings(Object.assign({}, item.settings, patch))
  if (item.locked) next.format = 'original'
  if (JSON.stringify(previous) === JSON.stringify(next)) {
    renderPendingPanel()
    return
  }
  item.busy = true
  item.statusText = '正在生成预览…'
  item.error = ''
  item.settings = next
  renderPendingPanel()
  try {
    const output = await processImageFile(item.file, next)
    if (!pendingImages.includes(item)) return
    const oldUrl = item.previewUrl
    const newUrl = URL.createObjectURL(output.file)
    item.output = output
    item.previewUrl = newUrl
    item.uploadedUrl = ''
    item.uploadedName = ''
    replacePendingImageUrl(item, oldUrl, newUrl)
    if (oldUrl) URL.revokeObjectURL(oldUrl)
  } catch (e) {
    item.settings = previous
    item.error = e.message || String(e)
    toast('图片处理失败：' + item.error, true)
  } finally {
    item.busy = false
    item.statusText = ''
    renderPendingPanel()
  }
}

async function pendingUploadFile(item) {
  const res = await uploadFile(item.output.file)
  return { url: res.url, name: res.name || item.output.file.name }
}

async function uploadPendingText(rawText) {
  if (!pendingImages.length) return String(rawText || '')
  const text = String(rawText || '')
  const used = []
  for (const item of [...pendingImages]) {
    if (!text.includes(item.previewUrl)) {
      discardPendingItem(item, false)
    } else {
      used.push(item)
    }
  }
  if (!used.length) {
    renderPendingPanel()
    return text
  }
  let done = 0
  for (const item of used) {
    if (item.uploadedUrl) {
      done++
      continue
    }
    item.busy = true
    item.statusText = `上传中 ${done + 1}/${used.length}…`
    renderPendingPanel()
    toast(`正在上传图片 ${done + 1}/${used.length}…`)
    try {
      const res = await pendingUploadFile(item)
      item.uploadedUrl = res.url
      item.uploadedName = res.name
    } catch (e) {
      item.busy = false
      item.statusText = ''
      renderPendingPanel()
      throw new Error(`图片「${item.alt}」上传失败：${e.message || e}`)
    }
    item.busy = false
    item.statusText = ''
    done++
    renderPendingPanel()
  }
  let out = text
  for (const item of used) {
    if (item.uploadedUrl) out = out.split(item.previewUrl).join(item.uploadedUrl)
  }
  return out
}

async function resolvePendingPayload(payload) {
  if (!pendingImages.length) return payload
  const key = payload.html !== undefined ? 'html' : 'body'
  const resolved = await uploadPendingText(payload[key])
  return Object.assign({}, payload, { [key]: resolved })
}

function finalizePendingImages() {
  for (const item of [...pendingImages]) {
    if (item.uploadedUrl) {
      postEditor.editor.querySelectorAll('img').forEach((img) => {
        if (img.getAttribute('src') === item.previewUrl || img.getAttribute('data-pending-id') === item.id) {
          img.setAttribute('src', item.uploadedUrl)
          img.removeAttribute('data-pending-id')
        }
      })
      postEditor.textarea.value = postEditor.textarea.value.split(item.previewUrl).join(item.uploadedUrl)
    }
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  }
  pendingImages = []
  renderPendingPanel()
}

postEditor.editor.addEventListener('click', (e) => {
  const img = e.target && e.target.closest ? e.target.closest('img[data-pending-id]') : null
  if (!img) return
  const card = document.getElementById('pending-item-' + img.dataset.pendingId)
  if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})

/* -------------------------------- 标签页 -------------------------------- */

$$('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.tab').forEach((b) => b.classList.toggle('active', b === btn))
    $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + btn.dataset.tab))
    if (btn.dataset.tab === 'media') loadMedia()
    if (btn.dataset.tab === 'settings') loadSettings()
    if (btn.dataset.tab === 'pages') loadPages()
  })
})

/* ------------------------------ 文章 / 草稿 ------------------------------ */

function itemUrl(name) {
  return '/api/posts/' + encodeURIComponent(name) + '?kind=' + kind
}

async function loadItems() {
  const data = await api('/api/posts?kind=' + kind)
  items = data.posts
  renderList()
  updateStatus()
}

async function switchKind(next) {
  if (!confirmDiscardPendingImages()) return
  kind = next
  current = null
  currentData = {}
  $('#kind-post').classList.toggle('active', kind === 'post')
  $('#kind-draft').classList.toggle('active', kind === 'draft')
  $('#editor').classList.add('hidden')
  $('#editor-empty').classList.remove('hidden')
  $('#editor-empty').textContent = kind === 'post'
    ? '从左侧选择一篇文章，或点击「新建」开始写作'
    : '草稿不会出现在网站上，点击「新建」写一篇草稿'
  await loadItems()
}

function renderList() {
  const keyword = $('#search').value.trim().toLowerCase()
  const list = $('#post-list')
  list.innerHTML = ''

  const filtered = items.filter((p) =>
    !keyword ||
    p.title.toLowerCase().includes(keyword) ||
    p.name.toLowerCase().includes(keyword) ||
    p.categories.join(',').toLowerCase().includes(keyword)
  )

  if (!filtered.length) {
    const li = document.createElement('li')
    li.className = 'empty'
    li.textContent = keyword
      ? '没有匹配的内容'
      : (kind === 'draft' ? '还没有草稿' : '还没有文章')
    li.style.padding = '24px 10px'
    list.appendChild(li)
    return
  }

  filtered.forEach((p) => {
    const li = document.createElement('li')
    li.className = 'post-item' + (current && current.name === p.name ? ' active' : '')

    const title = document.createElement('div')
    title.className = 'p-title'
    title.textContent = p.title

    const meta = document.createElement('div')
    meta.className = 'p-meta'

    const date = document.createElement('span')
    date.textContent = (p.date || '').slice(0, 10) || '无日期'
    meta.appendChild(date)

    if (kind === 'draft') {
      const badge = document.createElement('span')
      badge.className = 'badge draft'
      badge.textContent = '草稿'
      meta.appendChild(badge)
    } else if (p.scheduled) {
      const badge = document.createElement('span')
      badge.className = 'badge schedule'
      badge.textContent = '定时'
      meta.appendChild(badge)
    } else if (p.categories.length) {
      const cat = document.createElement('span')
      cat.textContent = p.categories.join(' / ')
      meta.appendChild(cat)
    }

    li.appendChild(title)
    li.appendChild(meta)
    li.addEventListener('click', () => selectItem(p.name).catch((e) => toast(e.message, true)))
    list.appendChild(li)
  })
}

async function selectItem(name) {
  if (!confirmDiscardPendingImages()) return
  const data = await api(itemUrl(name))
  current = { name: data.name, kind: data.kind, data: data.data, body: data.body }
  currentData = Object.assign({}, data.data)

  $('#editor-empty').classList.add('hidden')
  $('#editor').classList.remove('hidden')
  $('#current-file').textContent = current.name + (kind === 'draft' ? '（草稿）' : '')
  $('#f-title').value = currentData.title || ''
  $('#f-date').value = toInputValue(currentData.date)
  $('#f-categories').value = (Array.isArray(currentData.categories) ? currentData.categories : []).join(', ')
  $('#f-tags').value = (Array.isArray(currentData.tags) ? currentData.tags : []).join(', ')
  $('#f-mathjax').checked = currentData.mathjax === true
  $('#btn-publish').classList.toggle('hidden', kind !== 'draft')
  updateScheduleHint()
  postEditor.setContent(data.html, data.body)
  renderList()
}

function collectData() {
  const data = Object.assign({}, currentData)
  data.title = $('#f-title').value.trim() || current.name.replace(/\.md$/i, '')

  const date = $('#f-date').value
  if (date) data.date = fromInputValue(date)
  else delete data.date

  const categories = splitList($('#f-categories').value)
  if (categories.length) data.categories = categories
  else delete data.categories

  const tags = splitList($('#f-tags').value)
  if (tags.length) data.tags = tags
  else delete data.tags

  if ($('#f-mathjax').checked) data.mathjax = true
  else delete data.mathjax

  return data
}

function updateScheduleHint() {
  const hint = $('#schedule-hint')
  const value = $('#f-date').value
  if (!value || !isFuture(value)) {
    hint.classList.add('hidden')
    return
  }
  hint.classList.remove('hidden')
  hint.textContent = '定时发布 · ' + new Date(value).toLocaleString('zh-CN', { hour12: false })
}

async function saveItem() {
  if (!current) return
  const btn = $('#btn-save')
  btn.disabled = true
  try {
    const data = collectData()
    const payload = await resolvePendingPayload(postEditor.getPayload())
    const res = await api(itemUrl(current.name), {
      method: 'PUT',
      body: JSON.stringify(Object.assign({ data }, payload))
    })
    finalizePendingImages()
    currentData = data
    if (res.markdown !== undefined) {
      current.body = res.markdown
      postEditor.setMarkdown(res.markdown)
    }
    toast(res.scheduled ? '已保存，到设定时间自动发布' : '已保存')
    await loadItems()
  } catch (e) {
    toast(e.message, true)
  } finally {
    btn.disabled = false
  }
}

async function newItem() {
  if (!confirmDiscardPendingImages()) return
  const title = prompt(kind === 'draft' ? '新草稿标题：' : '新文章标题：', kind === 'draft' ? '未命名草稿' : '未命名文章')
  if (title === null) return
  try {
    const data = await api('/api/posts', {
      method: 'POST',
      body: JSON.stringify({ title: title.trim() || '未命名', kind })
    })
    await loadItems()
    await selectItem(data.name)
    $('#f-title').focus()
    $('#f-title').select()
  } catch (e) {
    toast(e.message, true)
  }
}

async function deleteItem() {
  if (!current) return
  const label = kind === 'draft' ? '草稿' : '文章'
  if (!confirm(`确定删除${label}「${currentData.title || current.name}」？\n文件会移到 .trash 目录，可以手动找回。`)) return
  try {
    await api(itemUrl(current.name), { method: 'DELETE' })
    clearPendingImages()
    current = null
    currentData = {}
    $('#editor').classList.add('hidden')
    $('#editor-empty').classList.remove('hidden')
    toast('已移到回收站')
    await loadItems()
  } catch (e) {
    toast(e.message, true)
  }
}

async function publishDraft() {
  if (!current || kind !== 'draft') return
  if (!confirm(`把草稿「${currentData.title || current.name}」发布为文章？\n日期为空会用当前时间。`)) return
  try {
    const payload = await resolvePendingPayload(postEditor.getPayload())
    await api(itemUrl(current.name), {
      method: 'PUT',
      body: JSON.stringify(Object.assign({ data: collectData() }, payload))
    })
    const res = await api('/api/publish', {
      method: 'POST',
      body: JSON.stringify({ name: current.name })
    })
    finalizePendingImages()
    current = null
    currentData = {}
    $('#editor').classList.add('hidden')
    $('#editor-empty').classList.remove('hidden')
    toast(res.scheduled ? '已转为定时文章：' + res.date : '已发布为文章')
    await loadItems()
  } catch (e) {
    toast(e.message, true)
  }
}

function importMarkdown() {
  $('#md-input').click()
}

$('#md-input').addEventListener('change', async (e) => {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    const content = await file.text()
    const res = await api('/api/import', {
      method: 'POST',
      body: JSON.stringify({ name: file.name, content, kind })
    })
    toast('已导入：' + res.name)
    await loadItems()
    await selectItem(res.name)
  } catch (err) {
    toast(err.message, true)
  }
})

/* -------------------------------- 独立页面 -------------------------------- */

async function loadPages() {
  try {
    pages = (await api('/api/pages')).pages
    const list = $('#page-list')
    list.innerHTML = ''
    if (!pages.length) {
      list.innerHTML = '<li class="empty" style="padding:24px 10px">还没有独立页面</li>'
      return
    }
    pages.forEach((p) => {
      const li = document.createElement('li')
      li.className = 'post-item' + (currentPage && currentPage.name === p.name ? ' active' : '')
      const title = document.createElement('div')
      title.className = 'p-title'
      title.textContent = p.title
      const meta = document.createElement('div')
      meta.className = 'p-meta'
      meta.textContent = '/' + p.name + '/'
      li.appendChild(title)
      li.appendChild(meta)
      li.addEventListener('click', () => selectPage(p.name).catch((e) => toast(e.message, true)))
      list.appendChild(li)
    })
  } catch (e) {
    toast(e.message, true)
  }
}

async function selectPage(name) {
  const data = await api('/api/pages/' + encodeURIComponent(name))
  currentPage = { name, data: data.data, body: data.body }
  $('#page-empty').classList.add('hidden')
  $('#page-editor').classList.remove('hidden')
  $('#pg-title').value = data.data.title || name
  $('#pg-name').value = '/' + name + '/'
  $('#pg-file').textContent = `source/${name}/index.md`
  pageEditor.setContent(data.html, data.body)
  await loadPages()
}

async function savePage() {
  if (!currentPage) return
  const btn = $('#btn-page-save')
  btn.disabled = true
  try {
    const data = Object.assign({}, currentPage.data, { title: $('#pg-title').value.trim() || currentPage.name })
    await api('/api/pages/' + encodeURIComponent(currentPage.name), {
      method: 'PUT',
      body: JSON.stringify(Object.assign({ data }, pageEditor.getPayload()))
    })
    currentPage.data = data
    toast('页面已保存')
    await loadPages()
  } catch (e) {
    toast(e.message, true)
  } finally {
    btn.disabled = false
  }
}

/* ------------------------------ 媒体素材管理（图片 / 视频） ------------------------------ */

let mediaItems = []
let mediaTypeFilter = 'all' // all | image | video
let mediaFilter = 'all' // all | used | unused
let mediaSearch = ''
let activeMedia = null
let editBase = null
let editState = null
let editSaving = false

const CANVAS_EDITABLE = /\.(png|jpe?g|webp)$/i
const IMAGE_FILE_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i
const VIDEO_FILE_RE = /\.(mp4|webm|ogv|ogg|m4v|mov)$/i

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(2) + ' MB'
}

function formatTime(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return ''
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function uploadFile(file) {
  const dataUrl = await readFile(file)
  return api('/api/upload', {
    method: 'POST',
    body: JSON.stringify({ name: file.name, data: dataUrl })
  })
}

function videoHtml(url) {
  return `<video controls preload="metadata" playsinline src="${url}"></video>`
}

async function uploadVideoFile(file) {
  if (file.size > 50 * 1024 * 1024) throw new Error('视频文件过大（最大 50 MB）')
  const dataUrl = await readFile(file)
  return api('/api/upload-video', {
    method: 'POST',
    body: JSON.stringify({ name: file.name, data: dataUrl })
  })
}

async function insertVideo(file, editor) {
  toast('视频上传中…')
  const res = await uploadVideoFile(file)
  const html = videoHtml(res.url)
  editor.insertImage(html, html)
  toast('视频已上传')
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text)
    toast(okMsg + '：' + text)
  } catch (e) {
    prompt('复制下面的内容：', text)
  }
}

function mediaTypeLabel(item) {
  return item.type === 'video' ? '视频' : '图片'
}

function mediaPathOf(item) {
  return (item.type === 'video' ? '/videos/' : '/images/') + item.path
}

function markdownForMedia(item) {
  if (item.type === 'video') return videoHtml(item.url)
  return `![${item.name}](${item.url})`
}

function mediaBadge(item) {
  const badge = document.createElement('span')
  badge.className = 'i-status ' + (item.refCount ? 'used' : 'unused')
  badge.textContent = item.refCount ? `引用 ${item.refCount}` : '未引用'
  return badge
}

function mediaTypeBadge(item) {
  const badge = document.createElement('span')
  badge.className = 'i-type'
  badge.textContent = mediaTypeLabel(item)
  return badge
}

function typeScopedMedia() {
  return mediaItems.filter((item) => mediaTypeFilter === 'all' || item.type === mediaTypeFilter)
}

async function loadMedia() {
  try {
    const data = await api('/api/media')
    mediaItems = data.media || []
    renderMedia()
  } catch (e) {
    toast(e.message, true)
  }
}

function renderMedia() {
  const all = mediaItems
  const imageCount = all.filter((i) => i.type === 'image').length
  const videoCount = all.filter((i) => i.type === 'video').length
  const scoped = typeScopedMedia()
  const used = scoped.filter((i) => i.refCount > 0).length
  const unused = scoped.length - used

  $('#media-count-type-all').textContent = all.length
  $('#media-count-image').textContent = imageCount
  $('#media-count-video').textContent = videoCount
  $('#media-count-all').textContent = scoped.length
  $('#media-count-used').textContent = used
  $('#media-count-unused').textContent = unused

  const totalSize = scoped.reduce((s, i) => s + i.size, 0)
  $('#media-summary').textContent = all.length
    ? `共 ${all.length} 个素材（图片 ${imageCount} · 视频 ${videoCount}）· 当前范围 ${scoped.length} 个 / ${formatBytes(totalSize)} · 已引用 ${used} · 未引用 ${unused}`
    : '还没有素材，点击右上角上传图片或视频。'
  $('#btn-clean-unused').classList.toggle('hidden', !(mediaFilter === 'unused' && unused > 0))
  $$('.media-type-filter .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mediaType === mediaTypeFilter))
  $$('.media-filter .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mediaFilter === mediaFilter))

  const q = mediaSearch.trim().toLowerCase()
  const list = scoped.filter((item) => {
    if (mediaFilter === 'used' && !item.refCount) return false
    if (mediaFilter === 'unused' && item.refCount) return false
    if (q && !item.path.toLowerCase().includes(q) && !item.name.toLowerCase().includes(q)) return false
    return true
  })

  const grid = $('#image-grid')
  grid.innerHTML = ''
  if (!list.length) {
    let emptyText = '没有符合条件的素材'
    if (!all.length) emptyText = '还没有素材，点击右上角上传'
    else if (mediaTypeFilter === 'video' && !videoCount) emptyText = '还没有视频素材，可在文章编辑器点击「插入视频」或在上方上传'
    else if (mediaTypeFilter === 'image' && !imageCount) emptyText = '还没有图片素材，可在文章编辑器点击「插入图片」或在上方上传'
    grid.innerHTML = `<div class="empty">${emptyText}</div>`
    return
  }

  list.forEach((item) => {
    const isVideo = item.type === 'video'
    const card = document.createElement('div')
    card.className = 'image-card' + (isVideo ? ' video-card' : '') + (item.refCount ? '' : ' unused')

    const thumb = document.createElement('div')
    thumb.className = 'i-thumb' + (isVideo ? ' video-thumb' : '')
    thumb.title = '点击预览 / 管理'
    if (isVideo) {
      const ph = document.createElement('div')
      ph.className = 'i-video-ph'
      const play = document.createElement('span')
      play.className = 'i-play'
      play.textContent = '▶'
      const ext = document.createElement('span')
      ext.className = 'i-ext'
      ext.textContent = (item.name.split('.').pop() || 'video').toUpperCase()
      ph.appendChild(play)
      ph.appendChild(ext)
      thumb.appendChild(ph)
    } else {
      const el = document.createElement('img')
      el.src = item.url
      el.alt = item.name
      el.loading = 'lazy'
      thumb.appendChild(el)
    }
    thumb.appendChild(mediaBadge(item))
    thumb.appendChild(mediaTypeBadge(item))
    thumb.addEventListener('click', () => openMediaModal(item))

    const meta = document.createElement('div')
    meta.className = 'i-meta'
    const name = document.createElement('span')
    name.className = 'i-name'
    name.textContent = item.path
    name.title = mediaPathOf(item)
    const size = document.createElement('span')
    size.className = 'i-size'
    size.textContent = formatBytes(item.size)
    const edit = document.createElement('button')
    edit.className = 'icon-btn edit'
    edit.textContent = isVideo ? '管理' : '编辑'
    edit.title = '预览 / 重命名 / 删除'
    edit.addEventListener('click', (ev) => {
      ev.stopPropagation()
      openMediaModal(item)
    })
    const del = document.createElement('button')
    del.className = 'icon-btn'
    del.textContent = '删除'
    del.addEventListener('click', async (ev) => {
      ev.stopPropagation()
      const ok = await deleteMediaItem(item)
      if (ok) loadMedia()
    })

    meta.appendChild(name)
    meta.appendChild(size)
    meta.appendChild(edit)
    meta.appendChild(del)
    card.appendChild(thumb)
    card.appendChild(meta)
    grid.appendChild(card)
  })
}

async function deleteMediaItem(item) {
  const label = mediaTypeLabel(item)
  const refs = item.refs || []
  let message = `删除${label} ${item.path}？\n文件会移到 .trash/ 回收站。`
  if (refs.length) {
    const list = refs.map((r) => `  · ${r.title}（${r.file}）`).join('\n')
    message = `${label}仍被 ${refs.length} 个文档引用：\n${list}\n\n删除后这些文章里的${label}会失效，仍要删除吗？`
  }
  if (!confirm(message)) return false
  try {
    await api(item.type === 'video' ? '/api/videos/delete' : '/api/images/delete', {
      method: 'POST',
      body: JSON.stringify({ path: item.path, force: refs.length > 0 })
    })
    toast('已删除：' + item.name)
    return true
  } catch (e) {
    toast(e.message, true)
    return false
  }
}

/* ------------------------------ 素材预览弹窗 ------------------------------ */

function isCanvasEditable(item) {
  return !!item && item.type === 'image' && CANVAS_EDITABLE.test(item.path)
}

function resetEditState() {
  editState = { rotation: 0, flipH: false, flipV: false, scale: 1 }
}

function loadEditImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片加载失败'))
    image.src = url
  })
}

function drawEditCanvas() {
  if (!editBase || !editState) return { width: 0, height: 0 }
  const canvas = $('#im-canvas')
  const sw = editBase.naturalWidth
  const sh = editBase.naturalHeight
  const rot = ((editState.rotation % 360) + 360) % 360
  const rotated = rot % 180 !== 0
  const baseW = rotated ? sh : sw
  const baseH = rotated ? sw : sh
  const w = Math.max(1, Math.round(baseW * editState.scale))
  const h = Math.max(1, Math.round(baseH * editState.scale))
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, w, h)
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.rotate((rot * Math.PI) / 180)
  ctx.scale(editState.flipH ? -1 : 1, editState.flipV ? -1 : 1)
  const dw = sw * editState.scale
  const dh = sh * editState.scale
  ctx.drawImage(editBase, -dw / 2, -dh / 2, dw, dh)
  ctx.restore()
  return { width: w, height: h }
}

function isEditDirty() {
  return !!editState && (
    editState.rotation % 360 !== 0 ||
    editState.flipH ||
    editState.flipV ||
    Math.abs(editState.scale - 1) > 1e-4
  )
}

function updateEditButtons() {
  const editable = isCanvasEditable(activeMedia) && !!editBase
  ;['#im-rotate-left', '#im-rotate-right', '#im-flip-h', '#im-flip-v'].forEach((sel) => {
    $(sel).disabled = !editable
  })
  $('#im-resize').disabled = !editable
  const dirty = isEditDirty()
  $('#im-apply-btn').disabled = !editable || !dirty || editSaving
  $('#im-reset-btn').disabled = !editable || !dirty || editSaving
  $('#im-edit-hint').textContent = activeMedia && activeMedia.type === 'image' && !isCanvasEditable(activeMedia)
    ? 'GIF / SVG 等格式不支持在线旋转缩放，可使用「替换为新图片」。'
    : ''
}

function refreshEditPreview() {
  if (!editBase || !editState) return
  const dims = drawEditCanvas()
  if (document.activeElement !== $('#im-resize')) $('#im-resize').value = dims.width
  updateEditButtons()
}

function stopModalVideo() {
  const video = $('#im-video')
  if (!video) return
  video.onloadedmetadata = null
  video.onerror = null
  try { video.pause() } catch (e) {}
  video.removeAttribute('src')
  video.load()
  video.classList.add('hidden')
}

function closeMediaModal() {
  $('#image-modal').classList.add('hidden')
  document.body.classList.remove('modal-open')
  activeMedia = null
  editBase = null
  editState = null
  stopModalVideo()
}

function infoRow(label, value) {
  const row = document.createElement('div')
  row.className = 'im-info-row'
  const key = document.createElement('span')
  key.textContent = label
  const val = document.createElement('em')
  val.textContent = value
  val.title = value
  row.appendChild(key)
  row.appendChild(val)
  return row
}

async function openMediaModal(item) {
  activeMedia = item
  editBase = null
  resetEditState()
  editSaving = false
  stopModalVideo()
  $('#image-modal').classList.remove('hidden')
  document.body.classList.add('modal-open')

  const isVideo = item.type === 'video'
  const label = mediaTypeLabel(item)
  $('#im-name').textContent = item.name
  $('#im-name').title = mediaPathOf(item)
  const badge = $('#im-badge')
  badge.textContent = `${label} · ${item.refCount ? `引用 ${item.refCount}` : '未引用'}`
  badge.className = 'badge ' + (item.refCount ? 'used' : 'unused')

  const info = $('#im-info')
  info.innerHTML = ''
  info.appendChild(infoRow('路径', mediaPathOf(item)))
  info.appendChild(infoRow('类型', isVideo ? '视频素材' : '图片素材'))
  info.appendChild(infoRow('大小', formatBytes(item.size)))
  info.appendChild(infoRow('修改时间', formatTime(item.mtime)))
  const metaRow = infoRow(isVideo ? '时长' : '尺寸', '读取中…')
  metaRow.id = 'im-dims-row'
  info.appendChild(metaRow)

  const refList = $('#im-refs')
  refList.innerHTML = ''
  if (!item.refs.length) {
    const li = document.createElement('li')
    li.className = 'im-ref-empty'
    li.textContent = '没有被任何文章、草稿或页面引用，可安全清理'
    refList.appendChild(li)
  } else {
    item.refs.forEach((r) => {
      const li = document.createElement('li')
      li.className = 'im-ref-item'
      const main = document.createElement('div')
      main.className = 'im-ref-main'
      const title = document.createElement('strong')
      title.textContent = r.title
      const file = document.createElement('span')
      file.textContent = r.file
      main.appendChild(title)
      main.appendChild(file)
      const open = document.createElement('button')
      open.className = 'btn small'
      open.type = 'button'
      open.textContent = '打开'
      open.addEventListener('click', () => openReferencedDoc(r))
      li.appendChild(main)
      li.appendChild(open)
      refList.appendChild(li)
    })
  }

  $('#im-rename').value = item.name
  $('#im-edit-section').classList.toggle('hidden', isVideo)
  $('#im-copy-md').textContent = isVideo ? '复制 HTML' : '复制 Markdown'
  $('#im-delete-btn').textContent = isVideo ? '删除视频' : '删除图片'
  $('#im-loading').textContent = isVideo ? '加载视频中…' : '加载中…'
  $('#im-loading').classList.remove('hidden')
  $('#im-canvas').classList.add('hidden')
  $('#im-video').classList.add('hidden')
  updateEditButtons()

  if (isVideo) {
    const video = $('#im-video')
    video.onloadedmetadata = () => {
      if (activeMedia !== item) return
      $('#im-loading').classList.add('hidden')
      video.classList.remove('hidden')
      const val = metaRow.querySelector('em')
      const dur = formatDuration(video.duration)
      const dims = video.videoWidth ? ` · ${video.videoWidth} × ${video.videoHeight}` : ''
      val.textContent = (dur || '—') + dims
      val.title = val.textContent
    }
    video.onerror = () => {
      if (activeMedia !== item) return
      $('#im-loading').textContent = '视频加载失败'
    }
    video.src = item.url + '?v=' + Date.now()
    video.load()
    return
  }

  try {
    const loaded = await loadEditImage(item.url + '?v=' + Date.now())
    if (activeMedia !== item) return
    editBase = loaded
    resetEditState()
    $('#im-loading').classList.add('hidden')
    $('#im-canvas').classList.remove('hidden')
    const val = metaRow.querySelector('em')
    val.textContent = `${loaded.naturalWidth} × ${loaded.naturalHeight} px`
    val.title = val.textContent
    const dims = drawEditCanvas()
    $('#im-resize').value = dims.width
    updateEditButtons()
  } catch (e) {
    if (activeMedia !== item) return
    $('#im-loading').textContent = '图片加载失败'
  }
}

async function openReferencedDoc(ref) {
  closeMediaModal()
  if (ref.kind === 'page') {
    const tabBtn = $$('.tab').find((b) => b.dataset.tab === 'pages')
    if (tabBtn) tabBtn.click()
    const name = ref.file.split('/')[0]
    try { await selectPage(name) } catch (e) { toast(e.message, true) }
    return
  }
  const tabBtn = $$('.tab').find((b) => b.dataset.tab === 'posts')
  if (tabBtn) tabBtn.click()
  if (kind !== ref.kind) await switchKind(ref.kind)
  await loadItems()
  try { await selectItem(ref.file.split('/').pop()) } catch (e) { toast(e.message, true) }
}

$$('[data-close-modal]').forEach((el) => el.addEventListener('click', closeMediaModal))

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#image-modal').classList.contains('hidden')) closeMediaModal()
})

$('#im-rotate-left').addEventListener('click', () => {
  if (!editBase) return
  editState.rotation = (editState.rotation + 270) % 360
  refreshEditPreview()
})

$('#im-rotate-right').addEventListener('click', () => {
  if (!editBase) return
  editState.rotation = (editState.rotation + 90) % 360
  refreshEditPreview()
})

$('#im-flip-h').addEventListener('click', () => {
  if (!editBase) return
  editState.flipH = !editState.flipH
  refreshEditPreview()
})

$('#im-flip-v').addEventListener('click', () => {
  if (!editBase) return
  editState.flipV = !editState.flipV
  refreshEditPreview()
})

$('#im-resize').addEventListener('change', () => {
  if (!editBase) return
  const val = Math.round(Number($('#im-resize').value))
  const rotated = editState.rotation % 180 !== 0
  const baseW = rotated ? editBase.naturalHeight : editBase.naturalWidth
  if (!Number.isFinite(val) || val < 1) {
    $('#im-resize').value = Math.max(1, Math.round(baseW * editState.scale))
    return
  }
  editState.scale = val / baseW
  refreshEditPreview()
})

$('#im-reset-btn').addEventListener('click', () => {
  if (!editBase) return
  resetEditState()
  refreshEditPreview()
})

$('#im-apply-btn').addEventListener('click', async () => {
  if (!activeMedia || activeMedia.type !== 'image' || !editBase || editSaving) return
  const img = activeMedia
  const ext = (img.path.split('.').pop() || '').toLowerCase()
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
  const data = $('#im-canvas').toDataURL(mime, 0.92)
  editSaving = true
  updateEditButtons()
  try {
    await api('/api/images/content', { method: 'PUT', body: JSON.stringify({ path: img.path, data }) })
    toast('图片修改已保存')
    editSaving = false
    await loadMedia()
    const updated = mediaItems.find((i) => i.type === 'image' && i.path === img.path)
    if (updated) openMediaModal(updated)
  } catch (e) {
    editSaving = false
    toast(e.message, true)
    updateEditButtons()
  }
})

$('#im-replace-btn').addEventListener('click', () => {
  if (activeMedia && activeMedia.type === 'image') $('#im-replace-input').click()
})

$('#im-replace-input').addEventListener('change', async (e) => {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file || !activeMedia || activeMedia.type !== 'image') return
  const img = activeMedia
  try {
    let data
    if (CANVAS_EDITABLE.test(img.path)) {
      // 转成与原图一致的格式，避免扩展名和实际内容不符
      const fileUrl = URL.createObjectURL(file)
      const source = await loadEditImage(fileUrl)
      URL.revokeObjectURL(fileUrl)
      const canvas = document.createElement('canvas')
      canvas.width = source.naturalWidth
      canvas.height = source.naturalHeight
      canvas.getContext('2d').drawImage(source, 0, 0)
      const ext = (img.path.split('.').pop() || '').toLowerCase()
      const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
      data = canvas.toDataURL(mime, 0.92)
    } else {
      data = await readFile(file)
    }
    if (!confirm(`用所选图片覆盖 ${img.path}？`)) return
    await api('/api/images/content', { method: 'PUT', body: JSON.stringify({ path: img.path, data }) })
    toast('图片已替换')
    await loadMedia()
    const updated = mediaItems.find((i) => i.type === 'image' && i.path === img.path)
    if (updated) openMediaModal(updated)
  } catch (err) {
    toast(err.message || '替换失败', true)
  }
})

$('#im-rename-btn').addEventListener('click', async () => {
  if (!activeMedia) return
  const item = activeMedia
  const label = mediaTypeLabel(item)
  const newName = $('#im-rename').value.trim()
  if (!newName || newName === item.name) return
  const extRe = item.type === 'video' ? VIDEO_FILE_RE : IMAGE_FILE_RE
  if (/[\\/:*?"<>|]/.test(newName) || newName.startsWith('.') || !extRe.test(newName)) {
    return toast(`新文件名不合法，且必须是${label}格式`, true)
  }
  if (item.refCount) {
    const names = item.refs.map((r) => r.title).join('、')
    if (!confirm(`此${label}被 ${item.refCount} 个文档引用（${names}），重命名会同步更新这些引用，继续？`)) return
  }
  try {
    const res = await api(item.type === 'video' ? '/api/videos/rename' : '/api/images/rename', {
      method: 'POST',
      body: JSON.stringify({ path: item.path, newName, updateReferences: true })
    })
    const note = res.updatedFiles && res.updatedFiles.length
      ? `，已更新 ${res.updatedFiles.length} 个文档引用`
      : ''
    toast('已重命名' + note)
    await loadMedia()
    const updated = mediaItems.find((i) => i.type === item.type && i.path === res.path)
    if (updated) openMediaModal(updated)
    else closeMediaModal()
  } catch (e) {
    toast(e.message, true)
  }
})

$('#im-delete-btn').addEventListener('click', async () => {
  if (!activeMedia) return
  const ok = await deleteMediaItem(activeMedia)
  if (ok) {
    closeMediaModal()
    await loadMedia()
  }
})

$('#im-copy-md').addEventListener('click', () => {
  if (!activeMedia) return
  copyText(markdownForMedia(activeMedia), activeMedia.type === 'video' ? '已复制 HTML' : '已复制 Markdown')
})

$('#im-copy-url').addEventListener('click', () => {
  if (activeMedia) copyText(mediaPathOf(activeMedia), '已复制路径')
})

$('#btn-clean-unused').addEventListener('click', async () => {
  const unused = typeScopedMedia().filter((i) => i.refCount === 0)
  if (!unused.length) return
  const names = unused.map((i) => `· [${mediaTypeLabel(i)}] ${i.path}`).join('\n')
  if (!confirm(`将以下 ${unused.length} 个未被任何文章引用的素材移到 .trash/ 回收站？\n\n${names}`)) return
  let ok = 0
  let fail = 0
  for (const item of unused) {
    try {
      await api(item.type === 'video' ? '/api/videos/delete' : '/api/images/delete', {
        method: 'POST',
        body: JSON.stringify({ path: item.path })
      })
      ok++
    } catch (e) {
      fail++
      console.error('[清理未引用素材]', item.path, e)
    }
  }
  toast(`已清理 ${ok} 个未引用素材` + (fail ? `，${fail} 个失败` : ''), fail > 0)
  await loadMedia()
})

$$('#media-type-filter .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    mediaTypeFilter = btn.dataset.mediaType
    renderMedia()
  })
})

$$('.media-filter .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    mediaFilter = btn.dataset.mediaFilter
    renderMedia()
  })
})

$('#media-search').addEventListener('input', (e) => {
  mediaSearch = e.target.value
  renderMedia()
})

/* -------------------------------- 设置 -------------------------------- */

async function loadSettings() {
  try {
    settingsCache = await api('/api/settings')
    $('#settings-text').value = settingsCache[$('#settings-target').value] || ''
  } catch (e) {
    toast(e.message, true)
  }
}

async function saveSettings() {
  const target = $('#settings-target').value
  const content = $('#settings-text').value
  try {
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ target, content })
    })
    settingsCache[target] = content
    toast('配置已保存，记得重新生成')
  } catch (e) {
    toast(e.message, true)
  }
}

/* -------------------------------- 构建 -------------------------------- */

async function buildSite() {
  if (building) return
  building = true
  const btn = $('#btn-build')
  const log = $('#build-log')
  btn.disabled = true
  btn.textContent = '生成中…'
  log.textContent = '正在生成，请稍候…\n'

  try {
    const data = await api('/api/build', { method: 'POST' })
    log.textContent = data.output + `\n✓ 完成，用时 ${(data.ms / 1000).toFixed(1)} 秒`
    toast('生成完成')
  } catch (e) {
    log.textContent = (e.message || '构建失败')
    toast('构建失败', true)
  } finally {
    building = false
    btn.disabled = false
    btn.textContent = '开始生成'
    updateStatus()
  }
}

/* -------------------------------- 状态 -------------------------------- */

async function updateStatus() {
  try {
    const data = await api('/api/status')
    const built = data.lastBuild
      ? `上次构建 ${data.lastBuild.ok ? '成功' : '失败'}`
      : '尚未构建'
    $('#status').textContent = `Hexo ${data.hexo} · ${data.posts} 篇 · ${data.drafts} 篇草稿 · ${built}`
  } catch (e) {
    $('#status').textContent = '无法连接后台服务'
    $('#status').style.color = '#d93a3a'
  }
}

/* -------------------------------- 明暗主题 -------------------------------- */

function syncThemeButton() {
  const dark = document.documentElement.classList.contains('dark')
  const btn = $('#theme-toggle')
  btn.textContent = dark ? '☀' : '☾'
  btn.title = dark ? '切换到亮色' : '切换到暗色'
}

$('#theme-toggle').addEventListener('click', () => {
  document.documentElement.classList.toggle('dark')
  const dark = document.documentElement.classList.contains('dark')
  try { localStorage.setItem('admin-theme', dark ? 'dark' : 'light') } catch (e) {}
  syncThemeButton()
})

syncThemeButton()

/* -------------------------------- 事件绑定 -------------------------------- */

$('#search').addEventListener('input', renderList)
$('#kind-post').addEventListener('click', () => switchKind('post'))
$('#kind-draft').addEventListener('click', () => switchKind('draft'))
$('#btn-new').addEventListener('click', newItem)
$('#btn-import').addEventListener('click', importMarkdown)
$('#btn-save').addEventListener('click', saveItem)
$('#btn-delete').addEventListener('click', deleteItem)
$('#btn-publish').addEventListener('click', publishDraft)
$('#btn-upload').addEventListener('click', () => $('#file-input').click())
$('#btn-upload-video').addEventListener('click', () => $('#video-input').click())
$('#btn-save-settings').addEventListener('click', saveSettings)
$('#btn-build').addEventListener('click', buildSite)
$('#btn-page-save').addEventListener('click', savePage)
$('#btn-upload-media').addEventListener('click', () => $('#file-input-media').click())
$('#f-date').addEventListener('input', updateScheduleHint)

$('#settings-target').addEventListener('change', () => {
  $('#settings-text').value = settingsCache[$('#settings-target').value] || ''
})

$('#file-input').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || [])
  e.target.value = ''
  if (!files.length) return
  await insertImageFiles(files, postEditor)
})

$('#video-input').addEventListener('change', async (e) => {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    await insertVideo(file, postEditor)
  } catch (err) {
    toast(err.message, true)
  }
})

$('#file-input-media').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files)
  e.target.value = ''
  if (!files.length) return
  let okImages = 0
  let okVideos = 0
  const errors = []
  for (const file of files) {
    try {
      if (/^video\//i.test(file.type) || VIDEO_FILE_RE.test(file.name)) {
        await uploadVideoFile(file)
        okVideos++
      } else if (/^image\//i.test(file.type) || IMAGE_FILE_RE.test(file.name)) {
        await uploadFile(file)
        okImages++
      } else {
        throw new Error('只支持图片或视频文件')
      }
    } catch (err) {
      errors.push(`${file.name}：${err.message}`)
      console.error('[上传素材]', file.name, err)
    }
  }
  const done = []
  if (okImages) done.push(`${okImages} 张图片`)
  if (okVideos) done.push(`${okVideos} 个视频`)
  if (errors.length) {
    toast(`上传完成（${done.join('、') || '0 个素材'}），失败 ${errors.length} 个：${errors[0]}`, true)
  } else {
    toast(`已上传 ${done.join('、') || '0 个素材'}`)
  }
  loadMedia()
})

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    if ($('#tab-posts').classList.contains('active')) saveItem()
    else if ($('#tab-pages').classList.contains('active')) savePage()
    else if ($('#tab-settings').classList.contains('active')) saveSettings()
  }
})

/* -------------------------------- 启动 -------------------------------- */

loadItems().catch((e) => toast(e.message, true))
updateStatus()
setInterval(updateStatus, 30000)
