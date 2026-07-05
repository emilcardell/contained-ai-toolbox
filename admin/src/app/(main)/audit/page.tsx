'use client';

import { useEffect, useState } from 'react';

interface AuditRow {
    id: string;
    action: string;
    user_id: string;
    details: Record<string, unknown>;
    created_at: string;
}

type ApiResponse = AuditRow[] | { pending: true; rows: [] } | { error: string };

export default function AuditPage() {
    const [rows, setRows] = useState<AuditRow[]>([]);
    const [pending, setPending] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        fetch('/api/audit')
            .then((r) => r.json() as Promise<ApiResponse>)
            .then((data) => {
                if (Array.isArray(data)) { setRows(data); }
                else if ('pending' in data && data.pending) { setPending(true); }
                else if ('error' in data) { setError(data.error); }
                setLoading(false);
            })
            .catch(() => { setError('Network error'); setLoading(false); });
    }, []);

    return (
        <div className="p-8 max-w-5xl">
            <h1 className="text-xl font-semibold text-white mb-0.5">Audit Log</h1>
            <p className="text-sm text-zinc-500 mb-8">System activity log.</p>

            {loading && <p className="text-sm text-zinc-600">Loading…</p>}

            {pending && (
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-5 text-sm text-amber-300">
                    <p className="font-semibold mb-1">Audit log table not yet created</p>
                    <p className="text-amber-400/70">
                        The <code className="font-mono">audit_log</code> table will be created by the collections schema migration.
                    </p>
                </div>
            )}

            {error && (
                <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-400">
                    {error}
                </div>
            )}

            {!loading && !pending && !error && (
                <div className="rounded-xl border border-white/[0.06] overflow-hidden" style={{ backgroundColor: '#1a1a1a' }}>
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-left text-zinc-500 border-b border-white/[0.06]" style={{ backgroundColor: '#141414' }}>
                                <th className="px-5 py-3 font-medium text-xs">Time</th>
                                <th className="px-5 py-3 font-medium text-xs">Action</th>
                                <th className="px-5 py-3 font-medium text-xs">User</th>
                                <th className="px-5 py-3 font-medium text-xs">Details</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.04]">
                            {rows.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="px-5 py-10 text-center text-zinc-600 text-sm">
                                        No audit log entries yet.
                                    </td>
                                </tr>
                            ) : rows.map((row) => (
                                <tr key={row.id} className="hover:bg-white/[0.02] transition-colors">
                                    <td className="px-5 py-3 text-zinc-500 whitespace-nowrap text-xs">
                                        {new Date(row.created_at).toLocaleString()}
                                    </td>
                                    <td className="px-5 py-3 text-zinc-200 font-medium">{row.action}</td>
                                    <td className="px-5 py-3 text-zinc-500 font-mono text-xs">{row.user_id}</td>
                                    <td className="px-5 py-3 text-zinc-600 font-mono text-xs truncate max-w-xs">
                                        {JSON.stringify(row.details)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
