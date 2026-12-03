# ✈️ OPS Manager — Shift Operations Management System

A real-time web application built for airline ground operations teams to manage daily shift manpower, allocations, and operational briefings.

> **Built for Batik Air KUL · Shift C Ground Operations**

---

## 🚀 What It Does

### 📋 Live Roster Management
- Pulls live staff data directly from **Google Sheets** roster
- Automatically parses staff by working group — Line Ops, Irregularities, Work Order, CIM, MOC
- Detects staff availability: Working, AL/OFF, MC/EL, Flying Duty, Course, Standby

### 👥 Manpower Tracking
- Real-time headcount per working group and category (LAE B1/B2, LAT, TECH)
- Availability breakdown — MC/EL, AL/OFF, CRS/PRO, Flying
- Half-shift staff counted as 0.5 automatically
- Flying-on-duty staff counted as 0.5 in availability

### 🔧 Role Allocation
- Assign MOC, MOJO, Wheel Crew, Runners, Tower crew
- Slip Shift (SS) assignment for Line Ops Technicians (up to 3)
- Acting Group Leader assignment per working group
- Staff swap and transfer between working groups
- Backup staff management across all working groups

### 📤 Operational Briefing Generator
- One-click generation of the daily shift briefing text
- Auto-formatted for WhatsApp sharing
- Includes SS timing, role assignments, cross-shift backups
- Flags half-shift `(1/2 DAY/NIGHT)`, flying duty `*`, and timing overrides

### ☁️ Cloud Sync
- All allocations saved to **Firebase Realtime Database**
- Instant sync across multiple devices — update on one device, see on all
- localStorage backup for offline resilience
- Per-shift data isolation — each date/shift/group has its own saved state

### 🔒 Access Control
- One passcode per person (`USER_CODES` variable) — each can be `edit` or `view`-only, and the activity log shows who made each change
- JWT session tokens (12-hour expiry, automatically renewed while the app is open)
- All API keys server-side — never exposed to browser

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Vanilla HTML/CSS/JS (single-page app, split into `public/js/*.js` + `public/css/style.css`) |
| Backend | Node.js + Express |
| Database | Firebase Realtime Database |
| Auth | JWT + team access code |
| Roster Source | Google Sheets API (proxied) |
| Hosting | Railway |
| Version Control | GitHub |

---

## 📸 Features At a Glance

- ✅ Multi-shift support (DAY / NIGHT) with shift groups A/B/C/D
- ✅ ENG Specialist Team with dedicated badges
- ✅ Cross-shift backup detection
- ✅ Role conflict detection and warnings
- ✅ SOC / PDSC / FGS / OPS inputs
- ✅ Hidden staff management
- ✅ Debug panel for roster diagnostics
- ✅ Reset function per date/shift

---

## 💡 Interested in a Similar System?

This system was custom-built for airline ground operations shift management. If you're interested in a similar solution for your team or organisation, feel free to reach out.

📧 **wilsent75@gmail.com**

---

## ⚖️ Copyright

Copyright (c) 2026 Wilsent. All rights reserved.  
This software is proprietary. Unauthorised copying or distribution is prohibited.

---

## 🗂️ Code layout

```
server.js              Express backend (auth, token renewal, Google Sheets proxy)
public/index.html      Page markup
public/css/style.css   Styles
public/js/             Scripts, loaded in filename order
  01-core-auth-sync    login, token renewal, Firebase save/load/live sync
  02-state             app state, ENG specialist lists
  03-sheets-history    per-month sheet configs, roster history
  04-roster-parse      sheet fetch + roster parsing (parseRoster, parseBkCode, shortify …)
  05-render            department cards, staff cards, nicknames
  05b-adp-wcauth       ADP expiry + WC-authorised techs
  05c-summary          the SUMMARY tab
  05d-headcount        headcount maths (fractions, category)
  06-actions-modals    backups, SOC/PDSC/FGS, tabs, UI helpers, exclusions, acting GL
  06b-briefing-alloc   briefing text, paste-allocation modal
  06c-roles-export     roles modal, print / export
  07-sections          towers, trainees, MOC
  08b-preplan-image    PRE-PLAN SNAPSHOT button (picture of allocation + technicians + certifiers for WhatsApp)
  07b-grid             SOC / PDSC / FGS tables: Excel-style Enter/Tab, row select, copy/cut/paste, drag to re-order
  08-tools             debug panel, snapshots, activity log, presence
  99-main              start-up (must stay last)
tests/                 Automated tests for parsing + headcount maths
```

## ✅ Tests

```
npm test
```

Runs the roster-parsing and headcount tests (Node 18+, no extra packages). Add a test whenever a roster
quirk causes a bug, so it can't come back. The 🔍 DEBUG panel is hidden by default — open the site with `?debug=1` to show it.

## Sheet watcher
`lib/watcher.js` runs inside the server (every `WATCH_INTERVAL_MIN`, default 5). It re-reads the roster sheet for
yesterday/today/tomorrow (DAY + NIGHT) and compares it with the last copy it stored in Firebase
(`settings/rosterSnap/…`). Changes to who is on duty are written to the activity log as `[ROSTER]` lines, so they
show up even if nobody had the app open. Needs the Firebase database to allow the same anonymous access the app uses.

## Database security
`lib/firebase-token.js` signs a Firebase sign-in token for every login (claim `mode` = edit / view) when the Railway variable
`FIREBASE_SERVICE_ACCOUNT` is set. With the rules in `FIREBASE_SECURITY.md`, only edit logins can write to the database.
Without the variable the app falls back to anonymous sign-in, so nothing breaks while you set it up.


## Phone / tablet / installable app
- `public/js/00-device.js` sets `<html class="mode-phone|mode-tablet|mode-desktop">` automatically (phone ≤ 640px, touch ≤ 1100px = tablet, else desktop). The header button "DESKTOP VIEW / PHONE VIEW" forces the full desktop layout on a phone and is remembered per device.
- Phone/tablet styling lives at the bottom of `public/css/style.css` (`html.mode-phone …`). Desktop styling is unchanged.
- Installable web app: `public/manifest.webmanifest`, `public/icons/*`, `public/sw.js` (network-first, never touches `/api`, Firebase or Google). Android/Chrome: "📲 INSTALL" button or browser menu → Install app. iPhone/iPad: Share → Add to Home Screen.
