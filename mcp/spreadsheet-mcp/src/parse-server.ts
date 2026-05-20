// REST sidecar called by n8n's xlsx-ingest workflow.
// Parses an uploaded xlsx into JSON sheets + a deterministic profile.
import express from 'express';
import ExcelJS from 'exceljs';
import crypto from 'node:crypto';

interface ColumnProfile {
    name: string;
    type: 'number' | 'integer' | 'boolean' | 'date' | 'string' | 'mixed' | 'empty';
    null_count: number;
    distinct_estimate: number;
    samples: unknown[];
}

interface SheetProfile {
    name: string;
    row_count: number;
    columns: ColumnProfile[];
}

interface ParseResult {
    filename: string;
    sha256: string;
    byte_size: number;
    sheets: Record<string, Record<string, unknown>[]>;
    profile: { row_count_total: number; sheets: SheetProfile[] };
}

function classifyValue(v: unknown):
    'number' | 'integer' | 'boolean' | 'date' | 'string' | 'empty' {
    if (v === null || v === undefined || v === '') return 'empty';
    if (typeof v === 'boolean') return 'boolean';
    if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
    if (v instanceof Date) return 'date';
    return 'string';
}

function unifyTypes(types: Set<string>): ColumnProfile['type'] {
    types.delete('empty');
    if (types.size === 0) return 'empty';
    if (types.size === 1) return [...types][0] as ColumnProfile['type'];
    if (types.size === 2 && types.has('integer') && types.has('number')) return 'number';
    return 'mixed';
}

function profileSheet(name: string, rows: Record<string, unknown>[]): SheetProfile {
    const colNames = new Set<string>();
    for (const r of rows) for (const k of Object.keys(r)) colNames.add(k);

    const columns: ColumnProfile[] = [];
    for (const col of colNames) {
        const types = new Set<string>();
        const distinct = new Set<string>();
        const samples: unknown[] = [];
        let nullCount = 0;
        for (const r of rows) {
            const v = r[col];
            const t = classifyValue(v);
            types.add(t);
            if (t === 'empty') nullCount++;
            else {
                const key = typeof v === 'object' ? JSON.stringify(v) : String(v);
                if (distinct.size < 5000) distinct.add(key);
                if (samples.length < 5 && !samples.includes(v as never)) samples.push(v);
            }
        }
        columns.push({
            name: col,
            type: unifyTypes(types),
            null_count: nullCount,
            distinct_estimate: distinct.size,
            samples,
        });
    }
    return { name, row_count: rows.length, columns };
}

function cellValue(cell: ExcelJS.Cell): unknown {
    const v = cell.value;
    if (v === null || v === undefined) return null;
    if (typeof v === 'object') {
        if (v instanceof Date) return v.toISOString();
        // Hyperlink / RichText / Formula objects
        const obj = v as unknown as Record<string, unknown>;
        if ('richText' in obj && Array.isArray(obj.richText)) {
            return (obj.richText as { text: string }[]).map((r) => r.text).join('');
        }
        if ('text' in obj) return obj.text;
        if ('result' in obj) return obj.result;
        return JSON.stringify(v);
    }
    return v;
}

async function parseWorkbook(buf: Buffer, filename: string): Promise<ParseResult> {
    const wb = new ExcelJS.Workbook();
    // exceljs typings want ArrayBuffer
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    await wb.xlsx.load(ab);

    const sheets: Record<string, Record<string, unknown>[]> = {};
    const profiles: SheetProfile[] = [];
    let totalRows = 0;

    wb.eachSheet((ws) => {
        // Use the first non-empty row as headers.
        let headerRow: ExcelJS.Row | null = null;
        ws.eachRow({ includeEmpty: false }, (row) => {
            if (!headerRow) headerRow = row;
        });
        if (!headerRow) {
            sheets[ws.name] = [];
            profiles.push({ name: ws.name, row_count: 0, columns: [] });
            return;
        }

        const headers: string[] = [];
        (headerRow as ExcelJS.Row).eachCell({ includeEmpty: true }, (cell, colNumber) => {
            const raw = cellValue(cell);
            const name = raw == null ? `col_${colNumber}` : String(raw).trim() || `col_${colNumber}`;
            headers[colNumber - 1] = name;
        });

        const rows: Record<string, unknown>[] = [];
        let isHeader = true;
        ws.eachRow({ includeEmpty: false }, (row) => {
            if (isHeader) { isHeader = false; return; }
            const obj: Record<string, unknown> = {};
            let nonEmpty = false;
            for (let c = 1; c <= headers.length; c++) {
                const v = cellValue(row.getCell(c));
                if (v !== null && v !== '') nonEmpty = true;
                obj[headers[c - 1] ?? `col_${c}`] = v ?? null;
            }
            if (nonEmpty) rows.push(obj);
        });

        sheets[ws.name] = rows;
        totalRows += rows.length;
        profiles.push(profileSheet(ws.name, rows));
    });

    return {
        filename,
        sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        byte_size: buf.length,
        sheets,
        profile: { row_count_total: totalRows, sheets: profiles },
    };
}

const app = express();
app.use(express.json({ limit: '64mb' }));
app.use(express.raw({ type: 'application/octet-stream', limit: '64mb' }));

app.get('/healthz', (_req, res) => res.json({ ok: true }));

/**
 * POST /parse
 * Body: { filename: string, base64: string }    OR    raw octet-stream + ?filename=
 * Returns: ParseResult
 */
app.post('/parse', async (req, res) => {
    try {
        let buf: Buffer;
        let filename: string;
        if (Buffer.isBuffer(req.body)) {
            buf = req.body;
            filename = String(req.query.filename ?? 'upload.xlsx');
        } else if (req.body && typeof req.body === 'object' && req.body.base64) {
            buf = Buffer.from(req.body.base64, 'base64');
            filename = String(req.body.filename ?? 'upload.xlsx');
        } else {
            return res.status(400).json({ error: 'expected base64 JSON body or raw octet-stream' });
        }
        const result = await parseWorkbook(buf, filename);
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: String((err as Error).message ?? err) });
    }
});

const port = Number(process.env.PARSER_PORT ?? 8090);
app.listen(port, () => {
    console.log(`[parse] listening on :${port}`);
});
