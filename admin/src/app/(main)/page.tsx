'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

interface PdfJob {
    status: 'queued' | 'done' | 'failed';
}

interface Flow {
    active: boolean;
}

interface Stats {
    pdfsQueued: number;
    pdfsDone: number;
    pdfsFailed: number;
    spreadsheets: number;
    knowledge: number;
    flowsActive: number;
    flowsTotal: number;
}

export default function Dashboard() {
    const [stats, setStats] = useState<Stats | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        Promise.all([
            fetch('/api/jobs?type=pdf').then((r) => (r.ok ? r.json() : [])),
            fetch('/api/spreadsheets').then((r) => (r.ok ? r.json() : [])),
            fetch('/api/knowledge').then((r) => (r.ok ? r.json() : [])),
            fetch('/api/flows').then((r) => (r.ok ? r.json() : [])),
        ]).then(([pdfs, sheets, knowledge, flows]) => {
            const pdfList = Array.isArray(pdfs) ? (pdfs as PdfJob[]) : [];
            const flowList = Array.isArray(flows) ? (flows as Flow[]) : [];
            setStats({
                pdfsQueued: pdfList.filter((j) => j.status === 'queued').length,
                pdfsDone: pdfList.filter((j) => j.status === 'done').length,
                pdfsFailed: pdfList.filter((j) => j.status === 'failed').length,
                spreadsheets: Array.isArray(sheets) ? sheets.length : 0,
                knowledge: Array.isArray(knowledge) ? knowledge.length : 0,
                flowsActive: flowList.filter((f) => f.active).length,
                flowsTotal: flowList.length,
            });
            setLoading(false);
        });
    }, []);

    const cards = stats
        ? [
            { title: 'PDFs queued', value: stats.pdfsQueued, href: '/pdfs', color: 'border-amber-200 bg-amber-50' },
            { title: 'PDFs processed', value: stats.pdfsDone, href: '/pdfs', color: 'border-green-200 bg-green-50' },
            { title: 'PDFs failed', value: stats.pdfsFailed, href: '/pdfs', color: 'border-red-200 bg-red-50' },
            { title: 'Spreadsheets', value: stats.spreadsheets, href: '/spreadsheets', color: 'border-purple-200 bg-purple-50' },
            { title: 'Knowledge collections', value: stats.knowledge, href: '/knowledge', color: 'border-blue-200 bg-blue-50' },
            {
                title: 'Active workflows',
                value: `${stats.flowsActive} / ${stats.flowsTotal}`,
                href: '/flows',
                color: 'border-indigo-200 bg-indigo-50',
            },
        ]
        : [];

    return (
        <div className="p-8">
            <h1 className="text-2xl font-bold text-gray-900 mb-1">Dashboard</h1>
            <p className="text-sm text-gray-500 mb-8">Stack overview</p>

            {loading ? (
                <p className="text-sm text-gray-400">Loading…</p>
            ) : (
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
                    {cards.map((card) => (
                        <Link
                            key={card.title}
                            href={card.href}
                            className={`block rounded-xl border p-6 hover:shadow-md transition-shadow ${card.color}`}
                        >
                            <div className="text-3xl font-bold text-gray-900 mb-1">{card.value}</div>
                            <div className="text-sm text-gray-600">{card.title}</div>
                        </Link>
                    ))}
                </div>
            )}
        </div>
    );
}
