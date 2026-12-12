#!/usr/bin/env node
// sdd from a shell: `node tools/sdd.ts <subcommand> ...` (Node 22.18+, or 22.6+ with
// --experimental-strip-types). The same engine the mod runs in-process, on a node:fs Host.
// Agents call the mcp__sdd__sdd tool instead; this is for CI, the eval fixture and people.
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

import { runEngine } from './sdd-engine.ts'
import type { Host, HostEntry, Kind } from './sdd-engine.ts'

const here = path.dirname(fileURLToPath(import.meta.url))

function kindOf(p: string): Kind | undefined {
  try {
    const st = fs.statSync(p)
    return st.isDirectory() ? 'dir' : st.isFile() ? 'file' : undefined
  } catch {
    return undefined
  }
}

export const nodeHost: Host = {
  cwd: process.cwd().split(path.sep).join('/'),
  env: process.env,
  templates: path.join(here, '..', 'skills', 'change', 'templates'),
  async read(p) {
    return fs.readFileSync(p, 'utf8')
  },
  async readBytes(p) {
    return new Uint8Array(fs.readFileSync(p))
  },
  async write(p, text) {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    const tmp = `${p}.tmp`
    fs.writeFileSync(tmp, text)
    fs.renameSync(tmp, p)
  },
  async kind(p) {
    return kindOf(p)
  },
  async list(p) {
    return fs.readdirSync(p, { withFileTypes: true }).map((e): HostEntry => {
      const full = path.join(p, e.name)
      return { name: e.name, kind: kindOf(full), isLink: e.isSymbolicLink() }
    })
  },
  async mkdir(p) {
    fs.mkdirSync(p, { recursive: true })
  },
  async remove(p) {
    fs.rmSync(p, { recursive: true, force: true })
  },
  async rename(from, to) {
    fs.renameSync(from, to)
  },
  async copyTree(from, to) {
    fs.cpSync(from, to, { recursive: true, force: true, dereference: true })
  },
  async symlink(target, p) {
    fs.symlinkSync(fs.realpathSync(target), p)
  },
  async run(argv, init) {
    const [cmd, ...args] = argv
    const r = spawnSync(cmd as string, args, {
      cwd: init.cwd,
      env: init.env ? { ...process.env, ...init.env } : process.env,
      encoding: 'utf8',
      timeout: init.timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
    })
    if (r.error) throw r.error
    return { exitCode: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
  },
  now() {
    return new Date()
  },
}

const out = await runEngine(nodeHost, process.argv.slice(2))
process.stdout.write(out.stdout)
process.exitCode = out.code
