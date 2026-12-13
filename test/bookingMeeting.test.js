import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadGs } from './gs.js'

const path = fileURLToPath(new URL('../apps-script/Code.gs', import.meta.url))
const thankYouPath = fileURLToPath(new URL('../apps-script/appointment-email-automation.gs', import.meta.url))

// A site booking already on the calendar, as getAvailableSlots sees it.
function booked(bookingType, start, minutes = 30) {
  const tags = { deemBooking: 'true', bookingType }
  return {
    isAllDayEvent: () => false,
    getStartTime: () => start,
    getEndTime: () => new Date(start.getTime() + minutes * 60000),
    getTag: (k) => (k in tags ? tags[k] : null),
  }
}

// Runs the booking code with stubbed Apps Script services and records the
// calendar event and emails it produces. `events` are existing bookings.
function setup({ events = [] } = {}) {
  const created = []
  const tags = {}
  const sendEmail = vi.fn()
  const cal = {
    getEvents: () => events,
    createEvent: (title, start, end, opts) => {
      created.push({ title, start, end, opts })
      return { setTag: (k, v) => { tags[k] = v } }
    },
  }
  const gs = loadGs(path, {
    CalendarApp: { getDefaultCalendar: () => cal },
    Calendar: { Freebusy: { query: () => ({ calendars: {} }) } },
    console: { warn: vi.fn(), log: vi.fn() },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => 'false' }) },
    MailApp: { sendEmail },
    Session: { getScriptTimeZone: () => 'America/New_York' },
    Utilities: {
      formatDate: (d) => new Date(d).toISOString(),
      newBlob: (s) => s,
      getUuid: () => 'uuid',
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (s) => ({ setMimeType: () => JSON.parse(s) }),
    },
  })
  return { gs, created, tags, sendEmail }
}

const post = (gs, body) => gs.doPost({ postData: { contents: JSON.stringify(body) } })

const MEETING = {
  action: 'book', type: 'meeting', meetingType: 'zoom',
  firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com',
  organization: 'Acme', roleTitle: 'Producer',
  projectOverview: 'Swapping notes on\nnonprofit video.',
  materials: 'https://example.com/jane',
}

const dayKey = (iso) => new Date(iso).toDateString()
const onDay = (slots, day) => slots.filter((s) => dayKey(s) === day)

describe('meeting booking type', () => {
  it('is a 30-minute Zoom-only type with the consultation hours', () => {
    const { gs } = setup()
    const m = gs.CONFIG.TYPES.meeting
    const c = gs.CONFIG.TYPES.consultation
    expect(m.slotMinutes).toBe(30)
    expect(m.meetingTypes).toEqual(['zoom'])
    expect(m.windows).toEqual(c.windows)
    expect(m.bufferMinutes).toBe(c.bufferMinutes)
  })

  it('books without a phone and puts the answers in the event and owner email', () => {
    const { gs, created, tags, sendEmail } = setup()
    const start = gs.getAvailableSlots('meeting')[0]
    const res = post(gs, { ...MEETING, start })
    expect(res.ok).toBe(true)
    expect(res.bookingType).toBe('meeting')
    expect(tags.bookingType).toBe('meeting')

    const ev = created[0]
    expect(ev.title).toBe('Open Conversation — Jane Doe (Zoom)')
    expect(ev.end - ev.start).toBe(30 * 60000)
    const desc = ev.opts.description
    expect(desc).toContain('What they want to talk about:\nSwapping notes on\nnonprofit video.')
    expect(desc).toContain('Organization: Acme')
    expect(desc).toContain('Role / position: Producer')
    expect(desc).toContain('Link they shared:\nhttps://example.com/jane')
    expect(desc).not.toContain('Phone')

    const [client, owner] = sendEmail.mock.calls.map((c) => c[0])
    expect(client.to).toBe('jane@example.com')
    expect(client.subject).toBe("You're booked — open conversation with Michael Deem Jr.")
    expect(client.htmlBody).toContain('Swapping notes on')
    expect(owner.subject).toBe('New Open Conversation: Jane Doe (Zoom)')
    expect(owner.htmlBody).toContain('New Open Conversation booked')
    expect(owner.htmlBody).toContain('What they want to talk about')
    expect(owner.htmlBody).toContain('Producer')
    expect(owner.htmlBody).not.toContain('Phone')
    expect(owner.replyTo).toBe('jane@example.com')
  })

  it('shows the optional backup phone in the event and owner email', () => {
    const { gs, created, sendEmail } = setup()
    const start = gs.getAvailableSlots('meeting')[0]
    const res = post(gs, { ...MEETING, start, phone: '(555) 123-4567' })
    expect(res.ok).toBe(true)
    expect(created[0].opts.description).toContain('Backup phone (if Zoom fails): (555) 123-4567')
    const owner = sendEmail.mock.calls[1][0]
    expect(owner.htmlBody).toContain('Backup phone (if Zoom fails)')
    expect(owner.htmlBody).toContain('(555) 123-4567')
  })

  it('requires the topic', () => {
    const { gs, created } = setup()
    const start = gs.getAvailableSlots('meeting')[0]
    const res = post(gs, { ...MEETING, start, projectOverview: '  ' })
    expect(res.ok).toBe(false)
    expect(created).toHaveLength(0)
  })

  it('rejects any format other than Zoom', () => {
    const { gs, created } = setup()
    const start = gs.getAvailableSlots('meeting')[0]
    const res = post(gs, { ...MEETING, start, meetingType: 'phone', phone: '555' })
    expect(res.ok).toBe(false)
    expect(created).toHaveLength(0)
  })

  it('keeps the consultation wording unchanged', () => {
    const { gs, created, sendEmail } = setup()
    const start = gs.getAvailableSlots('consultation')[0]
    const res = post(gs, { ...MEETING, type: 'consultation', meetingType: 'zoom', phone: '555-1234', start })
    expect(res.ok).toBe(true)
    expect(created[0].opts.description).toContain('Phone: 555-1234')
    const owner = sendEmail.mock.calls[1][0]
    expect(owner.subject).toBe('New booking: Jane Doe (Zoom)')
    expect(owner.htmlBody).toContain('New Creative Consult booked')
    expect(owner.htmlBody).toContain('Project overview')
    expect(owner.htmlBody).toContain('>Phone<')
    expect(sendEmail.mock.calls[0][0].htmlBody).not.toContain('>Topic<')
  })

  it('has event titles the thank-you automation ignores', () => {
    const { gs } = setup()
    const src = fs.readFileSync(thankYouPath, 'utf8')
    const titles = eval(src.match(/var THANKYOU_TITLES = (\[[\s\S]*?\]);/)[1])
    expect(titles.length).toBeGreaterThan(0)
    const m = gs.CONFIG.TYPES.meeting
    const eventTitle = m.eventLabel + ' — Jane Doe (Zoom)'
    for (const t of titles) {
      expect(eventTitle).not.toContain(t)
      expect(m.calTitle).not.toContain(t)
    }
  })
})

describe('shared daily cap: Creative Consult + Open Conversation', () => {
  // A bookable day a few days out, and three back-to-back morning times on it.
  function pickDay() {
    const { gs } = setup()
    const free = gs.getAvailableSlots('meeting')
    const day = [...new Set(free.map(dayKey))][1]
    const d = new Date(onDay(free, day)[0])
    const at = (h, m) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m)
    return { day, times: [at(9, 0), at(9, 30), at(10, 0)], lastFree: onDay(free, day).at(-1) }
  }

  it('puts consultation and meeting in one group of 3; networking and strategy keep their own caps', () => {
    const { gs } = setup()
    expect(gs.capRuleFor('meeting')).toEqual({ types: ['consultation', 'meeting'], maxPerDay: 3 })
    expect(gs.capRuleFor('consultation')).toEqual({ types: ['consultation', 'meeting'], maxPerDay: 3 })
    expect(gs.capRuleFor('networking')).toEqual({ types: ['networking'], maxPerDay: 2 })
    expect(gs.capRuleFor('strategy')).toEqual({ types: ['strategy'], maxPerDay: 1 })
    expect(gs.capRuleFor('recruiter')).toEqual({ types: ['recruiter'], maxPerDay: null })
  })

  it('still offers the day after 2 bookings across the group', () => {
    const { day, times } = pickDay()
    const { gs } = setup({ events: [booked('consultation', times[0]), booked('meeting', times[1])] })
    expect(onDay(gs.getAvailableSlots('meeting'), day).length).toBeGreaterThan(0)
    expect(onDay(gs.getAvailableSlots('consultation'), day).length).toBeGreaterThan(0)
  })

  it('hides the whole day for both types once 3 are booked in any mix', () => {
    const { day, times } = pickDay()
    for (const mix of [['consultation', 'consultation', 'meeting'], ['meeting', 'meeting', 'meeting'], ['consultation', 'meeting', 'consultation']]) {
      const { gs } = setup({ events: mix.map((t, i) => booked(t, times[i])) })
      expect(onDay(gs.getAvailableSlots('meeting'), day)).toEqual([])
      expect(onDay(gs.getAvailableSlots('consultation'), day)).toEqual([])
    }
  })

  it('does not count networking or strategy bookings toward the group, or the group toward them', () => {
    const { day, times } = pickDay()
    const others = setup({ events: [booked('networking', times[0], 20), booked('networking', times[1], 20), booked('strategy', times[2], 60)] })
    expect(onDay(others.gs.getAvailableSlots('meeting'), day).length).toBeGreaterThan(0)
    expect(onDay(others.gs.getAvailableSlots('networking'), day)).toEqual([]) // networking's own cap of 2
    const group = setup({ events: times.map((t) => booked('meeting', t)) })
    expect(onDay(group.gs.getAvailableSlots('networking'), day).length).toBeGreaterThan(0)
    expect(onDay(group.gs.getAvailableSlots('strategy'), day).length).toBeGreaterThan(0)
  })

  it('rejects a booking at the cap with SLOT_TAKEN', () => {
    const { times, lastFree } = pickDay()
    const { gs, created } = setup({ events: [booked('consultation', times[0]), booked('consultation', times[1]), booked('meeting', times[2])] })
    const res = post(gs, { ...MEETING, start: lastFree })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('SLOT_TAKEN')
    expect(created).toHaveLength(0)
  })
})
