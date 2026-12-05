# OPS Manager

A web app for the Batik Air KUL Shift C ground operations team. It reads the daily roster from a Google Sheet, counts who is available, and lets the team plan the shift: roles, backups, SOC/PDSC/FGS lists and the briefing text sent to WhatsApp.

## What it does

**Roster.** Staff come straight from the Google Sheets roster and are grouped by working group: Line Ops, Irregularities, Work Order, CIM and MOC. Each person shows as working, AL/OFF, MC/EL, flying duty, course or standby.

**Headcount.** The app counts each working group and category (LAE B1/B2, LAT, TECH), with a breakdown of MC/EL, AL/OFF, course and flying. Half-shift staff and flying-on-duty staff count as 0.5. A person who is only at work for part of the shift counts as that fraction.

**Role allocation.** You assign MOC, MOJO, Wheel Crew, Runners and Tower crew, name an Acting Group Leader for each group, swap or transfer staff between groups, and manage backups. For dates up to 3 Dec 2026 you can also mark up to three Line Ops technicians as slip shift (SS). From 4 Dec 2026 there is no slip shift and everyone works 0700-1900 or 1900-0700.

**Briefing text.** One click builds the daily briefing in the format used for WhatsApp, with role assignments, cross-shift backups, `(1/2 DAY/NIGHT)` for half shifts, `*` for flying duty and any timing overrides.

**KUL board.** `/kul/` builds the daily KUL movement and bay board from the movement plan, EOB list, SOC screenshot and bay text, and saves it per day. EOB names follow the roster, matched by the staff ID at the start of each EOB line: the nickname (Firebase `settings/nicknames`), else the short name the roster shows for that ID (the watcher's copy of the roster around the plan date, `settings/rosterSnap`, shift groups C and D). Anyone on neither keeps the PDF name, the row is flagged, and a box above the Validation Report lets an edit login type their nickname. It is saved to `settings/nicknames` (that one entry only), so the roster shows it too. The roster page also writes only the nickname that changed, so neither page wipes the other's. The board keeps the names it was built with, so build again after changing a nickname. Edit logins build and save. View logins can only look at it, print it and download it.

**KUL revisions.** Each build is compared with the plan built just before it for that date (Rev 0, then A, then B…; remembered with the day's inputs as `_rev`). Whatever changed turns red on the board: new flights, times, aircraft and routes, and the REG of an aircraft that lost a flight. Building the same plan again keeps the same red, and the red is saved with the board, printed and exported to .xlsx. Box 2 still sets the row order when "keep the base plan's order" is ticked. "Forget saved inputs for this date" starts the chain again.

**Plot Board.** `/board/` is for the handover: upload up to 5 photos of the office movement boards (Board 1 to 5), drag technicians and certifiers from the day's available list onto the aircraft rows, then download or share the pictures to WhatsApp. Technicians show white, certifiers green and arrivals blue. The name list is the same as the Summary tab (each department can be shown or hidden) and is read from the roster page, so open the roster for the date and shift first. Name positions and photos are saved per date, shift and group for edit logins, so every login sees them. The server deletes the photos when the shift ends (DAY 1900, NIGHT 0700; `lib/plot-photos.js`); the names stay. On a phone the names sit in a strip at the top: swipe it sideways to scroll, tap a name and then tap the photo, or drag a name down onto the photo. With a name selected, drag anywhere to move it. Two fingers zoom and move the photo, and Undo takes back the last change.

**Guided tours.** ▶ TOUR THIS PAGE in the menu (or a ▶ link on the How to page) walks through the real page: it frames each button in turn with a short note, and Next / Back move along. Tours: Roster page, Summary tab, KUL Board, Plot Board. While a tour runs the page is locked, so nothing can be changed by mistake. The only things a tour does are switch to the SUMMARY tab, open ⋯ MORE on a phone and open the menu, and it puts them back. The steps live in `public/shared/tour.js`. `tests/tour.test.js` fails when a step points at a button that no longer exists.

**How to.** `/help/` explains each part of the app in short steps, with a search box and a ▶ link from each topic to its tour. HOW TO in the menu opens the topic for the page you are on (`/help/#roster`, `#kul`, `#board`). It is a plain page with no login and no data. When you rename a button, `tests/help.test.js` fails until the How to text is updated too.

**Self-check (admin only).** `/admin/`, listed in the menu as 🛠 SELF-CHECK only for logins in `ADMIN_USERS` (Railway variable, default `WILSENT`). The server checks it on every request (`/api/admin/*` answers 403 to anyone else). It shows health checks (server, logins, Firebase key, Sheets key, database, today's roster sheet, the sheet watcher's last run, today's roster read with no blank names, KUL board saved today, FGS list, errors in the last 24 h) and every error caught in people's browsers. `public/shared/errlog.js` is loaded first on every page. It sends script errors, files that failed to load, failed promises, `console.error` and the red error notices to `POST /api/errors`, at most once a minute per error and 25 per page visit. Errors are stored at Firebase `opsAdmin/errors`, which only the server can read or write (rule `auth.token.server == true`). Until that rule is published they are kept in the server's memory only. Code: `lib/admin.js`, `lib/fbrest.js`, `public/admin/`.

**Side menu.** The 3-line button at the top left opens a menu with Roster, KUL Board, Plot Board, Tour this page, How to, Dark/Light and Log out. The admin also sees Self-check and Config (the roster sheet for each month), and only the admin can open Config. Every page (Roster, KUL Board, Plot Board, How to, Self-check) has the same menu.

**Cloud sync.** Allocations are saved to Firebase Realtime Database, so a change on one device shows on the others. Each date, shift and group has its own saved state, and localStorage keeps a copy for when the connection drops. Each section (roles, backups, swaps, SOC, PDSC, OPS and so on) is saved on its own, so two people editing different sections do not overwrite each other. When someone else changes a section you see who changed what, the Summary flashes once, and the presence chip shows "NAME ✎ SOC" for 20 seconds. If you and another person change the same section at the same moment, your change is kept and a warning names the other person.

**Access.** Each person has their own passcode (the `USER_CODES` variable) that is either `edit` or `view`. The activity log shows who made each change. Sessions use a JWT that lasts 12 hours and renews while the app is open. API keys stay on the server and never reach the browser.

**FGS list.** The FGS table in the SUMMARY tab is one list for every date, shift and group (Firebase `settings/fgs`): an aircraft stays until someone removes it, and RESET does not clear it. The KUL board writes FGS in REMARK on every row of those aircraft, with the list's remark if there is one, e.g. `FGS (GPU)` (regs can be typed as `9M-LNA`, `9MLNA` or `LNA`). The first time, the FGS rows of the shift being opened become the list. Charter aircraft get FGS straight from the movement plan when their header line says FGS, e.g. `PK-LAJ/ID-A320/C12/Y144 UPDATED REQ FGS` (read from the plan the board is built from: box 3 if filled, else box 2).

Other features: day and night shifts with groups A to D, an ENG Specialist team with its own badges, cross-shift backup detection, role conflict warnings, SOC / PDSC / FGS / OPS inputs, hidden staff, a debug panel for roster problems, and a reset per date and shift.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Plain HTML, CSS and JavaScript, split into `public/js/*.js` and `public/css/style.css` |
| Backend | Node.js and Express |
| Database | Firebase Realtime Database |
| Auth | JWT and per-person passcodes |
| Roster source | Google Sheets API, proxied by the server |
| Hosting | Railway |
| Version control | GitHub |

## Code layout

```
server.js              Express backend (auth, token renewal, Google Sheets proxy)
public/index.html      Roster page markup
public/css/style.css   Styles
public/shared/         Side menu used by every page (side-menu.js, side-menu.css) and the guided tours (tour.js, tour.css)
public/board/          Plot Board page (board.js, board-host.js, board.css)
public/help/           How to page (index.html holds the text; help.js opens a topic from the link and runs the search)
public/kul/            KUL board page (own HTML, CSS and scripts; kul-host.js connects it to the login and Firebase)
public/js/             Roster page scripts, loaded in filename order
  00-device            phone / tablet / desktop layout switch, install button
  01-core-auth-sync    login, token renewal, Firebase save/load/live sync
  02-state             app state, ENG specialist lists
  03-sheets-history    per-month sheet configs, roster history
  04-roster-parse      sheet fetch and roster parsing (parseRoster, parseBkCode, shortify, ...)
  05-render            department cards, staff cards, nicknames
  05b-adp-wcauth       ADP expiry, WC-authorised techs
  05c-summary          the SUMMARY tab
  05d-headcount        headcount maths (fractions, shift times, category)
  05e-board-publish    hands the Summary name lists to the Plot Board page
  06-actions-modals    backups, SOC/PDSC/FGS, tabs, UI helpers, exclusions, acting GL
  06b-briefing-alloc   briefing text, paste-allocation window
  06c-roles-export     roles window, print and export
  07-sections          towers, trainees, MOC
  07b-grid             SOC / PDSC / FGS tables: Excel-style Enter and Tab, row select, copy/cut/paste, drag to reorder
  08-tools             debug panel, snapshots, activity log, presence
  08b-preplan-image    PRE-PLAN SNAPSHOT button (a picture of allocation, technicians and certifiers for WhatsApp)
  09-viewonly-guard    switches off editing for view-only logins
  99-main              start-up (must stay last)
tests/                 Automated tests
```

Keep the KUL files out of `public/js/`: the test sandbox loads every script in that folder.

## Tests

```
npm test
```

The tests cover roster parsing, headcount maths, login, the KUL page, the side menu, the How to page and the guided tours. They need Node 18 or newer. When a roster quirk causes a bug, add a test for it so it stays fixed. The DEBUG panel is hidden by default; open the site with `?debug=1` to show it.

### Automatic check on every push

`.github/workflows/check.yml` runs on every push to `main`: first `npm test`, then `e2e/smoke.mjs`, which opens every page
(roster, KUL board, Plot Board, How to, Self-check) in a real Chromium at desktop and phone size and fails on a script error,
a missing file, or a page that did not finish setting up. The result shows as a green tick or red cross next to the commit on GitHub.

To stop a failing commit from going live, turn on Railway's "Wait for CI": Railway, your service, Settings, the GitHub source
section, switch on "Wait for CI". Railway then deploys a commit only after the check has passed. Turn it on only after you have
seen one green run, otherwise a problem in the check itself would hold every deploy.

## Sheet watcher

`lib/watcher.js` runs inside the server every `WATCH_INTERVAL_MIN` minutes (5 by default). It re-reads the roster sheet for yesterday, today and tomorrow (day and night) and compares it with the last copy it stored in Firebase (`settings/rosterSnap/...`). Changes to who is on duty go into the activity log as `[ROSTER]` lines, so they appear even when nobody has the app open.

## Database security

When the Railway variable `FIREBASE_SERVICE_ACCOUNT` is set, `lib/firebase-token.js` signs a Firebase sign-in token for every login, with a `mode` claim of `edit` or `view`. With the rules in `FIREBASE_SECURITY.md`, only edit logins can write. Without the variable the app signs in anonymously, so you can set it up at your own pace.


### Security upgrade (Dec 2026)

- Every request checks the current `USER_CODES`: removing a passcode logs that person out everywhere at the next request, and changing edit/view applies straight away. The server also writes `opsAccess` (who may use the database) on every start, and the rules check it, so the database follows too.
- Protective headers on every page (no framing by other sites, no file-type guessing, no address leaks, HTTPS forced). A Content-Security-Policy runs in report-only mode: what it would block shows in Self-check as "csp" errors, nothing is blocked yet.
- Self-check lists every login, right or wrong (IP shortened, passcodes never logged), and sends a phone alert when there are 8 or more wrong passcodes in 10 minutes.
- GitHub Dependabot (`.github/dependabot.yml`) opens a pull request when a package has an update or a security fix.

## Phone, tablet and installable app

- `public/js/00-device.js` sets `<html class="mode-phone|mode-tablet|mode-desktop">`: phone up to 640px wide, tablet for touch screens up to 1100px, desktop otherwise. The DESKTOP VIEW / PHONE VIEW button in the header forces the desktop layout on a phone, and the choice is remembered per device.
- Phone and tablet styles are at the bottom of `public/css/style.css` (`html.mode-phone ...`). The desktop styles are unchanged.
- The app can be installed: `public/manifest.webmanifest`, `public/icons/*` and `public/sw.js` (network first, never touches `/api`, Firebase or Google). On Android and Chrome use the INSTALL button or the browser menu. On iPhone and iPad use Share, then Add to Home Screen.

## Contact and copyright

Built for Batik Air KUL Shift C ground operations. For a similar system for your own team, write to wilsent75@gmail.com.

Copyright (c) 2026 Wilsent. All rights reserved. This software is proprietary. Copying or distributing it without permission is prohibited.
