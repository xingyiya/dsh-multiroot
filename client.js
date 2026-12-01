/**
 * Multi-root workspaces — browser half.
 *
 * Adds a compact folder chip to the composer toolbar and a settings page. Both
 * read and mutate the workspace root list through the Host's small JSON API,
 * so one implementation serves every surface. Files outside the primary root
 * are opened by the agent with absolute paths; this UI manages the roots and
 * explains that model.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-multi-root',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const { Fragment, useCallback, useEffect, useId, useRef, useState } = React

    const NS = 'dshMultiRoot'
    const REMOTE_NAMESPACE = 'multiRoot'
    const PLUGIN_ID = '@local/dsh-multi-root'

    const en = {
      'chip.title': 'Workspace folders ({count} additional)',
      'chip.none': 'Workspace folders',
      'chip.unavailable': 'Workspace folders unavailable',
      'dialog.title': 'Workspace folders',
      'dialog.primary': 'Primary',
      'dialog.missing': 'Missing',
      'dialog.remove': 'Remove {name}',
      'dialog.add': 'Add folder',
      'dialog.hint': 'These folders belong to the same workspace. The agent can read and write every folder under the current file policy; the Files tab still opens the primary folder, and the primary folder cannot be removed.',
      'dialog.close': 'Close',
      'dialog.loading': 'Loading folders…',
      'dialog.retry': 'Retry',
      'dialog.failed': 'Could not load workspace folders: {message}',
      'dialog.added': 'Added {path}. It is available to running and new sessions.',
      'dialog.exists': 'That folder is already a root of this workspace.',
      'dialog.removed': 'Removed {path}.',
      'dialog.absent': 'That folder is no longer a root of this workspace.',
      'dialog.busy': 'Saving…',
      'dialog.none': 'No additional folders yet. Add one to work across several locations.',
      'picker.title': 'Add a folder',
      'picker.path': 'Folder path',
      'picker.go': 'Go',
      'picker.select': 'Select this folder',
      'picker.cancel': 'Cancel',
      'picker.showHidden': 'Show hidden folders',
      'picker.loading': 'Reading folders…',
      'picker.empty': 'No subfolders',
      'picker.home': 'Home',
      'picker.native': 'Use system folder picker',
      'picker.nativeHint': 'This deployment has no in-app folder browser. The system folder chooser opens on the Host machine.',
      'picker.failed': 'Could not read the folder: {message}',
      'settings.nav': 'Workspace folders',
      'settings.lead': 'Add folders from different locations to one workspace. The agent can read and write every folder under the current file policy; the Files tab still opens the primary folder.',
      'settings.loading': 'Loading workspaces…',
      'settings.empty': 'No workspaces yet. Create a workspace first.',
      'settings.add': 'Add folder',
      'settings.retry': 'Retry',
      'settings.failed': 'Could not load workspaces: {message}',
      'settings.roots': 'Folders: {count}',
      'settings.primaryNote': 'The primary folder is the workspace directory and cannot be removed.',
      'error.actionFailed': 'Could not update workspace folders: {message}',
      'error.unauthorized': 'Your session is not authorized. Reload the page and try again.',
      'error.forbidden': 'This browser is not allowed to change workspace folders.',
      'error.unavailable': 'The workspace folder service is unavailable.',
      'error.workspaceGone': 'That workspace is no longer registered.',
      'error.invalidPath': 'That folder does not exist or the path is not absolute.',
      'error.notDirectory': 'That path is not a folder.',
      'error.tooMany': 'This workspace already has the maximum number of additional folders.',
      'error.pickerUnavailable': 'The folder browser is unavailable in this deployment.',
    }

    const zh = {
      'chip.title': '工作区文件夹（{count} 个附加）',
      'chip.none': '工作区文件夹',
      'chip.unavailable': '工作区文件夹不可用',
      'dialog.title': '工作区文件夹',
      'dialog.primary': '主目录',
      'dialog.missing': '缺失',
      'dialog.remove': '移除 {name}',
      'dialog.add': '添加文件夹',
      'dialog.hint': '这些文件夹属于同一个工作区。在当前文件策略允许时，Agent 可以读写每个文件夹；文件侧栏仍打开主目录，且主目录不能移除。',
      'dialog.close': '关闭',
      'dialog.loading': '正在加载文件夹…',
      'dialog.retry': '重试',
      'dialog.failed': '无法加载工作区文件夹：{message}',
      'dialog.added': '已添加 {path}。运行中和新建的会话都可以使用。',
      'dialog.exists': '该文件夹已经是这个工作区的目录。',
      'dialog.removed': '已移除 {path}。',
      'dialog.absent': '该文件夹已经不在这个工作区中。',
      'dialog.busy': '正在保存…',
      'dialog.none': '还没有附加文件夹。添加一个即可跨多个位置工作。',
      'picker.title': '添加文件夹',
      'picker.path': '文件夹路径',
      'picker.go': '前往',
      'picker.select': '选择此文件夹',
      'picker.cancel': '取消',
      'picker.showHidden': '显示隐藏文件夹',
      'picker.loading': '正在读取文件夹…',
      'picker.empty': '没有子文件夹',
      'picker.home': '主目录',
      'picker.native': '使用系统文件夹选择器',
      'picker.nativeHint': '当前部署没有内置文件夹浏览器。系统文件夹选择器会在 Host 所在机器上打开。',
      'picker.failed': '无法读取文件夹：{message}',
      'settings.nav': '工作区文件夹',
      'settings.lead': '把不同位置的文件夹加入同一个工作区。在当前文件策略允许时，Agent 可以读写每个文件夹；文件侧栏仍打开主目录。',
      'settings.loading': '正在加载工作区…',
      'settings.empty': '还没有工作区。请先创建一个工作区。',
      'settings.add': '添加文件夹',
      'settings.retry': '重试',
      'settings.failed': '无法加载工作区：{message}',
      'settings.roots': '{count} 个文件夹',
      'settings.primaryNote': '主目录就是工作区目录，不能移除。',
      'error.actionFailed': '无法更新工作区文件夹：{message}',
      'error.unauthorized': '当前会话未获授权。请刷新页面后重试。',
      'error.forbidden': '当前浏览器无权修改工作区文件夹。',
      'error.unavailable': '工作区文件夹服务不可用。',
      'error.workspaceGone': '该工作区已不存在。',
      'error.invalidPath': '该文件夹不存在，或路径不是绝对路径。',
      'error.notDirectory': '该路径不是文件夹。',
      'error.tooMany': '该工作区的附加文件夹数量已达上限。',
      'error.pickerUnavailable': '当前部署不支持文件夹浏览器。',
    }

    const CSS = `
.mr-chip{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:24px;min-width:24px;padding:0 6px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;line-height:1;cursor:pointer;flex:none}
.mr-chip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mr-chip:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.mr-chip-warn{color:var(--dsw-alias-state-warn-primary)}
.mr-chip svg{display:block;flex:none}
.mr-chip-count{font-variant-numeric:tabular-nums}
.mr-overlay{position:fixed;inset:0;top:var(--dsh-frame-chrome-top,0);z-index:12000;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.24));backdrop-filter:var(--dsw-mask-blur,none)}
.mr-dialog{display:flex;flex-direction:column;width:min(580px,100%);max-height:min(82vh,760px);overflow:hidden;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-layer-2,#fff);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent,0 18px 48px rgba(0,0,0,.24))}
.mr-dialog-wide{width:min(660px,100%)}
.mr-dialog-head{display:flex;align-items:center;gap:8px;flex:none;padding:14px 14px 10px 18px}
.mr-dialog-title{flex:auto;min-width:0;margin:0;font-size:15px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mr-dialog-body{flex:auto;min-height:0;overflow:auto;padding:0 18px 16px}
.mr-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:18px;line-height:1;cursor:pointer;flex:none}
.mr-icon-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mr-icon-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.mr-lead{margin:0 0 12px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}
.mr-settings-title{margin:0 0 4px;font-size:16px;font-weight:600;line-height:1.4}
.mr-workspace-title{margin:0 0 2px;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:1.4}
.mr-workspace-path{margin:0 0 4px;color:var(--dsw-alias-label-tertiary);font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11px;line-height:1.4;overflow-wrap:anywhere}
.mr-roots{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.mr-root{display:flex;align-items:center;gap:8px;min-height:44px;padding:6px 2px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.mr-root:last-child{border-bottom:0}
.mr-root-icon{display:flex;flex:none;color:var(--dsw-alias-label-tertiary)}
.mr-root-text{flex:auto;min-width:0}
.mr-root-name{display:flex;align-items:center;gap:6px;font-size:13px;line-height:1.3}
.mr-root-path{margin-top:1px;color:var(--dsw-alias-label-tertiary);font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11px;line-height:1.35;overflow-wrap:anywhere}
.mr-badge{flex:none;padding:1px 5px;border-radius:999px;background:var(--dsw-alias-bg-multi-select,var(--dsw-alias-bg-layer-3));color:var(--dsw-alias-label-tertiary);font-size:10px;font-weight:500;line-height:1.5}
.mr-badge-missing{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}
.mr-remove{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-tertiary);font-size:15px;line-height:1;cursor:pointer;flex:none}
.mr-remove:hover{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}
.mr-remove:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.mr-empty{margin:10px 0 4px;padding:16px;border:1px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md,8px);color:var(--dsw-alias-label-tertiary);font-size:12px;text-align:center;line-height:1.5}
.mr-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:14px}
.mr-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:30px;padding:0 12px;border:1px solid transparent;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1;cursor:pointer}
.mr-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mr-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.mr-btn:disabled{opacity:.5;cursor:default}
.mr-btn-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
.mr-btn-primary:hover{background:var(--dsw-alias-button-primary-hover)}
.mr-btn-outline{border-color:var(--dsw-alias-border-l3)}
.mr-btn-danger{color:var(--dsw-alias-state-error-primary)}
.mr-hint{margin:12px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.5;overflow-wrap:anywhere}
.mr-status{display:flex;align-items:flex-start;gap:6px;margin:10px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.mr-error{margin:10px 0 0;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.mr-loading{margin:16px 0;color:var(--dsw-alias-label-tertiary);font-size:12px}
.mr-settings{display:flex;flex-direction:column;gap:12px;max-width:760px}
.mr-card{border:1px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l3));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-1));padding:14px 16px}
.mr-card-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:2px}
.mr-card-title{margin:0;font-size:13px;font-weight:600;line-height:1.4}
.mr-card-count{color:var(--dsw-alias-label-tertiary);font-size:11px}
.mr-picker-path{display:flex;align-items:center;gap:6px;margin:2px 0 10px}
.mr-input{flex:auto;min-width:0;height:30px;padding:0 9px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px}
.mr-input:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:0;border-color:transparent}
.mr-crumbs{display:flex;align-items:center;gap:2px;margin:0 0 8px;padding:0 0 6px;overflow-x:auto;white-space:nowrap;border-bottom:1px solid var(--dsw-alias-border-l1);scrollbar-width:thin}
.mr-crumb{height:24px;padding:0 6px;border:0;border-radius:var(--dsw-radius-xs,4px);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;line-height:1;cursor:pointer;flex:none}
.mr-crumb:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mr-crumb[aria-current=true]{color:var(--dsw-alias-label-primary);font-weight:500}
.mr-dir-list{display:flex;flex-direction:column;margin:0;padding:0;list-style:none;max-height:min(46vh,380px);overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,8px)}
.mr-dir{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:0 10px;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;text-align:left;cursor:pointer}
.mr-dir:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mr-dir:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.mr-dir-name{flex:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mr-dir-hidden{opacity:.55}
.mr-dir-icon{display:flex;flex:none;color:var(--dsw-alias-label-tertiary)}
.mr-check{display:flex;align-items:center;gap:6px;margin:8px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11px;cursor:pointer}
.mr-check input{margin:0;accent-color:var(--dsw-alias-state-business-primary)}
.mr-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:14px}
@media (max-width:520px){.mr-dialog-head{padding:12px 10px 8px 14px}.mr-dialog-body{padding:0 14px 14px}.mr-actions .mr-btn,.mr-foot .mr-btn{min-height:36px}}
`

    /**
     * Convert an unknown thrown value into a display string.
     * @param {unknown} error - thrown value.
     * @returns {string} message.
     */
    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    /**
     * Localize a known Host/picker failure code, falling back to its message.
     * @param {Function} t - namespace-bound translate.
     * @param {unknown} error - thrown failure, possibly carrying a code.
     * @returns {string} display text.
     */
    function describeError(t, error) {
      const code = error !== null && typeof error === 'object' && 'code' in error ? error.code : undefined
      const status = error !== null && typeof error === 'object' && typeof error.status === 'number' ? error.status : undefined
      switch (code) {
        case 'workspace-not-found': return t('error.workspaceGone')
        case 'invalid-path': return t('error.invalidPath')
        case 'not-directory': return t('error.notDirectory')
        case 'too-many-roots': return t('error.tooMany')
        case 'directory-picker/unavailable': return t('error.pickerUnavailable')
        case 'not-found': return t('error.unavailable')
        case 'unauthorized': return t('error.unauthorized')
        case 'forbidden': return t('error.forbidden')
        default:
          if (typeof code === 'string' && code.startsWith('gateway/')) return t('error.unavailable')
          if (status === 401) return t('error.unauthorized')
          if (status === 403) return t('error.forbidden')
          if (status === 404 || status === 405 || status === 500 || status === 503) return t('error.unavailable')
          return messageOf(error)
      }
    }

    /**
     * Localize a cached state-load failure.
     * @param {Function} t - namespace-bound translate.
     * @param {object} snapshot - roots snapshot.
     * @returns {string} display text.
     */
    function describeSnapshotError(t, snapshot) {
      if (snapshot.errorCode !== undefined) {
        return describeError(t, { code: snapshot.errorCode, message: snapshot.error })
      }
      return snapshot.error
    }

    /** The mounted client context, set by apply before any surface mounts. */
    const HOST = { ctx: null }

    /**
     * Call one method of the Host's Typert Remote facade through the shared
     * `/api` channel. That channel is the transport the rest of the app uses,
     * so it works in the served Web page and in the Desktop shell alike.
     * @param {string} endpoint - facade method name.
     * @param {object} payload - named arguments for that method.
     * @returns {Promise<any>} the method's value.
     */
    async function callHost(endpoint, payload) {
      const ctx = HOST.ctx
      if (ctx === null) throw new Error('the Host connection is not available yet')
      let result
      try {
        result = await ctx.connection.rpc.call('/api', `${REMOTE_NAMESPACE}/${endpoint}`, { args: payload })
      } catch (error) {
        const failure = new Error(messageOf(error))
        failure.code = 'gateway/transport'
        throw failure
      }
      if (!result.ok) {
        const failure = new Error(
          result.error !== undefined && typeof result.error.message === 'string'
            ? result.error.message
            : 'the Host request failed',
        )
        if (result.error !== undefined && typeof result.error.code === 'string') failure.code = result.error.code
        throw failure
      }
      const envelope = result.value
      if (envelope !== null && typeof envelope === 'object' && envelope.ok === true) return envelope.value
      if (envelope !== null && typeof envelope === 'object' && envelope.ok === false) {
        const detail = envelope.error !== undefined && envelope.error !== null ? envelope.error : {}
        const failure = new Error(typeof detail.message === 'string' ? detail.message : 'the Host request failed')
        if (typeof detail.code === 'string') failure.code = detail.code
        throw failure
      }
      return envelope
    }

    /**
     * Read one directory level through the composed directory picker.
     * @param {object} ctx - client context.
     * @param {string | undefined} path - absolute directory or the host home.
     * @returns {Promise<object>} directory listing.
     */
    async function listDirectory(ctx, path) {
      const result = await ctx.remote.directoryPicker.list(path)
      if (!result.ok) {
        const failure = result.error ?? {}
        const error = new Error(typeof failure.message === 'string' ? failure.message : 'directory listing failed')
        error.code = failure.code
        throw error
      }
      return result.value
    }

    /**
     * Open the platform's folder chooser through the composed picker.
     * @param {object} ctx - client context.
     * @returns {Promise<string | null>} chosen path or null.
     */
    async function nativePick(ctx) {
      const result = await ctx.remote.directoryPicker.pick()
      if (!result.ok) {
        const failure = result.error ?? {}
        const error = new Error(typeof failure.message === 'string' ? failure.message : 'directory picker failed')
        error.code = failure.code
        throw error
      }
      return result.value
    }

    /**
     * Load the Host's workspace root state.
     * @param {string | undefined} sessionId - current session for the chip.
     * @returns {object} snapshot plus loader and replacer.
     */
    function useRootsData(sessionId) {
      const [snapshot, setSnapshot] = useState({ phase: 'loading', data: null, error: null, errorCode: undefined })
      const generation = useRef(0)
      const load = useCallback(async () => {
        const current = ++generation.current
        setSnapshot(previous => ({
          phase: previous.data === null ? 'loading' : 'ready',
          data: previous.data,
          error: null,
          errorCode: undefined,
        }))
        try {
          const data = await callHost('state', { sessionId })
          if (current === generation.current) setSnapshot({ phase: 'ready', data, error: null, errorCode: undefined })
        } catch (error) {
          if (current !== generation.current) return
          setSnapshot(previous => ({
            phase: previous.data === null ? 'error' : 'ready',
            data: previous.data,
            error: messageOf(error),
            errorCode: error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : undefined,
          }))
        }
      }, [sessionId])
      // A different Session must not briefly show the previous workspace.
      useEffect(() => {
        setSnapshot({ phase: 'loading', data: null, error: null, errorCode: undefined })
      }, [sessionId])
      useEffect(() => { void load() }, [load])
      const replace = useCallback((data) => {
        generation.current += 1
        setSnapshot({ phase: 'ready', data, error: null, errorCode: undefined })
      }, [])
      return { snapshot, load, replace }
    }

    /**
     * Run one add/remove mutation and return the fresh state it carried.
     * @param {'add'|'remove'} action - mutation endpoint.
     * @param {{ workspaceId: string, path: string, sessionId?: string }} input - request.
     * @returns {Promise<object>} fresh state.
     */
    async function mutate(action, input) {
      return callHost(action, {
        workspaceId: input.workspaceId,
        path: input.path,
        sessionId: input.sessionId,
      })
    }

    /** Open dialogs, innermost last: only the top one answers Escape. */
    const DIALOG_STACK = []

    /** A folder glyph at 14px, inheriting the current text colour. */
    function FolderIcon({ size = 14 }) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.3,
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
        h('path', { d: 'M1.75 3.5h4.1l1.4 1.7h6.99a.51.51 0 0 1 .51.51v6.79a.51.51 0 0 1-.51.51H1.75a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5Z' }),
      )
    }

    /** A plus glyph at 12px. */
    function PlusIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 12,
        height: 12,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        'aria-hidden': true,
      },
        h('path', { d: 'M8 3.25v9.5M3.25 8h9.5' }),
      )
    }

    /** A close glyph at 14px. */
    function CloseIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        'aria-hidden': true,
      },
        h('path', { d: 'm4 4 8 8M12 4l-8 8' }),
      )
    }

    /**
     * One modal surface. Escape closes only the topmost dialog; a backdrop
     * press closes; the body owns its scroll so a long workspace list cannot
     * move the page behind it.
     * @param {object} props - title, close handler, children and width flag.
     * @returns {object} React element.
     */
    function Dialog({ title, onClose, children, wide, closeLabel }) {
      const titleId = useId()
      const closeRef = useRef(null)
      const panelRef = useRef(null)
      const returnFocus = useRef(null)
      const onCloseRef = useRef(onClose)
      onCloseRef.current = onClose
      useEffect(() => {
        returnFocus.current = document.activeElement
        const id = setTimeout(() => { closeRef.current?.focus() }, 0)
        return () => {
          clearTimeout(id)
          const target = returnFocus.current
          if (target !== null && target !== undefined && target.isConnected !== false && typeof target.focus === 'function') {
            target.focus()
          }
        }
      }, [])
      useEffect(() => {
        const token = {}
        DIALOG_STACK.push(token)
        const focusable = () => {
          const root = panelRef.current
          if (root === null) return []
          return [...root.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
        }
        const onKey = (event) => {
          if (DIALOG_STACK[DIALOG_STACK.length - 1] !== token) return
          if (event.isComposing === true) return
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault()
            event.stopImmediatePropagation()
            onCloseRef.current()
            return
          }
          if (event.key !== 'Tab') return
          const stops = focusable()
          if (stops.length === 0) return
          const first = stops[0]
          const last = stops[stops.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKey, true)
        return () => {
          const at = DIALOG_STACK.indexOf(token)
          if (at !== -1) DIALOG_STACK.splice(at, 1)
          document.removeEventListener('keydown', onKey, true)
        }
      }, [])
      return h('div', {
        className: 'mr-overlay',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() },
      },
      h('div', {
        className: `mr-dialog${wide === true ? ' mr-dialog-wide' : ''}`,
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
        'data-multi-root-dialog': true,
        ref: panelRef,
      },
      h('div', { className: 'mr-dialog-head' },
        h('h2', { className: 'mr-dialog-title', id: titleId }, title),
        h('button', {
          type: 'button',
          className: 'mr-icon-btn',
          ref: closeRef,
          'aria-label': closeLabel ?? title,
          onClick: onClose,
        }, h(CloseIcon)),
      ),
      h('div', { className: 'mr-dialog-body' }, children),
      ))
    }

    /**
     * In-app folder browser for adding a root. Falls back to the platform
     * chooser when the composed picker has no browse capability.
     * @param {object} props - client context, copy, selection callbacks.
     * @returns {object} React element.
     */
    function FolderPicker({ ctx, t, onPick, onCancel, busy }) {
      const [listing, setListing] = useState(null)
      const [pathInput, setPathInput] = useState('')
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState(null)
      const [showHidden, setShowHidden] = useState(false)
      const [nativeOnly, setNativeOnly] = useState(false)
      const alive = useRef(true)
      const requestId = useRef(0)
      const tRef = useRef(t)
      tRef.current = t
      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])

      const go = useCallback(async (path) => {
        const current = ++requestId.current
        setLoading(true)
        setError(null)
        try {
          const next = await listDirectory(ctx, path)
          if (!alive.current || current !== requestId.current) return
          setListing(next)
          setPathInput(next.path)
        } catch (failure) {
          if (!alive.current || current !== requestId.current) return
          if (failure.code === 'directory-picker/unavailable') {
            setNativeOnly(true)
            setError(null)
          } else {
            setError(tRef.current('picker.failed', { message: describeError(tRef.current, failure) }))
          }
        } finally {
          if (alive.current && current === requestId.current) setLoading(false)
        }
      }, [ctx])

      const useNative = useCallback(async () => {
        const current = ++requestId.current
        setError(null)
        setLoading(true)
        try {
          const picked = await nativePick(ctx)
          if (picked !== null && alive.current && current === requestId.current) onPick(picked)
        } catch (failure) {
          if (alive.current && current === requestId.current) {
            setError(tRef.current('picker.failed', { message: describeError(tRef.current, failure) }))
          }
        } finally {
          if (alive.current && current === requestId.current) setLoading(false)
        }
      }, [ctx, onPick])

      useEffect(() => { void go(undefined) }, [go])

      const crumbs = listing === null ? [] : listing.crumbs ?? []
      const entries = listing === null
        ? []
        : (listing.entries ?? []).filter(entry => showHidden || !entry.hidden)

      return h(Dialog, { title: t('picker.title'), onClose: onCancel, wide: true, closeLabel: t('dialog.close') },
        !nativeOnly && h('div', { className: 'mr-picker-path' },
          h('input', {
            className: 'mr-input',
            type: 'text',
            value: pathInput,
            placeholder: t('picker.path'),
            'aria-label': t('picker.path'),
            spellCheck: false,
            autoComplete: 'off',
            onChange: (event) => { setPathInput(event.target.value) },
            onKeyDown: (event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              const value = pathInput.trim()
              void go(value === '' ? undefined : value)
            },
          }),
          h('button', {
            type: 'button',
            className: 'mr-btn mr-btn-outline',
            onClick: () => {
              const value = pathInput.trim()
              void go(value === '' ? undefined : value)
            },
          }, t('picker.go')),
        ),
        !nativeOnly && crumbs.length > 0 && h('div', { className: 'mr-crumbs', 'aria-label': t('picker.path') },
          crumbs.map(crumb => h('button', {
            key: crumb.path,
            type: 'button',
            className: 'mr-crumb',
            'aria-current': crumb.path === listing.path ? 'true' : undefined,
            title: crumb.path,
            onClick: () => { void go(crumb.path) },
          }, crumb.name)),
        ),
        error !== null && h('p', { className: 'mr-error', role: 'alert' }, error),
        nativeOnly
          ? h('div', { className: 'mr-actions' },
            h('p', { className: 'mr-hint' }, t('picker.nativeHint')),
            h('button', {
              type: 'button',
              className: 'mr-btn mr-btn-primary',
              disabled: loading || busy,
              onClick: () => { void useNative() },
            }, t('picker.native')),
            h('button', { type: 'button', className: 'mr-btn', onClick: onCancel, disabled: busy }, t('picker.cancel')),
          )
          : h(Fragment, null,
            loading && listing === null
              ? h('p', { className: 'mr-loading' }, t('picker.loading'))
              : h('ul', { className: 'mr-dir-list' },
                entries.length === 0
                  ? h('li', { className: 'mr-empty' }, t('picker.empty'))
                  : entries.map(entry => h('li', { key: entry.path },
                    h('button', {
                      type: 'button',
                      className: `mr-dir${entry.hidden ? ' mr-dir-hidden' : ''}`,
                      onClick: () => { void go(entry.path) },
                    },
                    h('span', { className: 'mr-dir-icon' }, h(FolderIcon, { size: 13 })),
                    h('span', { className: 'mr-dir-name' }, entry.name),
                    )),
                  ),
              ),
            h('label', { className: 'mr-check' },
              h('input', {
                type: 'checkbox',
                checked: showHidden,
                onChange: (event) => { setShowHidden(event.target.checked) },
              }),
              h('span', null, t('picker.showHidden')),
            ),
            h('div', { className: 'mr-foot' },
              busy && h('span', { className: 'mr-status' }, t('dialog.busy')),
              h('button', { type: 'button', className: 'mr-btn', onClick: onCancel, disabled: busy }, t('picker.cancel')),
              h('button', {
                type: 'button',
                className: 'mr-btn mr-btn-primary',
                disabled: listing === null || loading || busy,
                onClick: () => { if (listing !== null) onPick(listing.path) },
              }, t('picker.select')),
            ),
          ),
      )
    }

    /**
     * One workspace's root list with add and remove controls.
     * @param {object} props - workspace view, copy and mutation callbacks.
     * @returns {object} React element.
     */
    function WorkspaceRoots({ workspace, t, busy, onAdd, onRemove, showHint = true }) {
      return h(Fragment, null,
        h('ul', { className: 'mr-roots' },
          workspace.roots.map(root => h('li', { className: 'mr-root', key: root.path, 'data-multi-root-path': root.path },
            h('span', { className: 'mr-root-icon' }, h(FolderIcon)),
            h('span', { className: 'mr-root-text' },
              h('span', { className: 'mr-root-name' },
                h('span', null, root.name),
                root.primary && h('span', { className: 'mr-badge' }, t('dialog.primary')),
                !root.exists && h('span', { className: 'mr-badge mr-badge-missing' }, t('dialog.missing')),
              ),
              h('span', { className: 'mr-root-path' }, root.path),
            ),
            !root.primary && h('button', {
              type: 'button',
              className: 'mr-remove',
              title: t('dialog.remove', { name: root.name }),
              'aria-label': t('dialog.remove', { name: root.name }),
              disabled: busy,
              onClick: () => { void onRemove(root.path) },
            }, h(CloseIcon)),
          )),
        ),
        workspace.roots.length === 1 && h('p', { className: 'mr-empty' }, t('dialog.none')),
        h('div', { className: 'mr-actions' },
          h('button', {
            type: 'button',
            className: 'mr-btn mr-btn-outline',
            disabled: busy,
            onClick: onAdd,
          }, h(PlusIcon), t('dialog.add')),
          busy && h('span', { className: 'mr-status' }, t('dialog.busy')),
        ),
        showHint
          ? h('p', { className: 'mr-hint' }, t('dialog.hint'))
          : h('p', { className: 'mr-hint' }, t('settings.primaryNote')),
      )
    }

    /**
     * The composer chip and its management dialog for one session.
     * @param {object} props - slot props carrying the session identity.
     * @returns {object | null} React element.
     */
    function RootsChip({ sessionId, t: providedT }) {
      const t = providedT ?? I18N.t
      const { snapshot, load, replace } = useRootsData(sessionId)
      const [open, setOpen] = useState(false)
      const workspace = snapshot.data === null
        ? undefined
        : snapshot.data.workspaces.find(entry => entry.workspaceId === snapshot.data.currentWorkspaceId)
      if (workspace === undefined && snapshot.phase !== 'error' && !open) return null
      const extras = workspace === undefined
        ? 0
        : workspace.roots.filter(root => !root.primary).length
      const label = snapshot.phase === 'error'
        ? t('chip.unavailable')
        : extras > 0
          ? t('chip.title', { count: String(extras) })
          : t('chip.none')
      return h(Fragment, null,
        h('button', {
          type: 'button',
          className: `mr-chip${snapshot.phase === 'error' ? ' mr-chip-warn' : ''}`,
          title: label,
          'aria-label': label,
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'data-multi-root-chip': true,
          onClick: () => { setOpen(true); void load() },
        }, h(FolderIcon), extras > 0 && h('span', { className: 'mr-chip-count' }, String(extras))),
        open && ReactDOM.createPortal(
          h(RootsDialog, {
            sessionId,
            workspace,
            snapshot,
            t,
            replace,
            reload: load,
            onClose: () => { setOpen(false) },
          }),
          document.body,
        ),
      )
    }

    /**
     * The chip's dialog: current workspace roots and the add flow.
     * @param {object} props - workspace view, copy and state actions.
     * @returns {object} React element.
     */
    function RootsDialog({ sessionId, workspace, snapshot, t, replace, reload, onClose }) {
      const [picker, setPicker] = useState(false)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [notice, setNotice] = useState(null)

      const add = useCallback(async (path) => {
        if (workspace === undefined) return
        setBusy(true)
        setError(null)
        setNotice(null)
        try {
          const data = await mutate('add', { sessionId, workspaceId: workspace.workspaceId, path })
          replace(data)
          setPicker(false)
          setNotice(data.added === false ? t('dialog.exists') : t('dialog.added', { path }))
        } catch (failure) {
          // The picker covers this dialog, so put the failure on the surface
          // the user can actually see.
          setPicker(false)
          setError(t('error.actionFailed', { message: describeError(t, failure) }))
        } finally {
          setBusy(false)
        }
      }, [replace, sessionId, t, workspace])

      const remove = useCallback(async (path) => {
        if (workspace === undefined) return
        setBusy(true)
        setError(null)
        setNotice(null)
        try {
          const data = await mutate('remove', { sessionId, workspaceId: workspace.workspaceId, path })
          replace(data)
          setNotice(data.removed === false ? t('dialog.absent') : t('dialog.removed', { path }))
        } catch (failure) {
          setError(t('error.actionFailed', { message: describeError(t, failure) }))
        } finally {
          setBusy(false)
        }
      }, [replace, sessionId, t, workspace])

      const body = workspace === undefined
        ? snapshot.phase === 'loading' && snapshot.error === null
          ? h('p', { className: 'mr-loading' }, t('dialog.loading'))
          : h(Fragment, null,
            h('p', { className: 'mr-error', role: 'alert' },
              snapshot.error === null ? t('chip.unavailable') : t('dialog.failed', { message: describeSnapshotError(t, snapshot) })),
            h('div', { className: 'mr-foot' },
              h('button', { type: 'button', className: 'mr-btn', onClick: onClose }, t('dialog.close')),
              h('button', { type: 'button', className: 'mr-btn mr-btn-primary', onClick: () => { void reload() } }, t('dialog.retry')),
            ),
          )
        : h(Fragment, null,
          h('p', { className: 'mr-workspace-title' }, workspace.title),
          h('p', { className: 'mr-workspace-path' }, workspace.path),
          snapshot.error !== null && h('p', { className: 'mr-error', role: 'alert' }, t('dialog.failed', { message: describeSnapshotError(t, snapshot) })),
          h(WorkspaceRoots, {
            workspace,
            t,
            busy,
            onAdd: () => { setPicker(true) },
            onRemove: remove,
          }),
          notice !== null && h('p', { className: 'mr-status', role: 'status' }, notice),
          error !== null && h('p', { className: 'mr-error', role: 'alert' }, error),
        )

      return h(Fragment, null,
        h(Dialog, { title: workspace === undefined ? t('chip.unavailable') : t('dialog.title'), onClose, closeLabel: t('dialog.close') },
          body,
        ),
        picker && ReactDOM.createPortal(
          h(FolderPicker, {
            ctx: I18N.ctx,
            t,
            busy,
            onPick: (path) => { void add(path) },
            onCancel: () => { setPicker(false) },
          }),
          document.body,
        ),
      )
    }

    /**
     * Settings page listing every workspace and its roots.
     * @returns {object} React element.
     */
    function SettingsPage({ t: providedT }) {
      const t = providedT ?? I18N.t
      const { snapshot, load, replace } = useRootsData(undefined)
      const [pickerFor, setPickerFor] = useState(null)
      const [busyIds, setBusyIds] = useState(() => new Set())
      const [errorId, setErrorId] = useState(null)
      const [error, setError] = useState(null)
      const [notice, setNotice] = useState(null)

      const markBusy = useCallback((workspaceId, busy) => {
        setBusyIds((previous) => {
          const next = new Set(previous)
          if (busy) next.add(workspaceId)
          else next.delete(workspaceId)
          return next
        })
      }, [])

      const add = useCallback(async (workspaceId, path) => {
        markBusy(workspaceId, true)
        setError(null)
        setErrorId(null)
        setNotice(null)
        try {
          const data = await mutate('add', { workspaceId, path })
          replace(data)
          setPickerFor(null)
          setNotice(data.added === false ? t('dialog.exists') : t('dialog.added', { path }))
        } catch (failure) {
          // The picker covers the settings panel; close it so the card's error
          // is visible.
          setPickerFor(null)
          setErrorId(workspaceId)
          setError(t('error.actionFailed', { message: describeError(t, failure) }))
        } finally {
          markBusy(workspaceId, false)
        }
      }, [markBusy, replace, t])

      const remove = useCallback(async (workspaceId, path) => {
        markBusy(workspaceId, true)
        setError(null)
        setErrorId(null)
        setNotice(null)
        try {
          const data = await mutate('remove', { workspaceId, path })
          replace(data)
          setNotice(data.removed === false ? t('dialog.absent') : t('dialog.removed', { path }))
        } catch (failure) {
          setErrorId(workspaceId)
          setError(t('error.actionFailed', { message: describeError(t, failure) }))
        } finally {
          markBusy(workspaceId, false)
        }
      }, [markBusy, replace, t])

      if (snapshot.data === null) {
        if (snapshot.phase === 'error') {
          return h('div', { className: 'mr-settings' },
            h('p', { className: 'mr-error', role: 'alert' }, t('settings.failed', { message: describeSnapshotError(t, snapshot) })),
            h('div', { className: 'mr-actions' },
              h('button', { type: 'button', className: 'mr-btn mr-btn-primary', onClick: () => { void load() } }, t('settings.retry')),
            ),
          )
        }
        return h('p', { className: 'mr-loading' }, t('settings.loading'))
      }

      const workspaces = snapshot.data.workspaces
      return h('div', { className: 'mr-settings' },
        h('h2', { className: 'mr-settings-title' }, t('settings.nav')),
        h('p', { className: 'mr-lead' }, t('settings.lead')),
        notice !== null && h('p', { className: 'mr-status', role: 'status' }, notice),
        snapshot.error !== null && h('div', { className: 'mr-actions' },
          h('p', { className: 'mr-error', role: 'alert' }, t('settings.failed', { message: describeSnapshotError(t, snapshot) })),
          h('button', { type: 'button', className: 'mr-btn mr-btn-outline', onClick: () => { void load() } }, t('settings.retry')),
        ),
        workspaces.length === 0 && h('p', { className: 'mr-empty' }, t('settings.empty')),
        workspaces.map(workspace => h('section', { className: 'mr-card', key: workspace.workspaceId, 'data-multi-root-workspace': workspace.workspaceId },
          h('div', { className: 'mr-card-head' },
            h('h3', { className: 'mr-card-title' }, workspace.title),
            h('span', { className: 'mr-card-count' }, t('settings.roots', { count: String(workspace.roots.length) })),
            !workspace.exists && h('span', { className: 'mr-badge mr-badge-missing' }, t('dialog.missing')),
          ),
          h('p', { className: 'mr-workspace-path' }, workspace.path),
          h(WorkspaceRoots, {
            workspace,
            t,
            busy: busyIds.has(workspace.workspaceId),
            onAdd: () => { setPickerFor(workspace.workspaceId) },
            onRemove: (path) => { void remove(workspace.workspaceId, path) },
            showHint: false,
          }),
          errorId === workspace.workspaceId && error !== null && h('p', { className: 'mr-error', role: 'alert' }, error),
        )),
        pickerFor !== null && ReactDOM.createPortal(
          h(FolderPicker, {
            ctx: I18N.ctx,
            t,
            busy: busyIds.size > 0,
            onPick: (path) => { void add(pickerFor, path) },
            onCancel: () => { setPickerFor(null) },
          }),
          document.body,
        ),
      )
    }

    /** Locale-bound translate plus the mounted client context, read by components. */
    const I18N = { t: (key) => key, ctx: null }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.directoryPicker', 'connection'],
      apply(ctx) {
        I18N.ctx = ctx
        HOST.ctx = ctx
        I18N.t = ctx.locale.bind(NS)

        // One style element for both surfaces, removed when the plugin unloads.
        const styleId = `${PLUGIN_ID}/multi-root.css`
        ctx.effect(() => {
          let tag = document.querySelector(`style[data-plugin-css=${JSON.stringify(styleId)}]`)
          const created = tag === null
          if (tag === null) {
            tag = document.createElement('style')
            tag.dataset.plugin = PLUGIN_ID
            tag.dataset.pluginCss = styleId
            tag.textContent = CSS
            document.head.appendChild(tag)
          }
          return () => {
            if (created && tag !== null && tag.parentNode !== null) tag.parentNode.removeChild(tag)
          }
        }, 'dsh-multi-root: styles')

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-multi-root: dictionaries')

        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'multi-root',
          order: 40,
          label: () => I18N.t('dialog.title'),
          locale: NS,
        }, RootsChip))

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'multi-root',
          order: 30,
          label: () => I18N.t('settings.nav'),
          locale: NS,
        }, SettingsPage))
      },
    }
  },
})