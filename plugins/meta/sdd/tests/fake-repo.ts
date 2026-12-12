// An in-memory repository beneath the plugin: the engine's answers to `$.fs` and `git`, so a
// test drives the real in-process sdd tool against files it lays out.
type Answer = { value: unknown }
type On = (event: string, handler: (_$: unknown, e: Record<string, unknown>) => Answer | Promise<Answer>) => void

export interface FakeRepo {
  files: Map<string, string>
  /** argv of every process the mod ran. */
  ran: string[][]
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]]
    const n = (a << 16) | (b << 8) | c
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63]! : '='
    out += i + 2 < bytes.length ? B64[n & 63]! : '='
  }
  return out
}

const RUN = (stdout: string, exitCode = 0): Answer => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/** `files`: path -> text, absolute. `branch`: what `git branch --show-current` answers. */
export function fakeRepo(on: On, files: Record<string, string>, branch = 'main'): FakeRepo {
  const repo: FakeRepo = { files: new Map(Object.entries(files)), ran: [] }
  const isDir = (p: string) => [...repo.files.keys()].some(f => f.startsWith(`${p.replace(/\/$/, '')}/`))
  const enoent = (p: string) => new Error(`ENOENT: ${p}`)
  on('fs.read', (_$, e) => {
    const text = repo.files.get(String(e.path))
    if (text === undefined) throw enoent(String(e.path))
    const opts = e.options as { as?: string } | undefined
    if ((e.as ?? opts?.as) === 'bytes') return { value: { base64: toBase64(new TextEncoder().encode(text)) } }
    return { value: text }
  })
  on('fs.exists', (_$, e) => ({ value: repo.files.has(String(e.path)) || isDir(String(e.path)) }))
  on('fs.stat', (_$, e) => {
    const p = String(e.path)
    if (repo.files.has(p)) return { value: { kind: 'file', size: (repo.files.get(p) as string).length, mtimeMs: 0, isLink: false } }
    if (isDir(p)) return { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false } }
    throw enoent(p)
  })
  on('fs.list', (_$, e) => {
    const dir = String(e.path).replace(/\/$/, '')
    if (!isDir(dir)) throw enoent(dir)
    const names = new Map<string, string>()
    for (const f of repo.files.keys()) {
      if (!f.startsWith(`${dir}/`)) continue
      const rest = f.slice(dir.length + 1)
      const name = rest.split('/')[0] as string
      names.set(name, rest.includes('/') ? 'dir' : 'file')
    }
    return { value: [...names].map(([name, kind]) => ({ name, kind, size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.write', (_$, e) => {
    repo.files.set(String(e.path), String(e.text))
    return { value: undefined }
  })
  on('fs.remove', (_$, e) => {
    repo.files.delete(String(e.path))
    return { value: undefined }
  })
  on('process.run', (_$, e) => {
    const argv = (e.argv as string[]).map(String)
    repo.ran.push(argv)
    if (argv[0] === 'git' && argv[1] === 'branch') return RUN(`${branch}\n`)
    if (argv[0] === 'git' && argv[1] === 'config') return RUN('Tester\n')
    if (argv[0] === 'git') return RUN('', 1)
    return RUN('')
  })
  return repo
}

/** intent.md for a change. */
export function intent(fm: Record<string, string>): string {
  return `---\ntype: intent\n${Object.entries(fm).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n\n# intent\n`
}

/** tasks.md with one `- [ ] Tn (kind) refs` line per task. */
export function tasks(list: { id: string; kind: string; done: boolean; refs: string[] }[]): string {
  return `---\ntype: tasks\n---\n\n${list.map(t => `- [${t.done ? 'x' : ' '}] ${t.id} (${t.kind}) ${t.refs.join(' ')}`).join('\n')}\n`
}
