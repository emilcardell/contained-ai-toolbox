import Nav from '@/components/Nav';

export default function MainLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex h-screen overflow-hidden">
            <Nav />
            <main className="flex-1 overflow-y-auto">{children}</main>
        </div>
    );
}
