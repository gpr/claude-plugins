import { expect, test } from 'claude-code/testing'

import { fakeRepo, intent, tasks } from './fake-repo'

const SURFACES = ['terminal', 'desktop'] as const
const SITE = { scroll: { offset: 0, bodyRows: 20 }, view: {} }

test('the lead editing a living spec is refused in the session', async ($, on) => {
  // the engine's answers beneath the plugin: a project at /repo with no sdd.json
  const root = '/repo'
  on('session.root', () => ({ value: root }))
  on('session.cwd', () => ({ value: root }))
  on('fs.read', () => {
    throw new Error('ENOENT')
  })
  let reachedTool = false
  on('tool.call', { tool: 'Edit' }, () => {
    reachedTool = true
    return { result: 'edited' }
  })
  const ran = await $.tool.call({
    tool: 'Edit',
    file_path: `${root}/specs/auth/spec.md`,
    old_string: 'a',
    new_string: 'b',
  })
  const refusal = 'deny' in ran && ran.deny !== undefined ? ran.deny : ran.text ?? ''
  expect(String(refusal)).toContain('sdd sync')
  expect(reachedTool).toBe(false)
})

test('the pane says how to start when no change is open', async $ => {
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      plugin: 'sdd',
      surface,
      component: 'Pane',
      requestId: 'sdd',
      props: { title: 'Spec-driven workflow', isFocused: false, bodyColumns: 80, placement: 'dock', ...SITE },
    })
    expect(await ui.find({ type: 'Text', text: /No open change/ })).toBeDefined()
    await ui.unmount()
  }
})

test('the band shows the most active change and its progress', async ($, on) => {
  // the real sdd tool runs in-process against this repo
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  fakeRepo(on, {
    '/repo/.git/HEAD': 'ref: refs/heads/main\n',
    '/repo/.claude/sdd.json': '{}',
    '/repo/changes/old-draft/intent.md': intent({ title: 'x', status: 'draft', size: 'change' }),
    '/repo/changes/add-login/intent.md': intent({ title: 'Add login', status: 'implementing', size: 'change', adrs: '[ADR-0002]' }),
    '/repo/changes/add-login/state.json': JSON.stringify({ phase: 'verify', pr: 42 }),
    '/repo/changes/add-login/tasks.md': tasks([
      { id: 'T1', kind: 'test', done: true, refs: ['capabilities/auth#AC-01'] },
      { id: 'T2', kind: 'impl', done: false, refs: ['capabilities/auth#AC-01'] },
    ]),
    '/repo/changes/archive/2026-01-01-a/intent.md': intent({ status: 'archived' }),
  })
  on('agent.list', () => ({ value: [] }))
  await $.command.run({ command: 'sdd', args: 'refresh', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      plugin: 'sdd',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 3, bodyColumns: 100, ...SITE },
    })
    expect(await ui.find({ type: 'Text', text: 'add-login' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Verify · implementing · 1\/2 tasks.*PR #42/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\+1 open/ })).toBeDefined()
    expect(await ui.find({ key: 'open' })).toBeDefined()
    await ui.unmount()
  }
})

test('the phase pane marks the current phase of the most active change', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  fakeRepo(on, {
    '/repo/.git/HEAD': 'ref: refs/heads/main\n',
    '/repo/.claude/sdd.json': '{}',
    '/repo/changes/add-login/intent.md': intent({ title: 'Add login', status: 'implementing', size: 'change' }),
    '/repo/changes/add-login/tasks.md': tasks([
      { id: 'T1', kind: 'test', done: true, refs: ['capabilities/auth#AC-01'] },
      { id: 'T2', kind: 'impl', done: false, refs: ['capabilities/auth#AC-01'] },
    ]),
  })
  on('agent.list', () => ({ value: [] }))
  await $.command.run({ command: 'sdd', args: 'refresh', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      plugin: 'sdd',
      surface,
      component: 'Pane',
      requestId: 'sdd-phase',
      props: { title: 'sdd phase', isFocused: false, bodyColumns: 80, placement: 'dock', ...SITE },
    })
    expect(await ui.find({ type: 'Text', text: /▶ 7\. Implement/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /✓ 6\. Acceptance tests/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /· 8\. Verify/ })).toBeDefined()
    await ui.unmount()
  }
})

test('the phase pane says triage when no change is open', async $ => {
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      plugin: 'sdd',
      surface,
      component: 'Pane',
      requestId: 'sdd-phase',
      props: { title: 'sdd phase', isFocused: false, bodyColumns: 80, placement: 'dock', ...SITE },
    })
    expect(await ui.find({ type: 'Text', text: /No open change: triage/ })).toBeDefined()
    await ui.unmount()
  }
})

test('the band stays out of the way when no change is open', async ($, on) => {
  // stands for the engine's own band beneath the plugin
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="engine">engine band</Text>
  })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      plugin: 'sdd',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 3, bodyColumns: 80, ...SITE },
    })
    expect(await ui.find({ key: 'open' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /engine band/ })).toBeDefined()
    await ui.unmount()
  }
})

test('in a repo set up for sdd, the main conversation is the lead: its system prompt ends with the lead section', async ($, on) => {
  // stands for the engine's own composition beneath the plugin, in /repo with an sdd.json
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'engine intro', scope: 'shared' }] }))
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.read', (_$, e) => {
    if (String(e.path) === '/repo/.claude/sdd.json') return { value: '{}' }
    throw new Error('ENOENT')
  })
  const { sections } = await $.prompt.compose({
    model: 'claude-test',
    promptModel: 'claude-test',
    surfaces: ['terminal'],
    tools: [],
    outputStyle: null,
    traits: [],
  })
  expect(sections.map(s => s.id)).toEqual(['intro', 'sdd:lead'])
  expect(sections[1]?.scope).toBe('session')
  expect(sections[1]?.text).toContain('`sdd:change`')
})

test('in a repo without .claude/sdd.json the system prompt gets no lead section', async ($, on) => {
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'engine intro', scope: 'shared' }] }))
  on('session.root', () => ({ value: '/other' }))
  on('session.cwd', () => ({ value: '/other' }))
  on('fs.read', () => {
    throw new Error('ENOENT')
  })
  const { sections } = await $.prompt.compose({
    model: 'claude-test',
    promptModel: 'claude-test',
    surfaces: ['terminal'],
    tools: [],
    outputStyle: null,
    traits: [],
  })
  expect(sections.map(s => s.id)).toEqual(['intro'])
})

test('the bundle tool runs `sdd bundle` in-process and relays its output', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('agent.list', () => ({ value: [] }))
  const repo = fakeRepo(on, {
    '/repo/.git/HEAD': 'ref: refs/heads/main\n',
    '/repo/.claude/sdd.json': '{}',
    '/repo/specs/log.md': '# Update Log\n\n## 2026-01-01\n* **Creation**: Initialized OKF bundle.\n',
  })
  const ran = await $.tool.call({ tool: 'mcp__sdd__bundle', target: 'specs', fix: true })
  // the missing root index.md is the one finding, and --fix writes it
  expect(JSON.stringify(ran)).toContain('FIXED specs/index.md: missing')
  expect(JSON.stringify(ran)).toContain('OK specs: 0 errors, 0 warnings, 1 fixed')
  expect(repo.files.get('/repo/specs/index.md')).toBe('---\nokf_version: "0.2"\n---\n')
  expect(repo.ran.some(a => a.includes('python3'))).toBe(false)
})

test('`sdd bundle --fix` follows the same role rules as the bundle tool', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('agent.list', () => ({ value: [{ id: 'a1', type: 'sdd:planner', description: '', status: 'running' }] }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  const ran = await $.tool.call({ tool: 'mcp__sdd__sdd', args: ['bundle', 'c1', '--fix'], agentId: 'a1' })
  expect(JSON.stringify(ran)).toContain('lead or spec-author only')
})

test('`sdd bundle --fix specs` cannot dodge the lead-only rule by argument order', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('agent.list', () => ({ value: [{ id: 'a1', type: 'sdd:spec-author', description: '', status: 'running' }] }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  const ran = await $.tool.call({ tool: 'mcp__sdd__sdd', args: ['bundle', '--fix', 'specs'], agentId: 'a1' })
  expect(JSON.stringify(ran)).toContain('lead only')
})

test('the bundle tool refuses a fix on specs from a subagent', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('agent.list', () => ({ value: [{ id: 'a1', type: 'sdd:spec-author', description: '', status: 'running' }] }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  const ran = await $.tool.call({ tool: 'mcp__sdd__bundle', target: 'specs', fix: true, agentId: 'a1' })
  expect(JSON.stringify(ran)).toContain('lead only')
})

test('the pane shows the active change in full and the others in folded status groups', async ($, on) => {
  const task = (n: number, done: boolean) => ({ id: `T${n}`, kind: 'test', done, refs: ['capabilities/p#AC-01', 'capabilities/p#AC-02'] })
  // leader-agent's new capability has a criterion without a Then line: its check fails
  const capability = [
    '---', 'type: Capability', 'title: L', 'description: Leads.', 'status: draft', '---', '', '# L', '',
    '## Intent', '', 'As a user, I lead.', '', '## Scope', '', '- In: leading', '',
    '## Acceptance criteria', '', '### AC-01: Leads', '', '- **Given** a team', '- **When** it starts', '',
  ].join('\n')
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  fakeRepo(on, {
    '/repo/.git/HEAD': 'ref: refs/heads/main\n',
    '/repo/.claude/sdd.json': '{}',
    '/repo/changes/agent-runtime/intent.md': intent({ title: 'x', status: 'approved', size: 'change', adrs: '[ADR-0005]' }),
    '/repo/changes/leader-agent/intent.md': intent({ title: 'x', status: 'approved', size: 'change' }),
    '/repo/changes/leader-agent/state.json': JSON.stringify({ requires: ['agent-runtime'] }),
    '/repo/changes/leader-agent/specs/capabilities/l.md': capability,
    '/repo/changes/old-idea/intent.md': intent({ title: 'x', status: 'draft', size: 'change' }),
    '/repo/changes/platform-foundation/intent.md': intent({ title: 'Platform foundation', status: 'approved', size: 'change', adrs: '[ADR-0001]' }),
    '/repo/changes/platform-foundation/tasks.md': tasks(Array.from({ length: 8 }, (_, i) => task(i + 1, i === 0))),
  })
  on('agent.list', () => ({ value: [] }))
  on('clock.now', () => ({ value: 0 }))
  const presentation = { isFullscreen: false, columns: 100 }
  await $.command.run({ command: 'sdd', args: 'refresh', origin: { kind: 'composer' }, presentation })
  const ran = await $.command.run({ command: 'sdd', args: 'check leader-agent', origin: { kind: 'composer' }, presentation })
  expect(JSON.stringify(ran)).toContain('FAIL leader-agent')

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      plugin: 'sdd',
      surface,
      component: 'Pane',
      requestId: 'sdd',
      props: { title: 'Spec-driven workflow', isFocused: false, bodyColumns: 80, placement: 'dock', ...SITE },
    })
    // the active change in full: every task with every reference
    expect(await ui.find({ type: 'Text', text: /▶ platform-foundation/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Platform foundation/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1\/8 tasks/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\[x\] T1 test/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\[ \] T8 test capabilities\/p#AC-01 capabilities\/p#AC-02/ })).toBeDefined()
    // the others folded, by status, the failed check counted on its header
    expect(await ui.find({ key: 'fold-approved', text: /▸ approved \(2\) agent-runtime, leader-agent.*1 check failed/ })).toBeDefined()
    expect(await ui.find({ key: 'fold-draft', text: /▸ draft \(1\) old-idea/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /requires agent-runtime/ })).toBeUndefined()
    // unfolding shows each change, its requires and why its check failed
    await ui.press({ key: 'fold-approved' })
    expect(await ui.find({ key: 'fold-approved', text: /▾ approved \(2\)/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /agent-runtime Plan · no tasks yet/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /requires agent-runtime/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /AC-01 has no \*\*Then\*\* line/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /old-idea Gate 1/ })).toBeUndefined()
    await ui.press({ key: 'fold-approved' })
    expect(await ui.find({ type: 'Text', text: /requires agent-runtime/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('the active change is the one whose branch is checked out', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  fakeRepo(
    on,
    {
      '/repo/.git/HEAD': 'ref: refs/heads/sdd/mine\n',
      '/repo/.claude/sdd.json': '{}',
      '/repo/changes/busy/intent.md': intent({ title: 'x', status: 'implementing', size: 'change' }),
      '/repo/changes/mine/intent.md': intent({ title: 'x', status: 'draft', size: 'change' }),
      '/repo/changes/mine/state.json': JSON.stringify({ branch: 'sdd/mine' }),
    },
    'sdd/mine',
  )
  on('agent.list', () => ({ value: [] }))
  await $.command.run({ command: 'sdd', args: 'refresh', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      plugin: 'sdd',
      surface,
      component: 'Pane',
      requestId: 'sdd',
      props: { title: 'Spec-driven workflow', isFocused: false, bodyColumns: 80, placement: 'dock', ...SITE },
    })
    expect(await ui.find({ type: 'Text', text: /▶ mine/ })).toBeDefined()
    expect(await ui.find({ key: 'fold-implementing', text: /implementing \(1\) busy/ })).toBeDefined()
    await ui.unmount()
  }
})

test('with no open change the pane still shows the last guard refusal', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.read', () => {
    throw new Error('ENOENT')
  })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/specs/auth/spec.md', old_string: 'a', new_string: 'b' })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      plugin: 'sdd',
      surface,
      component: 'Pane',
      requestId: 'sdd',
      props: { title: 'Spec-driven workflow', isFocused: false, bodyColumns: 80, placement: 'dock', ...SITE },
    })
    expect(await ui.find({ type: 'Text', text: /No open change/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /last guard refusal: lead: .*sdd sync/ })).toBeDefined()
    await ui.unmount()
  }
})

test('an Edit splicing a new status into intent.md mid-line is refused for the spec-author, not the lead', async ($, on) => {
  const intent = '---\ntype: intent\nstatus: draft\nsize: change\n---\n# Add login\n'
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.read', (_$, e) => {
    if (String(e.path) === '/repo/changes/c1/intent.md') return { value: intent }
    throw new Error('ENOENT')
  })
  on('agent.list', () => ({ value: [{ id: 'a1', type: 'sdd:spec-author', description: '', status: 'running' }] }))
  let edits = 0
  on('tool.call', { tool: 'Edit' }, () => {
    edits++
    return { result: 'edited' }
  })
  const call = { tool: 'Edit', file_path: '/repo/changes/c1/intent.md', old_string: 'draft', new_string: 'approved' }
  const ran = await $.tool.call({ ...call, agentId: 'a1' })
  expect(JSON.stringify(ran)).toContain('sdd set-status')
  expect(edits).toBe(0)
  await $.tool.call(call)
  expect(edits).toBe(1)
})

test('a subagent the session does not list is refused', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.read', () => {
    throw new Error('ENOENT')
  })
  on('agent.list', () => ({ value: [] }))
  let reachedTool = false
  on('tool.call', { tool: 'Write' }, () => {
    reachedTool = true
    return { result: 'written' }
  })
  const ran = await $.tool.call({ tool: 'Write', file_path: '/repo/tests/acceptance/test_a.py', content: 'x', agentId: 'ghost' })
  expect(JSON.stringify(ran)).toContain('refusing for safety')
  expect(reachedTool).toBe(false)
})
