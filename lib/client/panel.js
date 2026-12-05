window.__ModuleLoader__.load({
  id: 'dsh-persona-kit',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React

    /**
     * UI language.
     *
     * The panel is written in Chinese; English is a dictionary applied at render time.
     * Keeping the source Chinese has one advantage: a coverage test can extract every
     * Chinese literal from this file and fail when one has no English entry, so a new
     * string cannot quietly ship untranslated.
     */
    const EN = {
      角色: 'Personas',
      未命名角色: 'Untitled persona',
      '每个角色一份记忆，按工作区自动认领。': 'One memory per persona, claimed by workspace.',
      角色记忆: 'Memory',
      用户画像: 'Profile',
      复盘记录: 'Review log',
      技能: 'Skills',
      工作区: 'Workspaces',
      改名: 'Rename',
      删除: 'Delete',
      新建: 'New',
      角色名: 'Persona name',
      '工作区绝对路径，例如 C:\\A\\work\\proj\\packages\\ui': 'Absolute path, e.g. C:\\A\\work\\proj\\packages\\ui',
      撤销: 'Undo',
      保存: 'Save',
      已保存: 'Saved',
      未保存: 'Unsaved',
      字符: 'chars',
      剩余: 'left',
      '读取中…': 'Loading…',
      '还没有角色。在左侧输入名字新建一个。': 'No personas yet. Type a name on the left to create one.',
      '还没有复盘记录。聊一轮就会产生。': 'No review records yet — they appear after a turn.',
      '还没有绑定工作区。': 'No workspace bound yet.',
      '删除这个角色？它的记忆会移进回收站（~/.dsh/trash/），不硬删，需要时能捡回来。':
        'Delete this persona? Its memory moves to the trash (~/.dsh/trash/) — recoverable, not erased.',
      已写入: 'Written',
      部分写入: 'Partial',
      全部被拒: 'Rejected',
      无改动: 'No change',
      跳过: 'Skipped',
      失败: 'Failed',
      试运行: 'Dry run',
      完成: 'Done',
      模型判断本轮没有值得记的内容: 'The model found nothing worth keeping',
      本轮没有可复盘的对话: 'Nothing to review this turn',
      '未配置复盘模型，已跳过': 'No review model configured — skipped',
      '模型输出不是合法 JSON，已丢弃': 'Model output was not valid JSON — discarded',
      新增: 'add',
      修改: 'patch',
      画像: 'profile',
      笔记: 'notes',
      超出上限: 'over the limit',
      '这个会话的工作区没有绑定角色，记忆落在未认领池': 'This workspace has no persona; memory goes to the unclaimed pool',
      '正文不能为空（要删整个主题请用归档）': 'Body cannot be empty (use archive to drop a topic)',
      上限需要是数字: 'The limit must be a number',
      主题库: 'topics',
      先输入角色名: 'Type a persona name first',
      '角色已删除（这个角色没有记忆目录）': 'Persona deleted (it had no memory directory)',
      先在下拉里选一个工作区: 'Pick a workspace from the list first',
      先输入工作区绝对路径: 'Type an absolute workspace path first',
      '未认领池已保存。': 'Unclaimed pool saved.',
      取消: 'Cancel',
      '设为只读后 agent 不能写这一档；面板仍可编辑（policy.json 的 readOnly）':
        'Read-only blocks the agent from writing this tier; the panel can still edit it',
      只读: 'Read-only',
      主题: 'topics',
      私有技能: 'Private skills',
      '移到…': 'Move to…',
      移动: 'Move',
      '这个角色还没有私有技能。放进 personas/<角色>/skills/ 里即可，目录式（<名字>/SKILL.md）或平铺式（<名字>.md）都行。':
        'No private skills yet. Drop them under personas/<persona>/skills/ — either <name>/SKILL.md or <name>.md.',
      已被推翻: 'Superseded',
      已删除: 'Removed',
      已到期: 'Expired',
      返回: 'Back',
      '(没有留下预览)': '(no preview kept)',
      编辑: 'Edit',
      返回编辑: 'Back to editor',
      '一句话摘要（召回时先看到它）': 'One-line summary (what recall shows first)',
      '(无摘要)': '(no summary)',
      确认归档: 'Confirm archive',
      归档: 'Archive',
      失效: 'invalid',
      到期: 'expired',
      恢复: 'Restore',
      按结果筛选: 'Filter by outcome',
      全部: 'All',
      被拒: 'Rejected',
      复制: 'Copy',
      '这一轮没有留下可查看的改动。': 'No changes were kept for this turn.',
      未认领池: 'Unclaimed pool',
      '工作区没绑角色时，那边的会话把记忆写进这里：所有未绑定的项目混在同一份，面板平时看不到它。':
        'Sessions whose workspace has no persona write their memory here — every unbound project shares one pool.',
      角色笔记: 'Notes',
      管辖范围: 'Jurisdiction',
      解绑: 'Unbind',
      '落在上一处目录之内；两边都能命中时，这一处算。':
        'Nested under the previous directory; when both match, this one wins.',
      '还没有认领任何目录。这个角色的会话只在它管辖的目录里出现。':
        'No directory claimed yet. This persona only appears in sessions under its own directories.',
      可以认领的工作区: 'Workspaces you can claim',
      读自: 'read from',
      '读自 workspace.json': 'read from workspace.json',
      '匹配按最长前缀：更深的目录可以单独改绑，命中更具体的那一处算。例如认领了项目根目录之后，子目录里的会话也归它；把子目录单独认领给别的角色，那里就归后者。':
        'Longest prefix wins, and a deeper directory can be rebound on its own: after claiming a project root, sessions in its subdirectories belong to it too — claim a subdirectory for another persona and that one wins there.',      '选一行，再确认': 'Pick a row, then confirm',
      '应用里的工作区都认领完了。要细分到子目录，用下面的手动路径。':
        'All app workspaces are claimed. Use the manual path below to claim a subdirectory.',
      改绑: 'Rebind',
      认领: 'Claim',
      收起: 'Collapse',
      手动指定子目录: 'Manual subdirectory',
      上限: 'Limit',
      确认提高上限: 'Confirm raise',
      应用: 'Apply',
      '常驻记忆条数 · 主题库文件数': 'resident entries · topic files',
      '常驻已满 · 新增转存主题': 'Resident full — new facts go to topics',
      '还没有召回记录：先在绑定的工作区里聊一轮。': 'No recall records yet — chat once in a bound workspace.',
      '（这一轮没有留下块）': '(no block kept for this turn)',
      '搜索主题（slug 或摘要）': 'Search topics (slug or summary)',
      复盘: 'review',
      工具写: 'tool',
      整理轮: 'consolidation',
      写入: 'write',
      '旧条目（无来源记录）': 'old entry (no origin recorded)',
      编辑方式: 'Editing',
      常驻: 'Resident',
      已失效: 'Invalidated',
      回收站: 'Trash',
      记忆视图: 'Memory views',
      上限已保存: 'Limit saved',
      保存上限: 'Save limit',
      移出最久未用: 'Move oldest out',
      搬回常驻: 'Move back',
      重要: 'Important',
      '合并到…': 'Merge into…',
      并进这篇: 'Merge into this',
      '搜索目标主题（候选按相似度排前面）': 'Search target topic (similar ones first)',
      没有可选的目标: 'No target available',
      已搬回常驻: 'Moved back to resident',
      '宿主还在跑旧版插件（没有 /evict 路由）：重启一次 DSH 再试':
        'The host is still running an older plugin build (no /evict route): restart DSH and retry',
      彻底删除: 'Delete permanently',
      确认彻底删除: 'Confirm permanent delete',
      '宿主还在跑旧版插件（没有 /purge 路由）：重启一次 DSH，或先用 pnpm trash --purge=<name>':
        'The host is still running an older plugin build (no /purge route): restart DSH, or use pnpm trash --purge=<name>',
      打开: 'Open',
      查看: 'View',
      '没有匹配的主题': 'No matching topics',
      '还没有主题；写满常驻后会转存到这里。': 'No topics yet — new facts land here when resident is full.',
      '搜索失效条目…': 'Search invalidated entries…',
      '还没有失效记录。': 'No invalidated entries yet.',
      '只列最近若干条；更早的失效条目已归档到 memory/archive/removed.jsonl（只追加，不删）。':
        'Only the most recent are listed; older invalidated entries are archived to memory/archive/removed.jsonl (append-only, nothing deleted).',
      '回收站是空的。删除的角色会先来这里，不硬删。': 'Trash is empty. Deleted personas land here first — never hard-deleted.',
      整份文本: 'Whole text',
      '还没有条目。下面「+ 新增一条」开始。': 'No entries yet — start with “+ Add entry”.',
      '+ 新增一条': '+ Add entry',
      '+ 添加一条': '+ Add entry',
      逐条看: 'By entry',
      '还没有条目。点下面「+ 添加一条」开始。': 'No entries yet — use “+ Add entry” below.',
      '在这一档里找…': 'Find in this tier…',
      '没有匹配的条目（Esc 清空搜索）': 'Nothing matches (press Esc to clear)',
    }

    /** Composed strings: `${n} 个工作区` and friends. */
    const EN_RULES = [
      [/^(\d+) 个工作区$/, '$1 workspace(s)'],
      [/^主题 (\d+) 个$/, '$1 topic(s)'],
      [/^已失效 (\d+) 条$/, '$1 invalidated'],
      [/^回收站 (\d+) 个$/, '$1 in trash'],
      [/^共 (\d+) 条$/, '$1 total'],
      [/^记录 (\d+) 条$/, '$1 records'],
      [/^(\d+) 条$/, '$1 entries'],
      [/^(\d+) 个 · 只对本角色可见$/, '$1 · visible to this persona only'],
      [/^(\d+) 处 · (\d+) 个会话$/, '$1 place(s) · $2 session(s)'],
      [/^(\d+) 个会话$/, '$1 session(s)'],
      [/^已并入 (\d+) 条用户画像、(\d+) 条角色笔记。$/, 'Merged $1 profile entries and $2 note entries.'],
      [/^还有 (\d+) 条，点「编辑」看全文。$/, '$1 more — click Edit to see the rest.'],
      [/^主题「(.+)」已保存$/, 'Topic "$1" saved'],
      [/^模型 (.+)$/, 'model $1'],
      [/^有效期至 (.+)$/, 'valid until $1'],
      [/^失效于 (.+)$/, 'invalid since $1'],
      [/^被 (.+) 顶替$/, 'replaced by $1'],
      [/^记录 (.+)$/, 'record $1'],
      [/^读自 (.+)$/, 'read from $1'],
      [/^删除 (.+)$/, 'deleted $1'],
      [/^(\d+) \/ (\d+) 篇匹配$/, '$1 of $2 match'],
      [/^按条（(\d+)）$/, 'by entry ($1)'],
      [/…（(\d+) 字，超过 (\d+)）$/, '… ($1 chars, cap $2)'],
      [/^(\d+) 天未动$/, '$1 days untouched'],
    ]

    /**
     * 常驻条目的按条编辑。磁盘格式仍是 `\n§\n` 连接的文本，这里只做切/拼/移。
     * 规范实现与测试在 `lib/client/entries.js`（host 侧），客户端这份保持同规则：
     * 单条上限、去空行、移动越界不动。
     */
    const ROW_SEP = '\n§\n'
    const ENTRY_CAP = 120
    const splitRows = (text) =>
      String(text ?? '')
        .split(/\r?\n§\r?\n/)
        .map((row) => row.trim())
        .filter(Boolean)
    const joinRows = (list) =>
      (Array.isArray(list) ? list : [])
        .map((row) => String(row ?? '').trim())
        .filter(Boolean)
        .join(ROW_SEP)
    const moveRow = (list, index, delta) => {
      const rows = Array.isArray(list) ? [...list] : []
      const to = index + delta
      if (index < 0 || index >= rows.length || to < 0 || to >= rows.length) return rows
      const [item] = rows.splice(index, 1)
      rows.splice(to, 0, item)
      return rows
    }
    const entryModeKey = 'dsh-persona-kit.entrymode'
    const readEntryMode = () => {
      try {
        // 默认逐条看：面板首先回答"记录了什么"，不是"还剩多少"。
        return window.localStorage?.getItem(entryModeKey) === 'text' ? 'text' : 'entries'
      } catch {
        return 'entries'
      }
    }

    /** 距今天数；解析不了就返回 null（不猜）。 */
    const daysSince = (iso) => {
      const at = Date.parse(String(iso ?? ''))
      if (!Number.isFinite(at)) return null
      return Math.floor((Date.now() - at) / 86400000)
    }

    /** 一条记忆下面那行小字：谁写的 · 哪个目录 · 日期 · 多久没动。 */
    function factMeta(detail) {
      const origin = detail?.origin ?? null
      const kind =
        origin?.kind === 'review' ? '复盘' : origin?.kind === 'tool' ? '工具写' : origin?.kind === 'consolidate' ? '整理轮' : ''
      const cwd = typeof origin?.cwd === 'string' ? origin.cwd.split(/[\\/]/).filter(Boolean).slice(-1)[0] : ''
      const at = detail?.lastTouchedAt || detail?.createdAt || ''
      const days = at ? daysSince(at) : null
      // 只标高分（4–5）：每条都标就变成噪音。它来自 meta，是模型写入时自己打的分。
      const weight = Number(detail?.importance) >= 4 ? `${translate('重要')}${detail.importance}` : ''
      const parts = [kind && translate(kind), weight, cwd, at ? String(at).slice(5, 10) : '', days === null ? '' : `${days} 天未动`]
        .filter(Boolean)
        .join(' · ')
      return parts || translate('旧条目（无来源记录）')
    }

    /**
     * 时间戳给人看：`2026-12-05T10:00:16+08:00` → `2026-12-05 10:00`。
     * 秒与时区对"这条哪天没的"没有信息量，只把行撑长。
     */
    function whenText(at) {
      const text = String(at ?? '')
      return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) ? `${text.slice(0, 10)} ${text.slice(11, 16)}` : text.slice(0, 10)
    }

    /**
     * 失效记录左边的状态词。
     * 整屏都是"删除"时写着等于没说（实测 60 条里 59 条是删除）：默认不写，
     * 只有"被新说法顶替"和"到期"这两种例外才标——那时它才解释"为什么它不在了"。
     */
    function historyStatus(record) {
      if (record.status === 'superseded') return '已被推翻'
      if (record.status === 'removed') return ''
      return '已到期'
    }

    /** 档位容量：一行两条细线，只在底部露面。 */
    function capRow(entries, drafts, onDraft) {
      return entries.map(([key, label, data]) => {
        const used = Number(data?.usage?.used ?? 0)
        const limit = Number(data?.usage?.limit ?? 0)
        const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0
        return h(
          'span',
          { className: 'dp-cap', key },
          h('b', null, translate(label)),
          h(
            'span',
            { className: 'dp-cap-bar', title: limit ? `${used} / ${limit}` : '' },
            h('i', { style: { width: `${pct}%` } }),
            h('u', null),
          ),
          h('span', { className: 'dp-cap-num' }, String(used), ' / '),
          // 上限一直可见、可直接改：改完点顶部「保存」提交，不再有单独的「应用」。
          h('input', {
            className: 'dp-cap-input',
            type: 'number',
            min: 200,
            max: 20000,
            step: 100,
            value: drafts?.[key] ?? '',
            disabled: data?.disabled,
            'aria-label': `${translate(label)} 上限`,
            onChange: (event) => onDraft?.(key, event.target.value),
          }),
        )
      })
    }
    function originLabel(origin) {
      if (!origin || typeof origin !== 'object') return translate('旧条目（无来源记录）')
      const kind =
        origin.kind === 'review'
          ? '复盘'
          : origin.kind === 'tool'
            ? '工具写'
            : origin.kind === 'consolidate'
              ? '整理轮'
              : '写入'
      const parts = [translate(kind)]
      const cwd = typeof origin.cwd === 'string' ? origin.cwd : ''
      if (cwd) parts.push(cwd.split(/[\\/]/).filter(Boolean).slice(-1)[0] || cwd)
      if (origin.sessionId) parts.push(`会话 …${String(origin.sessionId).slice(-8)}`)
      if (origin.at) parts.push(String(origin.at).slice(0, 10))
      return parts.join(' · ')
    }

    const LOCALES = ['zh', 'en']
    /** 语言偏好存在浏览器本地；host 侧文案（工具回执、错误）保持中文。 */
    const localeKey = 'dsh-persona-kit.locale'
    const readLocale = () => {
      try {
        const saved = window.localStorage?.getItem(localeKey)
        if (LOCALES.includes(saved)) return saved
      } catch {
        /* private mode */
      }
      const nav = String((typeof navigator !== 'undefined' && (navigator.language || navigator.userLanguage)) || 'zh')
      return nav.toLowerCase().startsWith('zh') ? 'zh' : 'en'
    }
    let LOCALE = readLocale()
    function translate(value) {
      if (LOCALE === 'zh' || typeof value !== 'string' || !value) return value
      const exact = EN[value]
      if (exact !== undefined) return exact
      for (const [pattern, replacement] of EN_RULES) {
        if (pattern.test(value)) return value.replace(pattern, replacement)
      }
      return value
    }
    /** Translate the props a reader actually sees, then create the element. */
    function h(type, props, ...children) {
      let nextProps = props
      if (props && LOCALE !== 'zh') {
        nextProps = { ...props }
        for (const key of ['title', 'placeholder', 'aria-label']) {
          if (typeof nextProps[key] === 'string') nextProps[key] = translate(nextProps[key])
        }
      }
      return React.createElement(type, nextProps, ...children.map((child) => translate(child)))
    }

    const API = '/dsh-persona-kit/api'

    const T = {
      panel: '角色',
      untitled: '未命名角色',
      subtitle: '每个角色一份记忆，按工作区自动认领。',
      tabMemory: '角色笔记',
      tabUser: '用户画像',
      tabReview: '复盘记录',
      tabSkills: '技能',
      tabProjects: '工作区',
      viewResident: '常驻',
      viewTopics: '主题',
      viewHistory: '已失效',
      viewTrash: '回收站',
      rename: '改名',
      remove: '删除',
      newPersona: '新建',
      nameHint: '角色名',
      pathHint: '工作区绝对路径，例如 C:\\A\\work\\proj\\packages\\ui',
      revert: '撤销',
      save: '保存',
      saved: '已保存',
      dirty: '未保存',
      chars: '字符',
      remaining: '剩余',
      loading: '读取中…',
      noPersonas: '还没有角色。在左侧输入名字新建一个。',
      noReview: '还没有复盘记录。聊一轮就会产生。',
      noWorkspace: '还没有绑定工作区。',
      confirmDelete: '删除这个角色？它的记忆会移进回收站（~/.dsh/trash/），不硬删，需要时能捡回来。',
      statusWritten: '已写入',
      statusPartial: '部分写入',
      statusRejected: '全部被拒',
      statusNoChange: '无改动',
      statusSkipped: '跳过',
      statusFailed: '失败',
      statusDryRun: '试运行',
      statusOk: '完成',
      noteNoOps: '模型判断本轮没有值得记的内容',
      noteNoUser: '本轮没有可复盘的对话',
      noteNoModel: '未配置复盘模型，已跳过',
      noteParse: '模型输出不是合法 JSON，已丢弃',
    }

    async function api(pathname, init) {
      const response = await fetch(API + pathname, {
        ...init,
        headers: { 'x-dsh-persona-kit': '1', 'content-type': 'application/json', ...(init && init.headers) },
      })
      let body = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (!response.ok) {
        const error = new Error((body && body.error) || `HTTP ${response.status}`)
        // 带上状态码：面板能区分"宿主还没这条路由"(404) 和"真的删失败了"。
        error.status = response.status
        throw error
      }
      return body
    }

    function localTime(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      const pad = (n) => String(n).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    function statusOf(record) {
      if (record && record.status) return record.status
      if (record && record.reason === 'no-model') return 'skipped'
      if (record && (record.reason === 'parse-failed' || record.reason === 'error')) return 'failed'
      if (record && record.note === 'no-user-message') return 'skipped'
      if (record && record.note === 'no-ops') return 'no-change'
      if (record && record.dryRun) return 'dry-run'
      const applied = record && Array.isArray(record.applied) ? record.applied.length : 0
      const rejected = record && Array.isArray(record.rejected) ? record.rejected.length : 0
      if (applied && rejected) return 'partial'
      if (applied) return 'written'
      if (rejected) return 'rejected'
      return 'ok'
    }

    function statusLabel(record) {
      switch (statusOf(record)) {
        case 'written':
          return T.statusWritten
        case 'partial':
          return T.statusPartial
        case 'rejected':
          return T.statusRejected
        case 'no-change':
          return T.statusNoChange
        case 'skipped':
          return T.statusSkipped
        case 'failed':
          return T.statusFailed
        case 'dry-run':
          return T.statusDryRun
        default:
          return T.statusOk
      }
    }

    function statusTone(record) {
      switch (statusOf(record)) {
        case 'written':
          return 'ok'
        case 'partial':
          return 'warn'
        case 'rejected':
          return 'bad'
        case 'failed':
          return 'bad'
        case 'dry-run':
          return 'warn'
        default:
          return 'quiet'
      }
    }

    /** One-line description of a memory operation, for the collapsed ledger row. */
    function opText(op) {
      const target = op && op.target === 'user' ? T.tabUser : T.tabMemory
      const verb = op && op.action === 'add' ? '新增' : op && op.action === 'patch' ? '修改' : '删除'
      const value = String((op && (op.action === 'remove' ? op.old_text : op.content)) ?? '').replace(/\s+/g, ' ')
      const short = value.length > 48 ? `${value.slice(0, 48)}…` : value
      return `${verb}${target}：${short}`
    }

    function Icon(props) {
      const size = (props && props.size) || 20
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: {
            display: 'block',
            color: props && props.active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
          },
        },
        h('path', { d: 'M7 4.5h10a2 2 0 0 1 2 2v13l-7-4.2-7 4.2v-13a2 2 0 0 1 2-2Z' }),
      )
    }

    /** The one loud element: a real ruler for a hard character budget. */
    function Gauge(props) {
      const used = props.used
      const limit = props.limit
      const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
      const danger = percent >= 90
      const ticks = [0, 25, 50, 75, 100]
      return h(
        'div',
        { className: 'dp-gauge', 'data-danger': danger ? '1' : '0' },
        h(
          'div',
          { className: 'dp-gauge-track', role: 'img', 'aria-label': `记忆容量 ${percent}%` },
          h('div', { className: 'dp-gauge-fill', style: { width: `${percent}%` } }),
          ticks.map((tick) =>
            h('span', { key: tick, className: 'dp-gauge-tick', style: { left: `${tick}%` }, 'data-edge': tick === 0 || tick === 100 ? '1' : '0' }),
          ),
        ),
        h(
          'span',
          { className: 'dp-gauge-readout' },
          `${used} / ${limit} ${T.chars}　${percent}%`,
        ),
      )
    }

    /** Turn-number → review record, so scrolling the transcript does not refetch. */
    const noteCache = new Map()

    function turnIndexOf(turn) {
      if (!turn || typeof turn !== 'object') return undefined
      for (const value of [turn.index, turn.turn, turn.number, turn.id]) {
        if (typeof value === 'number' && Number.isFinite(value)) return value
      }
      return undefined
    }

    function noteKeyOf(props) {
      const sessionId = props && props.sessionId
      if (!sessionId) return ''
      const turn = turnIndexOf(props && props.turn)
      const seq = props && props.seq
      const anchor = typeof turn === 'number' ? `t${turn}` : typeof seq === 'number' ? `s${seq}` : ''
      return anchor ? `${sessionId}:${anchor}` : ''
    }

    /**
     * The turn-tail note lives in the conversation, not in this panel, so its
     * styles cannot come from the panel's own <style> tag (that only exists
     * once someone opens the sidebar). Inject one head-level rule set at module
     * load, sized to sit beside the shipped "已完成，用时 …" status line.
     */
    const NOTE_CSS = [
    ].join('\n')

    function ensureNoteStyles() {
      if (typeof document === 'undefined' || !document.head) return
      if (document.getElementById('dsh-persona-kit-note-styles')) return
      const tag = document.createElement('style')
      tag.id = 'dsh-persona-kit-note-styles'
      tag.textContent = NOTE_CSS
      document.head.appendChild(tag)
    }

    /**
     * One quiet line under a finished turn: what the automatic review just filed.
     * Nothing is shown for turns that wrote nothing — a footnote, not a badge.
     */
    function MemoryNote(props) {
      const [record, setRecord] = useState(() => noteCache.get(noteKeyOf(props)) ?? null)
      const sessionId = props && props.sessionId
      const turnNumber = turnIndexOf(props && props.turn)
      const seq = props && props.seq
      const key = noteKeyOf(props)

      useEffect(() => {
        if (!sessionId || !key) return undefined
        const cached = noteCache.get(key)
        if (cached !== undefined) {
          setRecord(cached)
          return undefined
        }
        const query = new URLSearchParams({ session: String(sessionId) })
        if (typeof turnNumber === 'number') query.set('turn', String(turnNumber))
        if (typeof seq === 'number') query.set('after', String(seq))

        let alive = true
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
        ;(async () => {
          // The review runs after the turn closes and talks to a model, so poll for a while.
          const delays = [4000, 8000, 12000, 20000, 30000, 30000, 30000]
          for (let attempt = 0; attempt <= delays.length; attempt += 1) {
            if (!alive) return
            try {
              const response = await fetch(`${API}/turn?${query.toString()}`, { headers: { 'x-dsh-persona-kit': '1' } })
              const body = await response.json()
              const value = (body && body.turn) || null
              if (value) {
                noteCache.set(key, value)
                if (alive) setRecord(value)
                return
              }
            } catch {
              /* stay silent and retry */
            }
            if (attempt === delays.length) break
            await wait(delays[attempt])
          }
          if (alive) noteCache.set(key, null)
        })()
        return () => {
          alive = false
        }
      }, [sessionId, key, turnNumber, seq])

      if (!record) return null
      const applied = Array.isArray(record.applied) ? record.applied : []
      const rejected = Array.isArray(record.rejected) ? record.rejected : []
      const count = applied.reduce((sum, item) => sum + (Number(item && item.count) || 0), 0)
      const when = record.at ? `复盘于 ${record.at}` : undefined

      if (record.status === 'written' && count > 0) {
        const parts = applied
          .filter((item) => Number(item && item.count) > 0)
          .map((item) => `${item.target === 'user' ? '用户画像' : '角色笔记'} ${item.count}`)
        const detail = parts.length > 1 ? `（${parts.join('、')}）` : ''
        return h(
          'p',
          { className: 'dp-note', title: when },
          h('span', { className: 'dp-note-mark', 'aria-hidden': true }, '—'),
          h('span', null, `记下 ${count} 条记忆`, detail),
        )
      }

      if (record.status === 'partial' || record.status === 'rejected') {
        const reason = rejected[0] && rejected[0].error ? String(rejected[0].error) : '超出上限'
        return h(
          'p',
          { className: 'dp-note', 'data-tone': 'warn', title: reason },
          h('span', { className: 'dp-note-mark', 'aria-hidden': true }, '—'),
          h('span', null, `${rejected.length} 条写入被拒`),
        )
      }

      return null
    }

    /**
     * The 角色 View: the same dossier, opened on the persona this conversation
     * actually belongs to. The binding line answers "why this persona" with the
     * workspace path, so nobody has to go hunting in the sidebar.
     */
    function PersonaView(props) {
      const sessionId = props && props.sessionId
      const [binding, setBinding] = useState({ personaId: null, cwd: '', tail: '' })

      // 这个视图是"看记忆"，不是"对话"：宿主那套输入框在这里既没用又占掉三分之一的高度。
      // 宿主不给我们开关，就在挂载期间给自己打一个 body 标记，用 CSS 把 composer 收起来；
      // 卸载时立刻去掉，别的视图不受影响。
      useEffect(() => {
        const root = document.body
        root.setAttribute('data-dp-persona-view', '1')
        return () => root.removeAttribute('data-dp-persona-view')
      }, [])

      useEffect(() => {
        if (!sessionId) return undefined
        let alive = true
        ;(async () => {
          try {
            const data = await api(`/resolve?session=${encodeURIComponent(sessionId)}`)
            if (!alive) return
            const cwd = data.cwd || ''
            setBinding({
              personaId: data.persona ? data.persona.id : null,
              cwd,
              tail: cwd ? cwd.split(/[\\/]/).filter(Boolean).slice(-1)[0] || cwd : '',
            })
          } catch {
            if (alive) setBinding({ personaId: null, cwd: '', tail: '' })
          }
        })()
        return () => {
          alive = false
        }
      }, [sessionId])

      const line = binding.cwd
        ? `会话工作区 ${binding.cwd}`
        : binding.personaId === null
          ? '这个会话的工作区没有绑定角色，记忆落在未认领池'
          : ''
      return h(Panel, { personaId: binding.personaId, binding: line, hideSpine: true })
    }

    function Panel(props) {
      const presetId = (props && props.personaId) || null
      const binding = (props && props.binding) || ''
      // 会话「角色」视图里角色已由会话决定，右侧那份角色列表是多余的第二选择器，直接不渲染。
      const hideSpine = (props && props.hideSpine) === true
      // 面板不假设"父容器的高度就是我该占的高度"：会话视图上面还有一条 Tab 栏。
      // 量一次自己离窗口顶部多远，把这段扣掉（窗口变化时重算）。
      const rootRef = useRef(null)
      const [availHeight, setAvailHeight] = useState(null)
      useEffect(() => {
        const measure = () => {
          const element = rootRef.current
          if (!element || typeof element.getBoundingClientRect !== 'function') return
          const top = element.getBoundingClientRect().top
          const available = Math.max(240, Math.round(window.innerHeight - top - 6))
          setAvailHeight(available)
        }
        measure()
        window.addEventListener('resize', measure)
        return () => window.removeEventListener('resize', measure)
      }, [])
      // 语言在渲染前落到模块级变量：h() 用它在创建元素时翻译，避免层层传参。
      /** 测试专用：渲染时可注入初始状态，避免按 useState 顺序摆数组。 */
      const seed = (props && props.__seed) || {}
      const [locale, setLocale] = useState(seed.locale ?? readLocale())
      LOCALE = locale
      const [state, setState] = useState(seed.state ?? null)
      const [selected, setSelected] = useState(seed.selected ?? null)
      const [tab, setTab] = useState(seed.tab ?? 'memory')
      const [user, setUser] = useState(seed.user ?? { text: '', loaded: '', usage: null, file: '' })
      const [notes, setNotes] = useState(seed.notes ?? { text: '', loaded: '', usage: null, file: '' })
      const [topicCount, setTopicCount] = useState(0)
      const [topics, setTopics] = useState(seed.topics ?? [])
      /** 主题列表的搜索词：38 篇靠翻太慢，按 slug/摘要过滤。 */
      const [topicQuery, setTopicQuery] = useState('')
      /** 回收站条目：删掉的角色在这里，能连记忆一起捡回来，也能彻底删掉。 */
      const [trashItems, setTrashItems] = useState([])
      const [trashOpen, setTrashOpen] = useState(false)
      /** 正在二次确认「彻底删除」的那一条（name）。 */
      const [purging, setPurging] = useState(null)
      /** 合并主题：先点名一篇当源，再从候选里挑目标。 */
      const [mergeFrom, setMergeFrom] = useState(null)
      const [mergeCandidates, setMergeCandidates] = useState([])
      const [mergeQuery, setMergeQuery] = useState('')
      /** 常驻「移出最久未用」：先问一次（显示要移出哪条），再动手。 */
      const [evictAsk, setEvictAsk] = useState(null)
      /** 常驻条目搜索：条数一多，翻起来比找起来慢。 */
      const [factQuery, setFactQuery] = useState('')
      /** 记忆页的二级视图：常驻 / 主题 / 已失效 / 回收站。 */
      const [memView, setMemView] = useState(seed.view ?? 'resident')
      /** 墓碑列表一次显示多少条（205 条一次列太长）。 */
      const [historyShown, setHistoryShown] = useState(50)
      /** 上限编辑器：平时收起，点底部「上限」才出现。 */
      const [limitOpen, setLimitOpen] = useState(false)
      /** 常驻编辑方式：默认逐条看，可切「整份文本」批量改。 */
      const [entryMode, setEntryMode] = useState(readEntryMode())
      /** 切换并记住：下次打开面板还是这个方式。 */
      const changeEntryMode = (mode) => {
        setEntryMode(mode)
        try {
          window.localStorage?.setItem(entryModeKey, mode)
        } catch {
          /* private mode: 只影响这一次 */
        }
      }
      /** 正在行内编辑的条目下标（-1 = 没有）。 */
      const [rowEdit, setRowEdit] = useState(-1)
      /** 最近几轮召回：点页脚读数展开，看"到底召回了什么"。 */
      const [recallTurns, setRecallTurns] = useState([])
      const [recallOpen, setRecallOpen] = useState(false)
      const [topicsOpen, setTopicsOpen] = useState(false)
      const [topicView, setTopicView] = useState(null)
      /** 面板里的主题编辑草稿：null = 阅读态。 */
      const [topicDraft, setTopicDraft] = useState(null)
      // 测试注入点：`__seed.history` 让渲染测试能直接摆出失效记录行。
      const [history, setHistory] = useState(seed.history ?? [])
      const [historyOpen, setHistoryOpen] = useState(false)
      const [historyView, setHistoryView] = useState(seed.historyView ?? null)
      const [archiving, setArchiving] = useState(null)
      const [review, setReview] = useState([])
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)
      const [draftName, setDraftName] = useState('')
      const [draftPath, setDraftPath] = useState('')
      const [picks, setPicks] = useState([])
      const [pickSource, setPickSource] = useState('none')
      const [pickId, setPickId] = useState('')
      const [pool, setPool] = useState(seed.pool ?? null)
      const [skills, setSkills] = useState([])
      const [moveTarget, setMoveTarget] = useState({})
      const [poolDraft, setPoolDraft] = useState(null)
      const [manual, setManual] = useState(false)
      const [renaming, setRenaming] = useState(false)
      /** 两档上限各自一份草稿：容量行里直接编辑，「保存」一起提交。 */
      const [limitDrafts, setLimitDrafts] = useState({ user: '', memory: '' })
      const [filter, setFilter] = useState('all')
      const [expanded, setExpanded] = useState({})
      /** Last turn's recall readout: `null` until the host answers (old hosts: never). */
      const [health, setHealth] = useState(null)
      /** Who may write which tier; the panel is the only writer of this file. */
      // 测试注入点：`__seed.policy` 让渲染测试能直接摆出"某一档已只读"的状态。
      const [policy, setPolicy] = useState(seed.policy ?? null)

      const personas = state?.personas ?? []
      const current = personas.find((entry) => entry.id === selected)
      const activeDraft = tab === 'user' ? user : notes
      const editing = tab === 'memory' || tab === 'user'
      /** 上限改了也算"未保存"：它和正文各有各的保存按钮，互不代劳。 */
      const limitChanged = (name, data) => {
        const wanted = String(limitDrafts[name] ?? '').trim()
        if (wanted === '' || !Number.isFinite(Number(wanted))) return false
        return Number(wanted) !== Number(data?.usage?.limit ?? -1)
      }
      const limitDirty = limitChanged('user', user) || limitChanged('memory', notes)
      const dirty = editing && activeDraft.text !== activeDraft.loaded
      /** Resident entries (the two markdown files), for the footer readout. */
      const residentCount = notes.text ? notes.text.split(/\n\s*§\s*\n/).filter((entry) => entry.trim()).length : 0
      /** Past 90% of a tier's budget the writer refuses new entries. */
      const nearFull = Boolean(notes.usage && notes.usage.limit > 0 && notes.usage.used >= notes.usage.limit * 0.9)
      /** 当前这一档是否接近满：移出入口只在此时出现。 */
      const tabUsage = tab === 'user' ? user.usage : notes.usage
      const tabNearFull = Boolean(tabUsage && tabUsage.limit > 0 && tabUsage.used >= tabUsage.limit * 0.9)
      /** 主题列表过滤：slug 与摘要都参与，空查询不改变任何东西。 */
      const topicNeedle = topicQuery.trim().toLowerCase()
      const filteredTopics = topicNeedle
        ? topics.filter(
            (topic) =>
              String(topic.slug ?? '').toLowerCase().includes(topicNeedle) ||
              String(topic.summary ?? '').toLowerCase().includes(topicNeedle),
          )
        : topics

      const refresh = useCallback(
        async (keep) => {
          const next = await api('/list')
          setState(next)
          const wanted = keep ?? selected
          if (!next.personas.length) setSelected(null)
          else if (!next.personas.some((entry) => entry.id === wanted)) setSelected(next.personas[0].id)
          return next
        },
        [selected],
      )

      const loadMemory = useCallback(async (id) => {
        const [u, m] = await Promise.all([
          api(`/memory?id=${encodeURIComponent(id)}&target=user`),
          api(`/memory?id=${encodeURIComponent(id)}&target=memory`),
        ])
        setUser({ text: u.content, loaded: u.content, usage: u.usage, file: u.file ?? '', details: Array.isArray(u.details) ? u.details : null })
        setNotes({ text: m.content, loaded: m.content, usage: m.usage, file: m.file ?? '', details: Array.isArray(m.details) ? m.details : null })
        try {
          const list = await api(`/topics?id=${encodeURIComponent(id)}`)
          setTopics(Array.isArray(list.topics) ? list.topics : [])
          setTopicCount(Array.isArray(list.topics) ? list.topics.length : 0)
          const past = await api(`/memory/history?id=${encodeURIComponent(id)}`)
          setHistory(Array.isArray(past.entries) ? past.entries : [])
        } catch {
          setTopicCount(0)
        }
        // Recall health is a bonus readout: a host that predates /health must not
        // break the panel, so a failure simply hides the line.
        try {
          setHealth(await api(`/health?id=${encodeURIComponent(id)}`))
        } catch {
          setHealth(null)
        }
        try {
          setPolicy(await api(`/policy?id=${encodeURIComponent(id)}`))
        } catch {
          setPolicy(null)
        }
        try {
          const bin = await api('/trash')
          setTrashItems(Array.isArray(bin.items) ? bin.items : [])
        } catch {
          setTrashItems([])
        }
        try {
          const recent = await api(`/recall?id=${encodeURIComponent(id)}&limit=5`)
          setRecallTurns(Array.isArray(recent.turns) ? recent.turns : [])
        } catch {
          setRecallTurns([])
        }
      }, [])

      /** A preset persona (the 角色 View) wins over the default first-persona pick. */
      useEffect(() => {
        if (!presetId) return
        if (!personas.some((entry) => entry.id === presetId)) return
        if (selected === presetId) return
        setSelected(presetId)
        setTab('memory')
        loadMemory(presetId).catch(() => {})
      }, [presetId, personas, selected, loadMemory])
      /** Retire a topic: the file moves into topics/archive/ instead of disappearing. */
      const archive = useCallback(async (slug) => {
        if (!selected) return
        try {
          await api('/topics/archive', { method: 'POST', body: JSON.stringify({ id: selected, slug }) })
          setArchiving(null)
          const list = await api(`/topics?id=${encodeURIComponent(selected)}`)
          setTopics(Array.isArray(list.topics) ? list.topics : [])
          setTopicCount(Array.isArray(list.topics) ? list.topics.length : 0)
          if (topicView && topicView.slug === slug) setTopicView(null)
        } catch { /* leave the row as is */ }
      }, [selected, topicView])
      /** Read one topic file: the strip lists pointers, this opens the body. */
      const openTopic = useCallback(async (slug) => {
        if (!selected) return
        try {
          setError('')
          setTopicDraft(null)
          const data = await api(`/topics?id=${encodeURIComponent(selected)}&slug=${encodeURIComponent(slug)}`)
          setTopicView(data.topic ?? null)
        } catch (problem) {
          setError(problem.message)
        }
      }, [selected])

      /** Save the panel's edit: replace the body, keep slug/summary/keywords. */
      const saveTopic = useCallback(async () => {
        if (!selected || !topicView || !topicDraft) return
        const body = String(topicDraft.body ?? '').trim()
        if (!body) {
          setError('正文不能为空（要删整个主题请用归档）')
          return
        }
        setBusy(true)
        try {
          setError('')
          await api('/topic/replace', {
            method: 'POST',
            body: JSON.stringify({
              id: selected,
              slug: topicView.slug,
              summary: String(topicDraft.summary ?? '').trim(),
              body,
            }),
          })
          const fresh = await api(`/topics?id=${encodeURIComponent(selected)}&slug=${encodeURIComponent(topicView.slug)}`)
          setTopicView(fresh.topic ?? null)
          setTopicDraft(null)
          setNotice(`主题「${topicView.slug}」已保存`)
          const list = await api(`/topics?id=${encodeURIComponent(selected)}`)
          setTopics(Array.isArray(list.topics) ? list.topics : [])
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [selected, topicView, topicDraft])
      const loadReview = useCallback(async (id) => {
        const data = await api(`/review?id=${encodeURIComponent(id)}&limit=40`)
        setReview(data.records ?? [])
      }, [])

      /** The app's own workspace list, so binding never requires typing a path. */
      const loadPicks = useCallback(async () => {
        const [data, poolData] = await Promise.all([
          api('/workspaces'),
          api('/unclaimed').catch(() => null),
        ])
        const items = Array.isArray(data.workspaces) ? data.workspaces : []
        setPicks(items)
        setPool(poolData ?? null)
        setPickSource(data.source ?? 'none')
        setPickId((current) => (items.some((item) => item.id === current) ? current : ''))
      }, [])

      /** Private skills of the selected persona. */
      const loadSkills = useCallback(async (id) => {
        const data = await api(`/skills?id=${encodeURIComponent(id)}`)
        setSkills(Array.isArray(data.skills) ? data.skills : [])
      }, [])

      const moveSkillTo = useCallback(
        async (skill) => {
          const to = moveTarget[skill.path]
          if (!to) return
          setBusy(true)
          try {
            setError('')
            await api('/skills/move', {
              method: 'POST',
              body: JSON.stringify({ from: selected, to, path: skill.path }),
            })
            setMoveTarget((current) => ({ ...current, [skill.path]: '' }))
            await loadSkills(selected)
            const name = personas.find((entry) => entry.id === to)?.name ?? to
            setNotice(`「${skill.name}」已移到「${name}」，下一个会话生效。`)
          } catch (problem) {
            setError(problem.message)
          } finally {
            setBusy(false)
          }
        },
        [moveTarget, selected, personas, loadSkills],
      )

      /** 上限草稿跟着两档的读数走：改完点「保存」才提交。 */
      useEffect(() => {
        setLimitDrafts({
          user: user.usage ? String(user.usage.limit) : '',
          memory: notes.usage ? String(notes.usage.limit) : '',
        })
      }, [user.usage, notes.usage])


      /** Seal or unseal one tier: the agent stops writing, the panel keeps editing. */
      const toggleSeal = useCallback(
        async (target) => {
          if (!selected || !policy) return
          const current = Array.isArray(policy.policy?.readOnly) ? policy.policy.readOnly : []
          const readOnly = current.includes(target) ? current.filter((item) => item !== target) : [...current, target]
          const label = target === 'user' ? '用户画像' : target === 'memory' ? '角色笔记' : '主题库'
          setBusy(true)
          try {
            setError('')
            await api('/policy', { method: 'POST', body: JSON.stringify({ id: selected, readOnly }) })
            setPolicy(await api(`/policy?id=${encodeURIComponent(selected)}`))
            setNotice(readOnly.includes(target) ? `${label}已设为只读：agent 不可写，面板仍可改` : `${label}已恢复可写`)
          } catch (problem) {
            setError(problem.message)
          } finally {
            setBusy(false)
          }
        },
        [selected, policy],
      )

      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const next = await api('/list')
            if (!alive) return
            setState(next)
            const first = next.personas[0]?.id ?? null
            setSelected(first)
            if (first) await loadMemory(first)
          } catch (problem) {
            if (alive) setError(problem.message)
          }
        })()
        return () => {
          alive = false
        }
      }, [loadMemory])

      useEffect(() => {
        if (!selected) return
        let alive = true
        ;(async () => {
          try {
            setError('')
            if (tab === 'memory' || tab === 'user') await loadMemory(selected)
            if (tab === 'review') await loadReview(selected)
            if (tab === 'projects') await loadPicks()
            if (tab === 'skills') await loadSkills(selected)
          } catch (problem) {
            if (alive) setError(problem.message)
          }
        })()
        return () => {
          alive = false
        }
      }, [selected, tab, loadMemory, loadReview, loadPicks])

      useEffect(() => {
        if (!notice) return undefined
        const timer = setTimeout(() => setNotice(''), 6000)
        return () => clearTimeout(timer)
      }, [notice])

      const save = useCallback(async () => {
        const target = tab === 'user' ? 'user' : 'memory'
        const draft = target === 'user' ? user : notes
        if (!selected || draft.text === draft.loaded) return
        setBusy(true)
        try {
          setError('')
          const result = await api('/memory', {
            method: 'POST',
            body: JSON.stringify({ id: selected, target, content: draft.text }),
          })
          const next = { ...draft, loaded: draft.text, usage: result.usage, file: result.file ?? draft.file }
          if (target === 'user') setUser(next)
          else setNotes(next)
          await refresh(selected)
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [tab, user, notes, selected, refresh])

      /** 只保存上限：底部的按钮专管这件事，不碰正文。 */
      const saveLimits = useCallback(async () => {
        if (!selected) return
        const jobs = []
        for (const [name, data] of [
          ['user', user],
          ['memory', notes],
        ]) {
          const wanted = String(limitDrafts[name] ?? '').trim()
          if (wanted === '' || !Number.isFinite(Number(wanted))) continue
          if (Number(wanted) !== Number(data?.usage?.limit ?? -1)) jobs.push([name, Number(wanted)])
        }
        if (!jobs.length) return
        setBusy(true)
        try {
          setError('')
          for (const [name, value] of jobs) {
            await api('/limits', { method: 'POST', body: JSON.stringify({ id: selected, target: name, limit: value }) })
          }
          setNotice('上限已保存')
          await refresh(selected)
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [selected, user, notes, limitDrafts, refresh])

      const revert = useCallback(() => {
        if (tab === 'user') setUser({ ...user, text: user.loaded })
        else setNotes({ ...notes, text: notes.loaded })
      }, [tab, user, notes])

      const create = useCallback(async () => {
        const name = draftName.trim()
        if (!name) {
          setError('先输入角色名')
          return
        }
        setBusy(true)
        try {
          setError('')
          const result = await api('/create', { method: 'POST', body: JSON.stringify({ name }) })
          setDraftName('')
          await refresh(result.persona.id)
          setSelected(result.persona.id)
          setTab('memory')
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [draftName, refresh])

      const saveRename = useCallback(async () => {
        const name = draftName.trim()
        if (!name || !selected) return
        setBusy(true)
        try {
          setError('')
          await api('/update', { method: 'POST', body: JSON.stringify({ id: selected, name }) })
          setRenaming(false)
          setDraftName('')
          await refresh(selected)
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [draftName, selected, refresh])

      const remove = useCallback(async () => {
        if (!window.confirm(T.confirmDelete)) return
        setBusy(true)
        try {
          const result = await api('/delete', { method: 'POST', body: JSON.stringify({ id: selected }) })
          setSelected(null)
          setNotice(result?.trashed ? `角色已删除，记忆移到了 ${result.trashed}` : '角色已删除（这个角色没有记忆目录）')
          await refresh(null)
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [selected, refresh])

      /** 把最久没被处理的一条搬进主题（人点了才动，先给预览）。 */
      const evictOldest = useCallback(async () => {
        const target = tab === 'user' ? 'user' : 'memory'
        const draft = target === 'user' ? user : notes
        const rows = draft.text ? draft.text.split(/\r?\n§\r?\n/).map((row) => row.trim()).filter(Boolean) : []
        if (!rows.length) return
        // 候选：有 meta 就挑 lastTouchedAt 最老的，否则退回第一条
        const details = Array.isArray(draft.details) ? draft.details : []
        let offset = 0
        let oldest = Infinity
        details.forEach((detail, index) => {
          const at = Date.parse(detail?.lastTouchedAt ?? detail?.createdAt ?? '')
          if (!Number.isFinite(at)) return
          if (at < oldest) {
            oldest = at
            offset = index
          }
        })
        const text = rows[offset] ?? rows[0]
        if (evictAsk !== text) {
          setEvictAsk(text)
          return
        }
        setBusy(true)
        try {
          setError('')
          const result = await api('/evict', {
            method: 'POST',
            body: JSON.stringify({ id: selected, target, which: text.slice(0, 40) }),
          })
          setEvictAsk(null)
          setNotice(`已移出到主题「${result.slug}」，原文没改，可以搬回`)
          await loadMemory(selected)
        } catch (problem) {
          setError(
            problem?.status === 404
              ? '宿主还在跑旧版插件（没有 /evict 路由）：重启一次 DSH 再试'
              : problem.message,
          )
        } finally {
          setBusy(false)
        }
      }, [tab, user, notes, selected, evictAsk, loadMemory])

      /** 把「移出-*」主题搬回常驻。 */
      const restoreEvicted = useCallback(
        async (slug) => {
          setBusy(true)
          try {
            setError('')
            await api('/evict', { method: 'POST', body: JSON.stringify({ id: selected, restore: true, slug }) })
            setNotice('已搬回常驻')
            await loadMemory(selected)
          } catch (problem) {
            setError(problem.message)
          } finally {
            setBusy(false)
          }
        },
        [selected, loadMemory],
      )

      /** 合并主题：点名一篇当源，先取相似候选。 */
      const startMerge = useCallback(
        async (slug) => {
          setMergeFrom(slug)
          setMergeQuery('')
          try {
            const result = await api(
              `/topic/similar?id=${encodeURIComponent(selected)}&slug=${encodeURIComponent(slug)}`,
            )
            setMergeCandidates(Array.isArray(result.candidates) ? result.candidates : [])
          } catch {
            setMergeCandidates([])
          }
        },
        [selected],
      )

      /** 把 mergeFrom 并进 into：正文追加、别名取并集、源归档。 */
      const applyMerge = useCallback(
        async (into) => {
          if (!mergeFrom || !into || into === mergeFrom) return
          setBusy(true)
          try {
            setError('')
            await api('/topic/merge', {
              method: 'POST',
              body: JSON.stringify({ id: selected, from: mergeFrom, into }),
            })
            setNotice(`已把「${mergeFrom}」并进「${into}」，原文都在，源已归档`)
            setMergeFrom(null)
            setMergeCandidates([])
            await loadMemory(selected)
          } catch (problem) {
            setError(problem.message)
          } finally {
            setBusy(false)
          }
        },
        [mergeFrom, selected, loadMemory],
      )

      /** 从回收站捡回一个角色：目录移回 personas/，索引快照写回名册。 */
      const restoreTrash = useCallback(
        async (name) => {
          setBusy(true)
          try {
            setError('')
            const result = await api('/restore', { method: 'POST', body: JSON.stringify({ name }) })
            const label = result?.persona?.name ?? result?.persona?.id ?? '角色'
            setNotice(
              result?.needsRebind
                ? `${label} 已恢复，但它没有工作区绑定，去「工作区」页绑一下才认领会话`
                : `${label} 已恢复`,
            )
            await refresh(result?.persona?.id ?? null)
            if (result?.persona?.id) await loadMemory(result.persona.id)
          } catch (problem) {
            setError(problem.message)
          } finally {
            setBusy(false)
          }
        },
        [refresh, loadMemory],
      )

      /** 彻底删除回收站里的一条：删了就回不来，所以界面上要点两次。 */
      const purgeTrashItem = useCallback(
        async (item) => {
          setBusy(true)
          try {
            setError('')
            await api('/purge', { method: 'POST', body: JSON.stringify({ name: item.name }) })
            setTrashItems((list) => (Array.isArray(list) ? list.filter((entry) => entry.name !== item.name) : list))
            setPurging(null)
            setNotice(`已永久删除「${item.label || item.id || item.name}」，无法恢复`)
          } catch (problem) {
            setError(
              problem?.status === 404
                ? '宿主还在跑旧版插件（没有 /purge 路由）：重启一次 DSH，或先用 pnpm trash --purge=<name>'
                : problem.message,
            )
          } finally {
            setBusy(false)
          }
        },
        [],
      )

      /** Bind one workspace the app already knows about, by its registry id. */
      const bindPicked = useCallback(async () => {
        if (!selected) return
        const item = picks.find((entry) => entry.id === pickId)
        if (!item) {
          setError('先在下拉里选一个工作区')
          return
        }
        setBusy(true)
        try {
          setError('')
          await api('/bind', { method: 'POST', body: JSON.stringify({ id: selected, workspaceId: item.id }) })
          setPickId('')
          await loadPicks()
          await refresh(selected)
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [picks, pickId, selected, refresh, loadPicks])

      /** Manual path, for a subdirectory that has no workspace record of its own. */
      const bind = useCallback(async () => {
        const workspace = draftPath.trim()
        if (!workspace) {
          setError('先输入工作区绝对路径')
          return
        }
        setBusy(true)
        try {
          setError('')
          await api('/bind', { method: 'POST', body: JSON.stringify({ id: selected, workspace }) })
          setDraftPath('')
          await loadPicks()
          await refresh(selected)
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [draftPath, selected, refresh, loadPicks])

      const unbind = useCallback(
        async (workspace) => {
          setBusy(true)
          try {
            await api('/unbind', { method: 'POST', body: JSON.stringify({ id: selected, workspace }) })
            await loadPicks()
            await refresh(selected)
          } catch (problem) {
            setError(problem.message)
          } finally {
            setBusy(false)
          }
        },
        [selected, refresh, loadPicks],
      )

      /** Merge the unclaimed pool into this persona, then empty the pool. */
      const adoptPool = useCallback(async () => {
        if (!selected) return
        const name = personas.find((entry) => entry.id === selected)?.name ?? selected
        const total = (pool?.user?.entries?.length ?? 0) + (pool?.memory?.entries?.length ?? 0)
        const ok = window.confirm(
          `把未认领池的 ${total} 条并进「${name}」？\n\n并进后池子清空，default 目录里不再保留这些条目；超过上限会整批拒绝、两个文件都不动。`,
        )
        if (!ok) return
        setBusy(true)
        try {
          setError('')
          const result = await api('/adopt', { method: 'POST', body: JSON.stringify({ id: selected }) })
          await loadPicks()
          await loadMemory(selected)
          await refresh(selected)
          setNotice(`已并入 ${result.added.user} 条用户画像、${result.added.memory} 条角色笔记。`)
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [selected, personas, pool, loadPicks, loadMemory, refresh])

      /** The unclaimed bucket is editable too: it is a normal memory file, just unnamed. */
      const openPoolEditor = useCallback(async (tier) => {
        setBusy(true)
        try {
          setError('')
          const data = await api(`/memory?id=default&target=${tier}`)
          setPoolDraft({ tier, text: data.content, limit: data.usage.limit })
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [])

      const savePoolDraft = useCallback(async () => {
        if (!poolDraft) return
        setBusy(true)
        try {
          setError('')
          await api('/memory', {
            method: 'POST',
            body: JSON.stringify({ id: 'default', target: poolDraft.tier, content: poolDraft.text }),
          })
          setPoolDraft(null)
          await loadPicks()
          setNotice('未认领池已保存。')
        } catch (problem) {
          setError(problem.message)
        } finally {
          setBusy(false)
        }
      }, [poolDraft, loadPicks])

      const header = h(
        'header',
        { className: 'dp-head' },
        h(
          'div',
          { className: 'dp-head-text' },
          renaming
            ? h(
                'div',
                { className: 'dp-rename' },
                h('input', {
                  className: 'dp-field',
                  value: draftName,
                  placeholder: T.nameHint,
                  autoFocus: true,
                  onChange: (event) => setDraftName(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') saveRename()
                    if (event.key === 'Escape') setRenaming(false)
                  },
                }),
                h('button', { className: 'dp-btn', 'data-tone': 'primary', onClick: saveRename, disabled: busy }, T.save),
                h('button', { className: 'dp-btn', onClick: () => setRenaming(false) }, '取消'),
              )
            : h('h1', { className: 'dp-title' }, current ? current.name : T.untitled),
          h('p', { className: 'dp-sub' }, binding ? `${T.subtitle} · ${binding}` : T.subtitle),
        ),
        h(
          'div',
          { className: 'dp-head-actions' },
          current
            ? h(
                'button',
                {
                  className: 'dp-btn',
                  onClick: () => {
                    setDraftName(current.name)
                    setRenaming(true)
                  },
                  disabled: busy,
                },
                T.rename,
              )
            : null,
          current ? h('button', { className: 'dp-btn', 'data-tone': 'danger', onClick: remove, disabled: busy }, T.remove) : null,
        ),
      )

      const tabs = h(
        'nav',
        { className: 'dp-tabs' },
        [
          ['memory', T.tabMemory],
          ['user', T.tabUser],
          ['review', T.tabReview],
          ['skills', T.tabSkills],
          ['projects', T.tabProjects],
        ].map(([key, label]) =>
          h(
            'button',
            {
              key,
              type: 'button',
              className: 'dp-tab',
              'data-active': tab === key ? '1' : '0',
              'aria-current': tab === key ? 'page' : undefined,
              onClick: () => setTab(key),
            },
            label,
          ),
        ),
        h('span', { className: 'dp-grow' }),
        // 只读：贴着"撤销/保存"这一组文档动作，而不是挤在页脚的读数里——它约束的
        // 是"谁能写这份文档"，不是容量数字。
        editing && policy
          ? h(
              'span',
              { className: 'dp-seal', title: '设为只读后 agent 不能写这一档；面板仍可编辑（policy.json 的 readOnly）' },
              h('span', { className: 'dp-seal-label' }, '只读'),
              ...[['user', '用户画像'], ['memory', '角色笔记'], ['topic', '主题库']].map(([key, text]) =>
                h(
                  'button',
                  {
                    key,
                    type: 'button',
                    className: 'dp-seal-item',
                    // 直接从这里读 policy，不放共享的 `sealed` 变量：共享变量在组件里
                    // 越早用越容易踩「先使用、后声明」的坑，而这一行用不到它。
                    // 注意：这行属性曾经被上一行注释吞掉，导致点击后没有任何视觉变化。
                    'data-sealed': (policy?.policy?.readOnly ?? []).includes(key) ? '1' : '0',
                    'aria-pressed': (policy?.policy?.readOnly ?? []).includes(key) ? 'true' : 'false',
                    onClick: () => toggleSeal(key),
                    disabled: busy,
                    title: (policy?.policy?.readOnly ?? []).includes(key)
                      ? `${text}已设为只读，点击恢复可写`
                      : `把${text}设为只读：agent 不可写，随时可恢复`,
                  },
                  text,
                ),
              ),
            )
          : null,
        editing
          ? h(
              React.Fragment,
              null,
              h('button', { className: 'dp-btn', onClick: revert, disabled: busy || !dirty }, T.revert),
              h('button', { className: 'dp-btn', 'data-tone': 'primary', onClick: save, disabled: busy || !dirty }, T.save),
            )
          : null,
      )

      const spine = h(
        'aside',
        { className: 'dp-spine' },
        h(
          'ol',
          { className: 'dp-index' },
          personas.map((persona) =>
            h(
              'li',
              { key: persona.id },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dp-index-item',
                  'data-active': persona.id === selected ? '1' : '0',
                  onClick: () => setSelected(persona.id),
                },
                // 名字就是名字：以前这一行前面挂「01/02」的槽位序号，读者会以为角色叫"一号"。
                h('span', { className: 'dp-index-body' }, h('span', { className: 'dp-index-name' }, persona.name), h('span', { className: 'dp-index-meta' }, `${persona.workspaces.length} 个工作区`)),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'dp-new' },
          h('input', {
            className: 'dp-field',
            value: draftName,
            placeholder: T.nameHint,
            onChange: (event) => setDraftName(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') create()
            },
          }),
          h('button', { className: 'dp-btn', onClick: create, disabled: busy }, T.newPersona),
        ),
      )

      let body
      if (!personas.length) {
        body = h('div', { className: 'dp-empty' }, state ? T.noPersonas : T.loading)
      } else if (tab === 'skills') {
        body = h(
          'div',
          { className: 'dp-skills' },
          current
            ? h(
                'div',
                { className: 'dp-sec-head' },
                h('h2', { className: 'dp-sec-title' }, '私有技能'),
                h('span', { className: 'dp-sec-meta' }, `${skills.length} 个 · 只对本角色可见`),
              )
            : null,
          skills.length
            ? h(
                'ul',
                { className: 'dp-skill-list' },
                skills.map((skill) =>
                  h(
                    'li',
                    { key: skill.path, className: 'dp-skill' },
                    h(
                      'div',
                      { className: 'dp-skill-text' },
                      h('span', { className: 'dp-skill-name' }, skill.name),
                      skill.description ? h('span', { className: 'dp-skill-desc' }, skill.description) : null,
                      h('code', { className: 'dp-skill-path' }, skill.path),
                    ),
                    h(
                      'div',
                      { className: 'dp-skill-act' },
                      h(
                        'select',
                        {
                          className: 'dp-field dp-skill-select',
                          value: moveTarget[skill.path] ?? '',
                          disabled: busy,
                          onChange: (event) => setMoveTarget({ ...moveTarget, [skill.path]: event.target.value }),
                        },
                        h('option', { value: '' }, '移到…'),
                        personas
                          .filter((entry) => entry.id !== selected)
                          .map((entry) => h('option', { key: entry.id, value: entry.id }, entry.name)),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dp-btn dp-btn-sm',
                          disabled: busy || !moveTarget[skill.path],
                          onClick: () => moveSkillTo(skill),
                        },
                        '移动',
                      ),
                    ),
                  ),
                ),
              )
            : h(
                'p',
                { className: 'dp-juris-empty' },
                '这个角色还没有私有技能。放进 personas/<角色>/skills/ 里即可，目录式（<名字>/SKILL.md）或平铺式（<名字>.md）都行。',
              ),
        )
      } else if (editing) {
        const draft = tab === 'user' ? user : notes
        const rows = splitRows(draft.text)
        const setDraftText = (text) => {
          const next = { ...draft, text }
          if (tab === 'user') setUser(next)
          else setNotes(next)
        }
        const updateRow = (index, value) => {
          const list = [...rows]
          list[index] = value
          setDraftText(joinRows(list))
        }
        const removeRow = (index) => {
          const list = [...rows]
          list.splice(index, 1)
          setDraftText(joinRows(list))
          setRowEdit(-1)
        }
        const moveRowBy = (index, delta) => setDraftText(joinRows(moveRow(rows, index, delta)))
        // 搜索只影响"看见哪几条"，下标仍然是原始位置，编辑/上移下移不会错位。
        const factNeedle = factQuery.trim().toLowerCase()
        const visibleRows = rows
          .map((row, index) => ({ row, index }))
          .filter(({ row }) => !factNeedle || row.toLowerCase().includes(factNeedle))
        const needle = topicQuery.trim().toLowerCase()
        const visibleTopics = needle
          ? topics.filter(
              (topic) =>
                String(topic.slug ?? '').toLowerCase().includes(needle) ||
                String(topic.summary ?? '').toLowerCase().includes(needle),
            )
          : topics
        // 合并候选：相似的排前面，其余按当前搜索过滤，最多列 20 条
        const mergeNeedle = mergeQuery.trim().toLowerCase()
        const mergeScores = new Map(mergeCandidates.map((item) => [item.slug, Number(item.score ?? 0)]))
        const mergeList = mergeFrom
          ? topics
              .filter((topic) => topic.slug !== mergeFrom)
              .filter(
                (topic) =>
                  !mergeNeedle ||
                  String(topic.slug ?? '').toLowerCase().includes(mergeNeedle) ||
                  String(topic.summary ?? '').toLowerCase().includes(mergeNeedle),
              )
              .sort((left, right) => (mergeScores.get(right.slug) ?? -1) - (mergeScores.get(left.slug) ?? -1))
              .slice(0, 20)
          : []

        /** 视图切换器：常驻 / 主题 / 已失效 / 回收站，一行，当前项带下划线。 */
        const viewBar = h(
          'div',
          { className: 'dp-views', role: 'tablist', 'aria-label': '记忆视图' },
          ...[
            ['resident', T.tabMemory === undefined ? '常驻' : T.viewResident, rows.length],
            ['topics', T.viewTopics, topics.length],
            ['history', T.viewHistory, history.length],
            ['trash', T.viewTrash, trashItems.length],
          ].map(([key, label, count]) =>
            h(
              'button',
              {
                key,
                type: 'button',
                role: 'tab',
                className: 'dp-view',
                'aria-selected': memView === key ? 'true' : 'false',
                onClick: () => setMemView(key),
              },
              label,
              h('b', null, String(count)),
            ),
          ),
        )

        const searchBar = (value, onChange, placeholder) =>
          h(
            'div',
            { className: 'dp-fact-search' },
            h('input', {
              className: 'dp-field',
              value,
              placeholder,
              onChange: (event) => onChange(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Escape') onChange('')
              },
            }),
          )

        const residentView = h(
          'section',
          { className: 'dp-sheet' },
          entryMode === 'entries'
            ? h(
                React.Fragment,
                null,
                searchBar(factQuery, setFactQuery, '在这一档里找…'),
                h(
                  'ul',
                  { className: 'dp-facts' },
                  visibleRows.length
                    ? visibleRows.map(({ row, index }) => {
                        const detail = draft.details?.[index] ?? null
                        const over = row.length > ENTRY_CAP
                        const age = detail?.lastTouchedAt ? daysSince(detail.lastTouchedAt) : null
                        return h(
                          'li',
                          {
                            className: 'dp-fact',
                            key: index,
                            'data-stale': age !== null && age > 90 ? '1' : '0',
                          },
                          rowEdit === index
                            ? h('textarea', {
                                className: 'dp-field dp-fact-input',
                                value: row,
                                autoFocus: true,
                                rows: 3,
                                onChange: (event) => updateRow(index, event.target.value),
                                onKeyDown: (event) => {
                                  if (event.key === 'Enter' && !event.shiftKey) {
                                    event.preventDefault()
                                    setRowEdit(-1)
                                  }
                                  if (event.key === 'Escape') setRowEdit(-1)
                                },
                              })
                            : h(
                                'p',
                                {
                                  className: 'dp-fact-text',
                                  'data-over': over ? '1' : '0',
                                  onClick: () => setRowEdit(index),
                                },
                                over ? `${row.slice(0, 80)}…（${row.length} 字，超过 ${ENTRY_CAP}）` : row,
                              ),
                          h(
                            'div',
                            { className: 'dp-fact-sub' },
                            h('span', { className: 'dp-fact-meta' }, detail && !dirty ? factMeta(detail) : ''),
                            // 「为什么成立 / 什么时候用」只在有记录时出现；它来自 meta，不占正文配额。
                            detail && !dirty && (detail.why || detail.apply)
                              ? h(
                                  'span',
                                  { className: 'dp-fact-why' },
                                  [
                                    detail.why ? `为什么：${detail.why}` : '',
                                    detail.apply ? `何时用：${detail.apply}` : '',
                                  ]
                                    .filter(Boolean)
                                    .join('　'),
                                )
                              : null,
                            h(
                              'span',
                              { className: 'dp-fact-acts' },
                              h('button', { type: 'button', onClick: () => setRowEdit(index) }, '编辑'),
                              h('button', { type: 'button', disabled: index === 0, onClick: () => moveRowBy(index, -1) }, '↑'),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  disabled: index === rows.length - 1,
                                  onClick: () => moveRowBy(index, 1),
                                },
                                '↓',
                              ),
                              h('button', { type: 'button', className: 'danger', onClick: () => removeRow(index) }, '删除'),
                            ),
                          ),
                        )
                      })
                    : h(
                        'li',
                        { className: 'dp-fact dp-fact-empty' },
                        factNeedle ? '没有匹配的条目（Esc 清空搜索）' : '还没有条目。点下面「+ 添加一条」开始。',
                      ),
                ),
                h(
                  'div',
                  { className: 'dp-sheet-foot' },
                  h(
                    'button',
                    { type: 'button', className: 'dp-sheet-add', onClick: () => setDraftText(joinRows([...rows, ''])) },
                    '+ 添加一条',
                  ),
                  // 满了才会出现：把最久没被处理的一条搬到主题（先预览、再确认）
                  tabNearFull
                    ? h(
                        React.Fragment,
                        null,
                        h(
                          'button',
                          { type: 'button', className: 'dp-sheet-add dp-evict', onClick: evictOldest, disabled: busy },
                          evictAsk ? `确认移出：${evictAsk.slice(0, 16)}…` : '移出最久未用',
                        ),
                        evictAsk
                          ? h('button', { type: 'button', className: 'dp-link', onClick: () => setEvictAsk(null) }, '取消')
                          : null,
                      )
                    : null,
                  h(
                    'button',
                    { type: 'button', className: 'dp-link dp-sheet-mode', onClick: () => changeEntryMode('text') },
                    '整份文本',
                  ),
                ),
              )
            : h(
                React.Fragment,
                null,
                h('textarea', {
                  className: 'dp-manuscript',
                  value: draft.text,
                  spellCheck: false,
                  'aria-label': tab === 'user' ? T.tabUser : T.tabMemory,
                  onChange: (event) => setDraftText(event.target.value),
                }),
                h(
                  'div',
                  { className: 'dp-sheet-foot' },
                  h(
                    'button',
                    { type: 'button', className: 'dp-link dp-sheet-mode', onClick: () => changeEntryMode('entries') },
                    '逐条看',
                  ),
                ),
              ),
          h('div', { className: 'dp-caps' }, ...capRow(
            [
              ['user', T.tabUser, { ...user, disabled: busy }],
              ['memory', T.tabMemory, { ...notes, disabled: busy }],
            ],
            limitDrafts,
            (key, value) => setLimitDrafts({ ...limitDrafts, [key]: value }),
          ),
          // 底部按钮只管上限。位置**始终占着**（改前改后都不跳动），没改时隐藏。
          h(
            'button',
            {
              type: 'button',
              className: 'dp-btn dp-btn-sm dp-cap-save',
              'data-tone': 'primary',
              'data-hidden': limitDirty ? '0' : '1',
              'aria-hidden': limitDirty ? 'false' : 'true',
              onClick: saveLimits,
              disabled: busy || !limitDirty,
            },
            '保存上限',
          ),
          ),
        )

        const topicsView = h(
          'section',
          { className: 'dp-sheet' },
          mergeFrom
            ? h(
                React.Fragment,
                null,
                h(
                  'div',
                  { className: 'dp-sheet-foot' },
                  h('span', { className: 'dp-fact-meta' }, `把「${mergeFrom}」并进哪一篇？`),
                  h(
                    'button',
                    { type: 'button', className: 'dp-link dp-sheet-mode', onClick: () => setMergeFrom(null) },
                    '取消',
                  ),
                ),
                searchBar(mergeQuery, setMergeQuery, '搜索目标主题（候选按相似度排前面）'),
                h(
                  'ul',
                  { className: 'dp-facts' },
                  mergeList.length
                    ? mergeList.map((topic, index) =>
                        h(
                          'li',
                          { className: 'dp-fact', key: topic.slug },
                          h(
                            'div',
                            { className: 'dp-fact-sub' },
                            h(
                              'button',
                              { type: 'button', className: 'dp-link dp-topic-open', onClick: () => openTopic(topic.slug) },
                              topic.slug,
                            ),
                            index < mergeCandidates.length
                              ? h('span', { className: 'dp-fact-meta' }, `相似 ${Number(mergeCandidates[index]?.score ?? 0).toFixed(2)}`)
                              : null,
                            h('span', { className: 'dp-fact-meta' }, topic.summary || '(无摘要)'),
                            h(
                              'span',
                              { className: 'dp-fact-acts' },
                              h(
                                'button',
                                { type: 'button', disabled: busy, onClick: () => applyMerge(topic.slug) },
                                '并进这篇',
                              ),
                            ),
                          ),
                        ),
                      )
                    : h('li', { className: 'dp-fact dp-fact-empty' }, '没有可选的目标'),
                ),
              )
            : h(
                React.Fragment,
                null,
                searchBar(topicQuery, setTopicQuery, '搜索主题（slug 或摘要）'),
                h(
                  'ul',
                  { className: 'dp-facts' },
                  visibleTopics.length
                    ? visibleTopics.map((topic) =>
                        h(
                          'li',
                          { className: 'dp-fact', key: topic.slug },
                          h(
                            'div',
                            { className: 'dp-fact-sub' },
                            h(
                              'button',
                              { type: 'button', className: 'dp-link dp-topic-open', onClick: () => openTopic(topic.slug) },
                              topic.slug,
                            ),
                            h('span', { className: 'dp-fact-meta' }, topic.summary || '(无摘要)'),
                            h(
                              'span',
                              { className: 'dp-fact-acts' },
                              h('span', { className: 'dp-fact-meta' }, `${topic.chars} 字符`),
                              String(topic.slug).startsWith('移出-')
                                ? h(
                                    'button',
                                    { type: 'button', disabled: busy, onClick: () => restoreEvicted(topic.slug) },
                                    '搬回常驻',
                                  )
                                : null,
                              h('button', { type: 'button', disabled: busy, onClick: () => startMerge(topic.slug) }, '合并到…'),
                              archiving === topic.slug
                                ? h(
                                    React.Fragment,
                                    null,
                                    h('button', { type: 'button', className: 'danger', onClick: () => archive(topic.slug) }, '确认归档'),
                                    h('button', { type: 'button', onClick: () => setArchiving(null) }, '取消'),
                                  )
                                : h('button', { type: 'button', onClick: () => setArchiving(topic.slug) }, '归档'),
                            ),
                          ),
                        ),
                      )
                    : h('li', { className: 'dp-fact dp-fact-empty' }, needle ? '没有匹配的主题' : '还没有主题；写满常驻后会转存到这里。'),
                ),
              ),
        )

        const historyViewList = h(
          'section',
          { className: 'dp-sheet' },
          searchBar(topicQuery, setTopicQuery, '搜索失效条目…'),
          h(
            'ul',
            { className: 'dp-facts' },
            history.length
              ? history
                  .filter((record) => !needle || String(record.preview ?? '').toLowerCase().includes(needle))
                  .slice(0, historyShown)
                  .map((record) =>
                    h(
                      'li',
                      { className: 'dp-fact', key: record.hash },
                      h(
                        'div',
                        { className: 'dp-fact-sub' },
                        // 状态只在"被推翻/到期"时出现；"删除"是这屏的常态，不写。
                        historyStatus(record)
                          ? h('span', { className: 'dp-fact-status' }, historyStatus(record))
                          : null,
                        // 正文就是入口：点它看整条原文（原来正文不可点，左边挤成「已…」的小钮和右边「查看」各点一下，三个目标一件事）。
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dp-topic-open dp-history-open',
                            onClick: () => setHistoryView(record),
                          },
                          record.preview || record.hash,
                        ),
                        h('span', { className: 'dp-fact-meta dp-fact-when' }, String(record.invalidAt || record.expiresAt || '').slice(0, 10)),
                      ),
                    ),
                  )
              : h('li', { className: 'dp-fact dp-fact-empty' }, '还没有失效记录。'),
          ),
          history.length > historyShown
            ? h(
                'div',
                { className: 'dp-sheet-foot' },
                h(
                  'button',
                  { type: 'button', className: 'dp-sheet-add', onClick: () => setHistoryShown(historyShown + 50) },
                  `再显示 50 条（共 ${history.length}）`,
                ),
              )
            : null,
          history.length
            ? h(
                'p',
                { className: 'dp-topic-meta' },
                '只列最近若干条；更早的失效条目已归档到 memory/archive/removed.jsonl（只追加，不删）。',
              )
            : null,
        )

        const trashView = h(
          'section',
          { className: 'dp-sheet' },
          h(
            'ul',
            { className: 'dp-facts' },
            trashItems.length
              ? trashItems.map((item) =>
                  h(
                    'li',
                    { className: 'dp-fact', key: item.name, title: item.path ?? '' },
                    h(
                      'div',
                      { className: 'dp-fact-sub' },
                      h('span', { className: 'dp-fact-text dp-topic-open' }, item.label || item.id),
                      h('span', { className: 'dp-fact-meta' }, `${String(item.deletedAt).slice(0, 10)} 删除`),
                      h(
                        'span',
                        { className: 'dp-fact-acts' },
                        h('button', { type: 'button', disabled: busy, onClick: () => restoreTrash(item.name) }, '恢复'),
                        purging === item.name
                          ? h(
                              React.Fragment,
                              null,
                              h(
                                'button',
                                { type: 'button', className: 'danger', disabled: busy, onClick: () => purgeTrashItem(item) },
                                '确认彻底删除',
                              ),
                              h('button', { type: 'button', onClick: () => setPurging(null) }, '取消'),
                            )
                          : h(
                              'button',
                              { type: 'button', className: 'danger', disabled: busy, onClick: () => setPurging(item.name) },
                              '彻底删除',
                            ),
                      ),
                    ),
                  ),
                )
              : h('li', { className: 'dp-fact dp-fact-empty' }, '回收站是空的。删除的角色会先来这里，不硬删。'),
          ),
        )

        body = h(
          'div',
          { className: 'dp-doc-col' },
          historyView
            ? h(
                'div',
                { className: 'dp-topic-read' },
                h(
                  'div',
                  { className: 'dp-topic-head' },
                  h(
                    'h2',
                    { className: 'dp-sec-title' },
                    historyView.status === 'superseded' ? '已被推翻' : historyView.status === 'removed' ? '已删除' : '已到期',
                  ),
                  h('button', { type: 'button', className: 'dp-link', onClick: () => setHistoryView(null) }, '返回'),
                ),
                h('pre', { className: 'dp-topic-body' }, historyView.preview || '(没有留下预览)'),
                h(
                  'p',
                  { className: 'dp-topic-meta' },
                  [
                    `记录 ${historyView.hash}`,
                    historyView.invalidAt ? `失效于 ${whenText(historyView.invalidAt)}` : '',
                    // "有效期至"只在条目今天还注入时才有意义（它说明哪天起不再注入）。
                    // 已经删掉/被顶替的记录写这行只会让人以为"它还有效到明年"。
                    historyView.status === 'active' && historyView.expiresAt
                      ? `有效期至 ${whenText(historyView.expiresAt)}`
                      : '',
                    historyView.supersededBy ? `被 ${historyView.supersededBy} 顶替` : '',
                  ]
                    .filter(Boolean)
                    .join(' · '),
                ),
              )
            : topicView
              ? h(
                  'div',
                  { className: 'dp-topic-read' },
                  h(
                    'div',
                    { className: 'dp-topic-head' },
                    h('h2', { className: 'dp-sec-title' }, topicView.slug),
                    topicDraft
                      ? h(
                          React.Fragment,
                          null,
                          h('button', { type: 'button', className: 'dp-btn', onClick: saveTopic, disabled: busy }, '保存'),
                          h('button', { type: 'button', className: 'dp-link', onClick: () => setTopicDraft(null) }, '撤销'),
                        )
                      : h(
                          React.Fragment,
                          null,
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dp-link',
                              onClick: () => setTopicDraft({ summary: topicView.summary ?? '', body: topicView.body ?? '' }),
                            },
                            '编辑',
                          ),
                          h('button', { type: 'button', className: 'dp-link', onClick: () => setTopicView(null) }, '返回'),
                        ),
                  ),
                  topicDraft
                    ? h(
                        React.Fragment,
                        null,
                        h('input', {
                          className: 'dp-field dp-topic-summary-field',
                          value: topicDraft.summary,
                          placeholder: '一句话摘要（召回时先看到它）',
                          onChange: (event) => setTopicDraft({ ...topicDraft, summary: event.target.value }),
                        }),
                        h('textarea', {
                          className: 'dp-field dp-topic-body-field',
                          value: topicDraft.body,
                          spellCheck: false,
                          onChange: (event) => setTopicDraft({ ...topicDraft, body: event.target.value }),
                        }),
                        h('p', { className: 'dp-topic-meta' }, `${String(topicDraft.body ?? '').length} 字符`),
                      )
                    : h(
                        React.Fragment,
                        null,
                        topicView.summary ? h('p', { className: 'dp-topic-summary' }, topicView.summary) : null,
                        h('pre', { className: 'dp-topic-body' }, topicView.body),
                        h('p', { className: 'dp-topic-meta' }, `${topicView.chars} 字符 · ${topicView.updated || '未记录时间'} · ${topicView.path}`),
                      ),
                )
              : h(
                  React.Fragment,
                  null,
                  viewBar,
                  memView === 'topics' ? topicsView : memView === 'history' ? historyViewList : memView === 'trash' ? trashView : residentView,
                ),
        )

      } else if (tab === 'review') {
        const rows = review
          .slice()
          .reverse()
          .filter((record) => filter === 'all' || statusOf(record) === filter)

        body = h(
          'div',
          { className: 'dp-review' },
          h(
            'div',
            { className: 'dp-filters', role: 'tablist', 'aria-label': '按结果筛选' },
            [
              ['all', '全部'],
              ['written', '已写入'],
              ['partial', '部分写入'],
              ['rejected', '被拒'],
              ['no-change', '无改动'],
              ['skipped', '跳过'],
              ['failed', '失败'],
            ].map(([key, label]) =>
              h(
                'button',
                {
                  key,
                  type: 'button',
                  className: 'dp-filter',
                  'data-active': filter === key ? '1' : '0',
                  onClick: () => setFilter(key),
                },
                label,
              ),
            ),
            h('span', { className: 'dp-grow' }),
            h('span', { className: 'dp-filter-count' }, `共 ${review.length} 条`),
          ),
          h(
            'div',
            { className: 'dp-ledger' },
            rows.length
              ? rows.map((record, index) => {
                  const key = `${record.at ?? index}`
                  const open = expanded[key] === true
                  const ops = Array.isArray(record.ops) ? record.ops : []
                  return h(
                    'article',
                    { className: 'dp-entry', key, 'data-open': open ? '1' : '0' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dp-entry-head',
                        'aria-expanded': open ? 'true' : 'false',
                        onClick: () => setExpanded({ ...expanded, [key]: !open }),
                      },
                      h('span', { className: 'dp-stamp', 'data-tone': statusTone(record) }, statusLabel(record)),
                      h('time', { className: 'dp-entry-time' }, localTime(record.at)),
                      record.source && record.source.text
                        ? h(
                            'span',
                            { className: 'dp-entry-source', 'data-tone': record.source.tone || '', title: record.source.title || '' },
                            record.source.text,
                          )
                        : null,
                      record.ms ? h('span', { className: 'dp-entry-time' }, `${Math.round(record.ms / 100) / 10}s`) : null,
                      h('span', { className: 'dp-entry-summary' }, ops.length ? ops.map((op) => opText(op)).join('；') : record.note === 'no-ops' ? T.noteNoOps : record.note === 'no-user-message' ? T.noteNoUser : record.reason === 'no-model' ? T.noteNoModel : ''),
                      h('span', { className: 'dp-grow' }),
                      Array.isArray(record.applied) && record.applied.length
                        ? h('span', { className: 'dp-entry-meta' }, record.applied.map((entry) => `${entry.target} × ${entry.count}`).join('，'))
                        : null,
                      h('span', { className: 'dp-caret', 'data-open': open ? '1' : '0' }, '›'),
                    ),
                    open
                      ? h(
                          'div',
                          { className: 'dp-entry-body' },
                          ops.length
                            ? ops.map((op, opIndex) =>
                                h(
                                  'div',
                                  { className: 'dp-op', key: opIndex },
                                  h('span', { className: 'dp-op-sym', 'data-action': op.action }, op.action === 'add' ? '+' : op.action === 'patch' ? '~' : '−'),
                                  h('span', { className: 'dp-op-target' }, op.target === 'user' ? T.tabUser : T.tabMemory),
                                  h(
                                    'span',
                                    { className: 'dp-op-text' },
                                    op.action === 'remove' ? op.old_text ?? '' : op.content ?? '',
                                  ),
                                  h(
                                    'button',
                                    {
                                      type: 'button',
                                      className: 'dp-op-copy',
                                      onClick: () => {
                                        const text = op.action === 'remove' ? op.old_text ?? '' : op.content ?? ''
                                        if (navigator.clipboard) navigator.clipboard.writeText(text)
                                      },
                                    },
                                    '复制',
                                  ),
                                ),
                              )
                            : h('p', { className: 'dp-entry-note' }, '这一轮没有留下可查看的改动。'),
                          Array.isArray(record.rejected) && record.rejected.length
                            ? h('p', { className: 'dp-entry-note', 'data-tone': 'bad' }, record.rejected.map((entry) => `${entry.target}: ${entry.error}`).join('；'))
                            : null,
                          record.model ? h('p', { className: 'dp-entry-note' }, `模型 ${record.model.provider}/${record.model.model}`) : null,
                        )
                      : null,
                  )
                })
              : h('div', { className: 'dp-empty' }, T.noReview),
          ),
        )
      } else {
        const bound = current ? current.workspaces : []
        const pathKey = (value) => String(value ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
        const boundKeys = new Set(bound.map(pathKey))
        const candidates = picks.filter((item) => !boundKeys.has(pathKey(item.path)))
        const picked = candidates.find((item) => item.id === pickId)
        const boundSessions = picks
          .filter((item) => boundKeys.has(pathKey(item.path)))
          .reduce((sum, item) => sum + (Number(item.sessions) || 0), 0)
        const owner = current ? current.name : ''
        /** Split the claim boundary: ancestry is context, the tail segment is the actual territory. */
        const splitTail = (value) => {
          const text = String(value ?? '')
          const cut = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'))
          return cut < 0 ? { head: '', tail: text } : { head: text.slice(0, cut + 1), tail: text.slice(cut + 1) }
        }
        const overlaps = (workspace) => bound.some((other) => other !== workspace && pathKey(workspace).startsWith(`${pathKey(other)}/`))
        const poolEntries = pool && !pool.empty
          // 接口回来的是 {text, hash, origin}；这里只要文本。
          ? [...(pool.user?.entries ?? []), ...(pool.memory?.entries ?? [])].map((entry) =>
              typeof entry === 'string' ? entry : String(entry?.text ?? ''),
            )
          : []
        const poolChars = (pool?.user?.usage?.used ?? 0) + (pool?.memory?.usage?.used ?? 0)

        body = h(
          'div',
          { className: 'dp-juris' },
          poolEntries.length
            ? h(
                'section',
                { className: 'dp-pool' },
                h(
                  'div',
                  { className: 'dp-sec-head dp-sec-head-unfiled' },
                  h('h2', { className: 'dp-sec-title' }, '未认领池'),
                  h('span', { className: 'dp-sec-meta dp-sec-meta-warn' }, `${poolEntries.length} 条 · ${poolChars} 字符`),
                  h(
                    'button',
                    { type: 'button', className: 'dp-btn dp-btn-sm', onClick: adoptPool, disabled: busy || !selected },
                    `并入「${owner}」`,
                  ),
                ),
                h(
                  'p',
                  { className: 'dp-pool-note' },
                  '工作区没绑角色时，那边的会话把记忆写进这里：所有未绑定的项目混在同一份，面板平时看不到它。',
                ),
                ...['user', 'memory'].map((tier) => {
                  const entries = pool?.[tier]?.entries ?? []
                  const editing = poolDraft && poolDraft.tier === tier
                  if (!entries.length && !editing) return null
                  return h(
                    'div',
                    { key: tier, className: 'dp-pool-tier' },
                    h(
                      'div',
                      { className: 'dp-pool-tier-head' },
                      h('span', { className: 'dp-pool-tier-name' }, tier === 'user' ? '用户画像' : '角色笔记'),
                      h('span', { className: 'dp-pool-tier-count' }, `${entries.length} 条`),
                      editing
                        ? null
                        : h(
                            'button',
                            { type: 'button', className: 'dp-link', onClick: () => openPoolEditor(tier), disabled: busy },
                            '编辑',
                          ),
                    ),
                    // 每条写明出处：不写来源的记忆，没法判断该不该留。
                    editing
                      ? null
                      : h(
                          'ul',
                          { className: 'dp-pool-list' },
                          entries.map((entry, index) =>
                            h(
                              'li',
                              { className: 'dp-pool-item', key: entry.hash ?? index },
                              h('span', { className: 'dp-pool-text' }, String(entry.text ?? entry)),
                              h('span', { className: 'dp-pool-origin' }, originLabel(entry.origin)),
                            ),
                          ),
                        ),
                    editing
                      ? h(
                          'div',
                          { className: 'dp-pool-edit' },
                          h('textarea', {
                            className: 'dp-pool-area',
                            value: poolDraft.text,
                            spellCheck: false,
                            onChange: (event) => setPoolDraft({ ...poolDraft, text: event.target.value }),
                          }),
                          h(
                            'div',
                            { className: 'dp-pool-edit-bar' },
                            h('span', { className: 'dp-pool-usage' }, `${poolDraft.text.length} / ${poolDraft.limit} 字符`),
                            h('button', { type: 'button', className: 'dp-btn dp-btn-sm', onClick: () => setPoolDraft(null) }, '撤销'),
                            h(
                              'button',
                              { type: 'button', className: 'dp-btn dp-btn-sm', 'data-tone': 'primary', onClick: savePoolDraft, disabled: busy },
                              '保存',
                            ),
                          ),
                        )
                      : null,
                  )
                }),
                pool.workspaces && pool.workspaces.length
                  ? h(
                      'p',
                      { className: 'dp-pool-note dp-pool-note-quiet' },
                      `还有 ${pool.workspaces.length} 个工作区没认领：${pool.workspaces.map((item) => item.title).join('、')}。`,
                    )
                  : null,
              )
            : null,
          h(
            'div',
            { className: 'dp-sec-head' },
            h('h2', { className: 'dp-sec-title' }, '管辖范围'),
            h('span', { className: 'dp-sec-meta' }, `${bound.length} 处 · ${boundSessions} 个会话`),
          ),
          bound.length
            ? h(
                'ul',
                { className: 'dp-deeds' },
                bound.map((workspace) => {
                  const hit = picks.find((item) => pathKey(item.path) === pathKey(workspace))
                  const parts = splitTail(workspace)
                  const nested = overlaps(workspace)
                  return h(
                    'li',
                    { key: workspace, className: 'dp-deed', 'data-nested': nested ? '1' : '0' },
                    h(
                      'div',
                      { className: 'dp-deed-line' },
                      nested ? h('span', { className: 'dp-deed-branch', 'aria-hidden': true }, '└') : null,
                      h('span', { className: 'dp-deed-name' }, hit ? hit.title : parts.tail),
                      hit && hit.sessions ? h('span', { className: 'dp-deed-count' }, `${hit.sessions} 个会话`) : null,
                      h('button', { type: 'button', className: 'dp-btn dp-deed-unbind', onClick: () => unbind(workspace), disabled: busy }, '解绑'),
                    ),
                    h(
                      'p',
                      { className: 'dp-deed-path' },
                      parts.head ? h('span', { className: 'dp-deed-head' }, parts.head) : null,
                      h('strong', null, parts.tail),
                    ),
                    nested ? h('p', { className: 'dp-deed-note' }, '落在上一处目录之内；两边都能命中时，这一处算。') : null,
                  )
                }),
              )
            : h(
                'p',
                { className: 'dp-juris-empty' },
                '还没有认领任何目录。这个角色的会话只在它管辖的目录里出现。',
              ),
          h(
            'div',
            { className: 'dp-sec-head dp-sec-head-claim' },
            h('h2', { className: 'dp-sec-title' }, '可以认领的工作区'),
            h('span', { className: 'dp-sec-meta' }, pickSource === 'storage' ? '读自 workspace.json' : '选一行，再确认'),
          ),
          candidates.length
            ? h(
                'ul',
                { className: 'dp-cands' },
                candidates.map((item) =>
                  h(
                    'li',
                    { key: item.id },
                    h(
                      'button',
                      {
                        type: 'button',
                        'aria-current': pickId === item.id ? 'true' : 'false',
                        className: 'dp-cand',
                        'data-picked': pickId === item.id ? '1' : '0',
                        onClick: () => setPickId(item.id),
                      },
                      h(
                        'span',
                        { className: 'dp-cand-text' },
                        h('span', { className: 'dp-cand-name' }, item.title),
                        h('span', { className: 'dp-cand-path' }, item.path),
                      ),
                      h(
                        'span',
                        { className: 'dp-cand-tags' },
                        item.boundTo && item.boundTo !== selected
                          ? h('span', { className: 'dp-cand-owner' }, item.boundName || item.boundTo)
                          : null,
                        item.sessions ? h('span', { className: 'dp-cand-count' }, `${item.sessions} 个会话`) : null,
                      ),
                    ),
                  ),
                ),
              )
            : h('p', { className: 'dp-juris-empty' }, '应用里的工作区都认领完了。要细分到子目录，用下面的手动路径。'),
          picked
            ? h(
                'div',
                { className: 'dp-juris-act' },
                h(
                  'p',
                  { className: 'dp-juris-act-hint' },
                  picked.boundTo && picked.boundTo !== selected
                    ? `会从「${picked.boundName || picked.boundTo}」名下移走，记忆留在原角色那里。`
                    : `认领后，这个目录和它下面的子目录都用「${owner}」的记忆。`,
                ),
                h(
                  'button',
                  { type: 'button', className: 'dp-btn', 'data-tone': 'primary', onClick: bindPicked, disabled: busy || !selected },
                  picked.boundTo && picked.boundTo !== selected ? '改绑' : '认领',
                ),
              )
            : null,
          h(
            'div',
            { className: 'dp-footnote' },
            h(
              'p',
              null,
              '匹配按最长前缀：更深的目录可以单独改绑，命中更具体的那一处算。例如认领了项目根目录之后，子目录里的会话也归它；把子目录单独认领给别的角色，那里就归后者。',
            ),
            manual
              ? h(
                  'div',
                  { className: 'dp-manual' },
                  h('input', {
                    className: 'dp-field',
                    placeholder: T.pathHint,
                    value: draftPath,
                    onChange: (event) => setDraftPath(event.target.value),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') bind()
                    },
                  }),
                  h('button', { type: 'button', className: 'dp-btn', onClick: bind, disabled: busy }, '认领'),
                  h('button', { type: 'button', className: 'dp-link', onClick: () => setManual(false) }, '收起'),
                )
              : h(
                  'button',
                  { type: 'button', className: 'dp-link', onClick: () => setManual(true) },
                  '手动指定子目录',
                ),
          ),
        )
      }

      /**
       * Recall in the footer as a quiet ledger cell. The wording and the tooltip come
       * from the host's /health read model (`lib/client/recall-readout.js`), so the
       * panel and `pnpm health` describe the same turn the same way; no badge, no dot,
       * and the only alarm state is the existing warn tone.
       */
      const readout = health?.readout ?? null

      const footer = h(
        'footer',
        { className: 'dp-foot' },
        editing
          ? h(
              React.Fragment,
              null,
              // 容量与上限都挪到编辑页底部那行细线里：页脚只留"召回"和"保存态"。
              readout && readout.label
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'dp-foot-state dp-foot-btn',
                      title: recallTurns.length ? `${readout.title}\n点击查看最近几轮召回的原文` : readout.title,
                      'data-tone': readout.tone,
                      'aria-expanded': recallOpen ? 'true' : 'false',
                      onClick: () => setRecallOpen(!recallOpen),
                    },
                    readout.label,
                  )
                : null,
              // 满没满看底部那条 2px 细线上的琥珀刻线，不再用一句话提醒。

              h('span', { className: 'dp-foot-state', 'data-dirty': dirty ? '1' : '0' }, dirty ? T.dirty : T.saved),
              // 页脚不再显示原始路径：路径里是内部 id（老角色还是 slot-1 这种），读者会以为角色叫"一号"。
              // 完整路径留在 title 里，需要时悬停即可看到。
              h(
                'code',
                { className: 'dp-foot-path', title: activeDraft.file },
                current ? `${current.name} · ${tab === 'user' ? 'user.md' : 'memory.md'}` : '',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dp-link dp-locale',
                  title: '切换界面语言 / Switch UI language',
                  onClick: () => {
                    const next = locale === 'zh' ? 'en' : 'zh'
                    setLocale(next)
                    try {
                      window.localStorage?.setItem(localeKey, next)
                    } catch {
                      /* private mode: the choice just does not persist */
                    }
                  },
                },
                locale === 'zh' ? 'EN' : '中文',
              ),
            )
          : h('span', { className: 'dp-foot-state' }, tab === 'review' ? `${review.length} 条记录` : `${current ? current.workspaces.length : 0} 个工作区`),
      )

      return h(
        React.Fragment,
        null,
        h('style', null, styles),
        h(
          'div',
          {
            className: 'dp-root',
            ref: rootRef,
            // 宿主给的高度不一定等于"剩给我的高度"（会话视图上面还有 40px 的 Tab 栏）。
            // 量出自己离窗口顶部的距离，把这部分扣掉，底部容量条与页脚才不会被挤出去。
            style: availHeight ? { height: `${availHeight}px`, maxHeight: `${availHeight}px` } : null,
          },
          header,
          tabs,
          error ? h('p', { className: 'dp-error', role: 'alert' }, error) : null,
          notice ? h('p', { className: 'dp-notice', role: 'status' }, notice) : null,
          h('div', { className: 'dp-main' }, h('section', { className: 'dp-doc' }, body), hideSpine ? null : spine),
          // 召回原文：页脚读数点开后展开，回答"这一轮到底给了模型什么"。
          recallOpen
            ? h(
                'section',
                { className: 'dp-recall-strip' },
                recallTurns.length
                  ? recallTurns
                      .slice()
                      .reverse()
                      .map((turn, index) =>
                        h(
                          'div',
                          { className: 'dp-recall-row', key: `${turn.at ?? index}` },
                          h(
                            'div',
                            { className: 'dp-recall-head' },
                            h('span', null, `#${turn.turn ?? '?'}`),
                            h('span', null, String(turn.outcome ?? '')),
                            h('span', null, `${turn.chars ?? 0} 字符`),
                            turn.slices ? h('span', null, `${turn.slices} 片段`) : null,
                          ),
                          h('pre', { className: 'dp-recall-body' }, String(turn.block ?? '（这一轮没有留下块）')),
                        ),
                      )
                  : h('p', { className: 'dp-recall-empty' }, '还没有召回记录：先在绑定的工作区里聊一轮。'),
              )
            : null,
          footer,
        ),
      )
    }

    const styles = [
      // container-type：面板被两处宿主复用（侧边栏 main / 会话「角色」视图），
      // 两处容器宽度不同。断点按**容器**算，同一套规则在两边都成立。
      // max-height:100dvh + overflow:hidden：宿主不给确定高度时（会话视图那种），
      // 面板不再按内容无限拉长——记忆区自己滚动，底部容量条与页脚留在视口内。
      '.dp-root{position:relative;display:flex;flex-direction:column;height:100%;max-height:100dvh;min-height:0;overflow:hidden;container-type:inline-size;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px}',
      '.dp-head{display:flex;align-items:flex-start;gap:16px;padding:22px 28px 12px}',
      '.dp-head-text{flex:1;min-width:0}',
      '.dp-title{margin:0;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:21px;font-weight:600;line-height:1.25;letter-spacing:.01em}',
      '.dp-sub{margin:4px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.dp-doc-col{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;overflow:hidden}',
      '.dp-topic-strip{border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:6px}',
      '.dp-topic-toggle{display:flex;align-items:baseline;gap:8px;border:0;background:none;padding:0;font:inherit;font-size:11.5px;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.dp-topic-toggle:hover{color:var(--dsw-alias-brand-primary)}',
      '.dp-topic-caret{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}',
      '.dp-topic-list{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;max-height:168px;overflow:auto}',
      '.dp-topic-filter{width:100%;margin:6px 0 2px;font-size:12px}',
      '.dp-topic-row{display:flex;align-items:baseline;gap:10px;width:100%;text-align:left;border:0;border-left:2px solid transparent;background:none;padding:4px 6px 4px 8px;font:inherit;cursor:pointer}',
      '.dp-trash-row{display:flex;align-items:baseline;gap:10px;padding:4px 6px 4px 8px;border-left:2px solid transparent}',
      '.dp-trash-row .dp-topic-sum{flex:1;min-width:0}',
      '.dp-topic-row:hover{background:var(--dsw-alias-bg-layer-1);border-left-color:var(--dsw-alias-border-l2)}',
      '.dp-topic-slug{font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:13px;flex:0 0 auto}',
      '.dp-topic-sum{flex:1;min-width:0;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dp-topic-chars{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.dp-topic-archive{border:0;background:none;padding:0 0 0 8px;font:inherit;font-size:11px;line-height:inherit;color:var(--dsw-alias-label-secondary);opacity:0;cursor:pointer}',
      '.dp-topic-row:hover .dp-topic-archive{opacity:1}',
      '.dp-topic-archive:hover{color:var(--dsw-alias-state-warn-primary)}',
      '.dp-topic-confirm{display:flex;gap:8px;flex:0 0 auto}',
      '.dp-topic-read{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;overflow:auto}',
      '.dp-topic-head{display:flex;align-items:baseline;gap:12px}',
      '.dp-topic-summary{margin:0;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary)}',
      '.dp-topic-body{margin:0;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:12.5px;line-height:1.9;white-space:pre-wrap;word-break:break-word}',
      '.dp-topic-summary-field{width:100%;margin-bottom:8px}',
      '.dp-topic-body-field{width:100%;min-height:46vh;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:12.5px;line-height:1.9;resize:vertical}',
      '.dp-topic-meta{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary);word-break:break-all}',      '',
      '.dp-head-actions{display:flex;gap:8px;align-items:center}',
      '.dp-rename{display:flex;gap:8px;align-items:center}',
      '.dp-field{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:inherit;border-radius:4px;padding:5px 8px;font-size:12.5px;font-family:inherit;outline:none;min-width:0}',
      '.dp-field:focus-visible{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-2)}',
      '.dp-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-primary);border-radius:4px;padding:5px 11px;font-size:12.5px;font-family:inherit;cursor:pointer;transition:background-color .12s ease,border-color .12s ease}',
      '.dp-btn:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}',
      '.dp-btn[data-tone="primary"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:#fff}',
      '.dp-btn[data-tone="danger"]{color:var(--dsw-alias-state-error-primary)}',
      '.dp-btn:disabled{opacity:.4;cursor:default}',
      '.dp-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dp-seal{display:flex;align-items:center;gap:10px;margin-right:10px;padding-left:12px;border-left:1px solid var(--dsw-alias-border-l2);font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.dp-seal-label{opacity:.64;letter-spacing:.03em}',
      // 未只读：虚线下划线的可点文字；已只读：实心胶囊，一眼看出状态变了。
      // 原来两态只差"虚线变实线"，点完等于没反应——用户第一反应就是"点了没用"。
      '.dp-seal-item{border:0;background:none;padding:1px 0;margin:0 1px;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);text-decoration:underline dotted;text-decoration-color:var(--dsw-alias-label-secondary);text-decoration-thickness:1px;text-underline-offset:4px;cursor:pointer;opacity:.85;border-radius:999px;transition:background .12s ease,padding .12s ease}',
      '.dp-seal-item:hover:not(:disabled){opacity:1;text-decoration-style:solid}',
      '.dp-seal-item[data-sealed="1"]{opacity:1;padding:1px 8px;background:var(--dsw-alias-bg-layer-1);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2);text-decoration:none;font-weight:600}',
      '.dp-seal-item:disabled{opacity:.45;cursor:default}',
      '.dp-seal-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px;border-radius:1px}',
      '.dp-tabs{display:flex;align-items:center;gap:2px;padding:0 28px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dp-tab{position:relative;border:0;background:none;color:var(--dsw-alias-label-secondary);padding:9px 14px 10px;font:inherit;cursor:pointer}',
      '.dp-tab:hover{color:var(--dsw-alias-label-primary)}',
      '.dp-tab[data-active="1"]{color:var(--dsw-alias-label-primary)}',
      '.dp-tab[data-active="1"]::after{content:"";position:absolute;left:12px;right:12px;bottom:-1px;height:2px;background:var(--dsw-alias-brand-primary)}',
      '.dp-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.dp-grow{flex:1}',
      '.dp-main{display:flex;flex:1;min-height:0}',
      '.dp-spine{width:212px;flex:0 0 212px;display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}',
      '.dp-index{list-style:none;margin:0;padding:10px 0;overflow:auto;flex:1;min-height:0}',
      '.dp-index-item{display:flex;gap:10px;width:100%;text-align:left;padding:9px 13px 9px 16px;border:0;border-right:3px solid transparent;background:none;color:inherit;font:inherit;cursor:pointer}',
      '.dp-index-item:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.dp-index-item[data-active="1"]{border-right-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.dp-index-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.dp-index-body{min-width:0;display:flex;flex-direction:column;gap:1px}',
      '.dp-index-name{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dp-index-meta{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.dp-new{display:flex;gap:6px;padding:10px 12px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.dp-new .dp-field{flex:1}',
      '.dp-doc{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;padding:18px 28px 12px;overflow:hidden}',
      '.dp-manuscript{flex:1;min-height:0;width:100%;max-width:none;resize:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);padding:0;outline:none;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:14px;line-height:1.9}',
      '.dp-manuscript:focus-visible{outline:none}',
      '.dp-sheet{flex:1;min-height:0;display:flex;flex-direction:column}',
      '.dp-facts{flex:1;min-height:0;overflow:auto;list-style:none;margin:6px 0 0;padding:4px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:3px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}',
      '.dp-fact{padding:6px 0 6px 10px;border-left:2px solid transparent}',
      '.dp-fact:hover{border-left-color:var(--dsw-alias-label-tertiary)}',
      '.dp-fact[data-stale="1"]{border-left-color:var(--dsw-alias-state-warn-primary)}',
      '.dp-fact-text{margin:0;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:13px;line-height:1.75;white-space:pre-wrap;word-break:break-word;cursor:text}',
      '.dp-fact-text[data-over="1"]{color:var(--dsw-alias-state-warn-primary)}',
      '.dp-fact-input{width:100%;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:13px;line-height:1.75;resize:vertical}',
      '.dp-fact-sub{display:flex;align-items:baseline;gap:10px;margin-top:1px;min-height:14px}',
      '.dp-fact-meta{margin:0;font-size:10px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      // 失效记录：状态是名词（不收缩、不被挤成「已…」），正文吃剩余宽度当唯一入口，日期固定在右端。
      '.dp-fact-status{flex:0 0 auto;font-size:10px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
      '.dp-fact-when{flex:0 0 auto;margin-left:auto}',
      '.dp-fact[data-stale="1"] .dp-fact-meta{color:var(--dsw-alias-state-warn-primary)}',
      '.dp-fact-why{margin-left:10px;font-size:10px;color:var(--dsw-alias-label-tertiary);opacity:.9}',
      '.dp-fact-acts{display:flex;gap:9px;margin-left:auto;opacity:0;transition:opacity .12s;flex:0 0 auto}',
      '.dp-fact:hover .dp-fact-acts,.dp-fact:focus-within .dp-fact-acts{opacity:1}',
      '.dp-fact-acts button{appearance:none;border:0;background:none;font:inherit;font-size:10.5px;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0}',
      '.dp-fact-acts button:hover{color:var(--dsw-alias-label-primary)}',
      '.dp-fact-acts button[disabled]{opacity:.35;cursor:default}',
      '.dp-fact-acts button.danger:hover{color:var(--dsw-alias-state-error-primary)}',
      '.dp-fact-empty{padding:10px 0;font-size:12px;color:var(--dsw-alias-label-secondary);border-left-color:transparent}',
      '.dp-sheet-foot{display:flex;align-items:center;padding:4px 0 6px}',
      '.dp-sheet-add{appearance:none;border:0;background:none;font:inherit;font-size:11.5px;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:2px 0}',
      '.dp-sheet-add:hover{color:var(--dsw-alias-label-primary)}',
      '.dp-sheet-mode{margin-left:auto}',
      '.dp-views{display:flex;align-items:center;gap:16px;padding:0 0 2px;font-size:11.5px;color:var(--dsw-alias-label-tertiary);border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dp-view{appearance:none;border:0;background:none;font:inherit;font-size:11.5px;color:var(--dsw-alias-label-tertiary);cursor:pointer;padding:3px 0 6px;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap}',
      '.dp-view b{font-weight:400;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;margin-left:4px;opacity:.75}',
      '.dp-view[aria-selected="true"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-label-tertiary)}',
      '.dp-view:hover{color:var(--dsw-alias-label-primary)}',
      '.dp-topic-open{appearance:none;border:0;background:none;padding:0;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:13px;line-height:1.75;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;max-width:32ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dp-topic-open:hover{text-decoration:underline;text-underline-offset:3px}',
      '.dp-history-open{flex:1 1 auto;min-width:0;max-width:none}',
      '.dp-fact-search{display:flex;align-items:center;gap:8px;padding:2px 0 6px}',
      '.dp-fact-search .dp-field{flex:1;font-size:12px}',
      '.dp-fact-search-count{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;color:var(--dsw-alias-label-tertiary);flex:0 0 auto}',
      '.dp-cap-input{width:56px;appearance:textfield;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;padding:0 2px;border-radius:2px;text-align:left}',
      '.dp-cap-save{margin-left:auto;flex:0 0 auto;font-size:10.5px;padding:2px 8px}',
      // 占位但不可见：按钮出现/消失不再把容量行推来推去。
      '.dp-cap-save[data-hidden="1"]{visibility:hidden;pointer-events:none}',
      '.dp-caps{display:flex;flex-wrap:nowrap;gap:14px;align-items:center;padding:6px 0 2px;border-top:1px solid var(--dsw-alias-border-l1);font-size:10px;color:var(--dsw-alias-label-tertiary);overflow:hidden}',
      '.dp-caps .dp-cap{display:flex;align-items:center;gap:6px;min-width:0}',
      '.dp-caps .dp-cap b{font-weight:400;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.dp-cap-num{white-space:nowrap}',
      '.dp-cap-bar{position:relative;width:54px;height:2px;background:var(--dsw-alias-border-l2);flex:0 0 auto}',
      '.dp-cap-bar i{position:absolute;inset:0 auto 0 0;background:var(--dsw-alias-label-secondary);display:block}',
      '.dp-cap-bar u{position:absolute;top:-2px;bottom:-2px;left:90%;width:1px;background:var(--dsw-alias-state-warn-primary);text-decoration:none}',
      '.dp-cap-num{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}',
      // 宽窗口下不拉成一行 130 字的长句：够宽就分两栏，栏宽仍是可读的一行。
      // 宽容器用 grid 而不是多栏：多栏在滚动容器里会按整页高度分栏，滚起来自相矛盾。
      // 以前这里量的是**窗口**宽度（1180px），于是在会话视图那种窄容器里也强行两列——两处观感不一致就是这么来的。
      '@container (min-width:720px){.dp-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:26px;align-content:start}}',
      '.dp-pool-list{list-style:none;margin:4px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}',
      '.dp-pool-item{display:flex;flex-direction:column;gap:2px}',
      '.dp-pool-text{font-size:12.5px;line-height:1.6;word-break:break-word}',
      '.dp-pool-origin{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--dsw-alias-label-secondary);opacity:.85}',
      '.dp-ledger{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;max-width:none}',
      '.dp-entry{padding:0;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dp-entry:first-child{border-top:1px solid var(--dsw-alias-border-l1)}',
      '.dp-entry-head{display:flex;align-items:baseline;gap:10px;width:100%;text-align:left;border:0;background:none;color:inherit;font:inherit;cursor:pointer;padding:11px 0}',
      '.dp-entry-head:hover .dp-entry-summary{color:var(--dsw-alias-label-primary)}',
      '.dp-entry-summary{font-size:12px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:56ch}',
      '.dp-caret{color:var(--dsw-alias-label-secondary);transition:transform .12s ease;display:inline-block}',
      '.dp-caret[data-open="1"]{transform:rotate(90deg)}',
      '.dp-entry-body{display:flex;flex-direction:column;gap:2px;padding:4px 0 12px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.dp-op{display:flex;align-items:flex-start;gap:8px;font-size:12px;padding:5px 0}',
      '.dp-op-sym{width:12px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-state-success-primary)}',
      '.dp-op-sym[data-action="patch"]{color:var(--dsw-alias-state-warn-primary)}',
      '.dp-op-sym[data-action="remove"]{color:var(--dsw-alias-state-error-primary)}',
      '.dp-op-target{min-width:60px;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:18px}',
      '.dp-op-text{flex:1;white-space:pre-wrap;line-height:1.55;word-break:break-word}',
      '.dp-op-copy{border:1px solid var(--dsw-alias-border-l1);background:none;color:var(--dsw-alias-label-secondary);border-radius:3px;font-size:11px;padding:1px 6px;cursor:pointer}',
      '.dp-op-copy:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}',
      '.dp-review{flex:1;min-height:0;display:flex;flex-direction:column}',
      '.dp-filters{display:flex;align-items:center;gap:4px;padding-bottom:8px}',
      '.dp-filter{border:1px solid transparent;background:none;color:var(--dsw-alias-label-secondary);padding:3px 9px;border-radius:3px;font:inherit;font-size:11.5px;cursor:pointer}',
      '.dp-filter:hover{color:var(--dsw-alias-label-primary)}',
      '.dp-filter[data-active="1"]{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}',
      '.dp-filter-count{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.dp-stamp{font-size:11.5px;padding:1px 7px;border:1px solid currentColor;border-radius:3px;letter-spacing:.02em}',
      '.dp-stamp[data-tone="ok"]{color:var(--dsw-alias-state-success-primary)}',
      '.dp-stamp[data-tone="bad"]{color:var(--dsw-alias-state-error-primary)}',
      '.dp-stamp[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary)}',
      '.dp-stamp[data-tone="quiet"]{color:var(--dsw-alias-label-secondary)}',
      '.dp-entry-time{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
      '.dp-entry-source{font-size:11px;color:var(--dsw-alias-label-secondary);opacity:.9}',
      '.dp-entry-source[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary);opacity:1}',
      '.dp-entry-meta{font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
      '.dp-entry-note{margin:6px 0 0;font-size:12.5px;color:var(--dsw-alias-label-secondary)}',
      '.dp-entry-note[data-tone="bad"]{color:var(--dsw-alias-state-error-primary)}',
      '.dp-juris{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:14px;padding-bottom:8px}',
      '.dp-pool{display:flex;flex-direction:column}',
      '.dp-skills{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:12px}',
      '.dp-skill-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}',
      '.dp-skill{display:flex;align-items:flex-start;gap:16px;padding:12px 0 13px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dp-skill-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}',
      '.dp-skill-name{font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:14px}',
      '.dp-skill-desc{font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary);max-width:60ch}',
      '.dp-skill-path{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary);word-break:break-all}',
      '.dp-skill-act{display:flex;align-items:center;gap:6px;flex:0 0 auto}',
      '.dp-skill-select{font-size:11.5px;padding:2px 6px}',
      '.dp-sec-head-unfiled{border-bottom-color:transparent;background-image:repeating-linear-gradient(to right,var(--dsw-alias-border-l2) 0 5px,transparent 5px 11px);background-size:100% 1px;background-position:0 100%;background-repeat:no-repeat}',
      '.dp-sec-meta-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.dp-pool-note{margin:10px 0 0;font-size:12px;line-height:1.75;color:var(--dsw-alias-label-secondary);max-width:62ch}',
      '.dp-pool-note-quiet{margin-top:9px;font-size:11.5px}',
      '.dp-pool-tier{margin-top:12px;display:flex;flex-direction:column;gap:5px}',
      '.dp-pool-tier-head{display:flex;align-items:baseline;gap:8px}',
      '.dp-pool-tier-head .dp-link{margin-left:auto}',
      '.dp-pool-edit{display:flex;flex-direction:column;gap:7px;margin-top:6px}',
      '.dp-pool-area{width:100%;min-height:104px;resize:vertical;border:1px solid var(--dsw-alias-border-l1);border-radius:3px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:8px 10px;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:12.5px;line-height:1.8;outline:none}',
      '.dp-pool-area:focus-visible{border-color:var(--dsw-alias-brand-primary)}',
      '.dp-pool-edit-bar{display:flex;align-items:center;gap:8px}',
      '.dp-pool-usage{margin-right:auto;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.dp-pool-tier-name{font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
      '.dp-pool-tier-count{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.dp-pool-list{list-style:none;margin:0;padding:0 0 0 1.6ch;display:flex;flex-direction:column;gap:5px}',
      '.dp-pool-list li{font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:12.5px;line-height:1.8;color:var(--dsw-alias-label-primary)}',
      '.dp-sec-head{display:flex;align-items:baseline;gap:12px;padding-bottom:7px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dp-sec-head-claim{margin-top:26px}',
      '.dp-sec-title{margin:0;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:14px;font-weight:600;letter-spacing:.01em}',
      '.dp-sec-meta{margin-left:auto;font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
      '.dp-juris-empty{margin:0;padding:14px 0;font-size:12.5px;line-height:1.75;color:var(--dsw-alias-label-secondary);max-width:62ch}',
      '.dp-deeds{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}',
      '.dp-deed{padding:12px 0 13px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dp-deed[data-nested="1"]{padding-left:16px;border-left:1px solid var(--dsw-alias-border-l2)}',
      '.dp-deed-line{display:flex;align-items:baseline;gap:10px}',
      '.dp-deed-branch{width:12px;margin-left:-16px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.dp-deed-name{font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:15px;font-weight:600;line-height:1.4}',
      '.dp-deed-count{font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
      '.dp-deed-unbind{margin-left:auto;padding:2px 6px;border-color:transparent;color:var(--dsw-alias-label-secondary)}',
      '.dp-deed-unbind:hover{background:none;border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-state-error-primary)}',
      '.dp-deed-path{margin:4px 0 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.7;color:var(--dsw-alias-label-secondary);word-break:break-all}',
      '.dp-deed-path strong{font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dp-deed-note{margin:5px 0 0;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);max-width:60ch}',
      '.dp-cands{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}',
      '.dp-cand{display:flex;align-items:center;gap:14px;width:100%;padding:11px 10px 11px 12px;text-align:left;border:0;border-left:3px solid transparent;border-bottom:1px solid var(--dsw-alias-border-l1);background:none;color:inherit;font:inherit;cursor:pointer;transition:background-color .12s ease}',
      '.dp-cand:hover{background:var(--dsw-alias-bg-layer-1)}',
      '.dp-cand[data-picked="1"]{border-left-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.dp-cand:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.dp-cand-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}',
      '.dp-cand-name{font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:14px}',
      '.dp-cand-path{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;color:var(--dsw-alias-label-secondary);word-break:break-all}',
      '.dp-cand-tags{display:flex;align-items:center;gap:8px}',
      '.dp-cand-count{font-size:11.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.dp-cand-owner{padding:0 5px;border:1px solid currentColor;border-radius:2px;font-size:11px;color:var(--dsw-alias-state-warn-primary);white-space:nowrap}',
      '.dp-juris-act{display:flex;align-items:center;gap:14px;padding:10px 0 2px}',
      '.dp-juris-act-hint{margin:0;font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);max-width:58ch}',
      '.dp-juris-act .dp-btn{margin-left:auto}',
      '.dp-footnote{margin-top:24px;padding-top:12px;border-top:1px dotted var(--dsw-alias-border-l1);display:flex;flex-direction:column;gap:8px}',
      '.dp-footnote p{margin:0;font-size:11.5px;line-height:1.8;color:var(--dsw-alias-label-secondary);max-width:62ch}',
      '.dp-footnote code{padding:0 4px;border-radius:2px;background:var(--dsw-alias-bg-layer-1);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-primary)}',
      '.dp-manual{display:flex;align-items:center;gap:8px}',
      '.dp-manual .dp-field{flex:1;min-width:0;max-width:560px}',
      '.dp-link{align-self:flex-start;border:0;border-bottom:1px solid var(--dsw-alias-border-l2);background:none;color:var(--dsw-alias-label-secondary);padding:0;font:inherit;font-size:11.5px;cursor:pointer}',
      '.dp-link:hover{color:var(--dsw-alias-brand-primary);border-bottom-color:var(--dsw-alias-brand-primary)}',
      '.dp-link:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dp-link:disabled{opacity:.45;cursor:default;color:var(--dsw-alias-label-secondary)}',
      '.dp-btn-sm{padding:2px 8px;font-size:11.5px;align-self:center}',
      '.dp-empty{flex:1;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);font-size:12.5px;text-align:center;padding:28px}',
      '.dp-error{margin:0;padding:8px 28px 0;color:var(--dsw-alias-state-error-primary);font-size:12.5px}',
      // 提示浮在右下角：出现/消失都不推动任何布局（原先是插一行，整页会跳一下）。
      '.dp-notice{position:absolute;right:24px;bottom:46px;z-index:6;margin:0;padding:6px 12px;border-radius:4px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-state-success-primary);font-size:12px;box-shadow:0 6px 18px rgba(0,0,0,.12);pointer-events:none}',
      '.dp-foot{display:flex;align-items:center;gap:14px;padding:10px 28px 14px;border-top:1px solid var(--dsw-alias-border-l1)}',
      // 会话「角色」视图挂载期间收起宿主的输入框（见 PersonaView 里的 body 标记）。
      'body[data-dp-persona-view] [data-composer-seat],body[data-dp-persona-view] [data-conversation-composer-overlay]{display:none!important}',
      '.dp-gauge{display:flex;align-items:center;gap:12px;flex:1;min-width:0}',
      '.dp-gauge-track{position:relative;flex:1;height:10px;min-width:120px;border:1px solid var(--dsw-alias-border-l2);border-radius:2px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}',
      '.dp-gauge-fill{position:absolute;left:0;top:0;bottom:0;background:var(--dsw-alias-brand-primary);transition:width .18s ease}',
      '.dp-gauge[data-danger="1"] .dp-gauge-fill{background:var(--dsw-alias-state-error-primary)}',
      '.dp-gauge-tick{position:absolute;top:0;bottom:0;width:1px;background:var(--dsw-alias-border-l2);opacity:.7}',
      '.dp-gauge-tick[data-edge="1"]{opacity:0}',
      '.dp-gauge-readout{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.dp-gauge[data-danger="1"] .dp-gauge-readout{color:var(--dsw-alias-state-error-primary)}',
      '.dp-foot-state{font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
      '.dp-foot-btn{border:0;background:none;padding:0;font:inherit;font-size:11.5px;cursor:pointer;border-bottom:1px dotted var(--dsw-alias-border-l2)}',
      '.dp-foot-btn:hover{color:var(--dsw-alias-label-primary);border-bottom-style:solid}',
      '.dp-recall-strip{max-height:32vh;overflow:auto;border-top:1px solid var(--dsw-alias-border-l1);padding:10px 28px 4px;display:flex;flex-direction:column;gap:10px}',
      '.dp-recall-row{display:flex;flex-direction:column;gap:3px}',
      '.dp-recall-head{display:flex;gap:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.dp-recall-body{margin:0;font-family:Georgia,"Source Han Serif SC","Songti SC",serif;font-size:12px;line-height:1.7;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary)}',
      '.dp-recall-empty{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.dp-foot-state[data-dirty="1"]{color:var(--dsw-alias-state-warn-primary)}',
      '.dp-foot-state[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary)}',
      '.dp-foot-path{font-size:11px;color:var(--dsw-alias-label-secondary);max-width:40ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dp-locale{font-size:11px;color:var(--dsw-alias-label-secondary);border:0;background:none;padding:0;cursor:pointer}',
      '.dp-locale:hover{color:var(--dsw-alias-label-primary)}',
      '.dp-limit{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
      '@container (max-width:720px){.dp-spine{width:132px;flex-basis:132px}.dp-head,.dp-tabs,.dp-doc,.dp-foot{padding-left:16px;padding-right:16px}.dp-index-meta{display:none}.dp-cand-tags{flex-direction:column;align-items:flex-end;gap:3px}.dp-juris-act{flex-wrap:wrap}.dp-juris-act .dp-btn{margin-left:0}}',
      '@media (prefers-reduced-motion:reduce){.dp-btn,.dp-tab,.dp-gauge-fill{transition:none}}',
    ].join('\n')

    return {
      inject: ['slots'],
      apply(ctx) {
        ensureNoteStyles()
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: 'personas', order: 40, label: T.panel }, Icon),
        )
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'personas' }, Panel))
        ctx.slots.inject('conversation.view', () =>
          ctx.slots.register({ name: 'conversation.view', id: 'persona', order: 20, label: '角色' }, PersonaView),
        )
        ctx.slots.inject('conversation.chat.turnTail', () =>
          ctx.slots.register({ name: 'conversation.chat.turnTail', id: 'persona-memory-note', order: 10 }, MemoryNote),
        )
      },
    }
  },
})
