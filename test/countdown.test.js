import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildShareParams,
  cleanLabel,
  diffParts,
  isPast,
  pad2,
  parseIsoInstant,
  parseLocalInput,
  parseShareParams,
  parseStored,
  presetTargets,
  serializeStored,
  toLocalInputValue,
} from "../public/countdown.js";

// Tiny hand-checked fixtures only - there is no external data source in
// this project, the device clock is the input.

test("diffParts breaks a gap into days, hours, minutes, seconds", () => {
  const now = Date.parse("2026-12-18T00:00:00Z");
  const target = now + ((2 * 24 + 3) * 3600 + 4 * 60 + 5) * 1000;
  assert.deepEqual(diffParts(now, target), {
    completed: false, totalMs: target - now, days: 2, hours: 3, minutes: 4, seconds: 5,
  });
});

test("diffParts at exactly zero and after the target is completed", () => {
  const target = Date.parse("2027-01-01T00:00:00Z");
  assert.equal(diffParts(target, target).completed, true);
  const after = diffParts(target + 90_000, target);
  assert.equal(after.completed, true);
  assert.deepEqual([after.days, after.hours, after.minutes, after.seconds], [0, 0, 1, 30]);
  assert.equal(isPast(target, target), true);
  assert.equal(isPast(target - 1, target), false);
});

test("sub-second remainder floors, never rounds up", () => {
  const now = 1_000_000;
  assert.equal(diffParts(now, now + 1999).seconds, 1);
  assert.equal(diffParts(now, now + 999).seconds, 0);
});

test("DST spring forward: noon to noon is 23 real hours (Europe/London)", () => {
  // Clocks jump 01:00 -> 02:00 on 29 March 2026 in the UK.
  const now = Date.parse("2026-03-28T12:00:00+00:00");
  const target = Date.parse("2026-03-29T12:00:00+01:00");
  const parts = diffParts(now, target);
  assert.deepEqual([parts.days, parts.hours], [0, 23]);
});

test("DST autumn fallback: noon to noon is 25 real hours (Europe/London)", () => {
  // Clocks fall back 02:00 -> 01:00 on 25 October 2026 in the UK.
  const now = Date.parse("2026-10-24T12:00:00+01:00");
  const target = Date.parse("2026-10-25T12:00:00+00:00");
  const parts = diffParts(now, target);
  assert.deepEqual([parts.days, parts.hours], [1, 1]);
});

test("leap day counts in a leap year and does not exist otherwise", () => {
  const leap = diffParts(Date.parse("2028-02-28T00:00:00Z"), Date.parse("2028-03-01T00:00:00Z"));
  assert.equal(leap.days, 2); // 29 February 2028 is in between
  const plain = diffParts(Date.parse("2026-02-28T00:00:00Z"), Date.parse("2026-03-01T00:00:00Z"));
  assert.equal(plain.days, 1);
  assert.equal(parseLocalInput("2028-02-29T09:00").ok, true);
  assert.equal(parseLocalInput("2026-02-29T09:00").ok, false);
  assert.equal(parseLocalInput("2100-02-29T09:00").ok, false); // century, not divisible by 400
  assert.equal(parseLocalInput("2000-02-29T09:00").ok, true); // divisible by 400, so a leap year
});

test("parseLocalInput rejects malformed and impossible values", () => {
  for (const bad of ["", "  ", "tomorrow", "2026-13-01T10:00", "2026-02-30T10:00",
    "2026-12-18T24:00", "2026-12-18T10:60", "18/12/2026 10:00", null, undefined, 42]) {
    assert.equal(parseLocalInput(bad).ok, false, String(bad));
  }
  const good = parseLocalInput("2027-01-01T00:00");
  assert.equal(good.ok, true);
  assert.equal(toLocalInputValue(good.targetMs), "2027-01-01T00:00");
});

test("parseLocalInput rejects a wall-clock time inside the DST gap", (t) => {
  // Only meaningful when the suite runs in Europe/London (npm test sets TZ).
  if (Intl.DateTimeFormat().resolvedOptions().timeZone !== "Europe/London") {
    t.skip("needs TZ=Europe/London");
    return;
  }
  // 01:30 on 29 March 2026 never happens in London.
  const gap = parseLocalInput("2026-03-29T01:30");
  assert.equal(gap.ok, false);
  assert.match(gap.error, /does not exist/);
  assert.equal(parseLocalInput("2026-03-29T02:30").ok, true);
});

test("share params round-trip the exact instant and label", () => {
  const targetMs = Date.parse("2027-06-15T18:30:00.000Z");
  const parsed = parseShareParams(`?${buildShareParams(targetMs, "Launch day")}`);
  assert.deepEqual(parsed, { ok: true, targetMs, label: "Launch day" });
});

test("share params: missing t is a plain visit, invalid t is an error", () => {
  assert.deepEqual(parseShareParams(""), { ok: false, error: null });
  assert.deepEqual(parseShareParams("?label=Hi"), { ok: false, error: null });
  for (const bad of ["?t=soon", "?t=2026-02-30T10:00:00Z", "?t=2026-12-18", "?t="]) {
    const parsed = parseShareParams(bad);
    assert.equal(parsed.ok, false, bad);
    assert.equal(typeof parsed.error, "string", bad);
  }
  // Offset form is accepted and means the same instant as the Z form.
  assert.equal(
    parseIsoInstant("2027-01-01T01:00:00+01:00").targetMs,
    Date.parse("2027-01-01T00:00:00Z"),
  );
});

test("stored countdown: corrupt data is reported, valid data round-trips", () => {
  assert.deepEqual(parseStored(null), { ok: false, error: null });
  for (const bad of ["{not json", "[]", "{}", '{"targetMs":"soon"}', '{"targetMs":null}']) {
    const parsed = parseStored(bad);
    assert.equal(parsed.ok, false, bad);
    assert.match(parsed.error, /corrupted/);
  }
  const targetMs = Date.parse("2027-01-01T00:00:00Z");
  assert.deepEqual(parseStored(serializeStored(targetMs, "New Year")),
    { ok: true, targetMs, label: "New Year" });
});

test("labels are cleaned, capped and never empty", () => {
  assert.equal(cleanLabel("  Launch\n day  "), "Launch day");
  assert.equal(cleanLabel(""), "Countdown");
  assert.equal(cleanLabel(null), "Countdown");
  assert.equal(cleanLabel("x".repeat(200)).length, 80);
});

test("presets are all in the future and New Year is next 1 January local", () => {
  const now = new Date(2026, 11, 18, 12, 0, 0); // local wall clock
  const presets = presetTargets(now);
  assert.equal(presets.length, 4);
  for (const preset of presets) assert.ok(preset.targetMs > now.getTime(), preset.id);
  const newYear = new Date(presets[0].targetMs);
  assert.deepEqual(
    [newYear.getFullYear(), newYear.getMonth(), newYear.getDate(), newYear.getHours()],
    [2027, 0, 1, 0],
  );
  const tomorrowNine = new Date(presets[1].targetMs);
  assert.deepEqual([tomorrowNine.getDate(), tomorrowNine.getHours()], [19, 9]);
  assert.equal(presets[2].targetMs - now.getTime(), 3600_000);
  assert.equal(presets[3].targetMs - now.getTime(), 7 * 24 * 3600_000);
});

test("pad2 pads single digits only", () => {
  assert.equal(pad2(0), "00");
  assert.equal(pad2(9), "09");
  assert.equal(pad2(59), "59");
});
