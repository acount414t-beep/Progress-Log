# Progress Logs

Offline production log for column (and other work-item) sites. It runs on Windows (Electron) and Android (Capacitor) from one React + TypeScript codebase. It replaces Column Log and can import Column Log's data.

## Quick start

```bash
npm install
npm run dev          # open in a browser at http://localhost:5173
npm test             # unit tests (calculations, CSV readers, backups, Column Log import)
npm run typecheck
```

## Building

| Target | Command | Output |
|---|---|---|
| Windows app folder | `npm run dist:win-dir` | `release/win-unpacked/Progress Logs.exe` |
| Windows installer | `npm run dist:win` (run this on Windows) | `release/Progress Logs Setup x.y.z.exe` |
| Android | `npm run android:sync`, then `npm run android:open` and build in Android Studio | APK / AAB |

Before releasing, change the version in `package.json` and in `android/app/build.gradle` (`versionCode`, `versionName`).

## Web app (PWA) — iPhone / iPad

The same build (`npm run build` → `dist/`) is also an installable web app: manifest, icons and a service worker (vite-plugin-pwa, Workbox) that stores the whole app for offline use. The service worker only starts in a normal browser on an https/localhost address — never in the Windows or Android apps.

**Publish on GitHub Pages:** push this project to a GitHub repository, then Settings → Pages → Source: **GitHub Actions**. `.github/workflows/pages.yml` tests, builds and publishes on every push to `main`; the app is then at `https://<user>.github.io/<repo>/`. (Free Pages needs a public repository — the Android signing key is in `.gitignore` and must never be committed.)

**Install on iPhone/iPad:** open the address in **Safari** → Share → **Add to Home Screen**, then always open it from the Home Screen icon (an installed web app keeps its own storage, which iOS doesn't clear). The app shows these steps on first visit in Safari.

**Updates:** when a new version is published, open copies show *A new version of Progress Logs is ready — Reload* (checked on open and hourly). Nothing reloads until it's tapped.

**Differences from the native apps:** data lives in that installed web app only (move it with Backup / Restore). Exports open the share sheet (Save to Files, Mail, Drive…). No automatic folder backups (iOS doesn't allow it) — the backup reminder still applies. Camera, photos, maps, imports/exports and PDFs/Excel all work offline except street-map tiles.

## Building the Android APK

**Hand-built APK (no Gradle, no Android Studio) — this is how `dist-android/Progress-Logs.apk` is made.** `android-shell/` is a small native app: a full-screen WebView that serves the built web app from the APK at `https://progresslogs.local/`, handles the camera (in-app camera and full-size photos from the camera app) and the file pickers, and exposes `window.AndroidBridge` for exports. Exports are copied to **Downloads/Progress Logs** and the share sheet opens. Build on Linux (or WSL) with:

```
sudo apt install aapt dalvik-exchange zipalign apksigner android-sdk-platform-23 openjdk-21-jdk
npm install
npm run apk
```

The APK is signed with `android-shell/progresslogs-release.keystore` (password in `android-shell/keystore-password.txt`). **Keep both files safe and never lose them:** Android only installs an update over the existing app if it is signed with the same key. The version comes from `package.json` (`1.2.3` becomes versionCode 10203), so bump it for each update. Phone data lives in the app and survives updates; uninstalling deletes it, so take a backup first.

The Capacitor project below (`android/`, `build-android.bat`) is the alternative route. It also uses the ID `com.progresslogs.app`, but it's signed differently and keeps its data separately, so stick to one route on a given phone.


**Easiest (Windows, same setup that built Column Log):** double-click `build-android.bat`. It installs packages, builds the app, finds the Android SDK (`%LOCALAPPDATA%\Android\Sdk` or `ANDROID_HOME`), runs Gradle and puts the result at `dist-android\Progress-Logs.apk`. Progress Logs uses Capacitor 7.6.8, the same version as Column Log, and has its own app ID (`com.progresslogs.app`), so it installs next to Column Log rather than replacing it. Needs Java JDK 21 (Android Studio's bundled JDK works).

**On your computer (Android Studio):**
1. Install [Android Studio](https://developer.android.com/studio) (it includes the Android SDK and Java).
2. In this folder run `npm install`, then `npm run android:sync`.
3. Run `npm run android:open`; Android Studio opens the `android` project. Wait for the Gradle sync to finish.
4. **Build › Build App Bundle(s) / APK(s) › Build APK(s)**. The file is `android/app/build/outputs/apk/debug/app-debug.apk`.
5. Copy it to the phone and open it (allow "install unknown apps" for your file manager), or plug the phone in with USB debugging on and press **Run**.

**On GitHub (no Android Studio needed):** push this project to a GitHub repository. The workflow in `.github/workflows/android-apk.yml` builds `app-debug.apk` on every push. Download it from the run's **Artifacts** section in the Actions tab.

A debug APK is fine for installing on your own phones. For the Play Store or wider rollout, build a signed release in Android Studio (**Build › Generate Signed App Bundle / APK**) and keep the signing key safe: updates must be signed with the same key.

## Where things are

```
src/
  db/          data model (types.ts), database (db.ts), all writes (repo.ts)
  domain/      pure logic with no screen code: columns, map, dashboard, notes, trucks, CSV imports, group outlines
  features/    one folder per screen: production, map, notes, trucks, elevations, dashboard, sites, lists, backup
  exports/     CSV, PDF and Excel exports
  platform/    saving and picking files on Windows / Android / browser
  state/       app-wide UI state, per-site data provider, master lists
  ui/          shared pieces: dialogs, toast with Undo, cards, combobox, hooks
  styles/      legacy.css (Column Log's design, unchanged) + app.css (additions)
electron/      Windows shell (window, Save dialog, reads Column Log's data file)
android/       Capacitor Android project
```

## How data is stored

- One IndexedDB database on every platform (`progress-logs`), defined in `src/db/db.ts`. It has no small size limit on Android, unlike the old local-storage setup.
- **Tables:** `sites`, `columns`, `trucks`, `notes`, `photos`, `siteState` (per-site settings: site plan, groups, test counts, timers, drafts…) and `meta` (operators, materials, display settings).
- **Photos** are binary blobs in their own table. Each has a `full` copy (up to 3000 px, JPEG 0.9) used in backups and Excel, and a `preview` copy (800 px) used on screen and in PDFs.
- Every record has `id`, `siteId`, `createdAt` and `updatedAt`, so a sync service could be added later.
- To change the stored shape, add a new `this.version(n).stores(...).upgrade(...)` block in `db.ts`. Never edit an existing version.

## Backups

- **Backup** makes a `.zip` containing `progress-logs-backup.json` (all records) plus `photos/<id>.jpg` (full size) and `photos/<id>.preview.jpg`.
- **Restore** replaces data. A whole-device backup replaces every job; a one-job backup replaces that job.
- **Add job** always adds the job as a new one, with new ids.
- **Column Log** `.json` backups can be restored or added. On Windows, *Import from Column Log* reads `%APPDATA%\column-log\column-log.json` directly (read-only).

## Work-item name

Each site has a "Work items are called" setting in Site Setup (default *Column*). Labels such as "Column ID", "Logged Columns" and the dashboard rows follow it. Internally the field is `itemId`.

## Added features

- **Photos on columns.** Column Details, rig cards and the edit card have *Add photo*. Photos taken before a column is saved are stored straight away as drafts, so closing the app doesn't lose them. They're in backups (as full-size .jpg), the Production PDF and Excel, and the daily report.
- **Daily report.** Dashboard › *Daily Report* gives one PDF for any day (letter size). It covers progress to date, the day's totals and rigs, weather, everything installed, water cuts recorded, trucks, fuel and material, tests, notes, a map (that day's work in orange, with build order) and that day's photos.
- **Backup reminder.** A banner appears after N days without a full backup (Sites › Backup › *Remind me to back up after*, default 7 days; *Remind me tomorrow* snoozes it).
- **Automatic backups (Windows).** In Sites › Backup › *Automatic backups*, choose a folder; once a day the app writes `progress-logs-auto-<date>.zip` there and keeps the newest 10. A synced folder (OneDrive, Google Drive) keeps the copy off the computer.
- **Log Multiple.** For when production moves too fast to log every detail: *✓ Log Multiple* (Map tab, or the button on the Production tab) → tap the finished points on the map (site plot or street map; tap again to remove; already-logged points can't be picked) → date (default today), rig and operator → one save logs them all, with Undo. Everything else is left blank and can be edited later. They count as built everywhere; they're left out of build-time averages (no times) and of the order-of-production arrows (internal `quick` flag, until a start time is added).
- **Phases.** *Make Group* has a type: Standard group or Phase. A column can be in one phase and one standard group. Phases have no outline on the maps (only standard groups are outlined); each has an eye button in the list under the map: a hidden phase's points disappear from the site plot, street map, side map, Map PDF, dashboard PDF map, daily-report map and Excel map pictures (hidden phases are remembered per site; data lists and the Map Coordinates sheet still include everything). The dashboard has a Phases table (counts include hidden phases). Coordinates CSV/template and the point table have a Phase column; the point form has a Phase field.
- **Automatic backups on Android.** Sites panel → Backup → *Automatic backups (this phone)* → Choose folder opens Android's folder picker (phone storage, SD card, USB drive, or a cloud app that supports folder access). The app keeps permission to that folder. A full backup (photos included) is written the first time the app is opened each day and when the app is left after new work (at most every 2 h); files are written as `.part` and renamed when complete, on a worker thread, and the newest 10 `progress-logs-auto-*.zip` are kept. If the folder can't be reached, a warning shows in the panel and it retries next time. Android doesn't let the app run while fully closed, so backups happen around use.
- **Upload templates.** Tap the Active site name → *Upload templates* for an Excel template for each upload (site coordinates, completed columns, notes, trucks, operators, materials): headings in row 1, shaded EXAMPLE rows, drop-downs for fixed values, and a *How to fill in* sheet. Every upload now accepts .xlsx as well as CSV, so a filled-in template uploads directly. Rows with a cell starting "EXAMPLE" are skipped; a file with only example rows is refused with a clear message. Cell notes/comments are stripped before reading (other spreadsheet apps store them in layouts ExcelJS can't parse).
- **Survey grid on the street map.** A Northing/Easting CSV can also carry Lat and Lng columns, filled in on two or more rows (ideally the four corners). Those rows become control points: the app fits shift, rotation and scale (2D similarity, least squares, WGS84 radii) and places every point on the GPS map, with a *Site plot / Street map* toggle. Rows with `Type` = `ref` are reference-only corners (drawn as diamonds, not site points). The Site Plan card reports how far each control point lands from its Lat/Lng and warns if Northing/Easting look swapped. The grid itself stays the stored data; Lat/Lng is only worked out for display. Tested against a pyproj UTM grid: four corners place interior points within 5 cm.
- **Map tiles.** The GPS map loads OpenStreetMap tiles live, so it needs a signal; the site plot (survey coordinates) works fully offline. (An earlier custom-provider/offline-tiles option was removed; database version 3 deletes any saved tiles.)

Database version 2 adds `columns.photoIds` and `photos.columnId`; version 3 removes the old `tiles` table and tile settings. Existing data is upgraded automatically on first open.

## Recent changes

- **Map size:** the map fills ~70% of the window in both normal and compact view; the survey plot's height follows the box.
- **Delivered tally:** total m³ and tonnes from logged trucks' sizes, today and to date. Shown on Trucks (Delivered card), Dashboard › Truck Averages, and the dashboard PDF/Excel.
- **Truck files:** Trucks › Upload (CSV or .xlsx), CSV, Excel. Upload finds the header row (Truck ID, Date, Arrival required), handles clock times with a Date column or full date-times and overnight times, and skips trucks already logged (same ID + arrival minute).
- **Map point table:** Map › Map Points › *Edit points in a table*. You can edit any point (CSV or hand-added), add or delete rows, set groups by name, and *Download CSV* in the upload format. Rows with no coordinates stay listed but unplaced, and survive a download → upload.
- **Minimise rig cards:** ▴ on a rig card collapses it to one line (name, status, timer, ID); tap to open. It's remembered per site on this device, and a rig re-opens when the map sends an ID to it.
- **Map tab layout:** one drop-down picks the view (By day is the default). *Order* toggles order-of-production arrows on any view, including the map PDF and Excel. Make Group, Add Point and Save map for offline sit below the map. On By day, tapping dates in the legend highlights their columns and fades the rest; tap several to combine, or *Show all* to clear. The map PDF matches the highlight.
- **Side map on wide screens:** at 1100 px wide or more (maximised window, full screen, landscape tablet), the app sits in a 580 px column and the map fills the rest of the window on every tab. The view drop-down, Order and zoom sit above it. The Map tab then holds the legend, groups, tools, site plan and point table. Narrower windows and phones keep the single-column layout.
