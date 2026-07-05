import http from 'http';

const CADDY_ADMIN = (process.env.CADDY_ADMIN_URL ?? 'http://caddy:2019').replace(/\/$/, '');
const RESEARCH_PORT = process.env.RESEARCH_PORT ?? '8100';

async function caddyReq(method: string, path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
    return new Promise((resolve, reject) => {
        const url = new URL(CADDY_ADMIN + path);
        const payload = body !== undefined ? Buffer.from(JSON.stringify(body)) : null;
        const req = http.request(
            {
                hostname: url.hostname,
                port: parseInt(url.port || '80'),
                path: url.pathname + url.search,
                method,
                headers: {
                    'Content-Type': 'application/json',
                    ...(payload ? { 'Content-Length': payload.length } : {}),
                },
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (c: Buffer) => chunks.push(c));
                res.on('end', () => {
                    const txt = Buffer.concat(chunks).toString('utf8');
                    let data: unknown = txt;
                    try { data = JSON.parse(txt); } catch { /* keep text */ }
                    resolve({ status: res.statusCode ?? 0, data });
                });
            },
        );
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

async function findResearchServerId(): Promise<string> {
    const result = await caddyReq('GET', '/config/apps/http/servers');
    if ((result as { status: number }).status !== 200) {
        throw new Error(`Caddy API unavailable (${(result as { status: number }).status})`);
    }
    const servers = (result as { data: Record<string, { listen?: string[] }> }).data ?? {};
    for (const [id, srv] of Object.entries(servers)) {
        if (srv.listen?.some((l) => l === `:${RESEARCH_PORT}` || l.endsWith(`:${RESEARCH_PORT}`))) {
            return id;
        }
    }
    throw new Error(`No Caddy server found on port ${RESEARCH_PORT}. Make sure the Caddyfile has a :${RESEARCH_PORT} site block.`);
}

export async function addResearchRoute(slug: string): Promise<void> {
    const serverId = await findResearchServerId();

    const newRoute = {
        '@id': `quartz-${slug}`,
        match: [{ path: [`/${slug}/*`, `/${slug}`] }],
        handle: [
            {
                handler: 'subroute',
                routes: [
                    { handle: [{ handler: 'rewrite', strip_path_prefix: `/${slug}` }] },
                    { handle: [{ handler: 'reverse_proxy', upstreams: [{ dial: `quartz-${slug}:8080` }] }] },
                ],
            },
        ],
    };

    // Fetch current routes, drop any stale entry for this slug, prepend new
    // route so it comes before the catch-all 404 fallback.
    const existing = await caddyReq('GET', `/config/apps/http/servers/${serverId}/routes`);
    const routes = (Array.isArray((existing as { data: unknown }).data)
        ? (existing as { data: unknown[] }).data
        : []) as Record<string, unknown>[];

    const filtered = routes.filter((r) => r['@id'] !== `quartz-${slug}`);
    const updated = [newRoute, ...filtered];

    const result = await caddyReq('PATCH', `/config/apps/http/servers/${serverId}/routes`, updated);
    if ((result as { status: number }).status >= 300) {
        throw new Error(`Caddy route add failed: ${JSON.stringify((result as { data: unknown }).data)}`);
    }
}

export async function removeResearchRoute(slug: string): Promise<void> {
    await caddyReq('DELETE', `/id/quartz-${slug}`).catch(() => {});
}
