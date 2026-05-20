import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';

export async function GET(request: NextRequest) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    try {
        const result = await pool.query(`
      SELECT
        id,
        assignment,
        filename,
        sha256,
        uploaded_at,
        download_path,
        (SELECT count(*)::int FROM jsonb_object_keys(sheets)) AS sheet_count
      FROM spreadsheets
      ORDER BY uploaded_at DESC
      LIMIT 200
    `);
        return NextResponse.json(result.rows);
    } catch (err: unknown) {
        console.error('spreadsheets query error', err);
        return NextResponse.json({ error: 'Database error' }, { status: 500 });
    }
}
