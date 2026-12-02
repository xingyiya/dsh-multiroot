/**
 * Explorer behaviour over a minimal React runtime: mounts the registered
 * `sidebar.right.pane.tab` body, drives real clicks, and asserts the two
 * reported defects stay fixed — additional roots expand, and every file opens
 * into the same preview pane.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'

/** Minimal hook runtime enough for the explorer components. */
function createReact() {
  const Fragment = Symbol('Fragment')
  const instances = new Map()
  let current = null
  let needRender = false
  let rootTree = null
  let Root = null
  let rootProps = {}

  function createElement(type, props, ...children) {
    const flat = []
    const push = (child) => {
      if (Array.isArray(child)) { for (const item of child) push(item); return }
      if (child === null || child === undefined || child === false || child === true) return
      flat.push(child)
    }
    for (const child of children) push(child)
    return { $$el: true, type, props: { ...(props ?? {}), children: flat } }
  }

  function instanceOf(key) {
    let inst = instances.get(key)
    if (inst === undefined) {
      inst = { key, index: 0, state: [], refs: [], deps: [], cleanups: [], pending: [] }
      instances.set(key, inst)
    }
    return inst
  }

  function useState(initial) {
    const inst = current
    const at = inst.index++
    if (!(at in inst.state)) inst.state[at] = typeof initial === 'function' ? initial() : initial
    const set = (value) => {
      const previous = inst.state[at]
      const next = typeof value === 'function' ? value(previous) : value
      if (Object.is(next, previous)) return
      inst.state[at] = next
      needRender = true
    }
    return [inst.state[at], set]
  }

  function useEffect(fn, deps) {
    const inst = current
    inst.pending.push({ at: inst.index++, fn, deps })
  }

  function useCallback(fn, deps) {
    const inst = current
    const at = inst.index++
    const previous = inst.deps[at]
    if (previous === undefined || depsChanged(previous, deps)) inst.deps[at] = deps
    const cached = inst.state[at]
    if (cached === undefined || depsChanged(previous, deps)) inst.state[at] = fn
    return inst.state[at]
  }

  function useRef(value) {
    const inst = current
    const at = inst.index++
    if (!(at in inst.refs)) inst.refs[at] = { current: value }
    return inst.refs[at]
  }

  function useMemo(fn, deps) {
    const inst = current
    const at = inst.index++
    const previous = inst.peek?.[at]
    if (previous === undefined || depsChanged(previous.deps, deps)) {
      inst.peek ??= {}
      inst.peek[at] = { deps, value: fn() }
    }
    return inst.peek[at].value
  }

  function depsChanged(previous, next) {
    if (previous === undefined || next === undefined) return true
    return previous.length !== next.length || next.some((value, index) => !Object.is(value, previous[index]))
  }

  function renderNode(node, path) {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node === 'string' || typeof node === 'number') return { text: String(node) }
    if (Array.isArray(node)) {
      return node.map((child, index) => renderNode(child, `${path}/${child && child.key ? `k:${child.key}` : index}`)).filter(Boolean)
    }
    const { type, props } = node
    if (type === Fragment) return renderNode(props.children, `${path}#`)
    if (typeof type === 'function') {
      const key = `${path}#${type.name || 'anonymous'}`
      const inst = instanceOf(key)
      const previous = current
      current = inst
      inst.index = 0
      inst.pending = []
      let output
      try {
        output = type(props)
      } finally {
        current = previous
      }
      return { component: true, key, props, output: renderNode(output, `${path}>`) }
    }
    const children = Array.isArray(props.children) ? props.children : props.children === undefined ? [] : [props.children]
    return {
      host: String(type),
      props,
      children: children.map((child, index) => renderNode(child, `${path}.${index}`)).filter(Boolean),
    }
  }

  function flushEffects() {
    for (const inst of instances.values()) {
      for (const effect of inst.pending) {
        const previous = inst.deps[effect.at]
        const deps = effect.deps
        if (deps !== undefined && !depsChanged(previous, deps)) continue
        const cleanup = inst.cleanups[effect.at]
        if (typeof cleanup === 'function') {
          try { cleanup() } catch { /* the component's own cleanup failed */ }
        }
        const returned = effect.fn()
        inst.cleanups[effect.at] = typeof returned === 'function' ? returned : undefined
        inst.deps[effect.at] = deps
      }
      inst.pending = []
    }
  }

  function render() {
    let guard = 0
    do {
      needRender = false
      rootTree = renderNode(createElement(Root, rootProps), 'root')
      flushEffects()
      guard += 1
    } while (needRender && guard < 40)
    return rootTree
  }

  function mount(component, props) {
    Root = component
    rootProps = props
    return render()
  }

  function walk(node, visit) {
    if (node === null || node === undefined) return
    if (Array.isArray(node)) { for (const child of node) walk(child, visit); return }
    visit(node)
    if (node.children !== undefined) for (const child of node.children) walk(child, visit)
    if (node.output !== undefined) walk(node.output, visit)
  }

  function textOf(node) {
    let text = ''
    walk(node, (candidate) => {
      if (candidate.text !== undefined) text += candidate.text
    })
    return text
  }

  function hosts(predicate) {
    const found = []
    walk(rootTree, (candidate) => {
      if (candidate.host !== undefined && predicate(candidate)) found.push(candidate)
    })
    return found
  }

  function click(node) {
    node.props.onClick({
      currentTarget: { focus: () => {} },
      target: {},
      preventDefault: () => {},
      stopPropagation: () => {},
    })
    render()
  }

  return {
    Fragment,
    createElement,
    useState,
    useEffect,
    useCallback,
    useRef,
    useMemo,
    useId: () => 'id',
    mount,
    hosts,
    textOf,
    click,
    render,
    tree: () => rootTree,
  }
}

/** Drain queued promises and re-render until the tree settles. */
async function settle(react) {
  for (let round = 0; round < 12; round += 1) {
    await new Promise(resolve => setImmediate(resolve))
    react.render()
  }
}

const STATE = {
  workspaces: [{
    workspaceId: 'w1',
    title: 'Workspace',
    path: '/ws',
    exists: true,
    roots: [
      { path: '/ws', name: 'ws', primary: true, exists: true },
      { path: '/other', name: 'other', primary: false, exists: true },
    ],
  }],
  currentWorkspaceId: 'w1',
}

const LISTINGS = {
  '/ws': [{ name: 'src', path: '/ws/src', type: 'directory', hidden: false }, { name: 'top.txt', path: '/ws/top.txt', type: 'file', hidden: false }],
  '/other': [{ name: 'o.txt', path: '/other/o.txt', type: 'file', hidden: false }],
  '/ws/src': [{ name: 'inner.txt', path: '/ws/src/inner.txt', type: 'file', hidden: false }],
}

test('explorer: extra roots expand and files share one preview pane', async () => {
  const source = await readFile(join(import.meta.dirname, '..', 'client.js'), 'utf8')
  let registration
  const elements = []
  const document = {
    head: { appendChild(element) { elements.push(element) }, removeChild() {} },
    querySelector: () => null,
    createElement: () => ({ dataset: {}, textContent: '' }),
    addEventListener: () => {},
    removeEventListener: () => {},
    body: {},
  }
  const sandbox = {
    window: { __ModuleLoader__: { load: value => { registration = value } }, addEventListener: () => {}, removeEventListener: () => {} },
    document,
    console,
    setTimeout,
    clearTimeout,
    URL,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  }
  vm.runInContext(source, vm.createContext(sandbox))
  const react = createReact()
  const ReactDOM = { createPortal: value => value }
  const require = specifier => (specifier === 'react' ? react : ReactDOM)
  const bundle = registration.factory(require)

  const opened = []
  const openedAddresses = new Set()
  const splits = []
  const tabActions = {
    bindCommands: () => () => {},
    openResource(address, options) {
      opened.push({ address, options })
      openedAddresses.add(address)
    },
    openTab: () => {},
    close: () => {},
  }
  const slots = []
  const tabTypes = []
  const services = {}
  const ctx = {
    effect: setup => setup(),
    inject: (_names, callback) => callback(ctx),
    provide: (name, value) => { services[name] = value },
    get: name => services[name],
    locale: { bind: () => (key, params) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`), register: () => () => {} },
    slots: {
      inject: (_name, callback) => callback(),
      register: (options, component) => { slots.push({ options, component }); return () => {} },
    },
    sidebarRightTabs: { register: (definition) => { tabTypes.push(definition); return () => {} } },
    sidebarRight: {
      isExpanded: () => true,
      toggleExpanded: () => {},
      openTab: () => {},
      openTabIn: () => {},
      split(paneId) {
        splits.push(paneId)
        return 'pane-preview'
      },
      tabsIn: () => [...openedAddresses].map(contentId => ({ contentId })),
    },
    connection: {
      rpc: {
        async call(_channel, endpoint) {
          if (endpoint === 'multiRoot/state') return { ok: true, value: { ok: true, value: STATE } }
          if (endpoint === 'multiRoot/list') {
            const { path } = arguments[2].args
            return { ok: true, value: { ok: true, value: { path, entries: LISTINGS[path] ?? [], truncated: false } } }
          }
          return { ok: false, error: { code: 'not-found', message: endpoint } }
        },
      },
    },
  }
  bundle.apply(ctx)

  const bodySlot = slots.find(entry => entry.options.name === 'sidebar.right.pane.tab')
  assert.ok(bodySlot, 'the explorer body is registered')
  const t = (key, params) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`)
  react.mount(bodySlot.component, {
    sessionId: 's1',
    t,
    useTabInfo: () => ({ tab: { actions: tabActions, title: 'Workspace folders' }, panel: { id: 'pane-explorer', isFloating: false } }),
  })
  await settle(react)

  // The primary root is open and lists its children.
  assert.match(react.textOf(react.tree()), /top\.txt/)
  assert.doesNotMatch(react.textOf(react.tree()), /o\.txt/)

  // Expanding the additional root loads and draws its children.
  const extraHeader = react.hosts(node => node.props.className === 'mr-tree-root-head')
    .find(node => react.textOf(node).includes('/other'))
  assert.ok(extraHeader, 'the additional root has a header')
  react.click(extraHeader)
  await settle(react)
  assert.match(react.textOf(react.tree()), /o\.txt/, 'the additional root expands')

  // The first file creates the preview pane once…
  const firstFile = react.hosts(node => node.props.className === 'mr-tree-row').find(node => react.textOf(node) === 'o.txt')
  assert.ok(firstFile, 'the file row renders')
  react.click(firstFile)
  await settle(react)
  assert.equal(splits.length, 1, 'the explorer pane is split exactly once')
  assert.equal(opened.at(-1).options.paneId, 'pane-preview')

  // …and a later file lands in the same pane instead of the active one.
  const secondFile = react.hosts(node => node.props.className === 'mr-tree-row').find(node => react.textOf(node) === 'top.txt')
  react.click(secondFile)
  await settle(react)
  assert.equal(splits.length, 1, 'no second split')
  assert.equal(opened.at(-1).options.paneId, 'pane-preview', 'every file opens in the same preview pane')
  assert.match(opened.at(-1).address, /dsh-resource:\/\/file\/session\/s1\/\/ws\/top\.txt$/)

  // The primary header collapses and re-expands.
  const primaryHeader = react.hosts(node => node.props.className === 'mr-tree-root-head')
    .find(node => react.textOf(node).includes('/ws') && !react.textOf(node).includes('/other'))
  react.click(primaryHeader)
  await settle(react)
  assert.doesNotMatch(react.textOf(react.tree()), /top\.txt/, 'the primary root collapses')
  react.click(primaryHeader)
  await settle(react)
  assert.match(react.textOf(react.tree()), /top\.txt/, 'the primary root re-expands')
})