---
name: verify
description: Drive the real Hayzen app (the desktop workspace UI and the phone companion at /ipad/) in a headless browser on throwaway student data, and capture proof. Use after changing apps/web, apps/server or packages/*, to confirm a fix or feature works for a student, to reproduce a UI bug, or to take screenshots.
---

# Verify Hayzen

`verify.mjs` runs Hayzen's real server and a real web build on an invented semester, and drives them with a headless Chromium. It works on Windows, macOS and Linux. Run every command from the repo root:

```bash
node .agents/skills/verify/verify.mjs <command> [--lane=N]
```

The examples below shorten that to `verify`. It is not a program on `PATH`; define `verify() { node .agents/skills/verify/verify.mjs "$@"; }` in the same shell call, because shell functions do not survive between calls.

- **Node 24 or newer is required.** If the script refuses your `node`, call it with the full path of a Node 24 binary. This checkout may have one in the git-ignored `.private/tools/node24/`.
- **Once per machine:** run `pnpm install`, then `verify setup`. Setup downloads a pinned `@playwright/cli` and Chromium into your home folder, never into the repo (`AGENTS.md` bans a Playwright dependency).

## Launch

```bash
verify start            # invented Freiburg semester
verify start --empty    # first run: no data, Welcome screen
```

`start` builds the web app when the code changed (about 10 to 30 seconds), seeds an empty data folder, and returns only once the app answers. Ready looks like this:

```
[verify] ready: http://127.0.0.1:5281/
[verify] evidence: <temp folder>/hayzen-verify/evidence/<time>-lane1
```

| Command   | What it does                                                                          |
| --------- | ------------------------------------------------------------------------------------- |
| `restart` | Quits and reopens the app, keeps the data, and rebuilds if the code changed           |
| `pause`   | Quits the app and leaves the browsers open, to test offline. `restart` brings it back |
| `stop`    | Cleanup, see below                                                                    |

**Isolation.** Lanes 1 to 9 run side by side. Lane N uses ports `5280+N` (desktop UI) and `38900+N` (server and `/ipad/`), its own secret token and its own data folder. Never drive the user's own Hayzen, and never point anything at `hayzen-data`. Never rebuild `apps/web/dist` for a check either: a running desktop build serves from it. This script builds into its lane folder.

## Doctor

`verify doctor` changes nothing and exits 1 if any line says `FAIL`. Run it first when something looks off.

- `build matches the code on disk` fails after an edit: run `restart`.
- `app answers…` fails: run `start`. On failure it prints the app's log.

## Drive

`verify browser …` drives the desktop UI at 1440x900. `verify phone …` drives the companion at 390x844 with touch and a German locale. Everything after the view name goes to [playwright-cli](https://github.com/microsoft/playwright-cli) (`verify browser --help`).

```bash
verify browser open
verify browser goto "http://127.0.0.1:5281/#/inbox"
verify browser snapshot                                   # accessibility tree
verify browser click "getByRole('main').getByRole('button', { name: 'Approve' })"
verify pair                                               # pairs a new phone and opens it
verify phone click "getByRole('button', { name: 'Courses' })"
verify phone eval "() => document.querySelector('h1').textContent"
```

- Target by role and name, as above. Refs such as `e14` change after every action.
- `goto`, `open` and `pair` return before data has loaded. If a snapshot says "Starting Hayzen…", take another.
- A mistyped target prints `does not match any elements`. Read the output; do not assume a click worked.
- Run `verify browser console` and `verify phone console` at the end of a journey. Any error is a finding, except failed connections while paused.

Routes: `#/`, `#/calendar`, `#/inbox`, `#/courses`, `#/courses/crs_verify_rob`, `#/courses/crs_verify_alg`, `#/degree`, `#/study`, `#/ask`, `#/settings`, `#/welcome`.

Journeys per feature, with expected results, are in the [feature map](features/README.md). When you change a feature, drive every entry point its file lists.

## Evidence

Everything lands in the folder that `start` and `verify evidence` print. Each browser action saves its snapshot there on its own, in `.playwright-cli/`. Add screenshots with a name:

```bash
verify phone screenshot --filename=course.png
```

A proof needs all of these:

- **The user's path.** Clicks on the real UI. `eval` may read the page, never change it.
- **Before, action and after.** Not only the final screen.
- **The side effect.** For anything saved, run `restart`, reload and look again. Also check the other view: an approval on the desktop must show on the phone.
- **Your own eyes.** Open each screenshot you cite.

Say what you could not reach. This setup has no Electron shell, so these stay unverified here: university sign-in, sync, file downloads from a university, notifications, file dialogs, updates and the installer. For startup and packaging, use the launch check in `.github/workflows/release.yml`. The app's own server answers every request; nothing in the UI is mocked.

## Cleanup

`verify stop` closes the lane's browsers, asks the app to shut down, deletes the lane folder (build and data), and keeps the evidence folder. It never kills by name or process ID. If a port is held by something else, it says so and leaves it alone. Run it after failed attempts too. Delete old folders under `hayzen-verify/evidence` by hand.

## Files

- `verify.mjs`: the commands above.
- `host.mts`: the app process that `start` launches. Not run by hand.
- `seed.mts`: the invented semester. Extend it when a journey needs more data. Never add real names, grades or course IDs.
