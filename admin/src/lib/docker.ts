import http from 'http';

const PROXY = (process.env.DOCKER_PROXY_URL ?? 'http://docker-proxy:2375').replace(/\/$/, '');
const API = '/v1.43';

interface DockerResult {
    status: number;
    data: unknown;
}

async function dockerReq(method: string, path: string, body?: unknown): Promise<DockerResult> {
    const url = new URL(PROXY + API + path);
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body)) : null;

    return new Promise((resolve, reject) => {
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

const QUARTZ_IMAGE = process.env.QUARTZ_IMAGE ?? 'containedai/quartz:latest';
const DOCKER_NETWORK = process.env.DOCKER_NETWORK ?? 'contained-ai-toolbox_containedai';
const RESEARCH_HOST_PATH = (process.env.RESEARCH_HOST_PATH ?? '/data/research').replace(/\/$/, '');

export async function startQuartzContainer(slug: string, quartzBaseUrl: string): Promise<void> {
    const name = `quartz-${slug}`;

    await dockerReq('DELETE', `/containers/${name}?force=true`).catch(() => {});

    const create = await dockerReq('POST', `/containers/create?name=${name}`, {
        Image: QUARTZ_IMAGE,
        Env: [`QUARTZ_BASE_URL=${quartzBaseUrl}`],
        ExposedPorts: { '8080/tcp': {} },
        HostConfig: {
            Binds: [`${RESEARCH_HOST_PATH}/${slug}:/app/content:ro`],
            RestartPolicy: { Name: 'unless-stopped' },
        },
        NetworkingConfig: {
            EndpointsConfig: { [DOCKER_NETWORK]: {} },
        },
    });

    if ((create as DockerResult).status >= 300) {
        throw new Error(
            `Docker create failed (${(create as DockerResult).status}): ${JSON.stringify((create as DockerResult).data)}`,
        );
    }

    const start = await dockerReq('POST', `/containers/${name}/start`);
    if ((start as DockerResult).status >= 300 && (start as DockerResult).status !== 304) {
        throw new Error(`Docker start failed (${(start as DockerResult).status})`);
    }
}

export async function stopQuartzContainer(slug: string): Promise<void> {
    const name = `quartz-${slug}`;
    await dockerReq('POST', `/containers/${name}/stop?t=5`).catch(() => {});
    await dockerReq('DELETE', `/containers/${name}?force=true`).catch(() => {});
}

export type QuartzState = 'running' | 'stopped' | 'unknown';

export async function quartzContainerState(slug: string): Promise<QuartzState> {
    const name = `quartz-${slug}`;
    const result = await dockerReq('GET', `/containers/${name}/json`).catch(() => null);
    if (!result || (result as DockerResult).status === 404) return 'stopped';
    const data = (result as DockerResult).data as Record<string, unknown> | null;
    const status = (data?.State as Record<string, string> | undefined)?.Status;
    if (status === 'running') return 'running';
    if (!status) return 'unknown';
    return 'stopped';
}
