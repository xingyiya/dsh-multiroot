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
    const EXPLORER_KIND = 'multi-root-folders'
    const EXPLORER_ID = '@local/dsh-multi-root/explorer'
    const ROOTS_CHANGED = 'dsh-multi-root:changed'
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
      'dialog.browse': 'Browse folders',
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
      'explorer.title': 'Workspace folders',
      'explorer.guide': 'Browse every folder in this workspace',
      'explorer.open': 'Browse workspace folders',
      'explorer.refresh': 'Refresh folders',
      'explorer.showHidden': 'Show hidden entries',
      'explorer.hideHidden': 'Hide hidden entries',
      'explorer.loading': 'Reading folders…',
      'explorer.empty': 'This folder is empty.',
      'explorer.emptyHidden': 'Only hidden entries are here.',
      'explorer.notPreviewable': 'Not previewable here (symlink or special file)',
      'explorer.truncated': 'Showing the first entries only.',
      'explorer.retry': 'Retry',
      'explorer.error': 'Cannot read this folder: {message}',
      'explorer.addHint': 'Add more folders with the folder chip in the composer, or from Settings → Workspace folders.',
      'explorer.addHintNone': 'Add folders with the folder chip in the composer, or from Settings → Workspace folders.',
      'explorer.noWorkspace': 'This session is not attached to a workspace.',
      'explorer.openFile': 'Open {name}',
      'explorer.folders': '{count} folders',
      'explorer.foldersOne': '1 folder',
      'error.actionFailed': 'Could not update workspace folders: {message}',
      'error.unauthorized': 'Your session is not authorized. Reload the page and try again.',
      'error.forbidden': 'This browser is not allowed to change workspace folders.',
      'error.unavailable': 'The workspace folder service is unavailable.',
      'error.workspaceGone': 'That workspace is no longer registered.',
      'error.invalidPath': 'That folder does not exist or the path is not absolute.',
      'error.outsideRoot': 'That folder is outside this workspace\'s roots.',
      'error.unreadable': 'That folder cannot be read.',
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
      'dialog.browse': '浏览文件夹',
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
      'explorer.title': '工作区文件夹',
      'explorer.guide': '浏览此工作区的所有文件夹',
      'explorer.open': '浏览工作区文件夹',
      'explorer.refresh': '刷新文件夹',
      'explorer.showHidden': '显示隐藏条目',
      'explorer.hideHidden': '隐藏隐藏条目',
      'explorer.loading': '正在读取文件夹…',
      'explorer.empty': '此文件夹为空。',
      'explorer.emptyHidden': '这里只有隐藏条目。',
      'explorer.notPreviewable': '此处无法预览（符号链接或特殊文件）',
      'explorer.truncated': '仅显示前一部分条目。',
      'explorer.retry': '重试',
      'explorer.error': '无法读取此文件夹：{message}',
      'explorer.addHint': '可通过输入框的文件夹图标或“设置 → 工作区文件夹”添加更多目录。',
      'explorer.addHintNone': '可通过输入框的文件夹图标或“设置 → 工作区文件夹”添加目录。',
      'explorer.noWorkspace': '此会话未关联工作区。',
      'explorer.openFile': '打开 {name}',
      'explorer.folders': '{count} 个文件夹',
      'explorer.foldersOne': '1 个文件夹',
      'error.actionFailed': '无法更新工作区文件夹：{message}',
      'error.unauthorized': '当前会话未获授权。请刷新页面后重试。',
      'error.forbidden': '当前浏览器无权修改工作区文件夹。',
      'error.unavailable': '工作区文件夹服务不可用。',
      'error.workspaceGone': '该工作区已不存在。',
      'error.invalidPath': '该文件夹不存在，或路径不是绝对路径。',
      'error.outsideRoot': '该文件夹不在这个工作区的根目录范围内。',
      'error.unreadable': '无法读取该文件夹。',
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
.mr-tab-tool{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-tertiary);line-height:1;cursor:pointer;flex:none}
.mr-tab-tool:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mr-tab-tool:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.mr-title-icon{display:inline-flex;align-items:center;margin-right:4px;color:var(--dsw-alias-label-tertiary);vertical-align:-2px}
.mr-explorer{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--dsw-alias-label-primary);font-size:12px}
.mr-explorer-head{display:flex;align-items:center;gap:6px;flex:none;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.mr-explorer-title{flex:auto;min-width:0;font-weight:600;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mr-explorer-count{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px}
.mr-explorer-tools{display:flex;align-items:center;gap:2px;flex:none}
.mr-explorer-body{flex:auto;min-height:0;overflow:auto;padding:4px 6px 14px;overscroll-behavior:contain}
.mr-tree-root{margin:2px 0 6px}
.mr-tree-root-head{display:flex;align-items:center;gap:6px;width:100%;padding:5px 6px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.mr-tree-root-head:hover,.mr-tree-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mr-tree-root-head:focus-visible,.mr-tree-row:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-1px}
.mr-tree-root-text{flex:auto;min-width:0;display:flex;flex-direction:column;gap:1px}
.mr-tree-root-name{display:flex;align-items:center;gap:5px;font-weight:500;line-height:1.35}
.mr-tree-root-path{color:var(--dsw-alias-label-tertiary);font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:10px;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mr-tree-caret{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;flex:none;color:var(--dsw-alias-label-tertiary);transition:transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,ease)}
.mr-tree-caret-open{transform:rotate(90deg)}
.mr-tree-icon{display:inline-flex;align-items:center;color:var(--dsw-alias-label-tertiary);flex:none}
.mr-tree-name{flex:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.35}
.mr-tree-row{display:flex;align-items:center;gap:6px;width:100%;height:26px;padding:0 6px;border:0;border-radius:var(--dsw-radius-xs,4px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.mr-tree-row-static{cursor:default;color:var(--dsw-alias-label-tertiary)}
.mr-tree-row-static:hover{background:transparent}
.mr-tree-row:hover .mr-tree-icon,.mr-tree-row:hover .mr-tree-caret{color:var(--dsw-alias-label-secondary)}
.mr-tree-note{margin:4px 0 4px 22px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.45;overflow-wrap:anywhere}
.mr-tree-error{margin:4px 0 4px 22px;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:1.45;overflow-wrap:anywhere}
.mr-tree-retry{margin-top:4px}
.mr-explorer-hint{margin:14px 8px 4px;padding:10px;border:1px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md,8px);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.5}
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
        case 'outside-root': return t('error.outsideRoot')
        case 'unreadable': return t('error.unreadable')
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
      useEffect(() => {
        const onChange = () => { void load() }
        window.addEventListener(ROOTS_CHANGED, onChange)
        return () => { window.removeEventListener(ROOTS_CHANGED, onChange) }
      }, [load])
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

    /** The explorer's own mark: a folder outline in the Harness business blue. */
    function ExplorerIcon({ size = 16 }) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'var(--dsw-alias-state-business-primary, #4177e6)',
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
    function WorkspaceRoots({ workspace, t, busy, onAdd, onRemove, onBrowse, showHint = true }) {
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
          onBrowse !== undefined && h('button', {
            type: 'button',
            className: 'mr-btn',
            disabled: busy,
            onClick: onBrowse,
          }, h(FolderIcon), t('dialog.browse')),
          busy && h('span', { className: 'mr-status' }, t('dialog.busy')),
        ),
        showHint
          ? h('p', { className: 'mr-hint' }, t('dialog.hint'))
          : h('p', { className: 'mr-hint' }, t('settings.primaryNote')),
      )
    }

    /** Dispatch the roots-changed event every roots view listens to. */
    function notifyRootsChanged() {
      try {
        window.dispatchEvent(new CustomEvent(ROOTS_CHANGED))
      } catch {
        // A non-browser test harness has no window event target.
      }
    }

    /**
     * Open the multi-root explorer tab in the right sidebar.
     * @param {object} ctx - client context.
     * @param {string | undefined} sessionId - session to open it for.
     */
    function openExplorer(ctx, sessionId) {
      try {
        const right = ctx.sidebarRight
        if (right === undefined) return
        if (typeof right.isExpanded === 'function' && !right.isExpanded()) right.toggleExpanded()
        if (sessionId !== undefined && typeof right.openTabIn === 'function') right.openTabIn(sessionId, EXPLORER_KIND)
        else right.openTab(EXPLORER_KIND)
      } catch (error) {
        console.warn('[dsh-multi-root] cannot open the workspace folders tab:', error)
      }
    }

    /**
     * Build the resource address the standard file viewer claims.
     * @param {string} sessionId - session whose workspace resolves the path.
     * @param {string} path - absolute file path.
     * @returns {string} dsh-resource address.
     */
    function fileAddress(sessionId, path) {
      const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
      const encoded = normalized.split('/').map(segment => encodeURIComponent(segment).replace(/%3A/gi, ':')).join('/')
      return `dsh-resource://file/session/${encodeURIComponent(sessionId)}/${encoded}`
    }

    /**
     * Filter and order one directory level for the tree.
     * @param {object[]} entries - Host listing entries.
     * @param {boolean} showHidden - whether dot-prefixed entries stay.
     * @returns {object[]} directory-first ordered entries.
     */
    function treeEntries(entries, showHidden) {
      return entries
        .filter(entry => showHidden || !entry.hidden)
        .sort((left, right) => {
          const leftRank = left.type === 'directory' ? 0 : 1
          const rightRank = right.type === 'directory' ? 0 : 1
          if (leftRank !== rightRank) return leftRank - rightRank
          return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
        })
    }

    /** A chevron that points down when its branch is open. */
    function ChevronIcon({ open }) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 12,
        height: 12,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: `mr-tree-caret${open ? ' mr-tree-caret-open' : ''}`,
        'aria-hidden': true,
      }, h('path', { d: 'm6 3.5 5 4.5-5 4.5' }))
    }

    /** A file glyph at 13px. */
    function FileIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 13,
        height: 13,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.2,
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: 'M4 1.75h5l3 3v9.5H4z' }),
      h('path', { d: 'M9 1.75v3.25h3' }),
      )
    }

    /** A refresh glyph at 14px. */
    function RefreshIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: 'M13 8a5 5 0 1 1-1.6-3.7' }),
      h('path', { d: 'M13 2.5V5.5H10' }),
      )
    }

    /** An eye glyph at 14px; closed when hidden entries are suppressed. */
    function EyeIcon({ open }) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      open
        ? h('path', { d: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z' })
        : h('path', { d: 'M2 2l12 12M6.5 6.7A2.2 2.2 0 0 0 8 10.2c.6 0 1.1-.2 1.5-.6M4.2 4.4C2.6 5.6 1.5 8 1.5 8S4 12.5 8 12.5c1 0 1.9-.3 2.7-.7M7 3.6c.3 0 .7-.1 1-.1 4 0 6.5 4.5 6.5 4.5s-.8 1.4-2 2.5' }),
      open && h('circle', { cx: 8, cy: 8, r: 2.1 }),
      )
    }

    /**
     * One expanded directory's children.
     * @param {object} props - level, depth, tree helpers and copy.
     * @returns {object} React element.
     */
    function DirLevel({ level, path, depth, levels, loadDir, showHidden, openFile, t }) {
      const all = level?.entries ?? []
      // A retry keeps the previous rows on screen; only the first read waits.
      if (level === undefined || (level.phase === 'loading' && all.length === 0)) {
        return h('p', { className: 'mr-tree-note', role: 'status' }, t('explorer.loading'))
      }
      const entries = treeEntries(all, showHidden)
      const failure = level.phase === 'error'
        ? h('div', { className: 'mr-tree-error', role: 'alert' },
          h('span', null, t('explorer.error', { message: level.error })),
          h('div', null, h('button', {
            type: 'button',
            className: 'mr-btn mr-btn-outline mr-tree-retry',
            onClick: () => { void loadDir(path) },
          }, t('explorer.retry'))),
        )
        : null
      if (failure !== null && all.length === 0) return failure
      if (entries.length === 0) {
        return h(Fragment, null,
          failure,
          h('p', { className: 'mr-tree-note', role: 'status' },
            all.length > 0 ? t('explorer.emptyHidden') : t('explorer.empty')),
        )
      }
      return h(Fragment, null,
        failure,
        entries.map(entry => entry.type === 'directory'
          ? h(DirNode, {
            key: entry.path,
            entry,
            depth,
            levels,
            loadDir,
            showHidden,
            openFile,
            t,
          })
          : entry.type === 'file'
            ? h('button', {
              key: entry.path,
              type: 'button',
              className: 'mr-tree-row',
              style: { paddingLeft: `${String(6 + depth * 12)}px` },
              title: entry.path,
              'aria-label': t('explorer.openFile', { name: entry.name }),
              onClick: () => { openFile(entry.path) },
            },
            h('span', { className: 'mr-tree-caret' }),
            h('span', { className: 'mr-tree-icon' }, h(FileIcon)),
            h('span', { className: 'mr-tree-name' }, entry.name),
            )
            // A symlink that leaves the roots, a symlinked file, or a socket:
            // shown for orientation, never offered as a target.
            : h('div', {
              key: entry.path,
              className: 'mr-tree-row mr-tree-row-static',
              style: { paddingLeft: `${String(6 + depth * 12)}px` },
              title: t('explorer.notPreviewable'),
              'aria-disabled': true,
            },
            h('span', { className: 'mr-tree-caret' }),
            h('span', { className: 'mr-tree-icon' }, h(FileIcon)),
            h('span', { className: 'mr-tree-name' }, entry.name),
            )),
        level.truncated === true && h('p', { className: 'mr-tree-note', role: 'status' }, t('explorer.truncated')),
      )
    }

    /**
     * One collapsible directory row and its lazily loaded children.
     * @param {object} props - entry, depth and tree helpers.
     * @returns {object} React element.
     */
    function DirNode({ entry, depth, levels, loadDir, showHidden, openFile, t }) {
      const [open, setOpen] = useState(false)
      const level = levels[entry.path]
      useEffect(() => {
        if (open && level === undefined) void loadDir(entry.path)
      }, [open, level, loadDir, entry.path])
      return h(Fragment, null,
        h('button', {
          type: 'button',
          className: 'mr-tree-row',
          style: { paddingLeft: `${String(6 + depth * 12)}px` },
          title: entry.path,
          'aria-expanded': open,
          onClick: () => { setOpen(value => !value) },
        },
        h(ChevronIcon, { open }),
        h('span', { className: 'mr-tree-icon' }, h(FolderIcon)),
        h('span', { className: 'mr-tree-name' }, entry.name),
        ),
        open && h(DirLevel, {
          level,
          path: entry.path,
          depth: depth + 1,
          levels,
          loadDir,
          showHidden,
          openFile,
          t,
        }),
      )
    }

    /**
     * One workspace root and its lazily loaded tree.
     * @param {object} props - root view, tree mode and open state.
     * @returns {object} React element.
     */
    function RootTree({ root, workspaceId, openFile, t, showHidden, open, onToggle, refreshToken }) {
      const [levels, setLevels] = useState({})
      const alive = useRef(true)
      // One epoch per tree generation: a refresh retires every in-flight load,
      // while sibling folders expanded at the same time keep their own results.
      const epoch = useRef(0)
      // One request per path at a time: a re-expand reuses the pending read.
      const inFlight = useRef(new Set())
      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])
      useEffect(() => {
        epoch.current += 1
        inFlight.current.clear()
        setLevels({})
      }, [refreshToken, workspaceId, root.path])
      const loadDir = useCallback(async (path) => {
        if (inFlight.current.has(path)) return
        inFlight.current.add(path)
        const at = epoch.current
        setLevels(previous => ({ ...previous, [path]: { phase: 'loading', entries: previous[path]?.entries } }))
        try {
          const data = await callHost('list', { workspaceId, path })
          if (!alive.current || at !== epoch.current) return
          setLevels(previous => ({
            ...previous,
            [path]: { phase: 'ready', entries: data.entries ?? [], truncated: data.truncated === true },
          }))
        } catch (error) {
          if (!alive.current || at !== epoch.current) return
          setLevels(previous => ({
            ...previous,
            [path]: { phase: 'error', error: describeError(t, error), entries: previous[path]?.entries },
          }))
        } finally {
          inFlight.current.delete(path)
        }
      }, [workspaceId, t])
      const level = levels[root.path]
      useEffect(() => {
        if (open && level === undefined) void loadDir(root.path)
      }, [open, level, loadDir, root.path])
      return h('section', { className: 'mr-tree-root' },
        h('button', {
          type: 'button',
          className: 'mr-tree-root-head',
          'aria-expanded': open,
          onClick: () => { onToggle(root) },
        },
        h(ChevronIcon, { open }),
        h('span', { className: 'mr-tree-icon' }, h(FolderIcon)),
        h('span', { className: 'mr-tree-root-text' },
          h('span', { className: 'mr-tree-root-name' },
            h('span', null, root.name),
            root.primary && h('span', { className: 'mr-badge' }, t('dialog.primary')),
            !root.exists && h('span', { className: 'mr-badge mr-badge-missing' }, t('dialog.missing')),
          ),
          h('span', { className: 'mr-tree-root-path' }, root.path),
        ),
        ),
        open && h(DirLevel, {
          level,
          path: root.path,
          depth: 1,
          levels,
          loadDir,
          showHidden,
          openFile,
          t,
        }),
      )
    }

    /**
     * The right-sidebar multi-root explorer page.
     * @param {object} props - tab runtime props and copy.
     * @returns {object} React element.
     */
    function ExplorerBody(props) {
      const t = props.t ?? I18N.t
      const sessionId = props.sessionId
      const { tab, panel } = props.useTabInfo()
      const { snapshot, load } = useRootsData(sessionId)
      const [showHidden, setShowHidden] = useState(false)
      // The primary root starts open; additional roots start collapsed so a
      // workspace with many roots makes one read, not one per root.
      const [collapsed, setCollapsed] = useState(() => new Set())
      const [expandedExtras, setExpandedExtras] = useState(() => new Set())
      const [refreshToken, setRefreshToken] = useState(0)
      // The preview pane this tab opens files into. It is created once by
      // splitting the explorer's own pane, so the first and every later open
      // land in the same place instead of following whichever pane is active.
      const previewPane = useRef(undefined)
      const workspace = snapshot.data === null
        ? undefined
        : snapshot.data.workspaces.find(entry => entry.workspaceId === snapshot.data.currentWorkspaceId)
      const workspaceId = workspace === undefined ? undefined : workspace.workspaceId
      const refresh = useCallback(() => {
        setRefreshToken(value => value + 1)
        void load()
      }, [load])
      // The right sidebar routes its refresh command (and shortcut) here.
      useEffect(() => tab.actions.bindCommands({ refresh }), [tab.actions, refresh])
      // Switching workspace or Session must not carry a stale open/closed set.
      const rootSignature = workspace === undefined
        ? ''
        : workspace.roots.map(root => root.path).join('\u0000')
      useEffect(() => {
        setCollapsed(new Set())
        setExpandedExtras(new Set())
      }, [workspaceId, rootSignature])
      const toggleRoot = (root) => {
        const update = root.primary ? setCollapsed : setExpandedExtras
        update((previous) => {
          const next = new Set(previous)
          if (next.has(root.path)) next.delete(root.path)
          else next.add(root.path)
          return next
        })
      }
      const isOpen = (root) => root.primary ? !collapsed.has(root.path) : expandedExtras.has(root.path)
      // One preview pane for the whole explorer. The first file splits this
      // pane once and every later file reuses the pane it created, so opens do
      // not follow whichever pane happens to be active.
      useEffect(() => { previewPane.current = undefined }, [sessionId])
      const addressOpen = useCallback((address) => {
        const right = I18N.ctx?.sidebarRight
        return right !== undefined && typeof right.tabsIn === 'function'
          && right.tabsIn(sessionId).some(record => record.contentId === address)
      }, [sessionId])
      const openFile = useCallback((path) => {
        const address = fileAddress(sessionId, path)
        const right = I18N.ctx?.sidebarRight
        if (previewPane.current !== undefined) {
          try {
            tab.actions.openResource(address, { paneId: previewPane.current })
          } catch (error) {
            console.warn('[dsh-multi-root] cannot open the selected file:', error)
          }
          // The remembered pane may have been closed; fall back to a fresh one.
          if (addressOpen(address)) return
          previewPane.current = undefined
        }
        let paneId
        if (right !== undefined && panel !== undefined && panel.isFloating !== true && typeof right.split === 'function') {
          paneId = right.split(panel.id) ?? undefined
        }
        if (paneId !== undefined) previewPane.current = paneId
        try {
          tab.actions.openResource(address, paneId === undefined ? {} : { paneId })
          if (!addressOpen(address) && paneId !== undefined) {
            previewPane.current = undefined
            tab.actions.openResource(address)
          }
        } catch (error) {
          console.warn('[dsh-multi-root] cannot open the selected file:', error)
        }
      }, [addressOpen, panel, sessionId, tab])
      if (workspace === undefined) {
        const failed = snapshot.error !== null
        return h('div', { className: 'mr-explorer' },
          h('div', { className: 'mr-explorer-head' },
            h('span', { className: 'mr-explorer-title' }, t('explorer.title')),
          ),
          h('div', { className: 'mr-explorer-body' },
            failed
              ? h(Fragment, null,
                h('p', { className: 'mr-error', role: 'alert' }, t('explorer.error', { message: describeSnapshotError(t, snapshot) })),
                h('div', { className: 'mr-actions' },
                  h('button', { type: 'button', className: 'mr-btn mr-btn-primary', onClick: () => { void load() } }, t('explorer.retry')),
                ),
              )
              : snapshot.data === null
                ? h('p', { className: 'mr-loading' }, t('explorer.loading'))
                : h('p', { className: 'mr-empty' }, t('explorer.noWorkspace')),
          ),
        )
      }
      const extras = workspace.roots.filter(root => !root.primary).length
      return h('div', { className: 'mr-explorer' },
        h('div', { className: 'mr-explorer-head' },
          h('span', { className: 'mr-explorer-title' }, t('explorer.title')),
          h('span', { className: 'mr-explorer-count' }, workspace.roots.length === 1
            ? t('explorer.foldersOne')
            : t('explorer.folders', { count: String(workspace.roots.length) })),
          h('div', { className: 'mr-explorer-tools' },
            h('button', {
              type: 'button',
              className: 'mr-tab-tool',
              title: t(showHidden ? 'explorer.hideHidden' : 'explorer.showHidden'),
              'aria-label': t(showHidden ? 'explorer.hideHidden' : 'explorer.showHidden'),
              'aria-pressed': showHidden,
              onClick: () => { setShowHidden(value => !value) },
            }, h(EyeIcon, { open: showHidden })),
            h('button', {
              type: 'button',
              className: 'mr-tab-tool',
              title: t('explorer.refresh'),
              'aria-label': t('explorer.refresh'),
              onClick: refresh,
            }, h(RefreshIcon)),
          ),
        ),
        h('div', { className: 'mr-explorer-body' },
          workspace.roots.map(root => h(RootTree, {
            key: `${workspace.workspaceId}:${root.path}`,
            root,
            workspaceId: workspace.workspaceId,
            openFile,
            t,
            showHidden,
            open: isOpen(root),
            onToggle: toggleRoot,
            refreshToken,
          })),
          snapshot.error !== null && h('p', { className: 'mr-error', role: 'alert' }, t('explorer.error', { message: describeSnapshotError(t, snapshot) })),
          h('p', { className: 'mr-explorer-hint' }, extras === 0 ? t('explorer.addHintNone') : t('explorer.addHint')),
        ),
      )
    }

    /**
     * The explorer tab's chip title.
     * @param {object} props - tab information hook.
     * @returns {object} React element.
     */
    function ExplorerTitle({ t }) {
      return h(Fragment, null,
        h('span', { className: 'mr-title-icon' }, h(ExplorerIcon, { size: 16 })),
        t('explorer.title'),
      )
    }

    /**
     * The Files page header action that opens the multi-root explorer.
     * @param {object} props - session and copy.
     * @returns {object} React element.
     */
    function FilesExplorerAction(props) {
      const t = props.t ?? I18N.t
      return h('button', {
        type: 'button',
        className: 'mr-tab-tool',
        title: t('explorer.open'),
        'aria-label': t('explorer.open'),
        'data-multi-root-explorer-action': true,
        onClick: () => { openExplorer(I18N.ctx, props.sessionId) },
      }, h(FolderIcon, { size: 16 }))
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
          notifyRootsChanged()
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
          notifyRootsChanged()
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
            onBrowse: () => { onClose(); openExplorer(I18N.ctx, sessionId) },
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
          notifyRootsChanged()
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
          notifyRootsChanged()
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
      inject: ['slots', 'locale', 'remote', 'remote.directoryPicker', 'connection', 'sidebarRightTabs', 'sidebarRight'],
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

        // The multi-root explorer is a right-sidebar tab type: the built-in
        // Files page is rooted at the primary directory, so this type is the
        // place where every root of the workspace is browsable.
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: EXPLORER_ID,
          kind: EXPLORER_KIND,
          priority: 'extension',
          keepMounted: true,
          title: () => I18N.t('explorer.title'),
          guide: [{
            id: 'workspace-folders',
            order: 20,
            title: () => I18N.t('explorer.title'),
            description: () => I18N.t('explorer.guide'),
            icon: (props) => h(ExplorerIcon, { size: (props && props.size) || 22 }),
          }],
        }), 'dsh-multi-root: explorer type')

        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: EXPLORER_ID,
          locale: NS,
        }, ExplorerBody))

        ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: EXPLORER_ID,
          locale: NS,
        }, ExplorerTitle))

        ctx.slots.inject('sidebar.right.tab.files.actions', () => ctx.slots.register({
          name: 'sidebar.right.tab.files.actions',
          id: 'multi-root-explorer',
          order: 20,
          locale: NS,
        }, FilesExplorerAction))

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