import { NextRequest, NextResponse } from 'next/server';

const OWUI = process.env.OWUI_INTERNAL_URL ?? 'http://openwebui:8080';

export async function DELETE(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    // Validate id looks like a UUID to prevent path injection
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
        return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
    }

    try {
        const res = await fetch(`${OWUI}/api/v1/knowledge/${id}/delete`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${t}` },
        });
        if (!res.ok) return NextResponse.json({ error: 'Failed to delete collection' }, { status: res.status });
        return NextResponse.json({ ok: true });
    } catch {
        return NextResponse.json({ error: 'Could not reach Open WebUI' }, { status: 502 });
    }
}
