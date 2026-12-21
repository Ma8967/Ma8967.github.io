'use strict'

/**
 * 文章批量加解密工具
 *
 * 用法：
 *   node tools/encrypt-articles.js status    查看 source/_posts 与 source/_drafts 的加密状态
 *   node tools/encrypt-articles.js encrypt   加密所有尚未加密的文章与草稿
 *   node tools/encrypt-articles.js decrypt   解密所有文章与草稿（会让仓库回到明文，谨慎使用）
 *   node tools/encrypt-articles.js keygen    生成 .blog-key（已存在时不覆盖）
 *   node tools/encrypt-articles.js show-key  显示当前生效的密钥（谨慎使用）
 */

const fs = require('fs')
const path = require('path')
const crypto = require('../lib/article-crypto')

const ROOT = crypto.ROOT
const DIRS = [path.join(ROOT, 'source', '_posts'), path.join(ROOT, 'source', '_drafts')]

function listMarkdown(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith('.md') && !name.startsWith('.'))
    .map((name) => path.join(dir, name))
}

function allFiles() {
  return DIRS.flatMap(listMarkdown)
}

function rel(file) {
  return path.relative(ROOT, file).split(path.sep).join('/')
}

function inspect(file) {
  const raw = fs.readFileSync(file, 'utf8')
  let encrypted = false
  let marked = false
  try {
    const { fm, body } = crypto.splitMarkdownRaw(raw)
    encrypted = crypto.isEncryptedBody(body)
    marked = /^encrypted\s*:\s*true\s*$/im.test(fm)
  } catch (e) {
    /* 没有 front-matter 的文件按明文处理 */
  }
  return { encrypted, marked }
}

function cmdStatus() {
  const files = allFiles()
  let enc = 0
  let plain = 0
  for (const file of files) {
    const state = inspect(file)
    if (state.encrypted) enc++
    else plain++
    const label = state.encrypted ? '加密' : '明文'
    const warn = state.marked && !state.encrypted ? '  [警告：front-matter 标记了 encrypted 但正文不是密文]' : ''
    console.log(`${label}  ${rel(file)}${warn}`)
  }
  console.log(`\n共 ${files.length} 个文件：加密 ${enc}，明文 ${plain}`)
}

function cmdEncrypt() {
  const key = crypto.loadKey()
  const files = allFiles()
  let changed = 0
  let skipped = 0
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8')
    if (inspect(file).encrypted) {
      skipped++
      continue
    }
    const next = crypto.encryptMarkdownFileContent(raw, key)
    fs.writeFileSync(file, next, 'utf8')
    changed++
    console.log('已加密  ' + rel(file))
  }
  console.log(`\n完成：新加密 ${changed} 个，跳过已加密 ${skipped} 个`)
}

function cmdDecrypt() {
  const key = crypto.loadKey()
  const files = allFiles()
  let changed = 0
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8')
    if (!inspect(file).encrypted) continue
    const next = crypto.decryptMarkdownFileContent(raw, key)
    fs.writeFileSync(file, next, 'utf8')
    changed++
    console.log('已解密  ' + rel(file))
  }
  console.log(`\n完成：解密 ${changed} 个文件（内容已恢复为明文）`)
}

function cmdKeygen() {
  const target = crypto.KEY_FILE
  if (fs.existsSync(target) && !process.argv.includes('--force')) {
    console.log('密钥文件已存在：' + target + '（如需重新生成请追加 --force，注意旧文章将无法解密）')
    return
  }
  const key = crypto.generateKey()
  fs.writeFileSync(target, key + '\n', { encoding: 'utf8', mode: 0o600 })
  console.log('已生成密钥：' + target)
  console.log('请妥善备份该文件，并将同样内容配置为 GitHub Actions Secret：BLOG_KEY')
}

function cmdShowKey() {
  const key = crypto.loadKey()
  console.log(key.toString('base64'))
}

const command = process.argv[2] || 'status'
try {
  if (command === 'status') cmdStatus()
  else if (command === 'encrypt') cmdEncrypt()
  else if (command === 'decrypt') cmdDecrypt()
  else if (command === 'keygen') cmdKeygen()
  else if (command === 'show-key') cmdShowKey()
  else {
    console.error('未知命令：' + command)
    console.error('可用命令：status | encrypt | decrypt | keygen | show-key')
    process.exitCode = 1
  }
} catch (e) {
  console.error('错误：' + e.message)
  process.exitCode = 1
}
