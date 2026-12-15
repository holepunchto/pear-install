> Install Pear and Pear Applications

## CLI

The published binary. With no `link`, installs the Pear platform. With a `pear://` link, installs that application and/or its binaries.

```sh
npx pear-install [link]
```

Set `pear.disclaimer.text` in `package.json` to show a notice and `pear.disclaimer.prompt: true` to ask before installing. `pear.terms.url` shows a terms link; `pear.terms.inApp: true` says the app will ask for acceptance on first open.

### Flags

- `--arch <arch>` — target architecture (e.g. `x64` or `arm64`; defaults to `process.arch`)
- `--to <dir>` — target directory (overrides platform default)
- `--only <paths>` — comma-separated filenames to install
- `--timeout <seconds>` — network timeout (default `30`)
- `--dht-bootstrap <nodes>` — comma-separated `host:port`
- `--yes` — confirm installation without prompting; still displays the notice
- `--json` — newline-delimited JSON output (one `{ cmd: 'install', tag, data }` per line)

### Default install destinations

- **macOS** — apps to `/Applications`, bins to `~/.local/bin`
- **Linux** — apps to `~/Applications`, `~/AppImages`, or `~/.local/bin`; bins to `~/.local/bin`
- **Windows** — apps installed as MSIX packages; bins (`.exe`) to `%LOCALAPPDATA%\Programs\<app>\` with the install directory added to the User `PATH`

Set the `PEAR_INSTALL_NO_PATH` environment variable to `1` to disable modifications to the `PATH`.

## API

```js
const Install = require('pear-install')
```

### `const install = new Install(opts)`

- `link` _(string)_ — `pear://` link
- `arch` _(string, optional)_ — target architecture on the current OS; defaults to `process.arch`
- `to` _(string, optional)_ — target directory
- `only` _(string, optional)_ — comma-separated filenames
- `timeout` _(number, optional)_ — milliseconds, default `30000`
- `yes` _(boolean, optional)_ — skip the confirmation prompt when the app's disclaimer requests one
- `confirm` _(function, optional)_ — `async () => boolean`; called to ask for confirmation when the disclaimer requests a prompt and `yes` is not set. Installation is refused if omitted.
- `corestore` _(Corestore, required)_ — injected corestore; not closed by `install.close()`
- `swarm` _(Hyperswarm, required)_ — injected swarm; not destroyed by `install.close()`

`corestore` and `swarm` must always be supplied by the caller. `Install` never creates or owns its own, and never joins or leaves topics on it — the caller must `swarm.join(discoveryKey, { server: false, client: true })` for the link's drive before calling `install.ready()`, and destroy that discovery session itself.

### `await install.ready()`

Runs the install. Throws on failure.

### `await install.close()`

Releases the drive and removes the temp dir. The injected swarm and corestore are left open for the caller to manage.

### Reusing a corestore and swarm

```js
const corestore = new Corestore('./store')
const swarm = new Hyperswarm()
swarm.on('connection', (c) => corestore.replicate(c))

for (const link of links) {
  const { drive } = plink.parse(link)
  const discovery = swarm.join(crypto.discoveryKey(drive.key), { server: false, client: true })
  const install = new Install({ link, corestore, swarm })
  await install.ready()
  await install.close()
  await discovery.destroy()
}

await swarm.destroy()
await corestore.close()
```

### Events

- `notice` → `{ text, prompt }` — formatted publisher/license/disclaimer/terms text, derived from `pear.disclaimer` and `pear.terms` in the app's `package.json`
- `confirmation` → `{ source: '--yes' }` — emitted instead of calling `confirm` when `yes` is set
- `installing` → `{ link, host }`
- `app` → `{ app, name, version, upgrade, verlink, key, dest }`
- `stats` → `{ download, upload, peers }`
- `path` → `{ dir }` — Windows only; emitted when a bin directory is appended to the User `PATH`
- `final` → `{ success, installed, exists }`

## Web Bootstrap Shell Scripts

The `pear.sh` and `pear.ps1` files install the `pear` binary over HTTPS with zero external dependencies. Each fetches `checksums.sha256`, downloads the binary for the detected OS/arch, verifies its SHA-256 before moving it into place, and adds the install directory to `PATH`.

On macOS and Linux (installs to `~/.local/bin`):

```sh
curl https://install.pears.com/pear.sh | sh
```

On Windows, PowerShell (installs to `%LOCALAPPDATA%\Programs\pear\`):

```powershell
irm https://install.pears.com/pear.ps1 | iex
```

Both scripts double as boilerplate for other projects. To reuse:

- set `base` to the domain you'll host from
- set `name` to your binary's name
- rename the file to match (`<name>.sh` / `<name>.ps1`)

Host the per-OS/arch binaries and `checksums.sha256` under `<domain>/<name>/`, mirroring the paths the script requests (e.g. `<domain>/<name>/darwin-arm64/app/<name>`).

## Command Integration: `/cmd`

For embedding in another CLI. Wraps `Install` as a `pear-opstream` of `{ tag, data }` records with stdout formatters.

```js
const InstallCmd = require('pear-install/cmd')

const stream = new InstallCmd({ link, arch, to, only, bootstrap, timeout, yes, confirm })
await InstallCmd.output(json, stream)
```

### Tags

- `notice` → `{ text, prompt }`
- `confirmation` → `{ source: '--yes' }`
- `installing` → `{ link, host }`
- `app` → `{ app, name, version, upgrade, verlink, key, dest }`
- `stats` → `{ download, upload, peers }`
- `path` → `{ dir }` — Windows only
- `error` → `{ code, message, stack, info, success: false }`
- `final` → `{ success, installed, exists }`

### `await InstallCmd.output(json, stream)`

Drains `stream` to STDOUT.

- `json` truthy — emits each record as `{ cmd: 'install', tag, data }`, newline-delimited.
- `json` falsy — formats per-tag; `stats` updates in place via ANSI; static tags stack above.

Returns the `final` record.

### `await InstallCmd.runner(cmd)`

Pass directly as a [paparam](https://github.com/holepunchto/paparam) command runner. Creates an `InstallCmd` instance and passes it to `InstallCmd.output`.

- `cmd` is a [paparam](https://github.com/holepunchto/paparam) `cmd` instance

## License

Apache-2.0
