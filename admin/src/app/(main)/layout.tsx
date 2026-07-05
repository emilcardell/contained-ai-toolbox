import Nav from '@/components/Nav';

export default function MainLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex h-screen overflow-hidden bg-[#0a0a0a]">
            <Nav />
            <main className="flex-1 overflow-y-auto">{children}</main>
        </div>
    );
}
