/**
 * Additional-root `@` completion tests. They drive the wrapped
 * `ctx.fileReferences.list` through a mocked Cordis context and a fake primary
 * provider, so the merge, absolute-path queries, indexing and teardown are
 * exercised without a browser or a running Harness.
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'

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
    async put(key, value) { store.set(key, structuredClone(value)) },
    async delete(key) { return store.delete(key) },
  }
}

/**
 * Build one mock Cordis context with a fake primary file-reference provider.
 * @param {object} options - workspace, live session, primary candidate function.
 * @returns {object} context plus inspection handles.
 */
function createContext({ workspace, session, primaryList }) {
  const services = {}
  const listeners = new Map()
  const disposals = []
  const store = new Map()
  const table = createTable(store)
  const fileReferences = {
    calls: [],
    async list(agent, query, signal) {
      this.calls.push({ agent, query })
      return primaryList(query, signal)
    },
  }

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
      registerWritableRoot: () => () => {},
    },
    systemPrompt: {
      getContextOrder: () => 110,
      context() {},
    },
    storageDomain: {
      async open() {
        return { table: () => table, close: async () => {} }
      },
    },
  }
  services.sessions = { get: id => (id === session.id ? session : undefined) }
  services.agents = { list: () => [{ session }] }
  services.fileReferences = fileReferences

  return {
    ctx,
    fileReferences,
    listeners,
    runDisposals() {
      for (const dispose of disposals.splice(0)) dispose()
    },
  }
}

test('multi-root @ completion: additional roots merge into the primary list', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-multi-root-refs-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  const primary = join(root, 'primary')
  const extra = join(root, 'extra')
  const nested = join(extra, 'src')
  await mkdir(primary)
  await mkdir(nested, { recursive: true })
  await writeFile(join(primary, 'primary.txt'), 'p')
  await writeFile(join(extra, 'root.txt'), 'r')
  await writeFile(join(nested, 'shared.txt'), 's')
  await mkdir(join(extra, 'node_modules'))
  await writeFile(join(extra, '.hidden.txt'), 'h')
  await symlink(join(root, 'outside.txt'), join(extra, 'link.txt'))
  await symlink(nested, join(extra, 'link-dir'))
  await writeFile(join(root, 'outside.txt'), 'o')

  const workspace = { id: 'w1', title: 'Primary', path: await realpath(primary) }
  const session = { id: 's1', header: { cwd: workspace.path } }
  const agent = { session }
  const harness = createContext({
    workspace,
    session,
    primaryList: (query) => {
      if (query === '') return [{ path: 'primary.txt', kind: 'file' }, { path: 'src', kind: 'directory' }]
      if (query === 'shared') return [{ path: 'shared-primary.txt', kind: 'file' }]
      return []
    },
  })
  apply(harness.ctx)
  const service = harness.ctx.get('multiRoot')
  await service.whenReady()
  await service.addRoot('w1', extra)

  const signal = new AbortController().signal
  const list = query => harness.fileReferences.list(agent, query, signal)
  const extraPath = (await realpath(extra)).replaceAll('\\', '/')

  // Empty query keeps the primary listing and appends each additional root.
  const empty = await list('')
  assert.deepEqual(empty.slice(0, 2), [
    { path: 'primary.txt', kind: 'file' },
    { path: 'src', kind: 'directory' },
  ])
  assert.deepEqual(empty.slice(2), [{ path: await realpath(extra), kind: 'directory' }])

  // A bare query searches the additional roots too, keeping absolute paths.
  const shared = await list('shared')
  assert.ok(shared.some(candidate => candidate.path === `${extraPath}/src/shared.txt`))
  assert.ok(shared.some(candidate => candidate.path === 'shared-primary.txt'))

  // An absolute trailing-slash query lists that additional directory live.
  const listed = await list(`${extraPath}/`)
  assert.deepEqual(new Set(listed.map(candidate => candidate.path)), new Set([
    `${extraPath}/root.txt`,
    `${extraPath}/src`,
  ]))
  assert.equal(listed.some(candidate => candidate.path.endsWith('node_modules')), false)
  assert.equal(listed.some(candidate => candidate.path.endsWith('.hidden.txt')), false)
  assert.equal(listed.some(candidate => candidate.path.endsWith('link.txt')), false)
  assert.equal(listed.some(candidate => candidate.path.endsWith('link-dir')), false)

  // Typing the parent of a root offers the root itself.
  const parent = await list(`${extraPath.slice(0, extraPath.lastIndexOf('/') + 1)}`)
  assert.ok(parent.some(candidate => candidate.path === extraPath && candidate.kind === 'directory'))

  // A root spelled without its trailing slash resolves to that root.
  const typedRoot = await list(extraPath)
  assert.ok(typedRoot.some(candidate => candidate.path === extraPath))

  // A relative directory query belongs to the primary provider alone.
  const relativeDir = await list('src/')
  assert.deepEqual(relativeDir, [])

  // Roots nested under the primary root or under another root are not listed twice.
  const insidePrimary = join(primary, 'sub')
  await mkdir(insidePrimary)
  await service.addRoot('w1', insidePrimary)
  await service.addRoot('w1', nested)
  const afterNested = await list('')
  const roots = afterNested.filter(candidate => candidate.kind === 'directory'
    && (candidate.path === extraPath || candidate.path.endsWith('/sub') || candidate.path.endsWith('/src')))
  assert.deepEqual(roots.map(candidate => candidate.path), [extraPath])

  // An unrelated absolute path offers nothing.
  assert.deepEqual(await list('/definitely-not-a-multi-root-xyz/'), [])

  // A tool result invalidates the settled index; a later query sees new files.
  await writeFile(join(nested, 'fresh.txt'), 'f')
  harness.listeners.get('session/event')[0](session, { type: 'tool/result' })
  await list('fresh')
  await new Promise(resolve => setTimeout(resolve, 80))
  const fresh = await list('fresh')
  assert.ok(fresh.some(candidate => candidate.path.endsWith('/src/fresh.txt')))

  // Disposal restores the original provider.
  const patched = harness.fileReferences.list
  harness.runDisposals()
  assert.notEqual(harness.fileReferences.list, patched)
  assert.equal(harness.fileReferences.list.name, 'list')
  const restored = await harness.fileReferences.list(agent, '', signal)
  assert.deepEqual(restored, [{ path: 'primary.txt', kind: 'file' }, { path: 'src', kind: 'directory' }])
})

test('multi-root @ completion: primary failures and cancellation keep extras useful', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-multi-root-refs-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  const primary = join(root, 'primary')
  const extra = join(root, 'extra')
  await mkdir(primary)
  await mkdir(extra)
  await writeFile(join(extra, 'only.txt'), 'x')

  const workspace = { id: 'w2', title: 'Primary', path: await realpath(primary) }
  const session = { id: 's2', header: { cwd: workspace.path } }
  const agent = { session }
  const harness = createContext({
    workspace,
    session,
    primaryList: (query) => {
      if (query === 'boom' || query.startsWith('/')) throw new Error('primary failed')
      if (query === 'slow') return new Promise(() => {})
      return []
    },
  })
  apply(harness.ctx)
  const service = harness.ctx.get('multiRoot')
  await service.whenReady()
  await service.addRoot('w2', extra)

  const signal = new AbortController().signal
  const extraPath = (await realpath(extra)).replaceAll('\\', '/')
  const survived = await harness.fileReferences.list(agent, `${extraPath}/`, signal)
  assert.deepEqual(survived, [{ path: `${extraPath}/only.txt`, kind: 'file' }])

  const controller = new AbortController()
  controller.abort(new Error('stopped'))
  await assert.rejects(
    () => harness.fileReferences.list(agent, '', controller.signal),
    /stopped/,
  )
})
