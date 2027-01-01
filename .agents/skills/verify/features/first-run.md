# First run

With no data, Hayzen opens on a Welcome screen. The student connects a university, takes a tour, or skips. Until a university is connected, the app shows clearly marked sample data.

## Sub-features

- `first-choose` picks a university and says what it will bring in.
- `first-skip` opens the app with sample data.
- `first-tour` walks through the app in five steps.

## How to get to it (user POV)

- Open Hayzen for the first time.
- Later, from `Settings`, then `University`.

## Driving it with verify

Preconditions:

- `verify start --empty` on an unused lane. `verify browser open` ends on `#/welcome`.

- **Choose a university.** Run `verify browser click "getByRole('combobox', { name: 'University' })"`, then `verify browser click "getByRole('option', { name: /Freiburg/ })"` and `verify browser snapshot`. The button reads `Sign in with Freiburg`, and the text names ILIAS.
- **Skip.** Run `verify browser click "getByRole('button', { name: 'Skip setup' })"`. Today opens with `Demo semester`, `Sample data, stored separately from your own.` and the course `COMP 3005`.
- **Stays skipped.** Run `verify browser reload`. Today opens, not Welcome.
- **Tour.** Run `verify browser goto "http://127.0.0.1:5281/#/welcome"` and `verify browser click "getByRole('button', { name: 'Take the tour' })"`. A dialog named `Step 1 of 5: Start your day in Plan` appears. `Next` moves on, `Skip tour` closes it.
- **Proof.** Run `verify browser screenshot --filename=first-run.png` on Welcome and on Today, and `verify browser console`. The console is clean.

## Gotchas

- Do not choose `Sign in with …`: it needs the desktop app and a real account.
- The sample data is Carleton's whichever university was chosen.
- Any lane started without `--empty` skips Welcome. Use `verify stop` first.
