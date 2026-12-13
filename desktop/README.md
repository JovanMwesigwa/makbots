# Makbots desktop

A native window (Tauri 2) around the Makbots web app. The window loads the live site, so the desktop app looks and works exactly like the web app and picks up every web deploy without a new release. Agents keep running on Makbots' servers.

What the desktop app adds:

- A menu bar (tray) icon: Open Makbots, Open at login, Quit.
- Closing the window hides it; the tray, the Dock or Ctrl+Option+M (Ctrl+Alt+M on Windows and Linux) bring it back.
- Links meant for a new tab open in the default browser; connecting an app stays in the window.
- One running copy, and the window's size and position are remembered.
- Updates: the app checks for a new version at launch and every 6 hours and shows a banner ("Makbots 0.2.0 is out", Later / Update and restart). "Check for Updates…" is in the Makbots menu and the tray menu.

## Run and build

Needs Rust (the version is pinned in `src-tauri/rust-toolchain.toml`; rustup installs it) and pnpm.

```sh
pnpm install
pnpm dev     # loads the local web app on http://localhost:3001 (run `pnpm dev` in client/ first)
pnpm build   # Makbots.app and a .dmg in src-tauri/target/release/bundle/
```

`pnpm build` also signs the update files, so it needs the updater key:

```sh
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/makbots-updater.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
```

The site it loads is `build.frontendDist` in `src-tauri/tauri.conf.json`.

## Releasing an update

Installed apps check `latest.json` on the repository's latest GitHub release (`plugins.updater` in `src-tauri/tauri.conf.json`) and install only updates signed with the updater key.

1. Bump `version` in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, and commit.
2. Push a matching tag: `git tag desktop-v0.2.0 && git push origin desktop-v0.2.0`.
3. The `Desktop release` workflow builds macOS (Apple silicon and Intel), Windows and Linux and makes a draft release with the signed updates and `latest.json`.
4. Publish the draft. Installed apps show the banner at their next check.

The updater key is `~/.tauri/makbots-updater.key` (no password) on the machine that made it, and the repository secret `TAURI_SIGNING_PRIVATE_KEY` holds the same contents. Back it up: without it, installed apps can't be updated again. Its public half is in `tauri.conf.json`.

Updates come from the repository's *latest* release, so other kinds of releases on this repository must be published as pre-releases (or the endpoint changed).

## Security

The web page gets no native commands: no capability grants it any. Keep it that way when local tools arrive (agents writing code on this machine): those take their orders from Makbots' backend over a paired, authenticated channel and ask the user in the native app, never from the remote page.
