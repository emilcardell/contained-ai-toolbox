import { NextRequest, NextResponse } from 'next/server';
import { readdir, stat } from 'fs/promises';
import path from 'path';

type JobStatus = 'queued' | 'done' | 'failed';

interface Job {
    filename: string;
    assignment: string;
    status: JobStatus;
    mtime: number;
}

async function scanDir(base: string, status: JobStatus): Promise<Job[]> {
    const jobs: Job[] = [];
    try {
        const assignments = await readdir(base, { withFileTypes: true });
        for (const entry of assignments) {
            if (!entry.isDirectory()) continue;
            const assignmentPath = path.join(base, entry.name);
            try {
                const files = await readdir(assignmentPath, { withFileTypes: true });
                for (const f of files) {
                    if (!f.isFile()) continue;
                    const s = await stat(path.join(assignmentPath, f.name));
                    jobs.push({ filename: f.name, assignment: entry.name, status, mtime: s.mtimeMs });
                }
            } catch {
                // skip unreadable sub-dirs
            }
        }
    } catch {
        // base dir doesn't exist yet — return empty
    }
    return jobs;
}

export async function GET(request: NextRequest) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const type = request.nextUrl.searchParams.get('type') ?? 'pdf';
    const isPdf = type === 'pdf';

    const incoming = isPdf
        ? (process.env.PDF_INCOMING_PATH ?? '/data/pdfs/incoming')
        : (process.env.SPREADSHEET_INCOMING_PATH ?? '/data/spreadsheets/incoming');
    const processed = isPdf
        ? (process.env.PDF_PROCESSED_PATH ?? '/data/pdfs/processed')
        : (process.env.SPREADSHEET_PROCESSED_PATH ?? '/data/spreadsheets/processed');
    const failed = isPdf
        ? (process.env.PDF_FAILED_PATH ?? '/data/pdfs/failed')
        : (process.env.SPREADSHEET_FAILED_PATH ?? '/data/spreadsheets/failed');

    const [q, d, f] = await Promise.all([
        scanDir(incoming, 'queued'),
        scanDir(processed, 'done'),
        scanDir(failed, 'failed'),
    ]);

    const all = [...q, ...d, ...f].sort((a, b) => b.mtime - a.mtime);
    return NextResponse.json(all);
}
