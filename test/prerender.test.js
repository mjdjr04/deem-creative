import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

// Runs the real postbuild script against the real index.html, in a temp folder
// (the script works on ./dist relative to where it is run).
let dir
const read = (path) => readFileSync(join(dir, 'dist', path), 'utf8')

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prerender-'))
  mkdirSync(join(dir, 'dist'))
  copyFileSync(resolve('index.html'), join(dir, 'dist/index.html'))
  execFileSync(process.execPath, [resolve('scripts/prerender-routes.mjs')], { cwd: dir })
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const NOINDEX = '<meta name="robots" content="noindex" />'

describe('/profile', () => {
  it('is a real file, so GitHub Pages answers 200 instead of the 404 fallback', () => {
    expect(existsSync(join(dir, 'dist/profile/index.html'))).toBe(true)
    const html = read('profile/index.html')
    expect(html).toContain('<title>Michael Deem Jr. — Profile</title>')
    expect(html).toContain('<meta property="og:url" content="https://deemcreative.com/profile/" />')
    expect(html).toContain('<div id="root"></div>')
  })

  it('stays private: noindex, and not in the sitemap', () => {
    expect(read('profile/index.html')).toContain(NOINDEX)
    expect(read('sitemap.xml')).not.toContain('/profile')
  })
})

describe('public routes', () => {
  it('are in the sitemap and are not noindex', () => {
    const sitemap = read('sitemap.xml')
    for (const route of ['portfolio', 'services', 'experience', 'work/bgccc-gala']) {
      expect(sitemap).toContain(`<loc>https://deemcreative.com/${route}/</loc>`)
      expect(read(`${route}/index.html`)).not.toContain('noindex')
    }
    expect(read('index.html')).not.toContain('noindex')
  })

  it('404.html stays the plain shell', () => {
    expect(read('404.html')).toBe(readFileSync(resolve('index.html'), 'utf8'))
  })
})

describe('robots.txt', () => {
  it('does not block /profile, so crawlers can see its noindex tag', () => {
    const robots = readFileSync(resolve('public/robots.txt'), 'utf8')
    expect(robots).toMatch(/^Disallow: \/admin$/m)
    expect(robots).not.toMatch(/^Disallow: \/profile/m)
  })
})
