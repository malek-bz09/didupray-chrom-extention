const PRAYER_NAMES = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];

const DEFAULTS = {
  locationCity: "Algiers",
  locationCountry: "Algeria",
  calcMethod: 19,
  blockingEnabled: true,
  notificationsEnabled: true,
  blockedSites: [
    "youtube.com",
    "instagram.com",
    "tiktok.com",
    "facebook.com",
    "x.com",
    "twitter.com",
  ],
};

const FETCH_TIMEOUT_MS = 10000;
const FETCH_MAX_ATTEMPTS = 3;
