import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeWorkspace } from '../scripts/move-session.mjs'

test('workspace directory names match what DSH actually created on disk', () => {
  // 这四条是 ~/.dsh/sessions 下真实存在的目录名（2026-12-01 核对）。
  // 规则：盘符与分隔符变 `-`；一整段非 ASCII 变成 `~HEX~HEX`
  // （开头的 `~` 只出现一次，中间不重复），整体用 `--` 包裹。
  assert.equal(encodeWorkspace('C:\\work\\DeepSeekHarness'), '--C-work-DeepSeekHarness--')
  assert.equal(
    encodeWorkspace('C:\\A\\work\\优质项目\\dsh-persona-kit'),
    '--C-A-work-~4F18~8D28~9879~76EE-dsh-persona-kit--',
  )
  assert.equal(
    encodeWorkspace('C:\\A\\work\\优质项目\\打印机修复'),
    '--C-A-work-~4F18~8D28~9879~76EE-~6253~5370~673A~4FEE~590D--',
  )
  assert.equal(encodeWorkspace('C:\\A\\work\\思博教育'), '--C-A-work-~601D~535A~6559~80B2--')
})

test('trailing separators do not change the name', () => {
  assert.equal(
    encodeWorkspace('C:\\A\\work\\思博教育\\'),
    encodeWorkspace('C:\\A\\work\\思博教育'),
  )
})
