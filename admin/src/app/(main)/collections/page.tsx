'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { Plus, FileText, Table2, BookOpen, ExternalLink, Layers } from 'lucide-react';

type CollectionType = 'pdf' | 'spreadsheet' | 'research';

interface Collection {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    type: CollectionType;
    created_at: string;
    quartz_url?: string | null;
    container_state?: string | null;
}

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

const TYPE_LABEL: Record<CollectionType, string> = {
    pdf: 'PDF',
    spreadsheet: 'Spreadsheet',
    research: 'Research',
};

type Filter = 'all' | CollectionType;

export default function CollectionsPage() {
    const [collections, setCollections] = useState<Collection[]>([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<Filter>('all');

    const fetchCollections = useCallback(() => {
        const url = filter === 'all' ? '/api/collections' : `/api/collections?type=${filter}`;
        fetch(url)
            .then((r) => (r.ok ? r.json() : []))
            .then((data) => { setCollections(Array.isArray(data) ? data : []); setLoading(false); });
    }, [filter]);

    useEffect(() => { setLoading(true); fetchCollections(); }, [fetchCollections]);

    const visible = collections;

    return (
        <div className="p-8 max-w-5xl">
            {/* Header */}
            <div className="flex items-center justify-between mb-6">
                <div>
                    <h1 className="text-xl font-semibold text-white mb-0.5">Collections</h1>
                    <p className="text-sm text-zinc-500">Organise PDFs, spreadsheets, and research notes.</p>
                </div>
                <Link
                    href="/collections/new"
                    className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors"
                >
                    <Plus className="w-4 h-4" strokeWidth={2} />
                    New collection
                </Link>
            </div>

            {/* Filter tabs */}
            <div className="flex items-center gap-1 mb-6 p-1 rounded-lg border border-white/[0.06] w-fit" style={{ backgroundColor: '#141414' }}>
                {(['all', 'pdf', 'spreadsheet', 'research'] as Filter[]).map((f) => (
                    <button
                        key={f}
                        onClick={() => setFilter(f)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors capitalize ${
                            filter === f
                                ? 'bg-white/10 text-white'
                                : 'text-zinc-500 hover:text-zinc-300'
                        }`}
                    >
                        {f}
                    </button>
                ))}
            </div>

            {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {[...Array(3)].map((_, i) => (
                        <div key={i} className="rounded-xl border border-white/[0.06] p-5 animate-pulse" style={{ backgroundColor: '#1a1a1a' }}>
                            <div className="h-3 bg-white/[0.06] rounded w-16 mb-3" />
                            <div className="h-4 bg-white/[0.08] rounded w-3/4 mb-2" />
                            <div className="h-3 bg-white/[0.04] rounded w-1/2" />
                        </div>
                    ))}
                </div>
            ) : visible.length === 0 ? (
                <div className="rounded-xl border border-white/[0.06] p-12 text-center" style={{ backgroundColor: '#1a1a1a' }}>
                    <Layers className="w-8 h-8 text-zinc-700 mx-auto mb-3" strokeWidth={1.5} />
                    <p className="text-sm text-zinc-500 mb-4">No collections yet.</p>
                    <Link
                        href="/collections/new"
                        className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors"
                    >
                        <Plus className="w-4 h-4" strokeWidth={2} />
                        Create your first collection
                    </Link>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {visible.map((c) => (
                        <CollectionCard key={c.id} collection={c} />
                    ))}
                </div>
            )}
        </div>
    );
}

function CollectionCard({ collection: c }: { collection: Collection }) {
    return (
        <Link
            href={`/collections/${c.id}`}
            className="group rounded-xl border border-white/[0.06] p-5 hover:border-white/10 hover:bg-white/[0.02] transition-all block"
            style={{ backgroundColor: '#1a1a1a' }}
        >
            {/* Type badge */}
            <div className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium mb-3 ${TYPE_COLOR[c.type]}`}>
                {TYPE_ICON[c.type]}
                {TYPE_LABEL[c.type]}
            </div>

            <h3 className="font-medium text-zinc-100 text-sm leading-snug mb-1 group-hover:text-white transition-colors">
                {c.name}
            </h3>

            {c.description && (
                <p className="text-xs text-zinc-500 leading-relaxed mb-3 line-clamp-2">{c.description}</p>
            )}

            <div className="flex items-center justify-between mt-auto pt-2">
                <span className="text-xs text-zinc-600">
                    {new Date(c.created_at).toLocaleDateString()}
                </span>

                {c.type === 'research' && c.quartz_url && (
                    <span
                        className="flex items-center gap-1 text-[11px] text-purple-400 hover:text-purple-300"
                        onClick={(e) => { e.preventDefault(); window.open(c.quartz_url!, '_blank'); }}
                    >
                        <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                        Site
                    </span>
                )}
                {c.type === 'research' && c.container_state && c.container_state !== 'running' && (
                    <span className="text-[11px] text-zinc-600 capitalize">{c.container_state}</span>
                )}
            </div>
        </Link>
    );
}
