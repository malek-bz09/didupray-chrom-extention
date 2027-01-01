const waitingScreen = document.getElementById("waiting-screen");
const adhanScreen = document.getElementById("adhan-screen");

function showWaitingScreen() {
  waitingScreen.classList.remove("hidden");
  adhanScreen.classList.add("hidden");
}

function showAdhanScreen() {
  adhanScreen.classList.remove("hidden");
  waitingScreen.classList.add("hidden");
}

function showError(message) {
  showWaitingScreen();
  document.getElementById("next-prayer-name").textContent = "—";
  document.getElementById("next-prayer-time").textContent = message;
  document.getElementById("countdown").textContent = "";
  document.getElementById("status-note").textContent = "Check your connection or location settings, then retry.";
  document.getElementById("retry-btn").classList.remove("hidden");
}

function formatCountdown(nextPrayerTime) {
  const [hour, minute] = nextPrayerTime.split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "";

  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);

  if (target <= now) {
    target.setDate(target.getDate() + 1);
  }

  const diffMs = Math.max(0, target - now);
  const diffMinutes = Math.floor(diffMs / 60000);
  const hrs = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;

  if (hrs > 0) return `in ${hrs}h ${mins}m`;
  if (mins > 0) return `in ${mins}m`;
  return "in less than 1m";
}

let countdownTimer = null;

function startCountdown(nextPrayerTime, isStale) {
  if (countdownTimer) clearInterval(countdownTimer);

  const update = () => {
    let text = formatCountdown(nextPrayerTime);
    if (isStale) {
      text += " (using last known times)";
    }
    document.getElementById("countdown").textContent = text;
  };

  update();
  countdownTimer = setInterval(update, 15000);
}

function stopCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function updateBlockingButton(enabled) {
  const btn = document.getElementById("blocking-btn");
  btn.textContent = enabled ? "Blocking: ON" : "Blocking: OFF";
  btn.classList.toggle("active", enabled);
  btn.classList.toggle("inactive", !enabled);
}

function sendMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ success: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { success: false, error: "No response" });
    });
  });
}

async function render() {
  const state = await chrome.storage.local.get([
    "isAdhanTime",
    "currentPrayer",
    "currentPrayerTime",
    "nextPrayer",
    "nextPrayerTime",
    "lastError",
    "timingsStale",
    "blockingEnabled",
    "notificationsEnabled",
    "locationCity",
    "locationCountry",
    "calcMethod",
  ]);

  const blockingEnabled = state.blockingEnabled !== false;
  updateBlockingButton(blockingEnabled);

  const city = state.locationCity || DEFAULTS.locationCity;
  const country = state.locationCountry || DEFAULTS.locationCountry;
  const method = state.calcMethod ?? DEFAULTS.calcMethod;
  document.getElementById("location-display").textContent = `${city}, ${country} (method ${method})`;

  const hasPrayerData = Boolean(state.nextPrayerTime || state.currentPrayerTime);
  if (state.lastError && !hasPrayerData) {
    stopCountdown();
    showError("Couldn't load prayer times");
    return;
  }

  document.getElementById("retry-btn").classList.toggle("hidden", !state.lastError);
  document.getElementById("status-note").textContent = state.lastError
    ? "Couldn't refresh prayer times. Showing the last known schedule."
    : "";

  if (state.isAdhanTime) {
    stopCountdown();
    showAdhanScreen();
    document.getElementById("current-prayer").textContent = state.currentPrayer || "—";
    document.getElementById("current-prayer-time").textContent = state.currentPrayerTime || "";
    document.getElementById("adhan-note").textContent = blockingEnabled
      ? "Distracting sites are blocked until you confirm you prayed."
      : "Blocking is off. Turn it on if you want sites blocked during prayer time.";
  } else {
    showWaitingScreen();
    document.getElementById("next-prayer-name").textContent = state.nextPrayer || "—";
    document.getElementById("next-prayer-time").textContent = state.nextPrayerTime || "";
    if (state.nextPrayerTime) {
      startCountdown(state.nextPrayerTime, Boolean(state.timingsStale));
    } else {
      stopCountdown();
      document.getElementById("countdown").textContent = "";
    }
  }
}

document.getElementById("blocking-btn").addEventListener("click", async () => {
  const { blockingEnabled } = await chrome.storage.local.get("blockingEnabled");
  const next = !(blockingEnabled !== false);
  await sendMessage({ type: "setBlockingEnabled", enabled: next });
});

document.getElementById("pray-btn").addEventListener("click", async () => {
  const btn = document.getElementById("pray-btn");
  btn.disabled = true;
  try {
    await sendMessage({ type: "acknowledgePrayer" });
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("retry-btn").addEventListener("click", async () => {
  const btn = document.getElementById("retry-btn");
  btn.disabled = true;
  btn.textContent = "Retrying...";
  try {
    await sendMessage({ type: "retry" });
    await render();
  } finally {
    btn.disabled = false;
    btn.textContent = "Retry";
  }
});

const settingsToggle = document.getElementById("settings-toggle");
const settingsPanel = document.getElementById("settings-panel");
const settingsCity = document.getElementById("settings-city");
const settingsCountry = document.getElementById("settings-country");
const settingsMethod = document.getElementById("settings-method");
const settingsBlockedSites = document.getElementById("settings-blocked-sites");
const settingsNotifications = document.getElementById("settings-notifications");
const settingsSave = document.getElementById("settings-save");
const settingsCancel = document.getElementById("settings-cancel");
const settingsStatus = document.getElementById("settings-status");

function parseBlockedSitesInput(text) {
  return text
    .split(/\n|,/)
    .map((s) => s.trim().toLowerCase())
    .map((s) => s.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^\*\./, ""))
    .filter((s) => s && s.includes("."));
}

async function renderSettings() {
  const { locationCity, locationCountry, calcMethod, blockedSites, notificationsEnabled } =
    await chrome.storage.local.get([
      "locationCity",
      "locationCountry",
      "calcMethod",
      "blockedSites",
      "notificationsEnabled",
    ]);

  settingsCity.value = locationCity || DEFAULTS.locationCity;
  settingsCountry.value = locationCountry || DEFAULTS.locationCountry;
  settingsMethod.value = String(calcMethod ?? DEFAULTS.calcMethod);
  const sites = Array.isArray(blockedSites) && blockedSites.length > 0 ? blockedSites : DEFAULTS.blockedSites;
  settingsBlockedSites.value = sites.join("\n");
  settingsNotifications.checked = notificationsEnabled !== false;
}

settingsToggle.addEventListener("click", async () => {
  const hidden = settingsPanel.classList.contains("hidden");
  if (hidden) {
    await renderSettings();
    settingsStatus.textContent = "";
    settingsStatus.className = "status-note";
  }
  settingsPanel.classList.toggle("hidden");
});

settingsCancel.addEventListener("click", () => {
  settingsPanel.classList.add("hidden");
});

settingsSave.addEventListener("click", async () => {
  const city = settingsCity.value.trim();
  const country = settingsCountry.value.trim();
  const method = Number(settingsMethod.value);
  const blockedSites = parseBlockedSitesInput(settingsBlockedSites.value);

  if (!city || !country) {
    settingsStatus.textContent = "City and country are required.";
    settingsStatus.className = "status-note error";
    return;
  }
  if (blockedSites.length === 0) {
    settingsStatus.textContent = "Add at least one blocked site domain.";
    settingsStatus.className = "status-note error";
    return;
  }

  settingsSave.disabled = true;
  settingsStatus.textContent = "Saving...";
  settingsStatus.className = "status-note pending";

  // Save notification toggle locally (doesn't require refetch).
  await sendMessage({ type: "setNotificationsEnabled", enabled: settingsNotifications.checked });

  const res = await sendMessage({
    type: "updateSettings",
    city,
    country,
    method,
    blockedSites,
  });

  settingsSave.disabled = false;
  if (res && res.success) {
    settingsStatus.textContent = "Saved.";
    settingsStatus.className = "status-note success";
    await render();
    setTimeout(() => settingsPanel.classList.add("hidden"), 700);
  } else {
    settingsStatus.textContent = res?.error
      ? `Could not update: ${res.error}`
      : "Could not update settings.";
    settingsStatus.className = "status-note error";
  }
});

const PRAYER_STORAGE_KEYS = new Set([
  "isAdhanTime",
  "currentPrayer",
  "currentPrayerTime",
  "nextPrayer",
  "nextPrayerTime",
  "lastError",
  "timingsStale",
  "blockingEnabled",
  "notificationsEnabled",
  "blockedSites",
  "locationCity",
  "locationCountry",
  "calcMethod",
]);

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local") {
    for (const key of Object.keys(changes)) {
      if (PRAYER_STORAGE_KEYS.has(key)) {
        render();
        return;
      }
    }
  }
});

render();
