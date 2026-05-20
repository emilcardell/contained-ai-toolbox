type Status = 'queued' | 'done' | 'failed' | 'active' | 'inactive';

const STYLES: Record<Status, string> = {
    queued: 'bg-amber-100 text-amber-800',
    done: 'bg-green-100 text-green-800',
    failed: 'bg-red-100 text-red-800',
    active: 'bg-green-100 text-green-800',
    inactive: 'bg-gray-100 text-gray-600',
};

export default function StatusBadge({ status }: { status: Status }) {
    return (
        <span
            className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${STYLES[status] ?? 'bg-gray-100 text-gray-600'}`}
        >
            {status}
        </span>
    );
}
