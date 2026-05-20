'use client';

import { useCallback, useEffect, useState } from 'react';
import type { DragEvent, ChangeEvent } from 'react';

interface DropZoneProps {
    accept?: string;
    uploadUrl: string;
    /** API route that returns string[] of existing assignment names */
    assignmentsUrl?: string;
    label: string;
    onUploadSuccess?: () => void;
}

interface UploadResult {
    filename: string;
    ok: boolean;
    error?: string;
}

export default function DropZone({ accept, uploadUrl, assignmentsUrl, label, onUploadSuccess }: DropZoneProps) {
    const [dragging, setDragging] = useState(false);
    const [selectedOption, setSelectedOption] = useState('');   // value from select, or '__new__'
    const [newName, setNewName] = useState('');                  // free-text when '__new__' chosen
    const [existingAssignments, setExistingAssignments] = useState<string[]>([]);
    const [files, setFiles] = useState<File[]>([]);
    const [uploading, setUploading] = useState(false);
    const [results, setResults] = useState<UploadResult[]>([]);

    // Derived: the actual assignment value sent on upload
    const assignment = selectedOption === '__new__' ? newName : selectedOption;

    useEffect(() => {
        if (!assignmentsUrl) return;
        fetch(assignmentsUrl)
            .then((r) => (r.ok ? r.json() : []))
            .then((data: string[]) => setExistingAssignments(Array.isArray(data) ? data : []))
            .catch(() => { });
    }, [assignmentsUrl]);

    const onDragOver = (e: DragEvent) => {
        e.preventDefault();
        setDragging(true);
    };
    const onDragLeave = () => setDragging(false);

    const onDrop = (e: DragEvent) => {
        e.preventDefault();
        setDragging(false);
        setFiles((prev) => [...prev, ...Array.from(e.dataTransfer.files)]);
    };

    const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
        if (e.target.files) {
            setFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
        }
    };

    const removeFile = useCallback((idx: number) => {
        setFiles((prev) => prev.filter((_, i) => i !== idx));
    }, []);

    const upload = async () => {
        if (!assignment.trim()) {
            alert('Enter an assignment / project name first.');
            return;
        }
        if (files.length === 0) {
            alert('Select at least one file.');
            return;
        }

        setUploading(true);
        const newResults: UploadResult[] = [];

        for (const file of files) {
            const fd = new FormData();
            fd.append('file', file);
            fd.append('assignment', assignment.trim());
            try {
                const res = await fetch(uploadUrl, { method: 'POST', body: fd });
                if (res.ok) {
                    newResults.push({ filename: file.name, ok: true });
                } else {
                    const err = await res.json().catch(() => ({}));
                    newResults.push({ filename: file.name, ok: false, error: err.error ?? 'Upload failed' });
                }
            } catch {
                newResults.push({ filename: file.name, ok: false, error: 'Network error' });
            }
        }

        setResults(newResults);
        setFiles([]);
        setUploading(false);
        onUploadSuccess?.();
    };

    return (
        <div className="space-y-4">
            <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                    Assignment / Project
                </label>

                {existingAssignments.length > 0 ? (
                    <select
                        value={selectedOption}
                        onChange={(e) => setSelectedOption(e.target.value)}
                        className="w-full max-w-xs px-3 py-2 border border-gray-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                        <option value="" disabled>Select an assignment…</option>
                        {existingAssignments.map((a) => (
                            <option key={a} value={a}>{a}</option>
                        ))}
                        <option value="__new__">＋ New assignment…</option>
                    </select>
                ) : (
                    // No existing assignments: go straight to free-text
                    <input
                        type="text"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="e.g. example-assignment"
                        className="w-full max-w-xs px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                )}

                {selectedOption === '__new__' && (
                    <input
                        type="text"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="New assignment name…"
                        autoFocus
                        className="mt-2 w-full max-w-xs px-3 py-2 border border-blue-400 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                )}

                <p className="text-xs text-gray-400 mt-1">
                    {existingAssignments.length > 0
                        ? 'Pick an existing assignment or create a new one.'
                        : 'Letters, numbers, and hyphens only.'}
                </p>
            </div>

            <div
                onDragOver={onDragOver}
                onDragLeave={onDragLeave}
                onDrop={onDrop}
                onClick={() => document.getElementById('drop-file-input')?.click()}
                className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors ${dragging
                        ? 'border-blue-500 bg-blue-50'
                        : 'border-gray-300 hover:border-gray-400 bg-white'
                    }`}
            >
                <p className="text-sm text-gray-500">
                    Drag &amp; drop {label} here, or click to select
                </p>
                {accept && <p className="text-xs text-gray-400 mt-1">Accepted: {accept}</p>}
                <input
                    id="drop-file-input"
                    type="file"
                    multiple
                    accept={accept}
                    onChange={onFileChange}
                    className="hidden"
                />
            </div>

            {files.length > 0 && (
                <ul className="space-y-1">
                    {files.map((f, i) => (
                        <li
                            key={i}
                            className="flex items-center justify-between bg-gray-50 border border-gray-200 rounded px-3 py-1.5 text-sm"
                        >
                            <span className="text-gray-700 truncate font-mono text-xs">{f.name}</span>
                            <button
                                onClick={() => removeFile(i)}
                                className="ml-2 text-gray-400 hover:text-red-500 transition-colors"
                            >
                                ✕
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            {files.length > 0 && (
                <button
                    onClick={upload}
                    disabled={uploading}
                    className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-md hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                    {uploading ? 'Uploading…' : `Upload ${files.length} file${files.length > 1 ? 's' : ''}`}
                </button>
            )}

            {results.length > 0 && (
                <ul className="space-y-1">
                    {results.map((r, i) => (
                        <li
                            key={i}
                            className={`text-sm px-3 py-1.5 rounded ${r.ok ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}
                        >
                            {r.ok ? '✓' : '✗'} {r.filename}
                            {r.error && <span className="ml-1 opacity-75">— {r.error}</span>}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
