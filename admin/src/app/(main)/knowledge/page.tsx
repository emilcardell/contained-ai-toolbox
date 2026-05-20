'use client';

import { useEffect, useState, useCallback } from 'react';

interface Collection {
    id: string;
    name: string;
    description?: string;
    created_at: number;
    data?: { file_ids?: string[] };
}

export default function KnowledgePage() {
    const [collections, setCollections] = useState<Collection[]>([]);
    const [loading, setLoading] = useState(true);
    const [showCreate, setShowCreate] = useState(false);
    const [creating, setCreating] = useState(false);
    const [newName, setNewName] = useState('');
    const [newDesc, setNewDesc] = useState('');

    const fetchCollections = useCallback(() => {
        fetch('/api/knowledge')
            .then((r) => (r.ok ? r.json() : []))
            .then((data) => {
                setCollections(Array.isArray(data) ? data : []);
                setLoading(false);
            });
    }, []);

    useEffect(() => {
        fetchCollections();
    }, [fetchCollections]);

    const createCollection = async () => {
        if (!newName.trim()) return;
        setCreating(true);
        const res = await fetch('/api/knowledge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: newName.trim(), description: newDesc.trim() }),
        });
        setCreating(false);
        if (res.ok) {
            setNewName('');
            setNewDesc('');
            setShowCreate(false);
            fetchCollections();
        } else {
            const err = await res.json().catch(() => ({}));
            alert((err as { error?: string }).error ?? 'Failed to create collection');
        }
    };

    const deleteCollection = async (id: string, name: string) => {
        if (!confirm(`Delete "${name}"? This will also remove associated files from Qdrant.`)) return;
        const res = await fetch(`/api/knowledge/${id}`, { method: 'DELETE' });
        if (res.ok) {
            fetchCollections();
        } else {
            alert('Failed to delete collection');
        }
    };

    return (
        <div className="p-8">
            <div className="flex items-center justify-between mb-1">
                <h1 className="text-2xl font-bold text-gray-900">Knowledge Collections</h1>
                <button
                    onClick={() => setShowCreate((v) => !v)}
                    className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-md hover:bg-blue-700 transition-colors"
                >
                    + New collection
                </button>
            </div>
            <p className="text-sm text-gray-500 mb-8">Manage Open WebUI Knowledge collections and their Qdrant backing.</p>

            {showCreate && (
                <div className="bg-white rounded-xl border border-gray-200 p-6 mb-6 space-y-4">
                    <h2 className="text-base font-semibold text-gray-800">New collection</h2>
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Name</label>
                        <input
                            type="text"
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            placeholder="e.g. Example Assignment CVs"
                            className="w-full max-w-sm px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                        <input
                            type="text"
                            value={newDesc}
                            onChange={(e) => setNewDesc(e.target.value)}
                            placeholder="Optional"
                            className="w-full max-w-sm px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                    </div>
                    <div className="flex gap-2">
                        <button
                            onClick={createCollection}
                            disabled={creating || !newName.trim()}
                            className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-md hover:bg-blue-700 disabled:opacity-50 transition-colors"
                        >
                            {creating ? 'Creating…' : 'Create'}
                        </button>
                        <button
                            onClick={() => setShowCreate(false)}
                            className="px-4 py-2 bg-gray-100 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-200 transition-colors"
                        >
                            Cancel
                        </button>
                    </div>
                </div>
            )}

            {loading ? (
                <p className="text-sm text-gray-400">Loading…</p>
            ) : collections.length === 0 ? (
                <p className="text-sm text-gray-400">No knowledge collections yet.</p>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {collections.map((c) => (
                        <div key={c.id} className="bg-white rounded-xl border border-gray-200 p-5">
                            <div className="flex items-start justify-between mb-2">
                                <h3 className="font-semibold text-gray-900 text-sm leading-snug">{c.name}</h3>
                                <button
                                    onClick={() => deleteCollection(c.id, c.name)}
                                    className="text-gray-300 hover:text-red-500 transition-colors text-xs ml-2 flex-shrink-0"
                                >
                                    Delete
                                </button>
                            </div>
                            {c.description && (
                                <p className="text-xs text-gray-500 mb-3 leading-relaxed">{c.description}</p>
                            )}
                            <div className="flex items-center gap-3 text-xs text-gray-400">
                                <span>{c.data?.file_ids?.length ?? 0} files</span>
                                <span>{new Date(c.created_at * 1000).toLocaleDateString()}</span>
                            </div>
                            <p className="mt-2 font-mono text-xs text-gray-300 break-all">{c.id}</p>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
