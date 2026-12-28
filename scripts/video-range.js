'use strict'

/**
 * 为本地 `hexo server` 的 /videos/ 静态视频提供 HTTP Range（206）支持。
 *
 * Hexo 默认通过内存路由输出 source/ 下的静态资源，不支持 Range 请求；
 * 本地预览时浏览器对 MP4（尤其是 moov 在文件末尾的大视频）容易卡在加载/拖动。
 * 这里在 server_middleware 最前面直接以文件流响应 /videos/，支持 Range。
 * 仅影响本地 `hexo server` 预览，不影响 `hexo generate` 与 GitHub Pages。
 */
const fs = require('fs')
const path = require('path')

const VIDEO_DIR = path.resolve(hexo.source_dir, 'videos')
const MIME = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg'
}

function safeVideoPath(urlPath) {
  const prefix = '/videos/'
  if (!urlPath.startsWith(prefix)) return null
  let rel
  try {
    rel = decodeURIComponent(urlPath.slice(prefix.length))
  } catch (e) {
    return null
  }
  if (!rel || rel.includes('\0')) return null
  const full = path.resolve(VIDEO_DIR, rel)
  if (full !== VIDEO_DIR && !full.startsWith(VIDEO_DIR + path.sep)) return null
  if (!Object.prototype.hasOwnProperty.call(MIME, path.extname(full).toLowerCase())) return null
  return full
}

hexo.extend.filter.register('server_middleware', function (app) {
  app.use(function videoRangeMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    const pathname = String(req.url || '').split('?')[0]
    if (!pathname.startsWith('/videos/')) return next()
    const file = safeVideoPath(pathname)
    if (!file) return next()

    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return next()
      const type = MIME[path.extname(file).toLowerCase()]
      const total = stat.size
      const range = req.headers.range
      res.setHeader('Content-Type', type)
      res.setHeader('Accept-Ranges', 'bytes')
      res.setHeader('Cache-Control', 'no-cache')

      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim())
        if (!m) {
          res.statusCode = 416
          res.setHeader('Content-Range', `bytes */${total}`)
          return res.end()
        }
        let start
        let end
        if (m[1] === '' && m[2] !== '') {
          const suffix = parseInt(m[2], 10)
          if (!Number.isFinite(suffix) || suffix <= 0) {
            res.statusCode = 416
            res.setHeader('Content-Range', `bytes */${total}`)
            return res.end()
          }
          start = Math.max(0, total - suffix)
          end = total - 1
        } else {
          start = m[1] === '' ? 0 : parseInt(m[1], 10)
          end = m[2] === '' ? total - 1 : parseInt(m[2], 10)
          if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
            res.statusCode = 416
            res.setHeader('Content-Range', `bytes */${total}`)
            return res.end()
          }
          if (end >= total) end = total - 1
        }
        res.statusCode = 206
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`)
        res.setHeader('Content-Length', end - start + 1)
        if (req.method === 'HEAD') return res.end()
        const stream = fs.createReadStream(file, { start, end })
        stream.on('error', () => { try { res.destroy() } catch (e) { /* ignore */ } })
        stream.pipe(res)
        return
      }

      res.statusCode = 200
      res.setHeader('Content-Length', total)
      if (req.method === 'HEAD') return res.end()
      const stream = fs.createReadStream(file)
      stream.on('error', () => { try { res.destroy() } catch (e) { /* ignore */ } })
      stream.pipe(res)
    })
  })
}, 1)
