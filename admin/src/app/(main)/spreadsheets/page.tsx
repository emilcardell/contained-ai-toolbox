'use client';

import { useEffect, useState, useCallback } from 'react';
import DropZone from '@/components/DropZone';

interface Spreadsheet {
    id: string;
    assignment: string;
    filename: string;
    uploaded_at: string;
    download_path: string;
    sheet_count: number;
}

export default function SpreadsheetsPage() {
    const [sheets, setSheets] = useState<Spreadsheet[]>([]);
    const [loading, setLoading] = useState(true);

    const fetchSheets = useCallback(() => {
        fetch('/api/spreadsheets')
            .then((r) => (r.ok ? r.json() : []))
            .then((data) => {
                setSheets(Array.isArray(data) ? data : []);
                setLoading(false);
            });
    }, []);

    useEffect(() => {
        fetchSheets();
    }, [fetchSheets]);

    return (
        <div className="p-8">
            <h1 className="text-2xl font-bold text-gray-900 mb-1">Spreadsheets</h1>
            <p className="text-sm text-gray-500 mb-8">
                Upload Excel or CSV files to queue for ingestion into the spreadsheet database.
                Once processed by n8n they appear in the table below.
            </p>

            <div className="bg-white rounded-xl border border-gray-200 p-6 mb-8">
                <h2 className="text-base font-semibold text-gray-800 mb-4">Upload spreadsheets</h2>
                <DropZone
                    accept=".xlsx,.xls,.csv"
                    uploadUrl="/api/upload/spreadsheet"
                    assignmentsUrl="/api/assignments?type=spreadsheet"
                    label="spreadsheet files"
                    onUploadSuccess={fetchSheets}
                />
            </div>

            <div className="bg-white rounded-xl border border-gray-200 p-6">
                <h2 className="text-base font-semibold text-gray-800 mb-4">Ingested spreadsheets</h2>

                {loading ? (
                    <p className="text-sm text-gray-400">Loading…</p>
                ) : sheets.length === 0 ? (
                    <p className="text-sm text-gray-400">No spreadsheets ingested yet.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-gray-500 border-b border-gray-100">
                                    <th className="pb-2 font-medium pr-4">File</th>
                                    <th className="pb-2 font-medium pr-4">Assignment</th>
                                    <th className="pb-2 font-medium pr-4">Sheets</th>
                                    <th className="pb-2 font-medium">Uploaded</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                                {sheets.map((s) => (
                                    <tr key={s.id} className="hover:bg-gray-50">
                                        <td className="py-2 pr-4 text-gray-900 font-mono text-xs">{s.filename}</td>
                                        <td className="py-2 pr-4 text-gray-600">{s.assignment}</td>
                                        <td className="py-2 pr-4 text-gray-500">{s.sheet_count}</td>
                                        <td className="py-2 text-gray-400 whitespace-nowrap">
                                            {new Date(s.uploaded_at).toLocaleString()}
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
