# Deem Creative Booking: lock, time budget and fetch guards for notifyNewMessages

## Cause

`notifyNewMessages` runs every 5 minutes and dies on Google-side executor stalls
(~32 min, no logs) and the occasional transient `UrlFetchApp.fetch` error. The code is
already idempotent for mail (keyset cursor advanced per row), but it has no LockService
guard, so a stalled run can outlive the 5-minute interval and overlap the next one;
and the two `UrlFetchApp.fetch` calls are uncaught, so a platform hiccup on the call
itself fails the whole run.

## Evidence

Executions (`?status=5.6`, last 7 days) — 5 failures of `notifyNewMessages`, all
Time-Driven on Head:

- Nov 18, 2026 2:55:28 AM — 1919.961 s — "We're sorry, a server error occurred."
- Nov 17, 2026 6:45:28 AM — 1919.757 s — same
- Nov 17, 2026 4:35:28 AM — 74.051 s — `Exception: Unexpected error while getting the
  method or property fetch on object UrlFetchApp. at notifyNewMessages(Code:1542:25)`
- Nov 16, 2026 6:00:28 PM — 1920.104 s — same server error
- Nov 14, 2026 5:50:28 AM — 1919.996 s — same server error

4 identical stalls in 7 days (≥3, so not transient noise). The ~1920 s duration is far
past the 6-minute script limit and the runs log nothing, so the hang is before or
outside user code — no retry in the function can reach it. Unfiltered Executions: the
trigger fires every 5 min (~288 runs/day) and later runs completed (7:45:28 AM today,
2.882 s). Triggers page: error rate 0.27%, consistent with 5 failures in ~2,000 runs.

Live vs mirror: live `Code.gs` hashes `cf3e5da45010`, matching
`apps-script/Code.gs@HEAD`, `@82ab7a1` and `@worktree` — mirror in sync, so this
diagnosis relies on the mirror text. Editor account confirmed
`michael@deemcreative.com`.

This is the same failure class as Appointment Email Automation, which Michael fixed in
deem-creative `575217f` ("lock + time budget for platform stalls"). That commit touched
only `appointment-email-automation.gs`; `Code.gs` was last changed by `82ab7a1`, so
this project never got the same guard.

Separate from this fix: the failure email that started this run (11/5/26 8:04:04 AM,
`Script function not found: sendReminders`) is resolved — see the summary email. No
code change is needed for it.

## Change

`apps-script/Code.gs`, `notifyNewMessages` only:

- Split into a thin `notifyNewMessages()` wrapper plus `notifyNewMessages_(elapsed)`
  holding the existing body, unchanged.
- Wrapper takes `LockService.getScriptLock().tryLock(5000)`, exits cleanly if another
  run holds it, and releases in `finally`. This is what makes a stall harmless: an
  overlapping run can no longer read the same cursor and email a message twice.
- One `console.log('[0ms] notifyNewMessages start')` checkpoint, so a future stall can
  be told apart from a hang inside the function (no 'start' line = never began).
- `try/catch` around both `UrlFetchApp.fetch` calls. Each logs a warning and returns
  without moving the cursor, so the next run retries. The seed branch returns instead
  of seeding, because seeding at "now" after a failed probe would skip messages.
- `ALERT_BUDGET_MS` (3 min) checked at the top of the send loop: stop before starting
  another email rather than being killed mid-send at the 6-minute limit. Safe because
  the cursor already advances per row.

Email: `MailApp.sendEmail` is untouched. The change can only send fewer emails per run
(deferring the rest to the next run, 5 minutes later), never more, and never the same
message twice. It does not stop the stalls themselves — those are Google-side — so the
occasional failure notice will still arrive; it makes them harmless.

## Apply live (Michael approves first)

1. Open https://script.google.com/home/projects/1_xLD0NzP2-GlzfaerdNgCgvpeQoJDMcK4S0ADZGlCsakUYsqWhggYij8/edit
   and confirm the account is michael@deemcreative.com.
2. Re-check live still matches the base: `bin/asw hashes "Deem Creative Booking"`, then
   `lib/live-hash.js` in the page. Live must still hash `cf3e5da45010`
   (`Code.gs@HEAD`/`@82ab7a1`). If it doesn't, stop — someone changed it since.
3. Replace `apps-script/Code.gs` with the branch's version through the clipboard, per
   `docs/apply-fix.md` step 4: `git show <branch>:apps-script/Code.gs | pbcopy`, confirm
   `pbpaste | shasum -a 256` matches `shasum -a 256` of the branch file, click `Code.gs`
   in the editor, cmd+a, cmd+v, then hash the model in the page with the
   `lib/live-hash.js` normalisation and compare — don't read the text back.
4. Save with cmd+s. Reload and hash again.
5. Web app (`webApp: true`): Deploy > Manage deployments > edit (pencil) > Version:
   **New version** > Deploy. Never "New deployment" — that changes the /exec URL the
   site calls. The trigger itself runs on Head, so the fix is live at Save; the new
   version only keeps the deployed web app from drifting.
6. Triggers: none. The 5-minute trigger already points at `notifyNewMessages`, which
   still exists under that name.
7. Verify: in Executions, the next few 5-minute runs show Completed and each logs
   `[0ms] notifyNewMessages start`. Don't run the function by hand — it sends email.
8. Roll back: paste the base version back (`git show 82ab7a1:apps-script/Code.gs`),
   save, and re-deploy a new version.

## Merge

`git merge apps-script-fix/deem-creative-booking-2026-11-18` into the branch the mirror
tracks (`feature/portfolio-five-things`), after it's live.
