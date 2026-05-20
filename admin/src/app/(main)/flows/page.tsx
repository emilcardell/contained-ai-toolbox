'use client';

import { useEffect, useState, useCallback } from 'react';
import StatusBadge from '@/components/StatusBadge';

interface Workflow {
    id: string;
    name: string;
    active: boolean;
    createdAt: string;
    updatedAt: string;
}

export default function FlowsPage() {
    const [flows, setFlows] = useState<Workflow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [toggling, setToggling] = useState<string | null>(null);

    const fetchFlows = useCallback(() => {
        fetch('/api/flows')
            .then((r) => {
                if (!r.ok) return r.json().then((e: { error?: string }) => { throw new Error(e.error ?? 'Failed'); });
                return r.json();
            })
            .then((data) => {
                setFlows(Array.isArray(data) ? data : []);
                setLoading(false);
            })
            .catch((e: Error) => {
                setError(e.message);
                setLoading(false);
            });
    }, []);

    useEffect(() => {
        fetchFlows();
    }, [fetchFlows]);

    const toggle = async (flow: Workflow) => {
        setToggling(flow.id);
        const res = await fetch(`/api/flows/${flow.id}/toggle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ active: !flow.active }),
        });
        setToggling(null);
        if (res.ok) {
            setFlows((prev) =>
                prev.map((f) => (f.id === flow.id ? { ...f, active: !f.active } : f)),
            );
        } else {
            alert('Failed to toggle workflow');
        }
    };

    return (
        <div className="p-8">
            <h1 className="text-2xl font-bold text-gray-900 mb-1">Workflows</h1>
            <p className="text-sm text-gray-500 mb-8">Manage n8n automation workflows.</p>

            {error && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-6 text-sm text-red-700">
                    {error === 'N8N_API_KEY not configured' ? (
                        <>
                            <strong>n8n API key not set.</strong> Add{' '}
                            <code className="font-mono">N8N_API_KEY=&lt;your-key&gt;</code> to your{' '}
                            <code className="font-mono">.env</code> file and restart the admin container.
                            Generate the key in n8n under <em>Settings → API</em>.
                        </>
                    ) : (
                        error
                    )}
                </div>
            )}

            {loading && !error && <p className="text-sm text-gray-400">Loading…</p>}

            {!loading && !error && (
                <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                    <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                            <tr className="text-left text-gray-500">
                                <th className="px-6 py-3 font-medium">Name</th>
                                <th className="px-6 py-3 font-medium">Status</th>
                                <th className="px-6 py-3 font-medium">Updated</th>
                                <th className="px-6 py-3 font-medium">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {flows.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="px-6 py-10 text-center text-gray-400">
                                        No workflows found.
                                    </td>
                                </tr>
                            ) : (
                                flows.map((flow) => (
                                    <tr key={flow.id} className="hover:bg-gray-50">
                                        <td className="px-6 py-4 text-gray-900 font-medium">{flow.name}</td>
                                        <td className="px-6 py-4">
                                            <StatusBadge status={flow.active ? 'active' : 'inactive'} />
                                        </td>
                                        <td className="px-6 py-4 text-gray-400 whitespace-nowrap">
                                            {new Date(flow.updatedAt).toLocaleString()}
                                        </td>
                                        <td className="px-6 py-4">
                                            <button
                                                onClick={() => toggle(flow)}
                                                disabled={toggling === flow.id}
                                                className={`text-xs font-medium px-3 py-1 rounded transition-colors disabled:opacity-50 ${flow.active
                                                        ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                                        : 'bg-green-50 text-green-700 hover:bg-green-100'
                                                    }`}
                                            >
                                                {toggling === flow.id ? '…' : flow.active ? 'Deactivate' : 'Activate'}
                                            </button>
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
