type Status = 'queued' | 'done' | 'failed' | 'active' | 'inactive';

const STYLES: Record<Status, string> = {
    queued:   'bg-amber-500/10 text-amber-400 border border-amber-500/20',
    done:     'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20',
    failed:   'bg-red-500/10 text-red-400 border border-red-500/20',
    active:   'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20',
    inactive: 'bg-zinc-800 text-zinc-500 border border-zinc-700',
};

export default function StatusBadge({ status }: { status: Status }) {
    return (
        <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${STYLES[status] ?? 'bg-zinc-800 text-zinc-500'}`}>
            {status}
        </span>
    );
}
