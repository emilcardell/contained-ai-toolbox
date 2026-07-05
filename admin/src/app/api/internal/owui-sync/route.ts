// Called by n8n after successfully processing a spreadsheet.
// No external auth needed — only reachable within the Docker network.
import { NextRequest, NextResponse } from 'next/server';
import { writeFile, mkdir, readFile } from 'fs/promises';
import path from 'path';
import {
    serviceToken,
    findOrCreateKnowledge,
    uploadKnowledgeFile,
    addFileToKnowledge,
    removeFileFromKnowledge,
    deleteKnowledgeFile,
} from '@/lib/owui';

const SHEET_PROCESSED = process.env.SPREADSHEET_PROCESSED_PATH ?? '/data/spreadsheets/processed';

interface SidecarIndex { collection_id: string; files: Record<string, string> }

async function loadSidecar(p: string): Promise<SidecarIndex> {
    try { return JSON.parse(await readFile(p, 'utf-8')) as SidecarIndex; } catch { return { collection_id: '', files: {} }; }
}
async function saveSidecar(p: string, idx: SidecarIndex): Promise<void> {
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, JSON.stringify(idx, null, 2));
}

interface Body {
    assignment: string;
    filename: string;
    metadata?: { summary?: string; topics?: string[]; suggested_questions?: string[] };
    profile?: { sheets?: { name: string; row_count: number; columns: { name: string }[] }[] };
}

function buildMarkdown(body: Body): string {
    const { assignment, filename, metadata: meta = {}, profile = {} } = body;
    const sheets = (profile.sheets ?? [])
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

export async function POST(request: NextRequest) {
    const token = serviceToken();
    if (!token) return NextResponse.json({ ok: false, reason: 'OWUI_API_KEY not configured' });

    let body: Body;
    try { body = await request.json() as Body; } catch {
        return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const { assignment, filename } = body;
    if (!assignment || !filename) return NextResponse.json({ error: 'assignment and filename required' }, { status: 400 });

    try {
        const collectionId = await findOrCreateKnowledge(`spreadsheets:${assignment}`, `Spreadsheet collection: ${assignment}`, token);
        if (!collectionId) return NextResponse.json({ ok: false, reason: 'Could not create OWUI collection' });

        const sidecarPath = path.join(SHEET_PROCESSED, assignment, '.owui-sync.json');
        const idx = await loadSidecar(sidecarPath);
        idx.collection_id = collectionId;

        const oldId = idx.files[filename];
        if (oldId) {
            await removeFileFromKnowledge(collectionId, oldId, token);
            await deleteKnowledgeFile(oldId, token);
        }

        const md = buildMarkdown(body);
        const owuiName = `${assignment}__${filename.replace(/\.[^.]+$/, '')}.md`;
        const fileId = await uploadKnowledgeFile(owuiName, md, token);
        if (!fileId) return NextResponse.json({ ok: false, reason: 'Upload to OWUI failed' });

        await addFileToKnowledge(collectionId, fileId, token);
        idx.files[filename] = fileId;
        await saveSidecar(sidecarPath, idx);

        return NextResponse.json({ ok: true, fileId, collectionId });
    } catch (err) {
        return NextResponse.json({ ok: false, reason: String((err as Error).message ?? err) });
    }
}
