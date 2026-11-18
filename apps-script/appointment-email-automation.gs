/**
 * Appointment Email Automation — thank-you emails (Google Apps Script)
 * ────────────────────────────────────────────────────────────────────────────
 * SEPARATE Apps Script project from the booking API in Code.gs. This one is
 * standalone (NOT the web app the website calls) and does ONE job: on an hourly
 * time-based trigger, it thanks clients who booked through a channel that does
 * NOT go through the booking API's doPost — e.g. Google Appointment Scheduling
 * or manually-added calendar invites.
 *
 * Because site bookings are already emailed a confirmation by Code.gs → doPost,
 * their event titles are deliberately kept OUT of THANKYOU_TITLES so nobody gets
 * emailed twice.
 *
 * Setup:
 *   • Script Property GEMINI_API_KEY  — Gemini key (managed in Google AI Studio,
 *     NOT hardcoded here). Used by generateAIEmail(); falls back to a hand-written
 *     template if absent/failing.
 *   • One time-based trigger on processNewBookings (hourly intended; as of Nov 2026
 *     it fires every 5 min — the lock + time budget below make either safe).
 *
 * Reminder emails (day-before / day-of) are NOT handled here — those live in the
 * separate "Deem Creative Booking" project (Code.gs → sendReminders). Do not add
 * a sendReminders trigger to this project or clients get duplicate reminders.
 * ────────────────────────────────────────────────────────────────────────────
 */

// Event titles this automation should thank. MUST NOT overlap the booking API's
// titles (Code.gs → CONFIG.TYPES: "Deem Creative Consultation …", "Call with …").
var THANKYOU_TITLES = [
  'Creative Strategy Session',
  'Meeting with Michael Deem Jr.',
  'Quick Chat with Michael',
];

// Diagnosis (Nov 2026, from the Executions log): the "We're sorry, a server error
// occurred" failures are Google-side executor stalls, not a hang in this code.
//   • The 32:00 failures log NOTHING — not even 'start' — so this function never
//     began; and 32 min is far past the 6-min script limit, which would have
//     fired first had any code been running. No retry in here can reach them.
//   • The one partial failure (11/16 5:57) began 2m10s late, took 8.6s between two
//     adjacent lines and 11s for getDefaultCalendar, then was killed by the platform
//     (no "Transient error" warning, so it was not a catchable exception).
//   • Rate ≈ 0.3% of runs. The trigger fires every 5 min (~2,000 runs/week), which
//     is why that small rate still produces several failure emails a week.
// What this code CAN do on a sick executor: never overlap with itself, never run
// up against the 6-min limit, and never risk a duplicate client email.
var RUN_BUDGET_MS = 3 * 60 * 1000;     // stop picking up new events after 3 min
var AI_BUDGET_MS  = 2 * 60 * 1000;     // past 2 min, skip Gemini and use the fallback

function processNewBookings() {
  var t0 = Date.now();
  // Checkpoint logs: the last one in the Executions log shows where a run stalled
  // (none at all = the run never started; see the diagnosis above).
  function step(label) { console.log('[' + (Date.now() - t0) + 'ms] ' + label); }
  function elapsed() { return Date.now() - t0; }
  step('start');

  // One run at a time. A stalled run can outlive the 5-min trigger interval; without
  // this, a second run could read the same event's tag before the first claims it and
  // email the client twice. If another run holds the lock, exit cleanly — the 3h
  // lookback lets the next run pick up anything this one skips.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    step('another run is in progress — exiting');
    return;
  }
  try {
    processNewBookings_(step, elapsed);
  } finally {
    lock.releaseLock();
  }
}

function processNewBookings_(step, elapsed) {
  var now = new Date();
  // 3h window: covers a late trigger, runs skipped by the lock or the time budget,
  // and a stalled run (up to 32 min) plus the runs after it. The 'thankYouSent' tag prevents any duplicate send from the overlap.
  var lookback = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  var cal = CalendarApp.getDefaultCalendar();
  step('calendar handle ok');

  // This Calendar read is the storage op that threw RESOURCE_EXHAUSTED on 6/30 —
  // retry transient Google backend blips instead of failing the run.
  var events = withRetry(function () {
    return cal.getEvents(lookback, new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000));
  });
  step('getEvents ok: ' + events.length + ' events');

  // Resolved lazily — most runs find no booking, so skip this service call then.
  var myEmail = null;
  function getMyEmail() {
    if (myEmail === null) myEmail = Session.getActiveUser().getEmail();
    return myEmail;
  }

  for (var i = 0; i < events.length; i++) {
    var event = events[i];
    var title = event.getTitle();
    var isTarget = THANKYOU_TITLES.some(function (t) { return title.indexOf(t) !== -1; });
    if (!isTarget) continue;
    if (event.getDateCreated() < lookback) continue;      // only freshly-created
    var sent = event.getTag('thankYouSent');
    if (sent === 'true') continue;                        // already emailed — idempotent
    if (sent === 'sending') {
      // A previous run claimed this event, then died before confirming the send
      // (e.g. hung in GmailApp/setTag). Never risk a duplicate client email.
      console.warn('NOT resending "' + title + '" (' + event.getId() + '): a previous ' +
        'run died mid-send. Check Gmail > Sent; send manually if it is missing.');
      continue;
    }
    // Time budget: on a slow executor, stop BEFORE starting another email rather than
    // risk the 6-min kill mid-send. The next run picks this event up.
    if (elapsed() > RUN_BUDGET_MS) {
      step('time budget reached — leaving remaining events for the next run');
      break;
    }
    step('processing "' + title + '"');

    var description = event.getDescription() || '';
    var nameMatch = description.match(/Booked by\s+([^\n<]+)/);
    var firstName = nameMatch ? nameMatch[1].trim().split(' ')[0] : 'there';

    // Prefer an email in the description; fall back to the first non-host guest,
    // then to the event creator.
    var guestEmail = '';
    var emailMatch = description.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) {
      guestEmail = emailMatch[0];
    } else {
      var other = event.getGuestList(true)
        .filter(function (g) { return g.getEmail() !== getMyEmail(); })[0];
      guestEmail = other ? other.getEmail() : (event.getCreators()[0] || '');
    }
    if (!guestEmail || guestEmail === getMyEmail()) continue;

    var subject = 'Thank you for booking, ' + firstName + '! | ' + title;
    var html;
    if (elapsed() > AI_BUDGET_MS) {
      // UrlFetchApp has no timeout option, so a slow Gemini call can't be cut short —
      // when the run is already slow, don't start one.
      console.warn('Run is slow (' + elapsed() + 'ms) — skipping Gemini, sending fallback');
      html = thankYouFallback(firstName);
    } else {
      try {
        html = generateAIEmail(description, title, firstName);
      } catch (e) {
        console.warn('AI unavailable, sending fallback: ' + e);
        html = thankYouFallback(firstName);
      }
    }
    // Claim BEFORE sending, confirm AFTER. If the run dies between the two, the
    // next run sees 'sending' and skips (with a warning) instead of re-emailing.
    event.setTag('thankYouSent', 'sending');
    GmailApp.sendEmail(guestEmail, subject, '', { htmlBody: html });
    event.setTag('thankYouSent', 'true');   // guard against re-send next run
    step('Thank-you email sent to ' + guestEmail);
  }
  step('done');
}

/** Hand-written thank-you used whenever the AI call is unavailable. */
function thankYouFallback(firstName) {
  return 'Dear ' + firstName + ',<br><br>' +
    'Thank you for booking an appointment with me. I am looking forward to our session and ' +
    'learning more about your goals and projects.<br><br>' +
    'How would you prefer to meet? I am available to meet <b>in person (South Jersey area)</b>, ' +
    'via <b>Zoom</b>, or over the <b>phone</b>. Please let me know which option works best for you ' +
    'prior to our scheduled time. If you would prefer to meet in person, please suggest a location ' +
    'that is convenient for you.<br><br>' +
    'Best regards,<br><br>' +
    '<b>Michael Deem Jr.</b><br>michael@deemcreative.com<br>(929) 831-7254';
}

/** Draft the thank-you with Gemini. Throws on any failure so the caller falls back. */
function generateAIEmail(description, eventTitle, firstName) {
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY not set in Script Properties');

  var url = 'https://generativelanguage.googleapis.com/v1/models/gemini-2.5-flash:generateContent?key=' + key;
  var prompt =
    'Context: A client named ' + firstName + ' booked "' + eventTitle + '".\n' +
    'Booking description: "' + description + '".\n\n' +
    'Write a professional thank-you email with this exact flow:\n' +
    '1. Greeting: "Dear ' + firstName + ',"\n' +
    '2. Thank them for booking and say you look forward to the session. Only reference ' +
    'specific project details if they actually appear in the description above — never ' +
    'invent a project, nonprofit, topic, or detail that is not explicitly stated. If the ' +
    'description has no specifics, keep this sentence general.\n' +
    '3. Meeting question, verbatim: "How would you prefer to meet? I am able to meet in ' +
    'person (South Jersey area), over Zoom, or over the phone. Please let me know before our ' +
    'meeting what works best for you. If you would like to meet in person, please let me know ' +
    'where would work best for you."\n' +
    '4. Closing: "Best regards," then on separate lines Michael Deem Jr., ' +
    'michael@deemcreative.com, (929) 831-7254.\n\n' +
    'Tone: professional, helpful, grammatically perfect. Return ONLY HTML using <br> for ' +
    'spacing — no markdown, no code fences.';

  var response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
  });
  var json = JSON.parse(response.getContentText());

  if (json.candidates && json.candidates[0] && json.candidates[0].content &&
      json.candidates[0].content.parts && json.candidates[0].content.parts[0]) {
    return json.candidates[0].content.parts[0].text
      .replace(/^```html\s*/i, '').replace(/```\s*$/, '').trim();
  }
  throw new Error('Gemini returned no usable content');
}

/**
 * Retry `fn` on transient Google backend errors — e.g. RESOURCE_EXHAUSTED /
 * "a server error occurred while reading from storage" / internal errors —
 * with exponential backoff. Real bugs (anything else) throw immediately.
 */
function withRetry(fn, opts) {
  opts = opts || {};
  var tries = opts.tries || 4;
  var delayMs = opts.delayMs || 1000;
  var lastErr;
  for (var i = 0; i < tries; i++) {
    try {
      return fn();
    } catch (err) {
      lastErr = err;
      var msg = String(err);
      if (msg.indexOf('RESOURCE_EXHAUSTED') === -1 &&
          msg.indexOf('reading from storage') === -1 &&
          msg.indexOf('Internal error') === -1 &&
          msg.indexOf('server error occurred') === -1 &&   // "We're sorry, a server error occurred…"
          msg.indexOf('Service error') === -1) {
        throw err;                 // not transient — surface the real error
      }
      console.warn('Transient error (attempt ' + (i + 1) + '/' + tries + '): ' + msg);
      if (i === tries - 1) break;  // don't sleep after the final attempt
      Utilities.sleep(delayMs);
      delayMs *= 2;                // back off: 1s, 2s, 4s…
    }
  }
  throw lastErr;                    // retries exhausted — let the trigger notify you
}
