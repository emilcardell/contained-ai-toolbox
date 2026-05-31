// Syncs research markdown files to Open WebUI Knowledge collections so they
// appear as # collections in chat. Fire-and-forget: write_file/delete_file
// always succeed even if OWUI is unreachable.

import https from 'https';
import http from 'http';
import path from 'path';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { base } from './fs.js';

const OWUI = (process.env.OWUI_INTERNAL_URL ?? '').replace(/\/$/, '');
const KEY  = process.env.OWUI_API_KEY ?? '';

interface SyncIndex {
    collection_id: string;
    files: Record<string, string>; // relative_path → owui file_id
}

function indexPath(slug: string): string {
    return path.join(base(), slug, '.owui-sync.json');
}

async function loadIndex(slug: string): Promise<SyncIndex | null> {
    try {
        return JSON.parse(await readFile(indexPath(slug), 'utf-8')) as SyncIndex;
    } catch {
        return null;
    }
}

async function saveIndex(slug: string, idx: SyncIndex): Promise<void> {
    const p = indexPath(slug);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, JSON.stringify(idx, null, 2));
}

function owuiReq(method: string, urlPath: string, body?: Buffer | object): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
        if (!OWUI) { reject(new Error('OWUI_INTERNAL_URL not configured')); return; }
        const u = new URL(OWUI + urlPath);
        const lib = u.protocol === 'https:' ? https : http;

        let payload: Buffer | null = null;
        let contentType = 'application/json';

        if (Buffer.isBuffer(body)) {
            payload = body;
            contentType = ''; // caller sets via marker
        } else if (body) {
            payload = Buffer.from(JSON.stringify(body));
        }

        const headers: Record<string, string | number> = {
            Authorization: `Bearer ${KEY}`,
            Accept: 'application/json',
        };
        if (payload && !Buffer.isBuffer(body)) {
            headers['Content-Type'] = contentType;
            headers['Content-Length'] = payload.length;
        }

        const req = lib.request({
            method,
            hostname: u.hostname,
            port: parseInt(u.port) || (u.protocol === 'https:' ? 443 : 80),
            path: u.pathname + u.search,
            headers,
        }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf-8');
                try { resolve(JSON.parse(text) as Record<string, unknown>); } catch { resolve({ raw: text }); }
            });
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

function multipartUpload(filename: string, content: string): { body: Buffer; contentType: string } {
    const boundary = `----ResearchMCPBoundary${Date.now()}`;
    const body = Buffer.concat([
        Buffer.from(
            `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
            `Content-Type: text/markdown; charset=utf-8\r\n\r\n`,
        ),
        Buffer.from(content, 'utf-8'),
        Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

async function owuiUpload(filename: string, content: string): Promise<string> {
    const { body, contentType } = multipartUpload(filename, content);
    const u = new URL(OWUI + '/api/v1/files/');
    const lib = u.protocol === 'https:' ? https : http;

    return new Promise((resolve, reject) => {
        const headers: Record<string, string | number> = {
            Authorization: `Bearer ${KEY}`,
            Accept: 'application/json',
            'Content-Type': contentType,
            'Content-Length': body.length,
        };
        const req = lib.request({
            method: 'POST',
            hostname: u.hostname,
            port: parseInt(u.port) || (u.protocol === 'https:' ? 443 : 80),
            path: u.pathname,
            headers,
        }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf-8');
                try {
                    const json = JSON.parse(text) as Record<string, unknown>;
                    if (typeof json.id === 'string') resolve(json.id);
                    else reject(new Error(`Upload failed: ${text.slice(0, 200)}`));
                } catch { reject(new Error(`Upload parse error: ${text.slice(0, 200)}`)); }
            });
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

async function findOrCreateCollection(slug: string): Promise<string> {
    const name = `research:${slug}`;
    const list = await owuiReq('GET', '/api/v1/knowledge/');
    // OWUI's list endpoint returns { items: [...] } (older builds: a bare array
    // or { data: [...] }). Handle all three so we reuse the existing collection
    // instead of creating a duplicate on every sync.
    const arr = (Array.isArray(list)
        ? list
        : (list?.items ?? list?.data ?? [])) as Record<string, unknown>[];
    const found = arr.find((c) => c.name === name);
    if (found && typeof found.id === 'string') return found.id;

    const created = await owuiReq('POST', '/api/v1/knowledge/create', {
        name,
        description: `Research collection: ${slug}`,
    });
    if (typeof created.id !== 'string') throw new Error(`Failed to create OWUI collection: ${JSON.stringify(created)}`);
    return created.id;
}

// Display name: use relative path with slashes replaced so OWUI shows context.
function displayName(relPath: string): string {
    return relPath.replace(/\//g, '__');
}

export async function syncFileToOwui(slug: string, relPath: string, content: string): Promise<boolean> {
    if (!OWUI || !KEY) return false;
    try {
        let idx = await loadIndex(slug) ?? { collection_id: '', files: {} };
        if (!idx.collection_id) idx.collection_id = await findOrCreateCollection(slug);

        const oldId = idx.files[relPath];
        if (oldId) {
            await owuiReq('DELETE', `/api/v1/knowledge/${idx.collection_id}/file/delete`, { file_id: oldId }).catch(() => {});
            await owuiReq('DELETE', `/api/v1/files/${oldId}`).catch(() => {});
        }

        const newId = await owuiUpload(displayName(relPath), content);
        await owuiReq('POST', `/api/v1/knowledge/${idx.collection_id}/file/add`, { file_id: newId });

        idx.files[relPath] = newId;
        await saveIndex(slug, idx);
        return true;
    } catch {
        return false;
    }
}

export async function removeFileFromOwui(slug: string, relPath: string): Promise<void> {
    if (!OWUI || !KEY) return;
    try {
        const idx = await loadIndex(slug);
        if (!idx) return;
        const fileId = idx.files[relPath];
        if (!fileId) return;
        await owuiReq('DELETE', `/api/v1/knowledge/${idx.collection_id}/file/delete`, { file_id: fileId }).catch(() => {});
        await owuiReq('DELETE', `/api/v1/files/${fileId}`).catch(() => {});
        delete idx.files[relPath];
        await saveIndex(slug, idx);
    } catch { /* non-fatal */ }
}
