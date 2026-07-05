import { NextRequest, NextResponse } from 'next/server';
import { getCollection, auditLog } from '@/lib/collections';
import { startQuartzContainer, stopQuartzContainer, quartzContainerState } from '@/lib/docker';
import { addResearchRoute, removeResearchRoute } from '@/lib/caddy';
import pool from '@/lib/db';

function getToken(req: NextRequest) {
    return req.cookies.get('session')?.value ?? null;
}

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const t = getToken(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

    const col = await getCollection(id).catch(() => null);
    if (!col) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (col.type !== 'research') return NextResponse.json({ error: 'Not a research collection' }, { status: 400 });

    let body: { action?: string } = {};
    try { body = await request.json(); } catch { /* no body */ }
    const { action } = body;

    if (action === 'start') {
        try {
            await pool.query(
                `UPDATE research_meta SET container_state = 'pending', last_error = NULL WHERE collection_id = $1`,
                [id],
            );
            // quartzBaseUrl is the bare hostname Quartz uses for internal link generation
            const quartzBaseUrl = (col.quartz_url ?? '').replace(/^https?:\/\//, '').replace(/\/$/, '');
            await startQuartzContainer(col.slug, quartzBaseUrl);
            await addResearchRoute(col.slug);
            await pool.query(
                `UPDATE research_meta SET container_state = 'running', last_built_at = now() WHERE collection_id = $1`,
                [id],
            );
            await auditLog('quartz.start', null, { collection_id: id, slug: col.slug });
            return NextResponse.json({ ok: true, container_state: 'running' });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await pool.query(
                `UPDATE research_meta SET container_state = 'failed', last_error = $2 WHERE collection_id = $1`,
                [id, msg],
            );
            return NextResponse.json({ error: msg }, { status: 502 });
        }
    }

    if (action === 'stop') {
        try {
            await pool.query(
                `UPDATE research_meta SET container_state = 'stopping' WHERE collection_id = $1`,
                [id],
            );
            await stopQuartzContainer(col.slug);
            await removeResearchRoute(col.slug);
            await pool.query(
                `UPDATE research_meta SET container_state = 'stopped' WHERE collection_id = $1`,
                [id],
            );
            await auditLog('quartz.stop', null, { collection_id: id, slug: col.slug });
            return NextResponse.json({ ok: true, container_state: 'stopped' });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await pool.query(
                `UPDATE research_meta SET container_state = 'failed', last_error = $2 WHERE collection_id = $1`,
                [id, msg],
            );
            return NextResponse.json({ error: msg }, { status: 502 });
        }
    }

    if (action === 'sync') {
        const state = await quartzContainerState(col.slug);
        const dbState = state === 'running' ? 'running' : 'stopped';
        await pool.query(
            `UPDATE research_meta SET container_state = $2 WHERE collection_id = $1`,
            [id, dbState],
        );
        return NextResponse.json({ ok: true, container_state: dbState });
    }

    return NextResponse.json({ error: 'action must be start, stop, or sync' }, { status: 400 });
}
