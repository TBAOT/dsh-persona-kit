import assert from 'node:assert/strict'
import test from 'node:test'
import { applyOperations, looksLikeVersionNote } from '../lib/store.js'

test('a version note is redirected to the topic library instead of entering the resident tier', () => {
  const result = applyOperations([], [{ action: 'add', content: '插件现为 0.42.0（2026-11-30）。' }], 5000, {
    entryMaxChars: 120,
  })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(result.entries, [], '版本号不该进常驻')
  assert.equal(result.redirects.length, 1)
  assert.equal(result.redirects[0].reason, 'version-note')
  assert.equal(result.redirects[0].slugHint, '版本记录', '版本号类内容统一收进一篇，避免 autoSlug 切出垃圾 slug')
  assert.match(result.redirects[0].content, /0\.42\.0/, '原文要完整交给调用方写主题')
})

test('an over-long add is redirected too, and a normal one is unaffected', () => {
  const long = applyOperations([], [{ action: 'add', content: '长'.repeat(200) }], 5000, { entryMaxChars: 120 })
  assert.equal(long.entries.length, 0)
  assert.equal(long.redirects[0].reason, 'entry-too-long')

  const fine = applyOperations([], [{ action: 'add', content: '发布窗口：周四 18:00 之后不发版。' }], 5000, {
    entryMaxChars: 120,
  })
  assert.equal(fine.entries.length, 1, '正常条目照常进入常驻')
  assert.equal(fine.redirects.length, 0)
})

test('the version detector only matches explicit version shapes', () => {
  assert.equal(looksLikeVersionNote('插件现为 0.42.0'), true)
  assert.equal(looksLikeVersionNote('从 v0.34 起默认拒绝'), true)
  assert.equal(looksLikeVersionNote('等了 1.5 小时'), false, '小数不是版本号')
  assert.equal(looksLikeVersionNote('0.34 起默认拒绝'), false, '两位小数不当版本号，避免误杀判据')
  assert.equal(looksLikeVersionNote('周四 18:00 之后不发版'), false)
})
