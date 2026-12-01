# Multi-root workspaces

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

Changes apply immediately to running sessions: the new writable roots are
granted before the next tool call, and the next model step receives the updated
root list. No restart or new session is required.

## Limits

- The **Files** tab and the `@` file picker still browse the primary folder
  only; additional roots are reached by absolute path (by the agent, or by
  opening the file through another tool). This plugin manages the roots and the
  agent's access, not the built-in explorer.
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
| `index.js` | Host plugin: durable roots, sandbox grants, prompt context, Typert SRC Remote facade |
| `client.js` | Browser plugin: composer chip, dialogs, folder browser, settings page |
| `cordis.patch.yml` | Bundle patch inserting the Host row |
| `locale/en.json`, `locale/zh.json` | Plugin Manager display metadata |
| `icon.svg` | Plugin icon |
| `test/host.test.mjs` | Host unit tests with a mocked Cordis context |

## Install

Install the bundle from **Plugins → Add plugin** with this directory, or with
`plugin_manager` `install_bundle` when that tool is available. The "Package name
or address" field accepts an absolute local path (and a `.tgz` tarball); it is
not a folder picker. The browser half loads from the package's `./client` export, and the two
halves talk over DSH's shared `/api` Remote channel, so the Desktop shell works
the same way as the served Web page.

For a Desktop app on another machine, use the packed
`dist/local-dsh-multi-root-1.0.1.tgz` and enter its absolute path in that field,
or run `dsh plugin --profile desktop add /path/to/the.tgz`. See
[INSTALL.md](INSTALL.md) for both routes, labels, and troubleshooting.