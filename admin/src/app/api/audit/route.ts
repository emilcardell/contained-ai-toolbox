import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';

export async function GET(request: NextRequest) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    try {
        const result = await pool.query(
            'SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 200',
        );
        return NextResponse.json(result.rows);
    } catch (err: unknown) {
        // 42P01 = undefined_table — table not created yet (Task #4)
        if ((err as { code?: string }).code === '42P01') {
            return NextResponse.json({ pending: true, rows: [] });
        }
        console.error('audit_log query error', err);
        return NextResponse.json({ error: 'Database error' }, { status: 500 });
    }
}
