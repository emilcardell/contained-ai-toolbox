// SQL safety guard for LLM-generated queries.
// We only allow read-only single statements. The DB-level containedai_ro role is the
// hard backstop, but rejecting obviously-bad SQL early gives better errors and
// avoids round-trips.

export interface ValidationResult {
    ok: boolean;
    reason?: string;
    cleaned?: string;
}

const FORBIDDEN = [
    'insert', 'update', 'delete', 'truncate', 'drop', 'alter', 'create',
    'grant', 'revoke', 'comment', 'copy', 'vacuum', 'analyze', 'cluster',
    'reindex', 'lock', 'do', 'call', 'set ', 'reset ', 'discard',
    'listen', 'notify', 'unlisten', 'prepare', 'execute', 'deallocate',
    'begin', 'commit', 'rollback', 'savepoint', 'release', 'security',
    'pg_read_server_files', 'pg_read_binary_file', 'pg_ls_dir',
];

function stripCommentsAndStrings(sql: string): string {
    // Remove '...' string literals, "..." identifiers, -- line comments, /* */ blocks.
    return sql
        .replace(/'(?:''|[^'])*'/g, "''")
        .replace(/"(?:""|[^"])*"/g, '""')
        .replace(/--[^\n]*/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '');
}

export function validateSelect(sqlRaw: string): ValidationResult {
    const sql = (sqlRaw ?? '').trim();
    if (!sql) return { ok: false, reason: 'empty SQL' };

    const stripped = stripCommentsAndStrings(sql).toLowerCase();

    // Single statement only — reject extra semicolons (one trailing is fine).
    const trimmed = stripped.replace(/;+\s*$/, '');
    if (trimmed.includes(';')) {
        return { ok: false, reason: 'multiple statements are not allowed' };
    }

    // Must start with SELECT or WITH.
    if (!/^\s*(select|with)\b/.test(trimmed)) {
        return { ok: false, reason: 'only SELECT / WITH queries are allowed' };
    }

    for (const word of FORBIDDEN) {
        const pattern = new RegExp(`\\b${word.trim()}\\b`);
        if (pattern.test(trimmed)) {
            return { ok: false, reason: `forbidden token: ${word.trim()}` };
        }
    }

    return { ok: true, cleaned: sql.replace(/;+\s*$/, '') };
}
