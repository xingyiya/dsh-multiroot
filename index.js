/**
 * Multi-root workspaces — Host half.
 *
 * A DSH workspace is one directory. This plugin lets one workspace own extra
 * top-level folders that live anywhere on the host: the folders are recorded
 * durably per workspace, granted to every live session of that workspace as
 * additional writable roots, and reported to the model through a prompt
 * context entry. It also extends `@` file completion with absolute-path
 * candidates from those additional roots. The browser half manages the folder
 * list over a Typert Remote facade reached through the shared `/api` channel.
 *
 * No DSH package is imported at runtime: the Host process resolves only Node
 * built-ins from this package, and every Harness capability is read through
 * the Cordis Context handed to `apply`.
 *
 * @module dsh-multi-root
 */

import { createHash } from 'node:crypto'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import { readFileSync, statSync } from 'node:fs'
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

/** Upper bound on the candidates one `@` query returns for additional roots. */
const REFERENCE_MAX_RESULTS = 30

/** Upper bound on the entries indexed across a workspace's additional roots. */
const REFERENCE_MAX_ENTRIES = 20000

/** Upper bound on directories visited while building one additional-root index. */
const REFERENCE_MAX_DIRECTORIES = 2000

/** Wall-clock budget for building one additional-root index. */
const REFERENCE_INDEX_DEADLINE_MS = 2000

/** How long an additional-root index stays fresh before a background rebuild. */
const REFERENCE_INDEX_TTL_MS = 10000

/**
 * Instruction file names DSH loads from a workspace directory. They mirror the
 * shipped `dsh-agent-instructions` defaults: base names, then local overlays.
 */
const INSTRUCTION_BASE_FILES = ['AGENTS.md', 'CLAUDE.md']

/** Local overlay instruction names loaded after the base names. */
const INSTRUCTION_LOCAL_FILES = ['AGENTS.local.md', 'CLAUDE.local.md']

/** Cap on one instruction source file, matching the shipped loader's default. */
const INSTRUCTION_MAX_SOURCE_BYTES = 1024 * 1024

/** Cap on the additional-root instruction text in one runtime-context snapshot. */
const INSTRUCTION_MAX_BYTES = 65536

/** How long a rendered additional-root instruction text stays fresh before re-reading. */
const INSTRUCTION_RECHECK_MS = 10000

/**
 * Directory basenames omitted from `@` completion across additional roots.
 * They mirror the shipped local provider's defaults so primary and additional
 * roots hide the same noise.
 */
const REFERENCE_EXCLUDED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'target',
  '.next',
  '.nuxt',
  '.turbo',
  '.venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.gradle',
])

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

// ---- additional-root @file completion ---------------------------------------

/**
 * Host-native path spelling as the `/`-separated text references use.
 * @param {string} path - host path.
 * @returns {string} the same path with `/` separators.
 */
function wirePath(path) {
  return sep === '/' ? path : path.split(sep).join('/')
}

/**
 * `/`-separated reference text as a host-native path.
 * @param {string} path - reference path.
 * @returns {string} the same path with the host separator.
 */
function nativePath(path) {
  return sep === '/' ? path : path.split('/').join(sep)
}

/**
 * Whether a reference query names an absolute host path in either spelling.
 * @param {string} path - query text with `/` separators.
 * @returns {boolean} absolute verdict.
 */
function isWireAbsolute(path) {
  return path.startsWith('/') || /^[A-Za-z]:\//.test(path)
}

/**
 * Final segment of one `/`-separated path.
 * @param {string} path - reference path.
 * @returns {string} the final segment, or the whole spelling for a root.
 */
function pathName(path) {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

/**
 * Trim trailing separators while preserving filesystem and drive roots.
 * @param {string} path - reference path with `/` separators.
 * @returns {string} the root spelling without redundant trailing separators.
 */
function trimWireRoot(path) {
  const trimmed = path.replace(/\/+$/, '')
  if (trimmed === '') return '/'
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}/`
  return trimmed
}

/**
 * Join one relative entry onto a `/`-separated root or directory.
 * @param {string} base - trimmed absolute directory.
 * @param {string} relative - relative entry path.
 * @returns {string} the absolute candidate path.
 */
function joinWire(base, relative) {
  if (relative === '') return base
  return base.endsWith('/') ? `${base}${relative}` : `${base}/${relative}`
}

/**
 * Whether one query ranks hidden paths too.
 * @param {string} key - root-relative scoring key.
 * @param {string} query - typed path text.
 * @returns {boolean} visibility verdict.
 */
function referenceVisible(key, query) {
  if (query.startsWith('.') || query.includes('/.')) return true
  return !key.split('/').some(segment => segment.startsWith('.'))
}

/**
 * Subsequence deficit used as the weakest match tier, mirroring the shipped
 * local provider so both namespaces order candidates the same way.
 * @param {string} target - lowercased scoring key.
 * @param {string} query - lowercased query.
 * @returns {number | undefined} score, or undefined when the query is not a subsequence.
 */
function referenceSubsequenceScore(target, query) {
  let index = 0
  let gap = 0
  for (const character of query) {
    const found = target.indexOf(character, index)
    if (found < 0) return undefined
    gap += found - index
    index = found + 1
  }
  return Math.max(0, 100 - gap)
}

/**
 * Score one candidate against the typed fragment.
 * @param {{ kind: string, path: string }} candidate - path-only candidate.
 * @param {string} key - root-relative text this candidate is scored by.
 * @param {string} query - typed path text.
 * @returns {number | undefined} score, or undefined when it does not match.
 */
function referenceScore(candidate, key, query) {
  if (query === '') return 0
  const path = key.toLowerCase()
  const name = path.slice(path.lastIndexOf('/') + 1)
  const needle = query.toLowerCase()
  const directoryBonus = candidate.kind === 'directory' ? 25 : 0
  if (name === needle) return 1000 + directoryBonus
  if (name.startsWith(needle)) return 900 + directoryBonus
  if (name.includes(needle)) return 700 + directoryBonus
  if (path.includes(needle)) return 500 + directoryBonus
  const subsequence = referenceSubsequenceScore(path, needle)
  return subsequence === undefined ? undefined : 300 + subsequence + directoryBonus
}

/**
 * Rank and cap internal `{ candidate, key }` items deterministically.
 * @param {{ candidate: { kind: string, path: string }, key: string }[]} items - scored candidates.
 * @param {string} query - typed path text.
 * @returns {{ candidate: { kind: string, path: string }, key: string }[]} ranked, capped items.
 */
function rankReferenceItems(items, query) {
  const ranked = []
  for (const item of items) {
    const score = referenceScore(item.candidate, item.key, query)
    if (score !== undefined) ranked.push({ ...item, score })
  }
  ranked.sort((left, right) =>
    right.score - left.score
    || (left.candidate.kind === 'directory' ? 0 : 1) - (right.candidate.kind === 'directory' ? 0 : 1)
    || (query === '' ? 0 : left.candidate.path.length - right.candidate.path.length)
    || (left.candidate.path < right.candidate.path ? -1 : left.candidate.path > right.candidate.path ? 1 : 0))
  return ranked.slice(0, REFERENCE_MAX_RESULTS).map(({ candidate, key }) => ({ candidate, key }))
}

/**
 * Remove duplicate candidate paths while preserving order.
 * @param {{ path: string }[]} candidates - merged candidates.
 * @returns {{ path: string }[]} unique candidates.
 */
function dedupeReferenceCandidates(candidates) {
  const seen = new Set()
  const result = []
  for (const candidate of candidates) {
    if (candidate === undefined || typeof candidate.path !== 'string' || seen.has(candidate.path)) continue
    seen.add(candidate.path)
    result.push(candidate)
  }
  return result
}

/**
 * Merge the shipped provider's primary-root candidates with additional-root
 * candidates. Additional-root paths stay absolute: relative mentions always
 * resolve from the primary root, so a relative spelling would address the
 * wrong file.
 * @param {{ kind: string, path: string }[]} primary - candidates from the existing provider.
 * @param {{ candidate: { kind: string, path: string }, key: string }[]} extras - additional-root candidates.
 * @param {string} query - typed path text.
 * @returns {{ kind: string, path: string }[]} merged candidates.
 */
function mergeReferenceCandidates(primary, extras, query) {
  if (extras.length === 0) return primary
  if (primary.length === 0) return extras.map(item => item.candidate)
  if (query === '' || isWireAbsolute(query) || query.includes('/')) {
    return dedupeReferenceCandidates([...primary, ...extras.map(item => item.candidate)])
  }
  const merged = rankReferenceItems([
    ...primary.map(candidate => ({ candidate, key: candidate.path })),
    ...extras,
  ], query)
  return dedupeReferenceCandidates(merged.map(item => item.candidate))
}

/**
 * Reject a cancelled lookup through the caller's own abort reason.
 * @param {AbortSignal | undefined} signal - caller signal.
 */
function throwIfAborted(signal) {
  if (signal !== undefined && signal.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error('file-reference query aborted')
  }
}

/**
 * Race one shared traversal against this caller's cancellation.
 * @template T
 * @param {Promise<T>} promise - shared work.
 * @param {AbortSignal | undefined} signal - caller signal.
 * @returns {Promise<T>} the work's value, or a rejection on cancellation.
 */
function waitForReference(promise, signal) {
  if (signal === undefined) return promise
  if (signal.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('file-reference query aborted'))
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => rejectPromise(signal.reason instanceof Error ? signal.reason : new Error('file-reference query aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolvePromise(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        rejectPromise(error)
      },
    )
  })
}

/**
 * Cancellable, cached fuzzy index over a workspace's additional roots.
 * Directory-scoped queries read live state; bare fuzzy queries share one
 * bounded traversal so the caret never waits for more than the first query.
 */
class AdditionalRootReferenceIndex {
  /**
   * @param {string[]} roots - canonical additional roots, shallowest first.
   */
  constructor(roots) {
    this.roots = [...roots]
    this.settled = undefined
    this.generation = undefined
    this.invalidations = 0
    this.disposed = false
  }

  /**
   * Candidates with their root-relative scoring keys, for merging with the
   * primary provider's list.
   * @param {string} rawQuery - path text following `@` or `@"`.
   * @param {AbortSignal | undefined} signal - caller cancellation.
   * @returns {Promise<{ candidate: { kind: string, path: string }, key: string }[]>} ranked items.
   */
  async rank(rawQuery, signal) {
    throwIfAborted(signal)
    if (this.disposed) return []
    const query = String(rawQuery ?? '').replaceAll('\\', '/')
    if (query === '') {
      return this.roots.map(root => {
        const path = trimWireRoot(wirePath(root))
        return { candidate: { path, kind: 'directory' }, key: pathName(path) }
      })
    }
    if (isWireAbsolute(query)) return this.listAbsolute(query, signal)
    if (query.includes('/')) return []
    const entries = await this.indexFor(signal)
    throwIfAborted(signal)
    return rankReferenceItems(
      entries
        .filter(entry => referenceVisible(entry.key, query))
        .map(entry => ({ candidate: { path: entry.path, kind: entry.kind }, key: entry.key })),
      query,
    )
  }

  /** Mark the settled index stale; the next bare query rebuilds it. */
  invalidate() {
    if (!this.disposed) this.invalidations += 1
  }

  /** Abort traversal and make later queries return no candidates. */
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.generation?.controller.abort(new Error('file-reference index disposed'))
    this.generation = undefined
    this.settled = undefined
  }

  /**
   * Answer one absolute-path query: list a directory inside a root, walk the
   * ancestors of a root, or fuzzy-match the indexed absolute paths.
   * @param {string} query - absolute path text with `/` separators.
   * @param {AbortSignal | undefined} signal - caller cancellation.
   * @returns {Promise<{ candidate: { kind: string, path: string }, key: string }[]>} ranked items.
   */
  async listAbsolute(query, signal) {
    const slash = query.lastIndexOf('/')
    const trailing = slash === query.length - 1
    const directoryText = trailing ? query : query.slice(0, slash + 1)
    const fragment = trailing ? '' : query.slice(slash + 1)
    const directory = resolve(nativePath(directoryText))
    let canonical
    try {
      canonical = await realpath(directory)
    } catch {
      canonical = undefined
    }
    if (canonical !== undefined && (await isDirectory(canonical))
      && this.roots.some(root => isPathUnder(root, canonical))) {
      return this.listDirectory(canonical, fragment, signal)
    }
    // The typed directory may be an ancestor of a root; canonicalize it so a
    // `..`-spelled walk still recognizes the configured roots below.
    const browse = canonical ?? directory
    const trail = this.roots.filter(root => isPathUnder(browse, root))
    if (trail.length > 0) return this.listAncestor(browse, fragment, trail, signal)
    const entries = await this.indexFor(signal)
    throwIfAborted(signal)
    return rankReferenceItems(
      entries.map(entry => ({ candidate: { path: entry.path, kind: entry.kind }, key: entry.path })),
      query,
    )
  }

  /**
   * List one directory inside an additional root.
   * @param {string} directory - canonical directory path.
   * @param {string} fragment - final segment being typed.
   * @param {AbortSignal | undefined} signal - caller cancellation.
   * @returns {Promise<{ candidate: { kind: string, path: string }, key: string }[]>} ranked items.
   */
  async listDirectory(directory, fragment, signal) {
    let dirents
    try {
      dirents = await readdir(directory, { withFileTypes: true })
    } catch {
      return []
    }
    throwIfAborted(signal)
    const base = trimWireRoot(wirePath(directory))
    const items = []
    for (const entry of dirents) {
      if (entry.name.startsWith('.') && !fragment.startsWith('.')) continue
      if (entry.isSymbolicLink()) continue
      const path = joinWire(base, entry.name)
      if (entry.isDirectory()) {
        if (REFERENCE_EXCLUDED_DIRECTORIES.has(entry.name)) continue
        items.push({ candidate: { path, kind: 'directory' }, key: entry.name })
      } else if (entry.isFile()) {
        items.push({ candidate: { path, kind: 'file' }, key: entry.name })
      }
    }
    return rankReferenceItems(items, fragment)
  }

  /**
   * List an ancestor of the additional roots on the way down to one, keeping
   * only entries that lead to a root. This lets a user type `/home/user/` and
   * then pick `project/`.
   * @param {string} directory - host directory to read.
   * @param {string} fragment - final segment being typed.
   * @param {string[]} trail - roots below this directory.
   * @param {AbortSignal | undefined} signal - caller cancellation.
   * @returns {Promise<{ candidate: { kind: string, path: string }, key: string }[]>} ranked items.
   */
  async listAncestor(directory, fragment, trail, signal) {
    let dirents
    try {
      dirents = await readdir(directory, { withFileTypes: true })
    } catch {
      return []
    }
    throwIfAborted(signal)
    const base = trimWireRoot(wirePath(directory))
    const items = []
    for (const entry of dirents) {
      const child = join(directory, entry.name)
      const isRoot = trail.includes(child)
      if (!isRoot && entry.name.startsWith('.') && !fragment.startsWith('.')) continue
      if (entry.isSymbolicLink()) continue
      if (!trail.some(root => isPathUnder(root, child) || isPathUnder(child, root))) continue
      const path = joinWire(base, entry.name)
      if (entry.isDirectory()) {
        if (!isRoot && REFERENCE_EXCLUDED_DIRECTORIES.has(entry.name)) continue
        items.push({ candidate: { path, kind: 'directory' }, key: entry.name })
      } else if (entry.isFile()) {
        items.push({ candidate: { path, kind: 'file' }, key: entry.name })
      }
    }
    return rankReferenceItems(items, fragment)
  }

  /**
   * Entries a bare fuzzy query ranks, from a stale index when one is settled.
   * @param {AbortSignal | undefined} signal - caller cancellation.
   * @returns {Promise<{ path: string, kind: string, key: string }[]>} indexed entries.
   */
  async indexFor(signal) {
    const settled = this.settled
    if (settled === undefined) return waitForReference(this.ensureIndex(), signal)
    if (settled.version < this.invalidations || Date.now() - settled.builtAt > REFERENCE_INDEX_TTL_MS) {
      void this.ensureIndex().catch(() => {
        // A stale index still answers; the next bare query retries the traversal.
      })
    }
    return settled.entries
  }

  /**
   * Start (or join) one bounded traversal.
   * @returns {Promise<{ path: string, kind: string, key: string }[]>} indexed entries.
   */
  ensureIndex() {
    if (this.disposed) return Promise.resolve([])
    if (this.generation !== undefined) return this.generation.promise
    const controller = new AbortController()
    const version = this.invalidations
    const generation = { controller, promise: null }
    generation.promise = this.scan(controller.signal).then(
      (entries) => {
        if (this.disposed) return entries
        this.generation = undefined
        this.settled = { entries, version, builtAt: Date.now() }
        return entries
      },
      (error) => {
        if (this.generation === generation) this.generation = undefined
        throw error
      },
    )
    this.generation = generation
    return generation.promise
  }

  /**
   * Breadth-first traversal bounded by entry, directory and wall-clock budgets.
   * @param {AbortSignal} signal - traversal cancellation.
   * @returns {Promise<{ path: string, kind: string, key: string }[]>} indexed entries.
   */
  async scan(signal) {
    const entries = []
    const deadline = Date.now() + REFERENCE_INDEX_DEADLINE_MS
    let visited = 0
    let exhausted = false

    /**
     * @returns {boolean} whether another directory may be visited.
     */
    const hasBudget = () => !exhausted
      && entries.length < REFERENCE_MAX_ENTRIES
      && visited < REFERENCE_MAX_DIRECTORIES
      && Date.now() <= deadline

    for (const root of this.roots) {
      if (!hasBudget()) {
        exhausted = true
        break
      }
      const wireRoot = trimWireRoot(wirePath(root))
      entries.push({ path: wireRoot, kind: 'directory', key: pathName(wireRoot) })
      const queue = [{ absolute: root, relative: '' }]
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        if (!hasBudget()) {
          exhausted = true
          break
        }
        throwIfAborted(signal)
        visited += 1
        const directory = queue[cursor]
        let dirents
        try {
          dirents = await readdir(directory.absolute, { withFileTypes: true })
        } catch {
          continue
        }
        throwIfAborted(signal)
        for (const entry of dirents) {
          if (entry.isSymbolicLink()) continue
          const relative = directory.relative === '' ? entry.name : `${directory.relative}/${entry.name}`
          if (entry.isDirectory()) {
            if (REFERENCE_EXCLUDED_DIRECTORIES.has(entry.name)) continue
            entries.push({ path: joinWire(wireRoot, relative), kind: 'directory', key: relative })
            queue.push({ absolute: join(directory.absolute, entry.name), relative })
          } else if (entry.isFile()) {
            entries.push({ path: joinWire(wireRoot, relative), kind: 'file', key: relative })
          }
          if (entries.length >= REFERENCE_MAX_ENTRIES) {
            exhausted = true
            break
          }
        }
        if (exhausted) break
      }
      if (exhausted) break
    }
    return entries
  }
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

// ---- additional-root instruction files --------------------------------------

/** Opening text of the additional-root instruction context entry. */
const ADDITIONAL_INSTRUCTIONS_INTRO = [
  'Workspace-root instructions from additional roots (multi-root workspace):',
  'The following AGENTS.md/CLAUDE.md files live at the top level of additional roots, which are not part of the primary root\'s instruction chain. Apply them to work in or referencing those folders; a more specific instruction takes precedence over a broader one, and they do not override system, developer, or direct user instructions.',
].join('\n')

/**
 * Keep repository-controlled text from closing the plugin-owned reminder frame.
 * @param {string} text - instruction or notice text.
 * @returns {string} text with closing reminder tags escaped.
 */
function escapeReminderClose(text) {
  return text.replaceAll('</system-reminder>', '<\\/system-reminder>')
}

/**
 * Cut a UTF-8 string at a byte budget without splitting a code point.
 * @param {string} value - source text.
 * @param {number} maxBytes - byte budget.
 * @returns {string} the prefix that fits.
 */
function truncateUtf8(value, maxBytes) {
  const bytes = Buffer.from(value, 'utf8')
  if (bytes.length <= maxBytes) return value
  let end = Math.max(0, Math.trunc(maxBytes))
  while (end > 0 && (bytes.readUInt8(end) & 0xc0) === 0x80) end -= 1
  return bytes.subarray(0, end).toString('utf8')
}

/**
 * Read one root's top-level instruction candidates. Directory traversal is
 * intentionally absent: the built-in loader owns nested discovery along the
 * primary root's chain, while this plugin only adds each extra root's own text.
 * Identical content within one directory renders once, matching DSH's
 * per-directory candidate-group deduplication.
 * @param {string} directory - root directory to read.
 * @returns {{ path: string, content: string }[]} readable candidates in load order.
 */
function readTopLevelInstructionSections(directory) {
  const seen = new Set()
  const blocks = []
  for (const name of [...INSTRUCTION_BASE_FILES, ...INSTRUCTION_LOCAL_FILES]) {
    const path = join(directory, name)
    let info
    try {
      info = statSync(path)
    } catch {
      continue
    }
    if (!info.isFile() || info.size > INSTRUCTION_MAX_SOURCE_BYTES) continue
    let content
    try {
      content = readFileSync(path, 'utf8')
    } catch {
      continue
    }
    const digest = createHash('sha1').update(content.trim()).digest('hex')
    if (seen.has(digest)) continue
    seen.add(digest)
    blocks.push({ path, content })
  }
  return blocks
}

/**
 * Render the additional roots' top-level instruction files under one byte
 * budget. Earlier roots are kept first; the file that crosses the budget is
 * truncated and later files are omitted with a budget notice.
 * @param {string[]} roots - canonical additional roots in workspace order.
 * @returns {string} model-facing context text, or the empty string when no file exists.
 */
function renderAdditionalRootInstructions(roots) {
  const entries = []
  for (const root of roots) {
    for (const block of readTopLevelInstructionSections(root)) entries.push(block)
  }
  if (entries.length === 0) return ''

  const blocks = []
  const omitted = []
  const truncated = []
  let used = Buffer.byteLength(ADDITIONAL_INSTRUCTIONS_INTRO, 'utf8')
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    const heading = `Instructions from: ${entry.path}\n\n`
    const full = `${heading}${entry.content}`
    const fullBytes = Buffer.byteLength(full, 'utf8')
    const remaining = INSTRUCTION_MAX_BYTES - used
    if (fullBytes <= remaining) {
      blocks.push(full)
      used += fullBytes
      continue
    }
    const headingBytes = Buffer.byteLength(heading, 'utf8')
    if (remaining > headingBytes) {
      const content = truncateUtf8(entry.content, remaining - headingBytes)
      blocks.push(`${heading}${content}`)
      truncated.push(`${entry.path} from ${Buffer.byteLength(entry.content, 'utf8')} to ${Buffer.byteLength(content, 'utf8')} bytes`)
      used = INSTRUCTION_MAX_BYTES
    } else {
      omitted.push(entry.path)
    }
    for (let rest = index + 1; rest < entries.length; rest += 1) omitted.push(entries[rest].path)
    break
  }
  const noticeParts = []
  if (truncated.length > 0) noticeParts.push(`truncated ${truncated.join(', ')}`)
  if (omitted.length > 0) noticeParts.push(`omitted ${omitted.join(', ')}`)
  const notice = noticeParts.length === 0
    ? ''
    : `Additional-root instruction budget ${INSTRUCTION_MAX_BYTES} bytes: ${noticeParts.join('; ')}`
  const text = [ADDITIONAL_INSTRUCTIONS_INTRO, notice, ...blocks]
    .filter(block => block.length > 0)
    .join('\n\n')
  return escapeReminderClose(text)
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
  /** workspace id → cached additional-root `@` discovery index */
  const referenceIndexes = new Map()
  /** workspace id → cached additional-root instruction text and its root-set key */
  const instructionCache = new Map()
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
    for (const entry of referenceIndexes.values()) entry.index.dispose()
    referenceIndexes.clear()
    instructionCache.clear()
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
   * Drop the cached `@` discovery index for one workspace.
   * @param {string} workspaceId - workspace whose roots changed or disappeared.
   */
  function dropReferenceIndex(workspaceId) {
    const cached = referenceIndexes.get(workspaceId)
    if (cached === undefined) return
    cached.index.dispose()
    referenceIndexes.delete(workspaceId)
  }

  /**
   * The discovery index for one workspace's additional roots. Roots nested in
   * the primary root or in another additional root are skipped: the enclosing
   * root already indexes them.
   * @param {object} workspace - registry-owned Workspace.
   * @param {string[]} roots - stored additional roots.
   * @returns {AdditionalRootReferenceIndex} cached index for the current root set.
   */
  function referenceIndexFor(workspace, roots) {
    const effective = []
    const sorted = [...new Set(roots)]
      .sort((left, right) => left.length - right.length || (left < right ? -1 : left > right ? 1 : 0))
    for (const root of sorted) {
      if (isPathUnder(workspace.path, root)) continue
      if (effective.some(parent => isPathUnder(parent, root))) continue
      effective.push(root)
    }
    const key = effective.join('\n')
    const cached = referenceIndexes.get(workspace.id)
    if (cached !== undefined && cached.key === key) return cached.index
    if (cached !== undefined) cached.index.dispose()
    const index = new AdditionalRootReferenceIndex(effective)
    referenceIndexes.set(workspace.id, { key, index })
    return index
  }

  /**
   * Write one workspace's extra roots durably, then publish them in memory.
   * @param {string} workspaceId - workspace identity.
   * @param {string[]} roots - complete canonical extra root list.
   * @returns {Promise<void>} resolution after durability.
   */
  async function persist(workspaceId, roots) {
    dropReferenceIndex(workspaceId)
    instructionCache.delete(workspaceId)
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

  /**
   * Rendered additional-root instruction text for one workspace. The runtime
   * context provider must stay synchronous, so the text is cached by root set
   * and re-read at most every {@link INSTRUCTION_RECHECK_MS} milliseconds.
   * @param {object} workspace - registry-owned Workspace.
   * @param {string[]} roots - stored additional roots.
   * @returns {string} model-facing context text.
   */
  function instructionTextFor(workspace, roots) {
    const key = roots.join('\n')
    const cached = instructionCache.get(workspace.id)
    const now = Date.now()
    if (cached !== undefined && cached.key === key && now - cached.checkedAt < INSTRUCTION_RECHECK_MS) {
      return cached.text
    }
    let text = ''
    try {
      text = renderAdditionalRootInstructions(roots)
    } catch (error) {
      console.warn(`[dsh-multi-root] cannot read additional-root instructions for ${JSON.stringify(workspace.path)}:`, error)
    }
    // A root change already dropped the entry; keep the newest read either way.
    instructionCache.set(workspace.id, { key, checkedAt: now, text })
    return text
  }

  // Model context: entries next to the sandbox policy, materialized as a
  // durable user-role snapshot at each assembly and therefore refreshed when
  // the roots or their top-level instruction files change between steps.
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

  // The built-in `dsh-agent-instructions` loader follows only the primary root's
  // project chain. This entry supplies the top-level AGENTS.md/CLAUDE.md files of
  // additional roots, which are separate projects the built-in chain never visits.
  ctx.systemPrompt.context({
    name: 'multi-root:root-instructions',
    order: ctx.systemPrompt.getContextOrder('SANDBOX_POLICY') + 2,
    required: true,
    interpolate: false,
    text: (context) => {
      const agent = context.agent
      if (agent === undefined || typeof agent.session?.header?.cwd !== 'string') return ''
      const workspace = workspaceForCwd(ctx, agent.session.header.cwd)
      if (workspace === undefined) return ''
      const roots = rootsByWorkspace.get(workspace.id) ?? []
      if (roots.length === 0) return ''
      return instructionTextFor(workspace, roots)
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

  // A tool result may have changed an additional root; let the next bare
  // `@` query rebuild its index while the settled one keeps answering.
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'tool/result') return
    const workspace = workspaceForCwd(ctx, session?.header?.cwd)
    if (workspace !== undefined) referenceIndexes.get(workspace.id)?.index.invalidate()
  })

  // `@` completion: the shipped local provider indexes only the session cwd,
  // and `ctx.fileReferences` is a single-owner service, so wrap its `list` and
  // append candidates from the workspace's additional roots. Those candidates
  // stay ABSOLUTE: relative mentions always resolve from the primary root.
  ctx.inject(['fileReferences'], (scope) => {
    const service = scope.fileReferences ?? (typeof scope.get === 'function' ? scope.get('fileReferences') : undefined)
    if (service === undefined || typeof service.list !== 'function') return
    const original = service.list
    const patched = async function (agent, query, signal) {
      if (disposed) return original.call(service, agent, query, signal)
      const queryText = String(query ?? '')
      const primary = Promise.resolve()
        .then(() => original.call(service, agent, queryText, signal))
        .then(
          items => ({ items: Array.isArray(items) ? items : [] }),
          error => ({ error }),
        )
      let extras = []
      try {
        await ready
        if (signal === undefined || !signal.aborted) {
          const workspace = workspaceForCwd(ctx, agent?.session?.header?.cwd)
          const roots = workspace === undefined ? [] : rootsByWorkspace.get(workspace.id) ?? []
          if (roots.length > 0) extras = await referenceIndexFor(workspace, roots).rank(queryText, signal)
        }
      } catch (error) {
        if (signal !== undefined && signal.aborted) throw error
        console.warn('[dsh-multi-root] additional-root @file discovery failed:', error)
      }
      const result = await primary
      if (signal !== undefined && signal.aborted) {
        if (result.error !== undefined) throw result.error
        throw signal.reason instanceof Error ? signal.reason : new Error('file-reference query aborted')
      }
      if (result.error !== undefined) {
        console.warn('[dsh-multi-root] primary @file discovery failed:', result.error)
        return extras.map(item => item.candidate)
      }
      return mergeReferenceCandidates(result.items, extras, queryText)
    }
    service.list = patched
    scope.effect(() => () => {
      if (service.list === patched) service.list = original
    }, 'multi-root: @file completion overlay')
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