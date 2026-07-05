import { NextRequest, NextResponse } from 'next/server';
import { readdir, readFile, writeFile, mkdir } from 'fs/promises';
import path from 'path';
import { getCollection } from '@/lib/collections';
import pool from '@/lib/db';
import {
    findOrCreateKnowledge,
    uploadKnowledgeFile,
    addFileToKnowledge,
    removeFileFromKnowledge,
    deleteKnowledgeFile,
} from '@/lib/owui';

const SHEET_PROCESSED = process.env.SPREADSHEET_PROCESSED_PATH ?? '/data/spreadsheets/processed';
const RESEARCH_BASE   = process.env.RESEARCH_DATA_PATH ?? '/data/research';

interface SidecarIndex { collection_id: string; files: Record<string, string> }

async function loadSidecar(p: string): Promise<SidecarIndex> {
    try { return JSON.parse(await readFile(p, 'utf-8')) as SidecarIndex; } catch { return { collection_id: '', files: {} }; }
}
async function saveSidecar(p: string, idx: SidecarIndex): Promise<void> {
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, JSON.stringify(idx, null, 2));
}

// ── Spreadsheet backfill ──────────────────────────────────────────────────────

interface SpreadsheetRow {
    filename: string;
    metadata: { summary?: string; topics?: string[]; suggested_questions?: string[] } | null;
    profile: { sheets?: { name: string; row_count: number; columns: { name: string }[] }[] } | null;
}

function buildSpreadsheetMarkdown(filename: string, assignment: string, row: SpreadsheetRow): string {
    const meta = row.metadata ?? {};
    const sheets = (row.profile?.sheets ?? [])
        .map((s) => `- **${s.name}**: ${s.row_count} rows — ${s.columns.map((c) => c.name).join(', ')}`)
        .join('\n');
    return [
        `# ${filename} (${assignment})`,
        '',
        meta.summary ?? '',
        sheets ? `\n## Sheets\n${sheets}` : '',
        (meta.topics ?? []).length ? `\n## Topics\n${meta.topics!.join(', ')}` : '',
        (meta.suggested_questions ?? []).length
            ? `\n## Suggested questions\n${meta.suggested_questions!.map((q) => `- ${q}`).join('\n')}`
            : '',
    ].join('\n').trim();
}

async function syncSpreadsheets(slug: string, token: string): Promise<{ synced: number; errors: number }> {
    const { rows } = await pool.query<SpreadsheetRow>(
        `SELECT filename, metadata, profile FROM spreadsheets WHERE assignment = $1`,
        [slug],
    );

    const collectionName = `spreadsheets:${slug}`;
    const collectionId = await findOrCreateKnowledge(collectionName, `Spreadsheet collection: ${slug}`, token);
    if (!collectionId) return { synced: 0, errors: rows.length };

    const sidecarPath = path.join(SHEET_PROCESSED, slug, '.owui-sync.json');
    const idx = await loadSidecar(sidecarPath);
    idx.collection_id = collectionId;

    let synced = 0; let errors = 0;
    for (const row of rows) {
        try {
            // Remove old file if re-syncing
            const oldId = idx.files[row.filename];
            if (oldId) {
                await removeFileFromKnowledge(collectionId, oldId, token);
                await deleteKnowledgeFile(oldId, token);
            }
            const md = buildSpreadsheetMarkdown(row.filename, slug, row);
            const owuiName = `${slug}__${row.filename.replace(/\.[^.]+$/, '')}.md`;
            const fileId = await uploadKnowledgeFile(owuiName, md, token);
            if (!fileId) { errors++; continue; }
            await addFileToKnowledge(collectionId, fileId, token);
            idx.files[row.filename] = fileId;
            synced++;
        } catch { errors++; }
    }

    await saveSidecar(sidecarPath, idx);
    return { synced, errors };
}

// ── Research backfill ─────────────────────────────────────────────────────────

async function syncResearch(slug: string, token: string): Promise<{ synced: number; errors: number }> {
    const colDir = path.join(RESEARCH_BASE, slug);
    const allFiles = await readdir(colDir, { recursive: true }).catch(() => []) as string[];
    const mdFiles = allFiles.filter((f) => typeof f === 'string' && f.endsWith('.md'));

    const collectionName = `research:${slug}`;
    const collectionId = await findOrCreateKnowledge(collectionName, `Research collection: ${slug}`, token);
    if (!collectionId) return { synced: 0, errors: mdFiles.length };

    const sidecarPath = path.join(colDir, '.owui-sync.json');
    const idx = await loadSidecar(sidecarPath);
    idx.collection_id = collectionId;

    let synced = 0; let errors = 0;
    for (const f of mdFiles) {
        const relPath = f.replace(/\\/g, '/');
        try {
            const oldId = idx.files[relPath];
            if (oldId) {
                await removeFileFromKnowledge(collectionId, oldId, token);
                await deleteKnowledgeFile(oldId, token);
            }
            const content = await readFile(path.join(colDir, relPath), 'utf-8');
            const owuiName = relPath.replace(/\//g, '__');
            const fileId = await uploadKnowledgeFile(owuiName, content, token);
            if (!fileId) { errors++; continue; }
            await addFileToKnowledge(collectionId, fileId, token);
            idx.files[relPath] = fileId;
            synced++;
        } catch { errors++; }
    }

    await saveSidecar(sidecarPath, idx);
    return { synced, errors };
}

// ── Route handler ─────────────────────────────────────────────────────────────

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const token = request.cookies.get('session')?.value;
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

    const col = await getCollection(id).catch(() => null);
    if (!col) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    if (col.type !== 'spreadsheet' && col.type !== 'research') {
        return NextResponse.json({ error: 'Only spreadsheet and research collections can be synced' }, { status: 400 });
    }

    try {
        const result = col.type === 'spreadsheet'
            ? await syncSpreadsheets(col.slug, token)
            : await syncResearch(col.slug, token);

        return NextResponse.json({ ok: true, ...result });
    } catch (err) {
        return NextResponse.json({ error: String((err as Error).message ?? err) }, { status: 500 });
    }
}
