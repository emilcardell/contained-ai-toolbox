'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
    LayoutDashboard,
    Layers,
    GitBranch,
    ScrollText,
    LogOut,
    ChevronRight,
} from 'lucide-react';

const NAV = [
    { label: 'Dashboard', href: '/', icon: LayoutDashboard },
    { label: 'Collections', href: '/collections', icon: Layers },
    { label: 'Workflows', href: '/flows', icon: GitBranch },
    { label: 'Audit Log', href: '/audit', icon: ScrollText },
];

interface User {
    email: string;
    role: string;
}

export default function Nav() {
    const pathname = usePathname();
    const router = useRouter();
    const [user, setUser] = useState<User | null>(null);

    useEffect(() => {
        fetch('/api/auth/me')
            .then((r) => (r.ok ? r.json() : null))
            .then(setUser)
            .catch(() => { });
    }, []);

    const logout = async () => {
        await fetch('/api/auth/logout', { method: 'POST' });
        router.push('/login');
    };

    return (
        <aside className="w-56 flex-shrink-0 flex flex-col border-r border-white/[0.06]" style={{ backgroundColor: '#141414' }}>
            {/* Brand */}
            <div className="px-5 py-4 border-b border-white/[0.06]">
                <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded bg-blue-600 flex items-center justify-center flex-shrink-0">
                        <ChevronRight className="w-3.5 h-3.5 text-white" strokeWidth={2.5} />
                    </div>
                    <span className="font-semibold text-sm text-white tracking-tight">containedai admin</span>
                </div>
            </div>

            {/* Navigation */}
            <nav className="flex-1 py-3 px-2 space-y-0.5">
                {NAV.map((item) => {
                    const active =
                        item.href === '/'
                            ? pathname === '/'
                            : pathname === item.href || pathname.startsWith(item.href + '/');
                    const Icon = item.icon;
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                                active
                                    ? 'bg-white/10 text-white'
                                    : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'
                            }`}
                        >
                            <Icon className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
                            {item.label}
                        </Link>
                    );
                })}
            </nav>

            {/* Footer */}
            <div className="px-3 py-3 border-t border-white/[0.06]">
                {user && (
                    <div className="px-3 py-1.5 mb-1">
                        <p className="text-xs text-zinc-500 truncate" title={user.email}>{user.email}</p>
                        {user.role === 'admin' && (
                            <span className="text-[10px] text-blue-400 font-medium">admin</span>
                        )}
                    </div>
                )}
                <button
                    onClick={logout}
                    className="flex items-center gap-3 w-full px-3 py-2 rounded-lg text-sm text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-200 transition-colors"
                >
                    <LogOut className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
                    Sign out
                </button>
            </div>
        </aside>
    );
}
