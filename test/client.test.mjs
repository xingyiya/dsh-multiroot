/**
 * Client bundle smoke test: executes the browser module in a bare VM, runs
 * its factory and apply with mocked React/Cordis services, and checks the two
 * slot registrations, locale dictionaries, and style lifecycle.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'

test('multi-root client: bundle registers both surfaces', async () => {
  const source = await readFile(join(import.meta.dirname, '..', 'client.js'), 'utf8')
  let registration
  const styles = []
  const document = {
    head: {
      appendChild(element) { element.parentNode = this; styles.push(element) },
      removeChild(element) { styles.splice(styles.indexOf(element), 1) },
    },
    querySelector: () => null,
    createElement: () => ({ dataset: {}, textContent: '', parentNode: null }),
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const window = { __ModuleLoader__: { load: value => { registration = value } } }
  const sandbox = { window, document, console, setTimeout, clearTimeout, URL, fetch: async () => ({ ok: true, json: async () => ({}) }) }
  vm.runInContext(source, vm.createContext(sandbox))
  assert.ok(registration, 'the bundle registers itself')
  assert.equal(registration.id, '@local/dsh-multi-root')

  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
    useEffect: () => {},
    useCallback: value => value,
    useRef: value => ({ current: value }),
    useId: () => 'id',
  }
  const ReactDOM = { createPortal: value => value }
  const require = specifier => {
    if (specifier === 'react') return React
    if (specifier === 'react-dom') return ReactDOM
    throw new Error(`unexpected module ${specifier}`)
  }
  const exports = registration.factory(require)
  assert.equal(typeof exports.apply, 'function')
  assert.deepEqual(Array.from(exports.inject), ['slots', 'locale', 'remote', 'remote.directoryPicker', 'connection'])

  const slots = []
  const dictionaries = []
  const cleanups = []
  const ctx = {
    effect(setup) {
      const cleanup = setup()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    locale: {
      bind: () => (key, params) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`),
      register: (namespace, dictionary) => { dictionaries.push({ namespace, dictionary }); return () => {} },
    },
    slots: {
      inject: (_slot, callback) => callback(),
      register: (options, component) => { slots.push({ options, component }); return () => {} },
    },
  }
  exports.apply(ctx)

  assert.equal(dictionaries.length, 1)
  assert.equal(dictionaries[0].namespace, 'dshMultiRoot')
  const enKeys = Object.keys(dictionaries[0].dictionary.en).sort()
  const zhKeys = Object.keys(dictionaries[0].dictionary.zh).sort()
  assert.deepEqual(zhKeys, enKeys, 'both locales carry the same keys')
  for (const key of ['dialog.title', 'picker.select', 'settings.nav', 'chip.title', 'chip.none', 'error.actionFailed']) {
    assert.equal(typeof dictionaries[0].dictionary.en[key], 'string', `en has ${key}`)
    assert.equal(typeof dictionaries[0].dictionary.zh[key], 'string', `zh has ${key}`)
  }
  assert.equal(slots.length, 2)
  assert.deepEqual(slots.map(entry => entry.options.name), ['conversation.input.left', 'settings.section'])
  assert.equal(slots.every(entry => entry.options.locale === 'dshMultiRoot'), true)
  assert.equal(typeof slots[0].component, 'function')
  assert.equal(typeof slots[1].component, 'function')
  assert.equal(styles.length, 1)
  assert.match(styles[0].textContent, /\.mr-dialog\{/)
  for (const cleanup of cleanups) cleanup()
  assert.equal(styles.length, 0, 'the style element is removed with the plugin')
})