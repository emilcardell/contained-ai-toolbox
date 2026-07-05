'use client';

import { useState, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, FileText, Table2, BookOpen } from 'lucide-react';
import Link from 'next/link';

type CollectionType = 'pdf' | 'spreadsheet' | 'research';

const TYPES: { value: CollectionType; label: string; icon: React.ReactNode; description: string }[] = [
    {
        value: 'pdf',
        label: 'PDF',
        icon: <FileText className="w-4 h-4" strokeWidth={1.75} />,
        description: 'PDFs chunked, embedded, and used as a Knowledge collection in chats.',
    },
    {
        value: 'spreadsheet',
        label: 'Spreadsheet',
        icon: <Table2 className="w-4 h-4" strokeWidth={1.75} />,
        description: 'Excel / CSV files parsed to rows, queryable via SQL in chats.',
    },
    {
        value: 'research',
        label: 'Research',
        icon: <BookOpen className="w-4 h-4" strokeWidth={1.75} />,
        description: 'Markdown notes published as a live Quartz site. The model can read and write files.',
    },
];

export default function NewCollectionPage() {
    const router = useRouter();
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [type, setType] = useState<CollectionType>('pdf');
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState('');

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (!name.trim()) return;
        setCreating(true);
        setError('');

        const res = await fetch('/api/collections', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: name.trim(), description: description.trim(), type }),
        });

        setCreating(false);
        if (res.ok) {
            const col = await res.json() as { id: string };
            router.push(`/collections/${col.id}`);
        } else {
            const data = await res.json().catch(() => ({})) as { error?: string };
            setError(data.error ?? 'Failed to create collection');
        }
    };

    return (
        <div className="p-8 max-w-xl">
            <Link
                href="/collections"
                className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-300 mb-6 transition-colors"
            >
                <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                Collections
            </Link>

            <h1 className="text-xl font-semibold text-white mb-6">New collection</h1>

            <form onSubmit={submit} className="space-y-6">
                {/* Type selector */}
                <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-2">Type</label>
                    <div className="space-y-2">
                        {TYPES.map((t) => (
                            <button
                                key={t.value}
                                type="button"
                                onClick={() => setType(t.value)}
                                className={`w-full flex items-start gap-3 p-3.5 rounded-xl border text-left transition-colors ${
                                    type === t.value
                                        ? 'border-blue-500/50 bg-blue-500/10'
                                        : 'border-white/[0.06] hover:border-white/10'
                                }`}
                                style={{ backgroundColor: type === t.value ? undefined : '#1a1a1a' }}
                            >
                                <div className={`mt-0.5 flex-shrink-0 ${type === t.value ? 'text-blue-400' : 'text-zinc-500'}`}>
                                    {t.icon}
                                </div>
                                <div>
                                    <div className={`text-sm font-medium ${type === t.value ? 'text-white' : 'text-zinc-300'}`}>
                                        {t.label}
                                    </div>
                                    <div className="text-xs text-zinc-500 mt-0.5 leading-relaxed">{t.description}</div>
                                </div>
                                <div className={`ml-auto mt-0.5 w-4 h-4 rounded-full border flex-shrink-0 flex items-center justify-center ${
                                    type === t.value ? 'border-blue-500 bg-blue-500' : 'border-zinc-600'
                                }`}>
                                    {type === t.value && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                                </div>
                            </button>
                        ))}
                    </div>
                </div>

                {/* Name */}
                <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">Name</label>
                    <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. Q1 CVs, Invoice Archive, Acme Investigation"
                        required
                        className="w-full px-3 py-2 rounded-lg text-sm bg-[#262626] border border-white/[0.08] text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                    />
                </div>

                {/* Description */}
                <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                        Description <span className="text-zinc-600 font-normal">(optional)</span>
                    </label>
                    <input
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Short description of the collection"
                        className="w-full px-3 py-2 rounded-lg text-sm bg-[#262626] border border-white/[0.08] text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                    />
                </div>

                {error && (
                    <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
                        {error}
                    </p>
                )}

                <div className="flex gap-3 pt-1">
                    <button
                        type="submit"
                        disabled={creating || !name.trim()}
                        className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg disabled:opacity-50 transition-colors"
                    >
                        {creating ? 'Creating…' : 'Create collection'}
                    </button>
                    <Link
                        href="/collections"
                        className="px-5 py-2 text-sm text-zinc-400 hover:text-zinc-200 rounded-lg hover:bg-white/[0.05] transition-colors"
                    >
                        Cancel
                    </Link>
                </div>
            </form>
        </div>
    );
}
