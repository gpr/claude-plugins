import { expect, test } from 'claude-code/testing'

const TEAMMATE_ARGS = 'claude --agent-id scout@team --agent-name scout --team-name team --parent-session-id abc'
// A lead whose prompt names both flags, unquoted as `ps` prints it.
const LEAD_ARGS = 'claude explain how --agent-id and --team-name work'

const BAND = {
  plugin: 'branch-usage',
  component: 'AbovePrompt',
  surface: 'terminal',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

// A view with a branch, so the band has something to draw unless it is gated.
const VIEW = {
  branch: 'feat',
  sessionId: 'session-1',
  sessions: [],
  byModel: [],
  byAgent: [],
  totalUsd: 1.5,
}

type Calls = { opened: string[]; timers: number; gh: string[][]; files: any[]; paths: string[]; moved: string[][]; removed: string[] }
const calls = (): Calls => ({ opened: [], timers: 0, gh: [], files: [], paths: [], moved: [], removed: [] })

const DATA = '/config/plugins/data/branch-usage-x'
const STORE = `${DATA}/projects/%2Fr`
// Files a version up to 0.2 left in the repository, by branch directory: name to mtime.
type Legacy = Record<string, Record<string, number>>

// Each hook stands for the engine: a repository on branch `feat` with no remote
// and no usage files yet, unless `legacy` lists some in the repository; `gh`
// fails. The store ignores the plugin's writes to the view, so the band keeps
// drawing the seeded one. `existing` maps a store path to its mtime.
async function start($: any, on: any, args: string, c: Calls, legacy: Legacy = {}, existing: Record<string, number> = {}) {
  const LEGACY = '/r/.claude/branch-usage'
  const store = new Map<string, { value: unknown; version: number }>([['view', { value: VIEW, version: 1 }]])
  on('state.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) ?? { value: undefined, version: 0 } }))
  on('state.set', (_: unknown, e: { key: string; value: unknown }) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    if (e.key !== 'view') store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } }
  })
  on('command.register', () => ({ value: { command: 'branch-usage' } }))
  on('tool.register', () => ({ value: {} }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PID: '42', CLAUDE_PLUGIN_DATA: DATA } }))
  on('process.run', (_: unknown, e: { argv?: string[]; command?: string[] }) => {
    const argv = e.argv ?? e.command ?? []
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '' } })
    if (argv[0] === 'ps') return ok(`${args}\n`)
    if (argv[0] === 'gh') c.gh.push(argv)
    if (argv.join(' ') === 'git rev-parse --abbrev-ref HEAD') return ok('feat\n')
    if (argv.join(' ') === 'git remote') return ok('')
    return { value: { exitCode: 1, stdout: '', stderr: 'not here' } }
  })
  on('session.repo', () => ({ value: { root: '/r' } }))
  on('session.root', () => ({ value: '/r' }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({
    value: (e.path === LEGACY && Object.keys(legacy).length > 0) || e.path in existing,
  }))
  on('fs.list', (_: unknown, e: { path?: string }) => {
    const entry = (name: string, kind: string, mtimeMs = 0) => ({ name, kind, size: 0, mtimeMs, isLink: false })
    if (e.path === LEGACY) return { value: Object.keys(legacy).map(name => entry(name, 'dir')) }
    const branch = e.path?.startsWith(`${LEGACY}/`) ? legacy[e.path.slice(LEGACY.length + 1)] : undefined
    return { value: Object.entries(branch ?? {}).map(([name, mtime]) => entry(name, 'file', mtime)) }
  })
  on('fs.stat', (_: unknown, e: { path: string }) => {
    if (!(e.path in existing)) throw new Error(`stat ${e.path} failed: ENOENT`)
    return { value: { kind: 'file', size: 1, mtimeMs: existing[e.path], isLink: false, version: 1 } }
  })
  on('fs.rename', (_: unknown, e: { from: string; to: string }) => {
    c.moved.push([e.from, e.to])
    return { value: undefined }
  })
  on('fs.remove', (_: unknown, e: { path: string }) => {
    c.removed.push(e.path)
    return { value: undefined }
  })
  on('fs.write', (_: unknown, e: { path: string; text: string }) => {
    c.paths.push(e.path)
    if (e.path.endsWith('.json') && !e.path.endsWith('/.branch.json')) c.files.push(JSON.parse(e.text))
    return { value: undefined }
  })
  on('ui.panes', () => ({ value: c.opened.map(id => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })) }))
  on('session.id', () => ({ value: 'session-1' }))
  on('session.info', () => ({ value: { transcriptPath: '/t.jsonl', platform: 'linux' } }))
  on('clock.every', () => {
    c.timers += 1
    return { value: {} }
  })
  on('ui.open', (_: unknown, e: { id: string }) => {
    if (!c.opened.includes(e.id)) c.opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.log', () => ({ value: undefined }))
  // What the engine draws when the plugin passes the band on.
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
}

const prLookups = (c: Calls) => c.gh.filter(argv => argv[1] === 'pr' && argv[2] === 'view').length

test('a terminal-pane teammate opens no pane, draws no band and looks up no PR', async ($, on) => {
  const c = calls()
  await start($, on, TEAMMATE_ARGS, c)
  expect(c.opened).toEqual([])
  expect(c.timers).toBe(0)
  expect(c.gh).toEqual([])

  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})

test('/branch-usage in a teammate opens the pane, starts the timer and looks up the PR', async ($, on) => {
  const c = calls()
  on('command.run', () => ({ text: '' }))
  await start($, on, TEAMMATE_ARGS, c)

  await $.command.run({
    command: 'branch-usage',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 120 },
  })
  expect(c.opened).toEqual(['branch-usage'])
  expect(c.timers).toBe(1)
  expect(prLookups(c)).toBeGreaterThan(0)
})

test('a lead whose prompt names the teammate flags opens the pane and draws the band', async ($, on) => {
  const c = calls()
  await start($, on, LEAD_ARGS, c)
  expect(c.opened).toEqual(['branch-usage'])
  expect(c.timers).toBe(1)
  expect(prLookups(c)).toBeGreaterThan(0)

  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ type: 'Text' }))?.text).toContain('feat')
  await ui.unmount()
})

// One model response of `agentId`'s loop, as the engine streams it.
async function step($: any, on: any, agentId?: string) {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-sonnet-5-5', messageCount: 1, ...(agentId ? { agentId } : {}) })
  for await (const _ of stream) {
    // drain
  }
  await stream
}

test('steps after a Skill call, and those of a subagent spawned meanwhile, are written under that skill', async ($, on) => {
  const c = calls()
  on('agent.list', () => ({ value: [{ id: 'a1', type: 'Explore', description: 'look', status: 'running' }] }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.step', async function* () {
    return {
      turnId: 't',
      index: 0,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn',
      usage: { model: 'claude-sonnet-5-5', input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    }
  })
  on('tool.call', () => ({ result: 'loaded', text: 'loaded' }))
  on('agent.spawn', () => ({ model: 'claude-haiku-4-5', agentId: 'a1' }))
  await start($, on, LEAD_ARGS, c)

  const skillsOf = () => Object.values(c.files.at(-1)?.rows ?? {}).map((r: any) => `${r.agent}:${r.skill ?? '-'}:${r.requests}`).sort()

  await $.turn.start({ text: 'hi', turnId: 't' })
  await step($, on)
  expect(skillsOf()).toEqual(['main:-:1'])

  await $.tool.call({ tool: 'Skill', skill: 'review' })
  await step($, on)
  await $.agent.spawn({ prompt: 'look', description: 'look', subagentType: 'Explore' })
  await $.turn.start({ text: 'look', turnId: 't2', agentId: 'a1' })
  await step($, on, 'a1')
  expect(skillsOf()).toEqual(['Explore:review:1', 'main:-:1', 'main:review:1'])

  // The next main turn ends the skill.
  await $.turn.start({ text: 'thanks', turnId: 't3' })
  await step($, on)
  expect(skillsOf()).toEqual(['Explore:review:1', 'main:-:2', 'main:review:1'])
})

test('usage is written under the plugin data folder, keyed by the repository root', async ($, on) => {
  const c = calls()
  await start($, on, LEAD_ARGS, c)
  expect(c.paths.length).toBeGreaterThan(0)
  for (const path of c.paths) expect(path.startsWith(`${STORE}/feat/`)).toBe(true)
})

test('usage left in the repository moves to the data folder, keeping the newer of two copies', async ($, on) => {
  const c = calls()
  const legacy = { feat: { 'old@local.json': 5, 'both@local.json': 5, 'stale@local.json': 1 }, 'feat%2Fx': { '.branch.json': 3 } }
  const existing = { [`${STORE}/feat/both@local.json`]: 2, [`${STORE}/feat/stale@local.json`]: 9 }
  await start($, on, LEAD_ARGS, c, legacy, existing)
  const L = '/r/.claude/branch-usage'
  expect(c.moved).toEqual([
    [`${L}/feat/old@local.json`, `${STORE}/feat/old@local.json`],
    [`${L}/feat/both@local.json`, `${STORE}/feat/both@local.json`],
    [`${L}/feat%2Fx/.branch.json`, `${STORE}/feat%2Fx/.branch.json`],
  ])
  expect(c.removed).toEqual([`${L}/feat/stale@local.json`, `${L}/feat`, `${L}/feat%2Fx`, L])
})

test("a branch's pin in the data folder outlives a newer legacy one", async ($, on) => {
  const c = calls()
  const legacy = { feat: { '.branch.json': 9 } }
  const existing = { [`${STORE}/feat/.branch.json`]: 1 }
  await start($, on, LEAD_ARGS, c, legacy, existing)
  const L = '/r/.claude/branch-usage'
  expect(c.moved).toEqual([])
  expect(c.removed).toEqual([`${L}/feat/.branch.json`, `${L}/feat`, L])
})
