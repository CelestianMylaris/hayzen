# Hayzen (Freiburg)

Your University of Freiburg courses, deadlines, points and files in one desktop app, with a phone view.

**[Download for Windows](https://github.com/CelestianMylaris/hayzen/releases/latest)** · [User guide](docs/user/README.md) · [What is different from Hayzen](https://github.com/omaribrahim6/hayzen/compare/main...CelestianMylaris:hayzen:freiburg)

> This is an unofficial fork based on the Hayzen source code. It is not affiliated with or endorsed by [Hayzen](https://github.com/omaribrahim6/hayzen) or the University of Freiburg.

![A course page with upcoming sheets, graded sheets, points to pass and tutorial attendance](.github/readme/course.png)

_The courses in this picture are invented._

## What it syncs

| Source                           | What you get                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| ILIAS                            | Your current courses, sheet deadlines, hand-in times, files, and the corrected sheets your tutor returned |
| Einführung in die Programmierung | Sheets, slides, recordings and the exam date from the public course page                                  |
| git.proglang.de                  | Points per sheet, tutorial attendance and presentations                                                   |
| Mechanik (Experimentalphysik 1)  | Recommended sheet dates, the mock exam and the exam                                                       |
| System Design Projekt            | Deadlines, your group's appointments, uploads, results, supervised hours and files                        |

Einführung in die Programmierung, git.proglang.de and Mechanik are set up for winter semester 2026/27 only. ILIAS works for every course you have joined, and the System Design Projekt follows the semester its website shows.

**Not yet:** your HISinOne timetable, exams and grades. The app also can't read points that a tutor wrote on a corrected sheet.

## Install

1. Download the `.exe` file from the [latest release](https://github.com/CelestianMylaris/hayzen/releases/latest). You need 64-bit Windows.
2. Open the file. The installer is not signed, so Windows shows a warning. Select **More info**, then **Run anyway**.
3. In the app, open **Settings → University** and choose **University of Freiburg**.
4. Select **Sign in** beside **ILIAS** and sign in on the ILIAS page with your UniAccount.
5. If you take Einführung in die Programmierung, select **Sign in** beside **git.proglang.de**.
6. If you take the System Design Projekt, select **Sign in** beside **sdp.uni-freiburg.de**.

If the official Hayzen is installed, this version replaces it. Later versions install themselves from this repository.

## Use it on your phone

1. Connect the phone and the computer to the same private Wi-Fi.
2. On the computer, open **Settings → iPad & Mobile** and select **Show QR code**.
3. Scan the code with the phone's camera.

The computer must be on and running the app. The default link is not encrypted, so don't pair on public Wi-Fi. To use your phone away from home, [set up Tailscale](docs/user/README.md#3-pair-an-ipad-tablet-or-phone-over-local-wi-fi-zero-app-store-needed).

## Your data

Your courses, grades and files are stored on your computer. You type your password only on the university's own sign-in page, and the app does not save it. If you ask an AI model about your courses, the app sends that model the data it needs to answer. [SECURITY.md](SECURITY.md) explains what each connection may read.

## Build it yourself

You need Node.js 24 and pnpm 10.

```bash
pnpm install
pnpm build
pnpm --filter @hayzen/desktop start
```

## License

The code is under the [MIT License](LICENSE), copyright Omar Ibrahim and Hayzen Contributors. The Hayzen name, logo and mascot are [not covered by it](TRADEMARK.md).
