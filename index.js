/**
 * Multi-root workspaces — Host half.
 *
 * A DSH workspace is one directory. This plugin lets one workspace own extra
 * top-level folders that live anywhere on the host: the folders are recorded
 * durably per workspace, granted to every live session of that workspace as
 * additional writable roots, and reported to the model through a prompt
 * context entry. The browser half manages the folder list over a Typert
 * Remote facade reached through the shared `/api` channel.
 *
 * No DSH package is imported at runtime: the Host process resolves only Node
 * built-ins from this package, and every Harness capability is read through
 * the Cordis Context handed to `apply`.
 *
 * @module dsh-multi-root
 */

import { basename, isAbsolute, join, sep } from 'node:path'
import { readdir, realpath, stat } from 'node:fs/promises'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'multi-root'

/** Capabilities this plugin cannot work without. */
export const inject = ['storageDomain', 'sandboxPolicy', 'systemPrompt', 'workspaceRegistry']

/** Domain name on the storage backends; must match the backend's unit-name grammar. */
const DOMAIN_NAME = 'multi_root'

/** Table holding one `{ workspaceId, roots, updatedAt }` record per workspace. */
const TABLE_NAME = 'roots'

/** Upper bound on extra roots per workspace, keeping prompt context bounded. */
const MAX_ROOTS = 32

/** Upper bound on one directory listing returned to the explorer. */
const MAX_DIRECTORY_ENTRIES = 500

/** A business failure the HTTP layer maps to a status and code. */
export class MultiRootError extends Error {
  /**
   * @param {string} code - stable machine-readable failure code.
   * @param {string} message - operator/model readable description.
   */
  constructor(code, message) {
    super(message)
    this.name = 'MultiRootError'
    this.code = code
  }
}

/**
 * Validate one durable roots record at the storage boundary.
 * @param {unknown} value - stored JSON value.
 * @returns {{ workspaceId: string, roots: string[], updatedAt: string }} validated record.
 */
function parseRecord(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('multi-root: workspace roots record must be an object')
  }
  const { workspaceId, roots, updatedAt } = value
  if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
    throw new TypeError('multi-root: workspace roots record needs a non-empty workspaceId')
  }
  if (!Array.isArray(roots) || roots.some(root => typeof root !== 'string' || !isAbsolute(root))) {
    throw new TypeError('multi-root: workspace roots must be an array of absolute paths')
  }
  if (typeof updatedAt !== 'string') {
    throw new TypeError('multi-root: workspace roots record needs an updatedAt string')
  }
  return { workspaceId, roots: [...roots], updatedAt }
}

/**
 * The domain declaration opened through `ctx.storageDomain`. The facility only
 * needs the spec's identity and table schema, so the schema is the same
 * `parse`-shaped object zod would provide, without importing zod.
 */
const domainSpec = {
  name: DOMAIN_NAME,
  version: 1,
  invalidRecords: 'backup-and-skip',
  tables: { [TABLE_NAME]: { valueSchema: { parse: parseRecord } } },
}

/** The Unicode NUL character a path must never carry. */
const NUL = String.fromCharCode(0)

/**
 * Whether one canonical path is the root itself or sits below it.
 * @param {string} root - canonical root path.
 * @param {string} target - canonical candidate path.
 * @returns {boolean} containment verdict; Windows comparison is case-insensitive.
 */
function isPathUnder(root, target) {
  const normalize = process.platform === 'win32'
    ? value => value.toLowerCase()
    : value => value
  const base = normalize(root)
  const candidate = normalize(target)
  if (candidate === base) return true
  const prefix = base.endsWith(sep) ? base : base + sep
  return candidate.startsWith(prefix)
}

/**
 * Whether the stored directory currently exists as a directory.
 * @param {string} path - absolute path.
 * @returns {Promise<boolean>} live directory check.
 */
async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/**
 * Display label for one root: its final segment, or the whole spelling of a
 * filesystem root.
 * @param {string} path - absolute directory path.
 * @returns {string} short label.
 */
function rootLabel(path) {
  const label = basename(path).replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (label.length === 0) return path
  return label.length > 120 ? `${label.slice(0, 117)}…` : label
}

/**
 * Resolve and validate a directory the operator asked to add.
 * @param {string} input - path from the browser.
 * @returns {Promise<string>} canonical real path of an existing directory.
 * @throws {MultiRootError} `invalid-path` or `not-directory`.
 */
async function canonicalDirectory(input) {
  if (typeof input !== 'string' || !isAbsolute(input) || input.includes(NUL)) {
    throw new MultiRootError('invalid-path', 'the folder path must be an absolute path without NUL bytes')
  }
  let resolved
  try {
    resolved = await realpath(input)
  } catch (error) {
    throw new MultiRootError('invalid-path', `cannot resolve ${JSON.stringify(input)}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!(await isDirectory(resolved))) {
    throw new MultiRootError('not-directory', `${JSON.stringify(input)} is not a directory`)
  }
  return resolved
}

/**
 * Locate the workspace a session belongs to. Workspace membership is decided
 * by the immutable Session header cwd, exactly like `workspaceRegistry`.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string | undefined} cwd - session header cwd.
 * @returns {object | undefined} matching live workspace record.
 */
function workspaceForCwd(ctx, cwd) {
  if (typeof cwd !== 'string' || cwd.length === 0) return undefined
  try {
    return ctx.workspaceRegistry.list().find(workspace => workspace.path === cwd)
  } catch {
    // A registry that is not ready yet must never break prompt assembly.
    return undefined
  }
}

/**
 * Render the model-facing description of one session's multi-root workspace.
 * Empty text means the session is not in a workspace with extra roots, so the
 * provider contributes nothing.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {Map<string, string[]>} rootsByWorkspace - in-memory durable index.
 * @param {{ header: { cwd?: string } }} session - live session.
 * @returns {string} prompt context text.
 */
function promptText(ctx, rootsByWorkspace, session) {
  const workspace = workspaceForCwd(ctx, session.header.cwd)
  if (workspace === undefined) return ''
  const extras = rootsByWorkspace.get(workspace.id) ?? []
  if (extras.length === 0) return ''
  const folders = extras.map(root => `- ${rootLabel(root)}: ${JSON.stringify(root)}`).join('\n')
  return [
    'This workspace is multi-root: it contains several top-level folders that are not nested under one another.',
    `Primary workspace root (the file explorer root and the base for relative paths unless the working directory was changed): ${JSON.stringify(workspace.path)}`,
    'Additional roots (each becomes an additional writable directory when the file policy is workspace-write):',
    folders,
    'Use absolute paths in read, write, and edit; pass an additional root as glob or grep\'s `path`, or cd into it in bash. Do not copy or move these folders into the primary root, and do not assume relative paths resolve against an additional root.',
  ].join('\n')
}

/**
 * Register the plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 */
export function apply(ctx) {
  /** workspace id → canonical extra root paths */
  const rootsByWorkspace = new Map()
  /** session id → Map<root, disposer> for the live grants this plugin owns */
  const grants = new Map()
  /** serialized live-session synchronization, so root changes never interleave */
  let syncTail = Promise.resolve()
  /** serialized root mutations, so two adds cannot lose one another's write */
  let mutationTail = Promise.resolve()
  /** opened storage domain, when persistence is available */
  let domain
  /** whether this plugin fiber has been disposed */
  let disposed = false

  /**
   * Serialize one live-session synchronization.
   * @param {() => Promise<void>} task - synchronization work.
   * @returns {Promise<void>} settles after this task and every earlier one.
   */
  function enqueue(task) {
    const run = syncTail.then(task, task)
    syncTail = run.catch(() => {})
    return run
  }

  /**
   * Serialize one root mutation.
   * @template T
   * @param {() => Promise<T>} task - mutation work.
   * @returns {Promise<T>} settles after this task and every earlier one.
   */
  function serializeMutation(task) {
    const run = mutationTail.then(task, task)
    mutationTail = run.catch(() => {})
    return run
  }

  ctx.effect(() => () => {
    disposed = true
    const open = domain
    domain = undefined
    if (open !== undefined) void open.close().catch(() => {})
    for (const perSession of grants.values()) {
      for (const dispose of perSession.values()) {
        try {
          dispose()
        } catch {
          // A disposed agent context may already have released the grant.
        }
      }
    }
    grants.clear()
  }, 'multi-root: release grants and storage')

  const ready = (async () => {
    /**
     * Open the domain, waiting out a previous plugin generation's close.
     * @param {number} attempt - retry count.
     * @returns {Promise<object>} opened domain.
     */
    async function openDomain(attempt = 0) {
      try {
        return await ctx.storageDomain.open(domainSpec)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
        if (attempt < 5 && (code === 'already-open' || message.includes('already open'))) {
          await new Promise(resolve => setTimeout(resolve, 100))
          return openDomain(attempt + 1)
        }
        throw error
      }
    }

    try {
      const opened = await openDomain()
      if (disposed) {
        await opened.close()
        return
      }
      domain = opened
      const table = opened.table(TABLE_NAME)
      for (const [workspaceId, record] of table.entries()) {
        rootsByWorkspace.set(workspaceId, [...new Set(record.roots)])
      }
      // Stale records for deleted workspaces are retained: the registry is the
      // authority for existence, and removing them here could race its own
      // asynchronous initialization. They are invisible to every view.
    } catch (error) {
      // The feature keeps working for this process; only durability is lost.
      console.warn('[dsh-multi-root] persistent root storage is unavailable; roots will not survive a restart:', error)
    }
  })()

  /**
   * Write one workspace's extra roots durably, then publish them in memory.
   * @param {string} workspaceId - workspace identity.
   * @param {string[]} roots - complete canonical extra root list.
   * @returns {Promise<void>} resolution after durability.
   */
  async function persist(workspaceId, roots) {
    if (roots.length === 0) {
      if (domain !== undefined) await domain.table(TABLE_NAME).delete(workspaceId)
      rootsByWorkspace.delete(workspaceId)
      return
    }
    if (domain !== undefined) {
      await domain.table(TABLE_NAME).put(workspaceId, {
        workspaceId,
        roots: [...roots],
        updatedAt: new Date().toISOString(),
      })
    }
    rootsByWorkspace.set(workspaceId, [...roots])
  }

  /**
   * Project one live workspace into the browser-facing view.
   * @param {object} workspace - registry-owned Workspace.
   * @returns {Promise<object>} workspace view with roots.
   */
  async function workspaceView(workspace) {
    const extras = rootsByWorkspace.get(workspace.id) ?? []
    const [primaryExists, ...extraExists] = await Promise.all([
      isDirectory(workspace.path),
      ...extras.map(root => isDirectory(root)),
    ])
    return {
      workspaceId: workspace.id,
      title: workspace.title,
      path: workspace.path,
      exists: primaryExists,
      roots: [
        { path: workspace.path, name: rootLabel(workspace.path), primary: true, exists: primaryExists },
        ...extras.map((root, index) => ({
          path: root,
          name: rootLabel(root),
          primary: false,
          exists: extraExists[index],
        })),
      ],
    }
  }

  /**
   * Project every registered workspace.
   * @returns {Promise<object[]>} workspace views in registry order.
   */
  async function listWorkspaces() {
    await ready
    return Promise.all(ctx.workspaceRegistry.list().map(workspaceView))
  }

  /**
   * Resolve one workspace or fail with the wire code the client understands.
   * @param {string} workspaceId - workspace identity.
   * @returns {object} registry-owned Workspace.
   */
  function requireWorkspace(workspaceId) {
    if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
      throw new MultiRootError('workspace-not-found', 'a workspace id is required')
    }
    const workspace = ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      throw new MultiRootError('workspace-not-found', `no workspace is registered for ${JSON.stringify(workspaceId)}`)
    }
    return workspace
  }

  /**
   * Add one folder to a workspace and grant it to that workspace's live sessions.
   * @param {string} workspaceId - target workspace.
   * @param {string} path - absolute existing directory.
   * @returns {Promise<{ added: boolean, workspace: object }>} outcome and fresh view.
   */
  async function addRoot(workspaceId, path) {
    return serializeMutation(() => addRootUnlocked(workspaceId, path))
  }

  /**
   * The body of {@link addRoot}, running inside the mutation chain.
   * @param {string} workspaceId - target workspace.
   * @param {string} path - absolute existing directory.
   * @returns {Promise<{ added: boolean, workspace: object }>} outcome and fresh view.
   */
  async function addRootUnlocked(workspaceId, path) {
    await ready
    const workspace = requireWorkspace(workspaceId)
    const canonical = await canonicalDirectory(path)
    const current = rootsByWorkspace.get(workspaceId) ?? []
    if (canonical === workspace.path || current.includes(canonical)) {
      return { added: false, workspace: await workspaceView(workspace) }
    }
    if (current.length >= MAX_ROOTS) {
      throw new MultiRootError('too-many-roots', `a workspace can hold at most ${MAX_ROOTS} additional roots`)
    }
    await persist(workspaceId, [...current, canonical])
    await syncLiveAgents()
    return { added: true, workspace: await workspaceView(workspace) }
  }

  /**
   * Remove one folder from a workspace and revoke its grant from live sessions.
   * @param {string} workspaceId - target workspace.
   * @param {string} path - the stored root path (canonical form from the view).
   * @returns {Promise<{ removed: boolean, workspace: object }>} outcome and fresh view.
   */
  async function removeRoot(workspaceId, path) {
    return serializeMutation(() => removeRootUnlocked(workspaceId, path))
  }

  /**
   * The body of {@link removeRoot}, running inside the mutation chain.
   * @param {string} workspaceId - target workspace.
   * @param {string} path - the stored root path (canonical form from the view).
   * @returns {Promise<{ removed: boolean, workspace: object }>} outcome and fresh view.
   */
  async function removeRootUnlocked(workspaceId, path) {
    await ready
    const workspace = requireWorkspace(workspaceId)
    const current = rootsByWorkspace.get(workspaceId) ?? []
    const wanted = current.indexOf(path)
    let index = wanted
    if (index === -1 && typeof path === 'string' && isAbsolute(path)) {
      // A missing directory cannot be realpath'd, so accept either spelling.
      try {
        index = current.indexOf(await realpath(path))
      } catch {
        index = -1
      }
    }
    if (index === -1) {
      return { removed: false, workspace: await workspaceView(workspace) }
    }
    const next = current.filter((_, at) => at !== index)
    await persist(workspaceId, next)
    await syncLiveAgents()
    return { removed: true, workspace: await workspaceView(workspace) }
  }

  /**
   * List one directory below any root of a workspace for the browser explorer.
   * @param {string} workspaceId - workspace whose roots bound the listing.
   * @param {string} path - absolute directory path.
   * @returns {Promise<{ path: string, entries: object[], truncated: boolean }>} listing.
   */
  async function listRootDirectory(workspaceId, path) {
    await ready
    const workspace = requireWorkspace(workspaceId)
    if (typeof path !== 'string' || !isAbsolute(path) || path.includes(NUL)) {
      throw new MultiRootError('invalid-path', 'the folder path must be an absolute path without NUL bytes')
    }
    let canonical
    try {
      canonical = await realpath(path)
    } catch (error) {
      throw new MultiRootError('invalid-path', `cannot resolve ${JSON.stringify(path)}: ${error instanceof Error ? error.message : String(error)}`)
    }
    let info
    try {
      info = await stat(canonical)
    } catch (error) {
      throw new MultiRootError('unreadable', `cannot read ${JSON.stringify(path)}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (!info.isDirectory()) {
      throw new MultiRootError('not-directory', `${JSON.stringify(path)} is not a directory`)
    }
    const roots = [workspace.path, ...(rootsByWorkspace.get(workspaceId) ?? [])]
    if (!roots.some(root => isPathUnder(root, canonical))) {
      throw new MultiRootError('outside-root', `${JSON.stringify(path)} is outside this workspace's roots`)
    }
    let dirents
    try {
      dirents = await readdir(canonical, { withFileTypes: true })
    } catch (error) {
      throw new MultiRootError('unreadable', `cannot read ${JSON.stringify(path)}: ${error instanceof Error ? error.message : String(error)}`)
    }
    dirents.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
    const truncated = dirents.length > MAX_DIRECTORY_ENTRIES
    const entries = await Promise.all(dirents.slice(0, MAX_DIRECTORY_ENTRIES).map(async (dirent) => {
      const child = join(canonical, dirent.name)
      let type = dirent.isDirectory() ? 'directory' : dirent.isFile() ? 'file' : 'other'
      // A final symlink is followed only when the target stays inside one of
      // this workspace's roots, and only directories stay usable: the standard
      // preview refuses a symlinked file by design, and a link leaving the
      // roots could not be listed anyway.
      if (dirent.isSymbolicLink()) {
        try {
          const target = await realpath(child)
          const contained = roots.some(root => isPathUnder(root, target))
          type = contained && (await stat(target)).isDirectory() ? 'directory' : 'other'
        } catch {
          type = 'other'
        }
      }
      return {
        name: dirent.name,
        path: child,
        type,
        hidden: dirent.name.startsWith('.'),
      }
    }))
    return { path: canonical, entries, truncated }
  }

  /**
   * Bring one live session's writable-root grants in line with the registry.
   * @param {{ session: { id: string, header: { cwd?: string } } }} agent - live agent.
   * @returns {Promise<void>} resolution after grants settle.
   */
  async function syncAgent(agent) {
    if (disposed) return
    const session = agent.session
    const workspace = workspaceForCwd(ctx, session.header.cwd)
    const desired = new Set(workspace === undefined ? [] : rootsByWorkspace.get(workspace.id) ?? [])
    let perSession = grants.get(session.id)
    if (perSession === undefined) {
      perSession = new Map()
      grants.set(session.id, perSession)
    }
    for (const [root, dispose] of [...perSession]) {
      if (desired.has(root)) continue
      try {
        dispose()
      } catch {
        // The grant may already be released with its agent context.
      }
      perSession.delete(root)
    }
    if (workspace === undefined) return
    for (const root of desired) {
      if (perSession.has(root)) continue
      if (!(await isDirectory(root))) continue
      try {
        perSession.set(root, ctx.sandboxPolicy.registerWritableRoot(session, root))
      } catch (error) {
        console.warn(`[dsh-multi-root] cannot grant ${JSON.stringify(root)} to session ${session.id}:`, error)
      }
    }
  }

  /**
   * Synchronize every live agent, used after a root change and at startup.
   * @returns {Promise<void>} resolution after all agents settle.
   */
  async function syncLiveAgents() {
    const agents = ctx.get('agents')
    if (agents === undefined || typeof agents.list !== 'function') return
    for (const agent of agents.list()) {
      await syncAgent(agent)
    }
  }

  // Model context: one entry next to the sandbox policy, materialized as a
  // durable user-role snapshot at each assembly and therefore refreshed when
  // the roots change between steps.
  ctx.systemPrompt.context({
    name: 'multi-root:workspace-roots',
    order: ctx.systemPrompt.getContextOrder('SANDBOX_POLICY') + 1,
    required: true,
    interpolate: false,
    text: (context) => {
      const agent = context.agent
      return agent === undefined ? '' : promptText(ctx, rootsByWorkspace, agent.session)
    },
  })

  // A live agent starts with no grants; install them before its first step.
  ctx.on('agent/created', ({ agent }) => enqueue(async () => {
    await ready
    await syncAgent(agent)
  }).catch((error) => {
    console.warn('[dsh-multi-root] cannot initialize a session grant:', error)
  }))

  ctx.on('agent/disposed', ({ agent }) => {
    const perSession = grants.get(agent.session.id)
    if (perSession === undefined) return
    for (const dispose of perSession.values()) {
      try {
        dispose()
      } catch {
        // Already released.
      }
    }
    grants.delete(agent.session.id)
  })

  // Sessions that were already live when this plugin activated need their
  // grants too, once the Agent registry is reachable.
  ctx.inject(['agents'], (scope) => {
    scope.effect(() => {
      void enqueue(async () => {
        await ready
        await syncLiveAgents()
      }).catch((error) => {
        console.warn('[dsh-multi-root] cannot initialize existing session grants:', error)
      })
      return () => {}
    }, 'multi-root: initialize live sessions')
  })

  // ---- browser-facing RPC channel ---------------------------------------------

  /**
   * Current workspace for one session id, when the session is still live.
   * @param {string | null} sessionId - request session identity.
   * @returns {string | null} matching workspace id.
   */
  function currentWorkspaceId(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return null
    const sessions = ctx.get('sessions')
    const session = sessions === undefined ? undefined : sessions.get(sessionId)
    const workspace = session === undefined ? undefined : workspaceForCwd(ctx, session.header.cwd)
    return workspace === undefined ? null : workspace.id
  }

  /**
   * Full browser state: every workspace, plus the caller's current workspace.
   * @param {string | null} sessionId - caller session, when any.
   * @returns {Promise<object>} state response.
   */
  async function stateFor(sessionId) {
    return {
      workspaces: await listWorkspaces(),
      currentWorkspaceId: currentWorkspaceId(sessionId),
    }
  }

  /**
   * Turn one thrown failure into the Connection channel's result envelope.
   * @param {unknown} error - thrown failure.
   * @returns {object} failed channel result.
   */
  function channelFailure(error) {
    const code = error instanceof MultiRootError ? error.code : 'internal'
    if (code === 'internal') console.warn('[dsh-multi-root] channel request failed:', error)
    return {
      ok: false,
      error: {
        code,
        message: error instanceof Error ? error.message : String(error),
        details: {},
      },
    }
  }

  /**
   * Run one Remote operation and wrap its outcome for the browser.
   * @template T
   * @param {() => Promise<T>} work - operation body.
   * @returns {Promise<object>} success or failure envelope.
   */
  async function remoteCall(work) {
    try {
      return { ok: true, value: await work() }
    } catch (error) {
      return channelFailure(error)
    }
  }

  // The browser half reaches this facade through the shared `/api` Typert
  // channel, which both the served Web page and the Desktop shell carry. The
  // SRC marker below is enough for the Gateway to resolve the methods; no
  // generated client contribution or custom HTTP route is involved.
  class MultiRootRemoteService {
    constructor() {
      this.typertRemote = {
        service: this,
        serviceKey: 'multiRootRemote',
        namespace: 'multiRoot',
      }
    }

    /**
     * @param {string | null} sessionId - caller session, when any.
     * @returns {Promise<object>} enveloped workspace state.
     */
    async state(sessionId) {
      return remoteCall(() => stateFor(sessionId))
    }

    /**
     * @param {string} workspaceId - target workspace.
     * @param {string} path - absolute folder path.
     * @param {string | null} sessionId - caller session, when any.
     * @returns {Promise<object>} enveloped add outcome + fresh state.
     */
    async add(workspaceId, path, sessionId) {
      return remoteCall(async () => ({
        ...await addRoot(workspaceId, path),
        ...await stateFor(sessionId),
      }))
    }

    /**
     * @param {string} workspaceId - workspace whose roots bound the listing.
     * @param {string} path - absolute directory path.
     * @returns {Promise<object>} enveloped directory listing.
     */
    async list(workspaceId, path) {
      return remoteCall(() => listRootDirectory(workspaceId, path))
    }

    /**
     * @param {string} workspaceId - target workspace.
     * @param {string} path - stored root path.
     * @param {string | null} sessionId - caller session, when any.
     * @returns {Promise<object>} enveloped remove outcome + fresh state.
     */
    async remove(workspaceId, path, sessionId) {
      return remoteCall(async () => ({
        ...await removeRoot(workspaceId, path),
        ...await stateFor(sessionId),
      }))
    }
  }

  // Protocol marker read by the Gateway's SRC resolver: one direct endpoint per
  // public method, in declaration order.
  Object.defineProperty(MultiRootRemoteService.prototype, '@deepseek-ai/dsh-typert-protocol/remote-methods', {
    value: {
      version: 1,
      methods: [
        { method: 'state', invocation: { kind: 'direct' } },
        { method: 'add', invocation: { kind: 'direct' } },
        { method: 'remove', invocation: { kind: 'direct' } },
        { method: 'list', invocation: { kind: 'direct' } },
      ],
    },
    configurable: true,
  })

  ctx.provide('multiRootRemote', new MultiRootRemoteService())

  // The service other plugins (or an inspection tool) can read. Keeping the
  // same operations behind it means the browser facade and any future caller
  // share one implementation.
  ctx.provide('multiRoot', {
    listWorkspaces,
    addRoot,
    removeRoot,
    promptTextFor: (session) => promptText(ctx, rootsByWorkspace, session),
    whenReady: () => ready,
  })
}