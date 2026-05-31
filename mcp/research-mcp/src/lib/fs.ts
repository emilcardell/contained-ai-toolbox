import { realpath, stat } from 'fs/promises';
import path from 'path';

const BASE = (process.env.RESEARCH_DATA_PATH ?? '/data/research').replace(/\/+$/, '');
const URL_BASE = (process.env.RESEARCH_URL_BASE ?? 'https://research.example.com').replace(/\/+$/, '');
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_FILE_SIZE = 512 * 1024; // 512 KB

export function base(): string {
    return BASE;
}

// Public URL of a research collection's published (Quartz) site.
export function collectionUrl(slug: string): string {
    return `${URL_BASE}/${slug}/`;
}

export function validateSlug(slug: string): void {
    if (!SLUG_RE.test(slug)) {
        throw new Error(`Invalid collection slug: "${slug}". Must be lowercase alphanumeric with hyphens.`);
    }
}

// Resolve and confirm a path stays inside BASE (or inside a specific collection root).
// Returns the absolute path.
export async function safePath(collectionSlug: string, relPath: string): Promise<string> {
    validateSlug(collectionSlug);

    // Prevent null bytes and obvious traversal components before fs.realpath
    if (relPath.includes('\0')) throw new Error('Null byte in path');

    const collectionRoot = path.join(BASE, collectionSlug);
    const target = path.join(collectionRoot, relPath);

    // Resolve the parent dir (file may not exist yet for writes)
    const parentDir = path.dirname(target);
    let resolvedParent: string;
    try {
        resolvedParent = await realpath(parentDir);
    } catch {
        // Parent doesn't exist yet — check the normalised path statically
        const normalised = path.normalize(target);
        if (!normalised.startsWith(collectionRoot + path.sep) && normalised !== collectionRoot) {
            throw new Error('Path escapes collection root');
        }
        return normalised;
    }

    const resolvedCollectionRoot = await realpath(collectionRoot).catch(() => collectionRoot);
    if (!resolvedParent.startsWith(resolvedCollectionRoot + path.sep) &&
        resolvedParent !== resolvedCollectionRoot) {
        throw new Error('Path escapes collection root');
    }

    return path.join(resolvedParent, path.basename(target));
}

export async function checkFileSize(filePath: string): Promise<void> {
    const info = await stat(filePath).catch(() => null);
    if (info && info.size > MAX_FILE_SIZE) {
        throw new Error(`File exceeds 512 KB limit (${info.size} bytes)`);
    }
}

export { MAX_FILE_SIZE };
