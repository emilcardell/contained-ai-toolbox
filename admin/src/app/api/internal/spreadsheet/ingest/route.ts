import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import pool from '@/lib/db';

export const maxDuration = 120;

const PARSER_URL  = (process.env.PARSER_URL           ?? 'http://spreadsheet-mcp:8090').replace(/\/$/, '');
const LLM_BASE    = (process.env.LLM_BASE_URL          ?? 'https://chat.example.com/v1').replace(/\/$/, '');
const LLM_MODEL   =  process.env.LLM_MODEL             ?? 'default';
const EMBED_BASE  = (process.env.EMBEDDINGS_BASE_URL   ?? 'https://embed.example.com/v1').replace(/\/$/, '');
const EMBED_MODEL =  process.env.EMBEDDINGS_MODEL      ?? 'bge-m3';
const QDRANT_URL  = (process.env.QDRANT_URL            ?? 'http://qdrant:6333').replace(/\/$/, '');
const QDRANT_COL  = 'spreadsheets-meta';

function checkAuth(req: NextRequest): boolean {
    const key = req.headers.get('x-internal-key');
    return !!key && key === (process.env.N8N_API_KEY ?? '');
}

async function ensureQdrantCollection(): Promise<void> {
    const check = await fetch(`${QDRANT_URL}/collections/${QDRANT_COL}`);
    if (check.status === 404) {
        await fetch(`${QDRANT_URL}/collections/${QDRANT_COL}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ vectors: { size: 1024, distance: 'Cosine' } }),
        });
    }
}

export async function POST(request: NextRequest) {
    if (!checkAuth(request)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: { collectionId: string; slug: string; filename: string; incomingPath: string };
    try { body = await request.json(); }
    catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const { collectionId, slug, filename, incomingPath } = body;
    if (!slug || !filename || !incomingPath) {
        return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    try {
        // 1. Read file and send to parse sidecar
        const fileBuffer = await readFile(incomingPath);
        const parseRes = await fetch(`${PARSER_URL}/parse`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename, base64: fileBuffer.toString('base64') }),
        });
        if (!parseRes.ok) throw new Error(`Parse failed (${parseRes.status}): ${await parseRes.text()}`);

        const parsed = await parseRes.json() as {
            filename: string;
            sha256: string;
            byte_size: number;
            sheets: Record<string, Record<string, unknown>[]>;
            profile: {
                row_count_total: number;
                sheets: { name: string; row_count: number; columns: { name: string; type: string; samples: unknown[] }[] }[];
            };
        };

        // 2. Build compact schema description for the LLM
        const schemaLines = parsed.profile.sheets.map((s) =>
            `Sheet "${s.name}": ${s.row_count} rows | ` +
            s.columns.map((c) => `${c.name} (${c.type})`).join(', ')
        );
        const schemaText = schemaLines.join('\n');

        // 3. Generate LLM summary
        const llmRes = await fetch(`${LLM_BASE}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-anything' },
            body: JSON.stringify({
                model: LLM_MODEL,
                messages: [{
                    role: 'user',
                    content: `Summarise this spreadsheet in 2-3 sentences for semantic search. Focus on what data it contains and its likely use case. Reply with only the summary.\n\nFile: ${filename}\n${schemaText}`,
                }],
                max_tokens: 200,
                temperature: 0,
            }),
        });
        if (!llmRes.ok) throw new Error(`LLM summary failed (${llmRes.status}): ${await llmRes.text()}`);
        const llmData = await llmRes.json() as { choices: { message: { content: string } }[] };
        const summary = llmData.choices[0].message.content.trim();

        // 4. Embed the summary
        const embedRes = await fetch(`${EMBED_BASE}/embeddings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-anything' },
            body: JSON.stringify({ model: EMBED_MODEL, input: summary }),
        });
        if (!embedRes.ok) throw new Error(`Embed failed (${embedRes.status}): ${await embedRes.text()}`);
        const embedData = await embedRes.json() as { data: { embedding: number[] }[] };
        const vector = embedData.data[0].embedding;

        // 5. Upsert into Postgres
        const { rows } = await pool.query<{ id: string }>(
            `INSERT INTO spreadsheets (assignment, filename, sha256, download_path, sheets, profile, metadata)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb)
             ON CONFLICT (assignment, filename) DO UPDATE SET
               sha256        = EXCLUDED.sha256,
               sheets        = EXCLUDED.sheets,
               profile       = EXCLUDED.profile,
               metadata      = EXCLUDED.metadata,
               uploaded_at   = now()
             RETURNING id`,
            [slug, filename, parsed.sha256, `${slug}/${filename}`,
             JSON.stringify(parsed.sheets), JSON.stringify(parsed.profile), JSON.stringify({ summary })],
        );
        const spreadsheetId = rows[0].id;

        // 6. Ensure Qdrant collection exists, then upsert the point
        await ensureQdrantCollection();
        const qdrantRes = await fetch(`${QDRANT_URL}/collections/${QDRANT_COL}/points?wait=true`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                points: [{
                    id: spreadsheetId,
                    vector,
                    payload: { spreadsheet_id: spreadsheetId, assignment: slug, filename, download_path: `${slug}/${filename}`, summary },
                }],
            }),
        });
        if (!qdrantRes.ok) throw new Error(`Qdrant upsert failed (${qdrantRes.status}): ${await qdrantRes.text()}`);

        return NextResponse.json({ ok: true, spreadsheetId, collectionId });
    } catch (err) {
        console.error('[ingest/spreadsheet]', err);
        return NextResponse.json({ error: String((err as Error).message ?? err) }, { status: 500 });
    }
}
