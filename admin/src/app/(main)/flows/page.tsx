'use client';

import { useEffect, useState, useCallback } from 'react';
import { RefreshCw, CheckCircle2, XCircle, Clock, Circle, ChevronDown, ChevronRight, FileText, Table2 } from 'lucide-react';
import StatusBadge from '@/components/StatusBadge';

interface Workflow {
    id: string;
    name: string;
    active: boolean;
    createdAt: string;
    updatedAt: string;
}

interface IngestedFile {
    collection: string;
    filename: string;
    mtime: number;
    size: number;
    failed: boolean;
}

interface IngestedData {
    pdf: IngestedFile[];
    spreadsheet: IngestedFile[];
}

interface Execution {
    id: string;
    workflowId: string;
    status: 'success' | 'error' | 'running' | 'waiting' | 'crashed';
    mode: string;
    startedAt: string;
    stoppedAt: string | null;
    finished: boolean;
}

function fmtSize(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function timeAgo(iso: string) {
    const secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (secs < 60) return `${secs}s ago`;
    if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
    if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
    return `${Math.floor(secs / 86400)}d ago`;
}

function ExecStatus({ status }: { status: Execution['status'] }) {
    if (status === 'success') return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" strokeWidth={2} />;
    if (status === 'error' || status === 'crashed') return <XCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" strokeWidth={2} />;
    if (status === 'running') return <RefreshCw className="w-3.5 h-3.5 text-blue-400 flex-shrink-0 animate-spin" strokeWidth={2} />;
    return <Circle className="w-3.5 h-3.5 text-zinc-500 flex-shrink-0" strokeWidth={2} />;
}

export default function FlowsPage() {
    const [flows, setFlows] = useState<Workflow[]>([]);
    const [executions, setExecutions] = useState<Execution[]>([]);
    const [ingested, setIngested] = useState<IngestedData>({ pdf: [], spreadsheet: [] });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [toggling, setToggling] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [openSection, setOpenSection] = useState<'pdf' | 'spreadsheet' | null>(null);

    const fetchAll = useCallback(async (quiet = false) => {
        if (!quiet) setLoading(true);
        else setRefreshing(true);
        setError('');
        try {
            const [flowsRes, execRes, ingestedRes] = await Promise.all([
                fetch('/api/flows'),
                fetch('/api/flows/executions'),
                fetch('/api/flows/ingested'),
            ]);
            if (!flowsRes.ok) {
                const e = await flowsRes.json() as { error?: string };
                throw new Error(e.error ?? 'Failed to load workflows');
            }
            const [flowsData, execData, ingestedData] = await Promise.all([
                flowsRes.json(), execRes.json(), ingestedRes.json(),
            ]);
            setFlows(Array.isArray(flowsData) ? flowsData : []);
            setExecutions(Array.isArray(execData) ? execData : []);
            setIngested(ingestedData && typeof ingestedData === 'object' ? ingestedData : { pdf: [], spreadsheet: [] });
        } catch (e) {
            setError((e as Error).message);
        }
        setLoading(false);
        setRefreshing(false);
    }, []);

    useEffect(() => { fetchAll(); }, [fetchAll]);

    const toggle = async (flow: Workflow) => {
        setToggling(flow.id);
        const res = await fetch(`/api/flows/${flow.id}/toggle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ active: !flow.active }),
        });
        setToggling(null);
        if (res.ok) {
            setFlows((prev) => prev.map((f) => f.id === flow.id ? { ...f, active: !f.active } : f));
        } else {
            alert('Failed to toggle workflow');
        }
    };

    // Last execution per workflow
    const lastExec: Record<string, Execution> = {};
    for (const ex of executions) {
        if (!lastExec[ex.workflowId]) lastExec[ex.workflowId] = ex;
    }

    // Recent 20 executions for the log, enriched with workflow name
    const flowName: Record<string, string> = Object.fromEntries(flows.map((f) => [f.id, f.name]));
    const recentExecs = executions.slice(0, 20);

    return (
        <div className="p-8 max-w-4xl">
            <div className="flex items-center justify-between mb-8">
                <div>
                    <h1 className="text-xl font-semibold text-white mb-0.5">Workflows</h1>
                    <p className="text-sm text-zinc-500">Manage n8n automation workflows.</p>
                </div>
                <button
                    onClick={() => fetchAll(true)}
                    disabled={refreshing || loading}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.06] text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.04] text-xs transition-colors disabled:opacity-40"
                >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} strokeWidth={2} />
                    Refresh
                </button>
            </div>

            {error && (
                <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-4 mb-6 text-sm text-red-400">
                    {error === 'N8N_API_KEY not configured' ? (
                        <>
                            <span className="font-semibold">n8n API key not set.</span> Add{' '}
                            <code className="font-mono">N8N_API_KEY=&lt;your-key&gt;</code> to your{' '}
                            <code className="font-mono">.env</code> file and restart the admin container.
                        </>
                    ) : error}
                </div>
            )}

            {loading && !error && <p className="text-sm text-zinc-600">Loading…</p>}

            {!loading && !error && (
                <>
                    {/* Workflows table */}
                    <div className="rounded-xl border border-white/[0.06] overflow-hidden mb-8" style={{ backgroundColor: '#1a1a1a' }}>
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-zinc-500 border-b border-white/[0.06]" style={{ backgroundColor: '#141414' }}>
                                    <th className="px-5 py-3 font-medium text-xs">Name</th>
                                    <th className="px-5 py-3 font-medium text-xs">Status</th>
                                    <th className="px-5 py-3 font-medium text-xs">Last run</th>
                                    <th className="px-5 py-3 font-medium text-xs">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/[0.04]">
                                {flows.length === 0 ? (
                                    <tr>
                                        <td colSpan={4} className="px-5 py-10 text-center text-zinc-600">
                                            No workflows found.
                                        </td>
                                    </tr>
                                ) : flows.map((flow) => {
                                    const last = lastExec[flow.id];
                                    return (
                                        <tr key={flow.id} className="hover:bg-white/[0.02] transition-colors">
                                            <td className="px-5 py-4 text-zinc-200 font-medium">{flow.name}</td>
                                            <td className="px-5 py-4">
                                                <StatusBadge status={flow.active ? 'active' : 'inactive'} />
                                            </td>
                                            <td className="px-5 py-4">
                                                {last ? (
                                                    <div className="flex items-center gap-1.5">
                                                        <ExecStatus status={last.status} />
                                                        <span className={`text-xs ${
                                                            last.status === 'success' ? 'text-emerald-400' :
                                                            last.status === 'error' || last.status === 'crashed' ? 'text-red-400' :
                                                            last.status === 'running' ? 'text-blue-400' : 'text-zinc-500'
                                                        }`}>{last.status}</span>
                                                        <span className="text-xs text-zinc-600">·</span>
                                                        <span className="text-xs text-zinc-500">{timeAgo(last.startedAt)}</span>
                                                    </div>
                                                ) : (
                                                    <span className="text-xs text-zinc-600">Never run</span>
                                                )}
                                            </td>
                                            <td className="px-5 py-4">
                                                <button
                                                    onClick={() => toggle(flow)}
                                                    disabled={toggling === flow.id}
                                                    className={`text-xs font-medium px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50 ${
                                                        flow.active
                                                            ? 'bg-white/[0.06] text-zinc-400 hover:bg-white/10'
                                                            : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                                                    }`}
                                                >
                                                    {toggling === flow.id ? '…' : flow.active ? 'Deactivate' : 'Activate'}
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Ingested files */}
                    {(
                        [
                            { key: 'pdf' as const, label: 'PDF files', icon: <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />, files: ingested.pdf },
                            { key: 'spreadsheet' as const, label: 'Spreadsheet files', icon: <Table2 className="w-3.5 h-3.5" strokeWidth={1.75} />, files: ingested.spreadsheet },
                        ] as const
                    ).map(({ key, label, icon, files }) => (
                        <div key={key} className="rounded-xl border border-white/[0.06] overflow-hidden mb-4" style={{ backgroundColor: '#1a1a1a' }}>
                            <button
                                onClick={() => setOpenSection(openSection === key ? null : key)}
                                className="w-full flex items-center justify-between px-5 py-3 hover:bg-white/[0.02] transition-colors"
                                style={{ backgroundColor: '#141414' }}
                            >
                                <div className="flex items-center gap-2 text-zinc-500">
                                    {icon}
                                    <span className="text-xs font-medium">{label}</span>
                                    <span className="text-xs text-zinc-600">
                                        ({files.filter(f => !f.failed).length} ingested{files.filter(f => f.failed).length > 0 ? `, ${files.filter(f => f.failed).length} failed` : ''})
                                    </span>
                                </div>
                                {openSection === key
                                    ? <ChevronDown className="w-3.5 h-3.5 text-zinc-500" strokeWidth={2} />
                                    : <ChevronRight className="w-3.5 h-3.5 text-zinc-500" strokeWidth={2} />
                                }
                            </button>
                            {openSection === key && (
                                files.length === 0 ? (
                                    <div className="px-5 py-6 text-center text-zinc-600 text-sm">No files ingested yet.</div>
                                ) : (
                                    <table className="w-full text-sm">
                                        <thead>
                                            <tr className="text-left text-zinc-600 border-b border-white/[0.04]">
                                                <th className="px-5 py-2.5 text-xs font-medium">Collection</th>
                                                <th className="px-5 py-2.5 text-xs font-medium">File</th>
                                                <th className="px-5 py-2.5 text-xs font-medium">Status</th>
                                                <th className="px-5 py-2.5 text-xs font-medium">Size</th>
                                                <th className="px-5 py-2.5 text-xs font-medium">Ingested</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/[0.03]">
                                            {files.map((f, i) => (
                                                <tr key={i} className="hover:bg-white/[0.02] transition-colors">
                                                    <td className="px-5 py-2.5 text-xs text-zinc-400 font-mono">{f.collection}</td>
                                                    <td className="px-5 py-2.5 text-xs text-zinc-300 font-mono">{f.filename}</td>
                                                    <td className="px-5 py-2.5">
                                                        {f.failed
                                                            ? <span className="flex items-center gap-1 text-xs text-red-400"><XCircle className="w-3 h-3" strokeWidth={2} />failed</span>
                                                            : <span className="flex items-center gap-1 text-xs text-emerald-400"><CheckCircle2 className="w-3 h-3" strokeWidth={2} />ingested</span>
                                                        }
                                                    </td>
                                                    <td className="px-5 py-2.5 text-xs text-zinc-600">{fmtSize(f.size)}</td>
                                                    <td className="px-5 py-2.5 text-xs text-zinc-500 whitespace-nowrap">{timeAgo(new Date(f.mtime).toISOString())}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                )
                            )}
                        </div>
                    ))}

                    {/* Recent executions log */}
                    <div className="rounded-xl border border-white/[0.06] overflow-hidden" style={{ backgroundColor: '#1a1a1a' }}>
                        <div className="px-5 py-3 border-b border-white/[0.06] flex items-center gap-2" style={{ backgroundColor: '#141414' }}>
                            <Clock className="w-3.5 h-3.5 text-zinc-500" strokeWidth={1.75} />
                            <h2 className="text-xs font-medium text-zinc-500">Recent executions</h2>
                        </div>
                        {recentExecs.length === 0 ? (
                            <div className="px-5 py-8 text-center text-zinc-600 text-sm">No executions yet.</div>
                        ) : (
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="text-left text-zinc-600 border-b border-white/[0.04]">
                                        <th className="px-5 py-2.5 text-xs font-medium">Workflow</th>
                                        <th className="px-5 py-2.5 text-xs font-medium">Result</th>
                                        <th className="px-5 py-2.5 text-xs font-medium">Mode</th>
                                        <th className="px-5 py-2.5 text-xs font-medium">Started</th>
                                        <th className="px-5 py-2.5 text-xs font-medium">Duration</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/[0.03]">
                                    {recentExecs.map((ex) => {
                                        const dur = ex.stoppedAt
                                            ? Math.round((new Date(ex.stoppedAt).getTime() - new Date(ex.startedAt).getTime()) / 1000)
                                            : null;
                                        return (
                                            <tr key={ex.id} className="hover:bg-white/[0.02] transition-colors">
                                                <td className="px-5 py-3 text-zinc-300 text-xs font-medium">
                                                    {flowName[ex.workflowId] ?? ex.workflowId}
                                                </td>
                                                <td className="px-5 py-3">
                                                    <div className="flex items-center gap-1.5">
                                                        <ExecStatus status={ex.status} />
                                                        <span className={`text-xs ${
                                                            ex.status === 'success' ? 'text-emerald-400' :
                                                            ex.status === 'error' || ex.status === 'crashed' ? 'text-red-400' :
                                                            ex.status === 'running' ? 'text-blue-400' : 'text-zinc-500'
                                                        }`}>{ex.status}</span>
                                                    </div>
                                                </td>
                                                <td className="px-5 py-3 text-xs text-zinc-500 capitalize">{ex.mode}</td>
                                                <td className="px-5 py-3 text-xs text-zinc-500 whitespace-nowrap">
                                                    {timeAgo(ex.startedAt)}
                                                </td>
                                                <td className="px-5 py-3 text-xs text-zinc-600">
                                                    {dur !== null ? `${dur}s` : '—'}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
