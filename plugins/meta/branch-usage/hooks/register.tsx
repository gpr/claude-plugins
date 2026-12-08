import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BranchMeta, BranchView, PrLink, SessionFile } from '../types'
import {
  DEFAULT_PRICES,
  addUsage,
  aggregate,
  buildPrices,
  carriedFileName,
  carryOver,
  emptyView,
  formatUsd,
  isPrSyncCommand,
  isTeammateArgs,
  legacyDir,
  matchesBase,
  newSessionFile,
  prCommentBody,
  projectDir,
  PR_COMMENT_MARKER,
  relativeTime,
  sessionFileName,
  sharePct,
  shortModel,
  sinceText,
  skillLabel,
  summaryText,
  tokenLine,
  usageDir,
  type PriceTable,
  type TokenUsage,
} from './usage'
import {
  newSkillState,
  onPromptSubmit,
  onSkillPrompt,
  onSkillTool,
  onSpawn,
  onTurnComplete,
  onTurnStart,
  restoreSkill,
  skillOf,
} from './skills'

const PANE = 'branch-usage'
const TOOL = 'mcp__branch-usage__get_branch_usage'
const REFRESH_MS = 10_000
const MIN_REFRESH_GAP_MS = 2_000
const PR_COLOR = 'blue'

const view = atom({ plugin: 'branch-usage', key: 'view' } as const, emptyView('', null))
const prLink = atom({ plugin: 'branch-usage', key: 'pr' } as const, null as PrLink | null)
// True in a teammate the lead started in a terminal pane of its own: it keeps
// recording, and draws neither the pane nor the band.
const teammate = atom({ plugin: 'branch-usage', key: 'isTeammate' } as const, false)

// Module variables start over on a hot reload; everything here is rebuilt
// from the session files on disk.
let prices: PriceTable = DEFAULT_PRICES
let writes: Promise<unknown> = Promise.resolve()
let lastRefresh = 0
let prBranch: string | null = null
let ticking = false
const agentTypes = new Map<string, string>()
// Which skill each agent's responses count toward; see skills.ts. A hot reload
// loses only the attribution of the turn in flight.
const skills = newSkillState()
// Subagents whose first turn has been seen: only a first turn inherits.
const seenAgents = new Set<string>()
const files = new Map<string, SessionFile>()

async function git($: EngineInterface, ...args: string[]): Promise<string | null> {
  const ran = await $.process.run(['git', ...args], { cwd: await $.session.root() })
  return ran.exitCode === 0 ? ran.stdout.trim() : null
}

/** Whether this process is a teammate in a terminal pane of its own, read from its command line; false when unsure. */
async function isPaneTeammate($: EngineInterface): Promise<boolean> {
  try {
    // Pane teammates need tmux or iTerm2, and Windows has no `ps` to ask.
    if ((await $.session.info()).platform === 'windows') return false
    const pid = (await $.process.hookEnv()).CLAUDE_PID
    if (pid === undefined || pid === '') return false
    const ran = await $.process.run(['ps', '-o', 'args=', '-p', pid])
    return ran.exitCode === 0 && isTeammateArgs(ran.stdout)
  } catch (err) {
    $.ui.log(`branch-usage: could not tell whether this is a teammate: ${String(err)}`)
    return false
  }
}

async function currentBranch($: EngineInterface): Promise<string | null> {
  const name = await git($, 'rev-parse', '--abbrev-ref', 'HEAD')
  if (name === null) return null
  if (name !== 'HEAD') return name
  const sha = await git($, 'rev-parse', '--short', 'HEAD')
  return `detached@${sha ?? 'unknown'}`
}

// The remote default ref and the default branch name. Looked up with several
// git calls, so cached; `attachNow` refreshes it once per turn.
let remote: { ref: string | null; defaultName: string | null } | null = null

async function remoteInfo($: EngineInterface, fresh: boolean) {
  if (fresh || remote === null) {
    const ref = await remoteDefaultRef($)
    remote = { ref, defaultName: await defaultBranchName($, ref) }
  }
  return remote
}

type Anchor = { branch: string; base: string | null; baseRef: string | null; isDefault: boolean }

const META_FILE = '.branch.json'

/** The remote's default branch as `origin/main`, or null without a remote or before it has one. */
async function remoteDefaultRef($: EngineInterface): Promise<string | null> {
  const remotes = ((await git($, 'remote')) ?? '').split('\n').filter(r => r !== '')
  if (remotes.length === 0) return null
  const remote = remotes.includes('origin') ? 'origin' : remotes[0]
  const head = await git($, 'symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`)
  const candidates = [...(head === null ? [] : [head]), `${remote}/main`, `${remote}/master`]
  for (const ref of candidates) {
    if ((await git($, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)) !== null) return ref
  }
  return null
}

async function defaultBranchName($: EngineInterface, remoteRef: string | null): Promise<string | null> {
  if (remoteRef !== null) return remoteRef.slice(remoteRef.indexOf('/') + 1)
  const configured = await git($, 'config', 'init.defaultBranch')
  for (const name of [...(configured === null || configured === '' ? [] : [configured]), 'main', 'master']) {
    if ((await git($, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`)) !== null) return name
  }
  return null
}

// The plugin's data folder, `<config dir>/plugins/data/<plugin id>/`: the
// engine makes it and it follows CLAUDE_CONFIG_DIR. Read once per process.
let dataDir: string | null = null
// One move of a repository's legacy usage per process, shared by every caller.
const migrations = new Map<string, Promise<void>>()

/** The directory holding a repository's usage, after moving any it kept inside itself. */
async function storeFor($: EngineInterface, repoRoot: string): Promise<string> {
  if (dataDir === null) {
    const found = (await $.process.hookEnv()).CLAUDE_PLUGIN_DATA
    if (found === undefined || found === '') throw new Error('branch-usage: the engine gave no plugin data folder')
    dataDir = found
  }
  const store = projectDir(dataDir, repoRoot)
  let moved = migrations.get(store)
  if (moved === undefined) {
    moved = migrateLegacy($, legacyDir(repoRoot), store).catch(err =>
      $.ui.log(`branch-usage: could not move ${legacyDir(repoRoot)}: ${String(err)}`),
    )
    migrations.set(store, moved)
  }
  await moved
  return store
}

/**
 * Moves the usage that versions up to 0.2 kept in `<repo>/.claude/branch-usage`
 * into `store`, file by file, and removes each directory it empties. Where both
 * hold a file, the newer one stays: a session still on an older version may have
 * written the legacy copy after an earlier move. A branch's `.branch.json` is the
 * exception: it pins where the branch started, so the store's copy, when there is
 * one, wins. A file that fails to move is logged and left for the next process.
 */
async function migrateLegacy($: EngineInterface, legacy: string, store: string): Promise<void> {
  if (!(await $.fs.exists(legacy))) return
  for (const branch of await $.fs.list(legacy)) {
    if (branch.kind !== 'dir') continue
    for (const entry of await $.fs.list(`${legacy}/${branch.name}`)) {
      if (entry.kind !== 'file') continue
      const from = `${legacy}/${branch.name}/${entry.name}`
      const to = `${store}/${branch.name}/${entry.name}`
      try {
        const there = await $.fs.stat(to).catch(() => null)
        if (there !== null && (entry.name === META_FILE || there.mtimeMs >= entry.mtimeMs)) {
          await $.fs.remove(from)
          continue
        }
        // rename refuses across devices (EXDEV): the data folder and the repository may sit on different volumes.
        await $.fs.rename(from, to).catch(async () => {
          await $.fs.copy(from, to)
          await $.fs.remove(from)
        })
      } catch (err) {
        // Another process may be moving the same files: one already gone is done.
        if (await $.fs.exists(from).catch(() => true)) $.ui.log(`branch-usage: could not move ${from}: ${String(err)}`)
      }
    }
    await $.fs.remove(`${legacy}/${branch.name}`).catch(() => undefined)
  }
  await $.fs.remove(legacy).catch(() => undefined)
}

async function readMeta($: EngineInterface, store: string, branch: string): Promise<BranchMeta | null> {
  const path = `${usageDir(store, branch)}/${META_FILE}`
  if (!(await $.fs.exists(path))) return null
  try {
    return JSON.parse(await $.fs.read(path)) as BranchMeta
  } catch (err) {
    $.ui.log(`branch-usage: ignored unreadable ${path}: ${String(err)}`)
    return null
  }
}

/**
 * Where the cost of `branch` starts counting. The default branch counts from
 * the merge-base with its remote ref, so a push moves it; any other branch
 * keeps the starting point it had when first seen.
 */
async function anchorFor(
  $: EngineInterface,
  store: string,
  branch: string,
  current: string | null,
  fresh = false,
): Promise<Anchor> {
  const { ref, defaultName } = await remoteInfo($, fresh)
  const isDefault = branch === defaultName
  const rev = branch === current ? 'HEAD' : `refs/heads/${branch}`
  const point = async () => (ref === null ? null : await git($, 'merge-base', rev, ref))
  if (isDefault) return { branch, base: await point(), baseRef: ref, isDefault }
  const meta = await readMeta($, store, branch)
  return { branch, base: meta === null ? await point() : meta.base, baseRef: null, isDefault }
}

async function readBranchFiles($: EngineInterface, store: string, anchor: Anchor): Promise<SessionFile[]> {
  const dir = usageDir(store, anchor.branch)
  if (!(await $.fs.exists(dir))) return []
  const found: SessionFile[] = []
  for (const entry of await $.fs.list(dir)) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json') || entry.name.startsWith('.')) continue
    try {
      const file = JSON.parse(await $.fs.read(`${dir}/${entry.name}`)) as SessionFile
      if (matchesBase(file, anchor.base, anchor.isDefault)) found.push(file)
    } catch (err) {
      $.ui.log(`branch-usage: skipped unreadable ${dir}/${entry.name}: ${String(err)}`)
    }
  }
  return found
}

async function compute($: EngineInterface, branchName?: string): Promise<BranchView> {
  const sessionId = await $.session.id()
  const repo = await $.session.repo()
  if (repo === null) return emptyView(sessionId, null)
  const current = await currentBranch($)
  const branch = branchName ?? current
  if (branch === null) return emptyView(sessionId, null)
  const store = await storeFor($, repo.root)
  const where = await anchorFor($, store, branch, current)
  return aggregate(await readBranchFiles($, store, where), branch, sessionId, where)
}

/** Starts the refresh timer once; a teammate starts it only when /branch-usage opens its pane. */
function startTicking($: EngineInterface): void {
  if (ticking) return
  $.clock.every(REFRESH_MS, () => refresh($))
  ticking = true
}

// The PR link shows in the band and the pane; a teammate draws neither until
// /branch-usage opens the pane, so it skips the `gh` lookup until then.
async function showsPr($: EngineInterface): Promise<boolean> {
  if (!(await read($, teammate))) return true
  return (await $.ui.panes()).some(pane => pane.id === PANE)
}

async function refresh($: EngineInterface): Promise<void> {
  lastRefresh = Date.now()
  try {
    const next = await compute($)
    await update($, view, () => next)
    if (next.branch !== prBranch && (await showsPr($))) await refreshPr($)
  } catch (err) {
    $.ui.log(`branch-usage: refresh failed: ${String(err)}`)
  }
}

async function agentLabel($: EngineInterface, agentId: string | undefined): Promise<string> {
  if (agentId === undefined) return 'main'
  if (!agentTypes.has(agentId)) {
    for (const agent of await $.agent.list()) agentTypes.set(agent.id, agent.type)
  }
  return agentTypes.get(agentId) ?? 'subagent'
}

type Attached = { key: string; path: string; store: string; file: SessionFile; isNew: boolean }

// The anchor of the current branch. Recomputed on attach (turn start, push,
// /clear); a step reuses it while the branch is unchanged, which keeps the
// git calls per step at one.
let anchor: Anchor | null = null
// The branch this session was on before the current one: where a new branch came from.
let lastBranch: string | null = null

/** Finds this session's file on the current branch, creating it in memory when absent. */
async function loadSessionFile($: EngineInterface, fresh: boolean): Promise<Attached | null> {
  const repo = await $.session.repo()
  const branch = await currentBranch($)
  if (repo === null || branch === null) return null
  const store = await storeFor($, repo.root)
  // The default branch's base can move at any time (a push from any terminal), so it is re-read per step.
  if (fresh || anchor === null || anchor.branch !== branch || anchor.isDefault) {
    anchor = await anchorFor($, store, branch, branch, fresh)
  }
  const sessionId = await $.session.id()
  const key = `${branch}/${sessionId}@${anchor.base ?? 'local'}`
  const path = `${usageDir(store, branch)}/${sessionFileName(sessionId, anchor.base)}`
  const known = files.get(key)
  if (known !== undefined) return { key, path, store, file: known, isNew: false }
  if (await $.fs.exists(path)) {
    return { key, path, store, file: JSON.parse(await $.fs.read(path)) as SessionFile, isNew: false }
  }
  return { key, path, store, file: newSessionFile(sessionId, branch, Date.now(), anchor.base), isNew: true }
}

/**
 * First sight of a non-default branch: pin its starting point and, when it
 * has no history yet, snapshot the cost of the branch it came from at that
 * same starting point.
 */
async function pinBranch($: EngineInterface, store: string, current: Anchor): Promise<void> {
  if (current.isDefault || current.branch.startsWith('detached@') || (await readMeta($, store, current.branch)) !== null) return
  const dir = usageDir(store, current.branch)
  const fresh =
    !(await $.fs.exists(dir)) ||
    !(await $.fs.list(dir)).some(entry => entry.kind === 'file' && entry.name.endsWith('.json'))
  const now = Date.now()
  const meta: BranchMeta = { version: 1, branch: current.branch, base: current.base, createdAt: now }
  await $.fs.write(`${dir}/${META_FILE}`, JSON.stringify(meta, null, 2))
  if (!fresh) return

  const from =
    lastBranch !== null && lastBranch !== current.branch ? lastBranch : (await remoteInfo($, false)).defaultName
  if (from === null || from === current.branch) return
  const source = await anchorFor($, store, from, current.branch)
  if (source.base !== current.base) return
  const carried = carryOver(await readBranchFiles($, store, source), from, current.branch, current.base, now)
  if (carried === null) return
  await $.fs.write(`${dir}/${carriedFileName(from, current.base)}`, JSON.stringify(carried, null, 2))
}

// Attaches the session to its branch: its file exists from the first turn on,
// and again under the new branch after a checkout or a new id after /clear.
async function attachNow($: EngineInterface): Promise<void> {
  const attached = await loadSessionFile($, true)
  if (attached === null || anchor === null) return
  await pinBranch($, attached.store, anchor)
  lastBranch = anchor.branch
  files.set(attached.key, attached.file)
  if (attached.isNew) {
    await $.fs.write(attached.path, JSON.stringify(attached.file, null, 2))
    await refresh($)
  }
}

async function recordNow(
  $: EngineInterface,
  agentId: string | undefined,
  model: string,
  skill: string | undefined,
  usage: TokenUsage,
): Promise<void> {
  const attached = await loadSessionFile($, false)
  if (attached === null) return
  const now = Date.now()
  const file = addUsage(attached.file, { agent: await agentLabel($, agentId), model, skill, usage }, prices, now)
  files.set(attached.key, file)
  await $.fs.write(attached.path, JSON.stringify(file, null, 2))
  if (now - lastRefresh >= MIN_REFRESH_GAP_MS) await refresh($)
}

async function gh($: EngineInterface, args: string[], stdin?: string): Promise<string> {
  const ran = await $.process.run(['gh', ...args], { cwd: await $.session.root(), stdin })
  if (ran.exitCode !== 0) {
    throw new Error(`gh ${args.join(' ')} exited ${ran.exitCode}: ${ran.stderr.trim()}`)
  }
  return ran.stdout.trim()
}

/** The open PR of the current branch, or null when there is none or `gh` fails (logged). */
async function lookupPr($: EngineInterface, branch: string): Promise<PrLink | null> {
  try {
    const json = await gh($, ['pr', 'view', '--json', 'number,url'])
    const { number, url } = JSON.parse(json) as { number: number; url: string }
    return { branch, number, url }
  } catch (err) {
    if (!String(err).includes('no pull requests found')) {
      $.ui.log(`branch-usage: could not look up the PR of ${branch}: ${String(err)}`)
    }
    return null
  }
}

// Sets prBranch first, so a failing lookup is not retried on every refresh tick.
async function refreshPr($: EngineInterface): Promise<PrLink | null> {
  const branch = await currentBranch($)
  prBranch = branch
  const found = branch === null ? null : await lookupPr($, branch)
  await update($, prLink, () => found)
  return found
}

// Creates the PR comment, or edits it when the marker comment already exists.
async function syncPrCommentNow($: EngineInterface): Promise<void> {
  const repo = await $.session.repo()
  const branch = await currentBranch($)
  if (repo === null || branch === null) return
  const link = await refreshPr($)
  if (link === null) return
  const pr = link.number
  const store = await storeFor($, repo.root)
  const where = await anchorFor($, store, branch, branch)
  const body = prCommentBody(aggregate(await readBranchFiles($, store, where), branch, '', where))
  const found = await gh($, [
    'api',
    `repos/{owner}/{repo}/issues/${pr}/comments`,
    '--paginate',
    '--jq',
    `[.[] | select(.body | startswith("${PR_COMMENT_MARKER}")) | .id][0] // empty`,
  ])
  const id = found.split('\n')[0]
  if (id === '') {
    await gh($, ['api', '-X', 'POST', `repos/{owner}/{repo}/issues/${pr}/comments`, '-F', 'body=@-'], body)
  } else {
    await gh($, ['api', '-X', 'PATCH', `repos/{owner}/{repo}/issues/comments/${id}`, '-F', 'body=@-'], body)
  }
  $.ui.toast(`branch-usage: PR #${pr} comment ${id === '' ? 'created' : 'updated'}`)
}

// One write at a time, so parallel subagent steps never lose an update.
function queue($: EngineInterface, job: () => Promise<void>): Promise<unknown> {
  writes = writes.then(job).catch(err => $.ui.log(`branch-usage: could not write usage: ${String(err)}`))
  return writes
}

function attach($: EngineInterface): Promise<unknown> {
  return queue($, () => attachNow($))
}

function record(
  $: EngineInterface,
  agentId: string | undefined,
  model: string,
  usage: TokenUsage,
): Promise<unknown> {
  // Read now, not when the queued write runs: the turn may have ended by then.
  const skill = skillOf(skills, agentId)
  return queue($, () => recordNow($, agentId, model, skill, usage))
}

/**
 * A subagent no `agent.spawn` hook saw (a forked skill) inherits its parent's
 * skill at its first turn, looked up only while some skill is active. A later
 * turn (a resumed or woken agent) inherits nothing: it was not spawned meanwhile.
 */
async function inheritSkill($: EngineInterface, agentId: string): Promise<void> {
  const isFirstTurn = !seenAgents.has(agentId)
  seenAgents.add(agentId)
  if (!isFirstTurn || skills.active.size === 0 || skills.active.has(agentId)) return
  try {
    const agent = (await $.agent.list()).find(a => a.id === agentId)
    if (agent !== undefined) onSpawn(skills, agent.parentId, agentId)
  } catch (err) {
    $.ui.log(`branch-usage: could not find the parent of agent ${agentId}: ${String(err)}`)
  }
}

export const register: Register = (on, options) => {
  prices = buildPrices(String(options.prices ?? ''))

  on('session.start', async ($, e, next) => {
    const isTeammate = await isPaneTeammate($)
    await update($, teammate, () => isTeammate)
    await $.command.register({
      name: 'branch-usage',
      description: 'Show token usage and cost of all sessions on this branch',
    })
    await $.tool.register({
      name: 'get_branch_usage',
      description:
        'Tokens (in/out/cache read/cache write) and $ cost per model, agent, skill and session for all Claude Code sessions on a git branch. A skill counts from its start to the end of that turn, with the subagents spawned meanwhile. Defaults to the current branch.',
      inputSchema: {
        type: 'object',
        properties: { branch: { type: 'string', description: 'Branch name; default is the current branch.' } },
      },
    })
    await attach($)
    await refresh($)
    // A teammate's pane is the lead's to watch: nothing draws here unless
    // /branch-usage opens it, which starts the timer then.
    if (!isTeammate) {
      startTicking($)
      void $.ui.open({ id: PANE, title: 'Branch usage' })
    }

    return next(e)
  })

  // A checkout moves the branch, and /clear starts a new session id without
  // session.start: each turn re-attaches to the current branch and session.
  // No classic.* hook here: on managed machines and Team/Enterprise orgs the
  // outermost cc-plugin-sec-default module passes classic events past the
  // plugin tier, so such a hook is skipped. The cost is that after /clear the
  // pane lists the new session from the first prompt on.
  on('turn.start', async ($, e, next) => {
    onTurnStart(skills, e.agentId)
    if (e.agentId !== undefined) await inheritSkill($, e.agentId)
    await attach($)

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    onTurnComplete(skills, e.agentId)

    return done
  })

  // Skill attribution (skills.ts): a typed `/name` is seen at submission and
  // confirmed when that skill expands; the Skill tool names its caller.
  on('prompt.submit', async ($, e, next) => {
    onPromptSubmit(skills, e.command?.name)

    return next(e)
  })

  on('skill.prompt', async ($, e, next) => {
    onSkillPrompt(skills, e.skill)

    return next(e)
  })

  // Set before the call runs: a forked skill's agent starts inside it and inherits from the caller.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    const before = skillOf(skills, e.agentId)
    onSkillTool(skills, e.agentId, e.skill)
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true) restoreSkill(skills, e.agentId, before)

    return ran
  })

  on('agent.spawn', async ($, e, next) => {
    const spawned = await next(e)
    if (spawned.agentId !== undefined) {
      onSpawn(skills, e.parentAgentId, spawned.agentId)
      seenAgents.add(spawned.agentId)
    }

    return spawned
  })

  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    if (result.usage !== null) {
      const { model, ...usage } = result.usage
      await record($, e.agentId, model, usage)
    }

    return result
  })

  // After a PR is created or the branch is pushed, post or refresh the usage comment.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true && isPrSyncCommand(e.command)) {
      // A push moves the default branch's starting point: re-attach first, so later steps go into a new file.
      void queue($, async () => {
        await attachNow($)
        await syncPrCommentNow($)
      })
    }

    return ran
  })

  on('session.measure', async ($, e, next) => {
    const cost = e.cost
    if (cost !== undefined) {
      const sessionId = await $.session.id()
      for (const [key, file] of files) {
        if (key.includes(`/${sessionId}@`)) files.set(key, { ...file, engineUsd: cost.usd })
      }
      await update($, view, v => ({ ...v, engineUsd: cost.usd }))
    }

    return next(e)
  })

  on('command.run', { command: 'branch-usage' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Branch usage', focus: true })
    startTicking($)
    await refreshPr($)
    await refresh($)

    return { text: summaryText(await compute($)) }
  })

  on('tool.call', { tool: TOOL }, async ($, e) => {
    const asked = (e as { branch?: unknown }).branch
    const branch = typeof asked === 'string' && asked !== '' ? asked : undefined

    return { result: summaryText(await compute($, branch)) }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (await read($, teammate)) return next(e)
    const { branch, totalUsd } = await read($, view)
    if (e.props.hasSurvey || branch === null) return next(e)

    const { Box, Link, Text } = $.ui.resolve(e)
    const link = await read($, prLink)

    return (
      <Box>
        <Text dimColor>
          {formatUsd(totalUsd)} · {branch}
          {link?.branch === branch ? ' ' : ''}
        </Text>
        {link?.branch === branch && (
          <Link href={link.url}>
            <Text color={PR_COLOR} underline>(#{link.number})</Text>
          </Link>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Link, Text } = $.ui.resolve(e)
    const v = await read($, view)
    const { branch, sessionId, sessions, byModel, byAgent, bySkill, totalUsd, engineUsd, error } = v
    const since = sinceText(v)
    const link = await read($, prLink)
    const rows = Math.max(1, (e.viewport?.rows ?? 30) - 4)

    if (error !== undefined) return <Text color="red">{error}</Text>
    if (branch === null) return <Text dimColor>Not inside a git repository.</Text>

    const now = Date.now()
    // Label shrinks and truncates; the right part keeps its width, so the
    // cost column stays on the right edge.
    const line = (label: string, usd: number, share: string | null, props: { bold?: boolean; color?: string } = {}) => (
      <Box flexDirection="row" justifyContent="space-between">
        <Box flexShrink={1}>
          <Text wrap="truncate-end" {...props}>{label}</Text>
        </Box>
        <Box flexShrink={0} marginLeft={1}>
          {share !== null && <Text dimColor>{share} </Text>}
          <Text {...props}>{formatUsd(usd)}</Text>
        </Box>
      </Box>
    )
    // The PR link sits right of the branch name and outside the truncating
    // label, so a long branch name never cuts it off.
    const header = (
      <Box flexDirection="row" justifyContent="space-between">
        <Box flexShrink={1}>
          <Box flexShrink={1}>
            <Text wrap="truncate-end" bold>{branch}</Text>
          </Box>
          {link?.branch === branch && (
            <Box flexShrink={0}>
              <Text> </Text>
              <Link href={link.url}>
                <Text color={PR_COLOR} underline>(#{link.number})</Text>
              </Link>
            </Box>
          )}
        </Box>
        <Box flexShrink={0} marginLeft={1}>
          <Text bold>{formatUsd(totalUsd)}</Text>
        </Box>
      </Box>
    )

    return (
      <Box flexDirection="column">
        {header}
        <Text dimColor>
          {'  '}{sessions.length} session{sessions.length === 1 ? '' : 's'}
        </Text>
        {since !== null && <Text dimColor wrap="truncate-end">  {since}</Text>}
        {engineUsd !== undefined && <Text dimColor>  this session, engine total {formatUsd(engineUsd)}</Text>}
        <Box marginTop={1}>
          <Text bold>By model</Text>
        </Box>
        {byModel.map(r => (
          <Box flexDirection="column">
            {line(`  - ${shortModel(r.model)}${r.isEstimated ? ' ~' : ''}`, r.usd, sharePct(r.usd, totalUsd))}
            <Text dimColor wrap="truncate-end">    {tokenLine(r)}</Text>
          </Box>
        ))}
        <Box marginTop={1}>
          <Text bold>By agent</Text>
        </Box>
        {byAgent.map(r => (
          <Box flexDirection="column">
            {line(`  - ${r.agent} · ${r.requests} req`, r.usd, sharePct(r.usd, totalUsd))}
            <Text dimColor wrap="truncate-end">    {tokenLine(r)}</Text>
          </Box>
        ))}
        <Box marginTop={1}>
          <Text bold>By skill</Text>
        </Box>
        {/* A view kept in $.state from before skills were tracked has none, until the next refresh. */}
        {(bySkill ?? []).map(r => (
          <Box flexDirection="column">
            {line(`  - ${skillLabel(r.skill)} · ${r.requests} req`, r.usd, sharePct(r.usd, totalUsd))}
            <Text dimColor wrap="truncate-end">    {tokenLine(r)}</Text>
          </Box>
        ))}
        <Box marginTop={1}>
          <Text bold>By session</Text>
        </Box>
        {sessions.slice(0, rows).map(s => {
          const active = s.sessionId === sessionId
          return (
            line(
              `  - ${active ? '● ' : '  '}${s.label ?? s.sessionId.slice(0, 8)}  ${relativeTime(s.updatedAt, now)}`,
              s.usd,
              null,
              active ? { bold: true, color: 'cyan' } : {},
            )
          )
        })}
      </Box>
    )
  })
}
