import { NextRequest, NextResponse } from 'next/server';
import { readdir, stat } from 'fs/promises';
import path from 'path';

const PDF_PROCESSED = process.env.PDF_PROCESSED_PATH ?? '/data/pdfs/processed';
const PDF_FAILED = process.env.PDF_FAILED_PATH ?? '/data/pdfs/failed';
const SHEET_PROCESSED = process.env.SPREADSHEET_PROCESSED_PATH ?? '/data/spreadsheets/processed';
const SHEET_FAILED = process.env.SPREADSHEET_FAILED_PATH ?? '/data/spreadsheets/failed';

interface IngestedFile {
    collection: string;
    filename: string;
    mtime: number;
    size: number;
    failed: boolean;
}

async function scanDir(base: string, failed: boolean): Promise<IngestedFile[]> {
    const results: IngestedFile[] = [];
    let collections: import('fs').Dirent[] = [];
    try { collections = await readdir(base, { withFileTypes: true }); } catch { return results; }
    for (const col of collections) {
        if (!col.isDirectory()) continue;
        let files: import('fs').Dirent[] = [];
        try { files = await readdir(path.join(base, col.name), { withFileTypes: true }); } catch { continue; }
        for (const f of files) {
            if (!f.isFile()) continue;
            const info = await stat(path.join(base, col.name, f.name)).catch(() => null);
            results.push({
                collection: col.name,
                filename: f.name,
                mtime: info?.mtimeMs ?? 0,
                size: info?.size ?? 0,
                failed,
            });
        }
    }
    return results;
}

export async function GET(request: NextRequest) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const [pdfOk, pdfFail, sheetOk, sheetFail] = await Promise.all([
        scanDir(PDF_PROCESSED, false),
        scanDir(PDF_FAILED, true),
        scanDir(SHEET_PROCESSED, false),
        scanDir(SHEET_FAILED, true),
    ]);

    const pdf = [...pdfOk, ...pdfFail].sort((a, b) => b.mtime - a.mtime);
    const spreadsheet = [...sheetOk, ...sheetFail].sort((a, b) => b.mtime - a.mtime);

    return NextResponse.json({ pdf, spreadsheet });
}
