import type { AgentInfo, AgentSpawnInput, CommandRunInput, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { costOf } from '../hooks/rows'

// The full inputs the engine hands a hook, so a test names only what it cares about
const commandInput = (command: string): CommandRunInput => ({
  command,
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 100 },
})

const spawnInput = (prompt: string, description: string, subagentType: string): AgentSpawnInput => ({
  tool_use_id: 'toolu-test',
  prompt,
  description,
  subagentType,
  provider: { plugin: 'session-monitor', tier: 'user' },
  parentModel: 'sonnet',
  background: false,
  fork: false,
})

// `tool.call` drops `agentId` and `tool_use_id` when they ride along, and the
// engine tags the call with them. Passing a named value, not a fresh object
// literal, is how the extra key gets past the excess property check.
const taggedCall = <const T extends { tool: string; agentId: string }>(call: T): T => call

const PANE = {
  plugin: 'session-monitor',
  surface: 'terminal',
  component: 'Pane',
  requestId: 'session-monitor',
  props: { title: 'Agents', isFocused: false, bodyColumns: 80, placement: 'dock' } as never,
  viewport: { columns: 100, rows: 30 },
} as const

test('/session-monitor opens the pane', async ($, on) => {
  let opened = ''
  on('ui.open', (_$, e) => {
    opened = (e as unknown as { id: string }).id
    return { value: { isPlaced: true } }
  })
  await $.command.run(commandInput('session-monitor'))
  expect(opened).toBe('session-monitor')
})

test('/agent-monitor opens the same pane with agents only, and /session-monitor brings the rest back', async ($, on) => {
  let opened = ''
  on('ui.open', (_$, e) => {
    opened = (e as unknown as { id: string }).id
    return { value: { isPlaced: true } }
  })
  await $.command.run(commandInput('agent-monitor'))
  expect(opened).toBe('session-monitor')

  const agentsView = await $.ui.mount(PANE)
  expect((await agentsView.find({ type: 'Text', text: /Other chats/ })) === undefined).toBe(true)
  expect((await agentsView.find({ type: 'Text', text: /My Plan/ })) === undefined).toBe(true)
  expect((await agentsView.find({ type: 'Button', text: /Idle chats/ })) === undefined).toBe(true)
  expect((await agentsView.find({ type: 'Button', text: /View: agents/ })) === undefined).toBe(false)
  expect((await agentsView.find({ type: 'Text', text: /No subagents in this chat/ })) === undefined).toBe(false)
  await agentsView.unmount()

  await $.command.run(commandInput('session-monitor'))
  const fullView = await $.ui.mount(PANE)
  expect((await fullView.find({ type: 'Text', text: /Other chats/ })) === undefined).toBe(false)
  expect((await fullView.find({ type: 'Button', text: /Idle chats/ })) === undefined).toBe(false)
  expect((await fullView.find({ type: 'Button', text: /View: full/ })) === undefined).toBe(false)
  await fullView.unmount()
})

test('the View button switches between the full pane and agents only', async ($) => {
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Other chats/ })) === undefined).toBe(false)
  await ui.press({ key: 'scope-toggle' })
  expect((await ui.find({ type: 'Text', text: /Other chats/ })) === undefined).toBe(true)
  await ui.press({ key: 'scope-toggle' })
  expect((await ui.find({ type: 'Text', text: /Other chats/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('with no subagents the pane shows the summary and an empty state', async ($) => {
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Agents/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /session in – · out – · total –/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /^cache\s+–/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /NaN/ })) === undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /No subagents in this chat/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('a running subagent shows an estimated progress bar and its tool calls', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'ok' }))

  await $.agent.spawn(spawnInput('look around', 'map the repo', 'Explore'))
  await $.tool.call(taggedCall({ tool: 'Grep', pattern: 'TODO', agentId: 'agent-1' }))
  await $.tool.call(taggedCall({ tool: 'Read', file_path: 'README.md', agentId: 'agent-1' }))

  const ui = await $.ui.mount(PANE)
  // The agent's name is a button: pressing it opens what the agent did
  expect((await ui.find({ key: 'open-agent-1' })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /~\d+%/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /2 calls/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /estimated from tool calls/ })) === undefined).toBe(false)
  // Tokens have not been reported yet: a dash placeholder, never NaN
  expect((await ui.find({ type: 'Text', text: /in – · out – · total –/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /NaN/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('pressing an agent name shows what it did', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'ok' }))

  await $.agent.spawn(spawnInput('find the TODOs in src', 'todo hunt', 'Explore'))
  await $.tool.call(taggedCall({ tool: 'Grep', pattern: 'TODO', agentId: 'agent-1' }))

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /find the TODOs in src/ })) === undefined).toBe(true)
  await ui.press({ key: 'open-agent-1' })
  expect((await ui.find({ type: 'Text', text: /find the TODOs in src/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /^Grep$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /TODO/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('/agent-report opens the pane', async ($, on) => {
  let opened = ''
  on('ui.open', (_$, e) => {
    opened = (e as unknown as { id: string }).id
    return { value: { isPlaced: true } }
  })
  await $.command.run(commandInput('agent-report'))
  expect(opened).toBe('session-monitor')
})

test('the report view has Back, Copy and Save and lists tool counts', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'ok' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))

  await $.agent.spawn(spawnInput('find the TODOs', 'todo hunt', 'Explore'))
  await $.tool.call(taggedCall({ tool: 'Grep', pattern: 'TODO', agentId: 'agent-1' }))
  await $.command.run(commandInput('agent-report'))

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Button', text: /Back/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Button', text: /Copy/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Button', text: /Save/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Markdown', text: /Grep/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /NaN/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('a tool error puts the agent under Needs attention', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'nope', text: 'permission denied', isError: true }))

  await $.agent.spawn(spawnInput('read secrets', 'secret reader', 'Explore'))
  await $.tool.call(taggedCall({ tool: 'Read', file_path: '/etc/shadow', agentId: 'agent-1' }))

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Needs attention/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /1 error/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /permission denied/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('the filter button cycles and search narrows the agents', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'ok' }))

  await $.agent.spawn(spawnInput('find the TODOs', 'todo hunt', 'Explore'))
  await $.tool.call(taggedCall({ tool: 'Grep', pattern: 'TODO', agentId: 'agent-1' }))

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ key: 'search' })) === undefined).toBe(false)
  await ui.press({ key: 'filter' })
  expect((await ui.find({ type: 'Button', text: /Show: running/ })) === undefined).toBe(false)
  await ui.press({ key: 'filter' })
  expect((await ui.find({ type: 'Text', text: /Nothing matches/ })) === undefined).toBe(false)
  await ui.press({ key: 'filter' })
  expect((await ui.find({ key: 'open-agent-1' })) === undefined).toBe(false)
  await ui.unmount()
})

test('the report offers JSON and CSV and notes its token sources', async ($, on) => {
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.command.run(commandInput('agent-report'))

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ key: 'json' })) === undefined).toBe(false)
  expect((await ui.find({ key: 'csv' })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Markdown', text: /model responses/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('the pane lists conversations', async ($) => {
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /\d+ working/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('the idle chats toggle lists and hides them', async ($) => {
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Button', text: /Idle chats: shown/ })) === undefined).toBe(false)
  await ui.press({ key: 'idle-toggle' })
  expect((await ui.find({ type: 'Button', text: /Idle chats: hidden/ })) === undefined).toBe(false)
  await ui.press({ key: 'idle-toggle' })
  expect((await ui.find({ type: 'Button', text: /Idle chats: shown/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /NaN/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('the cache info can be hidden and shown again', async ($) => {
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Button', text: /Cache info: shown/ })) === undefined).toBe(false)
  await ui.press({ key: 'cache-toggle' })
  expect((await ui.find({ type: 'Button', text: /Cache info: hidden/ })) === undefined).toBe(false)
  await ui.press({ key: 'cache-toggle' })
  expect((await ui.find({ type: 'Button', text: /Cache info: shown/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('the footer still shows when the dock gives the pane a fixed height', async ($) => {
  const tall = Object.assign({}, PANE, {
    props: { title: 'Agents', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { bodyRows: 40 } } as never,
  })
  const ui = await $.ui.mount(tall)
  expect((await ui.find({ key: 'report' })) === undefined).toBe(false)
  expect((await ui.find({ key: 'cache-toggle' })) === undefined).toBe(false)
  await ui.unmount()
})

test('the top of the pane is headed as this session', async ($) => {
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^This session/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('with no usage limits reported the pane draws no limit rows and no NaN', async ($) => {
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /limit/ })) === undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /NaN/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('a tool call tagged with an agent id nobody spawned does not leave a row behind', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }))
  await $.tool.call(taggedCall({ tool: 'Bash', command: 'echo noop', agentId: 'a4809038' }))
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /a4809038/ })) === undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /NaN/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('a subagent handing its report back is not counted as a tool call', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'ok' }))

  await $.agent.spawn(spawnInput('look around', 'map the repo', 'Explore'))
  await $.tool.call(taggedCall({ tool: 'Grep', pattern: 'TODO', agentId: 'agent-1' }))
  // Not in the engine's tool typings, but it reaches `tool.call` at runtime
  const handback = taggedCall({ tool: 'SubagentHandback', agentId: 'agent-1' })
  await $.tool.call(handback as never)

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /1 calls?\b/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /2 calls/ })) === undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /SubagentHandback/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('Show and Clear finished sit under the agents, only when there are agents, and Clear appears once one is done', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'ok' }))
  on('turn.complete', () => ({ text: '' }))

  await $.agent.spawn(spawnInput('find the TODOs', 'todo hunt', 'Explore'))
  let ui = await $.ui.mount(PANE)
  expect((await ui.find({ key: 'filter' })) === undefined).toBe(false)
  expect((await ui.find({ key: 'clear' })) === undefined).toBe(true)
  await ui.unmount()

  await $.turn.complete({
    answer: 'done',
    durationMs: 10,
    isAborted: false,
    turnId: 'turn-1',
    agentId: 'agent-1',
    reason: 'answer',
  })
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ key: 'clear' })) === undefined).toBe(false)
  await ui.press({ key: 'clear' })
  expect((await ui.find({ key: 'open-agent-1' })) === undefined).toBe(true)
  expect((await ui.find({ key: 'clear' })) === undefined).toBe(true)
  // No agents left, so no Show either
  expect((await ui.find({ key: 'filter' })) === undefined).toBe(true)
  await ui.unmount()
})

// Not in the engine's tool typings (it is this plugin's own), so the calls go in as `never`
const stepCall = (fields: { done: number; total?: number; note?: string; agentId?: string }): never =>
  Object.assign({ tool: 'mcp__session-monitor__step' }, fields) as never

test('a worker reports its steps and gets an acknowledgement', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'unhandled' }))
  await $.agent.spawn(spawnInput('refactor the parser', 'refactor parser', 'general-purpose'))

  const first = await $.tool.call(stepCall({ done: 0, total: 5, note: 'reading the parser', agentId: 'agent-1' }))
  expect(String(first.result)).toBe('ok: 0/5')
  // total is kept when a later report leaves it out, and done cannot pass it
  const later = await $.tool.call(stepCall({ done: 9, agentId: 'agent-1' }))
  expect(String(later.result)).toBe('ok: 5/5')
})

test('a step report from the main session or an unknown agent changes nothing', async ($, on) => {
  on('tool.call', () => ({ result: 'unhandled' }))
  const main = await $.tool.call(stepCall({ done: 1, total: 3 }))
  expect(String(main.result).startsWith('ignored')).toBe(true)
  const stranger = await $.tool.call(stepCall({ done: 1, total: 3, agentId: 'nobody' }))
  expect(String(stranger.result).startsWith('ignored')).toBe(true)
})

test('a step report is not counted as a tool call', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'ok' }))
  await $.agent.spawn(spawnInput('look around', 'map the repo', 'general-purpose'))
  await $.tool.call(taggedCall({ tool: 'Grep', pattern: 'TODO', agentId: 'agent-1' }))
  await $.tool.call(stepCall({ done: 1, total: 2, agentId: 'agent-1' }))

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /1 calls?\b/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /2 calls/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('a savvy-progress step report feeds the bar and is not counted as a tool call', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'ok' }))
  await $.agent.spawn(spawnInput('look around', 'map the repo', 'general-purpose'))
  await $.tool.call(taggedCall({ tool: 'Grep', pattern: 'TODO', agentId: 'agent-1' }))
  await $.tool.call(
    Object.assign({ tool: 'mcp__savvy-progress__step' }, { done: 1, total: 4, note: 'mapping', agentId: 'agent-1' }) as never,
  )

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^1\/4 steps$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /1 calls?\b/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /2 calls/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('an agent that reports steps shows a real bar, and one that does not keeps the estimate', async ($, on) => {
  let n = 0
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-' + ++n }))
  on('tool.call', () => ({ result: 'ok' }))

  await $.agent.spawn(spawnInput('refactor the parser', 'refactor parser', 'general-purpose'))
  await $.agent.spawn(spawnInput('write the docs', 'write docs', 'general-purpose'))
  await $.tool.call(stepCall({ done: 2, total: 5, note: 'reading the parser', agentId: 'agent-1' }))

  const ui = await $.ui.mount(PANE)
  // Reported: no tilde, the step count, and the step in progress
  expect((await ui.find({ type: 'Text', text: /^40%$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /^2\/5 steps$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /now: reading the parser/ })) === undefined).toBe(false)
  // Not reported: the estimate, marked with a tilde
  expect((await ui.find({ type: 'Text', text: /^~\d+%$/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('reported progress stops short of 100% until the agent finishes', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'ok' }))
  on('turn.complete', () => ({ text: '' }))
  await $.agent.spawn(spawnInput('refactor the parser', 'refactor parser', 'general-purpose'))
  await $.tool.call(stepCall({ done: 5, total: 5, agentId: 'agent-1' }))

  let ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^99%$/ })) === undefined).toBe(false)
  await ui.unmount()

  await $.turn.complete({ answer: 'done', durationMs: 10, isAborted: false, turnId: 'turn-1', agentId: 'agent-1', reason: 'answer' })
  ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^99%$/ })) === undefined).toBe(true)
  await ui.unmount()
})

// Records the prompt the engine would run each subagent with, after this
// plugin's hook. Hooks beneath the plugin must be registered before the first
// call on `$`, so it is installed once per test.
const watchSpawns = (on: On): { prompts: string[] } => {
  const watch: { prompts: string[] } = { prompts: [] }
  on('agent.spawn', (_$, e) => {
    watch.prompts.push(e.prompt)
    return { model: 'haiku', agentId: 'agent-' + watch.prompts.length }
  })
  return watch
}

const LONG = 'Refactor the parser so that it reads tokens lazily. '.repeat(6)

test('a real task gets the reporting line after its original text', async ($, on) => {
  const watch = watchSpawns(on)
  await $.agent.spawn(spawnInput(LONG, 'refactor parser', 'general-purpose'))
  const sent = watch.prompts[0] || ''
  expect(sent.startsWith(LONG)).toBe(true)
  expect(sent.includes('mcp__session-monitor__step')).toBe(true)
})

test('lookup agents, short prompts and prompts that already name a step tool are left alone', async ($, on) => {
  const watch = watchSpawns(on)
  const briefed = LONG + ' Report with mcp__other__step as you go.'
  await $.agent.spawn(spawnInput(LONG, 'map the repo', 'Explore'))
  await $.agent.spawn(spawnInput('find the TODOs', 'todo hunt', 'general-purpose'))
  await $.agent.spawn(spawnInput(briefed, 'already briefed', 'general-purpose'))
  expect(watch.prompts).toEqual([LONG, 'find the TODOs', briefed])
})

test('with stepReports off no prompt is touched', { options: { stepReports: 'off' } }, async ($, on) => {
  const watch = watchSpawns(on)
  await $.agent.spawn(spawnInput(LONG, 'refactor parser', 'general-purpose'))
  expect(watch.prompts).toEqual([LONG])
})

// The plan tool is this plugin's own too, so its calls also go in as `never`
type PlanTaskInput = { id: string; title?: string; tier?: string; dependsOn?: string[]; status?: string }
const planCall = (fields: { title?: string; phase?: string; tasks?: PlanTaskInput[]; agentId?: string }): never =>
  Object.assign({ tool: 'mcp__session-monitor__plan' }, fields) as never

test('the main session posts a plan and gets it back as an acknowledgement', async ($, on) => {
  on('tool.call', () => ({ result: 'unhandled' }))
  const posted = await $.tool.call(
    planCall({
      title: 'ship 0.5.0',
      phase: 'plan',
      tasks: [
        { id: 't1', title: 'plan tool', tier: 'medium' },
        { id: 't2', title: 'flow bar', dependsOn: ['t1'] },
      ],
    }),
  )
  expect(String(posted.result)).toBe('ok: "ship 0.5.0", phase plan, 2 tasks (0 done)')
})

test('tasks are matched by id, so a rename keeps the task and its status', async ($, on) => {
  on('tool.call', () => ({ result: 'unhandled' }))
  await $.tool.call(planCall({ title: 'ship 0.5.0', phase: 'tasks', tasks: [{ id: 't1', title: 'plan tool' }, { id: 't2', title: 'flow bar' }] }))
  await $.tool.call(planCall({ tasks: [{ id: 't1', status: 'done' }] }))
  const renamed = await $.tool.call(planCall({ tasks: [{ id: 't1', title: 'plan tool, renamed' }] }))
  // Still two tasks, t1 still done, and the title and phase are kept
  expect(String(renamed.result)).toBe('ok: "ship 0.5.0", phase tasks, 2 tasks (1 done)')
})

test('a new title starts a new plan, and bad fields are dropped', async ($, on) => {
  on('tool.call', () => ({ result: 'unhandled' }))
  await $.tool.call(planCall({ title: 'first flow', phase: 'review', tasks: [{ id: 't1' }, { id: 't2' }] }))
  const second = await $.tool.call(planCall({ title: 'second flow', phase: 'nonsense', tasks: [{ id: 'a' }, { id: '' }, { id: 'b', status: 'bogus' }] }))
  expect(String(second.result)).toBe('ok: "second flow", phase none, 2 tasks (0 done)')
})

test('a worker cannot post or change the plan', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'unhandled' }))
  await $.agent.spawn(spawnInput('refactor the parser', 'refactor parser', 'general-purpose'))
  await $.tool.call(planCall({ title: 'real plan', tasks: [{ id: 't1' }] }))
  const worker = await $.tool.call(planCall({ title: 'worker plan', tasks: [{ id: 'x' }], agentId: 'agent-1' }))
  expect(String(worker.result).startsWith('ignored')).toBe(true)
  const after = await $.tool.call(planCall({}))
  expect(String(after.result)).toBe('ok: "real plan", phase none, 1 task (0 done)')
})

test('a run carrying [task:id] drives its task, and a rename keeps the match', async ($, on) => {
  let n = 0
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-' + ++n }))
  on('tool.call', () => ({ result: 'unhandled' }))
  on('turn.complete', () => ({ text: '' }))
  await $.tool.call(planCall({ title: 'ship it', phase: 'tasks', tasks: [{ id: 't1', title: 'plan tool' }, { id: 't2', title: 'flow bar' }] }))
  await $.agent.spawn(spawnInput('build the plan tool', '[task:t1] plan tool', 'general-purpose'))
  await $.agent.spawn(spawnInput('unrelated [task: t2 ] work', 'flow bar', 'general-purpose'))

  // Both running, none done; the marker is not part of the agent's name
  expect(String((await $.tool.call(planCall({}))).result)).toBe('ok: "ship it", phase tasks, 2 tasks (0 done)')
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /\[task:/ })) === undefined).toBe(true)
  await ui.unmount()

  await $.turn.complete({ answer: 'done', durationMs: 10, isAborted: false, turnId: 'turn-1', agentId: 'agent-1', reason: 'answer' })
  const renamed = await $.tool.call(planCall({ tasks: [{ id: 't1', title: 'plan tool, renamed' }] }))
  expect(String(renamed.result)).toBe('ok: "ship it", phase tasks, 2 tasks (1 done)')
})

test('a verdict the orchestrator posts wins over the run', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('tool.call', () => ({ result: 'unhandled' }))
  await $.tool.call(planCall({ title: 'ship it', tasks: [{ id: 't1' }] }))
  await $.agent.spawn(spawnInput('build it', '[task:t1] build', 'general-purpose'))
  // Still running, but the orchestrator accepted it
  const accepted = await $.tool.call(planCall({ tasks: [{ id: 't1', status: 'done' }] }))
  expect(String(accepted.result)).toBe('ok: "ship it", phase none, 1 task (1 done)')
})

test('the pane shows the plan: flow bar, every task, and progress once a task runs', async ($, on) => {
  let n = 0
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-' + ++n }))
  on('tool.call', () => ({ result: 'unhandled' }))
  await $.tool.call(
    planCall({
      title: 'ship it',
      phase: 'tasks',
      tasks: [
        { id: 't1', title: 'plan tool', tier: 'medium', status: 'done' },
        { id: 't2', title: 'flow bar', tier: 'heavy' },
        { id: 't3', title: 'skill', dependsOn: ['t2'] },
      ],
    }),
  )
  await $.agent.spawn(spawnInput('draw the bar', '[task:t2] flow bar', 'general-purpose'))
  await $.tool.call(stepCall({ done: 1, total: 4, agentId: 'agent-1' }))

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^Plan$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /^1\/3 done$/ })) === undefined).toBe(false)
  // The flow bar: Plan and Design behind, Tasks current with its count, the rest ahead
  expect((await ui.find({ type: 'Text', text: /^✓ Plan$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: / › Tasks 1\/3$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: / › Review$/ })) === undefined).toBe(false)
  // Each task: planned, running with its reported progress, waiting on a dependency
  expect((await ui.find({ type: 'Text', text: /^plan tool \[medium\]$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /^flow bar \[heavy\] 25%$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /^skill · after t2$/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('with no plan posted the pane has no Plan section', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  await $.agent.spawn(spawnInput('look around', 'map the repo', 'general-purpose'))
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^Plan$/ })) === undefined).toBe(true)
  await ui.unmount()
})

// The engine's agent list as one entry would read it
const listed = (id: string, description: string, status: AgentInfo['status']): AgentInfo => ({
  id,
  description,
  type: 'general-purpose',
  status,
})

// Starts the session so the once-a-second sync is scheduled on a test clock
const startSession = async ($: Engine, on: On, env: Record<string, string> = {}): Promise<ReturnType<typeof mock.clock>> => {
  const clock = mock.clock(on)
  mock.env(on, env)
  // What the start hook and the sync ask of the engine, answered plainly
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('tool.register', (_$, e) => ({ value: { tool: e.name } }))
  on('session.start', (_$, e) => e)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { percent: 0, tokens: 0, window: 200000 }, rateLimits: [] } }))
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: true })
  return clock
}

// A new typed prompt, as the person sends it. The test answers turn.start
// itself, before its first call on $.
const prompt = async ($: Engine, text: string): Promise<void> => {
  await $.turn.start({ text, turnId: 'turn-' + text.length })
}

test('a failed engine call in the sync does not stop the pane updating', async ($, on) => {
  on('agent.list', () => {
    throw new Error('engine went away')
  })
  const clock = await startSession($, on)
  await clock.advance(1000)
  const ui = await $.ui.mount(PANE)
  // The failure is recorded and named, and the rest of the sync still ran
  expect((await ui.find({ type: 'Text', text: /^sync problem: agents: / })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /sync problem: usage/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('an agent that is waiting or queued is not shown as failed', async ($, on) => {
  let n = 0
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-' + ++n }))
  on('agent.list', () => ({ value: [listed('agent-1', 'waits on input', 'waiting'), listed('agent-2', 'queued up', 'pending')] }))
  const toasts: string[] = []
  on('ui.toast', (_$, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const clock = await startSession($, on)
  await $.agent.spawn(spawnInput('wait for the build to finish', 'waits on input', 'general-purpose'))
  await $.agent.spawn(spawnInput('run after the first one', 'queued up', 'general-purpose'))
  await clock.advance(1000)
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Needs attention/ })) === undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^✗$/ })) === undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /2 running/ })) === undefined).toBe(false)
  // The sync took the engine's statuses: both are drawn as waiting
  expect((await ui.findAll({ type: 'Text', text: /^◌$/ })).length).toBe(2)
  expect(toasts.some(t => /failed|waiting|queued/.test(t))).toBe(false)
  await ui.unmount()
})

test('the sync does not put the [task:id] marker back in the name', async ($, on) => {
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-1' }))
  on('agent.list', () => ({ value: [listed('agent-1', '[task:t1] plan tool', 'running')] }))
  const clock = await startSession($, on)
  await $.agent.spawn(spawnInput('build the plan tool', '[task:t1] plan tool', 'general-purpose'))
  await clock.advance(1000)
  const ui = await $.ui.mount(PANE)
  // The name is the agent's button, so that is where the marker would show
  expect((await ui.find({ type: 'Button', text: /\[task:/ })) === undefined).toBe(true)
  expect((await ui.find({ type: 'Button', text: /plan tool/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('a finished task stays done after the next prompt, and a waiting agent stays listed', async ($, on) => {
  let n = 0
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'agent-' + ++n }))
  on('agent.list', () => ({ value: [listed('agent-1', 'plan tool', 'completed'), listed('agent-2', 'watcher', 'waiting')] }))
  on('tool.call', () => ({ result: 'unhandled' }))
  on('turn.complete', () => ({ text: '' }))
  const clock = await startSession($, on)
  await $.tool.call(planCall({ title: 'ship it', phase: 'tasks', tasks: [{ id: 't1' }, { id: 't2' }] }))
  await $.agent.spawn(spawnInput('build the plan tool', '[task:t1] plan tool', 'general-purpose'))
  await $.agent.spawn(spawnInput('watch the build output', 'watcher', 'general-purpose'))
  await $.turn.complete({ answer: 'done', durationMs: 10, isAborted: false, turnId: 'turn-1', agentId: 'agent-1', reason: 'answer' })
  await clock.advance(1000)

  await prompt($, 'what next?')
  await clock.advance(1000)
  expect(String((await $.tool.call(planCall({}))).result)).toBe('ok: "ship it", phase tasks, 2 tasks (1 done)')
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ key: 'open-agent-2' })) === undefined).toBe(false)
  expect((await ui.find({ key: 'open-agent-1' })) === undefined).toBe(true)
  await ui.unmount()
})

test('a plan that reached done clears on the next prompt, and one still going stays', async ($, on) => {
  on('tool.call', () => ({ result: 'unhandled' }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  await $.tool.call(planCall({ title: 'still going', phase: 'review', tasks: [{ id: 't1' }] }))
  await prompt($, 'keep going')
  expect(String((await $.tool.call(planCall({}))).result)).toBe('ok: "still going", phase review, 1 task (0 done)')

  await $.tool.call(planCall({ phase: 'done' }))
  await prompt($, 'thanks, next thing')
  expect(String((await $.tool.call(planCall({}))).result)).toBe('ok: phase none, 0 tasks (0 done)')
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^Plan$/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('only the same call with the same arguments 10 times in a row raises the loop alert', async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', (_$, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('tool.call', () => ({ result: 'ok' }))
  const edit = (n: number): Promise<unknown> =>
    $.tool.call({ tool: 'Edit', file_path: '/code/a.ts', old_string: 'line ' + n, new_string: 'line ' + n + '!' })
  const run = (n: number): Promise<unknown> => $.tool.call({ tool: 'Bash', command: 'npm test', description: 'try ' + n })
  const turns = Array.from({ length: 12 }, (_, i) => i)
  for (const n of turns) await edit(n)
  for (const n of turns.slice(0, 9)) await run(n)
  expect(toasts.filter(t => /same call/.test(t))).toEqual([])
  for (const n of turns.slice(9)) await run(n)
  expect(toasts.filter(t => /same call/.test(t))).toEqual(['main session made the same call 10 times: Bash npm test'])
})

test('each model is priced at its own list rate', () => {
  const million = { input_tokens: 1000000, output_tokens: 1000000, cache_read_input_tokens: 1000000 }
  const costs = ['claude-opus-5-6', 'claude-opus-5', 'claude-sonnet-5-6', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-haiku-5-5'].map(model =>
    costOf(model, million).toFixed(2),
  )
  expect(costs).toEqual(['24.20', '30.50', '12.10', '48.20', '60.25', '0.61'])
})

// The plan usage reply /usage reads, and one page of the cost report
const PLAN_USAGE = {
  five_hour: { utilization: 23.5, resets_at: '2099-01-01T05:00:00Z' },
  seven_day: { utilization: 41, resets_at: '2099-01-05T00:00:00Z' },
}
const COST_PAGE = {
  data: [{ cost: { amount: '1234.000000', currency: 'USD' } }, { cost: { amount: '66.000000', currency: 'USD' } }],
  has_more: false,
  data_refreshed_at: '2099-01-01T03:00:00Z',
}
const reply = (body: unknown): { value: { status: number; ok: boolean; headers: Record<string, string>; text: string } } => ({
  value: { status: 200, ok: true, headers: {}, text: JSON.stringify(body) },
})

test('a chat with no limits of its own fetches them at launch with its login and shares them', async ($, on) => {
  const urls: string[] = []
  const auths: string[] = []
  mock.store(on)
  on('session.authorize', () => ({ value: { handle: 'login-handle', kind: 'bearer' } }))
  on('http.fetch', (_$, e) => {
    urls.push(e.url)
    auths.push(e.init && e.init.auth ? e.init.auth : '')
    return reply(PLAN_USAGE)
  })
  const clock = await startSession($, on)
  await clock.advance(2000)
  await clock.advance(1000)
  expect(urls).toEqual(['https://api.anthropic.com/api/oauth/usage'])
  expect(auths).toEqual(['login-handle'])
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /week limit/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /^41%$/ })) === undefined).toBe(false)
  expect((await ui.find({ type: 'Text', text: /limits as of/ })) === undefined).toBe(false)
  // No Admin API key: no billed line
  expect((await ui.find({ type: 'Text', text: /API billed/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('with an Admin API key the plan shows what the API organization was billed this month', async ($, on) => {
  const headers: Array<Record<string, string>> = []
  mock.store(on)
  on('session.authorize', () => ({ value: { handle: 'k', kind: 'api-key' } }))
  on('http.fetch', (_$, e) => {
    if (e.url.indexOf('/analytics/cost') < 0) return reply({})
    headers.push(e.init && e.init.headers ? e.init.headers : {})
    expect(e.url).toMatch(/starting_at=\d{4}-\d{2}-01T00%3A00%3A00Z/)
    return reply(COST_PAGE)
  })
  const clock = await startSession($, on, { ANTHROPIC_ADMIN_KEY: 'sk-ant-admin-test' })
  await clock.advance(2000)
  await clock.advance(1000)
  expect(headers.length).toBe(1)
  const first = headers[0] || {}
  expect(first['x-api-key']).toBe('sk-ant-admin-test')
  expect(first['anthropic-beta']).toBe('analytics-usage-cost-2026-08-24')
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /API billed/ })) === undefined).toBe(false)
  // 1234 + 66 cents
  expect((await ui.find({ type: 'Text', text: /^\$13\.00$/ })) === undefined).toBe(false)
  await ui.unmount()
})

test('a recent reading another chat saved is shown at launch without fetching', async ($, on) => {
  const urls: string[] = []
  mock.store(on, {
    planLimits: { limits: [{ kind: 'seven_day', pct: 57, resetsAt: Date.parse('2099-01-05T00:00:00Z') }], at: Date.now() },
  })
  on('session.authorize', () => ({ value: { handle: 'login-handle', kind: 'bearer' } }))
  on('http.fetch', (_$, e) => {
    urls.push(e.url)
    return reply(PLAN_USAGE)
  })
  const clock = await startSession($, on)
  await clock.advance(1000)
  await clock.advance(1000)
  expect(urls).toEqual([])
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^57%$/ })) === undefined).toBe(false)
  await ui.unmount()
})

// Other chats on the machine, as their files in ~/.claude/sessions describe them
type ChatFile = { sessionId: string; name: string; cwd: string; startedAt: number; status?: string; nameSource?: string }
const withChats = (on: On, chats: ChatFile[], repos: string[] = ['/code/nightlight'], transcript = ''): void => {
  on('session.id', () => ({ value: 'me' }))
  on('fs.list', (_$, e) => {
    const name = String(e.path).replace(/\\/g, '/')
    if (/\.claude\/sessions$/.test(name)) return { value: chats.map((_c, i) => ({ name: i + 1 + '.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false })) }
    if (/\.claude\/projects\/[^/]+$/.test(name) && transcript) return { value: [{ name: 'me.jsonl', kind: 'file' as const, size: transcript.length, mtimeMs: 0, isLink: false }] }
    if (/\.claude\//.test(name)) return { value: [] }
    return { value: [] }
  })
  on('fs.exists', (_$, e) => ({ value: repos.some(repo => String(e.path).replace(/\\/g, '/').replace(/^[a-z]:/i, '').replace('/nightlight/..', '') === repo + '/.git') }))
  on('fs.read', (_$, e) => {
    if (transcript && /me\.jsonl$/.test(String(e.path))) return { value: transcript }
    const at = /sessions[\\/](\d+)\.json$/.exec(String(e.path))
    if (!at) throw new Error('no such file')
    return { value: JSON.stringify(Object.assign({ kind: 'bg', status: 'idle' }, chats[Number(at[1]) - 1])) }
  })
}

test('other chats are listed by folder, newest first, whether working or idle', async ($, on) => {
  withChats(on, [
    { sessionId: 'a', name: 'old alpha', cwd: 'C:\\code\\alpha', startedAt: 1000 },
    { sessionId: 'b', name: 'only beta', cwd: '/code/beta', startedAt: 2000 },
    { sessionId: 'c', name: 'new alpha', cwd: 'C:\\code\\alpha\\.claude\\worktrees\\x', startedAt: 3000, status: 'busy' },
  ])
  const clock = await startSession($, on, { HOME: '/home/me' })
  await clock.advance(2000)
  const ui = await $.ui.mount(PANE)
  const text = JSON.stringify(await ui.drawn())
  const order = ['"alpha"', 'new alpha', 'old alpha', '"beta"', 'only beta'].map(t => text.indexOf(t))
  expect(order.every(at => at >= 0)).toBe(true)
  expect(order).toEqual(order.slice().sort((x, y) => x - y))
  expect((await ui.find({ type: 'Text', text: /^1 working · 1 idle$/ })) === undefined).toBe(false)
  await ui.unmount()
})

const renames = (on: On): string[] => {
  const seen: string[] = []
  on('command.run', { command: 'rename' }, (_$, e) => {
    seen.push(e.args)
    return {}
  })
  return seen
}
const mine = (patch: Partial<ChatFile>): ChatFile =>
  Object.assign({ sessionId: 'me', name: 'Merge open PR', cwd: '/code/nightlight', startedAt: 1, nameSource: 'auto' }, patch)

test('a generated title gets its repo in front, once', async ($, on) => {
  withChats(on, [mine({})])
  const seen = renames(on)
  const clock = await startSession($, on, { HOME: '/home/me' })
  await clock.advance(2000)
  await clock.advance(2000)
  expect(seen).toEqual(['nightlight: Merge open PR'])
})

test('a title that opens with the repo does not repeat it', async ($, on) => {
  withChats(on, [mine({ name: 'Nightlight task planning' })])
  const seen = renames(on)
  const clock = await startSession($, on, { HOME: '/home/me' })
  await clock.advance(2000)
  expect(seen).toEqual(['nightlight: task planning'])
})

test('a slash command that names a repo titles the chat with that repo', async ($, on) => {
  withChats(on, [mine({ name: 'Review open PRs' })], ['/code/nightlight', '/code/rocket-jobs'])
  const seen = renames(on)
  const clock = await startSession($, on, { HOME: '/home/me' })
  await prompt($, '<command-message>review-prs</command-message> <command-name>/review-prs</command-name> <command-args>rocket-jobs overnight</command-args>')
  await clock.advance(2000)
  expect(seen).toEqual(['rocket-jobs: Review open PRs'])
})

test('a chat named for its prompt is titled from its transcript', async ($, on) => {
  const line = JSON.stringify({ type: 'ai-title', aiTitle: 'Lockfile basics', sessionId: 'me' }) + '\n'
  withChats(on, [mine({ name: 'what does a lockfile do?', nameSource: '' })], undefined, line)
  const seen = renames(on)
  const clock = await startSession($, on, { HOME: '/home/me' })
  await clock.advance(2000)
  expect(seen).toEqual([])
  await clock.advance(2000)
  await clock.advance(2000)
  expect(seen).toEqual(['nightlight: Lockfile basics'])
})

test('a chat below the repo folder gets the repo', async ($, on) => {
  withChats(on, [mine({ cwd: '/code/nightlight/docs/prd' })])
  const seen = renames(on)
  const clock = await startSession($, on, { HOME: '/home/me' })
  await clock.advance(2000)
  expect(seen).toEqual(['nightlight: Merge open PR'])
})

test('a chat outside any repo keeps its title', async ($, on) => {
  withChats(on, [mine({ cwd: '/home/me' })])
  const seen = renames(on)
  const clock = await startSession($, on, { HOME: '/home/me' })
  await clock.advance(2000)
  expect(seen).toEqual([])
})

test('a name the person set is left alone', async ($, on) => {
  withChats(on, [mine({ nameSource: 'user' })])
  const seen = renames(on)
  const clock = await startSession($, on, { HOME: '/home/me' })
  await clock.advance(2000)
  expect(seen).toEqual([])
})

test('a chat still working is titled later', async ($, on) => {
  withChats(on, [mine({ status: 'busy' })])
  const seen = renames(on)
  const clock = await startSession($, on, { HOME: '/home/me' })
  await clock.advance(2000)
  expect(seen).toEqual([])
})

test('with repoTitles off no title is touched', { options: { repoTitles: 'off' } }, async ($, on) => {
  withChats(on, [mine({})])
  const seen = renames(on)
  const clock = await startSession($, on, { HOME: '/home/me' })
  await clock.advance(2000)
  expect(seen).toEqual([])
})
