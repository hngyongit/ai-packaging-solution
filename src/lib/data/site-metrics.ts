/**
 * Site visit counter — server-only (service_role), surfaced on the staff dashboard.
 * bumpPageView is called from middleware, getPageViews from the dashboard page.
 */

import { createAdminClient } from '@/lib/supabase/server'

export const PAGE_VIEWS_KEY = 'page_views'

// Routes counted as a page view: the public site only. Static assets are already
// out of the middleware matcher; auth/staff/api/dashboard traffic is not "khách".
const PUBLIC_PREFIXES = [
  '/about',
  '/consultation',
  '/dieline-lab',
  '/order',
  '/pricing',
  '/shop',
]

export function isPublicPagePath(pathname: string): boolean {
  if (pathname === '/') return true
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

/** Phần request cần để nhận diện RSC — vừa NextRequest, vừa object giả trong self-check. */
type RscProbe = {
  headers: { get(name: string): string | null }
  nextUrl: { searchParams: URLSearchParams }
}

/**
 * Request RSC của App Router: chuyển trang phía client và `<Link prefetch>` bắn tới
 * đúng path trang nhưng có header `Next-Router-State-Tree` / param `_rsc`. Chúng không
 * phải một lượt mở trang → phải loại, nếu không 1 refresh đếm thành 5+.
 */
export function isRscRequest(request: RscProbe): boolean {
  return (
    request.headers.get('next-router-state-tree') !== null ||
    request.nextUrl.searchParams.has('_rsc')
  )
}

export async function bumpPageView(): Promise<void> {
  const admin = await createAdminClient()
  const { error } = await admin.rpc('bump_site_metric', { p_metric_key: PAGE_VIEWS_KEY })
  if (error) {
    // Counter chết thì trang vẫn phải render được — đừng làm hỏng request của khách.
    console.error('[site-metrics] bump failed:', error.message)
  }
}

export async function getPageViews(): Promise<number> {
  const admin = await createAdminClient()

  const { data, error } = await admin
    .from('site_metrics')
    .select('metric_value')
    .eq('metric_key', PAGE_VIEWS_KEY)
    .maybeSingle<{ metric_value: number }>()

  if (error) {
    throw new Error(`Failed to read page views: ${error.message}`)
  }

  return Number(data?.metric_value ?? 0)
}
