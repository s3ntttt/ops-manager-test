# OPS Manager: how to run it

## Requirements

Node.js 18 or newer, from https://nodejs.org.

## First-time setup

Open a terminal or Command Prompt in this folder and run:

```
npm install
```

This installs Express and the other packages listed in `package.json`.

## Start the server

```
npm start
```

Then open this address in your browser:

```
http://localhost:3000
```

The team can use the app on the same WiFi through your PC's IP address, for example:

```
http://192.168.1.10:3000
```

To find your IP, run `ipconfig` in Command Prompt and read the "IPv4 Address" line.

## Development

```
npm run dev
```

The server restarts when a file changes.

## Configuration (.env file)

Secrets live in the `.env` file. Do not share it or commit it.

| Variable | What it is |
|---|---|
| `USER_CODES` | One passcode per person, written `NAME:CODE:MODE`, separated by `;` (for example `WILSENT:abc123:edit;AMIR:xyz789:view`). MODE is `edit` or `view`. |
| `ACCESS_CODE` | Old single shared passcode. It still works as a login called TEAM, but `USER_CODES` is better. |
| `JWT_SECRET` | Random text used to sign sessions. Change it from the example value. |
| `GOOGLE_SHEETS_API_KEY` | Your Google Cloud API key |
| `FIREBASE_*` | Your Firebase project settings |
| `FIREBASE_SERVICE_ACCOUNT` | Optional. The Firebase service-account key; see `FIREBASE_SECURITY.md` |
| `PORT` | Port the server listens on (3000 by default) |

## Project structure

```
server.js            Express backend (start here)
.env                 Secrets (never commit)
.env.example         Template for .env
package.json         Dependencies
public/
  index.html         Roster page, served by Express
  kul/               KUL board page
  shared/            Side menu used by both pages
  js/, css/          Roster page scripts and styles
lib/                 Sheet watcher, Firebase sign-in tokens
tests/               Automated tests (npm test)
```

## Why the secrets are on the server

The Firebase settings and the Google Sheets key used to sit in the HTML file. They now stay on the server: the browser gets the Firebase settings only after a successful login, and sheet requests go through `/api/sheets`. Passcodes are checked on the server too, so viewing the page source shows no credentials.
