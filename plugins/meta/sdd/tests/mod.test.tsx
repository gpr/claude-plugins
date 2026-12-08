import { expect, test } from 'claude-code/testing'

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
  const status = {
    root: '/repo',
    archived: 2,
    changes: [
      { id: 'old-draft', title: 'x', status: 'draft', size: 'change', adrs: [], tasks: [] },
      {
        id: 'add-login',
        title: 'Add login',
        status: 'implementing',
        size: 'change',
        phase: 'verify',
        pr: 42,
        adrs: ['ADR-0002'],
        tasks: [
          { id: 'T1', kind: 'test', done: true, refs: ['capabilities/auth#AC-01'] },
          { id: 'T2', kind: 'impl', done: false, refs: ['capabilities/auth#AC-01'] },
        ],
      },
    ],
  }
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_$, e) => {
    if (e.argv[0] === 'git') return { value: { exitCode: 0, stdout: 'main\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    expect(e.argv.slice(-2)).toEqual(['status', '--json'])
    return { value: { exitCode: 0, stdout: JSON.stringify(status), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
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
  const status = {
    root: '/repo',
    archived: 0,
    changes: [
      {
        id: 'add-login',
        title: 'Add login',
        status: 'implementing',
        size: 'change',
        adrs: [],
        tasks: [
          { id: 'T1', kind: 'test', done: true, refs: ['capabilities/auth#AC-01'] },
          { id: 'T2', kind: 'impl', done: false, refs: ['capabilities/auth#AC-01'] },
        ],
      },
    ],
  }
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: JSON.stringify(status), stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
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

test('the bundle tool runs `sdd.py bundle` and relays its output', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('agent.list', () => ({ value: [] }))
  const argvs: string[][] = []
  on('process.run', (_$, e) => {
    argvs.push(e.argv.slice(-3))
    return { value: { exitCode: 0, stdout: 'OK specs: 0 errors, 0 warnings\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const ran = await $.tool.call({ tool: 'mcp__sdd__bundle', target: 'specs', fix: true })
  expect(JSON.stringify(ran)).toContain('OK specs')
  expect(argvs.some(a => a.join(' ') === 'bundle specs --fix')).toBe(true)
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
  const status = {
    root: '/repo',
    archived: 1,
    changes: [
      { id: 'agent-runtime', title: 'x', status: 'approved', size: 'change', adrs: ['ADR-0005'], tasks: [] },
      { id: 'leader-agent', title: 'x', status: 'approved', size: 'change', adrs: [], tasks: [], requires: ['agent-runtime'] },
      { id: 'old-idea', title: 'x', status: 'draft', size: 'change', adrs: [], tasks: [] },
      {
        id: 'platform-foundation',
        title: 'Platform foundation',
        status: 'approved',
        size: 'change',
        adrs: ['ADR-0001'],
        tasks: Array.from({ length: 8 }, (_, i) => task(i + 1, i === 0)),
      },
    ],
  }
  const failed = 'ERROR changes/leader-agent/specs/capabilities/l.md: AC-01 has no **Then** line\nFAIL leader-agent: 1 error\n'
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  const out = (stdout: string, exitCode = 0) => ({
    value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  })
  on('process.run', (_$, e) =>
    e.argv[0] === 'git' ? out('main\n') : e.argv.includes('check') ? out(failed, 1) : out(JSON.stringify(status)),
  )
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
  const status = {
    root: '/repo',
    archived: 0,
    changes: [
      { id: 'busy', title: 'x', status: 'implementing', size: 'change', adrs: [], tasks: [] },
      { id: 'mine', title: 'x', status: 'draft', size: 'change', adrs: [], tasks: [], branch: 'sdd/mine' },
    ],
  }
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_$, e) => ({
    value: {
      exitCode: 0,
      stdout: e.argv[0] === 'git' ? 'sdd/mine\n' : JSON.stringify(status),
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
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
