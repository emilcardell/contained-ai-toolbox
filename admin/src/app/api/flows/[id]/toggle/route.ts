import { NextRequest, NextResponse } from 'next/server';

const N8N = process.env.N8N_INTERNAL_URL ?? 'http://n8n:5678';
const N8N_KEY = process.env.N8N_API_KEY ?? '';

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    if (!N8N_KEY) {
        return NextResponse.json({ error: 'N8N_API_KEY not configured' }, { status: 503 });
    }

    const { id } = await params;
    // Basic id validation
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
        return NextResponse.json({ error: 'Invalid workflow id' }, { status: 400 });
    }

    const { active } = await request.json();
    const action = active ? 'activate' : 'deactivate';

    try {
        const res = await fetch(`${N8N}/api/v1/workflows/${id}/${action}`, {
            method: 'POST',
            headers: { 'X-N8N-API-KEY': N8N_KEY },
        });
        if (!res.ok) return NextResponse.json({ error: `Failed to ${action} workflow` }, { status: res.status });
        return NextResponse.json({ ok: true });
    } catch {
        return NextResponse.json({ error: 'Could not reach n8n' }, { status: 502 });
    }
}
