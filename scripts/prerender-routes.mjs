// GitHub Pages only returns 200 for paths that exist as files; every other
// deep link falls through to 404.html (which renders the app, but with a 404
// status). Link checkers like LinkedIn's reject 404s, so give each public
// route its own index.html with a matching og:url and canonical.
//
// This also writes dist/sitemap.xml from the same ROUTES list, and adds the
// home page's canonical + Person/Organization JSON-LD. robots.txt is static
// (public/robots.txt). /found and /hello are static noindex pages in public/
// and deliberately not listed here.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'

const SITE = 'https://deemcreative.com'
const DIST = 'dist'

// title: <title>, og:title, twitter:title.
// description: meta description, og:description, twitter:description
//   (omitted = the home page's, from index.html).
// sitemap: false keeps an indexable-but-utility page out of sitemap.xml.
// noindex: true adds a robots noindex tag (and also keeps it out of the sitemap).
const ROUTES = {
  portfolio: {
    title: 'Portfolio | Deem Creative',
    description: 'My work in one place: story films, social that grew, nonprofit storytelling, and the tools I built for the Boys & Girls Clubs of Cumberland County.',
  },
  services: {
    title: 'Work With Me | Michael Deem Jr.',
    description: 'Hire me, bring me a project, or put me on set: story films, whole events, social that grows, small tools, and systems.',
  },
  story: {
    title: 'My Story | Michael Deem Jr.',
    description: 'Where I started, what changed, how I work, and where I’m going: four short stories behind the work.',
  },
  'writing/after-the-applause': {
    title: 'After the Applause | Michael Deem Jr.',
    description: 'Event storytelling for small nonprofits, from the film to the follow-up. A whitepaper by Michael Deem Jr.',
  },
  contact: {
    title: 'Contact | Deem Creative',
    description: 'Email, call, or send me a message about a project, a role, or a question. I usually reply within 24 hours. Based in the New Jersey / Philadelphia area.',
  },
  experience: {
    title: 'Experience | Michael Deem Jr.',
    description: "Michael Deem Jr.'s full timeline: every role, internship, and degree, newest first.",
  },
  booking: { title: 'Book a Meeting | Deem Creative', sitemap: false },
  'booking/networking': { title: 'Book a Networking Chat | Deem Creative', sitemap: false },
  'booking/meeting': {
    title: 'Book an Open Conversation | Deem Creative',
    description: 'Book a 30-minute Zoom call with Michael Deem Jr. about an idea, a question, or anything on your mind. Your Zoom link comes with the confirmation.',
    sitemap: false,
  },
  'booking/consultation': { title: 'Book a Creative Consult | Deem Creative', sitemap: false },
  'booking/strategy': { title: 'Book a Strategy Session | Deem Creative', sitemap: false },
  hire: {
    title: 'Book a Recruiter Call | Deem Creative',
    description: 'Considering me for a role? Book a 30-minute call by Zoom or phone to talk through the role and how my film, social, and creative-strategy background fits.',
    sitemap: false,
  },
  privacy: {
    title: 'Privacy | Deem Creative',
    description: 'What Deem Creative collects when you browse, send a message, book a call, or chat with the assistant, how it’s used, and how to change your cookie choice.',
    sitemap: false,
  },
  // Linked from email signatures and shared directly, not for search.
  profile: {
    title: 'Michael Deem Jr. — Profile',
    description: 'Filmmaker and builder for organizations that serve their communities. My background, experience, selected projects, and resume in one place.',
    noindex: true,
  },
  'work/bgccc-gala': {
    title: 'The 2026 Gala: From Film to Front Door | Deem Creative',
    description: 'I made the tribute film for the BGCCC 2026 Gala, then built the rest: registration, sponsor ads, phone check-in, and thank-yous for 120+ guests.',
  },
  'work/bgccc-connect': {
    title: 'BGCCC Connect | Deem Creative',
    description: 'A contact page for each BGCCC staff member, reached by QR code. One tap saves the contact card, and a short form lets visitors share their info back.',
  },
  'work/bgccc-letter-builder': {
    title: 'BGCCC Letter Builder | Deem Creative',
    description: 'An internal BGCCC tool I built: paste a draft, get a letter on the Club’s letterhead as a real PDF with selectable text, plus three optional AI helpers.',
  },
}

// Home page only. Facts as stated on the site: hero, home <title>, footer socials.
const JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Person',
      '@id': `${SITE}/#person`,
      name: 'Michael Deem Jr.',
      jobTitle: 'Filmmaker & Builder',
      url: `${SITE}/`,
      sameAs: ['https://www.linkedin.com/in/michael-deem-jr'],
    },
    {
      '@type': 'Organization',
      '@id': `${SITE}/#organization`,
      name: 'Deem Creative',
      url: `${SITE}/`,
      founder: { '@id': `${SITE}/#person` },
      sameAs: ['https://www.instagram.com/deemcreative/'],
    },
  ],
}

// Escape for an HTML attribute; leaves existing entities (e.g. &amp;) alone.
const attr = (s) =>
  s.replace(/&(?!(?:amp|quot|lt|gt|#\d+);)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const setMeta = (html, pattern, value) => html.replace(pattern, (_, open) => `${open}${attr(value)}`)
const addToHead = (html, tags) => html.replace('</head>', () => `  ${tags}\n  </head>`)
const canonical = (url) => `<link rel="canonical" href="${url}" />`

const shell = readFileSync(join(DIST, 'index.html'), 'utf8')
// 404.html (the SPA fallback for /admin and unknown paths) gets the
// plain shell: no canonical, no JSON-LD.
copyFileSync(join(DIST, 'index.html'), join(DIST, '404.html'))

// Script content can't contain "</" or it would close the tag early.
const jsonLd = JSON.stringify(JSON_LD).replace(/</g, '\\u003c')
writeFileSync(
  join(DIST, 'index.html'),
  addToHead(shell, `${canonical(`${SITE}/`)}\n    <script type="application/ld+json">${jsonLd}</script>`),
)

for (const [route, { title, description, noindex }] of Object.entries(ROUTES)) {
  const url = `${SITE}/${route}/`
  let html = shell
  html = setMeta(html, /(<meta property="og:url" content=")[^"]*/, url)
  html = setMeta(html, /(<meta property="og:title" content=")[^"]*/, title)
  html = setMeta(html, /(<meta name="twitter:title" content=")[^"]*/, title)
  html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${attr(title)}</title>`)
  if (description) {
    html = setMeta(html, /(<meta name="description" content=")[^"]*/, description)
    html = setMeta(html, /(<meta property="og:description" content=")[^"]*/, description)
    html = setMeta(html, /(<meta name="twitter:description" content=")[^"]*/, description)
  }
  html = addToHead(html, canonical(url))
  if (noindex) html = addToHead(html, '<meta name="robots" content="noindex" />')
  mkdirSync(join(DIST, route), { recursive: true })
  writeFileSync(join(DIST, route, 'index.html'), html)
}

const sitemapUrls = [
  `${SITE}/`,
  ...Object.entries(ROUTES)
    .filter(([, entry]) => entry.sitemap !== false && !entry.noindex)
    .map(([route]) => `${SITE}/${route}/`),
]
writeFileSync(
  join(DIST, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`,
)

console.log(`prerendered ${Object.keys(ROUTES).length} routes + 404.html; sitemap.xml has ${sitemapUrls.length} URLs`)
