# Hayzen verification map

The maintained list of what a student can do in Hayzen and how to prove it works. Read this page first, then drive the matching feature file.

## Baseline preconditions

- `verify start` has printed `ready`, and `verify doctor` shows no `FAIL`.
- `verify` stands for `node .agents/skills/verify/verify.mjs`, run from the repo root with Node 24 or newer.
- Commands use lane 1. For lane N, add `--lane=N` and change the ports to `5280+N` and `38900+N`.
- The seeded semester has two courses. Due dates are relative to the day of the seed:

| Course                                          | Work                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `Robotik` (`Robotik: Grundlagen und Beispiele`) | `Blatt 1` 18 / 20, `Blatt 2` 18.5 / 20, `Blatt 3` submitted, `Blatt 4` due in 4 days, `Blatt 5` due in 11 days, 41.5 of 70 points, 4 files |
| `Algebra` (`Algebra: Vorlesung`)                | `Blatt 1` past and unmarked, `Blatt 2` due in 6 days with one pending due date change                                                      |

## Driving conventions

- Start each feature from a fresh seed (`verify stop`, then `verify start`) unless its preconditions say otherwise.
- Target by role and accessible name. Keep quoted names exactly as written.
- After `goto`, `open`, `pair` or `restart`, wait for the page's heading before acting.

## Proof and skip reporting

- Capture the action and the resulting state, and confirm saved changes after `verify restart`.
- Name the sub-feature ID and the entry point with every artifact.
- Report an unreachable path with the command you tried and what was missing. Do not report it as verified through another path.

## Feature entry contract

Each file has an H1, one paragraph, then four H2s in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify`, `Gotchas`. Leave out implementation details.

## Features

- [Inbox](./inbox.md): review, approve, dismiss and undo changes that a sync found.
- [Courses](./courses.md): sheets, results, points, attendance, and marking work as submitted.
- [Phone](./phone.md): pairing, Today, courses and files on a phone, and offline use.
- [First run](./first-run.md): the Welcome screen, choosing a university, sample data and the tour.

Not mapped yet: Calendar, Ask, Study and notebooks, flashcards, Record, Settings.
