import { NextRequest, NextResponse } from 'next/server';
import { readdir } from 'fs/promises';
import { listKnowledge } from '@/lib/owui';

async function scanAssignments(base: string): Promise<string[]> {
    try {
        const entries = await readdir(base, { withFileTypes: true });
        return entries.filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
        return [];
    }
}

export async function GET(request: NextRequest) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const type = request.nextUrl.searchParams.get('type') ?? 'pdf';
    const isPdf = type === 'pdf';

    const dirs = isPdf
        ? [
            process.env.PDF_INCOMING_PATH ?? '/data/pdfs/incoming',
            process.env.PDF_PROCESSED_PATH ?? '/data/pdfs/processed',
            process.env.PDF_FAILED_PATH ?? '/data/pdfs/failed',
        ]
        : [
            process.env.SPREADSHEET_INCOMING_PATH ?? '/data/spreadsheets/incoming',
            process.env.SPREADSHEET_PROCESSED_PATH ?? '/data/spreadsheets/processed',
            process.env.SPREADSHEET_FAILED_PATH ?? '/data/spreadsheets/failed',
        ];

    const [dirResults, collections] = await Promise.all([
        Promise.all(dirs.map((d) => scanAssignments(d))),
        listKnowledge(t),
    ]);

    const knowledgeNames = collections.map((c) => c.name);

    const unique = [
        ...new Set([...dirResults.flat(), ...knowledgeNames]),
    ].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

    return NextResponse.json(unique);
}
