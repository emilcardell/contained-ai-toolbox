'use client';

import { useEffect, useState } from 'react';

interface AuditRow {
    id: string;
    action: string;
    user_id: string;
    details: Record<string, unknown>;
    created_at: string;
}

type ApiResponse =
    | AuditRow[]
    | { pending: true; rows: [] }
    | { error: string };

export default function AuditPage() {
    const [rows, setRows] = useState<AuditRow[]>([]);
    const [pending, setPending] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        fetch('/api/audit')
            .then((r) => r.json() as Promise<ApiResponse>)
            .then((data) => {
                if (Array.isArray(data)) {
                    setRows(data);
                } else if ('pending' in data && data.pending) {
                    setPending(true);
                } else if ('error' in data) {
                    setError(data.error);
                }
                setLoading(false);
            })
            .catch(() => {
                setError('Network error');
                setLoading(false);
            });
    }, []);

    return (
        <div className="p-8">
            <h1 className="text-2xl font-bold text-gray-900 mb-1">Audit Log</h1>
            <p className="text-sm text-gray-500 mb-8">System activity log.</p>

            {loading && <p className="text-sm text-gray-400">Loading…</p>}

            {pending && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-6 text-sm text-amber-800">
                    <p className="font-semibold mb-1">Audit log table not yet created</p>
                    <p>
                        The <code className="font-mono">audit_log</code> database table will be added as
                        part of the schema migration (Task&nbsp;#4). Once that migration runs, entries
                        will appear here automatically.
                    </p>
                </div>
            )}

            {error && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">
                    {error}
                </div>
            )}

            {!loading && !pending && !error && (
                <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                            <tr className="text-left text-gray-500">
                                <th className="px-6 py-3 font-medium">Time</th>
                                <th className="px-6 py-3 font-medium">Action</th>
                                <th className="px-6 py-3 font-medium">User</th>
                                <th className="px-6 py-3 font-medium">Details</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {rows.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="px-6 py-10 text-center text-gray-400">
                                        No audit log entries yet.
                                    </td>
                                </tr>
                            ) : (
                                rows.map((row) => (
                                    <tr key={row.id} className="hover:bg-gray-50">
                                        <td className="px-6 py-3 text-gray-400 whitespace-nowrap">
                                            {new Date(row.created_at).toLocaleString()}
                                        </td>
                                        <td className="px-6 py-3 text-gray-900 font-medium">{row.action}</td>
                                        <td className="px-6 py-3 text-gray-500 font-mono text-xs">{row.user_id}</td>
                                        <td className="px-6 py-3 text-gray-400 font-mono text-xs">
                                            {JSON.stringify(row.details)}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
