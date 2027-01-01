# DIDUPRAY

DIDUPRAY is a Chrome extension that helps you not miss prayer time by blocking distracting websites during adhan.

This is my first real project. I built it to solve a problem I run into a lot: opening a site "for two minutes" and losing track of prayer time.

## What it does

- Fetches daily prayer times from the [Aladhan API](https://aladhan.com/prayer-times-api) based on your **city, country, and calculation method**.
- Shows the **next prayer** and a live countdown in the popup.
- When a prayer time starts, it switches to **adhan mode** and can block distracting sites.
- Blocking stays active until you confirm **"Wlh I Prayed"** (or until the next prayer window/state changes).
- Uses the last known prayer times for the same location if the API is temporarily unavailable.

## Features

- Live next-prayer countdown
- Adhan screen with current prayer name/time
- Website blocking during prayer time (Chrome `declarativeNetRequest`)
- Blocking toggle (**ON/OFF**, default ON)
- Configurable blocked-sites list (one domain per line)
- Desktop prayer notifications (can be disabled in settings)
- Toolbar badge status (`PRAY`, countdown, or `OFF`)
- Settings for city / country / calculation method
- Atomic settings updates (new location is validated before replacing saved settings)
- Local caching (prayer times cached per day per location/method)

## Default blocked sites

- `youtube.com`
- `instagram.com`
- `tiktok.com`
- `facebook.com`
- `x.com`
- `twitter.com`

You can change this list in the extension settings.

## Install (Chrome / Chromium)

> This is an unpacked extension (developer mode). Works on Chrome, Brave, Edge, and other Chromium browsers.

1. Download or clone this repo.
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
3. Enable **Developer mode** (top right).
4. Click **Load unpacked**.
5. Select the `didupray` project folder (the folder that contains `manifest.json`).
6. (Optional) Pin the extension to see the badge.

To update after pulling new changes: open `chrome://extensions` and click **Reload** on DIDUPRAY.

## How to use

1. Click the DIDUPRAY icon.
2. Check the next prayer countdown.
3. Open **Settings** (gear icon) to set your:
   - City
   - Country
   - Calculation method
   - Blocked sites
   - Prayer notifications (on/off)
4. When it's prayer time:
   - You'll get a notification (if enabled)
   - Blocked sites redirect to a "Time to Pray" page
5. After praying, click **"Wlh I Prayed"** to unlock sites.

## Manual testing (for development)

### Simulate a prayer time

Open `chrome://extensions` -> DIDUPRAY -> **Service worker** (Inspect), then run:

```js
const d = new Date(); d.setMinutes(d.getMinutes() - 1);
const t = `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
const { timings } = await chrome.storage.local.get("timings");
await chrome.storage.local.set({
  timings: { ...timings, Dhuhr: t, Asr: "23:58", Maghrib: "23:58", Isha: "23:59" },
  acknowledged: null,
  notified: null
});
await checkPrayerTime();
```

Then check:

- A blocked site (e.g. `youtube.com`) redirects to the blocked page
- The extension badge shows `PRAY`
- A notification appears (if enabled)
- Clicking **"Wlh I Prayed"** unlocks sites
- Blocking does not come back on the next alarm tick for the same acknowledged prayer

### Simulate an API failure

```js
await chrome.storage.local.remove(["timings", "timingsDate", "timingsCacheKey"]);
await checkPrayerTime();
```

If no cached timings exist, the popup shows an error and a **Retry** button.

### Reset everything

```js
await chrome.storage.local.clear();
await chrome.alarms.clearAll();
location.reload();
```

Then reload the extension from `chrome://extensions`.

## Project structure

```text
manifest.json      # Extension config (MV3) and permissions
background.js      # Service worker: prayer times, alarms, blocking, notifications, badge
shared.js          # Shared defaults/constants
popup.html/js/css  # Popup UI (countdown, adhan state, settings)
blocked.html       # Page shown when a blocked site is opened during prayer time
icon*.png          # Extension icons
```

## Permissions (why they are used)

- `storage`: save settings, cached prayer times, and prayer state locally
- `alarms`: check prayer times periodically
- `declarativeNetRequest`: redirect blocked sites during prayer time
- `tabs`: redirect already-open blocked tabs when blocking starts
- `notifications`: show prayer-time notifications
- Host permission (`https://api.aladhan.com/*`): fetch prayer times

## Privacy

- DIDUPRAY does **not** use analytics and does **not** create an account.
- Your settings and prayer state are stored locally in the browser (`chrome.storage.local`).
- The extension only contacts **Aladhan API** to fetch prayer times for the location/method you choose.

## Notes

- Prayer times depend on the location and calculation method you select.
- This project is currently packaged for Chromium browsers (Chrome/Brave/Edge). Firefox support may need a small compatibility pass.

## License

No license file yet (personal project / work in progress).
