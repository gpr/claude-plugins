import { expect, test } from 'claude-code/testing'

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

test('a Skill tool call counts until the end of the main turn', () => {
  const s = newSkillState()
  onPromptSubmit(s, undefined)
  onTurnStart(s, undefined)
  expect(skillOf(s, undefined)).toBe(undefined)
  onSkillTool(s, undefined, 'commit')
  expect(skillOf(s, undefined)).toBe('commit')
  // A subagent's turn neither ends nor starts main's skill.
  onTurnStart(s, 'a1')
  expect(skillOf(s, undefined)).toBe('commit')
  onTurnComplete(s, undefined)
  expect(skillOf(s, undefined)).toBe(undefined)
  // Nothing spawned between turns inherits it.
  onSpawn(s, undefined, 'between')
  expect(skillOf(s, 'between')).toBe(undefined)
})

test('subagents spawned under a skill inherit it for their run; later ones do not', () => {
  const s = newSkillState()
  onTurnStart(s, undefined)
  onSkillTool(s, undefined, 'sdd:change')
  onSpawn(s, undefined, 'planner')
  onSpawn(s, 'planner', 'grandchild')
  expect(skillOf(s, 'planner')).toBe('sdd:change')
  expect(skillOf(s, 'grandchild')).toBe('sdd:change')
  // The main turn ends; a background subagent keeps its skill until its own turn does.
  onTurnStart(s, undefined)
  expect(skillOf(s, 'planner')).toBe('sdd:change')
  onTurnComplete(s, 'planner')
  expect(skillOf(s, 'planner')).toBe(undefined)
  onSpawn(s, undefined, 'later')
  expect(skillOf(s, 'later')).toBe(undefined)
})

test('a skill a subagent invokes replaces the inherited one for that subagent only', () => {
  const s = newSkillState()
  onSkillTool(s, undefined, 'outer')
  onSpawn(s, undefined, 'a1')
  onSkillTool(s, 'a1', 'inner')
  expect(skillOf(s, 'a1')).toBe('inner')
  expect(skillOf(s, undefined)).toBe('outer')
})

test('a refused Skill call restores what was active', () => {
  const s = newSkillState()
  onSkillTool(s, undefined, 'outer')
  onSkillTool(s, undefined, 'nope')
  restoreSkill(s, undefined, 'outer')
  expect(skillOf(s, undefined)).toBe('outer')
  restoreSkill(s, undefined, undefined)
  expect(skillOf(s, undefined)).toBe(undefined)
})

test('a typed /name counts for its turn, whether it expands before or after the turn starts', () => {
  const before = newSkillState()
  onPromptSubmit(before, 'review')
  onSkillPrompt(before, 'review')
  onTurnStart(before, undefined)
  expect(skillOf(before, undefined)).toBe('review')
  onPromptSubmit(before, undefined)
  onTurnStart(before, undefined)
  expect(skillOf(before, undefined)).toBe(undefined)

  const after = newSkillState()
  onPromptSubmit(after, 'review')
  onTurnStart(after, undefined)
  onSkillPrompt(after, 'review')
  expect(skillOf(after, undefined)).toBe('review')
  // A continuation turn with no new prompt does not bring it back.
  onTurnStart(after, undefined)
  expect(skillOf(after, undefined)).toBe(undefined)
})

test('a built-in command or a preloaded skill sets nothing', () => {
  const s = newSkillState()
  onPromptSubmit(s, 'compact')
  onTurnStart(s, undefined)
  onSkillPrompt(s, 'preloaded')
  expect(skillOf(s, undefined)).toBe(undefined)
})
