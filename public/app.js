import {
  buildShareParams,
  cleanLabel,
  diffParts,
  isPast,
  pad2,
  parseLocalInput,
  parseShareParams,
  parseStored,
  presetTargets,
  serializeStored,
  toLocalInputValue,
} from "./countdown.js";

const STORAGE_KEY = "countdown-lock-screen:v1";
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const el = (id) => document.getElementById(id);
const els = {
  today: el("todayLine"), tz: el("tzLine"), clock: el("clock"), clockSeconds: el("clockSeconds"),
  clockSr: el("clockSr"), label: el("countdownLabel"), targetLine: el("targetLine"),
  remainingSr: el("remainingSr"), completed: el("completedBanner"),
  completedTitle: el("completedTitle"), completedDetail: el("completedDetail"),
  message: el("message"), hint: el("featureHint"), panel: el("panel"),
  form: el("countdownForm"), labelInput: el("labelInput"), targetInput: el("targetInput"),
  formError: el("formError"), presets: el("presets"), shareInput: el("shareInput"),
  fullscreenBtn: el("fullscreenBtn"), wakeBtn: el("wakeBtn"),
  shareBtn: el("shareBtn"), editBtn: el("editBtn"),
};
const units = ["days", "hours", "minutes", "seconds"].map((name) => ({
  name, card: el(`card-${name}`), value: el(`value-${name}`), shown: null,
}));

let state = { targetMs: null, label: "Countdown" };
let wakeLock = null;
let wakeWanted = false;
let lastSrMinute = null;

function showMessage(text) {
  els.message.textContent = text ?? "";
  els.message.hidden = !text;
}
function showHint(text) {
  els.hint.textContent = text ?? "";
}
function showFormError(text) {
  els.formError.textContent = text ?? "";
  els.formError.hidden = !text;
}

// --- Persistence -----------------------------------------------------------
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, serializeStored(state.targetMs, state.label));
  } catch {
    // Private mode or a full quota: the countdown still runs for this visit.
    showHint("This browser would not save the countdown, so it will not survive a reload. The share link still works.");
  }
}
function loadStored() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return { ok: false, error: null };
  }
  const parsed = parseStored(raw);
  if (!parsed.ok && parsed.error) {
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* already unusable */ }
  }
  return parsed;
}

// --- Applying a countdown ----------------------------------------------------
function apply(targetMs, label, { persist = true, updateUrl = true } = {}) {
  state = { targetMs, label: cleanLabel(label) };
  els.label.textContent = state.label;
  document.title = `${state.label} - Countdown Lock Screen`;
  els.labelInput.value = state.label;
  els.targetInput.value = toLocalInputValue(targetMs);
  const when = new Intl.DateTimeFormat(undefined, {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }).format(new Date(targetMs));
  els.targetLine.textContent = `Until ${when} (${timezoneName()})`;
  const shareUrl = `${location.origin}${location.pathname}?${buildShareParams(targetMs, state.label)}`;
  els.shareInput.value = shareUrl;
  if (updateUrl) {
    try {
      history.replaceState(null, "", `?${buildShareParams(targetMs, state.label)}`);
    } catch { /* file:// and some embedded webviews refuse; the link still copies */ }
  }
  if (persist) save();
  lastSrMinute = null;
  tick();
}

function timezoneName() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
  } catch {
    return "local time";
  }
}

// --- Rendering ---------------------------------------------------------------
function setUnit(unit, text) {
  if (unit.shown === text) return;
  const first = unit.shown === null;
  unit.shown = text;
  unit.value.textContent = text;
  if (!first && !reducedMotion.matches) {
    unit.card.classList.remove("flip");
    // Restart the CSS animation even if it ran a second ago.
    void unit.card.offsetWidth;
    unit.card.classList.add("flip");
  }
}

function tick() {
  const now = new Date();
  const nowMs = now.getTime();
  els.clock.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  els.clockSeconds.textContent = pad2(now.getSeconds());
  els.today.textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "long", day: "numeric", month: "long",
  }).format(now);
  els.tz.textContent = timezoneName();

  if (state.targetMs === null) return;
  const parts = diffParts(nowMs, state.targetMs);
  setUnit(units[0], String(parts.days));
  setUnit(units[1], pad2(parts.hours));
  setUnit(units[2], pad2(parts.minutes));
  setUnit(units[3], pad2(parts.seconds));

  els.completed.hidden = !parts.completed;
  if (parts.completed) {
    els.completedTitle.textContent = `${state.label} - it is time.`;
    els.completedDetail.textContent =
      `Reached ${parts.days}d ${pad2(parts.hours)}h ${pad2(parts.minutes)}m ${pad2(parts.seconds)}s ago. ` +
      "Edit the countdown to set the next one.";
  }

  // Screen readers get one calm update a minute, not a per-second stream.
  const minuteKey = `${parts.completed}-${parts.days}-${parts.hours}-${parts.minutes}`;
  if (minuteKey !== lastSrMinute) {
    lastSrMinute = minuteKey;
    els.clockSr.textContent = `Current time ${pad2(now.getHours())}:${pad2(now.getMinutes())}.`;
    els.remainingSr.textContent = parts.completed
      ? `${state.label} has been reached.`
      : `${parts.days} days, ${parts.hours} hours and ${parts.minutes} minutes remaining until ${state.label}.`;
  }
}

// Align ticks to the wall-clock second so the display does not drift, and
// recompute from Date.now() every time - a throttled background tab simply
// catches up on its next tick instead of accumulating error.
function schedule() {
  tick();
  setTimeout(schedule, 1000 - (Date.now() % 1000) + 5);
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    tick();
    if (wakeWanted && !wakeLock) requestWakeLock();
  }
});

// --- Form and presets ----------------------------------------------------------
els.form.addEventListener("submit", (event) => {
  event.preventDefault();
  const parsed = parseLocalInput(els.targetInput.value);
  if (!parsed.ok) {
    showFormError(parsed.error);
    els.targetInput.focus();
    return;
  }
  if (isPast(Date.now(), parsed.targetMs)) {
    showFormError("That time has already passed. Pick a future date and time, or open a shared link to see a completed countdown.");
    els.targetInput.focus();
    return;
  }
  showFormError(null);
  showMessage(null);
  apply(parsed.targetMs, els.labelInput.value);
  showHint("Countdown set and saved on this device.");
});

function renderPresets() {
  els.presets.replaceChildren();
  for (const preset of presetTargets(new Date())) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "preset";
    button.textContent = preset.label;
    button.addEventListener("click", () => {
      showFormError(null);
      showMessage(null);
      // A preset keeps a label the user typed, otherwise uses its own name.
      const typed = els.labelInput.value.trim();
      apply(preset.targetMs, typed && typed !== state.label ? typed : preset.label);
      showHint(`${preset.label} countdown set.`);
    });
    els.presets.append(button);
  }
}

// --- Panel, fullscreen, wake lock, share --------------------------------------
els.editBtn.addEventListener("click", () => {
  const open = els.panel.hidden;
  els.panel.hidden = !open;
  els.editBtn.setAttribute("aria-expanded", String(open));
  if (open) {
    renderPresets();
    els.labelInput.focus();
  }
});

els.fullscreenBtn.addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else if (document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    } else {
      showHint("Fullscreen is not available in this browser. Add the page to your home screen for a full-screen app instead.");
    }
  } catch {
    showHint("The browser refused fullscreen. It usually needs a direct tap and may be blocked inside an embedded frame.");
  }
});
document.addEventListener("fullscreenchange", () => {
  els.fullscreenBtn.textContent = document.fullscreenElement ? "Exit fullscreen" : "Fullscreen";
});

async function requestWakeLock() {
  if (!("wakeLock" in navigator)) {
    showHint("Keep-screen-awake (Wake Lock) is not supported in this browser, so the screen may sleep as usual. Fullscreen still works.");
    wakeWanted = false;
    els.wakeBtn.setAttribute("aria-pressed", "false");
    return;
  }
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    els.wakeBtn.setAttribute("aria-pressed", "true");
    showHint("Screen will stay awake while this page is visible.");
    wakeLock.addEventListener("release", () => {
      wakeLock = null;
      if (!wakeWanted) els.wakeBtn.setAttribute("aria-pressed", "false");
    });
  } catch {
    // Denied: low battery saver, permissions policy, or no user gesture.
    wakeLock = null;
    wakeWanted = false;
    els.wakeBtn.setAttribute("aria-pressed", "false");
    showHint("The browser denied the keep-awake request (battery saver and permission settings can cause this). The countdown itself is unaffected.");
  }
}
els.wakeBtn.addEventListener("click", async () => {
  if (wakeWanted) {
    wakeWanted = false;
    els.wakeBtn.setAttribute("aria-pressed", "false");
    try { await wakeLock?.release(); } catch { /* already released */ }
    wakeLock = null;
    showHint("Keep-screen-awake is off.");
  } else {
    wakeWanted = true;
    await requestWakeLock();
  }
});

els.shareBtn.addEventListener("click", async () => {
  const url = els.shareInput.value;
  try {
    if (navigator.share) {
      await navigator.share({ title: state.label, text: `Countdown: ${state.label}`, url });
      return;
    }
    throw new Error("no web share");
  } catch (error) {
    if (error?.name === "AbortError") return; // user closed the share sheet
  }
  try {
    await navigator.clipboard.writeText(url);
    showHint("Share link copied. Anyone opening it counts down to the same moment.");
  } catch {
    els.panel.hidden = false;
    els.editBtn.setAttribute("aria-expanded", "true");
    els.shareInput.focus();
    els.shareInput.select();
    showHint("Copying was blocked, so the share link is selected in the panel for you to copy manually.");
  }
});

// --- Start: share link wins, then saved countdown, then next New Year ----------
function start() {
  const fromUrl = parseShareParams(location.search);
  if (fromUrl.ok) {
    apply(fromUrl.targetMs, fromUrl.label);
    if (isPast(Date.now(), fromUrl.targetMs)) {
      showHint("This shared countdown has already finished - showing the completed state.");
    }
  } else {
    const stored = loadStored();
    if (stored.ok) {
      apply(stored.targetMs, stored.label, { updateUrl: true });
    } else {
      const [newYear] = presetTargets(new Date());
      apply(newYear.targetMs, newYear.label);
    }
    // Surface a broken link or corrupt save after the fallback is on screen,
    // so the page is never blank or stuck.
    if (fromUrl.error) {
      showMessage(`${fromUrl.error} Showing your saved countdown instead.`);
    } else if (stored.error) {
      showMessage(stored.error);
    }
  }
  schedule();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {
      // Offline support is a bonus; the page works without it.
    });
  }
}

start();
