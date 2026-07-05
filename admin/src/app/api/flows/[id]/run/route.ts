import { NextRequest, NextResponse } from 'next/server';

const N8N = (process.env.N8N_INTERNAL_URL ?? 'http://n8n:5678').replace(/\/$/, '');
const N8N_KEY = process.env.N8N_API_KEY ?? '';

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!N8N_KEY) return NextResponse.json({ error: 'N8N_API_KEY not configured' }, { status: 503 });

    const { id } = await params;
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

    try {
        const res = await fetch(`${N8N}/api/v1/workflows/${id}/run`, {
            method: 'POST',
            headers: { 'X-N8N-API-KEY': N8N_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
        });
        const body = await res.json() as { executionId?: string; message?: string };
        if (!res.ok) return NextResponse.json({ error: body.message ?? 'n8n error' }, { status: res.status });
        return NextResponse.json({ ok: true, executionId: body.executionId });
    } catch {
        return NextResponse.json({ error: 'Could not reach n8n' }, { status: 502 });
    }
}
