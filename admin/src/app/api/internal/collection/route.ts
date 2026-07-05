import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';

function checkAuth(req: NextRequest): boolean {
    const key = req.headers.get('x-internal-key');
    return !!key && key === (process.env.N8N_API_KEY ?? '');
}

export async function GET(request: NextRequest) {
    if (!checkAuth(request)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const slug = request.nextUrl.searchParams.get('slug');
    if (!slug) return NextResponse.json({ error: 'slug is required' }, { status: 400 });

    const { rows } = await pool.query<{ id: string; owui_id: string | null; type: string; name: string }>(
        `SELECT id, owui_id, type, name FROM collections WHERE slug = $1 AND deleted_at IS NULL LIMIT 1`,
        [slug],
    );

    if (rows.length === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const col = rows[0];
    return NextResponse.json({ id: col.id, owuiId: col.owui_id, type: col.type, name: col.name });
}
