import { describe, it, expect } from 'vitest'
import { withSlash, stripSlash } from '../src/lib/paths'

describe('withSlash', () => {
  it('adds the trailing slash GitHub Pages redirects to', () => {
    expect(withSlash('/work/bgccc-gala')).toBe('/work/bgccc-gala/')
    expect(withSlash('/contact#message')).toBe('/contact/#message')
    expect(withSlash('/portfolio?section=feed')).toBe('/portfolio/?section=feed')
  })
  it('leaves root, slashed, external and file paths alone', () => {
    for (const p of ['/', '/hire/', '/story/#a', 'https://x.com/a', '//cdn.x/a', '/og-image.png', 'project:gala', 'book']) {
      expect(withSlash(p)).toBe(p)
    }
  })
})

describe('stripSlash', () => {
  it('drops the trailing slash except on root', () => {
    expect(stripSlash('/portfolio/')).toBe('/portfolio')
    expect(stripSlash('/portfolio')).toBe('/portfolio')
    expect(stripSlash('/')).toBe('/')
  })
})
