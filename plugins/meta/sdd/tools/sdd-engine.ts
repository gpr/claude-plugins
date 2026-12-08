// sdd-engine.ts - deterministic tooling for the spec-driven workflow.
//
// Everything that must stay exact (spec merge, ID traceability, base-version conflicts,
// test freezing, ADR status) lives here, so no agent ever has to "rewrite" a spec. Output is
// terse on purpose: it is read by agents.
//
// One file with no imports: the mod (hooks/register.tsx) runs it in-process through a Host
// built on `$.fs` and `$.process`, and tools/sdd.ts runs it from a shell through a Host built
// on node:fs. Every file and process access goes through the Host.

export const USAGE = `sdd - deterministic tooling for the spec-driven workflow.

Living specs are OKF concepts: \`specs/capabilities/<id>.md\` (type Capability, acceptance
criteria AC-NN) and \`specs/invariants/<id>.md\` (type Invariant). Tests and tasks cite
\`capabilities/<id>#AC-NN\` and \`invariants/<id>\`. ADRs are \`adrs/NNNN_<slug>.md\`, cited ADR-NNNN.

Usually called through the plugin's \`sdd\` tool (mcp__sdd__sdd), args as a list.

Commands
  init [--survey] [key=value ...]    create specs/ adrs/ changes/ tests/acceptance/, the concept
                                     templates and .claude/sdd.json (key=value: its first values);
                                     lists existing ADR/test dirs; --survey writes nothing
  config                             print the effective configuration (test commands, dirs)
  new <change> [--title T]           scaffold changes/<change>/
  status [<change>] [--json]         list changes / show one
  set-status <change> <status>       draft|approved|implementing|verified|archived
  delta-new <change> <concept> [--title T]
                                     capabilities/<id> or invariants/<id>: a new concept from its
                                     template, or a CapabilityDelta when the capability exists
  delta-stub <change> <ref> [--retire | --deprecate | --section NAME]
                                     copy living text with its base hash: <capability>#AC-NN,
                                     a capability section, or a whole invariant
  adr-new <title> [--supersedes ADR-NNNN]
  adr-accept <ADR-NNNN>              draft -> stable (+ deprecates the superseded one)
  check <change> [--tests]           traceability + conflicts (+ acceptance coverage)
  context <change> <task> [--plan]   minimal context bundle for one task
  context <change> --contract        the contract-designer's bundle (touched criteria, contract files)
  contract-stub <change> <path> [--retire]
                                     copy a living contract file (api/*.tsp, cli/*.md, ui/*.html) with
                                     its base hash, or start a new one from its template; --retire
                                     records it in intent.md retire_contracts
  contract-diff <change>             the change's contract files against the living ones (Gate 1)
  contract-preview <change> [--remove]
                                     the living contracts with the change's files over them, in
                                     <worktree_dir>/sdd-<change>-contracts, for contract_cmd ({dir})
  freeze <change> [--after-code]     record hashes of the whole acceptance dir and the base commit
                                     (and the commit the Baseline tests pass on)
  baseline-tree <change> [--remove] [--link PATH ...]
                                     worktree at that commit with the acceptance tests (and links to
                                     installed dependencies), to re-run the Baseline tests there
  verify-frozen <change>             fail if an acceptance file was modified, deleted or added after
                                     freeze (a change the base merged in is accepted)
  sync <change> [--dry-run] [--force]
                                     merge origin/<base> in first (started changes), then the delta
                                     into living specs and the contract files into contracts_dir,
                                     accept ADRs, archive
  bundle <specs|adrs|change> [--fix] validate (and repair) an OKF bundle
Branch / PR / resume (git + gh; the lead runs them)
  start <slug> --title T [--pr-title P] [--base B] [--requires a,b]
                                     generate the change id <NNNN>-<YYMMDD>-<slug>, branch
                                     sdd/<change>, worktree (in_place: checked out
                                     here), scaffold, push, draft PR
  requires <change> [<dep>... | --clear]
                                     set (or show) the changes this one needs merged first
  deps <change>                      state of the required changes (exit 1 unless all merged)
  checkpoint <change> [--status S] [--phase P] [-m MSG]
                                     record the status and phase, commit everything, push
  set-pr <change> <number> [--url U]  record a PR created by hand
  resume <change> [--pr N]           fetch the branch, (re)create its worktree (in_place: check it
                                     out here), show the phase;
                                     refuses while a required change is not merged into the base
  finish <change>                    after sync: phase done, commit, merge a moved base, push,
                                     mark the PR ready
Exit code: 0 ok, 1 errors found, 2 usage error.
`

// ------------------------------------------------------------------- host ---
export type Kind = 'file' | 'dir'

export interface HostEntry {
  name: string
  /** What the entry is, symlinks followed; undefined for a broken link or anything else. */
  kind: Kind | undefined
  isLink: boolean
}

export interface RunResult {
  exitCode: number
  stdout: string
  stderr: string
}

export interface RunInit {
  cwd: string
  timeoutMs?: number
  env?: Record<string, string>
}

export interface Host {
  /** The directory the command runs in (absolute, POSIX separators). */
  cwd: string
  env: Record<string, string | undefined>
  /** Absolute path of the plugin's skills/change/templates directory. */
  templates: string
  /** UTF-8 text; throws when the file cannot be read. */
  read(path: string): Promise<string>
  readBytes(path: string): Promise<Uint8Array>
  /** Writes the file, creating its parent directories, replacing it atomically where it can. */
  write(path: string, text: string): Promise<void>
  /** `file` or `dir` (symlinks followed), undefined when nothing is there. */
  kind(path: string): Promise<Kind | undefined>
  list(path: string): Promise<HostEntry[]>
  mkdir(path: string): Promise<void>
  /** Removes a file or a whole directory tree; nothing there is not an error. */
  remove(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  copyTree(from: string, to: string): Promise<void>
  symlink(target: string, path: string): Promise<void>
  /** Throws when the program cannot be started (the OSError of a subprocess). */
  run(argv: string[], init: RunInit): Promise<RunResult>
  now(): Date
}

export class Exit extends Error {
  readonly code: number
  constructor(code: number) {
    super(`exit ${code}`)
    this.code = code
  }
}

// ------------------------------------------------------------------ paths ---
// POSIX paths as strings: the engine never touches a path but through the Host.
export function normPath(p: string): string {
  const abs = p.startsWith('/')
  const out: string[] = []
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop()
      else if (!abs) out.push('..')
    } else out.push(part)
  }
  const s = out.join('/')
  return abs ? `/${s}` : s || '.'
}

export function join(...parts: string[]): string {
  let out = ''
  for (const p of parts) {
    if (p === '') continue
    if (p.startsWith('/') || out === '') out = p
    else out = out.endsWith('/') ? out + p : `${out}/${p}`
  }
  return out
}

export function dirname(p: string): string {
  const i = p.replace(/\/+$/, '').lastIndexOf('/')
  if (i < 0) return '.'
  if (i === 0) return '/'
  return p.slice(0, i)
}

export function basename(p: string): string {
  const s = p.replace(/\/+$/, '')
  return s.slice(s.lastIndexOf('/') + 1)
}

export function suffix(p: string): string {
  const name = basename(p)
  const i = name.lastIndexOf('.')
  return i > 0 ? name.slice(i) : ''
}

export function stem(p: string): string {
  const name = basename(p)
  const s = suffix(name)
  return s ? name.slice(0, -s.length) : name
}

export function withoutSuffix(p: string): string {
  const s = suffix(p)
  return s ? p.slice(0, -s.length) : p
}

/** `p` relative to `root`, or undefined when it is not below it (Path.relative_to). */
export function relativeTo(p: string, root: string): string | undefined {
  const a = normPath(p)
  const b = normPath(root)
  if (a === b) return '.'
  const pre = b === '/' ? '/' : `${b}/`
  return a.startsWith(pre) ? a.slice(pre.length) : undefined
}

export function isRelativeTo(p: string, root: string): boolean {
  return relativeTo(p, root) !== undefined
}

/** Path parts, as `Path(p).parts` gives them for a relative path. */
export function parts(p: string): string[] {
  return p.split('/').filter(x => x !== '' && x !== '.')
}

/** Python's ordering of Path objects: part by part. */
export function comparePaths(a: string, b: string): number {
  const pa = a.split('/')
  const pb = b.split('/')
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const c = cmp(pa[i] as string, pb[i] as string)
    if (c) return c
  }
  return pa.length - pb.length
}

export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function sortedStrings(xs: Iterable<string>): string[] {
  return [...xs].sort(cmp)
}

export function sortedPaths(xs: Iterable<string>): string[] {
  return [...xs].sort(comparePaths)
}

// --------------------------------------------------------- python helpers ---
export function strip(s: string, chars?: string): string {
  return lstrip(rstrip(s, chars), chars)
}

export function lstrip(s: string, chars?: string): string {
  let i = 0
  while (i < s.length && (chars === undefined ? isSpace(s[i] as string) : chars.includes(s[i] as string))) i++
  return s.slice(i)
}

export function rstrip(s: string, chars?: string): string {
  let i = s.length
  while (i > 0 && (chars === undefined ? isSpace(s[i - 1] as string) : chars.includes(s[i - 1] as string))) i--
  return s.slice(0, i)
}

function isSpace(c: string): boolean {
  return /\s/.test(c)
}

export function splitlines(s: string): string[] {
  if (s === '') return []
  const out = s.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/)
  if (out[out.length - 1] === '') out.pop()
  return out
}

export function partition(s: string, sep: string): [string, string, string] {
  const i = s.indexOf(sep)
  return i < 0 ? [s, '', ''] : [s.slice(0, i), sep, s.slice(i + sep.length)]
}

export function rpartitionTail(s: string, sep: string): string {
  const i = s.lastIndexOf(sep)
  return i < 0 ? s : s.slice(i + sep.length)
}

export function removePrefix(s: string, p: string): string {
  return p && s.startsWith(p) ? s.slice(p.length) : s
}

export function removeSuffix(s: string, p: string): string {
  return p && s.endsWith(p) ? s.slice(0, -p.length) : s
}

export function capitalize(s: string): string {
  return s ? (s[0] as string).toUpperCase() + s.slice(1).toLowerCase() : s
}

export function count(s: string, sub: string): number {
  return s.split(sub).length - 1
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** `re.fullmatch`: the whole string matches. */
export function full(re: RegExp, s: string): RegExpExecArray | null {
  const r = new RegExp(`^(?:${re.source})$`, re.flags.replace('g', ''))
  return r.exec(s)
}

/** `re.match`: a match at the start. */
export function at0(re: RegExp, s: string): RegExpExecArray | null {
  const r = new RegExp(`^(?:${re.source})`, re.flags.replace('g', '').replace('m', ''))
  return r.exec(s)
}

export function findAll(re: RegExp, s: string): RegExpExecArray[] {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`
  return [...s.matchAll(new RegExp(re.source, flags))]
}

/** `re.findall` for a pattern with at most one group. */
export function findAllText(re: RegExp, s: string): string[] {
  return findAll(re, s).map(m => (m.length > 1 ? (m[1] ?? '') : m[0]))
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')
}

export function uniqSorted(xs: Iterable<string>): string[] {
  return sortedStrings(new Set(xs))
}

/** `json.dumps` as Python writes it: ASCII-only, `, ` and `: ` separators, or an indent. */
export function pyJson(v: unknown, indent?: number, level = 0): string {
  if (v === null || v === undefined) return 'null'
  if (v === true) return 'true'
  if (v === false) return 'false'
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : pyFloat(v)
  if (typeof v === 'string') return asciiJson(v)
  const nl = indent === undefined ? '' : `\n${' '.repeat(indent * (level + 1))}`
  const end = indent === undefined ? '' : `\n${' '.repeat(indent * level)}`
  const sep = indent === undefined ? ', ' : ','
  if (Array.isArray(v)) {
    if (!v.length) return '[]'
    return `[${v.map(x => nl + pyJson(x, indent, level + 1)).join(sep)}${end}]`
  }
  const entries = Object.entries(v as Record<string, unknown>)
  if (!entries.length) return '{}'
  return `{${entries.map(([k, x]) => `${nl}${asciiJson(k)}: ${pyJson(x, indent, level + 1)}`).join(sep)}${end}}`
}

function asciiJson(s: string): string {
  return JSON.stringify(s).replace(/[\u0080-\uffff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

function pyFloat(n: number): string {
  const s = String(n)
  return s.includes('.') || s.includes('e') ? s : `${s}.0`
}

/** Python's `str()` of a value read from JSON or front matter. */
export function pyStr(v: unknown): string {
  if (v === null || v === undefined) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : pyFloat(v)
  if (typeof v === 'string') return v
  return pyRepr(v)
}

export function pyRepr(v: unknown): string {
  if (typeof v === 'string') return v.includes("'") && !v.includes('"') ? `"${v}"` : `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(', ')}]`
  if (v !== null && typeof v === 'object') return `{${Object.entries(v).map(([k, x]) => `${pyRepr(k)}: ${pyRepr(x)}`).join(', ')}}`
  return pyStr(v)
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const buf = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function utcStamp(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}Z`
}

// -------------------------------------------------------------- constants ---
export const STATUSES = ['draft', 'approved', 'implementing', 'verified', 'archived']
// intent.md `size`: a full change, a fix of an existing criterion, or a baseline (adopt) that
// only writes down behavior the code already has.
export const SIZES = ['change', 'fix', 'baseline']
// Workflow phases (same ids as hooks/phase.ts PHASES, plus `done`), with the statuses a
// change may have while in each (a fix is still `draft` through plan and acceptance).
export const PHASES = ['spec', 'contract', 'gate1', 'plan', 'gate2', 'acceptance', 'implement', 'verify', 'sync', 'done']
export const PHASE_STATUSES: Record<string, string[]> = {
  spec: ['draft'],
  contract: ['draft'],
  gate1: ['draft'],
  plan: ['draft', 'approved'],
  gate2: ['draft', 'approved'],
  acceptance: ['draft', 'implementing'],
  implement: ['implementing'],
  verify: ['implementing'],
  sync: ['verified'],
  done: ['archived'],
}
export const PHASE_STEPS: Record<string, string> = {
  spec: 'step 2: spec-author writes intent, capabilities, invariants, ADRs (files may be partial: sdd check)',
  contract: 'step 2.4: contract-designer writes the contract files of the intent\'s surface',
  gate1: 'step 3: show Gate 1 to the user',
  plan: 'step 4: planner writes plan.md and tasks.md',
  gate2: 'step 5: sdd check, then checkpoint --status implementing',
  acceptance: 'step 6: acceptance-tester for the open (test) tasks',
  implement: 'step 7: implementers for the open (impl) tasks',
  verify: 'step 8: verifier, then code-review',
  sync: 'step 8.4: sdd sync, then sdd finish',
  done: 'nothing left: the PR is ready for review',
}
// Contracts: the public surface a change declares in intent.md `surface:`, one directory per
// kind below `changes/<id>/contracts/` and the living `contracts_dir`. A file is the unit: the
// change's copy replaces the living one. `contract-stub` puts the living file's hash in a
// `base:` line, so `check` sees when the living file moved since the copy.
export const SURFACES: Record<string, string> = { api: '.tsp', cli: '.md', ui: '.html' }
const CONTRACT_BASE_RE = /^(?:\/\/|<!--)\s*base:\s*([0-9a-f]{8})\s*(?:-->)?\s*$/
const CLI_SECTIONS = ['Synopsis', 'Options', 'Output', 'Exit codes']
const CONTRACT_SHOW_MAX = 60 // lines: a longer file is listed by path in contract-diff and context
const TASK_RE = /^- \[( |x|X)\] (T\d+) \((test|impl|chore)\) (.*)$/
const BASE_RE = /^<!--\s*base:\s*([0-9a-f]{8})\s*-->\s*$/

// OKF concepts of the living specs. Ids are paths below specs/ without `.md`.
const CAP = 'capabilities'
const INV = 'invariants'
const SEG = '[a-z0-9][a-z0-9_]*'
const CONCEPT_ID_RE = new RegExp(`(?:${CAP}|${INV})(?:/${SEG})+`)
// A citation in tasks, plans and tests: `capabilities/<id>#AC-NN` or `invariants/<id>`.
const REF_RE = new RegExp(`(?<![\\w/.-])((?:${CAP}|${INV})(?:/${SEG})+)(#AC-\\d{2,})?(?![\\w/-]|\\.\\w)`, 'g')
const AC_HEAD_RE = /^### (AC-\d{2,}):\s*(.*)$/
const RETIRED_RE = /^- \*\*Retired\*\*:?\s*(.*)$/
const BASELINE_RE = /^- \*\*Baseline\*\*:?\s*(.*)$/
const ADR_RE = /ADR-\d{4}/g
const ADR_FILE_RE = /(\d{4})_([a-z0-9_]+)\.md/
const OKF_STATUSES = ['draft', 'stable', 'deprecated']
const CAP_SECTIONS = ['Intent', 'Scope', 'Acceptance criteria', 'Invariants', 'Decisions', 'Verification']
const INV_SECTIONS = ['Statement', 'Scope', 'Rationale', 'Enforcement', 'Examples', 'Exceptions']
// Units a CapabilityDelta can replace besides its ACs; Title and Description are front matter.
const EDITABLE = ['Title', 'Description', ...CAP_SECTIONS.filter(s => s !== 'Acceptance criteria')]
const DELTA_SECTIONS = ['ADDED', 'MODIFIED', 'RETIRED', 'SECTIONS']
// Sections whose links are resolved, and whose ADR links count as citing the ADR.
const LINK_SECTIONS = ['Invariants', 'Decisions', 'Rationale']

export const DEFAULT_CFG = {
  specs_dir: 'specs',
  changes_dir: 'changes',
  adr_dir: 'adrs',
  acceptance_dir: 'tests/acceptance',
  acceptance_cmd: 'pytest -q {files}',
  unit_cmd: 'pytest -q tests/unit',
  base_branch: '', // empty: the remote's default branch, else main
  branch_prefix: 'sdd/',
  worktree_dir: '.claude/worktrees',
  in_place: false, // true: start/resume check the branch out here, no worktree (headless sessions)
  contracts_dir: 'contracts',
  contract_cmd: '', // validates `contract-preview`'s {dir} (e.g. `npx tsp compile {dir}/api/sdd-main.tsp --no-emit`); agents run it
}
export type Cfg = Record<string, unknown> & typeof DEFAULT_CFG

const RESERVED = new Set(['index.md', 'log.md']) // generated OKF files, never concepts
const OKF_VERSION = '0.2'
const LOG_TITLE = '# Update Log\n'

const COMMENT_RE = /<!--(?!\s*base:)[\s\S]*?-->/g
const ANY_COMMENT_RE = /<!--[\s\S]*?-->/g
const PLACEHOLDER_RE = /<[A-Za-z][^<>\n]*>/

export function stripComments(text: string, keepBase = true): string {
  return text.replace(keepBase ? COMMENT_RE : ANY_COMMENT_RE, '').replace(/\n{3,}/g, '\n\n')
}

/** `lines` with every HTML comment blanked, line count kept: headings are found on these. */
export function masked(lines: string[]): string[] {
  return lines.join('\n').replace(ANY_COMMENT_RE, m => '\n'.repeat(count(m, '\n'))).split('\n')
}

export function trim(lines: string[]): string[] {
  let a = 0
  let b = lines.length
  while (a < b && !strip(lines[a] as string)) a++
  while (b > a && !strip(lines[b - 1] as string)) b--
  return lines.slice(a, b)
}

/** Base hash of a unit: comments dropped, trailing spaces and blank edges ignored. */
export async function digest(lines: string[]): Promise<string> {
  const text = stripComments(lines.join('\n'), false)
  const norm = strip(text.split('\n').map(l => rstrip(l)).join('\n'), '\n')
  return (await sha256Hex(norm)).slice(0, 8)
}

// ------------------------------------------------------------ front matter --
const PLAIN_RE = /[A-Za-z0-9_./@+-]+|[a-z]+:[^\s:#,[\]{}]+/
const NUMBERISH_RE = /[-+.]?(\d[\d_]*)?(\.[\d_]*)?([eE][-+]?\d+)?|0x[0-9a-fA-F_]+|0o[0-7_]+/

export function yamlQuote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** A string as a YAML scalar: plain when that reads back unchanged, else double-quoted. */
export function scalar(s: string): string {
  if (full(/\d{4}-\d{2}-\d{2}/, s)) return s
  if (full(PLAIN_RE, s) && !full(NUMBERISH_RE, s) && !'-.@'.includes(s[0] as string)
    && !['null', 'true', 'false', '~', 'yes', 'no', 'on', 'off'].includes(s.toLowerCase())) return s
  return yamlQuote(s)
}

function splitFlow(s: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  let quote: string | null = null
  for (const ch of s) {
    if (quote) {
      cur += ch
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
      cur += ch
    } else if (ch === '[' || ch === '{') {
      depth++
      cur += ch
    } else if (ch === ']' || ch === '}') {
      depth--
      cur += ch
    } else if (ch === ',' && depth === 0) {
      out.push(strip(cur))
      cur = ''
    } else cur += ch
  }
  if (strip(cur)) out.push(strip(cur))
  return out
}

export type Yaml = string | null | Yaml[] | { [k: string]: Yaml }
export type YamlMap = { [k: string]: Yaml }

export function parseInline(raw: string): Yaml {
  const s = strip(raw)
  if (s === '' || s === 'null' || s === '~') return null
  if (s.startsWith('[') && s.endsWith(']')) return splitFlow(s.slice(1, -1)).map(parseInline)
  if (s.startsWith('{') && s.endsWith('}')) {
    const out: YamlMap = {}
    for (const x of splitFlow(s.slice(1, -1))) {
      const [k, , v] = partition(x, ':')
      out[strip(k)] = parseInline(v)
    }
    return out
  }
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') return s.slice(1, -1).replace(/\\(.)/g, '$1')
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") return s.slice(1, -1).replace(/''/g, "'")
  return s
}

function indentOf(l: string): number {
  return l.length - lstrip(l).length
}

/** An indented block: a sequence (`- x`, `- k: v`) or a one-level mapping. */
function parseBlock(lines: string[]): Yaml {
  const ind = Math.min(...lines.map(indentOf))
  if (strip(lines[0] as string).startsWith('- ')) {
    const items: Yaml[] = []
    for (const l of lines) {
      const body = l.slice(ind)
      if (body.startsWith('- ')) {
        const head = body.slice(2)
        if (/^[\w-]+:(\s|$)/.test(head)) {
          const [k, , v] = partition(head, ':')
          items.push({ [strip(k)]: parseInline(v) })
        } else items.push(parseInline(head))
      } else {
        const last = items[items.length - 1]
        if (last !== undefined && last !== null && typeof last === 'object' && !Array.isArray(last)
          && body.includes(':')) {
          const [k, , v] = partition(strip(body), ':')
          last[strip(k)] = parseInline(v)
        }
      }
    }
    return items
  }
  const out: YamlMap = {}
  for (const l of lines) {
    if (indentOf(l) === ind && l.includes(':')) {
      const [k, , v] = partition(strip(l), ':')
      out[strip(k)] = parseInline(v)
    }
  }
  return out
}

/** A `|` or `>` block scalar: literal or folded, with YAML's chomping (`-`, `+`, clip). */
function blockScalar(indicator: string, src: string[]): string {
  let lines = [...src]
  while (lines.length && !strip(lines[lines.length - 1] as string)) lines = lines.slice(0, -1)
  const body = lines.filter(l => strip(l))
  const ind = body.length ? Math.min(...body.map(indentOf)) : 0
  lines = lines.map(l => (strip(l) ? l.slice(ind) : ''))
  let text: string
  if (indicator.startsWith('|')) text = lines.join('\n')
  else {
    // folded: a line break is a space, an empty line is a newline
    text = ''
    let prevEmpty = true
    for (const l of lines) {
      if (!l) {
        text += '\n'
        prevEmpty = true
      } else {
        text += (prevEmpty ? '' : ' ') + l
        prevEmpty = false
      }
    }
  }
  if (indicator.includes('-')) return text
  return text ? `${text}\n` : ''
}

export function parseValue(raw: string): Yaml {
  const [first = '', ...more] = raw.split('\n')
  const head = strip(first)
  if (full(/[|>][-+]?\d?/, head)) return blockScalar(head, more)
  const rest = more.filter(l => strip(l) && !strip(l).startsWith('#'))
  if (!head && rest.length) return parseBlock(rest)
  if (rest.length && !'[{'.includes(head.slice(0, 1) || 'x')) {
    // a quoted or plain scalar that goes on over several lines: line breaks fold to spaces
    return parseInline([head, ...rest.map(l => strip(l))].join(' '))
  }
  return parseInline(first)
}

export type Value = unknown

function flow(v: Value): string {
  if (v === null || v === undefined) return 'null'
  if (Array.isArray(v)) return `[${v.map(flow).join(', ')}]`
  if (typeof v === 'object') return `{${Object.entries(v as object).map(([k, x]) => `${k}: ${flow(x)}`).join(', ')}}`
  return scalar(pyStr(v))
}

function isMap(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/** Text after `key:` for a value (inline with a leading space, or an indented block). */
export function renderValue(v: Value): string {
  if (isMap(v)) {
    const e = Object.entries(v)
    return e.length ? e.map(([k, x]) => `\n  ${k}: ${flow(x)}`).join('') : ' {}'
  }
  if (Array.isArray(v) && v.length && v.every(isMap)) {
    let out = ''
    for (const item of v as Record<string, unknown>[]) {
      Object.entries(item).forEach(([k, x], i) => {
        out += `\n  ${i === 0 ? '- ' : '  '}${k}: ${flow(x)}`
      })
    }
    return out
  }
  return ` ${flow(v)}`
}

/** Front matter as ordered raw entries (key -> text after `key:`, continuation lines
 * included), so keys sdd does not manage round-trip byte for byte. */
export class FM {
  raw: Map<string, string>

  constructor(raw?: Map<string, string>) {
    this.raw = new Map(raw ?? [])
  }

  static parse(block: string): FM {
    const raw = new Map<string, string>()
    let key: string | null = null
    for (const line of block.split('\n')) {
      const m = /^([A-Za-z_][\w-]*):(.*)$/.exec(line)
      if (m) {
        key = m[1] as string
        raw.set(key, m[2] as string)
      } else if (key !== null) raw.set(key, `${raw.get(key)}\n${line}`)
    }
    return new FM(raw)
  }

  get(k: string): Yaml {
    const r = this.raw.get(k)
    return r === undefined ? null : parseValue(r)
  }

  str(k: string): string {
    const v = this.get(k)
    return typeof v === 'string' ? v : ''
  }

  list(k: string): Yaml[] {
    const v = this.get(k)
    return Array.isArray(v) ? v : []
  }

  has(k: string): boolean {
    return this.raw.has(k)
  }

  set(k: string, v: Value): void {
    this.raw.set(k, renderValue(v))
  }

  setdefault(k: string, v: Value): void {
    if (!this.raw.has(k)) this.set(k, v)
  }

  pop(k: string): void {
    this.raw.delete(k)
  }

  copy(): FM {
    return new FM(this.raw)
  }

  text(): string {
    let out = ''
    for (const [k, v] of this.raw) out += `${k}:${rstrip(v)}\n`
    return out
  }

  equals(other: FM): boolean {
    return this.text() === other.text()
  }
}

export interface Doc {
  fm: FM
  body: string
}

export function splitDoc(text: string): Doc {
  if (!text.startsWith('---\n')) return { fm: new FM(), body: text }
  const end = text.indexOf('\n---', 3)
  if (end < 0) return { fm: new FM(), body: text }
  return { fm: FM.parse(text.slice(4, end)), body: lstrip(text.slice(end + 4), '\n') }
}

export function docText(fm: FM, body: string): string {
  return `---\n${fm.text()}---\n\n${lstrip(body, '\n')}`
}

export function sourcesOf(fm: FM): string[] {
  const out: string[] = []
  for (const s of fm.list('sources')) {
    const r = isMap(s) ? s.resource : s
    if (typeof r === 'string' && r) out.push(r)
  }
  return out
}

/** `sources` as OKF entries: plain strings become `{resource: <path>}`. */
export function sourcesEntries(fm: FM): YamlMap[] {
  return fm.list('sources').filter(s => truthy(s)).map(s => (isMap(s) ? (s as YamlMap) : { resource: s }))
}

export function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === 'object') return Object.keys(v as object).length > 0
  return true
}

export function mergeSources(fm: FM, extra: YamlMap[]): void {
  const have = sourcesEntries(fm)
  const seen = new Set(have.map(s => s.resource))
  for (const s of extra) {
    if (!seen.has(s.resource)) {
      have.push(s)
      seen.add(s.resource)
    }
  }
  fm.set('sources', [...have].sort((a, b) => cmp(pyStr(a.resource ?? ''), pyStr(b.resource ?? ''))))
}

// --------------------------------------------------------- concept bodies --
export class Section {
  name: string // "" for the preamble (the `# Title` heading)
  lines: string[] // without the `## ` heading
  constructor(name: string, lines: string[]) {
    this.name = name
    this.lines = lines
  }

  get content(): string[] {
    return trim(this.lines)
  }
}

export function splitSections(body: string): Section[] {
  const lines = body.split('\n')
  const mk = masked(lines)
  const secs = [new Section('', [])]
  lines.forEach((line, i) => {
    const m = mk[i] as string
    if (m.startsWith('## ')) secs.push(new Section(strip(m.slice(3)), []))
    else (secs[secs.length - 1] as Section).lines.push(line)
  })
  return secs
}

export function joinSections(secs: Section[]): string {
  let out = secs.length ? trim((secs[0] as Section).lines) : []
  for (const s of secs.slice(1)) out = [...out, '', `## ${s.name}`, '', ...s.content]
  return `${strip(out.join('\n'), '\n').replace(/\n{3,}/g, '\n\n')}\n`
}

export class AC {
  id: string
  title: string
  lines: string[] // heading + body, base comment removed
  base: string | null
  constructor(id: string, title: string, lines: string[], base: string | null = null) {
    this.id = id
    this.title = title
    this.lines = lines
    this.base = base
  }

  get text(): string {
    return trim(this.lines).join('\n')
  }

  digest(): Promise<string> {
    return digest(this.lines)
  }

  /** The retirement reason ('' when given without one), or null for a live AC. */
  get retired(): string | null {
    for (const l of this.lines.slice(1)) {
      const m = RETIRED_RE.exec(strip(l))
      if (m) return strip(m[1] as string)
    }
    return null
  }

  /** Where existing code already does this ('' when unnamed), or null for new behavior.
   * A marker inside an HTML comment (template guidance) does not count. */
  get baseline(): string | null {
    for (const l of masked(this.lines).slice(1)) {
      const m = BASELINE_RE.exec(strip(l))
      if (m) return strip(m[1] as string)
    }
    return null
  }

  /** The criterion as it is merged into the living spec: the marker only matters in a change. */
  withoutBaseline(): AC {
    const mk = masked(this.lines)
    const keep = this.lines.filter((_, i) => !BASELINE_RE.test(strip(mk[i] as string)))
    return new AC(this.id, this.title, keep, this.base)
  }

  has(word: string): boolean {
    return this.lines.some(l => strip(l).startsWith(`- **${word}**`))
  }
}

/** Criteria of a section. A criterion runs to the next `###` heading; lines under any
 * other `###` heading belong to no criterion (`strayHeadings` reports them). */
export function splitAcs(lines: string[]): [string[], AC[]] {
  const pre: string[] = []
  const acs: AC[] = []
  let stray = false
  const mk = masked(lines)
  lines.forEach((line, i) => {
    const m = mk[i] as string
    const h = AC_HEAD_RE.exec(m)
    if (h) {
      acs.push(new AC(h[1] as string, strip(h[2] as string), [line]))
      stray = false
    } else if (m.startsWith('### ')) stray = true
    else if (stray) return
    else if (!acs.length) pre.push(line)
    else {
      const b = BASE_RE.exec(strip(line))
      const last = acs[acs.length - 1] as AC
      if (b) last.base = b[1] as string
      else last.lines.push(line)
    }
  })
  return [pre, acs]
}

/** `###` headings that are not `### AC-NN: <name>`: sync would not keep what they hold. */
export function strayHeadings(lines: string[]): string[] {
  return masked(lines).filter(m => m.startsWith('### ') && !AC_HEAD_RE.test(m)).map(m => strip(m.slice(4)))
}

/** `### Name` blocks of a section: (lines before the first, [(name, lines)]). */
export function splitSubsections(lines: string[]): [string[], [string, string[]][]] {
  const pre: string[] = []
  const subs: [string, string[]][] = []
  const mk = masked(lines)
  lines.forEach((line, i) => {
    const m = mk[i] as string
    if (m.startsWith('### ')) subs.push([strip(m.slice(4)), []])
    else if (subs.length) (subs[subs.length - 1] as [string, string[]])[1].push(line)
    else pre.push(line)
  })
  return [pre, subs]
}

export function acSortKey(ac: AC): number {
  return parseInt(ac.id.slice(3), 10)
}

export function h1(body: string): string {
  const l = body.split('\n').find(x => x.startsWith('# '))
  return l === undefined ? '' : strip(l.slice(2))
}

/** A Capability or Invariant document, as front matter plus `##` sections. */
export class Concept {
  path: string
  fm: FM
  secs: Section[]

  constructor(path: string, doc: Doc) {
    this.path = path
    this.fm = doc.fm
    this.secs = splitSections(doc.body)
  }

  get type(): string {
    return this.fm.str('type')
  }

  get title(): string {
    return this.fm.str('title') || h1((this.secs[0] as Section).lines.join('\n')) || stem(this.path)
  }

  get status(): string {
    return this.fm.str('status') || 'stable'
  }

  section(name: string): Section | undefined {
    return this.secs.slice(1).find(s => s.name === name)
  }

  acs(): AC[] {
    const s = this.section('Acceptance criteria')
    return s ? splitAcs(s.lines)[1] : []
  }

  setAcs(acs: AC[]): void {
    let s = this.section('Acceptance criteria')
    if (s === undefined) {
      s = new Section('Acceptance criteria', [])
      this.putSection(s)
    }
    const pre = trim(splitAcs(s.lines)[0])
    let lines = [...pre]
    for (const a of [...acs].sort((x, y) => acSortKey(x) - acSortKey(y))) lines = [...lines, '', ...trim(a.lines)]
    s.lines = ['', ...trim(lines), '']
  }

  /** Replace the section of that name, else insert it in template order. */
  putSection(nw: Section): void {
    for (let i = 1; i < this.secs.length; i++) {
      if ((this.secs[i] as Section).name === nw.name) {
        this.secs[i] = nw
        return
      }
    }
    const order = this.type === 'Capability' ? CAP_SECTIONS : INV_SECTIONS
    const rank = order.includes(nw.name) ? order.indexOf(nw.name) : order.length
    let at = this.secs.length
    for (let i = 1; i < this.secs.length; i++) {
      const s = this.secs[i] as Section
      if (order.includes(s.name) && order.indexOf(s.name) > rank) {
        at = i
        break
      }
    }
    this.secs.splice(at, 0, nw)
  }

  /** Current text of an EDITABLE unit (Title/Description from front matter). */
  unitLines(name: string): string[] | null {
    if (name === 'Title') return [this.title]
    if (name === 'Description') return [this.fm.str('description')]
    const s = this.section(name)
    return s ? s.content : null
  }

  setUnit(name: string, lines: string[]): void {
    const text = trim(lines).map(l => strip(l)).join(' ')
    if (name === 'Title') {
      this.fm.set('title', text)
      const pre = (this.secs[0] as Section).lines
      const i = pre.findIndex(l => l.startsWith('# '))
      if (i >= 0) pre[i] = `# ${text}`
      else (this.secs[0] as Section).lines = [`# ${text}`, '', ...pre]
    } else if (name === 'Description') this.fm.set('description', text)
    else this.putSection(new Section(name, ['', ...trim(lines), '']))
  }

  get body(): string {
    return joinSections(this.secs)
  }

  /** Hash of the whole concept, front matter included (`generated` and `base` aside), so
   * a replacement or deprecation conflicts with any concurrent edit, title or tags too. */
  digest(): Promise<string> {
    let fm = ''
    for (const [k, v] of this.fm.raw) if (k !== 'generated' && k !== 'base') fm += `${k}:${v}\n`
    return digest([...fm.split('\n'), ...this.body.split('\n')])
  }

  render(): string {
    return docText(this.fm, this.body)
  }
}

/** Lines that still hold a template placeholder such as `<actor>` (code spans ignored). */
export function placeholderLines(body: string): string[] {
  const out: string[] = []
  for (const l of stripComments(body, false).split('\n')) {
    if (PLACEHOLDER_RE.test(l.replace(/`[^`]*`/g, ''))) out.push(strip(l))
  }
  return out
}

export function linksIn(lines: string[]): string[] {
  return findAllText(/\]\(([^)\s]+)\)/, stripComments(lines.join('\n'), false))
}

export function adrOfLink(target: string): string | null {
  const m = full(ADR_FILE_RE, (rpartitionTail(target, '/').split('#')[0]) as string)
  return m ? `ADR-${m[1]}` : null
}

export type Finding = [string, string]

/** Structural findings of a Capability or Invariant, as (ERROR|WARN, message). */
export function conceptProblems(c: Concept, where: string, kind: string): Finding[] {
  const out: Finding[] = []
  const err = (m: string) => out.push(['ERROR', `${where}: ${m}`])
  const warn = (m: string) => out.push(['WARN', `${where}: ${m}`])
  if (c.type !== kind) {
    err(`type is '${c.type || '-'}', expected ${kind}`)
    return out
  }
  if (!c.fm.str('title') || PLACEHOLDER_RE.test(c.fm.str('title'))) err('front matter needs a title')
  if (!c.fm.str('description') || PLACEHOLDER_RE.test(c.fm.str('description'))) warn('front matter needs a one-sentence description')
  if (!OKF_STATUSES.includes(c.fm.str('status'))) err(`status '${c.fm.str('status') || '-'}' is not one of ${OKF_STATUSES.join('/')}`)
  const deprecated = c.status === 'deprecated'
  if (kind === 'Capability') {
    for (const name of ['Intent', 'Scope', 'Acceptance criteria']) {
      const s = c.section(name)
      if (s === undefined) err(`no '## ${name}' section`)
      else if (name !== 'Acceptance criteria' && !s.content.length) err(`'## ${name}' is empty`)
    }
    const acs = c.acs()
    const crit = c.section('Acceptance criteria')
    for (const name of crit ? strayHeadings(crit.lines) : []) {
      err(`'### ${name}' under Acceptance criteria: only '### AC-NN: <name>' blocks belong there`)
    }
    if (!acs.length && !deprecated) err('no acceptance criterion (### AC-NN: <name>)')
    const seen = new Set<string>()
    for (const a of acs) {
      if (seen.has(a.id)) err(`${a.id} appears twice (ids are never reused)`)
      seen.add(a.id)
      if (a.retired === null && !deprecated) {
        const missing = ['Given', 'When', 'Then'].filter(w => !a.has(w))
        if (missing.length) err(`${a.id} has no ${missing.map(w => `**${w}**`).join('/')} line`)
      } else if (a.retired === '') warn(`${a.id} is retired without a reason`)
    }
  } else {
    const st = c.section('Statement')
    if (st === undefined || !st.content.length) err("no '## Statement'")
    const enf = c.section('Enforcement')
    if (enf === undefined || !enf.content.some(l => /^- \**Check\**:/.test(strip(l)))) err("'## Enforcement' needs a '- Check:' line")
    const ex = c.section('Examples')
    const subs = new Map(ex ? splitSubsections(ex.lines)[1] : [])
    for (const name of ['Holds', 'Violation']) {
      const got = subs.get(name)
      if (got === undefined) err(`'## Examples' needs a '### ${name}' case`)
      else if (!['Given', 'Then'].every(w => got.some(l => strip(l).startsWith(`- **${w}**`)))) {
        err(`'### ${name}' needs **Given** and **Then** lines`)
      }
    }
    for (const name of ['Rationale', 'Exceptions']) if (c.section(name) === undefined) warn(`no '## ${name}' section`)
  }
  for (const l of placeholderLines(c.body).slice(0, 3)) warn(`template placeholder left: ${l.slice(0, 80)}`)
  return out
}

export function isHidden(rel: string): boolean {
  return parts(rel).some(p => p.startsWith('.'))
}

export function kindOf(cid: string): string {
  return cid.startsWith(`${CAP}/`) ? 'Capability' : 'Invariant'
}

/** A traceable unit: one acceptance criterion or one invariant. */
export class Unit {
  ref: string
  concept: Concept
  ac: AC | null
  constructor(ref: string, concept: Concept, ac: AC | null = null) {
    this.ref = ref
    this.concept = concept
    this.ac = ac
  }

  /** Why the unit is no longer in force (retired AC, deprecated concept), else null. */
  get gone(): string | null {
    if (this.concept.status === 'deprecated') return 'deprecated'
    if (this.ac !== null && this.ac.retired !== null) return 'retired'
    return null
  }
}

export function unitsOf(cid: string, c: Concept): Map<string, Unit> {
  const out = new Map<string, Unit>()
  if (c.type === 'Capability') for (const a of c.acs()) out.set(`${cid}#${a.id}`, new Unit(`${cid}#${a.id}`, c, a))
  else out.set(cid, new Unit(cid, c))
  return out
}

export function allUnits(concepts: Map<string, Concept>): Map<string, Unit> {
  const out = new Map<string, Unit>()
  for (const [cid, c] of concepts) for (const [k, u] of unitsOf(cid, c)) out.set(k, u)
  return out
}

export function nextAc(acs: AC[]): string {
  return `AC-${pad2(Math.max(0, ...acs.map(acSortKey)) + 1)}`
}

// ---------------------------------------------------------------- deltas ---
export type SectionEntry = [string, string | null, string[]]

/** One file under changes/<c>/specs/: a new concept, an invariant replacement, or a
 * CapabilityDelta (per-unit changes to an existing capability). */
export class Delta {
  kind = 'new' // new | replace | modify
  added: AC[] = []
  modified: AC[] = []
  retired: AC[] = []
  sections: SectionEntry[] = [] // name, base, lines
  unknown: string[] = [] // `##` sections a CapabilityDelta does not know
  stray: string[] = [] // non-criterion `###` headings in ADDED/MODIFIED/RETIRED

  cid: string
  path: string
  doc: Doc
  target: string
  constructor(cid: string, path: string, doc: Doc, target: string) {
    this.cid = cid
    this.path = path
    this.doc = doc
    this.target = target
  }

  get type(): string {
    return this.doc.fm.str('type')
  }

  get base(): string | null {
    return this.doc.fm.str('base') || null
  }

  get deprecate(): boolean {
    return this.doc.fm.str('status') === 'deprecated'
  }

  /** The delta as a concept at its living path, template guidance dropped. */
  concept(): Concept {
    return new Concept(this.target, { fm: this.doc.fm.copy(), body: stripComments(this.doc.body, false) })
  }
}

/** `### <Name>` entries of a SECTIONS block. Only an EDITABLE name opens an entry, so a
 * copied section keeps its own `###` sub-headings; anything else first is an entry too
 * (and an error in check). */
export function sectionEntries(lines: string[]): [string, string[]][] {
  const subs: [string, string[]][] = []
  const mk = masked(lines)
  lines.forEach((line, i) => {
    const m = mk[i] as string
    const name = m.startsWith('### ') ? strip(m.slice(4)) : null
    if (name !== null && (EDITABLE.includes(name) || !subs.length)) subs.push([name, []])
    else if (subs.length) (subs[subs.length - 1] as [string, string[]])[1].push(line)
  })
  return subs
}

export function refsIn(text: string): string[] {
  return uniqSorted(findAll(REF_RE, text).map(m => (m[1] as string) + (m[2] ?? '')))
}

export interface Task {
  id: string
  kind: string
  done: boolean
  text: string
  line: number
  raw: string
  refs: string[]
  adrs: string[]
  blocked_by: string[]
}

export function parseTasksText(src: string): Task[] {
  // blank out comments but keep line numbers stable
  const text = src.replace(COMMENT_RE, m => '\n'.repeat(count(m, '\n')))
  const tasks: Task[] = []
  splitlines(text).forEach((line, i) => {
    const m = TASK_RE.exec(strip(line))
    if (!m) return
    const rest = m[4] as string
    let blocked: string[] = []
    const bm = /blocked-by:\s*([T\d,\s]+)/.exec(rest)
    if (bm) blocked = findAllText(/T\d+/, bm[1] as string)
    tasks.push({
      id: m[2] as string,
      kind: m[3] as string,
      done: m[1] !== ' ',
      text: rest,
      line: i + 1,
      raw: strip(line),
      refs: refsIn(rest),
      adrs: uniqSorted(findAllText(ADR_RE, rest)),
      blocked_by: blocked,
    })
  })
  return tasks
}

// -------------------------------------------------------------- contracts --
/** intent.md `surface:` as a list of kinds, [] for `none`, null when it is not set. */
export function surfaceOf(fm: FM): string[] | null {
  const v = fm.get('surface')
  if (v === null) return null
  if (typeof v === 'string') {
    if (!strip(v)) return null
    return strip(v) === 'none' ? [] : v.split(',').map(x => strip(x)).filter(x => x)
  }
  return Array.isArray(v) ? (v.filter(x => typeof x === 'string') as string[]) : null
}

/** `api`, `cli` or `ui` when `path` is a contract file of that kind (directory and suffix). */
export function contractKind(path: string): string | null {
  const kind = path.split('/')[0] as string
  return path.includes('/') && kind in SURFACES && path.endsWith(SURFACES[kind] as string) ? kind : null
}

export function contractBase(text: string): string | null {
  for (const l of text.split('\n')) {
    const m = CONTRACT_BASE_RE.exec(l)
    if (m) return m[1] as string
  }
  return null
}

/** A contract file as it goes into the living dir: its `base:` line dropped. */
export function withoutBase(text: string): string {
  const lines = text.split('\n')
  const i = lines.findIndex(l => CONTRACT_BASE_RE.test(l))
  return i < 0 ? text : [...lines.slice(0, i), ...lines.slice(i + 1)].join('\n')
}

/** `text` with a `base: h` line in the comment syntax of its kind, after any front matter. */
export function withBase(path: string, text: string, h: string): string {
  const line = path.endsWith('.tsp') ? `// base: ${h}` : `<!-- base: ${h} -->`
  const lines = text.split('\n')
  let at = 0
  if (lines.length && lines[0] === '---') {
    const end = lines.findIndex((l, i) => i >= 1 && l === '---')
    at = end >= 0 ? end + 1 : 0
  }
  return [...lines.slice(0, at), line, ...lines.slice(at)].join('\n')
}

/** intent.md `retire_contracts`: `path@base` entries -> {path: base}. */
export function retiredContracts(fm: FM): Map<string, string> {
  const out = new Map<string, string>()
  for (const x of fm.list('retire_contracts')) {
    if (typeof x === 'string') {
      const [path, , h] = partition(x, '@')
      out.set(strip(path), strip(h))
    }
  }
  return out
}

// ---------------------------------------------------------------- commands --
// `bundle` and `changes/` give these names another meaning: never a change id.
const RESERVED_IDS = new Set(['specs', 'adrs', 'archive'])
const CHANGE_ID_RE = /[a-z0-9][a-z0-9-]{1,60}/

// What an existing repo may already have, listed by `init` so the lead can point the config at it.
const ADR_HINTS = ['adrs', 'adr', 'docs/adr', 'docs/adrs', 'docs/decisions', 'doc/adr', 'doc/adrs',
  'docs/architecture/decisions', 'architecture/decisions']
// Found by content in a bounded walk of the repo (layouts differ too much for fixed names).
const TEST_FILE_RES: [RegExp, string][] = [
  [/^test_.+\.py$/, 'test_*.py'], [/^.+_test\.py$/, '*_test.py'], [/^.+_test\.go$/, '*_test.go'],
  [/^.+\.test\.[cm]?[jt]sx?$/, '*.test.js|ts'], [/^.+\.spec\.[cm]?[jt]sx?$/, '*.spec.js|ts'],
  [/^.+_spec\.rb$/, '*_spec.rb'], [/^.+Tests?\.(java|kt)$/, '*Test.java|kt'], [/^.+Tests?\.cs$/, '*Tests.cs']]
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', 'venv', '__pycache__', 'coverage',
  'site-packages', 'bower_components', 'out'])
const NUMBERED_RE = /^\d{3,4}[-_]/
const ADR_HEAD_RE = /^(?:#+\s*|\*\*)?status\b/im
const DECISION_RE = /^(?:#+\s*|\*\*)?decision\b/im
const TEST_DIR_NAMES = new Set(['tests', 'test', 'spec', 'specs', '__tests__', 'e2e', 'integration', 'features'])
const SURVEY_DEPTH = 4
const SURVEY_MAX = 10
// Existing API descriptions, listed by `init` so the lead can ask whether to adopt them as contracts_dir.
const CONTRACT_HINTS: [string, RegExp][] = [['TypeSpec', /^.+\.tsp$/], ['OpenAPI', /^(openapi|swagger)\.(ya?ml|json)$/]]
const MANIFESTS = ['pyproject.toml', 'setup.cfg', 'tox.ini', 'package.json', 'Gemfile', 'go.mod', 'Cargo.toml',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'mix.exs', 'composer.json', 'Makefile']

export function capped(items: string[]): string[] {
  return [...items.slice(0, SURVEY_MAX), ...(items.length > SURVEY_MAX ? [`+${items.length - SURVEY_MAX} more`] : [])]
}

// ------------------------------------------------------------- unified diff --
// difflib.SequenceMatcher and unified_diff, as Python writes them (contract-diff shows one).
class SequenceMatcher {
  private b2j = new Map<string, number[]>()
  private matching: [number, number, number][] | null = null
  private a: string[]
  private b: string[]

  constructor(a: string[], b: string[]) {
    this.a = a
    this.b = b
    const n = b.length
    b.forEach((elt, i) => {
      const l = this.b2j.get(elt)
      if (l) l.push(i)
      else this.b2j.set(elt, [i])
    })
    if (n >= 200) {
      const ntest = Math.floor(n / 100) + 1
      for (const [elt, idxs] of [...this.b2j]) if (idxs.length > ntest) this.b2j.delete(elt)
    }
  }

  private longest(alo: number, ahi: number, blo: number, bhi: number): [number, number, number] {
    let besti = alo
    let bestj = blo
    let bestsize = 0
    let j2len = new Map<number, number>()
    for (let i = alo; i < ahi; i++) {
      const newj2len = new Map<number, number>()
      for (const j of this.b2j.get(this.a[i] as string) ?? []) {
        if (j < blo) continue
        if (j >= bhi) break
        const k = (j2len.get(j - 1) ?? 0) + 1
        newj2len.set(j, k)
        if (k > bestsize) {
          besti = i - k + 1
          bestj = j - k + 1
          bestsize = k
        }
      }
      j2len = newj2len
    }
    // no junk (isjunk is None), but popular elements were dropped: extend with equal neighbours
    while (besti > alo && bestj > blo && !this.isPopularB(bestj - 1) && this.a[besti - 1] === this.b[bestj - 1]) {
      besti--
      bestj--
      bestsize++
    }
    while (besti + bestsize < ahi && bestj + bestsize < bhi && !this.isPopularB(bestj + bestsize)
      && this.a[besti + bestsize] === this.b[bestj + bestsize]) bestsize++
    while (besti > alo && bestj > blo && this.isPopularB(bestj - 1) && this.a[besti - 1] === this.b[bestj - 1]) {
      besti--
      bestj--
      bestsize++
    }
    while (besti + bestsize < ahi && bestj + bestsize < bhi && this.isPopularB(bestj + bestsize)
      && this.a[besti + bestsize] === this.b[bestj + bestsize]) bestsize++
    return [besti, bestj, bestsize]
  }

  private isPopularB(j: number): boolean {
    // Python's bjunk is empty without isjunk; the popular set only affects b2j, and
    // find_longest_match's extension loops use isbjunk (always false here)
    void j
    return false
  }

  matchingBlocks(): [number, number, number][] {
    if (this.matching) return this.matching
    const la = this.a.length
    const lb = this.b.length
    const queue: [number, number, number, number][] = [[0, la, 0, lb]]
    const blocks: [number, number, number][] = []
    while (queue.length) {
      const [alo, ahi, blo, bhi] = queue.pop() as [number, number, number, number]
      const x = this.longest(alo, ahi, blo, bhi)
      const [i, j, k] = x
      if (k) {
        blocks.push(x)
        if (alo < i && blo < j) queue.push([alo, i, blo, j])
        if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi])
      }
    }
    blocks.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2])
    let i1 = 0
    let j1 = 0
    let k1 = 0
    const nonAdjacent: [number, number, number][] = []
    for (const [i2, j2, k2] of blocks) {
      if (i1 + k1 === i2 && j1 + k1 === j2) k1 += k2
      else {
        if (k1) nonAdjacent.push([i1, j1, k1])
        i1 = i2
        j1 = j2
        k1 = k2
      }
    }
    if (k1) nonAdjacent.push([i1, j1, k1])
    nonAdjacent.push([la, lb, 0])
    this.matching = nonAdjacent
    return nonAdjacent
  }

  opcodes(): [string, number, number, number, number][] {
    let i = 0
    let j = 0
    const answer: [string, number, number, number, number][] = []
    for (const [ai, bj, size] of this.matchingBlocks()) {
      let tag = ''
      if (i < ai && j < bj) tag = 'replace'
      else if (i < ai) tag = 'delete'
      else if (j < bj) tag = 'insert'
      if (tag) answer.push([tag, i, ai, j, bj])
      i = ai + size
      j = bj + size
      if (size) answer.push(['equal', ai, i, bj, j])
    }
    return answer
  }

  groupedOpcodes(n: number): [string, number, number, number, number][][] {
    let codes = this.opcodes()
    if (!codes.length) codes = [['equal', 0, 1, 0, 1]]
    if ((codes[0] as string[])[0] === 'equal') {
      const [tag, i1, i2, j1, j2] = codes[0] as [string, number, number, number, number]
      codes[0] = [tag, Math.max(i1, i2 - n), i2, Math.max(j1, j2 - n), j2]
    }
    if ((codes[codes.length - 1] as string[])[0] === 'equal') {
      const [tag, i1, i2, j1, j2] = codes[codes.length - 1] as [string, number, number, number, number]
      codes[codes.length - 1] = [tag, i1, Math.min(i2, i1 + n), j1, Math.min(j2, j1 + n)]
    }
    const nn = n + n
    const groups: [string, number, number, number, number][][] = []
    let group: [string, number, number, number, number][] = []
    for (const [tag, i1, i2, j1, j2] of codes) {
      let a1 = i1
      let b1 = j1
      if (tag === 'equal' && i2 - i1 > nn) {
        group.push([tag, i1, Math.min(i2, i1 + n), j1, Math.min(j2, j1 + n)])
        groups.push(group)
        group = []
        a1 = Math.max(i1, i2 - n)
        b1 = Math.max(j1, j2 - n)
      }
      group.push([tag, a1, i2, b1, j2])
    }
    if (group.length && !(group.length === 1 && (group[0] as string[])[0] === 'equal')) groups.push(group)
    return groups
  }
}

function formatRange(start: number, stop: number): string {
  let beginning = start + 1
  const length = stop - start
  if (length === 1) return `${beginning}`
  if (!length) beginning--
  return `${beginning},${length}`
}

export function unifiedDiff(a: string[], b: string[], fromfile: string, tofile: string, n: number): string[] {
  const out: string[] = []
  let started = false
  for (const group of new SequenceMatcher(a, b).groupedOpcodes(n)) {
    if (!started) {
      started = true
      out.push(`--- ${fromfile}`, `+++ ${tofile}`)
    }
    const first = group[0] as [string, number, number, number, number]
    const last = group[group.length - 1] as [string, number, number, number, number]
    out.push(`@@ -${formatRange(first[1], last[2])} +${formatRange(first[3], last[4])} @@`)
    for (const [tag, i1, i2, j1, j2] of group) {
      if (tag === 'equal') {
        for (const line of a.slice(i1, i2)) out.push(` ${line}`)
        continue
      }
      if (tag === 'replace' || tag === 'delete') for (const line of a.slice(i1, i2)) out.push(`-${line}`)
      if (tag === 'replace' || tag === 'insert') for (const line of b.slice(j1, j2)) out.push(`+${line}`)
    }
  }
  return out
}

// ------------------------------------------------------------- OKF bundles --
function okfEscape(text: string): string {
  return text.replace(/\r/g, ' ').replace(/\n/g, ' ').replace(/([\\[\]<>&])/g, '\\$1')
}

function okfEncode(name: string): string {
  let out = ''
  for (const c of name) {
    if (/^[A-Za-z0-9\-._~/]$/.test(c)) out += c
    else for (const b of new TextEncoder().encode(c)) out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`
  }
  return out
}

export function isOldFormat(doc: Doc): boolean {
  return ['spec', 'invariant', 'spec-delta', 'invariant-delta'].includes(doc.fm.str('type'))
    || /^### (REQ|INV)-[A-Z0-9]+-\d{3}:/m.test(doc.body)
}

const OLD_FORMAT = 'old sdd format (REQ/INV blocks): rewrite it as a Capability or Invariant concept '
  + '(see sdd:formats); there is no automatic migration'

type Fixer = () => Promise<void> | void

/** Findings of a bundle check. With fix=true a fixable finding is repaired and listed as fixed. */
export class Report {
  errs: string[] = []
  warns: string[] = []
  fixed: string[] = []
  fix: boolean
  constructor(fix: boolean) {
    this.fix = fix
  }

  async issue(level: string, msg: string, fixer?: Fixer): Promise<void> {
    if (fixer !== undefined && this.fix) {
      await fixer()
      this.fixed.push(msg)
    } else (level === 'ERROR' ? this.errs : this.warns).push(msg + (fixer ? ' [fixable]' : ''))
  }

  async add(found: Finding[]): Promise<void> {
    for (const [level, msg] of found) await this.issue(level, msg)
  }
}

export function deepEq(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEq(x, b[i]))
  if (isMap(a) && isMap(b)) {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    return ka.length === kb.length && ka.every(k => k in b && deepEq(a[k], b[k]))
  }
  return false
}

export function opt(args: string[], flag: string): string | null {
  const i = args.indexOf(flag)
  if (i < 0) return null
  if (i + 1 >= args.length) throw new Usage(`${flag} needs a value`)
  return args[i + 1] as string
}

/** A `die` before the engine has its output: the runner prints it like any other. */
export class Usage extends Error {
  code: number
  constructor(msg: string, code = 2) {
    super(msg)
    this.code = code
  }
}

// ----------------------------------------------------------------- engine --
export interface Outcome {
  code: number
  stdout: string
}

interface ChangeState {
  [k: string]: unknown
}

export class Engine {
  out: string[] = []
  ROOT = ''
  CFG: Cfg = { ...DEFAULT_CFG }
  cfgFile = ''
  SPECS = ''
  CHANGES = ''
  ADRS = ''
  ACCEPT = ''
  CONTRACTS = ''
  CONCEPT_TEMPLATES: Record<string, [string, string]> = {}
  private authorName: string | undefined
  host: Host

  constructor(host: Host) {
    this.host = host
  }

  // ------------------------------------------------------------- output --
  print(...xs: string[]): void {
    this.out.push(`${xs.join(' ')}\n`)
  }

  die(msg: string, code = 2): never {
    this.print(`ERROR ${msg}`)
    throw new Exit(code)
  }

  exit(code: number): never {
    throw new Exit(code)
  }

  today(): string {
    return isoDate(this.host.now())
  }

  nowUtc(): string {
    return utcStamp(this.host.now())
  }

  // ----------------------------------------------------------------- fs --
  exists(p: string): Promise<boolean> {
    return this.host.kind(p).then(k => k !== undefined)
  }

  async isFile(p: string): Promise<boolean> {
    return (await this.host.kind(p)) === 'file'
  }

  async isDir(p: string): Promise<boolean> {
    return (await this.host.kind(p)) === 'dir'
  }

  read(p: string): Promise<string> {
    return this.host.read(p)
  }

  /** `read_text(errors="ignore")`: undecodable bytes dropped. */
  async readLoose(p: string): Promise<string> {
    const bytes = await this.host.readBytes(p)
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\ufffd/g, '')
  }

  write(p: string, text: string): Promise<void> {
    return this.host.write(p, text)
  }

  async readDoc(p: string): Promise<Doc> {
    return splitDoc(await this.read(p))
  }

  async writeDoc(p: string, fm: FM, body: string): Promise<void> {
    await this.write(p, docText(fm, body))
  }

  async loadConcept(p: string): Promise<Concept> {
    return new Concept(p, await this.readDoc(p))
  }

  /** Direct children, sorted by name (Path.iterdir sorted). */
  async children(d: string): Promise<{ path: string; kind: Kind | undefined; isLink: boolean }[]> {
    let entries: HostEntry[]
    try {
      entries = await this.host.list(d)
    } catch {
      return []
    }
    return entries.map(e => ({ path: join(d, e.name), kind: e.kind, isLink: e.isLink })).sort((a, b) => comparePaths(a.path, b.path))
  }

  /** `root.rglob("*")`: every path below `root` (symlinked directories not entered), sorted. */
  async rglob(root: string): Promise<{ path: string; kind: Kind | undefined }[]> {
    const out: { path: string; kind: Kind | undefined }[] = []
    const walk = async (d: string) => {
      for (const c of await this.children(d)) {
        out.push({ path: c.path, kind: c.kind })
        if (c.kind === 'dir' && !c.isLink) await walk(c.path)
      }
    }
    if (await this.isDir(root)) await walk(root)
    return out.sort((a, b) => comparePaths(a.path, b.path))
  }

  async rglobFiles(root: string, pred: (p: string) => boolean = () => true): Promise<string[]> {
    return (await this.rglob(root)).filter(e => e.kind === 'file' && pred(e.path)).map(e => e.path)
  }

  // ------------------------------------------------------------- config --
  /** Nearest ancestor with .claude/sdd.json, else with changes/ or specs/, else the git
   * root. The search stops at the enclosing git root: nothing above the repo counts. */
  async projectRoot(): Promise<string> {
    const p = normPath(this.host.cwd)
    const chain: string[] = []
    let cand = p
    for (;;) {
      chain.push(cand)
      if (await this.exists(join(cand, '.git'))) break
      if (cand === '/') break
      cand = dirname(cand)
    }
    for (const c of chain) if (await this.exists(join(c, '.claude', 'sdd.json'))) return c
    for (const c of chain) if ((await this.isDir(join(c, 'changes'))) || (await this.isDir(join(c, 'specs')))) return c
    const last = chain[chain.length - 1] as string
    return (await this.exists(join(last, '.git'))) ? last : p
  }

  async init(): Promise<void> {
    this.ROOT = await this.projectRoot()
    this.cfgFile = join(this.ROOT, '.claude', 'sdd.json')
    if (await this.exists(this.cfgFile)) {
      let raw: unknown
      try {
        raw = JSON.parse(await this.read(this.cfgFile))
      } catch (e) {
        raw = `invalid JSON (${e instanceof Error ? e.message : String(e)})`
      }
      if (!isMap(raw)) {
        // every command (and the mod's `status --json`) reads it: a clear error, not a traceback
        this.die(`.claude/sdd.json: ${typeof raw === 'string' ? raw : 'not a JSON object'}; fix the file`)
      }
      const ip = raw.in_place ?? false
      if (typeof ip !== 'boolean') {
        // a string "true" would silently mean false: start would add a worktree the session cannot enter
        this.die(`.claude/sdd.json: in_place must be true or false (a JSON boolean), not ${pyRepr(ip)}`)
      }
      Object.assign(this.CFG, raw)
    }
    this.useConfig({})
  }

  /** Set the effective config and every path derived from it (`init key=value` changes it). */
  useConfig(cfg: Record<string, unknown>): void {
    Object.assign(this.CFG, cfg)
    const C = this.CFG as Record<string, unknown>
    this.SPECS = join(this.ROOT, pyStr(C.specs_dir))
    this.CHANGES = join(this.ROOT, pyStr(C.changes_dir))
    this.ADRS = join(this.ROOT, pyStr(C.adr_dir))
    this.ACCEPT = join(this.ROOT, pyStr(C.acceptance_dir))
    this.CONTRACTS = join(this.ROOT, pyStr(C.contracts_dir))
    // Concept templates, overridable per repo in <bundle>/.templates/ (the lintel layout).
    this.CONCEPT_TEMPLATES = {
      Capability: [this.SPECS, 'capability.md.tmpl'],
      Invariant: [this.SPECS, 'invariant.md.tmpl'],
      ADR: [this.ADRS, 'adr.md.tmpl'],
    }
  }

  cfg(k: string): string {
    return pyStr((this.CFG as Record<string, unknown>)[k])
  }

  logHead(): string {
    // A new OKF log: okf rejects a log without a date group, so it opens with its creation.
    return `${LOG_TITLE}\n## ${this.today()}\n* **Creation**: Initialized OKF bundle.\n`
  }

  async renderTemplate(name: string, fallback: string, vars: Record<string, string>): Promise<string> {
    const src = join(this.host.templates, name)
    let body = (await this.exists(src)) ? await this.read(src) : fallback
    for (const [k, v] of Object.entries(vars)) body = body.split(`{{${k}}}`).join(v)
    return body
  }

  /** OKF actor for `generated.by`: OKF_AUTHOR, else human:<git user>, else process:sdd. */
  async author(): Promise<string> {
    if (this.host.env.OKF_AUTHOR) return this.host.env.OKF_AUTHOR
    if (this.authorName === undefined) {
      let name = this.host.env.GIT_AUTHOR_NAME ?? ''
      if (!name) {
        try {
          name = strip((await this.host.run(['git', 'config', 'user.name'], { cwd: this.ROOT, timeoutMs: 10_000 })).stdout)
        } catch {
          name = ''
        }
      }
      this.authorName = name
    }
    const name = this.authorName
    return name ? `human:${name.toLowerCase().split(' ').join('_')}` : 'process:sdd'
  }

  rel(p: string): string {
    const r = relativeTo(p, this.ROOT)
    if (r === undefined) throw new Error(`${p} is not below ${this.ROOT}`)
    return r
  }

  // ----------------------------------------------------- concept checks --
  /** Links of the Invariants, Decisions and Rationale sections that resolve to nothing. */
  async linkProblems(c: Concept, where: string, target: string, change: string | null): Promise<Finding[]> {
    const out: Finding[] = []
    for (const name of LINK_SECTIONS) {
      const s = c.section(name)
      for (const link of s ? linksIn(s.lines) : []) {
        if (link.startsWith('http://') || link.startsWith('https://') || link.startsWith('#') || PLACEHOLDER_RE.test(link)) continue
        const dest = normPath(join(dirname(target), link.split('#')[0] as string))
        let inChange = false
        if (change !== null) {
          const r = relativeTo(dest, normPath(this.SPECS))
          if (r !== undefined) inChange = await this.exists(join(change, 'specs', r))
        }
        const destExists = await this.exists(dest)
        if (!destExists && !inChange) out.push(['WARN', `${where}: link '${link}' in '## ${name}' does not resolve`])
        else if (suffix(dest) === '.md' && destExists && (await this.readDoc(dest)).fm.str('status') === 'deprecated') {
          out.push(['WARN', `${where}: '## ${name}' links deprecated ${link}`])
        }
      }
    }
    return out
  }

  /** Invariant ids the `## Invariants` section of capability `c` links to. */
  linkedInvariants(c: Concept, lines?: string[]): Set<string> {
    if (lines === undefined) {
      const s = c.section('Invariants')
      lines = s ? s.lines : []
    }
    const out = new Set<string>()
    for (const link of linksIn(lines)) {
      const r = relativeTo(normPath(join(dirname(c.path), link.split('#')[0] as string)), normPath(this.SPECS))
      if (r === undefined) continue
      const cid = withoutSuffix(r)
      if (cid.startsWith(`${INV}/`)) out.add(cid)
    }
    return out
  }

  // ------------------------------------------------------------- living --
  /** Every .md file of a bundle except index/log and anything under a dot-directory. */
  async bundleFiles(root: string): Promise<string[]> {
    return this.rglobFiles(root, f => f.endsWith('.md') && !RESERVED.has(basename(f)) && !isHidden(this.relUnder(f, root)))
  }

  relUnder(p: string, root: string): string {
    return relativeTo(p, root) ?? p
  }

  cidOf(path: string, root?: string): string {
    return withoutSuffix(this.relUnder(path, root ?? this.SPECS))
  }

  /** Concept id -> Concept, for every well-placed concept under specs/. */
  async livingConcepts(): Promise<Map<string, Concept>> {
    const out = new Map<string, Concept>()
    for (const f of await this.bundleFiles(this.SPECS)) {
      const cid = this.cidOf(f)
      if (full(CONCEPT_ID_RE, cid)) out.set(cid, await this.loadConcept(f))
    }
    return out
  }

  // ------------------------------------------------------------- deltas --
  deltaFiles(change: string): Promise<string[]> {
    return this.bundleFiles(join(change, 'specs'))
  }

  async loadDelta(change: string, f: string, living: Map<string, Concept>): Promise<Delta> {
    const cid = this.cidOf(f, join(change, 'specs'))
    const d = new Delta(cid, f, await this.readDoc(f), join(this.SPECS, `${cid}.md`))
    if (d.type === 'CapabilityDelta') {
      d.kind = 'modify'
      for (const s of splitSections(d.doc.body).slice(1)) {
        if (s.name === 'SECTIONS') {
          for (const [name, lines] of sectionEntries(s.lines)) {
            let base: string | null = null
            const keep: string[] = []
            for (const l of lines) {
              const b = BASE_RE.exec(strip(l))
              if (b) base = b[1] as string
              else keep.push(l)
            }
            d.sections.push([name, base, stripComments(keep.join('\n'), false).split('\n')])
          }
        } else if (DELTA_SECTIONS.includes(s.name)) {
          const key = s.name.toLowerCase() as 'added' | 'modified' | 'retired'
          d[key].push(...splitAcs(s.lines)[1])
          d.stray.push(...strayHeadings(s.lines).map(h => `${s.name}: ${h}`))
        } else d.unknown.push(s.name)
      }
    } else if (living.has(cid)) d.kind = 'replace'
    return d
  }

  async loadDeltas(change: string, living: Map<string, Concept>): Promise<Delta[]> {
    const out: Delta[] = []
    for (const f of await this.deltaFiles(change)) out.push(await this.loadDelta(change, f, living))
    return out
  }

  /** The living concept after the delta, and log lines. Assumes `collect` found no error. */
  async applyDelta(d: Delta, living: Map<string, Concept>): Promise<[Concept, string[]]> {
    const stamp = this.nowUtc()
    let c: Concept
    let log: string[]
    if (d.kind === 'new' || d.kind === 'replace') {
      c = d.concept()
      c.fm.pop('base')
      if (!d.deprecate) c.fm.set('status', 'stable')
      if (c.type === 'Capability') c.setAcs(c.acs().map(a => a.withoutBaseline()))
      log = [`${d.deprecate ? 'DEPRECATED' : d.kind === 'new' ? 'ADDED' : 'MODIFIED'} ${d.cid}`]
      if (c.type === 'Capability') log[0] += ` (${c.acs().map(a => a.id).join(', ')})`
    } else {
      const old = living.get(d.cid) as Concept
      c = new Concept(old.path, { fm: old.fm.copy(), body: old.body })
      const acs = new Map(c.acs().map(a => [a.id, a]))
      log = []
      for (const a of d.modified) {
        acs.set(a.id, new AC(a.id, a.title, stripComments(a.lines.join('\n'), false).split('\n')))
        log.push(`MODIFIED ${d.cid}#${a.id}`)
      }
      for (const a of d.retired) {
        const reason = a.retired || ''
        const t = (acs.get(a.id) as AC).title
        acs.set(a.id, new AC(a.id, t, [`### ${a.id}: ${t}`, '', `- **Retired**: ${reason}`]))
        log.push(`RETIRED  ${d.cid}#${a.id}`)
      }
      for (const a0 of d.added) {
        const a = a0.withoutBaseline()
        acs.set(a.id, new AC(a.id, a.title, stripComments(a.lines.join('\n'), false).split('\n')))
        log.push(`ADDED    ${d.cid}#${a.id}`)
      }
      c.setAcs([...acs.values()])
      for (const [name, , lines] of d.sections) {
        c.setUnit(name, lines)
        log.push(`SECTION  ${d.cid} ${name}`)
      }
      if (d.deprecate) {
        c.fm.set('status', 'deprecated')
        log.push(`DEPRECATED ${d.cid}`)
      }
      mergeSources(c.fm, sourcesEntries(d.doc.fm))
    }
    const g = c.fm.get('generated')
    const gen: YamlMap = isMap(g) ? { ...(g as YamlMap) } : {}
    if (d.kind !== 'modify' || !truthy(gen.at)) {
      // a CapabilityDelta merge keeps `at`: two changes merging different criteria of one
      // capability would otherwise always conflict on that line in git (log.md records the merge)
      if (!('by' in gen)) gen.by = await this.author()
      gen.at = stamp
      c.fm.set('generated', gen)
    }
    c.fm.set('sources', sourcesEntries(c.fm))
    return [c, log]
  }

  // -------------------------------------------------------------- state --
  async loadState(change: string): Promise<ChangeState> {
    const f = join(change, 'state.json')
    try {
      if (!(await this.exists(f))) return {}
      const v = JSON.parse(await this.read(f))
      return isMap(v) ? v : {}
    } catch {
      return {}
    }
  }

  async saveState(change: string, st: ChangeState): Promise<void> {
    st.updated = this.today()
    await this.write(join(change, 'state.json'), `${pyJson(st, 2)}\n`)
  }

  // ------------------------------------------------------------- change --
  async changeDir(name: string): Promise<string> {
    // an id, never a path: `archive/<date>-x` or `../x` would let a tool call write where the guard refuses
    if (!full(CHANGE_ID_RE, name) || RESERVED_IDS.has(name)) {
      this.die(`'${name}' is not a change id (kebab-case, not ${sortedStrings(RESERVED_IDS).join(', ')})`)
    }
    const p = join(this.CHANGES, name)
    if (!(await this.exists(join(p, 'intent.md')))) this.die(`no change '${name}' (expected ${this.rel(p)}/intent.md)`)
    return p
  }

  async parseTasks(change: string): Promise<Task[]> {
    const f = join(change, 'tasks.md')
    if (!(await this.exists(f))) return []
    return parseTasksText(await this.read(f))
  }

  /** ADR-NNNN -> adrs/NNNN_<slug>.md. */
  async adrFiles(): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    const files = (await this.children(this.ADRS)).filter(c => /^\d{4}_.*\.md$/.test(basename(c.path))).map(c => c.path)
    for (const f of files.sort(comparePaths)) if (full(ADR_FILE_RE, basename(f))) out.set(`ADR-${basename(f).slice(0, 4)}`, f)
    return out
  }

  async acceptanceHits(refs: Set<string>): Promise<Map<string, string[]>> {
    const hits = new Map<string, string[]>([...refs].map(r => [r, []]))
    if (!(await this.exists(this.ACCEPT)) || !refs.size) return hits
    for (const f of await this.rglobFiles(this.ACCEPT)) {
      let found: string[]
      try {
        found = refsIn(await this.readLoose(f))
      } catch {
        continue
      }
      for (const r of found) if (refs.has(r)) (hits.get(r) as string[]).push(f)
    }
    return hits
  }

  // ---------------------------------------------------------- contracts --
  /** Files below a contracts dir (a change's, or the living one), relative to it, without the
   * generated OKF index/log files and anything under a dot-directory. */
  async contractFiles(root: string): Promise<string[]> {
    if (!(await this.isDir(root))) return []
    return sortedStrings((await this.rglobFiles(root)).map(f => this.relUnder(f, root))
      .filter(r => !RESERVED.has(basename(r)) && !isHidden(r)))
  }

  async fileHash(p: string): Promise<string> {
    return (await sha256Hex(await this.host.readBytes(p))).slice(0, 8)
  }

  contractArg(arg: string): string {
    const path = removePrefix(arg, `${this.cfg('contracts_dir')}/`)
    if (path.startsWith('/') || parts(path).includes('..') || !contractKind(path)) {
      this.die(`'${arg}' is not a contract path: api/<name>.tsp, cli/<name>.md or ui/<name>.html`)
    }
    return path
  }

  /** Contract files of a change: kind, citations, CLI sections and base markers.
   * Returns (errors, warnings, [(path, criteria it cites)]). */
  async checkContracts(change: string, fm: FM, refProblem: (r: string) => string | null):
  Promise<[string[], string[], [string, string[]][]]> {
    const errs: string[] = []
    const warns: string[] = []
    const cited: [string, string[]][] = []
    const size = fm.str('size') || 'change'
    const surface = surfaceOf(fm)
    const own = join(change, 'contracts')
    const files = await this.contractFiles(own)
    const retired = retiredContracts(fm)
    const where = `${this.cfg('changes_dir')}/${basename(change)}/contracts`
    if (size !== 'change') {
      if (files.length || retired.size || (surface !== null && surface.length)) {
        warns.push(`contracts in a size: ${size} change: the existing surface is its contract, they are not reviewed at Gate 1`)
      }
    } else if (surface === null) {
      const phase = (await this.loadState(change)).phase
      const msg = 'intent.md has no `surface:` (api, cli, ui, or none): the contract step cannot be decided'
      ;(fm.str('status') === 'draft' && (phase === 'contract' || phase === 'gate1') ? errs : warns).push(msg)
    }
    for (const k of surface ?? []) if (!(k in SURFACES)) errs.push(`intent.md surface: unknown '${k}' (${Object.keys(SURFACES).join(', ')} or none)`)
    const phase = (await this.loadState(change)).phase
    const pastContract = typeof phase === 'string' && PHASES.includes(phase) && PHASES.indexOf(phase) > PHASES.indexOf('contract')
    for (const k of size === 'change' && pastContract ? surface ?? [] : []) {
      if (k in SURFACES && !files.some(f => contractKind(f) === k) && ![...retired.keys()].some(p => contractKind(p) === k)) {
        errs.push(`surface ${k} declared but ${where}/${k}/ is empty`)
      }
    }
    for (const f of files) {
      const kind = contractKind(f)
      if (!kind) {
        errs.push(`${where}/${f}: not a contract file (api/*.tsp, cli/*.md, ui/*.html)`)
        continue
      }
      if (surface !== null && !surface.includes(kind)) errs.push(`${where}/${f}: surface ${kind} not declared in intent.md`)
      const text = await this.readLoose(join(own, f))
      const refs = refsIn(text).filter(r => r.includes('#'))
      if (!refs.length) errs.push(`${where}/${f}: cites no acceptance criterion (capabilities/<id>#AC-NN in a comment)`)
      for (const r of refs) {
        const p = refProblem(r)
        if (p) errs.push(`${where}/${f}: ${p}`)
      }
      cited.push([f, refs])
      if (kind === 'cli') {
        const body = stripComments(splitDoc(text).body)
        const missing = CLI_SECTIONS.filter(s => !new RegExp(`^## ${escapeRe(s)}\\s*$`, 'm').test(body))
        if (missing.length) errs.push(`${where}/${f}: missing section(s) ${missing.map(s => `## ${s}`).join(', ')}`)
      }
      const living = join(this.CONTRACTS, f)
      const base = contractBase(text)
      const livingIsFile = await this.isFile(living)
      if (livingIsFile && base === null) {
        errs.push(`${where}/${f}: replaces ${this.cfg('contracts_dir')}/${f} without a base line (start from \`contract-stub ${basename(change)} ${f}\`)`)
      } else if (livingIsFile && base !== (await this.fileHash(living))) {
        errs.push(`CONFLICT ${where}/${f}: ${this.cfg('contracts_dir')}/${f} changed since the copy (base ${base}, now ${await this.fileHash(living)}): stub it again and redo this change's edit`)
      } else if (!livingIsFile && base !== null) {
        errs.push(`CONFLICT ${where}/${f}: ${this.cfg('contracts_dir')}/${f} no longer exists`)
      }
    }
    for (const [path, base] of retired) {
      const living = join(this.CONTRACTS, path)
      if (!contractKind(path)) errs.push(`intent.md retire_contracts: '${path}' is not a contract path`)
      else if (files.includes(path)) errs.push(`intent.md retire_contracts: ${path} is also in ${where}/`)
      else if (!(await this.isFile(living))) errs.push(`intent.md retire_contracts: ${this.cfg('contracts_dir')}/${path} does not exist`)
      else if (base !== (await this.fileHash(living))) {
        errs.push(`CONFLICT retire ${path}: ${this.cfg('contracts_dir')}/${path} changed since \`contract-stub --retire\` (base ${base || '-'}, now ${await this.fileHash(living)})`)
      }
    }
    return [errs, warns, cited]
  }

  // ----------------------------------------------------------- commands --
  checkChangeId(name: string): void {
    if (!full(CHANGE_ID_RE, name)) this.die('change id must be kebab-case')
    if (RESERVED_IDS.has(name)) this.die(`'${name}' is reserved (${sortedStrings(RESERVED_IDS).join(', ')}): pick another change id`)
  }

  async cmdNew(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: new <change> [--title T]')
    const name = args[0] as string
    this.checkChangeId(name)
    const title = this.opt(args, '--title') || name
    const d = join(this.CHANGES, name)
    if (await this.exists(d)) this.die(`${this.rel(d)} already exists`)
    await this.host.mkdir(join(d, 'specs'))
    const today = this.today()
    for (const t of ['intent.md', 'plan.md', 'tasks.md']) {
      await this.write(join(d, t), await this.renderTemplate(t, '', { id: name, title, date: today }))
    }
    await this.writeIndexes(d)
    this.print(`created ${this.rel(d)}/ (index.md intent.md plan.md tasks.md specs/)`)
  }

  opt(args: string[], flag: string): string | null {
    try {
      return opt(args, flag)
    } catch (e) {
      if (e instanceof Usage) this.die(e.message, e.code)
      throw e
    }
  }

  /** Markdown in a bundle dir that sdd did not create. sdd's own bundles have an index.md,
   * a log.md or a .templates/ (any one of them: a lost index.md is repaired, not blamed). */
  async foreignMd(bundle: string): Promise<string[]> {
    if (!(await this.isDir(bundle))) return []
    for (const x of ['index.md', 'log.md', '.templates']) if (await this.exists(join(bundle, x))) return []
    return (await this.rglob(bundle)).filter(e => e.path.endsWith('.md') && !isHidden(this.relUnder(e.path, bundle))).map(e => e.path)
  }

  /** Dirs of the repo to look at, sorted, at most SURVEY_DEPTH deep, without hidden, vendored
   * or build dirs and without sdd's own bundles. */
  async surveyDirs(): Promise<string[]> {
    const own = new Set([this.SPECS, this.ADRS, this.CHANGES, this.ACCEPT].map(normPath))
    const out: string[] = []
    const walk = async (d: string, depth: number) => {
      const subs = (await this.children(d)).filter(c => c.kind === 'dir').map(c => c.path)
      for (const x of subs) {
        if (basename(x).startsWith('.') || SKIP_DIRS.has(basename(x)) || own.has(normPath(x))) continue
        out.push(x)
        if (depth < SURVEY_DEPTH) await walk(x, depth + 1)
      }
    }
    await walk(this.ROOT, 1)
    return out
  }

  async globStar(d: string): Promise<{ path: string; kind: Kind | undefined }[]> {
    return (await this.children(d)).map(c => ({ path: c.path, kind: c.kind }))
  }

  /** Why `d` looks like an existing ADR folder, or null. */
  async adrLike(d: string): Promise<string | null> {
    const mds = (await this.globStar(d)).filter(e => e.path.endsWith('.md') && e.kind === 'file').map(e => e.path)
    if (mds.length < 2 || !(await this.foreignMd(d)).length) return null
    if (mds.filter(f => NUMBERED_RE.test(basename(f))).length * 2 > mds.length) return 'numbered'
    let heads = 0
    for (const f of mds) {
      let head: string
      try {
        head = (await this.readLoose(f)).slice(0, 4096)
      } catch {
        continue
      }
      if (ADR_HEAD_RE.test(head) && DECISION_RE.test(head)) heads++
    }
    return heads * 2 > mds.length ? 'headings' : null
  }

  /** Files below `d`, never entering hidden, vendored or build dirs. */
  async walkFiles(d: string): Promise<{ path: string; kind: Kind | undefined }[]> {
    const out: { path: string; kind: Kind | undefined }[] = []
    const walk = async (dir: string) => {
      const kids = await this.children(dir)
      const dirs: string[] = []
      for (const k of kids) {
        if (k.kind === 'dir') {
          if (!basename(k.path).startsWith('.') && !SKIP_DIRS.has(basename(k.path)) && !k.isLink) dirs.push(k.path)
        } else out.push({ path: k.path, kind: k.kind })
      }
      for (const x of dirs) await walk(x)
    }
    await walk(d)
    return out
  }

  async survey(): Promise<string[]> {
    const dirs = await this.surveyDirs()
    const adrs = new Map<string, string>()
    for (const h of ADR_HINTS) {
      const n = (await this.foreignMd(join(this.ROOT, h))).length
      if (n) adrs.set(h, `${h}/ (${n} .md, ADR-like)`)
    }
    for (const d of dirs) {
      const r = this.rel(d)
      const why = adrs.has(r) ? null : await this.adrLike(d)
      if (why) adrs.set(r, `${r}/ (${(await this.globStar(d)).filter(e => e.path.endsWith('.md')).length} .md, ADR: ${why})`)
    }
    const tests: string[] = []
    const reported: string[] = []
    for (const d of dirs) {
      if (reported.some(x => isRelativeTo(d, x))) continue
      // a dir that holds test files itself, or a test-named dir with test files below it
      const cands = TEST_DIR_NAMES.has(basename(d)) ? await this.walkFiles(d) : await this.globStar(d)
      const kinds = new Map<string, number>()
      for (const f of cands) {
        if (f.kind !== 'file') continue
        if (isRelativeTo(dirname(f.path), this.ACCEPT)) continue
        if (parts(this.relUnder(f.path, d)).some(x => x.startsWith('.') || SKIP_DIRS.has(x))) continue
        const hit = TEST_FILE_RES.find(([rx]) => rx.test(basename(f.path)))
        if (hit) kinds.set(hit[1], (kinds.get(hit[1]) ?? 0) + 1)
      }
      if (kinds.size) {
        reported.push(d)
        const n = [...kinds.values()].reduce((a, b) => a + b, 0)
        tests.push(`${this.rel(d)}/ (${n} test file${n > 1 ? 's' : ''}: ${sortedStrings(kinds.keys()).join(', ')})`)
      }
    }
    const contracts: string[] = []
    for (const d of [this.ROOT, ...dirs]) {
      const names = (await this.globStar(d)).map(e => basename(e.path))
      const kinds = new Set(CONTRACT_HINTS.filter(([, rx]) => names.some(n => rx.test(n))).map(([k]) => k))
      if (kinds.size && normPath(d) !== normPath(this.CONTRACTS)) contracts.push(`${this.rel(d)}/ (contract: ${sortedStrings(kinds).join(', ')})`)
    }
    const manifests: string[] = []
    for (const m of MANIFESTS) if (await this.isFile(join(this.ROOT, m))) manifests.push(m)
    return [...capped([...adrs.values()]), ...capped(tests), ...capped(contracts), ...manifests]
  }

  /** `key=value` arguments of init, validated: dirs relative and inside the repo, commands set. */
  initValues(sets: string[]): Record<string, unknown> {
    const cfg: Record<string, unknown> = {}
    for (const a of sets) {
      const [k, eq, v0] = partition(a, '=')
      let v = v0
      if (!eq || !(k in DEFAULT_CFG)) this.die(`init: '${a}' is not key=value with a key of ${Object.keys(DEFAULT_CFG).join(', ')}`)
      if (k.endsWith('_dir')) {
        v = rstrip(removePrefix(strip(v), './'), '/')
        if (!v || v === '.' || v.startsWith('/') || parts(v).includes('..')) {
          this.die(`init: ${k} must be a directory inside the repo, relative to its root (got '${partition(a, '=')[2]}')`)
        }
      } else if (k.endsWith('_cmd') && !strip(v)) this.die(`init: ${k} is empty`)
      else if (k === 'in_place') {
        if (v !== 'true' && v !== 'false') this.die(`init: in_place must be true or false (got '${v}')`)
        cfg[k] = v === 'true'
        continue
      }
      cfg[k] = v
    }
    return cfg
  }

  /** Append the `lines` that `path` lacks; true when it changed. */
  async addLines(path: string, lines: string[]): Promise<boolean> {
    const old = (await this.exists(path)) ? await this.read(path) : ''
    const have = splitlines(old)
    const missing = lines.filter(l => !have.includes(l))
    if (missing.length) await this.write(path, `${old}${!old || old.endsWith('\n') ? '' : '\n'}${missing.join('\n')}\n`)
    return missing.length > 0
  }

  /** .gitattributes lines that let two branches each add a log entry without a git conflict. */
  unionLines(): string[] {
    return ['specs_dir', 'adr_dir'].map(k => `/${strip(this.cfg(k), '/')}/log.md merge=union`)
  }

  async cmdInit(args: string[]): Promise<void> {
    const surveyOnly = args.includes('--survey')
    const sets = args.filter(a => a !== '--survey')
    if (sets.length && surveyOnly) this.die('init: --survey takes no key=value (it writes nothing)')
    const configured = await this.exists(this.cfgFile)
    if (sets.length) {
      if (configured) this.die(`${this.rel(this.cfgFile)} exists; edit it instead of passing key=value`)
      this.useConfig(this.initValues(sets))
    }
    const found = await this.survey()
    this.print(`root ${this.ROOT}`)
    if (found.length) this.print(`found: ${found.join(', ')}`)
    const foreign = new Map<string, string[]>()
    for (const b of [this.SPECS, this.ADRS]) foreign.set(b, await this.foreignMd(b))
    for (const [b, files] of foreign) {
      if (files.length) {
        const key = b === this.SPECS ? 'specs_dir' : 'adr_dir'
        const how = configured ? `edit ${key} in ${this.rel(this.cfgFile)}` : `\`init ${key}=<dir>\``
        this.print(`WARN  ${this.rel(b)}/ has ${files.length} .md file(s) sdd did not create: left alone; point ${key} at another directory (${how})`)
      }
    }
    const anyForeign = [...foreign.values()].some(f => f.length)
    if (anyForeign && !configured && !surveyOnly) this.die('nothing written: choose the directories first', 1)
    if (surveyOnly) {
      const keys = Object.keys(DEFAULT_CFG).filter(k => k.endsWith('_dir') || k.endsWith('_cmd')).join(', ')
      this.print(`survey only, nothing written; then: ${configured ? `edit ${this.rel(this.cfgFile)} (${keys})` : `init [key=value ...] (${keys})`}`)
      return
    }
    const made: string[] = []
    for (const d of [this.SPECS, this.ADRS, this.CHANGES, this.ACCEPT]) {
      if (!(await this.exists(d))) {
        await this.host.mkdir(d)
        made.push(`${this.rel(d)}/`)
      }
    }
    if (!configured) {
      const C = this.CFG as Record<string, unknown>
      const obj: Record<string, unknown> = {}
      for (const k of Object.keys(DEFAULT_CFG)) obj[k] = C[k]
      await this.write(this.cfgFile, `${pyJson(obj, 2)}\n`)
      made.push(this.rel(this.cfgFile) + (sets.length ? '' : ' (edit acceptance_cmd / unit_cmd)'))
    }
    for (const bundle of [this.SPECS, this.ADRS]) {
      if ((foreign.get(bundle) as string[]).length) continue
      for (const [name, text] of [['index.md', null], ['log.md', this.logHead()]] as [string, string | null][]) {
        const p = join(bundle, name)
        if (!(await this.exists(p))) {
          await this.write(p, text !== null ? text : ((await this.buildIndexes(bundle)).get(p) as string))
          made.push(this.rel(p))
        }
      }
    }
    for (const [bundle, name] of Object.values(this.CONCEPT_TEMPLATES)) {
      const p = join(bundle, '.templates', name)
      if (!(await this.exists(p)) && !(foreign.get(bundle) as string[]).length) {
        await this.write(p, await this.read(join(this.host.templates, name)))
        made.push(this.rel(p))
      }
    }
    const line = `/${strip(this.cfg('worktree_dir'), '/')}/`
    if (await this.addLines(join(this.ROOT, '.gitignore'), [line])) made.push(`.gitignore (${line})`)
    if (await this.addLines(join(this.ROOT, '.gitattributes'), this.unionLines())) made.push('.gitattributes (merge=union for the logs)')
    this.print(`created: ${made.length ? made.join(', ') : 'nothing, already initialised'}`)
    if (anyForeign) this.exit(1)
  }

  async cmdConfig(): Promise<void> {
    this.print(pyJson({ root: this.ROOT, ...this.CFG }, 2))
  }

  async intentFm(d: string): Promise<FM> {
    return (await this.readDoc(join(d, 'intent.md'))).fm
  }

  async changeDirs(): Promise<string[]> {
    const out: string[] = []
    for (const c of await this.children(this.CHANGES)) if (await this.exists(join(c.path, 'intent.md'))) out.push(c.path)
    return out
  }

  async cmdStatus(args0: string[]): Promise<void> {
    const asJson = args0.includes('--json')
    const args = args0.filter(a => a !== '--json')
    const dirs = args.length ? [await this.changeDir(args[0] as string)] : await this.changeDirs()
    if (asJson) {
      const out: unknown[] = []
      for (const d of dirs) {
        const fm = await this.intentFm(d)
        const st = await this.loadState(d)
        out.push({
          id: basename(d),
          title: fm.str('title') || basename(d),
          status: fm.str('status') || '?',
          size: fm.str('size') || 'change',
          surface: surfaceOf(fm),
          phase: st.phase ?? null,
          pr: st.pr ?? null,
          branch: st.branch ?? null,
          requires: st.requires ?? [],
          adrs: fm.list('adrs').filter(a => typeof a === 'string'),
          delta: (await this.deltaFiles(d)).length > 0,
          baseline: truthy(st.baseline),
          contracts: (await this.contractFiles(join(d, 'contracts'))).length > 0,
          tasks: (await this.parseTasks(d)).map(t => ({ id: t.id, kind: t.kind, done: t.done, refs: t.refs })),
        })
      }
      const arch = join(this.CHANGES, 'archive')
      const archived = (await this.exists(arch)) ? (await this.children(arch)).length : 0
      this.print(pyJson({ root: this.ROOT, changes: out, archived }))
      return
    }
    for (const d of dirs) {
      const fm = await this.intentFm(d)
      const tasks = await this.parseTasks(d)
      const done = tasks.filter(t => t.done).length
      const st = await this.loadState(d)
      const bl = isMap(st.baseline) ? st.baseline : {}
      const extra = (truthy(st.phase) ? `  phase=${pyStr(st.phase)}` : '') + (truthy(st.pr) ? `  pr=#${pyStr(st.pr)}` : '')
        + (truthy(st.requires) ? `  requires=${(st.requires as string[]).join(',')}` : '')
        + (truthy(bl.commit) ? `  baseline=${pyStr(bl.commit).slice(0, 8)}` : '')
      this.print(`${basename(d)}  status=${fm.str('status') || '?'}  tasks=${done}/${tasks.length}  size=${fm.str('size') || '?'}${extra}`)
      if (args.length) {
        for (const t of tasks) {
          this.print(`  ${t.done ? 'x' : ' '} ${t.id} (${t.kind}) ${t.refs.join(',')} blocked-by=${t.blocked_by.join(',') || '-'}`)
        }
      }
    }
  }

  async setStatus(d: string, status: string): Promise<void> {
    const doc = await this.readDoc(join(d, 'intent.md'))
    const old = doc.fm.str('status') || 'draft'
    doc.fm.set('status', status)
    await this.writeDoc(join(d, 'intent.md'), doc.fm, doc.body)
    this.print(`${basename(d)}: ${old} -> ${status}`)
  }

  async cmdSetStatus(args: string[]): Promise<void> {
    if (args.length !== 2 || !STATUSES.includes(args[1] as string)) this.die(`usage: set-status <change> <${STATUSES.join('|')}>`)
    await this.setStatus(await this.changeDir(args[0] as string), args[1] as string)
  }

  /** The repo's own template (<bundle>/.templates/) if present, else the plugin's. */
  async conceptTemplate(kind: string): Promise<string> {
    const [bundle, name] = this.CONCEPT_TEMPLATES[kind] as [string, string]
    const own = join(bundle, '.templates', name)
    return this.read((await this.exists(own)) ? own : join(this.host.templates, name))
  }

  /** Fill a concept template the way lintel's new-concept.sh does: title, heading,
   * author and timestamps; every other `<placeholder>` stays for the writer. */
  async fillTemplate(text: string, title: string): Promise<string> {
    const out: string[] = []
    let t = false
    let h = false
    const author = await this.author()
    const now = this.nowUtc()
    const today = this.today()
    for (let line of text.split('\n')) {
      if (line.startsWith('title: <') && !t) {
        line = `title: ${yamlQuote(title)}`
        t = true
      } else if (line.startsWith('# <') && !h) {
        line = `# ${title}`
        h = true
      }
      out.push(line.split('human:<id>').join(author).split('<YYYY-MM-DDTHH:MM:SSZ>').join(now).split('<YYYY-MM-DD>').join(today))
    }
    return out.join('\n')
  }

  conceptArg(arg: string): string {
    const cid = removePrefix(removeSuffix(arg, '.md'), `${this.cfg('specs_dir')}/`)
    if (!full(CONCEPT_ID_RE, cid)) this.die(`'${arg}' is not a concept id: ${CAP}/<id> or ${INV}/<id>, lowercase snake_case segments`)
    return cid
  }

  capabilityDeltaText(cid: string, c: Concept): Promise<string> {
    return this.renderTemplate('capability-delta.md', '---\ntype: CapabilityDelta\n---\n\n## ADDED\n', {
      id: cid,
      title: c.title,
      next: nextAc(c.acs()),
      target: `${this.cfg('specs_dir')}/${cid}.md`,
    })
  }

  async cmdDeltaNew(args: string[]): Promise<void> {
    if (args.length < 2) this.die('usage: delta-new <change> <capabilities/<id>|invariants/<id>> [--title T]')
    const d = await this.changeDir(args[0] as string)
    const cid = this.conceptArg(args[1] as string)
    const f = join(d, 'specs', `${cid}.md`)
    if (await this.exists(f)) this.die(`${this.rel(f)} already exists`)
    const living = await this.livingConcepts()
    let note: string
    const cur = living.get(cid)
    if (cur) {
      if (kindOf(cid) === 'Invariant') this.die(`${cid} exists: copy it with \`delta-stub ${basename(d)} ${cid}\` and edit the copy`)
      await this.write(f, await this.capabilityDeltaText(cid, cur))
      note = ` (CapabilityDelta; next free ${nextAc(cur.acs())})`
    } else {
      const title = this.opt(args, '--title') || capitalize(rpartitionTail(cid, '/').split('_').join(' '))
      await this.write(f, await this.fillTemplate(await this.conceptTemplate(kindOf(cid)), title))
      note = ` (new ${kindOf(cid)})`
    }
    await this.writeIndexes(d)
    this.print(`created ${this.rel(f)}${note}`)
  }

  async cmdDeltaStub(args: string[]): Promise<void> {
    if (args.length < 2) {
      this.die('usage: delta-stub <change> <capabilities/<id>#AC-NN | capabilities/<id> --section NAME '
        + '| capabilities/<id> --deprecate | invariants/<id> [--deprecate]> [--retire]')
    }
    const d = await this.changeDir(args[0] as string)
    const [cid0, , acId] = partition(args[1] as string, '#')
    const cid = this.conceptArg(cid0)
    const living = await this.livingConcepts()
    const c = living.get(cid)
    if (c === undefined) this.die(`${cid} not in living specs (write a new concept with \`delta-new\`)`)
    const f = join(d, 'specs', `${cid}.md`)
    const rel = this.rel(f)
    if (kindOf(cid) === 'Invariant') {
      if (acId || args.includes('--section') || args.includes('--retire')) {
        this.die('an invariant is replaced as a whole: `delta-stub <change> invariants/<id> [--deprecate]`')
      }
      if (await this.exists(f)) this.die(`${rel} already exists`)
      const fm = c.fm.copy()
      const dg = await c.digest()
      fm.set('base', dg)
      if (args.includes('--deprecate')) fm.set('status', 'deprecated')
      await this.write(f, docText(fm, c.body))
      await this.writeIndexes(d)
      this.print(`${args.includes('--deprecate') ? 'DEPRECATE' : 'REPLACE'} ${cid} base=${dg} -> ${rel}`)
      return
    }
    let text = (await this.exists(f)) ? await this.read(f) : await this.capabilityDeltaText(cid, c)
    if (splitDoc(text).fm.str('type') !== 'CapabilityDelta') this.die(`${rel} is not a CapabilityDelta`)
    let msg: string
    const section = this.opt(args, '--section')
    if (acId) {
      const a = c.acs().find(x => x.id === acId)
      if (a === undefined) this.die(`${cid}#${acId} not in living specs (new criteria go under ## ADDED, next free ${nextAc(c.acs())})`)
      if (a.retired !== null) this.die(`${cid}#${acId} is retired`)
      if (new RegExp(`^### ${escapeRe(acId)}:`, 'm').test(stripComments(text, false))) this.die(`${acId} already present in ${rel}`)
      const retire = args.includes('--retire')
      const sec = retire ? 'RETIRED' : 'MODIFIED'
      const dg = await a.digest()
      let lines = [...a.lines.slice(0, 1), `<!-- base: ${dg} -->`]
      lines = [...lines, ...(retire ? ['', '- **Retired**: <why it is retired>'] : a.lines.slice(1))]
      text = putInSection(text, sec, trim(lines).join('\n'))
      msg = `${sec} ${cid}#${acId} base=${dg}`
    } else if (section) {
      const name = section
      if (!EDITABLE.includes(name)) this.die(`--section takes one of ${EDITABLE.join('|')}`)
      if (new RegExp(`^### ${escapeRe(name)}\\s*$`, 'm').test(stripComments(text, false))) this.die(`section ${name} already present in ${rel}`)
      const cur = c.unitLines(name)
      const dg = cur !== null ? await digest(cur) : null
      const base = dg !== null ? [`<!-- base: ${dg} -->`] : []
      text = putInSection(text, 'SECTIONS', [`### ${name}`, ...base, '', ...(cur ?? [`<new ${name}>`])].join('\n'))
      msg = `SECTION ${cid} ${name} base=${dg ?? '-'}`
    } else if (args.includes('--deprecate')) {
      const doc = splitDoc(text)
      const dg = await c.digest()
      doc.fm.set('status', 'deprecated')
      doc.fm.set('base', dg)
      text = docText(doc.fm, doc.body)
      msg = `DEPRECATE ${cid} base=${dg}`
    } else this.die('give <capability>#AC-NN, --section NAME or --deprecate')
    await this.write(f, text)
    await this.writeIndexes(d)
    this.print(`${msg} -> ${rel}`)
  }

  async cmdContractStub(args: string[]): Promise<void> {
    if (args.length < 2) this.die('usage: contract-stub <change> <api/<name>.tsp | cli/<name>.md | ui/<name>.html> [--retire]')
    const d = await this.changeDir(args[0] as string)
    const path = this.contractArg(args[1] as string)
    const f = join(d, 'contracts', path)
    const living = join(this.CONTRACTS, path)
    if (args.includes('--retire')) {
      if (!(await this.isFile(living))) this.die(`${this.cfg('contracts_dir')}/${path} does not exist: nothing to retire`)
      if (await this.exists(f)) this.die(`${this.rel(f)} exists: delete it before retiring ${path}`)
      const doc = await this.readDoc(join(d, 'intent.md'))
      const retired = retiredContracts(doc.fm)
      retired.set(path, await this.fileHash(living))
      doc.fm.set('retire_contracts', sortedStrings(retired.keys()).map(k => `${k}@${retired.get(k)}`))
      await this.writeDoc(join(d, 'intent.md'), doc.fm, doc.body)
      this.print(`RETIRE ${path} base=${retired.get(path)} -> ${this.rel(join(d, 'intent.md'))} retire_contracts`)
      return
    }
    if (await this.exists(f)) this.die(`${this.rel(f)} already exists`)
    let text: string
    let msg: string
    if (await this.isFile(living)) {
      const h = await this.fileHash(living)
      text = withBase(path, await this.read(living), h)
      msg = `STUB ${path} base=${h}`
    } else {
      const kind = contractKind(path) as string
      const name = stem(path)
      const words = name.split(/[_\-\s]+/)
      const tmpl = `contracts/${kind}${SURFACES[kind]}.tmpl`
      if (!(await this.exists(join(this.host.templates, tmpl)))) this.die(`template ${tmpl} missing from the plugin`, 1)
      text = await this.renderTemplate(tmpl, '', { stem: name, title: capitalize(words.join(' ')), type: words.map(capitalize).join('') })
      msg = `NEW ${path} (template)`
    }
    await this.write(f, text)
    await this.writeIndexes(d)
    this.print(`${msg} -> ${this.rel(f)}`)
  }

  /** The living contracts as this change leaves them (its files over the living ones, base lines
   * dropped, retired files gone) in a git-ignored dir, with `api/sdd-main.tsp` importing every
   * TypeSpec file, for `contract_cmd`. sdd never runs the command itself. */
  async cmdContractPreview(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: contract-preview <change> [--remove]')
    const d = await this.changeDir(args[0] as string)
    const out = join(this.ROOT, this.cfg('worktree_dir'), `sdd-${basename(d)}-contracts`)
    if (await this.exists(out)) await this.host.remove(out)
    if (args.includes('--remove')) {
      this.print(`removed ${this.rel(out)}`)
      return
    }
    const own = join(d, 'contracts')
    const retired = retiredContracts(await this.intentFm(d))
    // only contract files (kind and suffix): generated output and configs in the dir stay out, and the
    // generated entry file is never a copy of a living one
    const files = new Map<string, string>()
    for (const p of await this.contractFiles(this.CONTRACTS)) {
      if (!retired.has(p) && contractKind(p) && p !== `api/${PREVIEW_MAIN}`) files.set(p, join(this.CONTRACTS, p))
    }
    for (const p of await this.contractFiles(own)) if (contractKind(p) && p !== `api/${PREVIEW_MAIN}`) files.set(p, join(own, p))
    for (const p of sortedPaths(files.keys())) {
      const src = files.get(p) as string
      const text = await this.readLoose(src)
      await this.write(join(out, p), isRelativeTo(src, own) ? withoutBase(text) : text)
    }
    const tsp = sortedStrings([...files.keys()].filter(p => contractKind(p) === 'api').map(p => removePrefix(p, 'api/')))
    if (tsp.length) await this.write(join(out, 'api', PREVIEW_MAIN), tsp.map(p => `import "./${p}";\n`).join(''))
    let fromChange = 0
    for (const p of files.keys()) if (await this.exists(join(own, p))) fromChange++
    this.print(`dir ${this.rel(out)}\nfiles ${files.size} (${fromChange} from the change)`)
    if (this.cfg('contract_cmd') && truthy(this.CFG.contract_cmd)) this.print(`run: ${this.cfg('contract_cmd').split('{dir}').join(this.rel(out))}`)
    else this.print('contract_cmd not set: nothing to run')
  }

  async cmdContractDiff(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: contract-diff <change>')
    const d = await this.changeDir(args[0] as string)
    const own = join(d, 'contracts')
    let shown = 0
    for (const path of await this.contractFiles(own)) {
      const nw = withoutBase(await this.readLoose(join(own, path)))
      const living = join(this.CONTRACTS, path)
      if (await this.isFile(living)) {
        const diff = unifiedDiff(splitlines(await this.readLoose(living)), splitlines(nw), `${this.cfg('contracts_dir')}/${path}`, `change/${path}`, 2)
        this.print(diff.length ? `MODIFIED ${path}` : `UNCHANGED ${path}`)
        this.print(diff.slice(2).join('\n'))
      } else {
        const lines = rstrip(nw, '\n').split('\n')
        this.print(`ADDED ${path} (${lines.length} lines)`)
        if (lines.length <= CONTRACT_SHOW_MAX) this.print(lines.join('\n'))
      }
      shown++
    }
    for (const path of retiredContracts(await this.intentFm(d)).keys()) {
      this.print(`RETIRED ${path}`)
      shown++
    }
    if (!shown) {
      const s = surfaceOf(await this.intentFm(d))
      this.print(`no contract files (surface: ${(s && s.length ? s : ['none']).join(', ')})`)
    }
  }

  async cmdAdrNew(args0: string[]): Promise<void> {
    let args = args0
    if (!args.length) this.die('usage: adr-new <title> [--supersedes ADR-NNNN]')
    const sup = this.opt(args, '--supersedes')
    if (sup !== null) {
      const i = args.indexOf('--supersedes')
      args = [...args.slice(0, i), ...args.slice(i + 2)]
      if (!(await this.adrFiles()).has(sup)) this.die(`${sup} does not exist`)
    }
    const title = args.join(' ')
    const files = await this.adrFiles()
    const n = Math.max(0, ...[...files.keys()].map(k => parseInt(k.slice(4), 10))) + 1
    const slug = strip(title.toLowerCase().replace(/[^a-z0-9]+/g, '_'), '_').slice(0, 50) || 'decision'
    const num = String(n).padStart(4, '0')
    const path = join(this.ADRS, `${num}_${slug}.md`)
    const doc = splitDoc(await this.fillTemplate(await this.conceptTemplate('ADR'), title))
    if (sup) doc.fm.set('supersedes', [stem(files.get(sup) as string)])
    await this.writeDoc(path, doc.fm, doc.body)
    await this.writeIndexes(this.ADRS)
    this.print(`ADR-${num} -> ${this.rel(path)}`)
  }

  async acceptAdr(num: string, dry = false): Promise<string[]> {
    const files = await this.adrFiles()
    const file = files.get(num)
    if (file === undefined) return [`${num} does not exist`]
    const doc = await this.readDoc(file)
    const st = doc.fm.str('status')
    if (st === 'stable') return []
    if (st !== 'draft') return [`${num} status is ${st || '-'}, expected draft`]
    const byStem = new Map([...files].map(([k, p]) => [stem(p), [k, p] as [string, string]]))
    const sups = doc.fm.list('supersedes').filter(s => typeof s === 'string') as string[]
    const missing = sups.filter(s => !byStem.has(s))
    if (missing.length) return [`${num} supersedes missing ${missing.join(', ')}`]
    if (dry) return []
    doc.fm.set('status', 'stable')
    doc.fm.set('decided', this.today())
    await this.writeDoc(file, doc.fm, doc.body)
    for (const s of sups) {
      const p = (byStem.get(s) as [string, string])[1]
      const old = await this.readDoc(p)
      old.fm.set('status', 'deprecated')
      old.fm.set('superseded_by', stem(file))
      await this.writeDoc(p, old.fm, old.body)
    }
    const note = sups.length ? ` (supersedes ${sups.map(s => (byStem.get(s) as [string, string])[0]).join(', ')})` : ''
    await this.appendLog(this.ADRS, `* **Update**: ${num} accepted${note}`)
    await this.writeIndexes(this.ADRS)
    return []
  }

  async cmdAdrAccept(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: adr-accept <ADR-NNNN>')
    const errs = await this.acceptAdr(args[0] as string)
    for (const e of errs) this.print(`ERROR ${e}`)
    if (!errs.length) this.print(`${args[0]} accepted`)
    this.exit(errs.length ? 1 : 0)
  }

  // ------------------------------------------------------- OKF bundles --
  /** Every index.md of a bundle, as `okf index` writes them: entries grouped under a
   * `# <type>` heading, sorted by title, subdirectories described from their entries.
   * Dot-directories (.templates/) are left out. */
  async buildIndexes(root: string): Promise<Map<string, string>> {
    const md = (await this.exists(root))
      ? (await this.rglob(root)).filter(e => e.path.endsWith('.md') && !RESERVED.has(basename(e.path)) && !isHidden(this.relUnder(e.path, root))).map(e => e.path)
      : []
    const nroot = normPath(root)
    const dirs = new Set([nroot])
    for (const f of md) {
      let p = normPath(dirname(f))
      while (p !== nroot && p !== '/' && p !== '.') {
        dirs.add(p)
        p = dirname(p)
      }
    }
    const descs = new Map<string, string>()
    const out = new Map<string, string>()
    const depth = (p: string) => (p === nroot ? 0 : parts(this.relUnder(p, nroot)).length)
    const order = [...dirs].sort((a, b) => depth(b) - depth(a) || cmp(a, b))
    for (const d of order) {
      const entries: [string, string, string, string][] = []
      const kids = (await this.children(d)).sort((a, b) => cmp(basename(a.path), basename(b.path)))
      for (const child of kids) {
        const name = basename(child.path)
        if (RESERVED.has(name)) continue
        if (child.kind === 'file' && suffix(name) === '.md') {
          const fm = (await this.readDoc(child.path)).fm
          entries.push([fm.str('type') || 'Other', fm.str('title') || stem(name), okfEncode(name), fm.str('description')])
        } else if (child.kind === 'dir' && dirs.has(normPath(child.path))) {
          entries.push(['Subdirectories', name, `${okfEncode(name)}/index.md`, descs.get(normPath(child.path)) ?? ''])
        }
      }
      const groups = new Map<string, [string, string, string, string][]>()
      for (const e of entries) {
        const g = groups.get(e[0])
        if (g) g.push(e)
        else groups.set(e[0], [e])
      }
      const sections: string[] = []
      for (const typ of sortedStrings(groups.keys())) {
        const rows = [...(groups.get(typ) as [string, string, string, string][])].sort((a, b) => cmp(a[1].toLowerCase(), b[1].toLowerCase()))
        sections.push([`# ${okfEscape(typ)}`, '', ...rows.map(([, t, link, desc]) => `* [${okfEscape(t)}](${link})${desc ? ` - ${okfEscape(desc)}` : ''}`)].join('\n'))
      }
      const body = sections.length ? `${sections.join('\n\n')}\n` : ''
      if (d === nroot) out.set(join(root, 'index.md'), `---\nokf_version: "${OKF_VERSION}"\n---\n${body ? `\n${body}` : ''}`)
      else if (body) {
        out.set(join(d, 'index.md'), body)
        const titles = entries.map(e => e[1]).filter(t => t)
        descs.set(d, entries.length === 1 && (entries[0] as string[])[3]
          ? ((entries[0] as string[])[3] as string)
          : `Contains ${entries.length} entries: ${titles.join(', ') || 'no titled entries'}.`)
      }
    }
    return out
  }

  async writeIndexes(root: string): Promise<void> {
    for (const [p, text] of await this.buildIndexes(root)) {
      if (!(await this.exists(p)) || (await this.read(p)) !== text) await this.write(p, text)
    }
  }

  /** Add `entry` under today's `## YYYY-MM-DD` heading of <root>/log.md (newest first). */
  async appendLog(root: string, entry: string): Promise<void> {
    const log = join(root, 'log.md')
    const text = (await this.exists(log)) ? await this.read(log) : LOG_TITLE
    const today = this.today()
    const lines = rstrip(text, '\n').split('\n')
    const first = lines.findIndex(l => l.startsWith('## '))
    if (first >= 0 && strip(lines[first] as string) === `## ${today}`) lines.splice(first + 1, 0, entry)
    else if (first >= 0) lines.splice(first, 0, `## ${today}`, entry, '')
    else lines.push('', `## ${today}`, entry)
    await this.write(log, `${lines.join('\n')}\n`)
  }

  /** Every index.md of the bundle as `buildIndexes` writes it. `level` WARN for a change,
   * whose files agents write directly (checkpoint and sync regenerate its indexes). */
  async checkIndexes(rep: Report, root: string, level = 'ERROR'): Promise<void> {
    const expected = await this.buildIndexes(root)
    for (const p of sortedPaths(expected.keys())) {
      const text = expected.get(p) as string
      const cur = (await this.exists(p)) ? await this.read(p) : null
      if (cur === null) await rep.issue(level, `${this.rel(p)}: missing`, () => this.write(p, text))
      else if (cur !== text) {
        await rep.issue(level, `${this.rel(p)}: stale (not what \`okf index\` would write for this directory)`, () => this.write(p, text))
      }
    }
    const want = new Set([...expected.keys()].map(normPath))
    const all = (await this.exists(root)) ? (await this.rglob(root)).filter(e => basename(e.path) === 'index.md').map(e => e.path) : []
    for (const p of all) {
      if (!want.has(normPath(p)) && !isHidden(this.relUnder(p, root))) {
        await rep.issue('WARN', `${this.rel(p)}: index of a directory without concepts`, () => this.host.remove(p))
      }
    }
  }

  async checkLog(rep: Report, root: string): Promise<void> {
    const log = join(root, 'log.md')
    if (!(await this.exists(log))) {
      await rep.issue('ERROR', `${this.rel(log)}: missing`, () => this.write(log, this.logHead()))
      return
    }
    const text = await this.read(log)
    if (!/^## \d{4}-\d{2}-\d{2}\s*$/m.test(text)) {
      await rep.issue('ERROR', `${this.rel(log)}: no \`## YYYY-MM-DD\` entry (okf rejects it)`,
        async () => this.write(log, `${rstrip(await this.read(log), '\n')}\n\n${partition(this.logHead(), '\n')[2]}`))
    } else if (/^- \d{4}-\d{2}-\d{2} /m.test(text)) {
      await rep.issue('WARN', `${this.rel(log)}: old sdd log lines (\`- <date> ...\`); OKF groups entries under \`## <date>\``)
    }
  }

  async checkSpecs(rep: Report): Promise<void> {
    const SPECS = this.SPECS
    if (!(await this.exists(SPECS))) {
      await rep.issue('ERROR', `${this.rel(SPECS)}/ missing`, () => this.host.mkdir(SPECS))
      if (!(await this.exists(SPECS))) return
    }
    for (const f of await this.bundleFiles(SPECS)) {
      const cid = this.cidOf(f)
      const doc = await this.readDoc(f)
      if (isOldFormat(doc)) {
        await rep.issue('ERROR', `${this.rel(f)}: ${OLD_FORMAT}`)
        continue
      }
      if (!full(CONCEPT_ID_RE, cid)) {
        await rep.issue('ERROR', `${this.rel(f)}: concepts live in ${this.rel(SPECS)}/${CAP}/ or ${this.rel(SPECS)}/${INV}/, with lowercase snake_case names`)
        continue
      }
      const fm = doc.fm.copy()
      const changed: string[] = []
      if (!fm.str('title') && h1(doc.body)) {
        fm.set('title', h1(doc.body))
        changed.push('title')
        await rep.issue('ERROR', `${this.rel(f)}: no title in front matter (fix takes the heading)`, () => {})
      }
      const c = new Concept(f, { fm: rep.fix ? fm : doc.fm, body: doc.body })
      await rep.add(conceptProblems(c, this.rel(f), kindOf(cid)).filter(x => !(x[1].includes('needs a title') && changed.includes('title'))))
      await rep.add(await this.linkProblems(c, this.rel(f), f, null))
      const entries = sourcesEntries(fm)
      const kept: YamlMap[] = []
      for (const s of entries) {
        const res = 'resource' in s ? pyStr(s.resource) : ''
        if ((await this.exists(join(this.ROOT, res.replace(/:\d+(-\d+)?$/, '')))) || /^[a-z]+:\/\//.test(res)) kept.push(s)
      }
      for (const s of entries) {
        if (!kept.some(k => deepEq(k, s))) await rep.issue('WARN', `${this.rel(f)}: source '${pyStr(s.resource ?? null)}' not found`, () => {})
      }
      if (fm.list('sources').some(s => !isMap(s))) {
        await rep.issue('WARN', `${this.rel(f)}: sources are plain strings; OKF wants \`- resource: <path>\``, () => {})
      }
      if (!deepEq(kept, fm.list('sources')) && (fm.has('sources') || kept.length)) {
        fm.set('sources', kept)
        changed.push('sources')
      }
      let body = doc.body
      const crit = c.type === 'Capability' ? c.section('Acceptance criteria') : undefined
      if (crit !== undefined) {
        const ids = c.acs().map(acSortKey)
        const sorted = [...ids].sort((a, b) => a - b)
        const unsorted = !deepEq(ids, sorted)
        if (unsorted && strayHeadings(crit.lines).length) {
          await rep.issue('ERROR', `${this.rel(f)}: acceptance criteria not sorted by id (not fixable while a stray \`###\` heading is there: it would be lost)`)
        } else if (unsorted) {
          await rep.issue('ERROR', `${this.rel(f)}: acceptance criteria not sorted by id`, () => {})
          c.setAcs(c.acs())
          body = c.body
          changed.push('order')
        }
      }
      if (rep.fix && changed.length) await this.writeDoc(f, fm, body)
    }
    await this.checkIndexes(rep, SPECS)
    await this.checkLog(rep, SPECS)
    const dirs = (await this.rglob(SPECS)).filter(e => e.kind === 'dir' && !isHidden(this.relUnder(e.path, SPECS))).map(e => e.path)
    for (const d of sortedPaths(dirs).reverse()) {
      if (!(await this.children(d)).length) await rep.issue('WARN', `${this.rel(d)}/: empty directory`, () => this.host.remove(d))
    }
    for (const e of await this.rglob(SPECS)) {
      if (e.kind === 'file' && suffix(e.path) !== '.md' && !isHidden(this.relUnder(e.path, SPECS))) {
        await rep.issue('WARN', `${this.rel(e.path)}: not a concept (only .md files belong in specs/)`)
      }
    }
  }

  async checkAdrs(rep: Report): Promise<void> {
    const ADRS = this.ADRS
    if (!(await this.exists(ADRS))) {
      await rep.issue('ERROR', `${this.rel(ADRS)}/ missing`, () => this.host.mkdir(ADRS))
      if (!(await this.exists(ADRS))) return
    }
    const nums = new Map<string, string>()
    const stems = new Set([...(await this.adrFiles()).values()].map(p => stem(p)))
    for (const f of await this.bundleFiles(ADRS)) {
      if (!full(ADR_FILE_RE, basename(f)) || normPath(dirname(f)) !== normPath(ADRS)) {
        const old = full(/ADR-(\d{4})-(.*)\.md/, basename(f))
        await rep.issue('ERROR', `${this.rel(f)}: ${old
          ? `old sdd ADR name: rename it ${old[1]}_${(old[2] as string).split('-').join('_')}.md and move it to the ADR template (type: ADR, status draft/stable/deprecated)`
          : `ADRs are ${this.rel(ADRS)}/NNNN_<snake_case_slug>.md`}`)
        continue
      }
      const num = `ADR-${basename(f).slice(0, 4)}`
      if (nums.has(num)) await rep.issue('ERROR', `${this.rel(f)}: ${num} also used by ${this.rel(nums.get(num) as string)}`)
      nums.set(num, f)
      const doc = await this.readDoc(f)
      const fm = doc.fm
      if (fm.str('type') !== 'ADR') await rep.issue('ERROR', `${this.rel(f)}: type is '${fm.str('type') || '-'}', expected ADR`)
      if (!OKF_STATUSES.includes(fm.str('status'))) {
        await rep.issue('ERROR', `${this.rel(f)}: status '${fm.str('status') || '-'}' is not one of ${OKF_STATUSES.join('/')}`)
      }
      if (!fm.str('title')) await rep.issue('ERROR', `${this.rel(f)}: front matter needs a title`)
      for (const k of ['supersedes', 'superseded_by']) {
        const v = fm.get(k)
        for (const s of Array.isArray(v) ? v : typeof v === 'string' ? [v] : []) {
          if (typeof s !== 'string' || !stems.has(s)) await rep.issue('ERROR', `${this.rel(f)}: ${k} '${pyStr(s)}' is not an ADR of ${this.rel(ADRS)}/`)
        }
      }
      if (fm.str('status') === 'deprecated' && !fm.str('superseded_by')) await rep.issue('WARN', `${this.rel(f)}: deprecated without superseded_by (rejected?)`)
      const secs = new Set(splitSections(doc.body).slice(1).map(s => s.name))
      for (const name of ['Context', 'Decision', 'Consequences']) {
        if (!secs.has(name)) await rep.issue(name === 'Decision' ? 'ERROR' : 'WARN', `${this.rel(f)}: no '## ${name}' section`)
      }
    }
    await this.checkIndexes(rep, ADRS)
    await this.checkLog(rep, ADRS)
  }

  async checkChange(rep: Report, change: string): Promise<void> {
    for (const [name, kind] of [['intent.md', 'intent'], ['plan.md', 'plan'], ['tasks.md', 'tasks']] as [string, string][]) {
      const f = join(change, name)
      if (!(await this.exists(f))) continue
      const doc = await this.readDoc(f)
      if (doc.fm.str('type') !== kind) {
        await rep.issue('WARN', `${this.rel(f)}: front matter lacks 'type: ${kind}'`, async () => {
          const fm = new FM(new Map([['type', renderValue(kind)]]))
          for (const [k, v] of doc.fm.raw) if (k !== 'type') fm.raw.set(k, v)
          await this.writeDoc(f, fm, doc.body)
        })
      }
    }
    const ddir = join(change, 'specs')
    for (const f of await this.deltaFiles(change)) {
      const cid = this.cidOf(f, ddir)
      const doc = await this.readDoc(f)
      if (isOldFormat(doc)) {
        await rep.issue('ERROR', `${this.rel(f)}: ${OLD_FORMAT}`)
        continue
      }
      if (!full(CONCEPT_ID_RE, cid)) {
        await rep.issue('ERROR', `${this.rel(f)}: deltas live in specs/${CAP}/ or specs/${INV}/ (the living path), with lowercase snake_case names`)
        continue
      }
      const typ = doc.fm.str('type')
      const allowed = kindOf(cid) === 'Capability' ? ['Capability', 'CapabilityDelta'] : ['Invariant']
      if (!allowed.includes(typ)) {
        await rep.issue('ERROR', `${this.rel(f)}: type '${typ || '-'}' does not fit ${cid} (${allowed.join(' or ')})`)
        continue
      }
      const fm = doc.fm.copy()
      if (typ === 'CapabilityDelta' && fm.str('target') !== `${this.cfg('specs_dir')}/${cid}.md`) fm.set('target', `${this.cfg('specs_dir')}/${cid}.md`)
      if (!fm.has('sources') || fm.list('sources').some(s => !isMap(s))) fm.set('sources', sourcesEntries(fm))
      if (!fm.equals(doc.fm)) {
        await rep.issue('WARN', `${this.rel(f)}: front matter incomplete (target, sources as \`- resource:\` entries)`, () => this.writeDoc(f, fm, doc.body))
      }
    }
    await this.checkIndexes(rep, change, 'WARN')
  }

  async bundleCheck(target: string, fix = false): Promise<Report> {
    const rep = new Report(fix)
    if (target === 'specs') await this.checkSpecs(rep)
    else if (target === 'adrs') await this.checkAdrs(rep)
    else await this.checkChange(rep, await this.changeDir(target))
    return rep
  }

  async cmdBundle(args0: string[]): Promise<void> {
    const fix = args0.includes('--fix')
    const args = args0.filter(a => a !== '--fix')
    if (args.length !== 1) this.die('usage: bundle <specs|adrs|change> [--fix]')
    const rep = await this.bundleCheck(args[0] as string, fix)
    for (const m of rep.fixed) this.print(`FIXED ${m}`)
    for (const w of rep.warns) this.print(`WARN  ${w}`)
    for (const e of rep.errs) this.print(`ERROR ${e}`)
    const tail = fix ? `, ${rep.fixed.length} fixed` : ''
    this.print(`${rep.errs.length ? 'FAIL' : 'OK'} ${args[0]}: ${rep.errs.length} errors, ${rep.warns.length} warnings${tail}`)
    this.exit(rep.errs.length ? 1 : 0)
  }

  /** Validate one delta against the living specs; record the units it touches. */
  async checkDelta(d: Delta, living: Map<string, Concept>, change: string, errs: string[], warns: string[],
    touched: Map<string, string>, texts: Map<string, Unit>): Promise<void> {
    const where = this.rel(d.path)
    const cur = living.get(d.cid)
    const touch = (ref: string, kind: string, unit: Unit | null) => {
      if (touched.has(ref)) errs.push(`${where} ${ref}: appears twice in this change`)
      touched.set(ref, kind)
      if (unit !== null) texts.set(ref, unit)
    }
    const report = (found: Finding[]) => {
      for (const [level, msg] of found) (level === 'ERROR' ? errs : warns).push(msg)
    }
    const baseline = (ref: string, a: AC, kind = 'ADDED') => {
      if (a.baseline === null) return
      if (kind !== 'ADDED') errs.push(`${where} ${ref}: ${kind} criteria cannot be Baseline (only a new criterion records existing behavior)`)
      else if (!a.baseline || PLACEHOLDER_RE.test(a.baseline)) errs.push(`${where} ${ref}: Baseline needs '- **Baseline**: <where the code does it now>'`)
    }
    const gww = (a: AC) => ['Given', 'When', 'Then'].filter(w => !a.has(w))
    if (d.kind === 'modify') {
      if (cur === undefined) {
        errs.push(`${where}: CapabilityDelta but ${this.rel(d.target)} does not exist (write the full Capability)`)
        return
      }
      if (cur.status === 'deprecated') {
        errs.push(`${where}: ${d.cid} is deprecated`)
        return
      }
      for (const name of d.unknown) {
        errs.push(`${where}: unknown section '## ${name}' (a CapabilityDelta has ${DELTA_SECTIONS.map(x => `## ${x}`).join(', ')}); its content would be ignored`)
      }
      for (const h of d.stray) {
        errs.push(`${where}: '### ${partition(h, ': ')[2]}' under ## ${partition(h, ':')[0]} is not a criterion ('### AC-NN: <name>'); sync would drop it`)
      }
      const acs = new Map(cur.acs().map(a => [a.id, a]))
      for (const a of d.added) {
        if (acs.has(a.id)) {
          errs.push(`${where} ${d.cid}#${a.id}: ADDED but the id exists in ${this.rel(cur.path)} (ids are never reused; next free ${nextAc(cur.acs())})`)
        }
        const missing = gww(a)
        if (missing.length) errs.push(`${where} ${d.cid}#${a.id}: no ${missing.map(w => `**${w}**`).join('/')} line`)
        baseline(`${d.cid}#${a.id}`, a)
        touch(`${d.cid}#${a.id}`, 'ADDED', new Unit(`${d.cid}#${a.id}`, cur, a))
      }
      for (const [kind, blocks] of [['MODIFIED', d.modified], ['RETIRED', d.retired]] as [string, AC[]][]) {
        for (const a of blocks) {
          const ref = `${d.cid}#${a.id}`
          const old = acs.get(a.id)
          if (old === undefined) errs.push(`${where} ${ref}: ${kind} but not in ${this.rel(cur.path)}`)
          else if (old.retired !== null) errs.push(`${where} ${ref}: already retired`)
          else if (!a.base) errs.push(`${where} ${ref}: missing <!-- base: --> (use delta-stub)`)
          else {
            const od = await old.digest()
            if (a.base !== od) errs.push(`${where} ${ref}: CONFLICT base ${a.base} != current ${od} (living spec changed since this delta was written)`)
          }
          if (kind === 'MODIFIED') {
            const missing = gww(a)
            if (missing.length) errs.push(`${where} ${ref}: no ${missing.map(w => `**${w}**`).join('/')} line`)
          } else if (!a.retired || PLACEHOLDER_RE.test(a.retired)) errs.push(`${where} ${ref}: RETIRED needs '- **Retired**: <reason>'`)
          baseline(ref, a, kind)
          touch(ref, kind, new Unit(ref, cur, a))
        }
      }
      const seenSections = new Set<string>()
      for (const [name, base, lines] of d.sections) {
        if (seenSections.has(name)) errs.push(`${where} ${d.cid} ${name}: appears twice under SECTIONS`)
        seenSections.add(name)
        if (!EDITABLE.includes(name)) {
          errs.push(`${where}: '### ${name}' under SECTIONS is not one of ${EDITABLE.join(', ')}`)
          continue
        }
        const now = cur.unitLines(name)
        if (now !== null && !base) errs.push(`${where} ${d.cid} ${name}: missing <!-- base: --> (use delta-stub --section)`)
        else if (now !== null) {
          const nd = await digest(now)
          if (base !== nd) errs.push(`${where} ${d.cid} ${name}: CONFLICT base ${base} != current ${nd}`)
        }
        if (!trim(lines).length || lines.some(l => l.startsWith('<new ') && PLACEHOLDER_RE.test(l))) {
          errs.push(`${where} ${d.cid} ${name}: empty replacement`)
        }
      }
      if (d.deprecate) {
        if (d.added.length || d.modified.length) errs.push(`${where}: a deprecated capability takes no ADDED or MODIFIED criteria`)
        const cd = await cur.digest()
        if (d.base !== cd) errs.push(`${where}: ${d.base ? `CONFLICT base ${d.base} != current ${cd}` : 'deprecation without base (use delta-stub --deprecate)'}`)
        for (const a of cur.acs()) {
          const ref = `${d.cid}#${a.id}`
          if (a.retired === null && !touched.has(ref)) touch(ref, 'RETIRED', new Unit(ref, cur, a))
        }
      }
      if (!(d.added.length || d.modified.length || d.retired.length || d.sections.length || d.deprecate)) {
        warns.push(`${where}: CapabilityDelta changes nothing`)
      }
      return
    }
    const c = d.concept()
    report(conceptProblems(c, where, kindOf(d.cid)))
    report(await this.linkProblems(c, where, d.target, change))
    if (d.kind === 'new') {
      if (d.base) errs.push(`${where}: base given but ${this.rel(d.target)} does not exist`)
      if (c.type === 'Capability') {
        for (const a of c.acs()) {
          if (a.retired !== null) errs.push(`${where} ${d.cid}#${a.id}: a new capability has no retired criteria`)
          baseline(`${d.cid}#${a.id}`, a)
          touch(`${d.cid}#${a.id}`, 'ADDED', new Unit(`${d.cid}#${a.id}`, c, a))
        }
      } else touch(d.cid, 'ADDED', new Unit(d.cid, c))
      return
    }
    // replace: an existing invariant (a Capability is changed with a CapabilityDelta)
    if (c.type === 'Capability') {
      errs.push(`${where}: ${d.cid} exists; change it with a CapabilityDelta (\`delta-new\` writes one)`)
      return
    }
    const cd = await (cur as Concept).digest()
    if (!d.base) errs.push(`${where} ${d.cid}: replaces a living invariant without base (use delta-stub)`)
    else if (d.base !== cd) errs.push(`${where} ${d.cid}: CONFLICT base ${d.base} != current ${cd} (living spec changed since this delta was written)`)
    touch(d.cid, d.deprecate ? 'DEPRECATED' : 'MODIFIED', new Unit(d.cid, c))
  }

  // ---------------------------------------------------------------- check --
  /** Run every structural check. Returns (errors, warnings, info). */
  async collect(change: string): Promise<[string[], string[], Info]> {
    const errs: string[] = []
    const warns: string[] = []
    const fm = await this.intentFm(change)
    if (!STATUSES.includes(fm.str('status'))) errs.push(`intent.md: status '${fm.str('status')}' invalid`)
    const size = fm.str('size') || 'change'
    if (!SIZES.includes(size)) errs.push(`intent.md: size '${size}' invalid (${SIZES.join('|')})`)
    const living = await this.livingConcepts()
    const units = allUnits(living)
    const deltas = await this.loadDeltas(change, living)
    const touched = new Map<string, string>() // ref -> ADDED|MODIFIED|RETIRED|DEPRECATED
    const texts = new Map<string, Unit>() // ref -> unit as this change leaves it
    for (const d of deltas) {
      if (full(CONCEPT_ID_RE, d.cid) && !isOldFormat(d.doc)) await this.checkDelta(d, living, change, errs, warns, touched, texts)
    }
    const goneInvs = new Set([...touched].filter(([, k]) => k === 'DEPRECATED').map(([r]) => r))
    const byCid = new Map(deltas.map(d => [d.cid, d]))
    for (const [cid, c] of goneInvs.size ? living : new Map<string, Concept>()) {
      if (c.type !== 'Capability' || c.status === 'deprecated') continue
      const d = byCid.get(cid)
      const nw = d ? d.sections.find(([n]) => n === 'Invariants')?.[2] : undefined
      for (const inv of sortedStrings([...this.linkedInvariants(c, nw)].filter(x => goneInvs.has(x)))) {
        warns.push(`${cid} still lists ${inv}, deprecated by this change: replace its Invariants section`)
      }
    }
    if (!touched.size && !deltas.some(d => d.kind === 'modify' && d.sections.length) && size !== 'fix') warns.push('no spec delta in this change')
    // ADDED criteria that record behavior the code already has: tested, never implemented
    const baselined = new Set([...touched].filter(([r, k]) => {
      const u = texts.get(r)
      return k === 'ADDED' && u !== undefined && u.ac !== null && u.ac.baseline !== null
    }).map(([r]) => r))
    const sortedTouched = sortedStrings(touched.keys()).map(r => [r, touched.get(r) as string] as [string, string])
    if (size === 'fix') {
      for (const d of deltas) for (const [name] of d.kind === 'modify' ? d.sections : []) errs.push(`${d.cid} ${name}: SECTIONS in a size: fix change (re-triage as a change)`)
      for (const [r, k] of sortedTouched) {
        if (k !== 'ADDED' || kindOf(r) !== 'Capability') {
          errs.push(`${r}: ${k} ${kindOf(r).toLowerCase()} in a size: fix change (a fix only adds criteria; re-triage as a change)`)
        }
      }
      if (fm.list('adrs').some(a => typeof a === 'string')) errs.push('intent.md adrs: a fix records no decision; re-triage as a change')
    }
    if (size === 'baseline') {
      for (const d of deltas) for (const [name] of d.kind === 'modify' ? d.sections : []) errs.push(`${d.cid} ${name}: SECTIONS in a size: baseline change (it only adds Baseline criteria)`)
      for (const [r, k] of sortedTouched) {
        if (k !== 'ADDED') errs.push(`${r}: ${k} in a size: baseline change (it only records existing behavior)`)
        else if (kindOf(r) === 'Capability' && !baselined.has(r)) errs.push(`${r}: not Baseline in a size: baseline change (new behavior needs a full change)`)
      }
    }
    const rep = await this.bundleCheck(basename(change))
    errs.push(...rep.errs.map(e => `bundle: ${e}`))
    warns.push(...rep.warns.map(w => `bundle: ${w}`))
    const phase = (await this.loadState(change)).phase
    if (truthy(phase) && (typeof phase !== 'string' || !PHASES.includes(phase) || !(PHASE_STATUSES[phase] as string[]).includes(fm.str('status')))) {
      warns.push(`state.json phase '${pyStr(phase)}' does not fit status '${fm.str('status')}'`)
    }

    const refProblem = (r: string, kind: string | null = null): string | null => {
      const [cid, , ac] = partition(r, '#')
      if (kindOf(cid) === 'Capability' && !ac) return `names capability ${cid}; reference its criteria (${cid}#AC-NN)`
      if (kindOf(cid) === 'Invariant' && ac) return `${r}: invariants have no acceptance criteria`
      if (!touched.has(r) && !units.has(r)) return `references unknown ${r}`
      if (!touched.has(r) && (units.get(r) as Unit).gone) return `references ${(units.get(r) as Unit).gone} ${r}`
      const k = touched.get(r)
      if (kind === 'test' && (k === 'RETIRED' || k === 'DEPRECATED')) return `tests ${k.toLowerCase()} ${r}`
      return null
    }

    const tasks = await this.parseTasks(change)
    const ids = tasks.map(t => t.id)
    for (const t of tasks) {
      if (ids.filter(x => x === t.id).length > 1) errs.push(`tasks.md:${t.line} duplicate ${t.id}`)
      for (const b of t.blocked_by) if (!ids.includes(b)) errs.push(`tasks.md:${t.line} ${t.id} blocked-by unknown ${b}`)
      for (const r of t.refs) {
        const p = refProblem(r, t.kind)
        if (p) errs.push(`tasks.md:${t.line} ${t.id} ${p}`)
      }
      if ((t.kind === 'test' || t.kind === 'impl') && !t.refs.length) {
        errs.push(`tasks.md:${t.line} ${t.id} (${t.kind}) references no acceptance criterion or invariant`)
      }
    }
    const adrs = await this.adrFiles()
    const referencedAdrs = new Set(fm.list('adrs').filter(a => typeof a === 'string') as string[])
    for (const t of tasks) for (const a of t.adrs) referencedAdrs.add(a)
    for (const a of sortedStrings(referencedAdrs)) {
      const f = adrs.get(a)
      if (f === undefined) errs.push(`${a} referenced but no file in ${this.cfg('adr_dir')}/`)
      else if ((await this.readDoc(f)).fm.str('status') === 'deprecated') errs.push(`${a} is deprecated; reference its successor`)
    }
    const linked = new Set<string>()
    for (const d of deltas) {
      if (d.kind !== 'modify') {
        const c = d.concept()
        for (const n of LINK_SECTIONS) {
          const s = c.section(n)
          if (s) for (const l of linksIn(s.lines)) {
            const x = adrOfLink(l)
            if (x) linked.add(x)
          }
        }
      }
      for (const [name, , lines] of d.sections) {
        if (name === 'Decisions') for (const l of linksIn(lines)) {
          const x = adrOfLink(l)
          if (x) linked.add(x)
        }
      }
    }
    for (const a of sortedStrings([...linked].filter(x => !referencedAdrs.has(x)))) {
      const f = adrs.get(a)
      if (f !== undefined && (await this.readDoc(f)).fm.str('status') === 'draft') {
        warns.push(`${a} is linked from a concept but not in intent.md adrs: sync will not accept it`)
      }
    }
    const plan = join(change, 'plan.md')
    if (await this.exists(plan)) {
      const ptxt = stripComments(await this.read(plan))
      for (const r of refsIn(ptxt)) {
        const p = refProblem(r)
        if (p && !p.startsWith('names capability')) errs.push(`plan.md ${p}`)
      }
      for (const a of uniqSorted(findAllText(ADR_RE, ptxt))) if (!adrs.has(a)) errs.push(`plan.md references unknown ${a}`)
    }
    const [cErrs, cWarns, contracts] = await this.checkContracts(change, fm, r => refProblem(r))
    errs.push(...cErrs)
    warns.push(...cWarns)

    for (const [r, kind] of sortedTouched) {
      if (kind === 'RETIRED' || kind === 'DEPRECATED') continue
      const kinds = new Set(tasks.filter(t => t.refs.includes(r)).map(t => t.kind))
      if (tasks.length && !kinds.has('test')) errs.push(`${r}: no (test) task`)
      if (tasks.length && !kinds.has('impl') && kindOf(r) === 'Capability' && !baselined.has(r)) errs.push(`${r}: no (impl) task`)
    }
    if (!tasks.length && fm.str('status') !== 'draft') errs.push('tasks.md has no tasks')
    const testIds = new Set(tasks.filter(t => t.kind === 'test').map(t => t.id))
    // Units that must be covered by acceptance tests: everything the delta adds/modifies,
    // plus existing units a test task targets (the `fix` path).
    const testRefs = new Set([...touched].filter(([, k]) => k === 'ADDED' || k === 'MODIFIED').map(([r]) => r))
    for (const t of tasks) if (t.kind === 'test') for (const r of t.refs) if (touched.has(r) || units.has(r)) testRefs.add(r)
    for (const t of tasks) {
      if (t.kind === 'impl' && size === 'baseline') errs.push(`tasks.md:${t.line} ${t.id}: a size: baseline change has no (impl) tasks`)
      else if (t.kind === 'impl' && t.refs.length && t.refs.every(r => baselined.has(r))) {
        warns.push(`${t.id}: cites only Baseline criteria (existing behavior is kept, not built)`)
      }
      if (t.kind === 'impl') {
        const needed = new Set(tasks.filter(x => x.kind === 'test' && x.refs.some(r => t.refs.includes(r))).map(x => x.id))
        if (needed.size && ![...needed].some(x => t.blocked_by.includes(x))) {
          warns.push(`${t.id}: impl not blocked-by its test task(s) ${sortedStrings(needed).join(',')}`)
        }
      }
    }
    return [errs, warns, { touched, tasks, deltas, living, units, texts, testIds, testRefs, baselined, contracts }]
  }

  async cmdCheck(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: check <change> [--tests]')
    const d = await this.changeDir(args[0] as string)
    const [errs, warns, info] = await this.collect(d)
    if (args.includes('--tests')) {
      const hits = await this.acceptanceHits(info.testRefs)
      for (const r of sortedStrings(hits.keys())) {
        if (!(hits.get(r) as string[]).length) errs.push(`${r}: no acceptance test mentions it in ${this.cfg('acceptance_dir')}/`)
      }
      const gone = new Set([...info.touched].filter(([, k]) => k === 'RETIRED' || k === 'DEPRECATED').map(([r]) => r))
      const ghits = await this.acceptanceHits(gone)
      for (const r of sortedStrings(ghits.keys())) {
        for (const f of ghits.get(r) as string[]) warns.push(`${r} ${(info.touched.get(r) as string).toLowerCase()} but still referenced in ${this.rel(f)}`)
      }
      const undone = info.tasks.filter(t => !t.done).map(t => t.id)
      if (undone.length) errs.push(`open tasks: ${undone.join(',')}`)
    }
    for (const w of warns) this.print(`WARN  ${w}`)
    for (const e of errs) this.print(`ERROR ${e}`)
    this.print(`${errs.length ? 'FAIL' : 'OK'} ${basename(d)}: ${info.touched.size} unit(s), ${info.tasks.length} tasks, ${errs.length} errors, ${warns.length} warnings`)
    this.exit(errs.length ? 1 : 0)
  }

  // -------------------------------------------------------------- context --
  /** Print the contract files that cite `refs` in full (the change's copy wins over the living
   * file), and the paths of the other ones. */
  async contractTexts(d: string, refs: Set<string>, cited: [string, string[]][], note = 'the public surface; read-only'): Promise<void> {
    const own = join(d, 'contracts')
    const mine = new Set(cited.map(([p]) => p))
    const living = (await this.contractFiles(this.CONTRACTS)).filter(p => contractKind(p) && !mine.has(p))
    const hits: [string, string][] = []
    const rest: [string, string][] = []
    for (const p of sortedStrings(new Set([...mine, ...living]))) {
      const f = mine.has(p) ? join(own, p) : join(this.CONTRACTS, p)
      const text = withoutBase(await this.readLoose(f))
      ;(refsIn(text).some(r => refs.has(r)) ? hits : rest).push([this.rel(f), text])
    }
    if (!hits.length && !rest.length) return
    this.print(`## Contract files (${note})\n`)
    for (const [path, text] of hits) this.print(`### ${path}\n\`\`\`\n${rstrip(text)}\n\`\`\`\n`)
    if (rest.length) this.print(`other contract files: ${rest.map(([p]) => p).join(', ')}\n`)
  }

  /** The contract-designer's bundle: surface, the criteria this change adds or modifies, and the
   * contract files they touch. */
  async contextContract(d: string): Promise<void> {
    const [, , info] = await this.collect(d)
    const fm = await this.intentFm(d)
    const surface = surfaceOf(fm)
    this.print(`# Contract ${basename(d)}\n\nsurface: ${surface && surface.length ? surface.join(', ') : surface !== null ? 'none' : 'unset'}`
      + `\ncontracts_dir: ${this.cfg('contracts_dir')}  contract_cmd: ${this.cfg('contract_cmd') || '-'}\n`)
    const texts = info.texts
    const refs = new Set([...info.touched].filter(([r, k]) => (k === 'ADDED' || k === 'MODIFIED') && r.includes('#') && texts.has(r)).map(([r]) => r))
    if (refs.size) this.print('## Acceptance criteria (ADDED or MODIFIED in this change)\n')
    for (const r of sortedStrings(refs)) {
      this.print(`<!-- ${info.touched.get(r)} -->\n${((texts.get(r) as Unit).ac as AC).text.replace('### ', `#### ${partition(r, '#')[0]} `)}\n`)
    }
    const caps = new Set([...refs].map(r => partition(r, '#')[0]))
    const citedRefs = new Set<string>()
    for (const p of await this.contractFiles(this.CONTRACTS)) for (const r of refsIn(await this.readLoose(join(this.CONTRACTS, p)))) citedRefs.add(r)
    const want = new Set([...refs, ...[...citedRefs].filter(r => caps.has(partition(r, '#')[0]))])
    await this.contractTexts(d, want, info.contracts, "start each from `contract-stub`; the change's copy shown when it has one")
    const retired = retiredContracts(fm)
    if (retired.size) this.print(`retired by this change: ${[...retired.keys()].join(', ')}\n`)
  }

  async cmdContext(args: string[]): Promise<void> {
    if (args.length < 2) this.die('usage: context <change> <task> [--plan] | context <change> --contract')
    const d = await this.changeDir(args[0] as string)
    if (args[1] === '--contract') {
      await this.contextContract(d)
      return
    }
    const tasks = await this.parseTasks(d)
    const t = tasks.find(x => x.id === args[1])
    if (!t) this.die(`${args[1]} not in tasks.md`)
    const [, , info] = await this.collect(d)
    const { units, texts, touched } = info
    const deltas = new Map(info.deltas.map(x => [x.cid, x]))
    this.print(`# Context ${basename(d)} ${t.id} (${t.kind})\n\n${t.raw}\n`)
    for (const b of t.blocked_by) {
      const dep = tasks.find(x => x.id === b)
      if (dep) this.print(`depends on: ${dep.raw}`)
    }
    const byCap = new Map<string, string[]>()
    const invs: string[] = []
    for (const r of t.refs) {
      if (texts.has(r) || units.has(r)) {
        if (r.includes('#')) {
          const k = partition(r, '#')[0]
          const l = byCap.get(k)
          if (l) l.push(r)
          else byCap.set(k, [r])
        } else invs.push(r)
      }
    }
    const unit = (r: string) => (texts.get(r) ?? units.get(r)) as Unit
    const where = (r: string, u: Unit) => (touched.has(r) ? `${touched.get(r)} in this change` : `unchanged, ${this.rel(u.concept.path)}`)
    if (byCap.size) this.print('\n## Acceptance criteria\n')
    for (const [cid, refs] of byCap) {
      const c = unit(refs[0] as string).concept
      this.print(`### ${cid}: ${c.title}\n`)
      const intent = sectionText(c, 'Intent', deltas.get(cid))
      if (intent) this.print(`Intent: ${intent}\n`)
      for (const r of refs) {
        const u = unit(r)
        this.print(`<!-- ${where(r, u)} -->`)
        if (info.baselined.has(r)) this.print('baseline: existing behavior, the test must pass on the current code')
        this.print(`${(u.ac as AC).text.replace('### ', '#### ')}\n`)
      }
    }
    if (invs.length) this.print('## Invariants\n')
    for (const r of invs) {
      const u = unit(r)
      this.print(`### ${r}: ${u.concept.title}`)
      this.print(`<!-- ${where(r, u)} -->\n`)
      for (const s of u.concept.secs.slice(1)) this.print(`#### ${s.name}\n${s.content.map(x => x.replace('### ', '##### ')).join('\n')}\n`)
    }
    if (t.kind === 'impl') {
      const held = new Map<string, Unit>()
      for (const [r, u] of units) if (!r.includes('#') && !u.gone) held.set(r, u)
      for (const [r, u] of texts) if (!r.includes('#')) held.set(r, u)
      for (const [r, k] of touched) if (k === 'DEPRECATED') held.delete(r)
      const rest = sortedStrings(held.keys()).filter(r => !t.refs.includes(r))
      if (rest.length) {
        this.print('## Invariants in force (do not break; `sdd context` of a task naming one prints it in full)\n')
        for (const r of rest) {
          const u = held.get(r) as Unit
          const st = sectionText(u.concept, 'Statement').split('\n')[0] as string
          this.print(`- ${r}: ${u.concept.title}${st ? ` — ${st}` : ''}`)
        }
        this.print()
      }
    }
    const adrs = await this.adrFiles()
    if (t.adrs.length) this.print('## Decisions\n')
    for (const a of t.adrs) {
      const f = adrs.get(a)
      if (f !== undefined) {
        const doc = await this.readDoc(f)
        const body = stripComments(doc.body)
        const m = /^## Decision[ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(body)
        const title = doc.fm.str('title') || h1(body) || a
        const text = strip(m ? (m[1] as string) : '') || '(Decision section is empty: report this)'
        this.print(`${a}: ${title} [${doc.fm.str('status')}]\n${text}\n`)
      }
    }
    if (t.kind === 'impl' && (await this.exists(this.ACCEPT))) {
      const hits = await this.acceptanceHits(new Set(t.refs))
      const files = sortedStrings(new Set([...hits.values()].flat().map(f => this.rel(f))))
      if (files.length) {
        this.print('## Frozen acceptance tests (read-only, make them pass)\n')
        this.print(`${files.join('\n')}\n`)
      }
    }
    if (t.kind === 'test' || t.kind === 'impl') await this.contractTexts(d, new Set(t.refs), info.contracts)
    const planFile = join(d, 'plan.md')
    const plan = (await this.exists(planFile)) ? stripComments((await this.readDoc(planFile)).body) : ''
    if (args.includes('--plan') && plan) {
      this.print('## Plan\n')
      this.print(plan)
    } else if (t.kind === 'test' && plan) {
      const m = /^## Contracts\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(plan)
      if (m && strip(m[1] as string)) {
        this.print('## Contracts (from plan.md; the only plan section you get)\n')
        this.print(`${strip(m[1] as string)}\n`)
      }
    }
  }

  // --------------------------------------------------------------- freeze --
  /** Every file of the acceptance dir, helpers and fixtures included (git's view when there is
   * one, so ignored files stay out), without caches the test runs write. */
  async acceptanceFiles(): Promise<string[]> {
    const [code, out] = await this.git(['-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard', '--', this.cfg('acceptance_dir')])
    let paths: string[]
    if (code === 0) paths = splitlines(out)
    else paths = (await this.isDir(this.ACCEPT)) ? (await this.rglobFiles(this.ACCEPT)).map(f => this.rel(f)) : []
    const keep = new Set<string>()
    for (const x of paths) {
      if (!(await this.isFile(join(this.ROOT, x)))) continue
      if (RUN_OUTPUT_SUFFIXES.some(s => x.endsWith(s))) continue
      if (RUN_OUTPUT_NAMES.test(basename(x))) continue
      if (parts(x).some(p => p.startsWith('.') || CACHE_PARTS.has(p))) continue
      keep.add(x)
    }
    return sortedStrings(keep)
  }

  async sha(path: string): Promise<string> {
    return sha256Hex(await this.host.readBytes(path))
  }

  /** The git blob id of `path` as it is at `ref`, null when it is not there (or without git). */
  async blobAt(ref: string, path: string): Promise<string | null> {
    try {
      const p = await this.host.run(['git', 'rev-parse', '--verify', '-q', `${ref}:${path}`], { cwd: this.ROOT, timeoutMs: 60_000 })
      return p.exitCode === 0 ? strip(p.stdout) : null
    } catch {
      return null
    }
  }

  /** The git blob id of the working-tree file `path`, as `git show` would give its bytes. */
  async blobOfFile(path: string): Promise<string | null> {
    try {
      const p = await this.host.run(['git', 'hash-object', '--no-filters', '--', path], { cwd: this.ROOT, timeoutMs: 60_000 })
      return p.exitCode === 0 ? strip(p.stdout) : null
    } catch {
      return null
    }
  }

  /** Hashes of the whole acceptance dir, once some test there cites this change's units. */
  async frozenSet(info: Info): Promise<Record<string, string>> {
    const hits = await this.acceptanceHits(info.testRefs)
    if (![...hits.values()].some(v => v.length)) return {}
    const out: Record<string, string> = {}
    for (const x of await this.acceptanceFiles()) out[x] = await this.sha(join(this.ROOT, x))
    return out
  }

  /** The commit the change branched from (merge-base with origin/<base>), null without git. */
  async baseCommit(d: string): Promise<string | null> {
    const [code, out] = await this.git(['merge-base', 'HEAD', `origin/${await this.baseOf(await this.loadState(d))}`])
    return code === 0 && out ? (out.split(/\s+/)[0] as string) : null
  }

  /** Files changed since `commit`, committed or not, outside the workflow's own folders. */
  async codeChanges(commit: string): Promise<string[]> {
    // the working tree against the commit (tracked files), plus untracked ones
    const [, diff] = await this.git(['-c', 'core.quotePath=false', 'diff', '--name-only', commit])
    const [, nw] = await this.git(['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard'])
    const own = [...['changes_dir', 'acceptance_dir', 'specs_dir', 'adr_dir', 'contracts_dir'].map(k => `${strip(this.cfg(k), '/')}/`), '.claude/']
    return uniqSorted([...splitlines(diff), ...splitlines(nw)]
      .filter(x => x && x !== '.gitignore' && x !== '.gitattributes' && !own.some(o => x.startsWith(o))))
  }

  /** Record the commit Baseline tests pass on; refuse new ones once production code changed. */
  async freezeBaseline(d: string, afterCode: boolean, info: Info, commit: string | null): Promise<void> {
    const hits = await this.acceptanceHits(info.baselined)
    const fileSet = sortedPaths(new Set([...hits.values()].flat()))
    const files: Record<string, string> = {}
    for (const f of fileSet) files[this.rel(f)] = await this.sha(f)
    const others = new Set([...info.testRefs].filter(r => !info.baselined.has(r)))
    for (const f of Object.keys(files)) {
      const mixed = refsIn(await this.readLoose(join(this.ROOT, f))).filter(r => others.has(r))
      if (mixed.length) this.print(`WARN  ${f} also tests ${mixed.join(', ')}: the base run runs whole files, keep Baseline tests in files of their own`)
    }
    const st = await this.loadState(d)
    const old = isMap(st.baseline) ? st.baseline : {}
    const oldFiles = isMap(old.files) ? old.files : {}
    if (!Object.keys(files).length || Object.entries(files).every(([k, v]) => oldFiles[k] === v)) return
    if (commit === null) {
      this.print('WARN  no git base: Baseline commit not recorded (the verifier cannot re-run them on the base)')
      return
    }
    const changed = await this.codeChanges(commit)
    if (changed.length && !afterCode) {
      this.die(`Baseline tests must be frozen before production code changes: ${changed.slice(0, 5).join(', ')}`
        + (changed.length > 5 ? ` (+${changed.length - 5})` : '')
        + " (the lead may pass --after-code when reopening; the verifier's base run is then the proof)", 1)
    }
    if (changed.length) this.print(`WARN  production code already changed: Baseline tests are proven only by the run on ${commit.slice(0, 8)}`)
    st.baseline = { commit, files }
    await this.saveState(d, st)
    this.print(`baseline: ${Object.keys(files).length} test file(s) recorded at ${commit.slice(0, 8)}`)
  }

  async cmdFreeze(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: freeze <change> [--after-code]')
    const d = await this.changeDir(args[0] as string)
    const [, , info] = await this.collect(d)
    const snap = await this.frozenSet(info)
    if (!Object.keys(snap).length) this.die("no acceptance test references this change's criteria or invariants; nothing to freeze", 1)
    const commit = await this.baseCommit(d)
    await this.freezeBaseline(d, args.includes('--after-code'), info, commit)
    // v2: the whole acceptance dir, and the base commit, so verify-frozen can tell a test the
    // base merged in from one changed in this branch
    await this.write(join(d, 'frozen.json'), `${pyJson({ version: 2, base: commit, files: snap }, 2)}\n`)
    this.print(`froze ${Object.keys(snap).length} file(s) -> ${this.rel(join(d, 'frozen.json'))}`)
  }

  /** A detached worktree at the recorded base commit with the change's acceptance tests in it,
   * where the verifier runs the Baseline tests. sdd never runs them itself. */
  async cmdBaselineTree(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: baseline-tree <change> [--remove] [--link PATH ...]')
    const d = await this.changeDir(args[0] as string)
    const wt = join(this.ROOT, this.cfg('worktree_dir'), `sdd-${basename(d)}-baseline`)
    if (args.includes('--remove')) {
      const [code, out] = await this.git(['worktree', 'remove', '--force', wt])
      if (code && (await this.exists(wt))) this.die(`cannot remove ${wt}: ${out}`, 1)
      this.print(`removed ${wt}`)
      return
    }
    const extra = args.slice(0, -1).flatMap((a, i) => (a === '--link' ? [args[i + 1] as string] : []))
    for (const name of extra) {
      if (name.startsWith('/') || parts(name).includes('..') || !(await this.exists(join(this.ROOT, name)))) {
        this.die(`--link ${name}: give an existing path inside the repo`)
      }
    }
    const st = await this.loadState(d)
    const rec = isMap(st.baseline) ? st.baseline : {}
    if (!truthy(rec.commit)) this.die("no Baseline record in state.json: freeze the change's Baseline tests first", 1)
    if (await this.exists(wt)) await this.git(['worktree', 'remove', '--force', wt])
    const [code, out] = await this.git(['worktree', 'add', '--detach', wt, pyStr(rec.commit)])
    if (code) this.die(`git worktree add failed: ${out}`, 1)
    if (await this.isDir(this.ACCEPT)) await this.host.copyTree(this.ACCEPT, join(wt, this.cfg('acceptance_dir')))
    // installed dependencies are untracked: link them from the change's tree (the verifier
    // writes nothing itself)
    const linked: string[] = []
    for (const name of [...DEP_DIRS, ...extra]) {
      const src = join(this.ROOT, name)
      const dst = join(wt, name)
      if ((await this.exists(src)) && !(await this.exists(dst))) {
        await this.host.mkdir(dirname(dst))
        await this.host.symlink(normPath(src), dst)
        linked.push(name)
      }
    }
    const files = sortedStrings(Object.keys(isMap(rec.files) ? rec.files : {}))
    this.print(`worktree ${wt}\ncommit ${pyStr(rec.commit)}\nfiles ${files.join(' ')}`)
    if (linked.length) this.print(`linked ${linked.join(' ')}`)
    this.print(`run: ${this.cfg('acceptance_cmd').split('{files}').join(files.join(' '))}   (cwd ${wt})`)
    this.print(`note: other untracked dependencies are not there: rerun with --link <path>. Then: baseline-tree ${basename(d)} --remove`)
  }

  async cmdVerifyFrozen(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: verify-frozen <change>')
    const d = await this.changeDir(args[0] as string)
    const f = join(d, 'frozen.json')
    if (!(await this.exists(f))) this.die('no frozen.json; run freeze after the acceptance tests are written', 1)
    const raw = JSON.parse(await this.read(f)) as Record<string, unknown>
    const v2 = raw.version === 2
    const snap = (v2 ? (isMap(raw.files) ? raw.files : {}) : raw) as Record<string, unknown>
    const then = v2 ? (typeof raw.base === 'string' ? raw.base : null) : null
    const base = await this.baseOf(await this.loadState(d))

    // without both commits (no git, a shallow clone) nothing can come from the base: strict
    let refsOk = then !== null
    if (refsOk) {
      for (const r of [then as string, `origin/${base}`]) {
        if ((await this.git(['rev-parse', '--verify', '-q', `${r}^{commit}`]))[0] !== 0) refsOk = false
      }
    }
    /** The base changed `path` after freeze (a merge brought it in), and it is as the base has it:
     * not tampering. Reverting a test to its pre-freeze content stays an error. */
    const fromBase = async (path: string, exists: boolean): Promise<boolean> => {
      if (!refsOk) return false
      const onBase = await this.blobAt(`origin/${base}`, path)
      const now = exists ? await this.blobOfFile(path) : null
      return onBase === now && onBase !== (await this.blobAt(then as string, path))
    }
    let bad = 0
    const current = v2 ? new Set(await this.acceptanceFiles()) : new Set<string>()
    for (const relPath of sortedStrings(new Set([...Object.keys(snap), ...current]))) {
      const p = join(this.ROOT, relPath)
      const isF = await this.isFile(p)
      const now = isF ? await this.sha(p) : null
      if (now === (relPath in snap ? snap[relPath] : null)) continue
      const what = now === null ? 'deleted' : relPath in snap ? 'modified' : 'added'
      if (await fromBase(relPath, isF)) {
        this.print(`WARN  ${relPath} ${what} by origin/${base} after freeze (accepted)`)
        continue
      }
      this.print(`ERROR ${relPath} ${what} after freeze`)
      bad++
    }
    this.print(`${bad ? 'FAIL' : 'OK'} ${Object.keys(snap).length} frozen file(s), ${bad} tampered`)
    this.exit(bad ? 1 : 0)
  }

  // ----------------------------------------------------------------- sync --
  async cmdSync(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: sync <change> [--dry-run] [--force]')
    const d = await this.changeDir(args[0] as string)
    const dry = args.includes('--dry-run')
    const force = args.includes('--force')
    const doc = await this.readDoc(join(d, 'intent.md'))
    if (doc.fm.str('status') !== 'verified' && !force) this.die(`status is ${doc.fm.str('status')}; sync requires verified (or --force)`, 1)
    const st = await this.loadState(d)
    if (truthy(st.branch)) {
      // base hashes are only worth checking against the living spec as it is on the base now
      await this.requireBranch(st, basename(d))
      const base = await this.baseOf(st)
      if (await this.baseMoved(base, !dry)) {
        if (dry) this.print(`WARN origin/${base} has commits this branch lacks: sync merges it first, then checks the delta again`)
        else await this.bringInBase(this.ROOT, base, 'the living specs are current', 'then `checkpoint` and run `sync` again')
      }
    }
    const fm = doc.fm
    const [errs, , info] = await this.collect(d)
    errs.push(...(await this.bundleCheck('specs')).errs.map(e => `specs bundle: ${e}`))
    if (errs.length) {
      for (const e of errs) this.print(`ERROR ${e}`)
      this.die('fix errors before sync (a specs bundle error: `bundle specs --fix`)', 1)
    }
    const adrList = fm.list('adrs').filter(a => typeof a === 'string') as string[]
    const adrErrs: string[] = []
    for (const a of adrList) adrErrs.push(...(await this.acceptAdr(a, true)))
    if (adrErrs.length) {
      for (const e of adrErrs) this.print(`ERROR ${e}`)
      this.die('ADR problems', 1)
    }
    const results: [Concept, string[]][] = []
    for (const x of info.deltas) results.push(await this.applyDelta(x, info.living))
    const log = results.flatMap(([, lines]) => lines)
    const own = join(d, 'contracts')
    const retired = retiredContracts(fm)
    for (const p of await this.contractFiles(own)) log.push(`CONTRACT ${(await this.exists(join(this.CONTRACTS, p))) ? 'REPLACE' : 'ADD    '} ${p}`)
    for (const p of sortedStrings(retired.keys())) log.push(`CONTRACT RETIRE  ${p}`)
    for (const line of log) this.print(line)
    if (dry) {
      this.print(`DRY-RUN ok, ${log.length} change(s), ADRs to accept: ${adrList.join(',') || '-'}`)
      return
    }
    for (const [c] of results) await this.write(c.path, c.render())
    for (const p of await this.contractFiles(own)) await this.write(join(this.CONTRACTS, p), withoutBase(await this.read(join(own, p))))
    for (const p of retired.keys()) await this.host.remove(join(this.CONTRACTS, p))
    await this.writeIndexes(this.SPECS)
    const summary = log.map(l => strip(l).split(/\s+/).join(' ')).join('; ') || 'no spec change'
    await this.appendLog(this.SPECS, `* **Update**: ${basename(d)}: ${summary}`)
    for (const a of adrList) await this.acceptAdr(a)
    const today = this.today()
    fm.set('status', 'archived')
    fm.set('archived', today)
    await this.writeDoc(join(d, 'intent.md'), fm, doc.body)
    await this.writeIndexes(d)
    const dest = join(this.CHANGES, 'archive', `${today}-${basename(d)}`)
    await this.host.mkdir(dirname(dest))
    await this.host.rename(d, dest)
    this.print(`synced ${log.length} change(s); ADRs accepted: ${adrList.join(',') || '-'}; archived -> ${this.rel(dest)}`)
  }

  // ------------------------------------------------- branch / PR / resume --
  /** Run a command, (exit code, stdout+stderr). 127 when the program is missing. */
  async sh(cmd: string[], cwd?: string): Promise<[number, string]> {
    try {
      const p = await this.host.run(cmd, { cwd: cwd ?? this.ROOT, timeoutMs: 120_000 })
      return [p.exitCode, strip(p.stdout + p.stderr)]
    } catch (e) {
      return [127, e instanceof Error ? e.message : String(e)]
    }
  }

  git(args: string[], cwd?: string): Promise<[number, string]> {
    return this.sh(['git', ...args], cwd)
  }

  async gitOk(args: string[], cwd?: string): Promise<string> {
    const [code, out] = await this.git(args, cwd)
    if (code !== 0) this.die(`git ${args.slice(0, 2).join(' ')} failed: ${out ? splitlines(out).pop() : code}`, 1)
    return out
  }

  async baseBranch(override?: string | null): Promise<string> {
    if (override || this.cfg('base_branch') && truthy(this.CFG.base_branch)) return override || this.cfg('base_branch')
    const [code, out] = await this.git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
    return code === 0 && out ? removePrefix(out, 'origin/') : 'main'
  }

  async push(wt: string): Promise<void> {
    const [code, out] = await this.git(['push', '-u', 'origin', 'HEAD'], wt)
    if (code !== 0) this.die(`push failed: ${out ? splitlines(out).pop() : code}`, 1)
  }

  /** Stage everything, commit if something is staged. True when a commit was made. New files
   * are listed; one that looks like a secret is unstaged and the commit refused. */
  async commitAll(wt: string, msg: string): Promise<boolean> {
    await this.gitOk(['add', '-A'], wt)
    if ((await this.git(['diff', '--cached', '--quiet'], wt))[0] === 0) return false
    const [, added] = await this.git(['-c', 'core.quotePath=false', 'diff', '--cached', '--name-only', '--diff-filter=A'], wt)
    const addedFiles = splitlines(added).filter(f => f)
    const secrets = addedFiles.filter(f => full(SECRET_NAME_RE, rpartitionTail(f, '/')) && !full(SECRET_SAFE_RE, rpartitionTail(f, '/')))
    if (secrets.length) {
      await this.git(['reset', '-q', '--', ...secrets], wt)
      this.die(`refusing to commit and push files that look like secrets: ${secrets.join(', ')}. Add them to .gitignore or delete them, then retry`, 1)
    }
    if (addedFiles.length) {
      this.print(`added ${addedFiles.length} new file(s): ${addedFiles.slice(0, 10).join(', ')}${addedFiles.length > 10 ? ` (+${addedFiles.length - 10})` : ''}`)
    }
    await this.gitOk(['commit', '-m', msg], wt)
    return true
  }

  parseRequires(raw: string[], name: string): string[] {
    const out: string[] = []
    for (const dep of raw.flatMap(r => r.split(',')).filter(x => x)) {
      if (!full(CHANGE_ID_RE, dep)) this.die(`required change '${dep}' is not a kebab-case id`)
      if (dep === name) this.die(`${name} cannot require itself`)
      if (!out.includes(dep)) out.push(dep)
    }
    return out
  }

  /** Path of dep's archive directory in `ref` (a git ref), else null. */
  async archivedIn(ref: string, dep: string): Promise<string | null> {
    const [code, out] = await this.git(['ls-tree', '--name-only', ref, `${this.cfg('changes_dir')}/archive/`])
    for (const line of code === 0 ? splitlines(out) : []) if (isArchiveOf(rpartitionTail(line, '/'), dep)) return line
    return null
  }

  async baseOf(st: ChangeState): Promise<string> {
    return truthy(st.base) ? pyStr(st.base) : this.baseBranch()
  }

  async stateAt(ref: string, path: string): Promise<ChangeState | null> {
    const [code, out] = await this.git(['show', `${ref}:${path}`])
    try {
      const v = code === 0 ? JSON.parse(out) : null
      return v
    } catch {
      return null
    }
  }

  /** State of every required change, transitively, deepest first. `ok`: merged into the
   * base and in wt's branch; `missing`: merged into the base, not yet in the branch; `ready`:
   * finished (`finish` ran), its PR not merged; `open`: still being worked on, even if already
   * synced; `unknown`: no branch found. */
  async depStates(name: string, requires: string[], base: string, wt: string): Promise<DepRow[]> {
    const prefix = this.cfg('branch_prefix')
    const batch = requires.map(d => `${prefix}${d}`)
    let fetched: Set<string>
    if ((await this.git(['fetch', 'origin', base, ...batch]))[0] === 0) fetched = new Set(batch)
    else {
      // a missing branch fails the whole fetch: base alone, the others one by one
      await this.gitOk(['fetch', 'origin', base])
      fetched = new Set()
    }
    const out: DepRow[] = []
    const seen = new Set<string>()
    const walk = async (deps: string[], chain: string[]): Promise<void> => {
      for (const dep of deps) {
        if (chain.includes(dep)) this.die(`cycle ${[...chain, dep].join(' -> ')}`, 1)
        if (seen.has(dep)) continue
        seen.add(dep)
        const row: DepRow = { dep, state: 'unknown', detail: `no branch ${prefix}${dep}`, pr: null }
        if (await this.archivedIn(`origin/${base}`, dep)) {
          const archDir = join(wt, this.cfg('changes_dir'), 'archive')
          const inWt = (await this.isDir(archDir)) && (await this.children(archDir)).some(p => isArchiveOf(basename(p.path), dep))
          row.state = inWt ? 'ok' : 'missing'
          row.detail = inWt ? 'merged' : `merged into ${base}, not in this branch`
        } else {
          const branch = `${prefix}${dep}`
          let nxt: string[] = []
          if (fetched.has(branch) || (await this.git(['fetch', 'origin', branch]))[0] === 0) {
            const ref = `origin/${branch}`
            const arch = await this.archivedIn(ref, dep)
            const st0 = arch ? await this.stateAt(ref, `${arch}/state.json`) : await this.stateAt(ref, `${this.cfg('changes_dir')}/${dep}/state.json`)
            const st = isMap(st0) ? st0 : {}
            const pr = truthy(st.pr) ? ` pr #${pyStr(st.pr)}` : ''
            row.pr = (st.pr ?? null) as number | null
            if (arch && st.phase === 'done') {
              row.state = 'ready'
              row.detail = `finished${pr}, awaits merge into ${base}`
            } else {
              row.state = 'open'
              row.detail = `phase ${truthy(st.phase) ? pyStr(st.phase) : '?'}${pr}${arch ? ' (synced, `finish` not run)' : ''}`
            }
            nxt = (Array.isArray(st.requires) ? st.requires : []) as string[]
          }
          await walk(nxt, [...chain, dep])
        }
        out.push(row)
      }
    }
    await walk(requires, [name])
    return out
  }

  /** Fetch origin/<base> (not for a dry run: it stays read-only and judges the ref as it is); true
   * when it has commits HEAD lacks. A failed fetch warns and judges the ref as it is. */
  async baseMoved(base: string, fetch = true): Promise<boolean> {
    if (fetch && (await this.git(['fetch', 'origin', base]))[0] !== 0) this.print(`WARN  could not fetch origin/${base}: judging the base as last fetched`)
    return (await this.git(['merge-base', '--is-ancestor', `origin/${base}`, 'HEAD']))[0] === 1
  }

  async bringInBase(wt: string, base: string, why = 'required changes arrived', then = 'then run `checkpoint` again'): Promise<void> {
    if ((await this.git(['status', '--porcelain'], wt))[1]) this.die(`uncommitted changes in ${wt}: commit or stash them (or \`checkpoint\`), then retry`, 1)
    const [code, out] = await this.git(['merge', '--no-edit', `origin/${base}`], wt)
    if (code !== 0) {
      const files = (await this.git(['diff', '--name-only', '--diff-filter=U'], wt))[1].split('\n').join(' ')
      await this.git(['merge', '--abort'], wt)
      const lines = splitlines(out)
      this.die(`merging origin/${base} into the change branch failed (${files || (lines.length ? lines : ['no output']).pop()}): merge it by hand in ${wt}, ${then}`, 1)
    }
    await this.push(wt)
    this.print(`merged origin/${base} into the branch (${why})`)
  }

  /** Numbers of the generated change ids already in use: changes and archives in this checkout
   * and on origin/<base>, and sdd branches here and on origin (changes started elsewhere). */
  async takenNumbers(base: string): Promise<Set<number>> {
    let names: string[] = []
    for (const d of [this.CHANGES, join(this.CHANGES, 'archive')]) {
      if (await this.isDir(d)) names.push(...(await this.children(d)).map(c => basename(c.path)))
      const [code, out] = await this.git(['ls-tree', '--name-only', `origin/${base}`, `${this.rel(d)}/`])
      if (code === 0) names.push(...splitlines(out).map(l => rpartitionTail(l, '/')))
    }
    const prefix = this.cfg('branch_prefix')
    const heads = splitlines(await this.gitOk(['ls-remote', '--heads', 'origin']))
    heads.push(...splitlines((await this.git(['for-each-ref', '--format=%(refname)', 'refs/heads/']))[1]))
    for (const h of heads) if (h.includes(`refs/heads/${prefix}`)) names.push(removePrefix(rpartitionTail(h, 'refs/heads/'), prefix))
    names = names.map(n => n.replace(/^\d{4}-\d{2}-\d{2}-/, '')) // archive/<YYYY-MM-DD>-<id>
    const out = new Set<number>()
    for (const n of names) {
      const m = full(GENERATED_ID_RE, n)
      if (m) out.add(parseInt(m[1] as string, 10))
    }
    return out
  }

  /** <NNNN>-<YYMMDD>-<slug>: the next free number, today's date, the slug. */
  async newChangeId(slug: string, base: string): Promise<string> {
    const n = Math.max(0, ...(await this.takenNumbers(base))) + 1
    const d = this.host.now()
    return `${String(n).padStart(4, '0')}-${pad2(d.getFullYear() % 100)}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${slug}`
  }

  /** `in_place`: changes are checked out in this checkout, not in a worktree per change. For
   * sessions that cannot switch their cwd (headless, CI, evals): no EnterWorktree. */
  inPlace(): boolean {
    return this.CFG.in_place === true
  }

  /** In place, a checkout carries uncommitted and untracked files to the other branch, and
   * commitAll would commit them into the change: refuse instead. */
  async requireClean(what: string): Promise<void> {
    const dirty = await this.gitOk(['status', '--porcelain'])
    if (dirty) this.die(`in_place: commit or stash these first, ${what} switches this checkout's branch:\n${dirty}`, 1)
  }

  enterLine(wt: string): string {
    return this.inPlace() ? 'next: continue in this checkout (in_place)' : `next: EnterWorktree path=${wt}`
  }

  /** Another engine run in `cwd`, as a subprocess of sdd.py ran: its own root and config. */
  async sub(args: string[], cwd: string): Promise<[number, string]> {
    const host = Object.create(this.host, { cwd: { value: cwd, enumerable: true } }) as Host
    const r = await runEngine(host, args)
    return [r.code, strip(r.stdout)]
  }

  async cmdStart(args: string[]): Promise<void> {
    if (!args.length || (args[0] as string).startsWith('-')) this.die('usage: start <slug> --title T [--pr-title P] [--base B] [--requires a,b]')
    const slug = args[0] as string
    if (!full(SLUG_RE, slug) || full(GENERATED_ID_RE, slug)) {
      this.die(`'${slug}' is not a slug: kebab-case, 1-49 chars, without the \`NNNN-YYMMDD-\` prefix (start generates the change id)`)
    }
    const requires = this.parseRequires([this.opt(args, '--requires') || ''], '')
    const title = this.opt(args, '--title') || slug
    const prTitle = this.opt(args, '--pr-title') || title
    const base = await this.baseBranch(this.opt(args, '--base'))
    await this.gitOk(['fetch', 'origin', base]) // the base's changes and archives count for the number
    const name = await this.newChangeId(slug, base)
    const depRows = requires.length ? await this.depStates(name, requires, base, this.ROOT) : [] // dies on a cycle, before any side effect
    const branch = this.cfg('branch_prefix') + name
    const wt = this.inPlace() ? this.ROOT : join(this.ROOT, this.cfg('worktree_dir'), `sdd-${name}`)
    if ((wt !== this.ROOT && (await this.exists(wt))) || (await this.git(['rev-parse', '--verify', '-q', `refs/heads/${branch}`]))[0] === 0) {
      this.die(`${branch}${this.inPlace() ? '' : ` or ${this.rel(wt)}`} already exists; use \`resume ${name}\``, 1)
    }
    if ((await this.git(['cat-file', '-e', `origin/${base}:.claude/sdd.json`]))[0] !== 0) {
      this.die(`commit and push .claude/sdd.json (and .gitignore) to ${base} first: the change branch starts from origin/${base}`, 1)
    }
    const attrs = splitlines((await this.git(['show', `origin/${base}:.gitattributes`]))[1])
    if (this.unionLines().some(l => !attrs.includes(l))) {
      this.print(`WARN .gitattributes on ${base} lacks merge=union for the spec logs: run \`sdd init\` there and commit it, or concurrent changes conflict on log.md`)
    }
    let prev = ''
    if (this.inPlace()) {
      await this.requireClean('start')
      prev = await this.gitOk(['rev-parse', '--abbrev-ref', 'HEAD'])
      await this.gitOk(['checkout', '-q', '-b', branch, `origin/${base}`])
    } else await this.gitOk(['worktree', 'add', wt, '-b', branch, `origin/${base}`])
    const d = join(wt, this.cfg('changes_dir'), name)
    try {
      const [code, out] = await this.sub(['new', name, '--title', title], wt)
      if (code !== 0) this.die(out, 1)
      await this.saveState(d, { phase: 'spec', branch, base, pr: null, pr_url: null, requires })
      await this.commitAll(wt, `chore(sdd): start ${name}`)
      await this.push(wt)
    } catch (e) {
      if (e instanceof Exit) {
        // nothing is published yet: drop the half-made worktree and branch so a retry is clean
        if (this.inPlace()) {
          await this.git(['checkout', '-q', '-f', prev])
          await this.host.remove(join(this.ROOT, this.cfg('changes_dir'), name))
        } else await this.git(['worktree', 'remove', '--force', wt])
        await this.git(['branch', '-D', branch])
      }
      throw e
    }
    const body = `Spec-driven change \`${name}\`: ${title}\n\nDraft until \`sdd finish\`. `
      + `Phase and PR are tracked in \`${this.cfg('changes_dir')}/${name}/state.json\`; `
      + `continue with \`/sdd:change resume ${name}\`.`
    const [code, out] = await this.sh(['gh', 'pr', 'create', '--draft', '--base', base, '--head', branch, '--title', prTitle, '--body', body], wt)
    const [num, url] = code === 0 ? prFrom(out) : [null, '']
    if (num) {
      const st = await this.loadState(d)
      st.pr = num
      st.pr_url = url
      await this.saveState(d, st)
      await this.commitAll(wt, `chore(sdd): record PR #${num}`)
      await this.push(wt)
    }
    this.print(`id ${name}`)
    this.print(`worktree ${wt}${this.inPlace() ? ' (in_place)' : ''}`)
    this.print(`branch ${branch} (base ${base})`)
    if (num) this.print(`pr ${num} ${url}`)
    else {
      const lines = splitlines(out)
      this.print(`PR missing (${(lines.length ? lines : ['gh failed']).pop()?.slice(0, 120)}): create a draft PR for ${branch}, then run \`set-pr ${name} <number>\``)
    }
    if (blocked(depRows)) {
      // `missing`/`ok` don't matter: the branch was just cut from origin/<base>
      for (const line of depLines(depRows.filter(r => ['open', 'ready', 'unknown'].includes(r.state)))) this.print(`WARN requires ${line}`)
      this.print('WARN spec work may go on; plan and later phases wait until they are merged')
    }
    this.print(this.enterLine(wt))
  }

  async requireBranch(st: ChangeState, name: string): Promise<void> {
    const cur = await this.gitOk(['rev-parse', '--abbrev-ref', 'HEAD'])
    if (cur !== st.branch) this.die(`on branch ${cur}, expected ${pyStr(st.branch)}: enter the change's worktree (\`resume ${name}\`)`, 1)
  }

  /** The change dir and state of a started change; refuses when HEAD is not its branch. */
  async worktreeCwd(name: string): Promise<[string, ChangeState]> {
    const d = await this.changeDir(name)
    const st = await this.loadState(d)
    if (!truthy(st.branch)) this.die(`${name} has no state.json; create changes with \`start\``, 1)
    await this.requireBranch(st, name)
    return [d, st]
  }

  async cmdCheckpoint(args: string[]): Promise<void> {
    if (!args.length || (args[0] as string).startsWith('-')) this.die('usage: checkpoint <change> [--status S] [--phase P] [-m MSG]')
    const name = args[0] as string
    const [d, st] = await this.worktreeCwd(name)
    const phase = this.opt(args, '--phase')
    const status = this.opt(args, '--status')
    if (status && !STATUSES.includes(status)) this.die(`status must be one of ${STATUSES.join('|')}`)
    if (phase) {
      if (!PHASES.includes(phase)) this.die(`phase must be one of ${PHASES.join('|')}`)
      if (truthy(st.requires) && PHASES.indexOf(phase) >= PHASES.indexOf('plan')) {
        const base = await this.baseOf(st)
        const rows = await this.depStates(name, st.requires as string[], base, this.ROOT)
        if (blocked(rows)) this.die(`required changes are not merged: ${depLines(rows).join('; ')}. Next: ${depNext(rows)}`, 1)
        if (missing(rows)) {
          await this.commitAll(this.ROOT, `chore(sdd): ${name} checkpoint before merging base`)
          await this.bringInBase(this.ROOT, base)
        }
      }
      st.phase = phase
      await this.saveState(d, st)
    }
    if (status) await this.setStatus(d, status) // after the status, phase and requires checks: a checkpoint they refuse changes nothing
    await this.writeIndexes(d)
    const msg = this.opt(args, '-m') || `chore(sdd): ${name} ${'phase' in st ? pyStr(st.phase) : 'checkpoint'}`
    const made = await this.commitAll(this.ROOT, msg)
    await this.push(this.ROOT)
    this.print(`${made ? 'committed' : 'nothing to commit'}, pushed ${pyStr(st.branch)}, phase ${pyStr(st.phase ?? null)}`)
  }

  async cmdSetPr(args: string[]): Promise<void> {
    if (args.length < 2 || !/^\d+$/.test(args[1] as string)) this.die('usage: set-pr <change> <number> [--url U]')
    const [d, st] = await this.worktreeCwd(args[0] as string)
    st.pr = parseInt(args[1] as string, 10)
    st.pr_url = this.opt(args, '--url') || (st.pr_url ?? null)
    await this.saveState(d, st)
    await this.commitAll(this.ROOT, `chore(sdd): record PR #${args[1]}`)
    await this.push(this.ROOT)
    this.print(`${args[0]}: pr ${args[1]}`)
  }

  async cmdRequires(args: string[]): Promise<void> {
    if (!args.length || (args[0] as string).startsWith('-')) this.die('usage: requires <change> [<dep>... | --clear]')
    const name = args[0] as string
    const [d, st] = await this.worktreeCwd(name)
    if (args.length === 1) {
      this.print(((st.requires ?? []) as string[]).join(',') || '-')
      return
    }
    st.requires = args.includes('--clear') ? [] : this.parseRequires(args.slice(1), name)
    const req = st.requires as string[]
    const rows = req.length ? await this.depStates(name, req, await this.baseOf(st), this.ROOT) : [] // dies on a cycle
    await this.saveState(d, st)
    await this.commitAll(this.ROOT, `chore(sdd): ${name} requires ${req.join(',') || 'nothing'}`)
    await this.push(this.ROOT)
    this.print(`${name}: requires ${req.join(',') || '-'}`)
    for (const line of depLines(rows.filter(r => ['open', 'ready', 'unknown'].includes(r.state)))) this.print(`WARN requires ${line}`)
  }

  async cmdDeps(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: deps <change>')
    const st = await this.loadState(await this.changeDir(args[0] as string))
    if (!truthy(st.requires)) {
      this.print(`OK ${args[0]}: requires nothing`)
      return
    }
    const rows = await this.depStates(args[0] as string, st.requires as string[], await this.baseOf(st), this.ROOT)
    for (const line of depLines(rows)) this.print(line)
    const stuck = blocked(rows)
    if (stuck) this.print(`next: ${depNext(rows)}`)
    else if (missing(rows)) this.print('next: `checkpoint --phase <p>` or `resume` merges the base in')
    this.exit(stuck || missing(rows) ? 1 : 0)
  }

  async worktreeOf(branch: string): Promise<string | null> {
    const [, out] = await this.git(['worktree', 'list', '--porcelain'])
    let path: string | null = null
    for (const line of splitlines(out)) {
      if (line.startsWith('worktree ')) path = line.slice(9)
      else if (line === `branch refs/heads/${branch}`) return path
    }
    return null
  }

  async cmdResume(args: string[]): Promise<void> {
    if (!args.length || (args[0] as string).startsWith('-')) this.die('usage: resume <change> [--pr N]')
    const name = args[0] as string
    this.checkChangeId(name) // it names the worktree directory
    let branch: string
    const pr = this.opt(args, '--pr')
    if (pr) {
      const [code, out] = await this.sh(['gh', 'pr', 'view', pr, '--json', 'headRefName', '-q', '.headRefName'])
      if (code !== 0 || !out) this.die(`gh pr view failed: ${out.slice(-120)}`, 1)
      branch = splitlines(out).pop() as string
    } else {
      const st0 = await this.loadState(join(this.CHANGES, name))
      branch = truthy(st0.branch) ? pyStr(st0.branch) : this.cfg('branch_prefix') + name
    }
    await this.gitOk(['fetch', 'origin', branch])
    let wt = this.inPlace() ? this.ROOT : await this.worktreeOf(branch)
    if (this.inPlace()) {
      if ((await this.gitOk(['rev-parse', '--abbrev-ref', 'HEAD'])) !== branch) {
        await this.requireClean('resume')
        if ((await this.git(['rev-parse', '--verify', '-q', `refs/heads/${branch}`]))[0] === 0) await this.gitOk(['checkout', '-q', branch])
        else await this.gitOk(['checkout', '-q', '--track', '-b', branch, `origin/${branch}`])
      }
    } else if (wt === null) {
      wt = join(this.ROOT, this.cfg('worktree_dir'), `sdd-${name}`)
      if ((await this.git(['rev-parse', '--verify', '-q', `refs/heads/${branch}`]))[0] === 0) await this.gitOk(['worktree', 'add', wt, branch])
      else await this.gitOk(['worktree', 'add', '--track', '-b', branch, wt, `origin/${branch}`])
    }
    const wtp = wt as string
    const [code, out] = await this.git(['pull', '--ff-only', 'origin', branch], wtp)
    if (code !== 0) this.die(`cannot fast-forward ${branch} in ${wtp}: ${out ? splitlines(out).pop() : code}`, 1)
    const d = join(wtp, this.cfg('changes_dir'), name)
    if (!(await this.exists(join(d, 'intent.md')))) this.die(`${branch} has no change '${name}' (${this.cfg('changes_dir')}/${name}/intent.md)`, 1)
    const st = await this.loadState(d)
    const fm = await this.intentFm(d)
    const phase = st.phase
    this.print(`worktree ${wtp}${this.inPlace() ? ' (in_place)' : ''}`)
    this.print(`branch ${branch}`)
    this.print(rstrip(`pr ${truthy(st.pr) ? pyStr(st.pr) : '-'} ${truthy(st.pr_url) ? pyStr(st.pr_url) : ''}`))
    this.print(`status ${fm.str('status') || '?'}`)
    const step = typeof phase === 'string' && phase in PHASE_STEPS ? PHASE_STEPS[phase] : 'no state.json: run `status` and derive the step'
    this.print(`phase ${truthy(phase) ? pyStr(phase) : '-'}: ${step}`)
    if (truthy(st.requires)) {
      const base = await this.baseOf(st)
      const rows = await this.depStates(name, st.requires as string[], base, wtp)
      for (const line of depLines(rows)) this.print(line)
      if (blocked(rows)) {
        this.print(`blocked: required changes are not merged into ${base}`)
        this.print(`next: ${depNext(rows)}, then \`resume ${name}\` again`)
        this.exit(1)
      }
      if (missing(rows)) await this.bringInBase(wtp, base)
    }
    this.print(this.enterLine(wtp))
  }

  async cmdFinish(args: string[]): Promise<void> {
    if (!args.length) this.die('usage: finish <change>')
    const name = args[0] as string
    this.checkChangeId(name)
    const arch = join(this.CHANGES, 'archive')
    const hits = (await this.children(arch)).map(c => c.path).filter(p => basename(p).endsWith(`-${name}`) && isArchiveOf(basename(p), name)).sort(comparePaths)
    if (!hits.length) this.die(`no archived change '${name}'; run sync first`, 1)
    const d = hits[hits.length - 1] as string
    const st = await this.loadState(d)
    if (!truthy(st.branch)) this.die(`${name} has no state.json`, 1)
    await this.requireBranch(st, name)
    st.phase = 'done'
    await this.saveState(d, st)
    const made = await this.commitAll(this.ROOT, `chore(sdd): sync ${name}`)
    const base = await this.baseOf(st)
    if (await this.baseMoved(base)) {
      // another change merged after this sync: git now shows any unit both changed
      await this.bringInBase(this.ROOT, base, 'merged after this sync',
        'see `Conflict after sync` in docs/how-to/resolve-sync-conflict.md, then run `finish` again')
    }
    await this.push(this.ROOT)
    this.print(`${made ? 'committed' : 'nothing to commit'}, pushed ${pyStr(st.branch)}`)
    if (!truthy(st.pr)) {
      this.print('no PR recorded: mark it ready by hand')
      return
    }
    const [code, out] = await this.sh(['gh', 'pr', 'ready', pyStr(st.pr)])
    this.print(code === 0 ? `pr ${pyStr(st.pr)} ready for review` : `WARN could not mark PR #${pyStr(st.pr)} ready (${out.slice(-120)}): do it by hand`)
  }

  async dispatch(cmd: string, args: string[]): Promise<void> {
    const table: Record<string, (a: string[]) => Promise<void>> = {
      init: a => this.cmdInit(a),
      config: () => this.cmdConfig(),
      new: a => this.cmdNew(a),
      status: a => this.cmdStatus(a),
      'set-status': a => this.cmdSetStatus(a),
      'delta-new': a => this.cmdDeltaNew(a),
      'delta-stub': a => this.cmdDeltaStub(a),
      'contract-stub': a => this.cmdContractStub(a),
      'contract-diff': a => this.cmdContractDiff(a),
      'contract-preview': a => this.cmdContractPreview(a),
      'adr-new': a => this.cmdAdrNew(a),
      'adr-accept': a => this.cmdAdrAccept(a),
      check: a => this.cmdCheck(a),
      context: a => this.cmdContext(a),
      freeze: a => this.cmdFreeze(a),
      'verify-frozen': a => this.cmdVerifyFrozen(a),
      'baseline-tree': a => this.cmdBaselineTree(a),
      sync: a => this.cmdSync(a),
      bundle: a => this.cmdBundle(a),
      start: a => this.cmdStart(a),
      requires: a => this.cmdRequires(a),
      deps: a => this.cmdDeps(a),
      checkpoint: a => this.cmdCheckpoint(a),
      'set-pr': a => this.cmdSetPr(a),
      resume: a => this.cmdResume(a),
      finish: a => this.cmdFinish(a),
    }
    await (table[cmd] as (a: string[]) => Promise<void>)(args)
  }
}

const PREVIEW_MAIN = 'sdd-main.tsp'

/** Insert `entry` at the top of `## section`, appending the section when it is missing. */
export function putInSection(text: string, section: string, entry: string): string {
  const lines = text.split('\n')
  const mk = masked(lines)
  for (let i = 0; i < mk.length; i++) {
    if (strip(mk[i] as string) === `## ${section}`) return [...lines.slice(0, i + 1), '', strip(entry, '\n'), '', ...lines.slice(i + 1)].join('\n')
  }
  return `${rstrip(text, '\n')}\n\n## ${section}\n\n${strip(entry)}\n`
}

export interface Info {
  touched: Map<string, string>
  tasks: Task[]
  deltas: Delta[]
  living: Map<string, Concept>
  units: Map<string, Unit>
  texts: Map<string, Unit>
  testIds: Set<string>
  testRefs: Set<string>
  baselined: Set<string>
  contracts: [string, string[]][]
}

/** A capability section as this change leaves it (a SECTIONS entry wins). */
export function sectionText(c: Concept, name: string, d?: Delta): string {
  for (const [n, , lines] of d ? d.sections : []) if (n === name) return trim(lines).join('\n')
  const s = c.section(name)
  return s ? s.content.join('\n') : ''
}

// Generated by test runs, never frozen: they change whenever the tests run.
const CACHE_PARTS = new Set(['__pycache__', 'node_modules'])
// what a test run writes next to the tests (not snapshots or fixtures: those are asserted content)
const RUN_OUTPUT_SUFFIXES = ['.pyc', '.log', '.tmp']
const RUN_OUTPUT_NAMES = /^(junit.*\.xml|coverage.*|\.coverage.*)$/
const DEP_DIRS = ['node_modules', '.venv', 'venv']

// New files that look like credentials: commitAll pushes everything, so these are refused.
const SECRET_NAME_RE = /\.env(\..+)?|.+\.(pem|key|p12|pfx)|id_(rsa|dsa|ecdsa|ed25519)(\..+)?|credentials(\.(json|ya?ml|ini|txt|csv|xml))?/
const SECRET_SAFE_RE = /.+\.(example|sample|template|pub)/
const SLUG_RE = /[a-z0-9][a-z0-9-]{0,48}/ // + `NNNN-YYMMDD-` stays within CHANGE_ID_RE
const GENERATED_ID_RE = /(\d{4,})-\d{6}-[a-z0-9][a-z0-9-]*/

export function prFrom(out: string): [number | null, string] {
  const m = /https?:\/\/\S+\/pull\/(\d+)/.exec(out)
  return m ? [parseInt(m[1] as string, 10), m[0]] : [null, '']
}

/** True for the archive directory `sync` makes for `change` (<date>-<change>). */
export function isArchiveOf(dir: string, change: string): boolean {
  return full(new RegExp(`\\d{4}-\\d{2}-\\d{2}-${escapeRe(change)}`), dir) !== null
}

export interface DepRow {
  dep: string
  state: string
  detail: string
  pr: number | null
}

export function depLines(rows: DepRow[]): string[] {
  return rows.map(r => `${r.state} ${r.dep} ${r.detail}`)
}

export function depNext(rows: DepRow[]): string {
  const row = rows.find(r => ['open', 'ready', 'unknown'].includes(r.state)) as DepRow
  if (row.state === 'ready') return `merge the PR of ${row.dep}${row.pr ? ` (#${row.pr})` : ''}`
  return row.state === 'open' ? `resume ${row.dep}` : `${row.dep} has no branch: check \`requires\``
}

export function blocked(rows: DepRow[]): boolean {
  return rows.some(r => ['open', 'ready', 'unknown'].includes(r.state))
}

export function missing(rows: DepRow[]): boolean {
  return rows.some(r => r.state === 'missing')
}

export const COMMANDS = ['init', 'config', 'new', 'status', 'set-status', 'delta-new', 'delta-stub', 'contract-stub',
  'contract-diff', 'contract-preview', 'adr-new', 'adr-accept', 'check', 'context', 'freeze', 'verify-frozen',
  'baseline-tree', 'sync', 'bundle', 'start', 'requires', 'deps', 'checkpoint', 'set-pr', 'resume', 'finish']

/** Run one sdd command: `args` is the subcommand and its arguments. Never throws for a usage or
 * workflow error: those are in the exit code and the output, as sdd.py printed them. */
export async function runEngine(host: Host, args: string[]): Promise<Outcome> {
  const eng = new Engine(host)
  const cmd = args[0]
  if (cmd === undefined || !COMMANDS.includes(cmd)) return { code: 2, stdout: `${USAGE}\n` }
  try {
    await eng.init()
    await eng.dispatch(cmd, args.slice(1))
    return { code: 0, stdout: eng.out.join('') }
  } catch (e) {
    if (e instanceof Exit) return { code: e.code, stdout: eng.out.join('') }
    throw e
  }
}
