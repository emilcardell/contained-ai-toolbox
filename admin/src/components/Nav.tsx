'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

const NAV = [
    { label: 'Dashboard', href: '/' },
    { label: 'PDF Ingest', href: '/pdfs' },
    { label: 'Spreadsheets', href: '/spreadsheets' },
    { label: 'Knowledge', href: '/knowledge' },
    { label: 'Workflows', href: '/flows' },
    { label: 'Audit Log', href: '/audit' },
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
        <aside className="w-56 flex-shrink-0 bg-gray-900 text-gray-100 flex flex-col">
            <div className="px-6 py-5 border-b border-gray-800">
                <span className="font-bold text-base tracking-tight">boxai admin</span>
            </div>

            <nav className="flex-1 py-4 space-y-0.5 px-3">
                {NAV.map((item) => {
                    const active =
                        item.href === '/'
                            ? pathname === '/'
                            : pathname === item.href || pathname.startsWith(item.href + '/');
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            className={`flex items-center px-3 py-2 rounded-md text-sm font-medium transition-colors ${active
                                    ? 'bg-blue-600 text-white'
                                    : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                                }`}
                        >
                            {item.label}
                        </Link>
                    );
                })}
            </nav>

            <div className="px-6 py-4 border-t border-gray-800 text-xs">
                {user && (
                    <div className="text-gray-400 truncate mb-2" title={user.email}>
                        {user.email}
                        {user.role === 'admin' && (
                            <span className="ml-1 text-blue-400">(admin)</span>
                        )}
                    </div>
                )}
                <button
                    onClick={logout}
                    className="text-gray-500 hover:text-white transition-colors"
                >
                    Log out
                </button>
            </div>
        </aside>
    );
}
