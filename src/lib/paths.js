// GitHub Pages serves each prerendered route as /<route>/index.html and 301s
// /<route> to /<route>/. Internal links use the trailing-slash form so crawlers
// (and visitors who open a link in a new tab) land on the 200 directly.

// '/work/x' -> '/work/x/', '/contact#message' -> '/contact/#message',
// '/portfolio?section=feed' -> '/portfolio/?section=feed'. Leaves '/', external
// URLs, and file paths (last segment has a dot) alone.
export function withSlash(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return path
  const cut = path.search(/[?#]/)
  const pathname = cut === -1 ? path : path.slice(0, cut)
  const rest = cut === -1 ? '' : path.slice(cut)
  if (pathname.endsWith('/') || /\.[a-z0-9]+$/i.test(pathname)) return path
  return `${pathname}/${rest}`
}

// '/portfolio/' -> '/portfolio' (root stays '/'), for comparing pathnames.
export function stripSlash(pathname) {
  return pathname && pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname
}
