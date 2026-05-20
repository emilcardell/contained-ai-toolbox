import { NextRequest, NextResponse } from 'next/server';
import { listKnowledge } from '@/lib/owui';

const OWUI = process.env.OWUI_INTERNAL_URL ?? 'http://openwebui:8080';

function token(req: NextRequest) {
    return req.cookies.get('session')?.value ?? null;
}

// List all knowledge collections
export async function GET(request: NextRequest) {
    const t = token(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    try {
        const collections = await listKnowledge(t);
        return NextResponse.json(collections);
    } catch {
        return NextResponse.json({ error: 'Could not reach Open WebUI' }, { status: 502 });
    }
}

// Create a new knowledge collection
export async function POST(request: NextRequest) {
    const t = token(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { name, description } = await request.json();
    if (!name?.trim()) {
        return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }

    try {
        const res = await fetch(`${OWUI}/api/v1/knowledge/create`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${t}`,
            },
            body: JSON.stringify({ name: name.trim(), description: description?.trim() ?? '' }),
        });
        if (!res.ok) return NextResponse.json({ error: 'Failed to create collection' }, { status: res.status });
        return NextResponse.json(await res.json(), { status: 201 });
    } catch {
        return NextResponse.json({ error: 'Could not reach Open WebUI' }, { status: 502 });
    }
}
