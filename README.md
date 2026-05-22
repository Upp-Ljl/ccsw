# ccsw — Claude Code Session Switcher

Lightweight Windows TUI to switch between Claude Code (`cc`) sessions across all your projects, plus a tiny PowerShell daemon that turns `Ctrl+Shift+V` in the cc terminal into "paste clipboard image as path".

Static-by-default: no background polling, no fs watchers, no autostart. The TUI exits when you close it. The hotkey daemon only runs while you've explicitly started it.

## Install

```powershell
cd D:\lll\ccsw
npm install
npm link            # makes `ccsw` available globally
```

Or run without linking:
```powershell
node D:\lll\ccsw\bin\ccsw.mjs
```

## Usage

```powershell
ccsw                    # launch desktop GUI (Edge --app window)
ccsw --no-window        # just start the server (open URL yourself)
ccsw tui                # legacy TUI
ccsw daemon start       # start the Ctrl+Shift+V image-paste hotkey daemon
ccsw daemon stop        # stop it
ccsw daemon status      # check
```

### GUI workflow

1. Run `ccsw`. An Edge window opens (no address bar — looks like a desktop app).
2. **First launch** — the project picker pops up automatically. Check the projects you care about, click `save`. Stored in `~/.claude/ccsw/config.json`, restored next launch.
3. **Main page** — your projects show as cards. A project with a currently running cc terminal gets a green `● active cc` pill and is auto-expanded.
4. **Click a session** — ccsw decides what to do for you:
   - If that project already has a cc terminal running → **inject in place** (sends `ESC` + `/exit` to current cc, waits ~1.8s, then types `claude --resume <id>` in the same terminal — same window, no new tab, no manual typing)
   - If no cc terminal exists for that project → **spawns a new one** (`wt new-tab --startingDirectory <cwd> pwsh -NoExit -Command claude --resume <id>`, fallback to a plain PowerShell window if Windows Terminal isn't installed)
5. Top right: `⚙ projects` to re-pick, `↻ refresh` to rescan.

That's it. No keyboard shortcuts required.

### How ccsw identifies which cc terminal belongs to which project

It scans running `node.exe` processes, finds those whose command line contains `claude`, parses `--resume <id>` out of the cmdline, looks up that session in your `~/.claude/projects/` to read its `cwd` — and that's how it knows "this terminal is your d2p cc". Limit: if you started cc with bare `claude` (no `--resume`), the cmdline has no id and ccsw can't tell which project it belongs to → it'll treat that as "no active cc for that project" and spawn a fresh terminal on click.

### Image-paste daemon (optional, separate from GUI)

Run `ccsw daemon start` to enable `Ctrl+Shift+V` anywhere — it saves whatever image is on your clipboard to `~/.claude/cache/ccsw/clip-<ts>.png` and types the path into the focused window. Hidden PowerShell process, idle CPU 0%.

### Paste-image-as-path flow

1. `ccsw daemon start` (one-time per Windows session)
2. Take a screenshot (WeChat clipper, `Win+Shift+S`, etc.) — image is on the clipboard
3. In the cc terminal, press `Ctrl+Shift+V`
4. ccsw saves the image to `~/.claude/cache/ccsw/clip-<timestamp>.png` and types the absolute path into the cc input

Your normal `Ctrl+V` is untouched — paste still works for the original image in other apps. The daemon is a hidden PowerShell process; idle CPU is 0%.

## Files

- TUI state: `~/.claude/ccsw/config.json` (`{ hiddenProjects, lastActiveSessionId }`)
- Daemon pid: `~/.claude/ccsw/daemon.pid`
- Daemon log: `~/.claude/ccsw/daemon.log`
- Image cache: `~/.claude/cache/ccsw/`

## Verify

```powershell
node scripts/smoke.mjs
```
Prints project + session count, top 5 projects, global active session, and daemon status.

## Limits (v1)

- Windows only (uses Win32 RegisterHotKey + SendKeys via PowerShell)
- TUI does not launch cc or attach to a running cc — it only stages a command for you to paste
- No fs watching: press `r` after starting a new cc session to see it
- Hotkey is fixed to `Ctrl+Shift+V` (not configurable yet)
