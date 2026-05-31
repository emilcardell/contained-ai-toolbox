import { NextRequest, NextResponse } from 'next/server';

// Paths that don't require a session cookie.
// /api/internal/* is service-to-service (n8n, MCPs) and does its own
// x-internal-key auth, so it must bypass the session-cookie check.
const PUBLIC = ['/login', '/api/auth/login', '/api/internal'];

export function middleware(request: NextRequest) {
    const { pathname } = request.nextUrl;

    if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p + '/'))) {
        return NextResponse.next();
    }

    const token = request.cookies.get('session')?.value;
    if (!token) {
        return NextResponse.redirect(new URL('/login', request.url));
    }

    return NextResponse.next();
}

export const config = {
    // Run on everything except Next.js static assets and images
    matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
