#!/usr/bin/env node
/**
 * Công cụ gỡ lỗi trình duyệt headless (Chromium của playwright-core, không mở Chrome thật).
 *
 * Cách dùng:
 *   node scripts/debug-browser.mjs page <url> [--out thư-mục]
 *   node scripts/debug-browser.mjs seo <url> [--out thư-mục]
 *   node scripts/debug-browser.mjs search <từ khóa> [--out thư-mục]
 *
 * - page:   in trạng thái HTTP, URL cuối, lỗi console/pageerror, request thất bại; chụp page.png.
 * - seo:    như page, thêm thông tin SEO dạng JSON; chụp toàn trang seo.png.
 * - search: tìm Google (hl=vi), in tối đa 10 kết quả; chụp search.png.
 * Thư mục ảnh mặc định: /tmp/debug-browser. Chạy bằng Node 22 hoặc 24.
 */
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright-core'

const USAGE = `Cách dùng: node scripts/debug-browser.mjs <page|seo|search> <url|từ khóa> [--out thư-mục]`
const MODES = ['page', 'seo', 'search']
const MAX_ITEMS = 10

function parseArgs(argv) {
  const rest = []
  let out = '/tmp/debug-browser'
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') {
      out = argv[++i]
      if (!out) return null
    } else rest.push(argv[i])
  }
  const [mode, ...target] = rest
  if (!MODES.includes(mode) || target.length === 0) return null
  return { mode, target: target.join(' '), out }
}

const args = parseArgs(process.argv.slice(2))
if (!args) {
  console.error(USAGE)
  process.exit(2)
}

function printList(label, items) {
  console.log(`${label}: ${items.length}`)
  items.slice(0, MAX_ITEMS).forEach((item, i) => console.log(`  ${i + 1}. ${item}`))
  if (items.length > MAX_ITEMS) console.log(`  ... và ${items.length - MAX_ITEMS} mục nữa`)
}

async function openAndReport(page, url, shotPath, fullPage) {
  const consoleIssues = []
  const failedRequests = []
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') {
      consoleIssues.push(`[${m.type()}] ${m.text()}`)
    }
  })
  page.on('pageerror', (e) => consoleIssues.push(`[pageerror] ${e.message}`))
  page.on('requestfailed', (r) =>
    failedRequests.push(`${r.method()} ${r.url()} - ${r.failure()?.errorText ?? 'thất bại'}`),
  )
  page.on('response', (r) => {
    if (r.status() >= 400) failedRequests.push(`${r.request().method()} ${r.url()} - HTTP ${r.status()}`)
  })
  const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 })
  console.log(`Trạng thái HTTP: ${response ? response.status() : 'không có phản hồi'}`)
  console.log(`URL cuối: ${page.url()}`)
  printList('Lỗi/cảnh báo console', consoleIssues)
  printList('Request thất bại hoặc HTTP >= 400', failedRequests)
  await page.screenshot({ path: shotPath, fullPage })
  console.log(`Ảnh chụp: ${shotPath}`)
}

async function collectSeo(page) {
  return page.evaluate(() => {
    const meta = (sel) => document.querySelector(sel)?.getAttribute('content') ?? null
    const og = {}
    document.querySelectorAll('meta[property^="og:"]').forEach((m) => {
      og[m.getAttribute('property')] = m.getAttribute('content')
    })
    return {
      title: document.title,
      description: meta('meta[name="description"]'),
      robots: meta('meta[name="robots"]'),
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
      lang: document.documentElement.getAttribute('lang'),
      viewport: meta('meta[name="viewport"]'),
      h1: [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()),
      openGraph: og,
      jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) =>
        s.textContent.trim().slice(0, 200),
      ),
      imagesMissingAlt: [...document.querySelectorAll('img')].filter((i) => !i.hasAttribute('alt')).length,
      totalLinks: document.querySelectorAll('a').length,
    }
  })
}

async function runSearch(page, keyword, shotPath) {
  await page.goto(`https://www.google.com/search?q=${encodeURIComponent(keyword)}&hl=vi`, {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  })
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
  await page.screenshot({ path: shotPath })
  console.log(`Ảnh chụp: ${shotPath}`)
  const url = page.url()
  const blocked =
    /sorry|consent/.test(url) ||
    (await page.locator('#captcha-form, iframe[src*="recaptcha"]').count()) > 0
  if (blocked) {
    console.log('Google chặn trình duyệt headless (CAPTCHA hoặc màn hình đồng ý). Không lấy được kết quả.')
    return
  }
  const results = await page.evaluate((max) => {
    const out = []
    document.querySelectorAll('div#search a h3').forEach((h3) => {
      const a = h3.closest('a')
      if (a && out.length < max) out.push({ title: h3.textContent.trim(), url: a.href })
    })
    return out
  }, MAX_ITEMS)
  console.log(JSON.stringify(results, null, 2))
}

let browser
try {
  await mkdir(args.out, { recursive: true })
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ locale: 'vi-VN', viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  if (args.mode === 'search') {
    await runSearch(page, args.target, path.join(args.out, 'search.png'))
  } else if (args.mode === 'seo') {
    await openAndReport(page, args.target, path.join(args.out, 'seo.png'), true)
    console.log(JSON.stringify(await collectSeo(page), null, 2))
  } else {
    await openAndReport(page, args.target, path.join(args.out, 'page.png'), false)
  }
} catch (err) {
  console.error(`Lỗi: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
  process.exitCode = 1
} finally {
  if (browser) await browser.close()
}
