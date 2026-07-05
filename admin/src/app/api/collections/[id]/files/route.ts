import { NextRequest, NextResponse } from 'next/server';
import { getCollection } from '@/lib/collections';
import { readdir, writeFile, mkdir, stat, chmod } from 'fs/promises';
import path from 'path';

const PDF_INCOMING = process.env.PDF_INCOMING_PATH ?? '/data/pdfs/incoming';
const PDF_PROCESSED = process.env.PDF_PROCESSED_PATH ?? '/data/pdfs/processed';
const SHEET_INCOMING = process.env.SPREADSHEET_INCOMING_PATH ?? '/data/spreadsheets/incoming';
const SHEET_PROCESSED = process.env.SPREADSHEET_PROCESSED_PATH ?? '/data/spreadsheets/processed';
const RESEARCH_BASE = process.env.RESEARCH_DATA_PATH ?? '/data/research';

const ALLOWED_SHEET_EXT = new Set(['.xlsx', '.xls', '.csv']);
export const maxDuration = 60;

function getToken(req: NextRequest) {
    return req.cookies.get('session')?.value ?? null;
}

function collectionRoot(type: string, slug: string): { incoming: string; processed: string } | { dir: string } {
    if (type === 'pdf') return { incoming: path.join(PDF_INCOMING, slug), processed: path.join(PDF_PROCESSED, slug) };
    if (type === 'spreadsheet') return { incoming: path.join(SHEET_INCOMING, slug), processed: path.join(SHEET_PROCESSED, slug) };
    return { dir: path.join(RESEARCH_BASE, slug) };
}

// ── GET — list files in the collection ────────────────────────────────────────

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const t = getToken(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

    const col = await getCollection(id).catch(() => null);
    if (!col) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    try {
        const roots = collectionRoot(col.type, col.slug);
        const files: { filename: string; status: string; mtime: number; size: number }[] = [];

        if ('dir' in roots) {
            // research: flat md files in the directory
            const entries = await readdir(roots.dir, { withFileTypes: true }).catch(() => []);
            for (const e of entries) {
                if (!e.isFile()) continue;
                const info = await stat(path.join(roots.dir, e.name)).catch(() => null);
                files.push({
                    filename: e.name,
                    status: 'done',
                    mtime: info ? info.mtimeMs : 0,
                    size: info ? info.size : 0,
                });
            }
        } else {
            // pdf / spreadsheet: scan incoming + processed folders and deduplicate by filename
            const seen = new Map<string, { filename: string; status: string; mtime: number; size: number }>();
            for (const [dir, status] of [[roots.incoming, 'queued'], [roots.processed, 'done']] as const) {
                const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
                for (const e of entries) {
                    if (!e.isFile()) continue;
                    const info = await stat(path.join(dir, e.name)).catch(() => null);
                    seen.set(e.name, {
                        filename: e.name,
                        status,
                        mtime: info ? info.mtimeMs : 0,
                        size: info ? info.size : 0,
                    });
                }
            }
            files.push(...Array.from(seen.values()));
        }

        files.sort((a, b) => b.mtime - a.mtime);
        return NextResponse.json(files);
    } catch {
        return NextResponse.json({ error: 'Could not list files' }, { status: 500 });
    }
}

// ── POST — upload a file into the collection ──────────────────────────────────

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const t = getToken(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

    const col = await getCollection(id).catch(() => null);
    if (!col) return NextResponse.json({ error: 'Collection not found' }, { status: 404 });

    let formData: FormData;
    try { formData = await request.formData(); } catch {
        return NextResponse.json({ error: 'Invalid multipart body' }, { status: 400 });
    }

    const file = formData.get('file') as File | null;
    if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 });

    const ext = path.extname(file.name).toLowerCase();

    if (col.type === 'pdf' && ext !== '.pdf') {
        return NextResponse.json({ error: 'Only .pdf files are accepted in PDF collections' }, { status: 415 });
    }
    if (col.type === 'spreadsheet' && !ALLOWED_SHEET_EXT.has(ext)) {
        return NextResponse.json({ error: 'Only .xlsx, .xls, or .csv files are accepted in spreadsheet collections' }, { status: 415 });
    }
    if (col.type === 'research' && ext !== '.md') {
        return NextResponse.json({ error: 'Only .md files can be uploaded directly; use the MCP tools for richer editing' }, { status: 415 });
    }

    const safeName = path.basename(file.name).replace(/[^a-zA-Z0-9\-_.]/g, '_');
    if (!safeName || safeName === '_') return NextResponse.json({ error: 'Invalid filename' }, { status: 400 });

    const roots = collectionRoot(col.type, col.slug);
    const destDir = 'dir' in roots ? roots.dir : roots.incoming;

    await mkdir(destDir, { recursive: true });
    await chmod(destDir, 0o777).catch(() => {}); // may fail on pre-existing root-owned dirs
    const buffer = Buffer.from(await file.arrayBuffer());
    await writeFile(path.join(destDir, safeName), buffer);
    await chmod(path.join(destDir, safeName), 0o666).catch(() => {});

    // Trigger n8n ingest webhook for PDF and spreadsheet types (fire-and-forget)
    if (col.type !== 'research' && 'processed' in roots) {
        const n8nUrl = (process.env.N8N_INTERNAL_URL ?? 'http://n8n:5678').replace(/\/$/, '');
        const hook = col.type === 'pdf' ? 'pdf-ingest' : 'spreadsheet-ingest';
        fetch(`${n8nUrl}/webhook/${hook}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                collectionId: col.id,
                slug: col.slug,
                owuiId: col.owui_id ?? null,
                filename: safeName,
                incomingPath: path.join(destDir, safeName),
                processedDir: roots.processed,
            }),
        }).catch(() => { /* non-fatal — n8n may not be running or workflow inactive */ });
    }

    return NextResponse.json({ ok: true, filename: safeName });
}
