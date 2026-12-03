# Multi-root workspaces

English | [中文](README.zh.md)

A DeepSeek Harness bundle that lets one workspace own several top-level folders
from different locations, like VS Code's multi-root workspaces.

DSH normally binds a workspace — and every session in it — to exactly one
directory. Moving related projects into one parent folder breaks their layout.
This plugin keeps the original folders where they are:

- The workspace's primary directory stays the session working directory.
- Extra folders are recorded per workspace and granted to each live session as
  additional writable directories, so `read`, `write`, `edit`, `glob`, `grep`
  and `bash` work in all of them under the normal `workspace-write` policy.
- A prompt-context entry tells the model the exact roots and asks it to use
  absolute paths across them.
- Each extra root's top-level `AGENTS.md`, `CLAUDE.md` and their `.local.md`
  overlays are read into a runtime-context snapshot, because DSH's own
  instruction loader follows only the primary root's project chain.
- A **Workspace folders** tab in the right sidebar browses every root with
  lazy directory trees and opens files in the normal preview.
- The composer's `@` file picker covers every root: additional roots appear as
  absolute-path candidates, and a bare query such as `@readme` searches the
  primary folder and all extra folders together.
- Grants are runtime-only and are re-applied automatically whenever a session
  starts or resumes.

## Use it

**Add or remove folders for the current workspace**

1. In the composer toolbar, click the folder chip (it shows how many
   additional folders are configured).
2. Click **Add folder**, browse to a directory, and click **Select this folder**.
3. Remove an additional folder with its **×** button. The primary folder cannot
   be removed.

**Manage every workspace**

Open **Settings → Workspace folders**. Each registered workspace lists its
roots, and each card has its own **Add folder** button.

**Browse every folder**

The built-in Files page is rooted at the primary directory, so this plugin adds
its own **Workspace folders** tab to the right sidebar:

1. Open it from the folder icon in the **Files page header**, from the folder
   chip dialog's **Browse folders**, or from the right-sidebar guide.
2. The primary root opens expanded; additional roots start collapsed so a
   workspace with many roots makes one read, not one per root.
3. Every folder loads only when you expand it. The first file you open splits
   this pane once; every later file reuses that preview pane instead of
   following whichever pane is active.
4. Use the eye button to show or hide dot-prefixed entries, and the refresh
   button (or the sidebar's refresh shortcut) to reload the tree.

**Mention files with `@`**

1. Type `@` in the composer. The primary folder lists its top-level entries as
   usual, followed by one folder row per additional root.
2. Type a bare name (`@readme`) to search the primary folder and every
   additional root together. Additional-root matches show their full parent
   path and resolve to absolute paths such as `@/home/me/other/README.md`.
3. To browse an additional root, drill into its root row (Tab or the row's
   chevron) and keep typing; directory rows continue to drill.

Changes apply immediately to running sessions: the new writable roots are
granted before the next tool call, and the next model step receives the updated
root list and additional-root instructions. No restart or new session is
required.

## Limits

- The built-in **Files** tab still browses the primary folder only. Use the
  plugin's **Workspace folders** tab in the right sidebar to browse every root.
- DSH reads the primary root's instruction chain itself (`AGENTS.md`,
  `CLAUDE.md`, `.local.md` overlays from the project root down to the session
  working directory). This plugin adds only each **additional root's top level**:
  nested instruction files below an extra root are not discovered.
- Additional-root instruction text is capped at 64 KiB; over-budget content is
  truncated and later files are omitted with a visible notice. Files are re-read
  at most every 10 seconds, so an edit can take up to one model step to appear.
- `@` completion offers additional roots as **absolute** paths, because a
  relative mention always resolves from the primary root. Names that contain
  spaces are inserted in the quoted `@"…"` form automatically.
- The explorer reads directories only through the configured roots. A symlink
  that leaves them, a symlinked file, and special files are listed for
  orientation but are not clickable: DSH's preview refuses a symlinked file by
  design, and a link outside the roots could not be listed.
- Additional roots follow the session's file policy. Under `workspace-write` they
  are writable like the primary root; there is no per-root read-only switch.
- A workspace can hold up to 32 additional roots.
- Roots are stored in the profile's storage backend under the `multi_root`
  domain. If that backend is unavailable, the feature keeps working for the
  current process but forgets the roots on restart.
- The sandbox grant is runtime-only. A terminal process started before the root
  was added may keep its earlier policy until it restarts.
- On Windows, additional roots apply to the Harness file tools; process-level
  sandboxing still ignores them, exactly as with DSH's built-in
  `additionalWritableRoots` setting.

## Files

| File | Purpose |
| --- | --- |
| `index.js` | Host plugin: durable roots, sandbox grants, prompt and instruction context, `@` completion across roots, Typert SRC Remote facade |
| `client.js` | Browser plugin: composer chip, dialogs, folder browser, settings page, multi-root explorer tab |
| `cordis.patch.yml` | Bundle patch inserting the Host row |
| `locale/en.json`, `locale/zh.json` | Plugin Manager display metadata |
| `icon.svg` | Plugin icon |
| `test/host.test.mjs` | Host unit tests with a mocked Cordis context |
| `test/references.test.mjs` | Additional-root `@` completion tests |

## Install

Install the bundle from **Plugins → Add plugin** with this directory, or with
`plugin_manager` `install_bundle` when that tool is available. The "Package name
or address" field accepts an absolute local path (and a `.tgz` tarball); it is
not a folder picker. The browser half loads from the package's `./client` export, and the two
halves talk over DSH's shared `/api` Remote channel, so the Desktop shell works
the same way as the served Web page.

For a Desktop app on another machine, use the packed
`dist/local-dsh-multi-root-1.0.5.tgz` and enter its absolute path in that field,
or run `dsh plugin --profile desktop add /path/to/the.tgz`. See
[INSTALL.md](INSTALL.md) for both routes, labels, and troubleshooting.