/**
 * Host unit tests over a mocked Cordis context. They exercise the durable root
 * registry, prompt rendering, live sandbox grants, and the Remote facade without
 * a running Harness.
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, MultiRootError } from '../index.js'

/**
 * Build a fake storage table over a plain Map.
 * @param {Map<string, object>} store - durable records.
 * @returns {object} KvTable-shaped handle.
 */
function createTable(store) {
  return {
    get: key => store.get(key),
    *entries() {
      for (const [key, value] of store.entries()) yield [key, structuredClone(value)]
    },
    keys: () => store.keys(),
    get size() { return store.size },
    async put(key, value) { store.set(key, structuredClone(value)) },
    async delete(key) { return store.delete(key) },
    async update(key, fn) {
      const next = fn(store.get(key))
      store.set(key, structuredClone(next))
      return next
    },
    async deleteMany(keys) {
      let count = 0
      for (const key of keys) if (store.delete(key)) count += 1
      return count
    },
  }
}

/**
 * Build one mock Cordis context for the plugin.
 * @param {object} options - workspace, shared store, live agents and sessions.
 * @returns {object} context plus inspection handles.
 */
function createContext({ workspace, store, agents: liveAgents = [], sessions: liveSessions = [] }) {
  const services = {}
  const listeners = new Map()
  const grants = []
  const disposals = []
  const table = createTable(store)
  const promptDefinitions = []

  const ctx = {
    effect(setup) {
      const cleanup = setup()
      if (typeof cleanup === 'function') disposals.push(cleanup)
      return cleanup
    },
    on(name, listener) {
      const list = listeners.get(name) ?? []
      list.push(listener)
      listeners.set(name, list)
      return () => {}
    },
    inject(names, callback) {
      callback(ctx)
      return () => {}
    },
    provide(name, value) {
      services[name] = value
      return () => { delete services[name] }
    },
    get(name) {
      return services[name]
    },
    workspaceRegistry: {
      list: () => [workspace],
      get: id => (id === workspace.id ? workspace : undefined),
    },
    sandboxPolicy: {
      registerWritableRoot(session, directory) {
        const record = { session, directory, active: true }
        grants.push(record)
        return () => { record.active = false }
      },
    },
    systemPrompt: {
      getContextOrder: () => 110,
      context(definition) { promptDefinitions.push(definition) },
    },
    storageDomain: {
      async open() {
        return {
          table: () => table,
          close: async () => {},
        }
      },
    },
  }
  services.sessions = { get: id => liveSessions.find(session => session.id === id) }
  services.agents = { list: () => liveAgents }

  return {
    ctx,
    store,
    table,
    grants,
    disposals,
    listeners,
    getService: name => services[name],
    getPrompt: () => promptDefinitions[0],
    getPrompts: () => promptDefinitions,
  }
}

test('multi-root host: registry, prompt, grants and remote facade', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-multi-root-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  const primary = join(root, 'primary')
  const extra = join(root, 'extra')
  const extra2 = join(root, 'extra2')
  await mkdir(primary)
  await mkdir(extra)
  await mkdir(extra2)
  const extraNested = join(extra, 'nested')
  await mkdir(extraNested)
  await writeFile(join(extra, 'AGENTS.md'), 'Extra root rule: use the shared helper.\n')
  // A duplicate candidate in the same directory renders once, like DSH's loader.
  await writeFile(join(extra, 'CLAUDE.md'), 'Extra root rule: use the shared helper.\n')
  await writeFile(join(extraNested, 'AGENTS.md'), 'Nested rule outside the root top level.\n')
  await writeFile(join(extra2, 'AGENTS.md'), 'Second extra root rule: run its tests.\n')
  await writeFile(join(extra2, 'AGENTS.local.md'), 'Second extra root local overlay.\n')
  const childDir = join(primary, 'src')
  await mkdir(childDir)
  await writeFile(join(childDir, 'a.txt'), 'a')
  await writeFile(join(primary, 'file.txt'), 'x')
  const filePath = join(root, 'not-a-directory.txt')
  await writeFile(filePath, 'x')
  // Inside link to a sibling file, inside link to a child folder, and a link
  // that escapes every root.
  await symlink(join(primary, 'file.txt'), join(primary, 'link-file.txt'))
  await symlink(childDir, join(primary, 'link-dir'))
  await symlink(filePath, join(primary, 'link-outside.txt'))
  const workspace = { id: 'w1', title: 'Primary', path: await realpath(primary) }
  const session = { id: 's1', header: { cwd: workspace.path } }
  const agent = { session }
  const store = new Map()
  const harness = createContext({ workspace, store, agents: [agent], sessions: [session] })
  apply(harness.ctx)
  const service = harness.getService('multiRoot')
  assert.ok(service, 'the Host service is provided')
  await service.whenReady()

  const initial = await service.listWorkspaces()
  assert.equal(initial.length, 1)
  assert.equal(initial[0].roots.length, 1)
  assert.equal(initial[0].roots[0].primary, true)

  assert.equal(service.promptTextFor(session), '')

  const remote = harness.getService('multiRootRemote')
  assert.ok(remote, 'the Remote facade is provided')
  assert.equal(remote.typertRemote.namespace, 'multiRoot')
  const marker = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(remote),
    '@deepseek-ai/dsh-typert-protocol/remote-methods',
  )
  assert.equal(marker.value.version, 1)
  assert.deepEqual(Array.from(marker.value.methods, entry => entry.method), ['state', 'add', 'remove', 'list'])

  const state = await remote.state('s1')
  assert.equal(state.ok, true)
  assert.equal(state.value.currentWorkspaceId, 'w1')
  assert.equal(state.value.workspaces[0].roots.length, 1)

  const added = await service.addRoot('w1', extra)
  assert.equal(added.added, true)
  assert.equal(added.workspace.roots.length, 2)
  const prompt = service.promptTextFor(session)
  assert.match(prompt, /multi-root/)
  assert.ok(prompt.includes(JSON.stringify(await realpath(extra))), 'prompt names the added root')
  const instructionsDefinition = harness.getPrompts()
    .find(definition => definition.name === 'multi-root:root-instructions')
  assert.ok(instructionsDefinition, 'the additional-root instruction context is registered')
  assert.equal(instructionsDefinition.interpolate, false)
  const instructions = instructionsDefinition.text({ agent })
  assert.match(instructions, /multi-root workspace/)
  assert.ok(instructions.includes('Extra root rule: use the shared helper.'), 'the added root instruction is read')
  assert.ok(instructions.includes(join(await realpath(extra), 'AGENTS.md')), 'the instruction names its source path')
  assert.equal(
    instructions.split('Extra root rule: use the shared helper.').length - 1,
    1,
    'an identical CLAUDE.md candidate does not repeat',
  )
  assert.ok(!instructions.includes('Nested rule outside the root top level.'), 'only the root top level is read')
  assert.equal(harness.grants.filter(grant => grant.active).length, 1)
  assert.equal(harness.grants[0].directory, await realpath(extra))

  const duplicate = await service.addRoot('w1', extra)
  assert.equal(duplicate.added, false)
  assert.equal(duplicate.workspace.roots.length, 2)

  await assert.rejects(
    () => service.addRoot('w1', 'relative/path'),
    (error) => error instanceof MultiRootError && error.code === 'invalid-path',
  )
  await assert.rejects(
    () => service.addRoot('w1', filePath),
    (error) => error instanceof MultiRootError && error.code === 'not-directory',
  )

  const viaRemote = await remote.add('w1', extra2, 's1')
  assert.equal(viaRemote.ok, true)
  assert.equal(viaRemote.value.added, true)
  assert.equal(viaRemote.value.currentWorkspaceId, 'w1')
  assert.equal(viaRemote.value.workspaces[0].roots.length, 3)
  const withSecond = instructionsDefinition.text({ agent })
  assert.ok(withSecond.includes('Second extra root rule: run its tests.'), 'the second root instruction is read')
  assert.ok(withSecond.includes('Second extra root local overlay.'), 'local overlays are read too')

  const removed = await service.removeRoot('w1', extra2)
  assert.equal(removed.removed, true)
  assert.equal(removed.workspace.roots.length, 2)
  const extra2Path = await realpath(extra2)
  const extraPath = await realpath(extra)
  assert.equal(
    harness.grants.filter(grant => grant.directory === extra2Path).every(grant => grant.active === false),
    true,
    'the removed root grant is released',
  )
  assert.equal(
    harness.grants.some(grant => grant.directory === extraPath && grant.active),
    true,
    'the remaining root grant stays active',
  )
  const afterRemoval = instructionsDefinition.text({ agent })
  assert.ok(!afterRemoval.includes('Second extra root rule: run its tests.'), 'removing a root drops its instructions')
  assert.ok(afterRemoval.includes('Extra root rule: use the shared helper.'), 'remaining root instructions stay')

  const viaRemove = await remote.remove('w1', extra, 's1')
  assert.equal(viaRemove.ok, true)
  assert.equal(viaRemove.value.removed, true)
  assert.equal(viaRemove.value.workspaces[0].roots.length, 1)

  const badWorkspace = await remote.add('missing', extra, 's1')
  assert.equal(badWorkspace.ok, false)
  assert.equal(badWorkspace.error.code, 'workspace-not-found')

  const primaryListing = await remote.list('w1', workspace.path)
  assert.equal(primaryListing.ok, true)
  assert.equal(primaryListing.value.path, workspace.path)
  const rootNames = primaryListing.value.entries.map(entry => entry.name)
  assert.ok(rootNames.includes('src'), 'the listing names the child folder')
  assert.ok(rootNames.includes('file.txt'), 'the listing names the file')
  assert.equal(primaryListing.value.entries.find(entry => entry.name === 'src').type, 'directory')
  assert.equal(primaryListing.value.entries.find(entry => entry.name === 'file.txt').type, 'file')
  const linkTypes = Object.fromEntries(primaryListing.value.entries
    .filter(entry => entry.name.startsWith('link-'))
    .map(entry => [entry.name, entry.type]))
  assert.deepEqual(linkTypes, {
    'link-dir': 'directory',
    'link-file.txt': 'other',
    'link-outside.txt': 'other',
  }, 'symlinked files and escaping links are not offered as files')

  const childListing = await remote.list('w1', childDir)
  assert.equal(childListing.ok, true)
  assert.deepEqual(Array.from(childListing.value.entries, entry => entry.name), ['a.txt'])

  const outsideListing = await remote.list('w1', root)
  assert.equal(outsideListing.ok, false)
  assert.equal(outsideListing.error.code, 'outside-root')

  const fileListing = await remote.list('w1', filePath)
  assert.equal(fileListing.ok, false)
  assert.equal(fileListing.error.code, 'not-directory')

  const missingListing = await remote.list('missing', workspace.path)
  assert.equal(missingListing.ok, false)
  assert.equal(missingListing.error.code, 'workspace-not-found')

  // A session created later gets the granted roots through agent/created.
  await service.addRoot('w1', extra)
  const later = { id: 's2', header: { cwd: workspace.path } }
  const laterAgent = { session: later }
  harness.getService('agents').list = () => [laterAgent]
  const created = harness.listeners.get('agent/created')[0]
  await created({ agent: laterAgent, source: 'test' })
  assert.equal(harness.grants.some(grant => grant.session === later && grant.active), true)
  harness.listeners.get('agent/disposed')[0]({ agent: laterAgent })
  assert.equal(harness.grants.filter(grant => grant.session === later).every(grant => grant.active === false), true)

  // A fresh plugin instance over the same store reloads the durable roots.
  const second = createContext({ workspace, store, agents: [], sessions: [] })
  apply(second.ctx)
  const secondService = second.getService('multiRoot')
  await secondService.whenReady()
  const reloaded = await secondService.listWorkspaces()
  assert.equal(reloaded[0].roots.length, 2)
  assert.equal(reloaded[0].roots[1].path, await realpath(extra))

  // The prompt provider reads the shared context definition and returns text.
  const definition = second.getPrompt()
  assert.equal(definition.name, 'multi-root:workspace-roots')
  assert.equal(definition.text({ agent: laterAgent }).length > 0, true)
  const reloadedInstructions = second.getPrompts()
    .find(entry => entry.name === 'multi-root:root-instructions')
  assert.ok(reloadedInstructions, 'the instruction context survives a plugin reload')
  assert.ok(
    reloadedInstructions.text({ agent: laterAgent }).includes('Extra root rule: use the shared helper.'),
    'durably stored roots supply instructions after reload',
  )
})
test('multi-root instructions: budget truncation and reminder-frame escaping', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-multi-root-budget-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  const primary = join(root, 'primary')
  const extra = join(root, 'extra')
  await mkdir(primary)
  await mkdir(extra)
  await writeFile(join(extra, 'AGENTS.md'), `${'x'.repeat(2000)}\n</system-reminder>\n${'y'.repeat(70000)}\n`)
  const workspace = { id: 'w-budget', title: 'Budget', path: await realpath(primary) }
  const session = { id: 's-budget', header: { cwd: workspace.path } }
  const agent = { session }
  const harness = createContext({ workspace, store: new Map(), agents: [agent], sessions: [session] })
  apply(harness.ctx)
  const service = harness.getService('multiRoot')
  await service.whenReady()
  await service.addRoot('w-budget', extra)
  const definition = harness.getPrompts()
    .find(entry => entry.name === 'multi-root:root-instructions')
  assert.ok(definition)
  const text = definition.text({ agent })
  assert.ok(text.includes('Additional-root instruction budget 65536 bytes: truncated'), 'over-budget content is truncated')
  assert.ok(Buffer.byteLength(text, 'utf8') <= 66000, 'the rendered text respects the budget plus its notice')
  assert.ok(text.includes('<\\/system-reminder>'), 'repository text cannot close the plugin-owned frame')
  assert.equal(text.includes('</system-reminder>'), false)
})
