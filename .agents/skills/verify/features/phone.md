# Phone

A student pairs a phone with the computer by scanning a QR code. The phone shows Today, courses with points and results, and files. It is for reading: approvals, sync and edits stay on the computer. Without the computer it shows the last saved state.

## Sub-features

- `phone-pair` pairs with a one-time code.
- `phone-today` lists today, tomorrow and the next deadlines of all courses.
- `phone-course` shows a course's points, work, exams and files.
- `phone-file` opens PDFs and pictures, and explains a file it cannot get.
- `phone-back` closes one screen at a time with the phone's own back button.
- `phone-offline` keeps showing saved data, and recovers.

## How to get to it (user POV)

- On the computer, open `Settings`, then `iPad & Mobile`, and choose `Show QR code`. Scan it with the phone.
- Or open the address on the phone and type the six-digit code.

## Driving it with verify

Preconditions:

- Fresh seed. `verify pair` gets a code from the server and opens the link the QR code contains.

- **Pair.** Run `verify pair`, then `verify phone snapshot`. The heading reads `Nothing due today`, and the address no longer contains the code.
- **Today.** `Coming up` lists `Robotik Blatt 4`, `Algebra Blatt 2` and `Robotik Blatt 5`, in that order. `Pending in Inbox` has no approve button. Times use the 24-hour clock.
- **Course.** Run `verify phone click "getByRole('button', { name: 'Courses' })"`, then `verify phone click "getByRole('button', { name: /Robotik/ })"` and `verify phone snapshot`. It shows `41.5 of 70 points to pass`, `Blatt 2` with `18.5 / 20`, and `Files` with a folder `Folien` of 4.
- **PDF.** Run `verify phone click "getByRole('button', { name: 'Skript' })"` and `verify phone screenshot --filename=phone-pdf.png`. The picture shows `Robotik Skript - page 1`. `Skizze` opens an orange rectangle the same way.
- **Back.** Run `verify phone go-back` and `verify phone eval "() => document.querySelector('h1').textContent"`: `Robotik: Grundlagen und Beispiele`. Once more: `Courses`.
- **File that fails.** Open the course again and run `verify phone click "getByRole('button', { name: 'Noch nicht geladen' })"`. An alert appears directly under that file.
- **Offline.** Run `verify pause`, then open a course. The banner reads `Computer offline`, results are still there, and `Files open while your computer is connected.` appears.
- **Recover.** Run `verify restart`. Within about 10 seconds the banner goes away and the files are listed again, without a tap.
- **Same data on both.** Approve the change in the desktop [Inbox](./inbox.md). Without a reload, the phone's Today shows the new date and no pending entry.
- **Proof.** Run `verify phone screenshot --filename=phone-course.png` and `verify phone console`. Only failed connections from the paused time may appear.

## Gotchas

- A PDF's page is drawn on a canvas, so a snapshot shows only its title. Prove it with a screenshot.
- `verify phone open` starts a new, unpaired browser. Use `verify pair`.
- `verify pair` skips the computer's QR screen and the camera. Drive `Settings` in the desktop view when that screen changes, and never switch on Wi-Fi access there: it opens a port on the real network.
- The seeded file has no university behind it, so the alert reads `Could not download this file.` The messages for an expired sign-in or an ILIAS error need their unit tests.
- Real Safari, adding to the Home Screen, HTTPS and Tailscale cannot be tested here.
