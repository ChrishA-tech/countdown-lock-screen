# Countdown Lock Screen

A premium lock-screen style countdown that runs entirely in the browser.
Set a target date, time and label, and the page becomes a calm full-screen
clock counting down in flip-style day, hour, minute and second cards.
Put it on a phone, a spare tablet or a second monitor and leave it there.

There is no data source to fetch from and none is faked: the only input is
the device clock. No server, no account, no analytics, no network calls at
runtime beyond loading the page itself. Everything below works offline
once the page has loaded once.

## Features

- **Live lock-screen clock** - current time, seconds, date and the device
  timezone, above the countdown.
- **Flip-style units** - days, hours, minutes and seconds in glass cards
  with a split-flap seam; a card flips when its value changes.
- **Set your own target** - label plus date and time picker, interpreted in
  the device timezone.
- **Presets** - New Year, tomorrow 09:00, in 1 hour, in 7 days, computed
  from the moment you tap them.
- **Fullscreen** - one tap to fill the screen; the button becomes
  "Exit fullscreen" while active.
- **Keep screen awake** - the Wake Lock API where the browser supports it,
  re-acquired automatically when the tab becomes visible again. Where it
  is unsupported or denied, the page says so plainly and keeps counting.
- **Shareable links** - the target instant and label live in the URL
  (`?t=2027-01-01T00:00:00.000Z&label=New%20Year`), so anyone opening the
  link counts down to the same moment. Uses the native share sheet where
  available, then clipboard, then a selectable field as the last resort.
- **Saved on the device** - the last countdown is kept in `localStorage`
  and restored on the next visit.
- **Completed state** - at zero the page switches to a "it is time" banner
  and shows how long ago the moment was reached.
- **Installable PWA** - web app manifest plus a service worker that caches
  the app shell, so it can be added to a home screen and opened offline.
- **Accessible and mobile-first** - labelled controls, visible focus,
  44px-plus touch targets, a two-column layout on narrow phones, one calm
  screen-reader update per minute instead of a per-second stream, and
  `prefers-reduced-motion` disables the flip, the background drift and the
  completion glow.

## Run it

```bash
npm start          # zero-dependency static server on http://localhost:4317
npm test           # Node built-in test runner, no install step needed
```

Any static host can serve the `public/` folder as-is. Node 20 or newer is
only needed for the local server and the tests; the app itself is plain
HTML, CSS and JavaScript with no build step and no dependencies.

## Timezone handling

Three rules keep the maths honest:

1. **The picker is wall-clock local time.** Choosing 09:00 means 09:00
   where the device is, in the timezone shown on screen.
2. **Share links carry an absolute instant.** The URL stores the target as
   a UTC ISO timestamp, so a recipient in another timezone counts down to
   the same moment and sees it rendered in their own local time.
3. **The countdown measures real elapsed time, not calendar days.** A
   "day" on the cards is a 24-hour block. Across the UK spring-forward
   transition, tomorrow at noon is genuinely 23 hours away and that is
   what is shown; across the autumn fallback it is 25 hours. This is the
   behaviour you want for a launch, a deadline or a flight - the remaining
   real time - and the tests pin both cases down.

A wall-clock time that falls inside a spring-forward gap (for example
01:30 on the day UK clocks jump from 01:00 to 02:00) does not exist. The
form rejects it with an explanation instead of silently moving it, which
is what the raw `Date` constructor would do.

## Error handling

| Situation | Behaviour |
| --- | --- |
| Empty, malformed or impossible date in the form (30 February, 24:00) | Inline error, previous countdown keeps running |
| Target in the past submitted from the form | Inline error asking for a future time |
| Shared link whose target has passed | Completed state, with how long ago it was reached |
| Shared link with an invalid `t` parameter | Error banner, falls back to the saved countdown, never a blank page |
| Corrupt or wrong-shaped `localStorage` value | Discarded, error banner, falls back to the New Year preset |
| `localStorage` unavailable (private mode, quota) | Countdown runs for the visit, hint explains it will not persist |
| Wake Lock unsupported | Hint explains the screen may sleep; fullscreen still works |
| Wake Lock denied (battery saver, permissions policy) | Hint explains the denial; countdown unaffected |
| Fullscreen unsupported or refused | Hint explains, suggests home-screen install |
| Clipboard and share sheet unavailable | Panel opens with the share link selected for manual copying |
| Over-long or control-character label | Cleaned and capped at 80 characters; always rendered as text, never HTML |

## Error analysis

Known limits, stated plainly:

- **Clock drift and wrong device clocks.** The countdown is only as
  accurate as the device clock. A phone set five minutes fast finishes
  five minutes early, and nothing in a browser page can detect that
  without a time server - which this project deliberately does not call.
  For a casual countdown this is fine; for anything contractual, check a
  trusted clock.
- **Tab throttling.** Browsers throttle timers in background tabs, so a
  hidden tab may repaint late. The app never accumulates error: every
  tick recomputes from `Date.now()` and ticks are aligned to the
  wall-clock second, so the display is correct the moment it repaints or
  the tab becomes visible again. The flip animation may be skipped after
  a long sleep - the number is still right.
- **DST transitions.** Covered above: real elapsed time is shown, gap
  times are rejected, and the repeated autumn hour resolves to the first
  occurrence, matching how browsers interpret ambiguous local times.
- **Leap years and leap seconds.** Leap days are handled by the calendar
  maths and tested (29 February 2028 counts, 29 February 2026 and 2100
  are rejected). Leap seconds are ignored, as they are by JavaScript
  `Date` everywhere; the error is at most one second and self-corrects.
- **Wake Lock is best-effort.** The browser can release it at any time
  (low battery, tab hidden, OS policy). The app re-acquires it when the
  tab returns to the foreground, but it cannot promise the screen stays
  on - no web page can.
- **Service worker staleness.** The app shell is served
  stale-while-revalidate, so after an update a visitor may see the
  previous version for one load. The countdown maths is unaffected
  because the target lives in the URL and `localStorage`, not the cache.

## Project structure

```text
public/
  index.html            page structure and accessible labels
  styles.css            lock-screen look, flip cards, reduced motion
  app.js                DOM wiring: clock, form, presets, fullscreen,
                        wake lock, share, storage, service worker
  countdown.js          pure logic shared by the app and the tests:
                        parsing, validation, diff maths, presets
  manifest.webmanifest  PWA manifest
  sw.js                 offline app-shell cache
  icon.svg              app icon
server.mjs              zero-dependency local static server
test/countdown.test.js  Node test suite for the countdown maths
```

Keeping the maths in `countdown.js` with no DOM access means the exact
code the browser runs is the code under test: DST spring-forward and
fallback, leap years, the DST gap check, invalid and past inputs,
corrupt storage, malformed share links and preset generation. The test
fixtures are tiny hand-checked timestamps - there is no external dataset
in this project to draw from.

## Licence

MIT - see [LICENSE](LICENSE).
