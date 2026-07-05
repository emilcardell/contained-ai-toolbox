import { NextRequest, NextResponse } from 'next/server';
import { readFile, stat } from 'fs/promises';
import path from 'path';

const SHEET_PROCESSED = process.env.SPREADSHEET_PROCESSED_PATH ?? '/data/spreadsheets/processed';

const CONTENT_TYPES: Record<string, string> = {
    '.csv': 'text/csv',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.xls': 'application/vnd.ms-excel',
};

function getToken(req: NextRequest) {
    return req.cookies.get('session')?.value ?? null;
}

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ path: string[] }> },
) {
    const t = getToken(request);
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { path: segments } = await params;
    if (!segments || segments.length !== 2) {
        return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
    }

    const [slug, filename] = segments;

    if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) {
        return NextResponse.json({ error: 'Invalid slug' }, { status: 400 });
    }

    const ext = path.extname(filename).toLowerCase();
    if (!CONTENT_TYPES[ext] || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
        return NextResponse.json({ error: 'Invalid filename' }, { status: 400 });
    }

    const filePath = path.join(SHEET_PROCESSED, slug, filename);

    // Ensure resolved path stays within the processed directory
    if (!path.resolve(filePath).startsWith(path.resolve(SHEET_PROCESSED) + path.sep)) {
        return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
    }

    try {
        const info = await stat(filePath);
        if (!info.isFile()) return NextResponse.json({ error: 'Not found' }, { status: 404 });

        const buffer = await readFile(filePath);
        return new NextResponse(buffer, {
            headers: {
                'Content-Type': CONTENT_TYPES[ext],
                'Content-Disposition': `attachment; filename="${filename}"`,
                'Content-Length': String(info.size),
            },
        });
    } catch {
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
}
