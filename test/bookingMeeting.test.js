import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadGs } from './gs.js'

const path = fileURLToPath(new URL('../apps-script/Code.gs', import.meta.url))
const thankYouPath = fileURLToPath(new URL('../apps-script/appointment-email-automation.gs', import.meta.url))

// Runs doPost end to end with stubbed Apps Script services and records the
// calendar event and emails it produces.
function setup() {
  const created = []
  const tags = {}
  const sendEmail = vi.fn()
  const cal = {
    getEvents: () => [],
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

describe('meeting booking type', () => {
  it('is a 30-minute Zoom-only type with the consultation hours', () => {
    const { gs } = setup()
    const m = gs.CONFIG.TYPES.meeting
    const c = gs.CONFIG.TYPES.consultation
    expect(m.slotMinutes).toBe(30)
    expect(m.meetingTypes).toEqual(['zoom'])
    expect(m.windows).toEqual(c.windows)
    expect(m.maxPerDay).toBe(c.maxPerDay)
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
    expect(ev.title).toBe('Zoom Meeting — Jane Doe (Zoom)')
    expect(ev.end - ev.start).toBe(30 * 60000)
    const desc = ev.opts.description
    expect(desc).toContain('What they want to talk about:\nSwapping notes on\nnonprofit video.')
    expect(desc).toContain('Organization: Acme')
    expect(desc).toContain('Role / position: Producer')
    expect(desc).toContain('Link they shared:\nhttps://example.com/jane')
    expect(desc).not.toContain('Phone:')

    const [client, owner] = sendEmail.mock.calls.map((c) => c[0])
    expect(client.to).toBe('jane@example.com')
    expect(client.subject).toBe("You're booked — Zoom meeting with Michael Deem Jr.")
    expect(client.htmlBody).toContain('Swapping notes on')
    expect(owner.subject).toBe('New Zoom meeting: Jane Doe (Zoom)')
    expect(owner.htmlBody).toContain('New Zoom meeting booked')
    expect(owner.htmlBody).toContain('What they want to talk about')
    expect(owner.htmlBody).toContain('Producer')
    expect(owner.htmlBody).not.toContain('>Phone<')
    expect(owner.replyTo).toBe('jane@example.com')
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

  it('keeps the consultation owner email wording unchanged', () => {
    const { gs, sendEmail } = setup()
    const start = gs.getAvailableSlots('consultation')[0]
    const res = post(gs, { ...MEETING, type: 'consultation', phone: '555-1234', start })
    expect(res.ok).toBe(true)
    const owner = sendEmail.mock.calls[1][0]
    expect(owner.subject).toBe('New booking: Jane Doe (Zoom)')
    expect(owner.htmlBody).toContain('New Creative Consult booked')
    expect(owner.htmlBody).toContain('Project overview')
    expect(sendEmail.mock.calls[0][0].htmlBody).not.toContain('>Topic<')
  })

  it('has event titles the thank-you automation ignores', () => {
    const { gs } = setup()
    const src = fs.readFileSync(thankYouPath, 'utf8')
    const titles = eval(src.match(/var THANKYOU_TITLES = (\[[\s\S]*?\]);/)[1])
    const m = gs.CONFIG.TYPES.meeting
    const eventTitle = m.eventLabel + ' — Jane Doe (Zoom)'
    for (const t of titles) {
      expect(eventTitle).not.toContain(t)
      expect(m.calTitle).not.toContain(t)
    }
  })
})
