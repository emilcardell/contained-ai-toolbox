import { NextRequest, NextResponse } from 'next/server';
import { getCollection, softDeleteCollection, auditLog } from '@/lib/collections';
import { stopQuartzContainer } from '@/lib/docker';
import { readdir, rm } from 'fs/promises';
import path from 'path';

const OWUI = process.env.OWUI_INTERNAL_URL ?? 'http://openwebui:8080';
const PDF_PROCESSED = process.env.PDF_PROCESSED_PATH ?? '/data/pdfs/processed';
const PDF_INCOMING = process.env.PDF_INCOMING_PATH ?? '/data/pdfs/incoming';
const SHEET_PROCESSED = process.env.SPREADSHEET_PROCESSED_PATH ?? '/data/spreadsheets/processed';
const SHEET_INCOMING = process.env.SPREADSHEET_INCOMING_PATH ?? '/data/spreadsheets/incoming';
const RESEARCH_BASE = process.env.RESEARCH_DATA_PATH ?? '/data/research';

function getToken(req: NextRequest) {
    return req.cookies.get('session')?.value ?? null;
}

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const t = getToken(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

    try {
        const col = await getCollection(id);
        if (!col) return NextResponse.json({ error: 'Not found' }, { status: 404 });
        return NextResponse.json(col);
    } catch {
        return NextResponse.json({ error: 'Database error' }, { status: 500 });
    }
}

export async function DELETE(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const t = getToken(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

    let body: { confirm?: string } = {};
    try { body = await request.json(); } catch { /* no body is ok */ }

    try {
        const col = await getCollection(id);
        if (!col) return NextResponse.json({ error: 'Not found' }, { status: 404 });

        if (body.confirm !== col.name) {
            return NextResponse.json({ error: 'Confirmation name does not match' }, { status: 422 });
        }

        // Type-specific teardown
        if (col.type === 'pdf') {
            if (col.owui_id) {
                await fetch(`${OWUI}/api/v1/knowledge/${col.owui_id}/delete`, {
                    method: 'DELETE',
                    headers: { Authorization: `Bearer ${t}` },
                }).catch(() => { /* non-fatal: OWUI may be down */ });
            }
            await rmDir(path.join(PDF_INCOMING, col.slug));
            await rmDir(path.join(PDF_PROCESSED, col.slug));
        }

        if (col.type === 'spreadsheet') {
            await rmDir(path.join(SHEET_INCOMING, col.slug));
            await rmDir(path.join(SHEET_PROCESSED, col.slug));
            // Qdrant points filtered by assignment slug are left for the n8n purge flow
        }

        if (col.type === 'research') {
            await stopQuartzContainer(col.slug).catch(() => { /* non-fatal */ });
            await rmDir(path.join(RESEARCH_BASE, col.slug));
        }

        await softDeleteCollection(id);
        await auditLog('collection.delete', null, { id, name: col.name, type: col.type });
        return NextResponse.json({ ok: true });
    } catch {
        return NextResponse.json({ error: 'Internal error' }, { status: 500 });
    }
}

async function rmDir(dir: string): Promise<void> {
    try {
        await readdir(dir);
        await rm(dir, { recursive: true, force: true });
    } catch {
        // directory doesn't exist — that's fine
    }
}
