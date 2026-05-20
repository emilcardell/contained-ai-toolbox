'use client';

import { useEffect, useState, useCallback } from 'react';
import DropZone from '@/components/DropZone';
import StatusBadge from '@/components/StatusBadge';

interface Job {
    filename: string;
    assignment: string;
    status: 'queued' | 'done' | 'failed';
    mtime: number;
}

export default function PdfsPage() {
    const [jobs, setJobs] = useState<Job[]>([]);
    const [loading, setLoading] = useState(true);

    const fetchJobs = useCallback(() => {
        fetch('/api/jobs?type=pdf')
            .then((r) => (r.ok ? r.json() : []))
            .then((data) => {
                setJobs(Array.isArray(data) ? data : []);
                setLoading(false);
            });
    }, []);

    useEffect(() => {
        fetchJobs();
        const id = setInterval(fetchJobs, 10_000);
        return () => clearInterval(id);
    }, [fetchJobs]);

    return (
        <div className="p-8">
            <h1 className="text-2xl font-bold text-gray-900 mb-1">PDF Ingest</h1>
            <p className="text-sm text-gray-500 mb-8">
                Drop PDFs here to queue them for the n8n processing pipeline. Files land in the
                watched folder and are picked up automatically.
            </p>

            <div className="bg-white rounded-xl border border-gray-200 p-6 mb-8">
                <h2 className="text-base font-semibold text-gray-800 mb-4">Upload PDFs</h2>
                <DropZone
                    accept=".pdf"
                    uploadUrl="/api/upload/pdf"
                    assignmentsUrl="/api/assignments?type=pdf"
                    label="PDF files"
                    onUploadSuccess={fetchJobs}
                />
            </div>

            <div className="bg-white rounded-xl border border-gray-200 p-6">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-base font-semibold text-gray-800">Ingest status</h2>
                    <button
                        onClick={fetchJobs}
                        className="text-xs text-gray-400 hover:text-gray-600 transition-colors"
                    >
                        Refresh
                    </button>
                </div>

                {loading ? (
                    <p className="text-sm text-gray-400">Loading…</p>
                ) : jobs.length === 0 ? (
                    <p className="text-sm text-gray-400">No files yet.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-gray-500 border-b border-gray-100">
                                    <th className="pb-2 font-medium pr-4">File</th>
                                    <th className="pb-2 font-medium pr-4">Assignment</th>
                                    <th className="pb-2 font-medium pr-4">Status</th>
                                    <th className="pb-2 font-medium">Modified</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                                {jobs.map((job, i) => (
                                    <tr key={i} className="hover:bg-gray-50">
                                        <td className="py-2 pr-4 text-gray-900 font-mono text-xs max-w-xs truncate">
                                            {job.filename}
                                        </td>
                                        <td className="py-2 pr-4 text-gray-600">{job.assignment}</td>
                                        <td className="py-2 pr-4">
                                            <StatusBadge status={job.status} />
                                        </td>
                                        <td className="py-2 text-gray-400 whitespace-nowrap">
                                            {new Date(job.mtime).toLocaleString()}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
