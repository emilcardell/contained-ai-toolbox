'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Layers, GitBranch, FileText, Table2, BookOpen } from 'lucide-react';

interface Collection { type: 'pdf' | 'spreadsheet' | 'research' }
interface Flow { active: boolean }

interface Stats {
    total: number;
    pdf: number;
    spreadsheet: number;
    research: number;
    flowsActive: number;
    flowsTotal: number;
}

export default function Dashboard() {
    const [stats, setStats] = useState<Stats | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        Promise.all([
            fetch('/api/collections').then((r) => (r.ok ? r.json() : [])),
            fetch('/api/flows').then((r) => (r.ok ? r.json() : [])),
        ]).then(([cols, flows]) => {
            const colList = Array.isArray(cols) ? cols as Collection[] : [];
            const flowList = Array.isArray(flows) ? flows as Flow[] : [];
            setStats({
                total: colList.length,
                pdf: colList.filter((c) => c.type === 'pdf').length,
                spreadsheet: colList.filter((c) => c.type === 'spreadsheet').length,
                research: colList.filter((c) => c.type === 'research').length,
                flowsActive: flowList.filter((f) => f.active).length,
                flowsTotal: flowList.length,
            });
            setLoading(false);
        });
    }, []);

    return (
        <div className="p-8 max-w-4xl">
            <h1 className="text-xl font-semibold text-white mb-0.5">Dashboard</h1>
            <p className="text-sm text-zinc-500 mb-8">Stack overview</p>

            {loading ? (
                <p className="text-sm text-zinc-600">Loading…</p>
            ) : stats && (
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                    <StatCard
                        href="/collections"
                        icon={<Layers className="w-4 h-4" strokeWidth={1.75} />}
                        label="Collections"
                        value={stats.total}
                        color="blue"
                    />
                    <StatCard
                        href="/collections?type=pdf"
                        icon={<FileText className="w-4 h-4" strokeWidth={1.75} />}
                        label="PDF"
                        value={stats.pdf}
                        color="amber"
                    />
                    <StatCard
                        href="/collections?type=spreadsheet"
                        icon={<Table2 className="w-4 h-4" strokeWidth={1.75} />}
                        label="Spreadsheet"
                        value={stats.spreadsheet}
                        color="green"
                    />
                    <StatCard
                        href="/collections?type=research"
                        icon={<BookOpen className="w-4 h-4" strokeWidth={1.75} />}
                        label="Research"
                        value={stats.research}
                        color="purple"
                    />
                    <StatCard
                        href="/flows"
                        icon={<GitBranch className="w-4 h-4" strokeWidth={1.75} />}
                        label="Active workflows"
                        value={`${stats.flowsActive} / ${stats.flowsTotal}`}
                        color="indigo"
                    />
                </div>
            )}
        </div>
    );
}

const colorMap: Record<string, string> = {
    blue:   'text-blue-400 bg-blue-500/10',
    amber:  'text-amber-400 bg-amber-500/10',
    green:  'text-emerald-400 bg-emerald-500/10',
    purple: 'text-purple-400 bg-purple-500/10',
    indigo: 'text-indigo-400 bg-indigo-500/10',
};

function StatCard({
    href, icon, label, value, color,
}: {
    href: string;
    icon: React.ReactNode;
    label: string;
    value: string | number;
    color: string;
}) {
    return (
        <Link
            href={href}
            className="rounded-xl border border-white/[0.06] p-5 hover:bg-white/[0.02] transition-colors"
            style={{ backgroundColor: '#1a1a1a' }}
        >
            <div className={`inline-flex p-2 rounded-lg mb-3 ${colorMap[color]}`}>
                {icon}
            </div>
            <div className="text-2xl font-semibold text-white mb-0.5">{value}</div>
            <div className="text-xs text-zinc-500">{label}</div>
        </Link>
    );
}
