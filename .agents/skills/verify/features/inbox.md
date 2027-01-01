# Inbox

When a sync finds something different from what Hayzen has, such as a moved deadline, the change waits in the Inbox. Nothing in the semester changes until the student approves it, and an approval can be undone.

## Sub-features

- `inbox-review` shows the old and new value, the reason and where it came from.
- `inbox-approve` applies the change and moves it to History.
- `inbox-dismiss` keeps the current value.
- `inbox-undo` restores the old value from History.
- `inbox-today` offers the same decision on Today.

## How to get to it (user POV)

- Choose `Inbox` in the sidebar. A badge shows how many changes wait.
- On Today, use the `Needs your OK` card.
- On a phone, `Pending in Inbox` shows the change but cannot decide it.

## Driving it with verify

Preconditions:

- Fresh seed. The sidebar link reads `Inbox 1 pending`.

- **Review.** Run `verify browser open`, `verify browser goto "http://127.0.0.1:5281/#/inbox"` and `verify browser snapshot`. `Needs review` lists `Blatt 2` of `Algebra` with two due dates and `ILIAS published a new due date.`
- **Approve.** Run `verify browser click "getByRole('main').getByRole('button', { name: 'Approve' })"`. `Nothing to review.` appears, the sidebar badge is gone, and `History` lists `Approved` with `Blatt 2`.
- **Check the effect.** Run `verify browser goto "http://127.0.0.1:5281/#/courses/crs_verify_alg"` and `verify browser snapshot "getByRole('main')"`. `Blatt 2` has the new due date.
- **Check that it is saved.** Run `verify restart`, `verify browser goto "http://127.0.0.1:5281/#/inbox"`, `verify browser reload` and `verify browser find "Approved"`. The entry is still in `History`.
- **Undo.** Run `verify browser click "getByRole('main').getByRole('button', { name: 'Undo' })"`. The course page shows the old due date again.
- **Dismiss.** From a fresh seed, run `verify browser click "getByRole('main').getByRole('button', { name: 'Dismiss' })"`. The change leaves `Needs review`, and the course page keeps the old date.
- **Today entry.** From a fresh seed, open `#/` and run `verify browser click "getByRole('button', { name: 'Update' })"`. The card disappears and the badge with it. `Keep current` is the dismissing choice.
- **Proof.** Run `verify browser screenshot --filename=inbox-approved.png` after approving and `verify browser console` at the end. The console is clean.

## Gotchas

- After approving, a notice with its own `Undo` and `Dismiss` buttons appears. Scope clicks with `getByRole('main')`, as above.
- The heading `Inbox` appears twice, in the bar and on the page.
