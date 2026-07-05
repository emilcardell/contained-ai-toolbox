import { NextRequest, NextResponse } from 'next/server';

const N8N = (process.env.N8N_INTERNAL_URL ?? 'http://n8n:5678').replace(/\/$/, '');
const N8N_KEY = process.env.N8N_API_KEY ?? '';

const WORKFLOW_NAMES: Record<string, string> = {
    pdf: 'pdf-ingest',
    spreadsheet: 'xlsx-ingest',
};

interface N8NExecution {
    id: string;
    startedAt: string;
    stoppedAt: string | null;
    status: string;
}

export async function GET(request: NextRequest) {
    const t = request.cookies.get('session')?.value;
    if (!t) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!N8N_KEY) return NextResponse.json({ error: 'N8N_API_KEY not configured' }, { status: 503 });

    const type = request.nextUrl.searchParams.get('type');
    if (!type || !WORKFLOW_NAMES[type]) {
        return NextResponse.json({ error: 'Invalid type' }, { status: 400 });
    }

    const wfName = WORKFLOW_NAMES[type];
    const h = { 'X-N8N-API-KEY': N8N_KEY };

    try {
        const wfRes = await fetch(`${N8N}/api/v1/workflows?limit=100`, { headers: h });
        if (!wfRes.ok) return NextResponse.json({ error: 'n8n error' }, { status: 502 });
        const wfBody = await wfRes.json() as { data: { id: string; name: string; active: boolean }[] };
        const workflow = wfBody.data?.find((w) => w.name === wfName);
        if (!workflow) return NextResponse.json({ workflowId: null, active: false, running: false, lastRun: null, lastStatus: null });

        const [lastRes, runningRes] = await Promise.all([
            fetch(`${N8N}/api/v1/executions?workflowId=${workflow.id}&limit=1&includeData=false`, { headers: h }),
            fetch(`${N8N}/api/v1/executions?workflowId=${workflow.id}&status=running&limit=1&includeData=false`, { headers: h }),
        ]);

        const lastExec: N8NExecution | null = lastRes.ok
            ? ((await lastRes.json() as { data: N8NExecution[] }).data?.[0] ?? null)
            : null;
        const runningCount = runningRes.ok
            ? ((await runningRes.json() as { data: unknown[] }).data?.length ?? 0)
            : 0;

        return NextResponse.json({
            workflowId: workflow.id,
            workflowName: workflow.name,
            active: workflow.active,
            running: runningCount > 0,
            lastRun: lastExec?.startedAt ?? null,
            lastStatus: lastExec?.status ?? null,
        });
    } catch {
        return NextResponse.json({ error: 'Could not reach n8n' }, { status: 502 });
    }
}
