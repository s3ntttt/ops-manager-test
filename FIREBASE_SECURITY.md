# Locking the database to "edit" logins

By default the Firebase rules are `auth != null`, so any signed-in browser can write. After the steps below the database itself
only accepts writes from people who logged in with an edit passcode. View logins can read but never write, even if someone
tampers with the page.

The code is already deployed and works with or without the key, so you can do this at your own pace. Do the steps in order.

## 1. Create a service-account key (Firebase Console)
1. In the Firebase Console, open your project, then Project settings, then the Service accounts tab.
2. Click Generate new private key and confirm. A `.json` file downloads.
3. Treat it like a password: do not email it, post it in chat or commit it to GitHub.

## 2. Put it in Railway
1. In Railway, open your service, then Variables, then New Variable.
2. Name: `FIREBASE_SERVICE_ACCOUNT`
3. Value: open the downloaded `.json` in Notepad, select everything, copy it and paste it as the value.
   If Railway refuses the multi-line paste, convert the file to one line in PowerShell and paste that text instead. Both forms work:
   `[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\to\key.json"))`
4. Save. Railway redeploys. Check the deploy logs for a line saying `FIREBASE_SERVICE_ACCOUNT is set but unreadable`; it must not be there.
5. Log in to the app and make a small edit. It should still save. Everyone now signs in with a token that carries their edit or view mode.
6. Delete the downloaded `.json` file from your computer.

## 3. Publish the strict rules
In the Firebase Console, open Realtime Database, then Rules. Replace everything with the text below and click Publish.

```json
{
  "rules": {
    ".read": false,
    ".write": false,
    "shifts": {
      ".read": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())",
      ".write": "auth.token.mode == 'edit' && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'edit' || root.child('opsAccess').child(auth.uid).val() == 'admin')"
    },
    "settings": {
      ".read": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())",
      "$k": {
        ".write": "auth.token.mode == 'edit' && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'edit' || root.child('opsAccess').child(auth.uid).val() == 'admin')"
      },
      "sheetConfigs": {
        ".write": "auth.token.admin == true && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'admin')"
      }
    },
    "activityLog": {
      ".read": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())",
      ".write": "auth.token.mode == 'edit' && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'edit' || root.child('opsAccess').child(auth.uid).val() == 'admin')"
    },
    "snapshots": {
      ".read": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())",
      ".write": "auth.token.mode == 'edit' && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'edit' || root.child('opsAccess').child(auth.uid).val() == 'admin')"
    },
    "presence": {
      ".read": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())",
      ".write": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())"
    },
    "kulBoard": {
      "inputs": {
        ".read": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())",
        ".write": "auth.token.mode == 'edit' && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'edit' || root.child('opsAccess').child(auth.uid).val() == 'admin')"
      },
      "boards": {
        ".read": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())",
        ".write": "auth.token.mode == 'edit' && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'edit' || root.child('opsAccess').child(auth.uid).val() == 'admin')"
      },
      "index": {
        ".read": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())",
        ".write": "auth.token.mode == 'edit' && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'edit' || root.child('opsAccess').child(auth.uid).val() == 'admin')"
      }
    },
    "boardPlot": {
      ".read": "auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists())",
      ".write": "auth.token.mode == 'edit' && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'edit' || root.child('opsAccess').child(auth.uid).val() == 'admin')"
    },
    "boardPhoto": {
      ".read": "auth.token.server == true || (auth.token.mode != null && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).exists()))",
      "$key": {
        ".write": "auth.token.server == true || (auth.token.mode == 'edit' && (!root.child('opsAccess').exists() || root.child('opsAccess').child(auth.uid).val() == 'edit' || root.child('opsAccess').child(auth.uid).val() == 'admin'))",
        "$b": {
          ".validate": "newData.child('d').isString() && newData.child('d').val().beginsWith('data:image/') && newData.child('d').val().length < 1500000"
        }
      }
    },
    "opsAdmin": {
      ".read": "auth.token.server == true",
      ".write": "auth.token.server == true"
    },
    "opsAccess": {
      ".read": "auth.token.server == true",
      ".write": "auth.token.server == true"
    }
  }
}
```

### Added 4 Dec 2026: the KUL board (`/kul/`)
The `kulBoard` block in the rules above is new. Publish the full rules text again. It replaces everything, so keep the other lines too.
Until it is published, the KUL page can sign in but its saves and reads are refused. `inputs/<date>` holds the pasted texts, `boards/<date>`
the built board, `index/<date>` a tiny list of saved dates. Read: any login; write: edit logins only.
Test after publishing: log in with a view passcode, open the KUL page, open the browser console and run
`firebase.database().ref('kulBoard/boards/2000-01-01').set({x:1})`. It must fail with `PERMISSION_DENIED`.

### Added 4 Dec 2026: the Plot Board (`/board/`)
The `boardPlot` line in the rules above is new. Publish the full rules text again (it replaces everything). Until it is published, the Plot Board
can show names but cannot save or load their positions. `boardPlot/<date>_<shift>_<group>` holds the name positions only; the board photo
stays on the device that uploaded it. Read: any login; write: edit logins only.
Test after publishing: log in with a view passcode, open the Plot Board, open the browser console and run
`firebase.database().ref('boardPlot/2000-01-01_DAY_C').set({x:1})`. It must fail with `PERMISSION_DENIED`.

### Added 5 Dec 2026: Plot Board photos in the cloud (`boardPhoto`)
The `boardPhoto` block in the rules above is new. Publish the full rules text again (it replaces everything, so keep the other lines too).
`boardPhoto/<date>_<shift>_<group>/b1..b5` holds the board photos (a shrunk JPEG, about 200-400 KB each), so every login sees them.
Read: any login; write: edit logins only; each photo must be a picture under about 1 MB. The server (`auth.token.server`) deletes a
shift's photos when the shift ends (DAY 1900, NIGHT 0700 the next morning), on its 5-minute check. Name positions (`boardPlot`) stay.
Until it is published, uploading a photo shows "Photo kept on this device only" and others do not see it.
Test after publishing: log in with a view passcode, open the Plot Board, open the browser console and run
`firebase.database().ref('boardPhoto/2000-01-01_DAY_C/b1').set({d:'data:image/jpeg;base64,x'})`. It must fail with `PERMISSION_DENIED`.

### Added 5 Dec 2026: only the admin may change the CONFIG list
`settings` no longer has one write rule for everything. Every part of it is still writable by edit logins (`$k`), except
`settings/sheetConfigs` (the month sheets in CONFIG), which only a login with the `admin` claim may write. The server adds that claim
for the names in `ADMIN_USERS` (default WILSENT). Order matters: deploy the code first, log in again as the admin, THEN publish these rules
(publishing first would stop even the admin saving CONFIG until the new code is live).
Test after publishing: log in with a non-admin edit passcode, open the browser console and run
`firebase.database().ref('settings/sheetConfigs/9999').set({sid:'x',tab:'x'})`. It must fail with `PERMISSION_DENIED`.
The same login must still save other things (a SOC row, a nickname).

### Added 5 Dec 2026: removed passcodes lose database access (opsAccess)
The server writes `opsAccess` (who may use the database: view, edit or admin) every time it starts. Railway restarts it
whenever you change `USER_CODES`, so removing someone's passcode, or changing them from edit to view, now also applies in the
database, not only in the app. Every rule above checks that list; until the server has written it the rules work as before
(the `!root.child('opsAccess').exists()` part), so publishing them can never lock anyone out. Self-check shows
"Database access list" once it is written.
Test after publishing: Self-check shows "Database access list: N sign-in(s) allowed". Remove a test passcode from USER_CODES
in Railway; after the restart that login is logged out and, in the browser console,
`firebase.database().ref('shifts/2000-01-01_C_DAY').set({x:1})` gives `PERMISSION_DENIED`.

## 4. Check it worked
- Log in with an edit passcode, change something and refresh. The change should still be there.
- Log in with a view passcode. You can see everything, nothing can be changed, and the online chip still works.
- The sheet watcher (Railway logs) keeps running without `watcher error` lines.
- Anyone who opened the app before step 3 must refresh and log in again.

## Undo
Paste the previous rules back (`{"rules": {".read": "auth != null", ".write": "auth != null"}}`) and Publish.

## Optional
Once everything works you can switch off Authentication, Sign-in method, Anonymous. The app no longer needs it.

### Added 4 Dec 2026: the Self-check page (`/admin/`)
The `opsAdmin` line in the rules above is new. Publish the full rules text again (it replaces everything).
`opsAdmin/errors` holds the errors caught in people's browsers. Only the server may read or write it (`auth.token.server`,
a claim only the server's own sign-in carries), so no login, not even an edit or admin one, can read it from a browser.
The admin sees it through the server (`/api/admin/*`, checked against `ADMIN_USERS`, default WILSENT).
Until this is published the errors are kept in the server's memory only, and the Self-check page says so.

