#!/usr/bin/env node
/**
 * Package metadata self-check for the plugin market.
 *
 * Run from the plugin root:  node scripts/verify-package.mjs
 *
 * It checks the things the awesome-dsh-plugin / market detail page rely on:
 *   - package.json: dsh.bundle + dsh.client, exports, files, repository, engines
 *   - locale/en.json and locale/zh.json: same shape, non-empty title/description
 *   - docs/DETAIL*.md: exactly one image reference, which exists next to the doc
 *   - icon.svg (36x36, flat, no foreignObject / script / style / text)
 *   - docs/preview.svg (640x300, text-free illustration, no embedded fonts/scripts)
 *   - screenshots.json: 1-8 relative paths that exist and are raster images
 *   - every path promised by package.json "files" actually exists
 *
 * No dependencies. Exit code 0 = all good.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const warnings = []
const ok = []

const fail = (msg) => errors.push(msg)
const warn = (msg) => warnings.push(msg)
const pass = (msg) => ok.push(msg)
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const exists = (rel) => existsSync(join(ROOT, rel)) && statSync(join(ROOT, rel)).isFile()
const kb = (rel) => (statSync(join(ROOT, rel)).size / 1024).toFixed(1) + ' KB'

// ---------------------------------------------------------------- package.json
let pkg
try {
  pkg = JSON.parse(read('package.json'))
} catch (err) {
  fail(`package.json is not valid JSON: ${err.message}`)
  report()
}

const name = pkg.name
if (typeof name !== 'string' || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name)) fail('package.json: invalid "name"')
if (typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version)) fail('package.json: invalid semver "version"')
if (typeof pkg.description !== 'string' || pkg.description.length < 24 || pkg.description.length > 300) fail('package.json: "description" should be a useful one-line summary (24-300 chars)')
if (pkg.license !== 'MIT') warn('package.json: "license" is not MIT')
if (!pkg.repository || !pkg.repository.url || !/^https:\/\/github\.com\/[^/]+\/[^/]+/.test(pkg.repository.url.replace(/^git\+/, ''))) fail('package.json: "repository.url" must point at the public GitHub repository (needed for market + npm mapping)')
if (!pkg.homepage) warn('package.json: no "homepage"')
if (!Array.isArray(pkg.keywords) || !pkg.keywords.includes('dsh-plugin')) warn('package.json: "keywords" should include "dsh-plugin" (repo topic is what the market CI checks; keeping both in sync helps discovery)')

// dsh bundle + client
if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') fail('package.json: dsh.bundle.patch must be ./cordis.patch.yml')
else if (!exists('cordis.patch.yml')) fail('cordis.patch.yml is missing')
else {
  const patch = read('cordis.patch.yml')
  if (!/id:\s*\S+/.test(patch) || !/name:\s*\S+/.test(patch)) fail('cordis.patch.yml: expected an "- insert:" row with id and name')
  else pass('dsh.bundle → cordis.patch.yml row present')
}
if (!pkg.dsh?.client) fail('package.json: dsh.client declaration is missing')
else {
  if (pkg.dsh.client.platform !== 'web') warn('package.json: dsh.client.platform is not "web"')
  if (!exists('lib/client.js')) fail('lib/client.js is missing')
}
for (const dep of pkg.dsh?.client?.inject ?? []) {
  if (!dep.startsWith('@deepseek-ai/')) warn(`dsh.client.inject: unexpected non-host dependency "${dep}"`)
}

// engines
if (typeof pkg.engines?.dsh !== 'string') fail('package.json: "engines.dsh" is missing (it alone decides DSH compatibility)')
else {
  pass(`engines.dsh = ${pkg.engines.dsh}`)
  // DSH's gate uses semver.satisfies(version, range, { includePrerelease: true }).
  // A caret on 0.x (e.g. ^0.3.0-rc.3) stops at the next minor, so it would reject DSH 0.4.
  if (/^(?:\^|~)0\.3/.test(pkg.engines.dsh.trim()) || pkg.engines.dsh.trim() === '0.3.x') {
    fail(`package.json: "engines.dsh" (${pkg.engines.dsh}) only covers 0.3.x — use a range that also admits 0.4.x (currently ">=0.3.0-rc.3 <0.5.0-0")`)
  } else if (pkg.engines.dsh.trim() !== '>=0.3.0-rc.3 <0.5.0-0') {
    warn(`package.json: "engines.dsh" is ${pkg.engines.dsh} — re-check it covers every DSH line the client snapshot adapter supports (0.3.x and 0.4.x)`)
  }
}
if (pkg.engines?.node && !/^>=?\s*\d+/.test(pkg.engines.node)) warn('package.json: unusual engines.node range')

// exports
const exportsMap = pkg.exports ?? {}
if (exportsMap['.'] !== './index.js') fail('package.json: exports["."] should be "./index.js"')
if (exportsMap['./client'] !== './lib/client.js') fail('package.json: exports["./client"] should be "./lib/client.js"')
if (!Object.hasOwn(exportsMap, './locale/*.json')) fail('package.json: exports["./locale/*.json"] is missing (detail-page locale lookup)')
if (exportsMap['./icon'] !== './icon.svg') fail('package.json: exports["./icon"] should be "./icon.svg"')
for (const [key, target] of Object.entries(exportsMap)) {
  const t = Array.isArray(target) ? target[0] : target
  if (typeof t === 'string' && !t.includes('*') && !exists(t.replace(/^\.\//, ''))) fail(`package.json: exports["${key}"] points to missing file ${t}`)
}

// files coverage
const files = pkg.files ?? []
const entryToRegExp = (entry) => new RegExp('^' + entry.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$')
const covers = (entry, rel) => {
  if (entryToRegExp(entry).test(rel)) return true
  if (entry.includes('*') || entry.includes('.')) return false
  return rel.startsWith(entry.replace(/\/$/, '') + '/')
}
for (const entry of files) {
  const clean = entry.replace(/^\.\//, '')
  if (clean.includes('*')) {
    const top = clean.split('/')[0]
    if (!existsSync(join(ROOT, top))) fail(`package.json: files entry "${entry}" matches nothing (no ${top}/)`)
    else if (clean.includes('/')) {
      const re = entryToRegExp(clean)
      const dir = clean.split('/')[0]
      const entries = readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
      if (!entries.some((d) => d.isFile() && re.test(relative(ROOT, join(d.parentPath ?? dir, d.name)).replace(/\\/g, '/')))) fail(`package.json: files entry "${entry}" matches nothing`)
    }
  } else if (!exists(clean) && !(existsSync(join(ROOT, clean)) && statSync(join(ROOT, clean)).isDirectory())) {
    fail(`package.json: files entry "${entry}" does not exist`)
  }
}
// Everything the npm tarball promises to ship.
const promised = ['index.js', 'lib/client.js', 'cordis.patch.yml', 'locale/en.json', 'locale/zh.json', 'icon.svg', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg', 'screenshots.json', 'assets/icon-180.png', 'assets/screenshot-1.png', 'assets/screenshot-2.png', 'README.md', 'CHANGELOG.md', 'LICENSE']
for (const rel of promised) {
  if (!files.some((f) => covers(f.replace(/^\.\//, ''), rel))) fail(`package.json: "files" does not cover ${rel}`)
}
// Submission artefacts stay in the repository but are not shipped on npm.
for (const rel of ['docs/awesome-dsh-plugin-entry.yml']) {
  if (!exists(rel)) fail(`repo is missing submission artefact ${rel}`)
  if (files.some((f) => covers(f.replace(/^\.\//, ''), rel))) fail(`submission artefact ${rel} should not be in the npm tarball`)
}

// -------------------------------------------------------------------- locales
let en = null
let zh = null
try {
  en = JSON.parse(read('locale/en.json'))
  zh = JSON.parse(read('locale/zh.json'))
} catch (err) {
  fail(`locale/en.json or locale/zh.json missing or invalid JSON: ${err.message}`)
}
if (en && zh) {
  const shape = (o) => Object.keys(o).sort().map((k) => `${k}:${typeof o[k]}`).join(',')
  if (shape(en) !== shape(zh)) fail('locale/en.json and locale/zh.json have different key shapes')
  for (const [lang, obj] of [['en', en], ['zh', zh]]) {
    const m = obj.meta ?? {}
    if (typeof m.title !== 'string' || !m.title.trim()) fail(`locale/${lang}.json: meta.title is empty`)
    if (typeof m.description !== 'string' || m.description.trim().length < 24) fail(`locale/${lang}.json: meta.description should be a real sentence describing the plugin`)
    if (m.description && m.description.length > 260) warn(`locale/${lang}.json: meta.description is longer than 260 characters — storefront cards may truncate it`)
    if (typeof m.detail !== 'string') fail(`locale/${lang}.json: meta.detail is missing`)
    else if (!exists(m.detail)) fail(`locale/${lang}.json: meta.detail points to missing ${m.detail}`)
    else pass(`locale/${lang}.json → ${m.detail}`)
  }
  if (en.meta && zh.meta && en.meta.title === zh.meta.title) warn('locale: meta.title is identical in en and zh (fine for a brand name, otherwise localize it)')
}

// ------------------------------------------------------------------ detail docs
const IMG_RE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
for (const rel of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
  if (!exists(rel)) {
    fail(`${rel} is missing`)
    continue
  }
  const md = read(rel)
  const images = [...md.matchAll(IMG_RE)]
  if (images.length !== 1) {
    fail(`${rel}: expected exactly ONE image line (the detail illustration), found ${images.length}`)
    continue
  }
  const target = images[0][1]
  if (/^(?:[a-z]+:)?\/\//i.test(target) || target.startsWith('/') || target.split('/').includes('..')) fail(`${rel}: image path must be relative to the doc and stay inside the repository: ${target}`)
  else if (!exists(join('docs', target).replace(/\\/g, '/'))) fail(`${rel}: image ${target} not found next to the doc`)
  else pass(`${rel} → docs/${target}`)
  const outside = md.replace(IMG_RE, '').replace(/<!--[\s\S]*?-->/g, '').trim()
  if (outside) warn(`${rel}: detail pages are meant to be illustration-only; extra prose found ("${outside.slice(0, 40)}…")`)
  if (md.length > 1024) warn(`${rel}: detail markdown is ${md.length} chars — keep it to the single illustration line`)
}

// ---------------------------------------------------------------------- SVGs
function checkSvg(rel) {
  if (!exists(rel)) {
    fail(`${rel} is missing`)
    return null
  }
  const svg = read(rel)
  if (!/^\s*<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svg)) fail(`${rel}: missing xmlns`)
  if (/<script\b/i.test(svg)) fail(`${rel}: <script> is not allowed`)
  if (/<foreignObject\b/i.test(svg)) fail(`${rel}: <foreignObject> is not allowed`)
  if (/@font-face|fonts\.googleapis|fonts\.gstatic/i.test(svg)) fail(`${rel}: remote/embedded fonts are not allowed`)
  return svg
}

const icon = checkSvg('icon.svg')
if (icon) {
  if (/<style\b/i.test(icon)) fail('icon.svg: <style> blocks are not allowed — use presentation attributes')
  if (/<text\b/i.test(icon)) fail('icon.svg: no <text> allowed — convert text to paths or use shapes only')
  const vb = icon.match(/viewBox="([\d.\s-]+)"/)?.[1].trim().split(/\s+/).map(Number)
  if (!vb || vb[0] !== 0 || vb[1] !== 0 || vb[2] !== 36 || vb[3] !== 36) fail('icon.svg: viewBox must be "0 0 36 36"')
  if (!/width="36"/.test(icon) || !/height="36"/.test(icon)) warn('icon.svg: set width="36" height="36" so the host renders it at the intended size')
  if (!icon.includes('<title')) warn('icon.svg: no <title> (nice for accessibility, optional)')
  const bytes = statSync(join(ROOT, 'icon.svg')).size
  if (bytes > 256 * 1024) fail(`icon.svg: ${kb('icon.svg')} exceeds the 256 KB plugin-icon limit`)
  else pass(`icon.svg: 36×36 flat vector, ${kb('icon.svg')}`)
}

const preview = checkSvg('docs/preview.svg')
if (preview) {
  const vb = preview.match(/viewBox="([\d.\s-]+)"/)?.[1].trim().split(/\s+/).map(Number)
  if (!vb || vb[2] !== 640 || vb[3] !== 300) fail('docs/preview.svg: viewBox must be "0 0 640 300"')
  if (/<text\b/i.test(preview)) fail('docs/preview.svg: illustration must be text-free (no <text>)')
  if (/<image\b/i.test(preview)) fail('docs/preview.svg: must be self-contained vector art, not an embedded raster')
  if (/<style\b/i.test(preview)) warn('docs/preview.svg: prefer presentation attributes over <style> so the file is safe in <img> contexts')
  pass(`docs/preview.svg: 640×300 text-free illustration, ${kb('docs/preview.svg')}`)
}

// ----------------------------------------------------------------- screenshots
if (!exists('screenshots.json')) fail('screenshots.json is missing')
else {
  let shots
  try {
    shots = JSON.parse(read('screenshots.json'))
  } catch (err) {
    fail(`screenshots.json is not valid JSON: ${err.message}`)
  }
  const list = Array.isArray(shots) ? shots : shots?.screenshots
  if (!Array.isArray(list)) fail('screenshots.json: expected an array or {"screenshots": [...]}')
  else {
    if (list.length < 1 || list.length > 8) fail(`screenshots.json: expected 1-8 screenshots, found ${list.length}`)
    for (const item of list) {
      if (typeof item !== 'string' || !item) {
        fail('screenshots.json: entries must be relative path strings')
        continue
      }
      if (!/^assets\//.test(item)) warn(`screenshots.json: "${item}" lives outside assets/ — fine, but keep screenshots together`)
      if (/^(?:[a-z]+:)?\/\//i.test(item) || item.startsWith('/') || item.split('/').includes('..')) fail(`screenshots.json: "${item}" must be a relative path inside the repo (no URLs, no "..")`)
      else if (!exists(item)) fail(`screenshots.json: "${item}" does not exist`)
      else {
        const ext = extname(item).toLowerCase()
        if (!['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) fail(`screenshots.json: "${item}" is not a raster image`)
        else pass(`screenshots.json → ${item} (${kb(item)})`)
      }
    }
  }
}

// --------------------------------------------------------------------- README
if (!exists('README.md')) fail('README.md is missing')
else {
  const readme = read('README.md')
  if (!readme.includes(pkg.repository?.url?.replace(/^git\+/, '').replace(/\.git$/, '') ?? '\u0000')) warn('README.md: does not link the repository URL from package.json')
  if (/!\[[^\]]*\]\(\.?\/?docs\/preview\.svg\)/.test(readme)) pass('README.md references docs/preview.svg')
  else warn('README.md: no embedded preview image found (README is the GitHub landing page; screenshots.json drives the storefront)')
  if (!readme.includes(name)) warn(`README.md: does not mention the package name "${name}"`)
}

// --------------------------------------------------------------------- report
function report() {
  for (const line of ok) console.log(`  ✓ ${line}`)
  for (const line of warnings) console.log(`  ! ${line}`)
  for (const line of errors) console.log(`  ✗ ${line}`)
  console.log('')
  if (errors.length) {
    console.error(`✗ ${errors.length} error(s), ${warnings.length} warning(s) — package is NOT ready for the market.`)
    process.exit(1)
  }
  console.log(`✓ metadata check passed (${warnings.length} warning(s), ${ok.length} checks).`)
}
report()
