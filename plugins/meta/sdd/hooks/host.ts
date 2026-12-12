import type { EngineInterface } from 'claude-code'

import { runEngine } from '../tools/sdd-engine'
import type { Host, HostEntry, Kind, Outcome } from '../tools/sdd-engine'

type $ = EngineInterface

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Bytes of a base64 string (`$.fs.read(path, { as: 'bytes' })`). */
export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '')
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let n = 0
  let bits = 0
  let acc = 0
  for (const c of clean) {
    acc = (acc << 6) | B64.indexOf(c)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[n++] = (acc >> bits) & 0xff
    }
  }
  return out.subarray(0, n)
}

function kindOf(k: string): Kind | undefined {
  return k === 'file' || k === 'dir' ? k : undefined
}

function dirOf(p: string): string {
  const i = p.lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}

/** The engine's Host on the mod's `$.fs` and `$.process`, run in `cwd`. Directory operations
 * that `$.fs` has no call for (mkdir, symlink) and whole-tree copy and removal go through
 * POSIX tools, as git does. */
export function modHost($: $, cwd: string, env: Record<string, string | undefined>): Host {
  const sh = async (argv: string[]) => {
    const r = await $.process.run(argv, { cwd, timeoutMs: 60_000 })
    if (r.exitCode !== 0) throw new Error(`${argv[0]} failed: ${r.stderr.trim() || r.exitCode}`)
  }
  const kind = async (p: string): Promise<Kind | undefined> => {
    try {
      return kindOf((await $.fs.stat(p)).kind)
    } catch {
      return undefined
    }
  }
  const host: Host = {
    cwd,
    env,
    templates: `${$.plugin.root}/skills/change/templates`,
    read: async p => String(await $.fs.read(p)),
    readBytes: async p => fromBase64((await $.fs.read(p, { as: 'bytes' })).base64),
    write: async (p, text) => {
      const dir = dirOf(p)
      if ((await kind(dir)) === undefined) await sh(['mkdir', '-p', dir])
      await $.fs.write(p, text)
    },
    kind,
    list: async p =>
      (await $.fs.list(p)).map((e): HostEntry => ({ name: e.name, kind: kindOf(e.kind), isLink: e.isLink })),
    mkdir: p => sh(['mkdir', '-p', p]),
    remove: async p => {
      if ((await kind(p)) === 'dir') await sh(['rm', '-rf', p])
      else if (await $.fs.exists(p)) await $.fs.remove(p)
    },
    rename: async (from, to) => {
      await $.fs.rename(from, to)
    },
    copyTree: async (from, to) => {
      await sh(['mkdir', '-p', to])
      await sh(['cp', '-R', `${from}/.`, to])
    },
    symlink: (target, p) => sh(['ln', '-s', target, p]),
    run: async (argv, init) => {
      const r = await $.process.run(argv, { cwd: init.cwd, timeoutMs: init.timeoutMs ?? 120_000 })
      return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr }
    },
    now: () => new Date(),
  }
  return host
}

/** One sdd subcommand, run in-process in `cwd`. */
export async function runSdd($: $, args: string[], cwd: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  let env: Record<string, string | undefined> = {}
  try {
    env = await $.process.hookEnv()
  } catch {
    env = {}
  }
  const out: Outcome = await runEngine(modHost($, cwd, env), args)
  return { exitCode: out.code, stdout: out.stdout, stderr: '' }
}
