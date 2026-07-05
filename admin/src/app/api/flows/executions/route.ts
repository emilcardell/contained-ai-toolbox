import { NextRequest, NextResponse } from 'next/server';

const N8N = process.env.N8N_INTERNAL_URL ?? 'http://n8n:5678';
const N8N_KEY = process.env.N8N_API_KEY ?? '';

export async function GET(request: NextRequest) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!N8N_KEY) return NextResponse.json({ error: 'N8N_API_KEY not configured' }, { status: 503 });

    try {
        const res = await fetch(`${N8N}/api/v1/executions?limit=50&includeData=false`, {
            headers: { 'X-N8N-API-KEY': N8N_KEY },
        });
        if (!res.ok) return NextResponse.json({ error: 'n8n returned an error' }, { status: res.status });
        const body = await res.json() as { data: unknown[] };
        return NextResponse.json(body.data ?? []);
    } catch {
        return NextResponse.json({ error: 'Could not reach n8n' }, { status: 502 });
    }
}
