/**
 * Self-check cho bộ lọc đường dẫn tính lượt truy cập.
 * Chạy: npx tsx scripts/site-metrics-selfcheck.mts
 */
import assert from 'node:assert'

const { isPublicPagePath } = await import('../src/lib/data/site-metrics.ts')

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
