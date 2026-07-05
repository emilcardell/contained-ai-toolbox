import { NextRequest, NextResponse } from 'next/server';
import { listCollections, createCollection, toSlug, type CollectionType, auditLog } from '@/lib/collections';
import { mkdir, chmod } from 'fs/promises';
import path from 'path';
import pool from '@/lib/db';

const OWUI = process.env.OWUI_INTERNAL_URL ?? 'http://openwebui:8080';
const PDF_BASE = process.env.PDF_INCOMING_PATH ?? '/data/pdfs/incoming';
const SHEET_BASE = process.env.SPREADSHEET_INCOMING_PATH ?? '/data/spreadsheets/incoming';
const RESEARCH_BASE = process.env.RESEARCH_DATA_PATH ?? '/data/research';
const RESEARCH_URL_BASE = (process.env.RESEARCH_URL_BASE ?? 'https://research.example.com').replace(/\/$/, '');

function getToken(req: NextRequest) {
    return req.cookies.get('session')?.value ?? null;
}

export async function GET(request: NextRequest) {
    const t = getToken(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const type = request.nextUrl.searchParams.get('type') as CollectionType | null;
    try {
        const cols = await listCollections(type ?? undefined);
        return NextResponse.json(cols);
    } catch {
        return NextResponse.json({ error: 'Database error' }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const t = getToken(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    let body: { name?: string; description?: string; type?: string };
    try { body = await request.json(); } catch {
        return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const { name, description = '', type } = body;
    if (!name?.trim()) return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    if (!type || !['pdf', 'spreadsheet', 'research'].includes(type)) {
        return NextResponse.json({ error: 'type must be pdf, spreadsheet, or research' }, { status: 400 });
    }

    const slug = toSlug(name.trim());
    if (!slug) return NextResponse.json({ error: 'Name produces an empty slug' }, { status: 400 });

    try {
        if (type === 'pdf') {
            // Create the OWUI Knowledge collection first
            const owuiRes = await fetch(`${OWUI}/api/v1/knowledge/create`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
                body: JSON.stringify({ name: name.trim(), description: description.trim() }),
            });
            if (!owuiRes.ok) return NextResponse.json({ error: 'Failed to create OWUI knowledge collection' }, { status: 502 });
            const owuiData = await owuiRes.json() as { id: string };

            await mkdir(path.join(PDF_BASE, slug), { recursive: true });
            await chmod(path.join(PDF_BASE, slug), 0o777);
            const col = await createCollection(name.trim(), slug, description, 'pdf', owuiData.id);
            await auditLog('collection.create', null, { id: col.id, name: col.name, type: 'pdf' });
            return NextResponse.json(col, { status: 201 });
        }

        if (type === 'spreadsheet') {
            const owuiRes = await fetch(`${OWUI}/api/v1/knowledge/create`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
                body: JSON.stringify({ name: `spreadsheets:${slug}`, description: description.trim() || `Spreadsheet collection: ${name.trim()}` }),
            }).catch(() => null);
            const owuiId = owuiRes?.ok ? ((await owuiRes.json()) as { id?: string }).id ?? null : null;

            await mkdir(path.join(SHEET_BASE, slug), { recursive: true });
            await chmod(path.join(SHEET_BASE, slug), 0o777);
            const col = await createCollection(name.trim(), slug, description, 'spreadsheet', owuiId ?? undefined);
            await auditLog('collection.create', null, { id: col.id, name: col.name, type: 'spreadsheet' });
            return NextResponse.json(col, { status: 201 });
        }

        // research
        const researchDir = path.join(RESEARCH_BASE, slug);
        await mkdir(researchDir, { recursive: true });
        await writeResearchStarter(researchDir, name.trim());

        const owuiResR = await fetch(`${OWUI}/api/v1/knowledge/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
            body: JSON.stringify({ name: `research:${slug}`, description: description.trim() || `Research collection: ${name.trim()}` }),
        }).catch(() => null);
        const owuiIdR = owuiResR?.ok ? ((await owuiResR.json()) as { id?: string }).id ?? null : null;

        const quartzUrl = `${RESEARCH_URL_BASE}/${slug}/`;
        const containerName = `quartz-${slug}`;
        const col = await createCollection(name.trim(), slug, description, 'research', owuiIdR ?? undefined);

        await pool.query(
            `INSERT INTO research_meta (collection_id, quartz_url, container_name, starter_applied)
             VALUES ($1, $2, $3, true)`,
            [col.id, quartzUrl, containerName],
        );
        await auditLog('collection.create', null, { id: col.id, name: col.name, type: 'research' });
        return NextResponse.json({ ...col, quartz_url: quartzUrl, container_state: 'pending' }, { status: 201 });

    } catch (err: unknown) {
        const pgErr = err as { code?: string; message?: string };
        if (pgErr.code === '23505') {
            return NextResponse.json({ error: 'A collection with that name already exists' }, { status: 409 });
        }
        console.error('collection create error', err);
        return NextResponse.json({ error: 'Internal error' }, { status: 500 });
    }
}

// ── Research starter content ──────────────────────────────────────────────────

async function writeResearchStarter(dir: string, collectionName: string): Promise<void> {
    const { writeFile, mkdir: mkdirFs } = await import('fs/promises');
    await mkdirFs(path.join(dir, 'sources'), { recursive: true });
    await mkdirFs(path.join(dir, 'investigations'), { recursive: true });

    await writeFile(path.join(dir, 'index.md'), `---
title: ${collectionName}
---

# ${collectionName}

This is a research collection. The chat model can add and edit notes here through its file tools.
You can also drop files directly into this folder via FileBrowser.

## Where things live

- [[about]] — what this collection tracks and who maintains it
- [[conventions]] — naming, tagging, and linking style
- \`sources/\` — one file per primary source
- \`investigations/\` — analysis and synthesis notes
`);

    await writeFile(path.join(dir, 'about.md'), `---
title: About
---

# About this collection

*Edit this file to describe the purpose and scope of ${collectionName}.*

## Goal


## Scope


## Maintainer

`);

    await writeFile(path.join(dir, 'conventions.md'), `---
title: Conventions
---

# Conventions

The model reads this file before creating new notes. Customise it to shape how the collection is built.

## File naming

- Use lowercase kebab-case: \`company-name-2026-q1.md\`
- Date-prefix sources: \`2026-05-interview-notes.md\`

## Wikilinks

Link related notes with \`[[note-name]]\`. The slug is the filename without \`.md\`.

## Frontmatter

Minimal frontmatter is preferred:

\`\`\`yaml
---
title: Note title
tags: [source, interview]
---
\`\`\`

## Sections

Suggested structure for investigation notes:
- **Summary** — 2–3 sentences
- **Key findings** — bulleted
- **Open questions** — what still needs answering
- **Sources** — wikilinks to backing source files
`);
}
