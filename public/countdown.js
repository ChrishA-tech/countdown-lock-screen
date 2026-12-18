// Pure countdown logic. No DOM, no storage, no network - the only input is
// timestamps from the device clock. Imported by the browser app and by the
// Node test suite, so both run exactly the same maths.

export const MAX_LABEL_LENGTH = 80;
export const DEFAULT_LABEL = "Countdown";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR; // A countdown "day" is a 24-hour block of real time.

export function pad2(value) {
  return String(value).padStart(2, "0");
}

export function cleanLabel(value) {
  if (typeof value !== "string") return DEFAULT_LABEL;
  // Strip control characters, collapse whitespace, cap the length. The UI
  // also renders labels with textContent only, never as HTML.
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.slice(0, MAX_LABEL_LENGTH) || DEFAULT_LABEL;
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year, month) {
  // month is 1-12
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function validDateParts(year, month, day, hour, minute, second) {
  if (year < 1970 || year > 9999) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  return true;
}

// Parse a <input type="datetime-local"> value ("YYYY-MM-DDTHH:mm" or with
// ":ss") as wall-clock time in the device timezone. Returns
// { ok: true, targetMs } or { ok: false, error }.
// Strict on purpose: Date.parse silently rolls 30 February into March and
// shifts times that fall in a daylight-saving gap, so both are rejected.
export function parseLocalInput(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, error: "Pick a date and time first." };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) {
    return { ok: false, error: "That date and time could not be read. Use the date picker." };
  }
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part ?? 0));
  if (!validDateParts(year, month, day, hour, minute, second)) {
    return { ok: false, error: "That is not a real calendar date and time." };
  }
  const date = new Date(year, month - 1, day, hour, minute, second, 0);
  // A wall-clock time inside a spring-forward DST gap does not exist; the
  // Date constructor quietly moves it. Detect the move and say so.
  if (
    date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day ||
    date.getHours() !== hour || date.getMinutes() !== minute || date.getSeconds() !== second
  ) {
    return {
      ok: false,
      error: "That time does not exist in your timezone (the clocks jump over it). Pick a time an hour earlier or later.",
    };
  }
  return { ok: true, targetMs: date.getTime() };
}

// Parse an absolute ISO instant from a share link, e.g. 2027-01-01T00:00:00.000Z
// or with an offset. The instant is absolute, so every recipient counts down
// to the same moment whatever their timezone.
export function parseIsoInstant(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, error: "Missing target time." };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})$/.exec(value.trim());
  if (!match) {
    return { ok: false, error: "The shared target time is not a valid ISO timestamp." };
  }
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map((part) => Number(part ?? 0));
  if (!validDateParts(year, month, day, hour, minute, second)) {
    return { ok: false, error: "The shared target is not a real calendar date and time." };
  }
  const targetMs = Date.parse(value.trim());
  if (!Number.isFinite(targetMs)) {
    return { ok: false, error: "The shared target time could not be read." };
  }
  return { ok: true, targetMs };
}

// Break the gap between now and the target into whole units. This is real
// elapsed time, not calendar arithmetic: across a spring-forward transition
// "tomorrow at noon" is 23 hours away, and that is what is shown.
export function diffParts(nowMs, targetMs) {
  const totalMs = targetMs - nowMs;
  const completed = totalMs <= 0;
  const magnitude = Math.abs(totalMs);
  return {
    completed,
    totalMs,
    days: Math.floor(magnitude / DAY),
    hours: Math.floor((magnitude % DAY) / HOUR),
    minutes: Math.floor((magnitude % HOUR) / MINUTE),
    seconds: Math.floor((magnitude % MINUTE) / SECOND),
  };
}

export function isPast(nowMs, targetMs) {
  return targetMs <= nowMs;
}

// Share links: ?t=<ISO instant>&label=<text>
export function buildShareParams(targetMs, label) {
  const params = new URLSearchParams();
  params.set("t", new Date(targetMs).toISOString());
  params.set("label", cleanLabel(label));
  return params.toString();
}

// Returns { ok: true, targetMs, label } when a usable t parameter is
// present, { ok: false, error } when t is present but invalid, and
// { ok: false, error: null } when there is no t parameter at all (a plain
// visit, not an error).
export function parseShareParams(search) {
  let params;
  try {
    params = new URLSearchParams(typeof search === "string" ? search : "");
  } catch {
    return { ok: false, error: "The link parameters could not be read." };
  }
  const raw = params.get("t");
  if (raw === null) return { ok: false, error: null };
  const parsed = parseIsoInstant(raw);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return { ok: true, targetMs: parsed.targetMs, label: cleanLabel(params.get("label") ?? "") };
}

// localStorage payload: {"targetMs": number, "label": string}.
// Anything else - corrupt JSON, wrong shape, non-finite number - is reported
// so the caller can discard it and fall back instead of crashing.
export function parseStored(raw) {
  if (raw === null || raw === undefined || raw === "") {
    return { ok: false, error: null };
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Saved countdown was corrupted and has been cleared." };
  }
  if (!data || typeof data !== "object" || !Number.isFinite(data.targetMs)) {
    return { ok: false, error: "Saved countdown was corrupted and has been cleared." };
  }
  return { ok: true, targetMs: data.targetMs, label: cleanLabel(data.label) };
}

export function serializeStored(targetMs, label) {
  return JSON.stringify({ targetMs, label: cleanLabel(label) });
}

// Presets are computed from the supplied "now" in local wall-clock time, so
// "Tomorrow 09:00" means 09:00 where the device is, DST included.
export function presetTargets(now) {
  const base = now instanceof Date ? now : new Date(now);
  const nextYear = new Date(base.getFullYear() + 1, 0, 1, 0, 0, 0, 0);
  const tomorrowNine = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 9, 0, 0, 0);
  return [
    { id: "new-year", label: "New Year", targetMs: nextYear.getTime() },
    { id: "tomorrow-nine", label: "Tomorrow 09:00", targetMs: tomorrowNine.getTime() },
    { id: "one-hour", label: "In 1 hour", targetMs: base.getTime() + HOUR },
    { id: "one-week", label: "In 7 days", targetMs: base.getTime() + 7 * DAY },
  ];
}

// Value for a datetime-local input, in local wall-clock time.
export function toLocalInputValue(targetMs) {
  const date = new Date(targetMs);
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  );
}
