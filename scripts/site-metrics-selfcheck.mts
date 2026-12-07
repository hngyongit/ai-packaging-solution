/**
 * Self-check cho bộ lọc đường dẫn tính lượt truy cập.
 * Chạy: npx tsx scripts/site-metrics-selfcheck.mts
 */
import assert from 'node:assert'

const { isPublicPagePath, isRscRequest } = await import('../src/lib/data/site-metrics.ts')

// 1) Trang public được đếm
for (const p of ['/', '/shop', '/consultation', '/consultation/result', '/order', '/pricing']) {
  assert.strictEqual(isPublicPagePath(p), true, `${p} phải được đếm`)
}

// 2) Không đếm: auth, staff, api, asset, và prefix lạc (/ordering ≠ /order)
for (const p of [
  '/dashboard',
  '/dashboard/orders',
  '/staff',
  '/staff/products',
  '/api/products',
  '/login',
  '/ordering',
  '/about-us',
]) {
  assert.strictEqual(isPublicPagePath(p), false, `${p} không được đếm`)
}

console.log('OK — isPublicPagePath')

// 3) Request RSC (client nav + Link prefetch) không được tính là lượt mở trang
const req = (headers: Record<string, string>, search = '') =>
  ({
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    nextUrl: { searchParams: new URLSearchParams(search) },
  }) as never

for (const r of [
  req({ 'next-router-state-tree': '%5B%5D' }),
  req({ 'next-router-state-tree': 'null' }),
  req({}, '_rsc=1p9q'),
]) {
  assert.strictEqual(isRscRequest(r), true, 'request RSC phải bị loại')
}

for (const r of [req({}), req({ referer: 'http://localhost:3000/shop' })]) {
  assert.strictEqual(isRscRequest(r), false, `${JSON.stringify(r)} phải được đếm`)
}

console.log('OK — isRscRequest')
