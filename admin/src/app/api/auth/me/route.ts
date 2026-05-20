import { NextRequest, NextResponse } from 'next/server';

const OWUI = process.env.OWUI_INTERNAL_URL ?? 'http://openwebui:8080';

export async function GET(request: NextRequest) {
    const token = request.cookies.get('session')?.value;
    if (!token) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let res: Response;
    try {
        res = await fetch(`${OWUI}/api/v1/auths/`, {
            headers: { Authorization: `Bearer ${token}` },
        });
    } catch {
        return NextResponse.json({ error: 'Could not reach Open WebUI' }, { status: 502 });
    }

    if (!res.ok) {
        return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
    }

    const data = await res.json();
    return NextResponse.json({ email: data.email, role: data.role });
}
