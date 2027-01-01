# Courses

A course page shows what is due, what was handed in, results, and for courses with a points site also points towards passing and attendance. The student marks work as submitted when the university cannot see the hand-in.

## Sub-features

- `course-work` groups work into `Coming up`, `Submitted, awaiting grade` and `Graded`.
- `course-points` shows points towards passing, attendance and presentations.
- `course-submit` marks a sheet as submitted, and back.
- `course-materials` lists the course's files.

## How to get to it (user POV)

- Choose a course in the sidebar.
- Choose `Courses` in the sidebar, then a course.
- On Today, choose an entry under `Coming up`.

## Driving it with verify

Preconditions:

- Fresh seed.

- **Open.** Run `verify browser open` and `verify browser click "getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Robotik/ })"`. The page heading reads `Robotik: Grundlagen und Beispiele`.
- **Work.** Run `verify browser snapshot "getByRole('main')"`. `Coming up` has `Blatt 4` and `Blatt 5`, `Submitted, awaiting grade` has `Blatt 3`, and `Graded` has `Blatt 1` (90%) and `Blatt 2` (92.5%).
- **Points.** The same snapshot shows `41.5 of 70 points to pass`, `28.5 more needed · 1 sheet still being graded`, `3 of 4 tutorials attended` and `Presented 1 of 2 required times`.
- **Mark submitted.** Run `verify browser click "getByRole('button', { name: 'Actions for Blatt 4' })"`, then `verify browser click "getByRole('menuitem', { name: 'Mark submitted' })"`. `Blatt 4` moves to `Submitted, awaiting grade`, whose count becomes 2.
- **Check that it is saved.** Run `verify restart`, `verify browser reload` and `verify browser snapshot "getByRole('main')"`. `Blatt 4` is still there.
- **Take it back.** Open the same menu and choose `Mark not submitted`. `Blatt 4` returns to `Coming up`.
- **Proof.** Run `verify browser screenshot --filename=course.png --full-page` and `verify browser console`. The console is clean.

## Gotchas

- `Blatt 1` and `Blatt 2` of `Robotik` and `Blatt 3` have no `Mark submitted`: the university tracks them.
- `Weights add up to 0%` and `Can't project yet` are correct for this data. ILIAS gives no weights.
- `Algebra` `Blatt 1` belongs under `Past / Missed` but must not itself be labelled missed, because ILIAS cannot see a hand-in on paper.
