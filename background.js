importScripts("shared.js");

function timeToMinutes(time) {
  const [hour, minute] = time.split(":");
  return Number(hour) * 60 + Number(minute);
}

function toPrayerList(timings) {
  return PRAYER_NAMES.map((name) => ({ name, time: timings[name] }));
}

// The most recent prayer that has already started today, or null before Fajr.
// A prayer stays "current" until the next one starts (or the day rolls over),
// so a delayed or skipped alarm tick can't make us miss it.
function getCurrentPrayer(timings) {
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  let current = null;
  for (const prayer of toPrayerList(timings)) {
    const t = prayer.time;
    if (typeof t !== "string" || !t.includes(":")) continue;
    if (currentMinutes >= timeToMinutes(t)) {
      current = prayer;
    }
  }
  return current;
}

function getNextPrayer(timings) {
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  for (const prayer of toPrayerList(timings)) {
    const t = prayer.time;
    if (typeof t !== "string" || !t.includes(":")) continue;
    if (currentMinutes < timeToMinutes(t)) {
      return prayer;
    }
  }

  // All prayers passed today; next is Fajr (tomorrow).
  return toPrayerList(timings)[0];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fetchWithTimeout(url, ms = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Request timed out")), ms);
  return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

function normalizeLocation(city, country, method) {
  return {
    city: (city || DEFAULTS.locationCity).trim() || DEFAULTS.locationCity,
    country: (country || DEFAULTS.locationCountry).trim() || DEFAULTS.locationCountry,
    method: Number.isFinite(Number(method)) ? Number(method) : DEFAULTS.calcMethod,
  };
}

function cacheKeyFor(location) {
  return `${location.city}|${location.country}|${location.method}`;
}

async function fetchPrayerTimesFor(location) {
  const url = `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(location.city)}&country=${encodeURIComponent(location.country)}&method=${location.method}`;

  let lastError;
  for (let attempt = 1; attempt <= FETCH_MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetchWithTimeout(url);
      if (!response.ok) {
        if (response.status >= 500 && attempt < FETCH_MAX_ATTEMPTS) {
          await sleep(attempt * 1000);
          continue;
        }
        throw new Error(`Aladhan API error: ${response.status}`);
      }
      const data = await response.json();
      const timings = data?.data?.timings;
      if (!timings || typeof timings !== "object") {
        throw new Error("Invalid prayer times response");
      }
      // Ensure required prayers exist.
      for (const name of PRAYER_NAMES) {
        if (typeof timings[name] !== "string") {
          throw new Error(`Missing prayer time: ${name}`);
        }
      }
      return timings;
    } catch (err) {
      lastError = err?.name === "AbortError"
        ? new Error("Prayer times request timed out")
        : err;
      if (attempt < FETCH_MAX_ATTEMPTS) {
        await sleep(attempt * 1000);
      }
    }
  }
  throw lastError || new Error("Failed to fetch prayer times");
}

async function getStoredLocation() {
  const stored = await chrome.storage.local.get([
    "locationCity",
    "locationCountry",
    "calcMethod",
  ]);
  return normalizeLocation(stored.locationCity, stored.locationCountry, stored.calcMethod);
}

async function getTodaysTimings() {
  const today = new Date().toDateString();
  const location = await getStoredLocation();
  const key = cacheKeyFor(location);
  const stored = await chrome.storage.local.get(["timings", "timingsDate", "timingsCacheKey"]);

  if (stored.timings && stored.timingsDate === today && stored.timingsCacheKey === key) {
    return { timings: stored.timings, stale: false, location };
  }

  try {
    const timings = await fetchPrayerTimesFor(location);
    await chrome.storage.local.set({
      timings,
      timingsDate: today,
      timingsCacheKey: key,
    });
    return { timings, stale: false, location };
  } catch (err) {
    // Fall back only when cached timings belong to the same location/method.
    if (stored.timings && stored.timingsCacheKey === key) {
      console.warn("Using stale cached timings due to fetch failure:", err);
      return { timings: stored.timings, stale: true, location };
    }
    throw err;
  }
}

async function getAcknowledgedPrayers() {
  const today = new Date().toDateString();
  const { acknowledged } = await chrome.storage.local.get("acknowledged");
  return acknowledged && acknowledged.date === today ? acknowledged.prayers : [];
}

async function acknowledgePrayer() {
  const today = new Date().toDateString();
  const { currentPrayer } = await chrome.storage.local.get("currentPrayer");
  if (!currentPrayer) return;

  const prayers = await getAcknowledgedPrayers();
  if (!prayers.includes(currentPrayer)) prayers.push(currentPrayer);
  await chrome.storage.local.set({ acknowledged: { date: today, prayers } });
}

async function getNotifiedPrayers() {
  const today = new Date().toDateString();
  const { notified } = await chrome.storage.local.get("notified");
  return notified && notified.date === today ? notified.prayers : [];
}

async function markPrayerNotified(prayerName) {
  const today = new Date().toDateString();
  const prayers = await getNotifiedPrayers();
  if (!prayers.includes(prayerName)) prayers.push(prayerName);
  await chrome.storage.local.set({ notified: { date: today, prayers } });
}

async function getBlockedSites() {
  const { blockedSites } = await chrome.storage.local.get("blockedSites");
  if (Array.isArray(blockedSites) && blockedSites.length > 0) {
    return normalizeBlockedSites(blockedSites);
  }
  return [...DEFAULTS.blockedSites];
}

function normalizeBlockedSites(sites) {
  const cleaned = [];
  const seen = new Set();
  for (const raw of sites) {
    if (typeof raw !== "string") continue;
    let domain = raw.trim().toLowerCase();
    if (!domain) continue;
    domain = domain.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^\*\./, "");
    if (!domain || !domain.includes(".")) continue;
    if (seen.has(domain)) continue;
    seen.add(domain);
    cleaned.push(domain);
  }
  return cleaned.length > 0 ? cleaned : [...DEFAULTS.blockedSites];
}

function buildBlockRules(sites) {
  const blockedUrl = chrome.runtime.getURL("blocked.html");
  return sites.map((site, i) => ({
    id: 1000 + i,
    priority: 1,
    action: {
      type: "redirect",
      redirect: { extensionPath: "/blocked.html" },
    },
    condition: {
      // requestDomains matches the domain and its subdomains exactly.
      requestDomains: [site],
      resourceTypes: ["main_frame"],
    },
  }));
}

async function redirectOpenTabs(sites) {
  if (!sites || sites.length === 0) return;
  const tabs = await chrome.tabs.query({
    url: sites.map((site) => `*://*.${site}/*`),
  });
  const blockedUrl = chrome.runtime.getURL("blocked.html");
  await Promise.all(
    tabs
      .filter((tab) => typeof tab.id === "number" && tab.url !== blockedUrl)
      .map((tab) => chrome.tabs.update(tab.id, { url: blockedUrl }).catch(() => {}))
  );
}

async function enableBlocking({ redirectTabs = true } = {}) {
  const sites = await getBlockedSites();
  const desired = buildBlockRules(sites);
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const existingIds = existing.map((r) => r.id).sort((a, b) => a - b);
  const desiredIds = desired.map((r) => r.id);
  const same =
    existingIds.length === desiredIds.length &&
    existingIds.every((id, i) => id === desiredIds[i]) &&
    existing.every((r) => {
      const d = desired.find((x) => x.id === r.id);
      return d && JSON.stringify(r.condition.requestDomains) === JSON.stringify(d.condition.requestDomains);
    });

  if (!same) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existingIds,
      addRules: desired,
    });
  }
  if (redirectTabs) {
    await redirectOpenTabs(sites);
  }
  await chrome.storage.local.set({ blockingActive: true, managedRuleIds: desiredIds });
}

async function disableBlocking() {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);
  if (removeRuleIds.length > 0) {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules: [] });
  }
  const { blockingActive } = await chrome.storage.local.get("blockingActive");
  if (blockingActive !== false || removeRuleIds.length > 0) {
    await chrome.storage.local.set({ blockingActive: false, managedRuleIds: [] });
  }
}

async function syncBlocking({ forceRedirect = false } = {}) {
  const { isAdhanTime, blockingEnabled, blockingActive } = await chrome.storage.local.get([
    "isAdhanTime",
    "blockingEnabled",
    "blockingActive",
  ]);

  const shouldBlock = Boolean(isAdhanTime) && blockingEnabled !== false;
  if (shouldBlock) {
    // Redirect tabs when we transition into blocking, or when explicitly requested.
    await enableBlocking({ redirectTabs: forceRedirect || !blockingActive });
  } else {
    await disableBlocking();
  }
  await updateBadge();
}

async function updateBadge() {
  const { isAdhanTime, blockingEnabled, nextPrayer, nextPrayerTime, currentPrayer } =
    await chrome.storage.local.get([
      "isAdhanTime",
      "blockingEnabled",
      "nextPrayer",
      "nextPrayerTime",
      "currentPrayer",
    ]);

  if (blockingEnabled === false) {
    await chrome.action.setBadgeText({ text: "OFF" });
    await chrome.action.setBadgeBackgroundColor({ color: "#6b7280" });
    await chrome.action.setTitle({ title: "DID U PRAY? - Blocking off" });
    return;
  }

  if (isAdhanTime) {
    await chrome.action.setBadgeText({ text: "PRAY" });
    await chrome.action.setBadgeBackgroundColor({ color: "#b45309" });
    await chrome.action.setTitle({ title: `DID U PRAY? - Time for ${currentPrayer || "prayer"}` });
    return;
  }

  // Show a compact countdown hint when available.
  const text = nextPrayerTime ? formatBadgeCountdown(nextPrayerTime) : "";
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: "#166534" });
  const title = nextPrayer && nextPrayerTime
    ? `DID U PRAY? - Next: ${nextPrayer} at ${nextPrayerTime}`
    : "DID U PRAY?";
  await chrome.action.setTitle({ title });
}

function formatBadgeCountdown(nextPrayerTime) {
  const [hour, minute] = nextPrayerTime.split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "";
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);
  if (target <= now) target.setDate(target.getDate() + 1);
  const diffMinutes = Math.max(0, Math.floor((target - now) / 60000));
  const hrs = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  if (hrs > 0) return `${hrs}h`;
  if (mins > 0) return `${mins}m`;
  return "<1m";
}

async function maybeNotifyPrayer(prayer) {
  const { notificationsEnabled } = await chrome.storage.local.get("notificationsEnabled");
  if (notificationsEnabled === false) return;

  const notified = await getNotifiedPrayers();
  if (notified.includes(prayer.name)) return;

  try {
    await chrome.notifications.create(`prayer-${prayer.name}-${new Date().toDateString()}`, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icon128.png"),
      title: `Time for ${prayer.name}`,
      message: `It's ${prayer.name} (${prayer.time}). Take a moment to pray.`,
      priority: 2,
    });
  } catch (err) {
    // Notifications may fail if icon missing or permission unavailable; don't break flow.
    console.warn("Notification failed:", err);
  }
  await markPrayerNotified(prayer.name);
}

async function setAdhanState({ prayer, stale }) {
  await chrome.storage.local.set({
    isAdhanTime: true,
    currentPrayer: prayer.name,
    currentPrayerTime: prayer.time,
    nextPrayer: null,
    nextPrayerTime: null,
    lastError: null,
    timingsStale: Boolean(stale),
  });
}

async function setWaitingState({ nextPrayer, stale }) {
  await chrome.storage.local.set({
    isAdhanTime: false,
    currentPrayer: null,
    currentPrayerTime: null,
    nextPrayer: nextPrayer.name,
    nextPrayerTime: nextPrayer.time,
    lastError: null,
    timingsStale: Boolean(stale),
  });
}

let checkQueue = Promise.resolve();
function checkPrayerTime() {
  const run = checkQueue.then(() => checkPrayerTimeImpl(), () => checkPrayerTimeImpl());
  checkQueue = run.then(() => undefined, () => undefined);
  return run;
}

async function checkPrayerTimeImpl() {
  try {
    const { timings, stale } = await getTodaysTimings();
    const currentPrayer = getCurrentPrayer(timings);
    const acknowledged = await getAcknowledgedPrayers();

    if (currentPrayer && !acknowledged.includes(currentPrayer.name)) {
      const previous = await chrome.storage.local.get(["isAdhanTime", "currentPrayer"]);
      const isTransition = !(previous.isAdhanTime && previous.currentPrayer === currentPrayer.name);
      await setAdhanState({ prayer: currentPrayer, stale });
      if (isTransition) {
        await maybeNotifyPrayer(currentPrayer);
      }
    } else {
      const nextPrayer = getNextPrayer(timings);
      await setWaitingState({ nextPrayer, stale });
    }

    await syncBlocking();
    return { ok: true };
  } catch (err) {
    console.error("checkPrayerTime failed:", err);
    await chrome.storage.local.set({
      lastError: err.message || String(err),
      timingsStale: false,
    });
    await updateBadge();
    return { ok: false, error: err.message || String(err) };
  }
}

async function migrateSettings() {
  const stored = await chrome.storage.local.get([
    "blockingEnabled",
    "notificationsEnabled",
    "blockedSites",
    "locationCity",
    "locationCountry",
    "calcMethod",
  ]);

  const updates = {};

  // Migration: older versions used notificationsEnabled as the blocking toggle.
  if (stored.blockingEnabled === undefined) {
    if (stored.notificationsEnabled !== undefined) {
      updates.blockingEnabled = Boolean(stored.notificationsEnabled);
      updates.notificationsEnabled = true; // new feature defaults on
    } else {
      updates.blockingEnabled = DEFAULTS.blockingEnabled;
      updates.notificationsEnabled = DEFAULTS.notificationsEnabled;
    }
  } else if (stored.notificationsEnabled === undefined) {
    updates.notificationsEnabled = DEFAULTS.notificationsEnabled;
  }

  if (!Array.isArray(stored.blockedSites) || stored.blockedSites.length === 0) {
    updates.blockedSites = [...DEFAULTS.blockedSites];
  } else {
    updates.blockedSites = normalizeBlockedSites(stored.blockedSites);
  }

  const location = normalizeLocation(stored.locationCity, stored.locationCountry, stored.calcMethod);
  updates.locationCity = location.city;
  updates.locationCountry = location.country;
  updates.calcMethod = location.method;

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await migrateSettings();
  await checkPrayerTime(); // run immediately, don't wait for the first alarm tick
  chrome.alarms.create("checkPrayerTime", { periodInMinutes: 1 });
});

chrome.runtime.onStartup.addListener(async () => {
  await migrateSettings();
  await checkPrayerTime();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "checkPrayerTime") {
    checkPrayerTime();
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  // isAdhanTime changes are already synced by checkPrayerTime.
  if (changes.blockingEnabled || changes.blockedSites) {
    syncBlocking({ forceRedirect: Boolean(changes.blockedSites) });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "updateSettings") {
    (async () => {
      const oldLocation = await getStoredLocation();
      const newLocation = normalizeLocation(msg.city, msg.country, msg.method);
      const newBlockedSites = Array.isArray(msg.blockedSites)
        ? normalizeBlockedSites(msg.blockedSites)
        : await getBlockedSites();

      try {
        // Validate by fetching new timings BEFORE committing location changes.
        const timings = await fetchPrayerTimesFor(newLocation);
        const today = new Date().toDateString();
        const key = cacheKeyFor(newLocation);
        await chrome.storage.local.set({
          locationCity: newLocation.city,
          locationCountry: newLocation.country,
          calcMethod: newLocation.method,
          blockedSites: newBlockedSites,
          timings,
          timingsDate: today,
          timingsCacheKey: key,
          lastError: null,
          timingsStale: false,
        });
        const result = await checkPrayerTime();
        sendResponse({ success: true, ok: result.ok });
      } catch (err) {
        // Do not overwrite existing location/timings on failure.
        console.error("updateSettings failed:", err);
        // Still persist blocked sites if they were changed? No - keep atomic for simplicity.
        sendResponse({
          success: false,
          error: err?.message || String(err),
          location: oldLocation,
        });
      }
    })();
    return true;
  }

  if (msg?.type === "acknowledgePrayer") {
    (async () => {
      try {
        await acknowledgePrayer();
        const result = await checkPrayerTime();
        sendResponse({ success: result.ok });
      } catch (err) {
        sendResponse({ success: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === "retry") {
    (async () => {
      const result = await checkPrayerTime();
      sendResponse({ success: result.ok, error: result.error || null });
    })();
    return true;
  }

  if (msg?.type === "setBlockingEnabled") {
    (async () => {
      await chrome.storage.local.set({ blockingEnabled: Boolean(msg.enabled) });
      await syncBlocking();
      sendResponse({ success: true });
    })();
    return true;
  }

  if (msg?.type === "setNotificationsEnabled") {
    (async () => {
      await chrome.storage.local.set({ notificationsEnabled: Boolean(msg.enabled) });
      sendResponse({ success: true });
    })();
    return true;
  }
});
