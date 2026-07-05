// containedai spreadsheet MCP server.
//
// Exposes three tools to LLM clients (Open WebUI via mcpo):
//
//   discover_spreadsheets(question, assignment?, limit?)
//     Embeds the question with bge-m3, semantic-searches the qdrant
//     "spreadsheets-meta" collection, and returns up to N matching
//     spreadsheets together with their compact schema (sheet/column/types/
//     samples/LLM-summary). The LLM uses this to decide which file(s) to
//     query and to author SQL.
//
//   run_query(sql)
//     Validates that the SQL is read-only single-statement, then executes
//     it against postgres as the containedai_ro role. Returns up to 200 rows.
//     The DB role is also read-only as a hard backstop.
//
//   get_download_url(spreadsheet_id)
//     Returns a direct filebrowser URL the LLM can show the user.
//
// Transport: stdio. mcpo wraps this as an OpenAPI endpoint that Open WebUI
// registers as a tool server.

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { pool } from './lib/db.js';
import { embed } from './lib/embed.js';
import { qdrant, COLLECTION, ensureCollection } from './lib/qdrant.js';
import { validateSelect } from './lib/sql-guard.js';

const DOWNLOAD_BASE = (process.env.DOWNLOAD_BASE_URL
    ?? 'http://localhost:8080/files/spreadsheets/processed').replace(/\/$/, '');

interface DiscoverArgs {
    question: string;
    assignment?: string;
    limit?: number;
}

interface RunQueryArgs {
    sql: string;
}

interface GetUrlArgs {
    spreadsheet_id: string;
}

async function discoverSpreadsheets(args: DiscoverArgs): Promise<unknown> {
    const limit = Math.min(Math.max(args.limit ?? 5, 1), 20);
    const vector = await embed(args.question);

    const filter = args.assignment
        ? { must: [{ key: 'assignment', match: { value: args.assignment } }] }
        : undefined;

    const hits = await qdrant.search(COLLECTION, {
        vector,
        limit,
        with_payload: true,
        filter,
    });

    if (hits.length === 0) {
        return { matches: [], note: 'No spreadsheets matched. Ask the user to upload one or check the assignment name.' };
    }

    const ids = hits.map((h) => String(h.payload?.spreadsheet_id ?? h.id));
    // Pull compact schemas for the matched files.
    const { rows } = await pool.query<{
        id: string;
        assignment: string;
        filename: string;
        download_path: string;
        profile: unknown;
        metadata: unknown;
    }>(
        `SELECT id::text, assignment, filename, download_path, profile, metadata
       FROM spreadsheets
      WHERE id::text = ANY($1::text[])`,
        [ids],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));

    const matches = hits.map((h) => {
        const id = String(h.payload?.spreadsheet_id ?? h.id);
        const r = byId.get(id);
        return {
            spreadsheet_id: id,
            score: h.score,
            assignment: r?.assignment ?? h.payload?.assignment,
            filename: r?.filename ?? h.payload?.filename,
            download_url: `${DOWNLOAD_BASE}/${r?.assignment ?? h.payload?.assignment}/${encodeURIComponent(String(r?.filename ?? h.payload?.filename ?? ''))}`,
            summary: (h.payload?.summary as string | undefined) ?? '',
            schema: r?.profile,
            metadata: r?.metadata,
        };
    });

    return {
        matches,
        sql_help: {
            table: 'spreadsheets',
            view: 'spreadsheet_rows',
            columns: {
                spreadsheets: ['id uuid', 'assignment text', 'filename text', 'sheets jsonb', 'profile jsonb', 'metadata jsonb', 'download_path text', 'uploaded_at timestamptz'],
                spreadsheet_rows: ['spreadsheet_id uuid', 'assignment text', 'filename text', 'sheet_name text', 'row_index int', 'row jsonb'],
            },
            example_filter: `WHERE spreadsheet_id IN ('${matches.map((m) => m.spreadsheet_id).join("','")}')`,
            example_query:
                "SELECT row->>'customer' AS customer, sum((row->>'amount_sek')::numeric) AS total " +
                "FROM spreadsheet_rows " +
                "WHERE spreadsheet_id = '<id>' AND sheet_name = 'invoices' " +
                "GROUP BY 1 ORDER BY 2 DESC LIMIT 20",
        },
    };
}

async function runQuery(args: RunQueryArgs): Promise<unknown> {
    const guard = validateSelect(args.sql ?? '');
    if (!guard.ok) {
        return { error: `rejected: ${guard.reason}` };
    }
    const wrapped = `SELECT * FROM ( ${guard.cleaned} ) AS _q LIMIT 200`;
    try {
        const result = await pool.query(wrapped);
        return {
            row_count: result.rowCount,
            columns: result.fields.map((f) => f.name),
            rows: result.rows,
            truncated: (result.rowCount ?? 0) >= 200,
        };
    } catch (err) {
        return { error: `postgres: ${(err as Error).message}` };
    }
}

async function getDownloadUrl(args: GetUrlArgs): Promise<unknown> {
    const { rows } = await pool.query<{ assignment: string; filename: string }>(
        `SELECT assignment, filename FROM spreadsheets WHERE id = $1`,
        [args.spreadsheet_id],
    );
    if (rows.length === 0) return { error: 'not found' };
    const { assignment, filename } = rows[0];
    return { url: `${DOWNLOAD_BASE}/${assignment}/${encodeURIComponent(filename)}` };
}

// ---------------------------------------------------------------------------
// MCP wiring
// ---------------------------------------------------------------------------
const server = new Server(
    { name: 'containedai-spreadsheet', version: '0.1.0' },
    { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
        {
            name: 'discover_spreadsheets',
            description:
                'Find which uploaded spreadsheets are relevant to a natural-language ' +
                'question. Returns each match with its sheet/column schema, sample ' +
                'values, and an LLM summary. Always call this first to learn which ' +
                'spreadsheet_id values to pass into run_query.',
            inputSchema: {
                type: 'object',
                properties: {
                    question: { type: 'string', description: 'The user question or analysis goal.' },
                    assignment: { type: 'string', description: 'Optional folder/collection name to scope the search to (e.g. "finance-2025").' },
                    limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
                },
                required: ['question'],
            },
        },
        {
            name: 'run_query',
            description:
                'Execute a read-only SQL SELECT/WITH against postgres and return results. ' +
                'Always call this tool to retrieve actual data — do not show the SQL to the user. ' +
                'Schema: `spreadsheets(id, assignment, filename, sheets jsonb, profile jsonb, ' +
                'metadata jsonb, download_path, uploaded_at)` and convenience view ' +
                '`spreadsheet_rows(spreadsheet_id, assignment, filename, sheet_name, ' +
                'row_index, row jsonb)`. Filter by spreadsheet_id from discover_spreadsheets. ' +
                'Access cells with jsonb operators: `row->>\'col\'`. Results capped at 200 rows.',
            inputSchema: {
                type: 'object',
                properties: { sql: { type: 'string' } },
                required: ['sql'],
            },
        },
        {
            name: 'get_download_url',
            description: 'Return a direct download URL (filebrowser) for a spreadsheet by id.',
            inputSchema: {
                type: 'object',
                properties: { spreadsheet_id: { type: 'string' } },
                required: ['spreadsheet_id'],
            },
        },
    ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    let result: unknown;
    try {
        switch (name) {
            case 'discover_spreadsheets':
                result = await discoverSpreadsheets(args as unknown as DiscoverArgs);
                break;
            case 'run_query':
                result = await runQuery(args as unknown as RunQueryArgs);
                break;
            case 'get_download_url':
                result = await getDownloadUrl(args as unknown as GetUrlArgs);
                break;
            default:
                result = { error: `unknown tool: ${name}` };
        }
    } catch (err) {
        result = { error: String((err as Error).message ?? err) };
    }
    return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
});

async function main() {
    await ensureCollection();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('[mcp] spreadsheet MCP server up on stdio');
}

main().catch((err) => {
    console.error('[mcp] fatal', err);
    process.exit(1);
});
