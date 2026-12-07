import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getAuthenticatedProfile } from '@/lib/data/profile'
import { bumpPageView, isPublicPagePath, isRscRequest } from '@/lib/data/site-metrics'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { pathname, searchParams } = request.nextUrl

  // Lượt truy cập trang phía khách — đếm trước cả các nhánh redirect bên dưới,
  // vì đây vẫn là một lượt khách mở trang. GET only: POST/HEAD không phải page view.
  // Bỏ qua request RSC (client navigation + Link prefetch): chúng bắn tới đúng
  // path trang nhưng không phải một lượt mở trang thật → 1 refresh = 1 count.
  if (request.method === 'GET' && !isRscRequest(request) && isPublicPagePath(pathname)) {
    await bumpPageView()
  }

  // Resolve authenticated profile (needed for role-based guards)
  const profile = await getAuthenticatedProfile(request)

  // Skip auth check for PayOS callback redirects (cookies may be lost on cross-site redirect)
  const isPayOSCallback = searchParams.get('status') === 'PAID' || searchParams.get('payment') === 'redirected'
  if (isPayOSCallback && pathname.startsWith('/dashboard/orders')) {
    return supabaseResponse
  }

  // Staff routes — require sales/admin role
  if (pathname.startsWith('/staff')) {
    if (!profile || !['sales', 'admin'].includes(profile.role)) {
      const url = request.nextUrl.clone()
      url.pathname = '/dashboard'
      return NextResponse.redirect(url)
    }
  }

  // Protected routes — redirect to login if not authed
  if (!user) {
    if (pathname.startsWith('/dashboard')) {
      const url = request.nextUrl.clone()
      url.pathname = '/login'
      return NextResponse.redirect(url)
    }
  }

  // Guest routes (login, register) — redirect to dashboard if already authed
  if (user) {
    if (pathname.startsWith('/login') || pathname.startsWith('/register')) {
      const url = request.nextUrl.clone()
      url.pathname = '/dashboard'
      return NextResponse.redirect(url)
    }
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
