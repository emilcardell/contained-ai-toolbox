'use client';

import { use, useEffect, useState, useCallback, useRef, DragEvent, ChangeEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
    ArrowLeft, Upload, Trash2, ExternalLink, FileText, Table2,
    BookOpen, File, AlertTriangle, X, Check, Play, Square, RefreshCw, Loader2,
} from 'lucide-react';

type CollectionType = 'pdf' | 'spreadsheet' | 'research';

interface Collection {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    type: CollectionType;
    created_at: string;
    owui_id?: string | null;
    quartz_url?: string | null;
    container_state?: string | null;
}

interface FileEntry {
    filename: string;
    status: 'queued' | 'done' | 'failed';
    mtime: number;
    size: number;
}

interface WorkflowStatus {
    workflowId: string | null;
    workflowName: string | null;
    active: boolean;
    running: boolean;
    lastRun: string | null;
    lastStatus: string | null;
}

const ACCEPT: Record<CollectionType, string> = {
    pdf: '.pdf',
    spreadsheet: '.xlsx,.xls,.csv',
    research: '.md',
};

const TYPE_ICON: Record<CollectionType, React.ReactNode> = {
    pdf: <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />,
    spreadsheet: <Table2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
    research: <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />,
};

const TYPE_COLOR: Record<CollectionType, string> = {
    pdf: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
    spreadsheet: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    research: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
};

function fmtSize(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function CollectionDetailPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const router = useRouter();

    const [collection, setCollection] = useState<Collection | null>(null);
    const [files, setFiles] = useState<FileEntry[]>([]);
    const [loadingCol, setLoadingCol] = useState(true);
    const [loadingFiles, setLoadingFiles] = useState(true);
    const [notFound, setNotFound] = useState(false);

    // Upload state
    const [dragging, setDragging] = useState(false);
    const [uploadQueue, setUploadQueue] = useState<File[]>([]);
    const [uploading, setUploading] = useState(false);
    const [uploadResults, setUploadResults] = useState<{ filename: string; ok: boolean; error?: string }[]>([]);
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Quartz container state
    const [quartzLoading, setQuartzLoading] = useState(false);
    const [quartzError, setQuartzError] = useState('');

    // Workflow status (pdf / spreadsheet)
    const [workflowStatus, setWorkflowStatus] = useState<WorkflowStatus | null>(null);
    const [workflowStatusLoading, setWorkflowStatusLoading] = useState(false);
    const [triggerLoading, setTriggerLoading] = useState(false);
    const [triggerError, setTriggerError] = useState('');

    // OWUI sync
    const [owuiSyncing, setOwuiSyncing] = useState(false);
    const [owuiSyncResult, setOwuiSyncResult] = useState<{ synced: number; errors: number } | null>(null);

    // Delete state
    const [showDelete, setShowDelete] = useState(false);
    const [deleteConfirm, setDeleteConfirm] = useState('');
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState('');

    const fetchFiles = useCallback(() => {
        setLoadingFiles(true);
        fetch(`/api/collections/${id}/files`)
            .then((r) => (r.ok ? r.json() : []))
            .then((data) => { setFiles(Array.isArray(data) ? data : []); setLoadingFiles(false); });
    }, [id]);

    useEffect(() => {
        fetch(`/api/collections/${id}`)
            .then((r) => {
                if (r.status === 404) { setNotFound(true); setLoadingCol(false); return null; }
                return r.json();
            })
            .then((data) => { if (data) { setCollection(data); setLoadingCol(false); } });
        fetchFiles();
    }, [id, fetchFiles]);

    // ── Workflow status polling (pdf / spreadsheet) ────────────────────────────

    const fetchWorkflowStatus = useCallback((type: CollectionType) => {
        if (type !== 'pdf' && type !== 'spreadsheet') return;
        setWorkflowStatusLoading(true);
        fetch(`/api/flows/status?type=${type}`)
            .then((r) => r.ok ? r.json() : null)
            .then((data) => { if (data) setWorkflowStatus(data as WorkflowStatus); })
            .finally(() => setWorkflowStatusLoading(false));
    }, []);

    useEffect(() => {
        if (!collection || (collection.type !== 'pdf' && collection.type !== 'spreadsheet')) return;
        fetchWorkflowStatus(collection.type);
        const interval = setInterval(
            () => fetchWorkflowStatus(collection.type),
            workflowStatus?.running ? 5000 : 20000,
        );
        return () => clearInterval(interval);
    }, [collection, workflowStatus?.running, fetchWorkflowStatus]);

    const syncToOwui = async () => {
        setOwuiSyncing(true);
        setOwuiSyncResult(null);
        try {
            const res = await fetch(`/api/collections/${id}/owui-sync`, { method: 'POST' });
            const data = await res.json() as { synced?: number; errors?: number; error?: string };
            if (res.ok) setOwuiSyncResult({ synced: data.synced ?? 0, errors: data.errors ?? 0 });
        } catch { /* non-fatal */ }
        setOwuiSyncing(false);
    };

    const triggerWorkflow = async () => {
        if (!workflowStatus?.workflowId) return;
        setTriggerLoading(true);
        setTriggerError('');
        try {
            const res = await fetch(`/api/flows/${workflowStatus.workflowId}/run`, { method: 'POST' });
            const data = await res.json() as { ok?: boolean; error?: string };
            if (!res.ok) setTriggerError(data.error ?? 'Failed to start');
            else if (collection) setTimeout(() => fetchWorkflowStatus(collection.type), 1500);
        } catch {
            setTriggerError('Network error');
        }
        setTriggerLoading(false);
    };

    // ── Quartz actions ─────────────────────────────────────────────────────────

    const quartzAction = async (action: 'start' | 'stop' | 'sync') => {
        setQuartzLoading(true);
        setQuartzError('');
        try {
            const res = await fetch(`/api/collections/${id}/quartz`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action }),
            });
            const data = await res.json() as { ok?: boolean; container_state?: string; error?: string };
            if (!res.ok) {
                setQuartzError(data.error ?? 'Action failed');
            } else if (data.container_state && collection) {
                setCollection({ ...collection, container_state: data.container_state });
            }
        } catch {
            setQuartzError('Network error');
        }
        setQuartzLoading(false);
    };

    // ── Upload handlers ────────────────────────────────────────────────────────

    const addFiles = (incoming: FileList | File[]) => {
        setUploadQueue((prev) => [...prev, ...Array.from(incoming)]);
    };

    const onDrop = (e: DragEvent) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files) addFiles(e.dataTransfer.files);
    };

    const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
        if (e.target.files) { addFiles(e.target.files); e.target.value = ''; }
    };

    const upload = async () => {
        if (!uploadQueue.length) return;
        setUploading(true);
        const results: { filename: string; ok: boolean; error?: string }[] = [];

        for (const file of uploadQueue) {
            const fd = new FormData();
            fd.append('file', file);
            try {
                const res = await fetch(`/api/collections/${id}/files`, { method: 'POST', body: fd });
                if (res.ok) {
                    results.push({ filename: file.name, ok: true });
                } else {
                    const err = await res.json().catch(() => ({})) as { error?: string };
                    results.push({ filename: file.name, ok: false, error: err.error ?? 'Upload failed' });
                }
            } catch {
                results.push({ filename: file.name, ok: false, error: 'Network error' });
            }
        }

        setUploadResults(results);
        setUploadQueue([]);
        setUploading(false);
        fetchFiles();
    };

    // ── Delete handlers ────────────────────────────────────────────────────────

    const doDelete = async () => {
        if (!collection || deleteConfirm !== collection.name) return;
        setDeleting(true);
        setDeleteError('');

        const res = await fetch(`/api/collections/${id}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirm: deleteConfirm }),
        });

        setDeleting(false);
        if (res.ok) {
            router.push('/collections');
        } else {
            const data = await res.json().catch(() => ({})) as { error?: string };
            setDeleteError(data.error ?? 'Failed to delete');
        }
    };

    // ── Render ─────────────────────────────────────────────────────────────────

    if (loadingCol) return <div className="p-8 text-zinc-600 text-sm">Loading…</div>;
    if (notFound || !collection) {
        return (
            <div className="p-8">
                <p className="text-zinc-500 text-sm mb-4">Collection not found.</p>
                <Link href="/collections" className="text-blue-400 hover:text-blue-300 text-sm">← Collections</Link>
            </div>
        );
    }

    const col = collection;

    return (
        <div className="p-8 max-w-3xl">
            {/* Breadcrumb */}
            <Link
                href="/collections"
                className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-300 mb-6 transition-colors"
            >
                <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                Collections
            </Link>

            {/* Header */}
            <div className="flex items-start justify-between mb-6">
                <div>
                    <div className="flex items-center gap-2 mb-2">
                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium ${TYPE_COLOR[col.type]}`}>
                            {TYPE_ICON[col.type]}
                            {col.type.charAt(0).toUpperCase() + col.type.slice(1)}
                        </span>
                        {col.type === 'research' && col.container_state && (
                            <span className={`text-[11px] px-2 py-0.5 rounded-md border capitalize ${
                                col.container_state === 'running'
                                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                    : 'bg-zinc-800 text-zinc-500 border-zinc-700'
                            }`}>
                                {col.container_state}
                            </span>
                        )}
                    </div>
                    <h1 className="text-xl font-semibold text-white">{col.name}</h1>
                    {col.description && <p className="text-sm text-zinc-500 mt-1">{col.description}</p>}
                </div>

                {col.type === 'research' && col.quartz_url && (
                    <a
                        href={col.quartz_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-purple-500/20 bg-purple-500/10 text-purple-400 hover:bg-purple-500/20 text-xs font-medium transition-colors"
                    >
                        <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                        Open site
                    </a>
                )}
            </div>

            {/* PDF / Spreadsheet: Ingest workflow status */}
            {(col.type === 'pdf' || col.type === 'spreadsheet') && (
                <div className="rounded-xl border border-white/[0.06] px-4 py-3 mb-6" style={{ backgroundColor: '#1a1a1a' }}>
                    <div className="flex items-center justify-between mb-2.5">
                        <span className="text-xs font-medium text-zinc-400">Ingest workflow</span>
                        <button
                            onClick={() => fetchWorkflowStatus(col.type)}
                            disabled={workflowStatusLoading}
                            title="Refresh status"
                            className="text-zinc-600 hover:text-zinc-400 transition-colors disabled:opacity-40"
                        >
                            <RefreshCw className={`w-3 h-3 ${workflowStatusLoading ? 'animate-spin' : ''}`} strokeWidth={2} />
                        </button>
                    </div>

                    {workflowStatus === null ? (
                        <p className="text-xs text-zinc-600">Checking…</p>
                    ) : workflowStatus.workflowId === null ? (
                        <p className="text-xs text-zinc-600">Workflow not found in n8n</p>
                    ) : (
                        <div className="space-y-2.5">
                            <div className="flex items-center gap-3">
                                {/* Running indicator */}
                                <div className="flex items-center gap-1.5">
                                    {workflowStatus.running ? (
                                        <>
                                            <Loader2 className="w-3 h-3 text-amber-400 animate-spin" strokeWidth={2} />
                                            <span className="text-xs text-amber-400">Running</span>
                                        </>
                                    ) : (
                                        <>
                                            <span className="w-1.5 h-1.5 rounded-full bg-zinc-600 inline-block" />
                                            <span className="text-xs text-zinc-500">Idle</span>
                                        </>
                                    )}
                                </div>

                                {/* Active badge */}
                                <span className={`text-[11px] px-1.5 py-0.5 rounded border ${
                                    workflowStatus.active
                                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                        : 'bg-zinc-800 text-zinc-500 border-zinc-700'
                                }`}>
                                    {workflowStatus.active ? 'Active' : 'Inactive'}
                                </span>

                                {/* Run now button */}
                                <button
                                    onClick={triggerWorkflow}
                                    disabled={triggerLoading || !workflowStatus.active}
                                    className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.08] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05] text-xs font-medium disabled:opacity-40 transition-colors"
                                >
                                    {triggerLoading
                                        ? <Loader2 className="w-3 h-3 animate-spin" strokeWidth={2} />
                                        : <Play className="w-3 h-3" strokeWidth={2} />}
                                    Run now
                                </button>
                            </div>

                            {workflowStatus.lastRun && (
                                <div className="flex items-center gap-1.5 text-[11px] text-zinc-600">
                                    <span>Last run:</span>
                                    <span className="text-zinc-500">{new Date(workflowStatus.lastRun).toLocaleString()}</span>
                                    {workflowStatus.lastStatus && (
                                        <span className={`px-1.5 py-0 rounded border ${
                                            workflowStatus.lastStatus === 'success'
                                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                                : workflowStatus.lastStatus === 'error'
                                                ? 'bg-red-500/10 text-red-400 border-red-500/20'
                                                : 'bg-zinc-800 text-zinc-500 border-zinc-700'
                                        }`}>
                                            {workflowStatus.lastStatus}
                                        </span>
                                    )}
                                </div>
                            )}

                            {triggerError && (
                                <p className="text-xs text-red-400">{triggerError}</p>
                            )}

                            {/* Sync existing files to OWUI */}
                            <div className="flex items-center gap-3 pt-1 border-t border-white/[0.04]">
                                <button
                                    onClick={syncToOwui}
                                    disabled={owuiSyncing}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.06] text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.04] text-xs transition-colors disabled:opacity-40"
                                >
                                    {owuiSyncing
                                        ? <Loader2 className="w-3 h-3 animate-spin" strokeWidth={2} />
                                        : <RefreshCw className="w-3 h-3" strokeWidth={2} />}
                                    Sync to OWUI
                                </button>
                                {owuiSyncResult && (
                                    <span className="text-[11px] text-zinc-500">
                                        {owuiSyncResult.synced} synced{owuiSyncResult.errors > 0 ? `, ${owuiSyncResult.errors} errors` : ''}
                                    </span>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Research: Quartz container controls */}
            {col.type === 'research' && (
                <div className="rounded-xl border border-white/[0.06] px-4 py-3 mb-6 space-y-3" style={{ backgroundColor: '#1a1a1a' }}>
                    {col.quartz_url && (
                        <div className="flex items-center justify-between">
                            <span className="text-xs text-zinc-500">Site URL</span>
                            <a href={col.quartz_url} target="_blank" rel="noopener noreferrer"
                                className="text-xs text-purple-400 hover:text-purple-300 font-mono transition-colors">
                                {col.quartz_url}
                            </a>
                        </div>
                    )}
                    <div className="flex items-center gap-2">
                        {col.container_state !== 'running' ? (
                            <button
                                onClick={() => quartzAction('start')}
                                disabled={quartzLoading || col.container_state === 'pending'}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 text-xs font-medium disabled:opacity-50 transition-colors"
                            >
                                <Play className="w-3 h-3" strokeWidth={2} />
                                {quartzLoading ? 'Starting…' : 'Start site'}
                            </button>
                        ) : (
                            <button
                                onClick={() => quartzAction('stop')}
                                disabled={quartzLoading}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-600/50 bg-zinc-800 text-zinc-400 hover:bg-zinc-700 text-xs font-medium disabled:opacity-50 transition-colors"
                            >
                                <Square className="w-3 h-3" strokeWidth={2} />
                                {quartzLoading ? 'Stopping…' : 'Stop site'}
                            </button>
                        )}
                        <button
                            onClick={() => quartzAction('sync')}
                            disabled={quartzLoading}
                            title="Sync container state from Docker"
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/[0.06] text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.04] text-xs transition-colors disabled:opacity-50"
                        >
                            <RefreshCw className="w-3 h-3" strokeWidth={2} />
                        </button>
                        {quartzError && (
                            <span className="text-xs text-red-400 ml-1">{quartzError}</span>
                        )}
                    </div>
                    <div className="flex items-center gap-3 pt-2 border-t border-white/[0.04]">
                        <button
                            onClick={syncToOwui}
                            disabled={owuiSyncing}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.06] text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.04] text-xs transition-colors disabled:opacity-40"
                        >
                            {owuiSyncing
                                ? <Loader2 className="w-3 h-3 animate-spin" strokeWidth={2} />
                                : <RefreshCw className="w-3 h-3" strokeWidth={2} />}
                            Sync to OWUI
                        </button>
                        {owuiSyncResult && (
                            <span className="text-[11px] text-zinc-500">
                                {owuiSyncResult.synced} synced{owuiSyncResult.errors > 0 ? `, ${owuiSyncResult.errors} errors` : ''}
                            </span>
                        )}
                    </div>
                </div>
            )}

            {/* Upload zone */}
            <div className="rounded-xl border border-white/[0.06] p-5 mb-6" style={{ backgroundColor: '#1a1a1a' }}>
                <h2 className="text-sm font-medium text-zinc-300 mb-4">Upload files</h2>

                <div
                    onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
                        dragging
                            ? 'border-blue-500/60 bg-blue-500/5'
                            : 'border-white/[0.08] hover:border-white/20'
                    }`}
                >
                    <Upload className="w-6 h-6 text-zinc-600 mx-auto mb-2" strokeWidth={1.5} />
                    <p className="text-sm text-zinc-500">Drop files here or click to browse</p>
                    <p className="text-xs text-zinc-600 mt-1">Accepted: {ACCEPT[col.type]}</p>
                    <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept={ACCEPT[col.type]}
                        onChange={onFileChange}
                        className="hidden"
                    />
                </div>

                {uploadQueue.length > 0 && (
                    <div className="mt-3 space-y-1">
                        {uploadQueue.map((f, i) => (
                            <div key={i} className="flex items-center justify-between rounded-lg px-3 py-2 bg-white/[0.03]">
                                <div className="flex items-center gap-2 min-w-0">
                                    <File className="w-3.5 h-3.5 text-zinc-500 flex-shrink-0" strokeWidth={1.75} />
                                    <span className="text-xs text-zinc-300 truncate font-mono">{f.name}</span>
                                </div>
                                <button onClick={() => setUploadQueue((prev) => prev.filter((_, j) => j !== i))}
                                    className="text-zinc-600 hover:text-zinc-400 transition-colors ml-2 flex-shrink-0">
                                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                                </button>
                            </div>
                        ))}
                        <button
                            onClick={upload}
                            disabled={uploading}
                            className="mt-2 flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg disabled:opacity-50 transition-colors"
                        >
                            <Upload className="w-4 h-4" strokeWidth={1.75} />
                            {uploading ? 'Uploading…' : `Upload ${uploadQueue.length} file${uploadQueue.length > 1 ? 's' : ''}`}
                        </button>
                    </div>
                )}

                {uploadResults.length > 0 && (
                    <div className="mt-3 space-y-1">
                        {uploadResults.map((r, i) => (
                            <div key={i} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs ${
                                r.ok ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
                            }`}>
                                {r.ok ? <Check className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={2} /> : <X className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={2} />}
                                <span className="font-mono truncate">{r.filename}</span>
                                {r.error && <span className="opacity-75 ml-1">— {r.error}</span>}
                            </div>
                        ))}
                        <button onClick={() => setUploadResults([])} className="text-xs text-zinc-600 hover:text-zinc-400 transition-colors mt-1">
                            Clear
                        </button>
                    </div>
                )}
            </div>

            {/* Files list */}
            <div className="rounded-xl border border-white/[0.06] overflow-hidden mb-8" style={{ backgroundColor: '#1a1a1a' }}>
                <div className="px-5 py-3 border-b border-white/[0.06] flex items-center justify-between" style={{ backgroundColor: '#141414' }}>
                    <h2 className="text-xs font-medium text-zinc-500">
                        Files {!loadingFiles && `(${files.length})`}
                    </h2>
                    <button onClick={fetchFiles} className="text-xs text-zinc-600 hover:text-zinc-400 transition-colors">
                        Refresh
                    </button>
                </div>

                {loadingFiles ? (
                    <div className="px-5 py-8 text-center text-zinc-600 text-sm">Loading…</div>
                ) : files.length === 0 ? (
                    <div className="px-5 py-8 text-center text-zinc-600 text-sm">No files yet.</div>
                ) : (
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-left text-zinc-600 border-b border-white/[0.04]">
                                <th className="px-5 py-2.5 text-xs font-medium">File</th>
                                <th className="px-5 py-2.5 text-xs font-medium">Status</th>
                                <th className="px-5 py-2.5 text-xs font-medium">Size</th>
                                <th className="px-5 py-2.5 text-xs font-medium">Modified</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.03]">
                            {files.map((f) => (
                                <tr key={f.filename} className="hover:bg-white/[0.02] transition-colors">
                                    <td className="px-5 py-3 font-mono text-xs text-zinc-300">{f.filename}</td>
                                    <td className="px-5 py-3">
                                        <span className={`text-[11px] px-2 py-0.5 rounded border ${
                                            f.status === 'done'
                                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                                : f.status === 'failed'
                                                ? 'bg-red-500/10 text-red-400 border-red-500/20'
                                                : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                                        }`}>{f.status}</span>
                                    </td>
                                    <td className="px-5 py-3 text-xs text-zinc-500">{fmtSize(f.size)}</td>
                                    <td className="px-5 py-3 text-xs text-zinc-600 whitespace-nowrap">
                                        {new Date(f.mtime).toLocaleString()}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>

            {/* Danger zone */}
            <div className="rounded-xl border border-red-500/20 p-5">
                <h2 className="text-sm font-medium text-zinc-400 mb-1">Danger zone</h2>
                <p className="text-xs text-zinc-600 mb-4">
                    Permanently delete this collection and all its files. This cannot be undone.
                </p>
                <button
                    onClick={() => { setShowDelete(true); setDeleteConfirm(''); setDeleteError(''); }}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20 text-sm font-medium transition-colors"
                >
                    <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                    Delete collection
                </button>
            </div>

            {/* Delete confirmation modal */}
            {showDelete && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm" onClick={() => setShowDelete(false)}>
                    <div
                        className="w-full max-w-md rounded-2xl border border-white/[0.08] p-6 shadow-2xl"
                        style={{ backgroundColor: '#1a1a1a' }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center gap-3 mb-4">
                            <div className="w-9 h-9 rounded-xl bg-red-500/10 flex items-center justify-center flex-shrink-0">
                                <AlertTriangle className="w-4 h-4 text-red-400" strokeWidth={1.75} />
                            </div>
                            <div>
                                <h3 className="text-sm font-semibold text-white">Delete &ldquo;{col.name}&rdquo;</h3>
                                <p className="text-xs text-zinc-500 mt-0.5">This cannot be undone.</p>
                            </div>
                        </div>

                        <div className="rounded-lg border border-white/[0.06] px-4 py-3 mb-4 text-xs text-zinc-500 space-y-1" style={{ backgroundColor: '#141414' }}>
                            <p>This will remove:</p>
                            <ul className="list-disc list-inside space-y-0.5 mt-1 text-zinc-600">
                                <li>All files in <code className="font-mono">./data/{col.type === 'research' ? 'research' : col.type === 'pdf' ? 'pdfs' : 'spreadsheets'}/{col.slug}/</code></li>
                                {col.type === 'pdf' && col.owui_id && <li>The OWUI Knowledge collection and its documents</li>}
                                {col.type === 'research' && <li>The Quartz site</li>}
                                <li>The collection record</li>
                            </ul>
                        </div>

                        <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                            Type the collection name to confirm:
                        </label>
                        <input
                            type="text"
                            value={deleteConfirm}
                            onChange={(e) => setDeleteConfirm(e.target.value)}
                            placeholder={col.name}
                            autoFocus
                            className="w-full px-3 py-2 rounded-lg text-sm bg-[#262626] border border-white/[0.08] text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-red-500 focus:border-red-500 transition-colors mb-4"
                        />

                        {deleteError && (
                            <p className="text-xs text-red-400 mb-3">{deleteError}</p>
                        )}

                        <div className="flex gap-3">
                            <button
                                onClick={doDelete}
                                disabled={deleteConfirm !== col.name || deleting}
                                className="flex-1 py-2 bg-red-600 hover:bg-red-500 text-white text-sm font-medium rounded-lg disabled:opacity-40 transition-colors"
                            >
                                {deleting ? 'Deleting…' : 'Delete forever'}
                            </button>
                            <button
                                onClick={() => setShowDelete(false)}
                                className="px-4 py-2 text-sm text-zinc-400 hover:text-zinc-200 rounded-lg hover:bg-white/[0.05] transition-colors"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
