import { NextRequest, NextResponse } from 'next/server';

const OWUI = process.env.OWUI_INTERNAL_URL ?? 'http://openwebui:8080';

export async function POST(request: NextRequest) {
    let body: { email?: string; password?: string };
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const { email, password } = body;
    if (!email || !password) {
        return NextResponse.json({ error: 'Email and password required' }, { status: 400 });
    }

    let owuiRes: Response;
    try {
        owuiRes = await fetch(`${OWUI}/api/v1/auths/signin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password }),
        });
    } catch {
        return NextResponse.json({ error: 'Could not reach Open WebUI' }, { status: 502 });
    }

    if (!owuiRes.ok) {
        return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    const data: { token: string } = await owuiRes.json();
    const token = data.token;

    const response = NextResponse.json({ ok: true });
    response.cookies.set('session', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 60 * 60 * 24 * 7, // 7 days
        path: '/',
    });
    return response;
}
