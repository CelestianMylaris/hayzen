---
name: test-hayzen-app
description: Verify a Hayzen change in the running app against throwaway data, and collect before/after evidence for the PR. Use for UI changes, browser verification, and checking that a fix works end to end.
---

# Test the Hayzen app

Every run uses a **throwaway** data folder. A real student's `hayzen-data` folder is out of bounds for any test.

## 1. Static checks

Run `pnpm check` from the repo root. It is what CI runs before the build: format, lint, typecheck, unit tests. `pnpm fmt` fixes formatting. Done when it exits 0.

## 2. Drive the web app

Most UI runs the same in a browser as in Electron. Use the [verify skill](../verify/SKILL.md): it starts a real local server on invented data, drives the desktop and phone views in a headless browser on any OS, and maps each feature to the steps that prove it.

Done when you have seen the changed behavior work in the app, and the console is clean on that flow. For a broad hunt with several testers, the [ux-explore harness](../../../scripts/ux-explore/README.md) adds a tester brief (macOS and Linux).

## 3. Electron-only features

University sign-in windows, OS notifications, file dialogs, and auto-update exist only in the desktop build. Run it on a throwaway profile:

```bash
pnpm build
HAYZEN_USER_DATA_DIR="$(mktemp -d)" pnpm --filter @hayzen/desktop start
```

A real university sign-in needs a student's account, so a connector change rests on its parser tests with anonymized fixtures, plus the student's own report.

## 4. Evidence and cleanup

For UI changes, take before and after shots (`verify browser screenshot --filename=after.png`, with `git stash` for the before) and upload them to the PR description. The PR rules check fails on screenshots committed outside the app's asset folders. Stop with `verify stop`.
