import { NextRequest, NextResponse } from 'next/server';
import { writeFile, mkdir } from 'fs/promises';
import path from 'path';

const SHEET_BASE = process.env.SPREADSHEET_INCOMING_PATH ?? '/data/spreadsheets/incoming';
const ALLOWED_EXT = new Set(['.xlsx', '.xls', '.csv']);
export const maxDuration = 60;

export async function POST(request: NextRequest) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    let formData: FormData;
    try {
        formData = await request.formData();
    } catch {
        return NextResponse.json({ error: 'Invalid multipart body' }, { status: 400 });
    }

    const file = formData.get('file') as File | null;
    const assignment = formData.get('assignment') as string | null;

    if (!file || !assignment) {
        return NextResponse.json({ error: 'Missing file or assignment' }, { status: 400 });
    }

    const ext = path.extname(file.name).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
        return NextResponse.json({ error: 'Only .xlsx, .xls, or .csv files are allowed' }, { status: 415 });
    }

    const safeAssignment = assignment.replace(/[^a-zA-Z0-9\-_]/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
    if (!safeAssignment) {
        return NextResponse.json({ error: 'Invalid assignment name' }, { status: 400 });
    }

    const safeName = path.basename(file.name).replace(/[^a-zA-Z0-9\-_.]/g, '_');
    if (!safeName || safeName === '_') {
        return NextResponse.json({ error: 'Invalid filename' }, { status: 400 });
    }

    const dir = path.join(SHEET_BASE, safeAssignment);
    await mkdir(dir, { recursive: true });

    const buffer = Buffer.from(await file.arrayBuffer());
    await writeFile(path.join(dir, safeName), buffer);

    return NextResponse.json({ ok: true, filename: safeName, assignment: safeAssignment });
}
