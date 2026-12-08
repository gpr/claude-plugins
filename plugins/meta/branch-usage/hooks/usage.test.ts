import { expect, test } from 'claude-code/testing'

import {
  DEFAULT_PRICES,
  addUsage,
  aggregate,
  branchDirName,
  projectDir,
  projectKey,
  baseTag,
  buildPrices,
  carriedFileName,
  carryOver,
  costUsd,
  matchesBase,
  sessionFileName,
  sinceText,
  summaryText,
  PR_COMMENT_MARKER,
  formatTokens,
  isPrSyncCommand,
  isTeammateArgs,
  newSessionFile,
  prCommentBody,
  priceFor,
  relativeTime,
  sharePct,
  shortModel,
  skillLabel,
} from './usage'

const usage = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
})

test('cost uses input, output and both cache rates', () => {
  const { price } = priceFor('claude-opus-5-5', DEFAULT_PRICES)
  // 1M of each: 4 + 20 + 0.2 + 5
  expect(Math.abs(costUsd(usage(1e6, 1e6, 1e6, 1e6), price) - 29.2) < 1e-6).toBe(true)
})

test('longest prefix wins and unknown models are flagged', () => {
  expect(priceFor('claude-opus-5-5', DEFAULT_PRICES).price.in).toBe(4)
  expect(priceFor('claude-opus-5', DEFAULT_PRICES).price.in).toBe(5)
  expect(priceFor('claude-sonnet-4-6', DEFAULT_PRICES).price.in).toBe(3)
  expect(priceFor('mystery-model', DEFAULT_PRICES).isKnown).toBe(false)
})

test('override replaces a prefix and keeps the rest', () => {
  const table = buildPrices('{"claude-haiku-4": {"in": 2, "out": 9}}')
  expect(priceFor('claude-haiku-4-5', table).price).toEqual({ in: 2, out: 9, cacheRead: 0.2, cacheWrite: 2.5 })
  expect(priceFor('claude-opus-5', table).price.in).toBe(5)
})

test('bad override names the option', () => {
  expect(() => buildPrices('{oops')).toThrow(/"prices" is not valid JSON/)
  expect(() => buildPrices('{"x": {"in": 1}}')).toThrow(/needs numeric/)
})

test('addUsage accumulates per agent and model', () => {
  let file = newSessionFile('s1', 'main', 0)
  file = addUsage(file, { agent: 'main', model: 'claude-sonnet-5-5', usage: usage(1000, 100) }, DEFAULT_PRICES, 1)
  file = addUsage(file, { agent: 'main', model: 'claude-sonnet-5-5', usage: usage(500, 50, 200, 10) }, DEFAULT_PRICES, 2)
  file = addUsage(file, { agent: 'Explore', model: 'claude-haiku-4-5', usage: usage(10, 5) }, DEFAULT_PRICES, 3)
  const row = file.rows['main|claude-sonnet-5-5|']
  expect(row.requests).toBe(2)
  expect(row.input).toBe(1500)
  expect(row.cacheRead).toBe(200)
  expect(Object.keys(file.rows).length).toBe(2)
  expect(file.updatedAt).toBe(3)
})

test('aggregate groups two sessions by model, agent and session', () => {
  let a = newSessionFile('a', 'main', 0)
  a = addUsage(a, { agent: 'main', model: 'claude-sonnet-5-5', usage: usage(1e6, 0) }, DEFAULT_PRICES, 10)
  let b = newSessionFile('b', 'main', 0)
  b = addUsage(b, { agent: 'main', model: 'claude-sonnet-5-5', usage: usage(1e6, 0) }, DEFAULT_PRICES, 20)
  b = addUsage(b, { agent: 'Explore', model: 'claude-haiku-4-5', usage: usage(1e6, 0) }, DEFAULT_PRICES, 20)
  const view = aggregate([a, b], 'main', 'b')
  expect(Math.abs(view.totalUsd - 5) < 1e-6).toBe(true)
  const sonnetUsd = view.byModel.find(r => r.model === 'claude-sonnet-5-5')?.usd ?? 0
  expect(Math.abs(sonnetUsd - 4) < 1e-6).toBe(true)
  expect(view.byAgent.map(r => r.agent).sort()).toEqual(['Explore', 'main'])
  expect(view.sessions.map(s => s.sessionId)).toEqual(['b', 'a'])
})

test('addUsage keeps one row per skill and moves a legacy row to the new key', () => {
  let file = newSessionFile('s1', 'main', 0)
  file = addUsage(file, { agent: 'main', model: 'claude-sonnet-5-5', skill: 'commit', usage: usage(10, 1) }, DEFAULT_PRICES, 1)
  file = addUsage(file, { agent: 'main', model: 'claude-sonnet-5-5', usage: usage(20, 2) }, DEFAULT_PRICES, 2)
  expect(file.rows['main|claude-sonnet-5-5|commit'].skill).toBe('commit')
  expect(file.rows['main|claude-sonnet-5-5|'].skill).toBe(undefined)
  expect(Object.keys(file.rows).length).toBe(2)

  const old = addUsage(newSessionFile('s2', 'main', 0), { agent: 'main', model: 'm', usage: usage(5, 0) }, DEFAULT_PRICES, 1)
  const legacy = { ...old, rows: { 'main|m': old.rows['main|m|'] } }
  const moved = addUsage(legacy, { agent: 'main', model: 'm', usage: usage(5, 0) }, DEFAULT_PRICES, 2)
  expect(Object.keys(moved.rows)).toEqual(['main|m|'])
  expect(moved.rows['main|m|'].input).toBe(10)
})

test('aggregate breaks cost down by skill; usage outside any skill and legacy rows are (no skill)', () => {
  let a = newSessionFile('a', 'main', 0)
  a = addUsage(a, { agent: 'main', model: 'claude-sonnet-5-5', skill: 'review', usage: usage(1e6, 0) }, DEFAULT_PRICES, 1)
  a = addUsage(a, { agent: 'Explore', model: 'claude-haiku-4-5', skill: 'review', usage: usage(1e6, 0) }, DEFAULT_PRICES, 2)
  const legacyRow = { model: 'claude-sonnet-5-5', agent: 'main', requests: 1, input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0, usd: 2, isEstimated: false }
  const b = { ...newSessionFile('b', 'main', 0), rows: { 'main|claude-sonnet-5-5': legacyRow } }
  const view = aggregate([a, b], 'main', 'a')
  expect(view.bySkill.map(r => skillLabel(r.skill))).toEqual(['review', '(no skill)'])
  expect(Math.abs(view.bySkill[0].usd - 3) < 1e-6).toBe(true)
  expect(view.bySkill[0].requests).toBe(2)
  // The other breakdowns carry no skill.
  expect(view.byModel.every(r => r.skill === undefined)).toBe(true)
  expect(view.byAgent.every(r => r.skill === undefined)).toBe(true)
  expect(summaryText(view)).toContain('### By skill')
  expect(summaryText(view)).toContain('| (no skill) |')
  const carried = carryOver([a], 'main', 'feat', null, 5)
  expect(carried?.rows['Explore|claude-haiku-4-5|review'].skill).toBe('review')
})

test('branch names are safe directory names', () => {
  expect(branchDirName('feat/x')).toBe('feat%2Fx')
  expect(formatTokens(12_340)).toBe('12.3k')
  expect(formatTokens(1_200_000)).toBe('1.2M')
})

test('shortModel strips the claude- prefix only', () => {
  expect(shortModel('claude-sonnet-5-5')).toBe('sonnet-5-5')
  expect(shortModel('gpt-x')).toBe('gpt-x')
})

test('relativeTime switches unit at 1m, 1h and 1d', () => {
  const now = 10 * 86_400_000
  const ago = (ms: number) => relativeTime(now - ms, now)
  expect(ago(59_000)).toBe('just now')
  expect(ago(60_000)).toBe('1m ago')
  expect(ago(59 * 60_000)).toBe('59m ago')
  expect(ago(60 * 60_000)).toBe('1h ago')
  expect(ago(23 * 3_600_000)).toBe('23h ago')
  expect(ago(24 * 3_600_000)).toBe('1d ago')
})

test('sharePct rounds and survives a zero total', () => {
  expect(sharePct(1.432, 2.58)).toBe('56%')
  expect(sharePct(0, 0)).toBe('0%')
})

test('isPrSyncCommand matches PR creation and pushes only', () => {
  expect(isPrSyncCommand('gh pr create --fill')).toBe(true)
  expect(isPrSyncCommand('git push')).toBe(true)
  expect(isPrSyncCommand('git push -u origin feat/x')).toBe(true)
  expect(isPrSyncCommand('git -C /repo push')).toBe(true)
  expect(isPrSyncCommand('npm test && git push')).toBe(true)
  expect(isPrSyncCommand('git push-foo')).toBe(false)
  expect(isPrSyncCommand('git status')).toBe(false)
  expect(isPrSyncCommand('gh pr view')).toBe(false)
})

test('prCommentBody starts with the marker and drops the session mark', () => {
  const file = addUsage(
    newSessionFile('abcdef123456', 'feat/x', 0),
    { agent: 'main', model: 'claude-opus-5-5', usage: usage(1000, 500) },
    DEFAULT_PRICES,
    1,
  )
  const body = prCommentBody(aggregate([file], 'feat/x', 'abcdef123456'))
  expect(body.startsWith(`${PR_COMMENT_MARKER}\n`)).toBe(true)
  expect(body.includes('●')).toBe(false)
})

test('file names carry the starting point', () => {
  expect(sessionFileName('s1', null)).toBe('s1@local.json')
  expect(sessionFileName('s1', 'abcdef1234567890')).toBe('s1@abcdef123456.json')
  expect(baseTag(null)).toBe('local')
})

test('matchesBase counts legacy files on feature branches only', () => {
  const legacy = { ...newSessionFile('a', 'x', 0), base: undefined }
  expect(matchesBase(legacy, 'b1', false)).toBe(true)
  expect(matchesBase(legacy, 'b1', true)).toBe(false)
  expect(matchesBase(legacy, null, true)).toBe(true)
  expect(matchesBase(newSessionFile('a', 'x', 0, 'b1'), 'b1', true)).toBe(true)
  expect(matchesBase(newSessionFile('a', 'x', 0, 'b1'), 'b2', true)).toBe(false)
  expect(matchesBase(newSessionFile('a', 'x', 0, null), null, true)).toBe(true)
})

test('carryOver merges rows, returns null when empty and shows as a labelled session', () => {
  expect(carryOver([], 'main', 'feat', 'b1', 0)).toBe(null)
  const a = addUsage(newSessionFile('a', 'main', 0, 'b1'), { agent: 'main', model: 'claude-sonnet-5-5', usage: usage(1e6, 0) }, DEFAULT_PRICES, 1)
  const b = addUsage(newSessionFile('b', 'main', 0, 'b1'), { agent: 'main', model: 'claude-sonnet-5-5', usage: usage(1e6, 0) }, DEFAULT_PRICES, 2)
  const carried = carryOver([a, b], 'main', 'feat', 'b1', 5)
  expect(carried?.base).toBe('b1')
  expect(carried?.rows['main|claude-sonnet-5-5|'].requests).toBe(2)
  const view = aggregate([carried as NonNullable<typeof carried>], 'feat', 's')
  expect(Math.abs(view.totalUsd - 4) < 1e-6).toBe(true)
  expect(view.sessions[0].label).toBe('↳ from main')
})

test('sinceText says where counting starts', () => {
  const base = aggregate([], 'main', 's', { base: 'abcdef1234', baseRef: 'origin/main', isDefault: true })
  expect(sinceText(base)).toBe('since abcdef1 (origin/main)')
  expect(sinceText({ ...base, isDefault: false })).toBe('since abcdef1 (branch start)')
  expect(sinceText({ ...base, base: null })?.startsWith('no remote yet')).toBe(true)
  expect(summaryText(base).includes('since abcdef1')).toBe(true)
})

test('carried file names are safe and tagged with the starting point', () => {
  expect(carriedFileName('feat/x', 'abcdef1234567890')).toBe('carried-feat%2Fx@abcdef123456.json')
  expect(carriedFileName('main', null)).toBe('carried-main@local.json')
})

// Strings as `ps -o args=` prints them: argv joined by spaces, no quotes.
test('isTeammateArgs spots a terminal-pane teammate command line only', () => {
  const teammate =
    'node /usr/lib/claude/cli.js --agent-id scout@team --agent-name scout --team-name team --agent-color blue --parent-session-id abc'
  expect(isTeammateArgs(teammate)).toBe(true)
  expect(isTeammateArgs('claude --agent-id=a@t --team-name=t --parent-session-id=p')).toBe(true)
  expect(isTeammateArgs('claude explain how --agent-id and --team-name work')).toBe(false)
  expect(isTeammateArgs('claude what do --agent-id x@team --team-name team mean')).toBe(false)
  expect(isTeammateArgs('claude --agent-id a@one --team-name two --parent-session-id p')).toBe(false)
  expect(isTeammateArgs('claude')).toBe(false)
  expect(isTeammateArgs('claude --agent reviewer')).toBe(false)
  expect(isTeammateArgs('claude --prompt x--team-names')).toBe(false)
})

test('a repository gets one directory under the data folder, its root path kept whole', () => {
  expect(projectKey('/home/me/repo')).toBe('%2Fhome%2Fme%2Frepo')
  expect(projectKey('/home/me/repo/')).toBe(projectKey('/home/me/repo'))
  expect(projectKey('/a-b')).not.toBe(projectKey('/a/b'))
  expect(projectKey('C:\\work\\repo')).toBe('C%3A%5Cwork%5Crepo')
  expect(projectDir('/cfg/plugins/data/bu/', '/r')).toBe('/cfg/plugins/data/bu/projects/%2Fr')
})

test('a repository path too long for one file name keeps its start and gains a hash', () => {
  const deep = `/home/me/${'プロジェクト/'.repeat(12)}repo`
  const key = projectKey(deep)
  expect(key.length).toBeLessThanOrEqual(200)
  expect(key.startsWith(encodeURIComponent('/home/me/'))).toBe(true)
  expect(projectKey(`${deep}2`)).not.toBe(key)
  expect(projectKey(deep)).toBe(key)
})
