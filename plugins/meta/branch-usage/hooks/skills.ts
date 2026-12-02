/**
 * Which skill a model response counts toward. Claude Code never says when a
 * skill ends, so the rule is: a skill counts from its start (the Skill tool, or
 * a typed `/name`) to the end of that agent's turn, and every subagent spawned
 * meanwhile counts toward it for its whole run.
 *
 * Pure state: register.tsx feeds it the engine's events and asks `skillOf`.
 * Agent keys are the events' `agentId`, `MAIN` for the main loop.
 */
export const MAIN = 'main'

export type SkillState = {
  /** The skill each running agent counts toward. */
  active: Map<string, string>
  /** The slash command of the last submitted prompt, until its skill expands. */
  pendingCommand?: string
  /** A typed `/name` skill expanded before its turn started: given to that turn. */
  nextTurn?: string
  /** True between a prompt's submission and its turn's start. */
  isAwaitingTurn: boolean
}

export const newSkillState = (): SkillState => ({ active: new Map(), isAwaitingTurn: false })

export const agentKey = (agentId: string | undefined): string => agentId ?? MAIN

/** A prompt was submitted: remember its slash command, if any. */
export const onPromptSubmit = (s: SkillState, command: string | undefined): void => {
  s.pendingCommand = command
  s.nextTurn = undefined
  s.isAwaitingTurn = true
}

/**
 * A skill's prompt expanded. Only the one the person typed is acted on here;
 * the Skill tool's own expansions arrive through `onSkillTool`, with the caller.
 */
export const onSkillPrompt = (s: SkillState, skill: string): void => {
  if (s.pendingCommand !== skill) return
  s.pendingCommand = undefined
  s.active.set(MAIN, skill)
  if (s.isAwaitingTurn) s.nextTurn = skill
}

/** A turn started. Main's starts with no skill, or with the `/name` that started it. */
export const onTurnStart = (s: SkillState, agentId: string | undefined): void => {
  if (agentId !== undefined) return
  if (s.nextTurn === undefined) s.active.delete(MAIN)
  else s.active.set(MAIN, s.nextTurn)
  s.nextTurn = undefined
  s.isAwaitingTurn = false
}

/** A turn ended: the skill of that agent ends with it. */
export const onTurnComplete = (s: SkillState, agentId: string | undefined): void => {
  s.active.delete(agentKey(agentId))
}

/** The Skill tool ran in `agentId`'s loop. */
export const onSkillTool = (s: SkillState, agentId: string | undefined, skill: string): void => {
  s.active.set(agentKey(agentId), skill)
}

/** Undoes `onSkillTool` when the call was refused or failed. */
export const restoreSkill = (s: SkillState, agentId: string | undefined, skill: string | undefined): void => {
  if (skill === undefined) s.active.delete(agentKey(agentId))
  else s.active.set(agentKey(agentId), skill)
}

/** `child` was spawned in `parent`'s loop: it inherits the skill active there now. */
export const onSpawn = (s: SkillState, parent: string | undefined, child: string): void => {
  const skill = s.active.get(agentKey(parent))
  if (skill !== undefined && !s.active.has(child)) s.active.set(child, skill)
}

/** The skill `agentId`'s response counts toward; undefined when none. */
export const skillOf = (s: SkillState, agentId: string | undefined): string | undefined =>
  s.active.get(agentKey(agentId))
