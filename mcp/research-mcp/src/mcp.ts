// containedai research MCP server.
//
// Exposes six tools to LLM clients (Open WebUI via mcpo):
//
//   list_research_collections()
//     Lists all research collections available on the filesystem.
//
//   list_files(collection_slug, folder?)
//     Lists markdown files (and subdirectories) within a collection.
//
//   read_file(collection_slug, file_path)
//     Reads the content of a markdown file.
//
//   write_file(collection_slug, file_path, content)
//     Creates or overwrites a markdown file (max 512 KB).
//
//   delete_file(collection_slug, file_path)
//     Deletes a markdown file.
//
//   create_folder(collection_slug, folder_path)
//     Creates a directory inside a collection.
//
// Transport: stdio. mcpo wraps this as an OpenAPI endpoint that Open WebUI
// registers as a tool server.

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
    readdir,
    readFile,
    writeFile,
    unlink,
    mkdir,
    stat,
} from 'fs/promises';
import path from 'path';
import { base, validateSlug, safePath, checkFileSize, collectionUrl, MAX_FILE_SIZE } from './lib/fs.js';
import { syncFileToOwui, removeFileFromOwui } from './lib/owui.js';

// ---------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------

interface ListCollectionsResult {
    collections: { slug: string; file_count: number; url: string }[];
}

async function listResearchCollections(): Promise<ListCollectionsResult> {
    const baseDir = base();
    const entries = await readdir(baseDir, { withFileTypes: true }).catch(() => []);
    const collections: { slug: string; file_count: number; url: string }[] = [];

    for (const e of entries) {
        if (!e.isDirectory()) continue;
        const files = await readdir(path.join(baseDir, e.name), { recursive: true }).catch(() => []);
        const mdCount = (files as string[]).filter((f) => f.endsWith('.md')).length;
        collections.push({ slug: e.name, file_count: mdCount, url: collectionUrl(e.name) });
    }

    return { collections };
}

interface FileEntry {
    name: string;
    path: string;
    type: 'file' | 'directory';
    size: number;
    modified: string;
}

async function listFiles(collectionSlug: string, folder?: string): Promise<{ collection_url: string; files: FileEntry[] }> {
    validateSlug(collectionSlug);
    const baseDir = base();
    const collectionRoot = path.join(baseDir, collectionSlug);
    const scanDir = folder
        ? await safePath(collectionSlug, folder)
        : collectionRoot;

    const entries = await readdir(scanDir, { withFileTypes: true }).catch(() => []);
    const files: FileEntry[] = [];

    for (const e of entries) {
        if (!e.isFile() && !e.isDirectory()) continue;
        if (e.isFile() && !e.name.endsWith('.md')) continue;

        const abs = path.join(scanDir, e.name);
        const info = await stat(abs).catch(() => null);
        const rel = path.relative(collectionRoot, abs).replace(/\\/g, '/');
        files.push({
            name: e.name,
            path: rel,
            type: e.isDirectory() ? 'directory' : 'file',
            size: info?.size ?? 0,
            modified: info ? info.mtime.toISOString() : '',
        });
    }

    files.sort((a, b) => a.path.localeCompare(b.path));
    return { collection_url: collectionUrl(collectionSlug), files };
}

async function readFileContent(collectionSlug: string, filePath: string): Promise<{ content: string; size: number; collection_url: string }> {
    const abs = await safePath(collectionSlug, filePath);
    const info = await stat(abs).catch(() => null);
    if (!info || !info.isFile()) throw new Error(`File not found: ${filePath}`);
    if (info.size > MAX_FILE_SIZE) throw new Error(`File exceeds 512 KB limit`);

    const content = await readFile(abs, 'utf-8');
    return { content, size: info.size, collection_url: collectionUrl(collectionSlug) };
}

async function writeFileContent(
    collectionSlug: string,
    filePath: string,
    content: string,
): Promise<{ ok: boolean; path: string; size: number; owui_synced: boolean }> {
    if (!filePath.endsWith('.md')) throw new Error('Only .md files are supported');
    const abs = await safePath(collectionSlug, filePath);

    const encoded = Buffer.from(content, 'utf-8');
    if (encoded.length > MAX_FILE_SIZE) throw new Error('Content exceeds 512 KB limit');

    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, encoded);

    const owui_synced = await syncFileToOwui(collectionSlug, filePath, content).catch(() => false);
    return { ok: true, path: filePath, size: encoded.length, owui_synced };
}

async function deleteFileContent(collectionSlug: string, filePath: string): Promise<{ ok: boolean }> {
    const abs = await safePath(collectionSlug, filePath);
    const info = await stat(abs).catch(() => null);
    if (!info) throw new Error(`File not found: ${filePath}`);
    if (!info.isFile()) throw new Error('Target is not a file');

    await removeFileFromOwui(collectionSlug, filePath).catch(() => {});
    await unlink(abs);
    return { ok: true };
}

async function createFolder(collectionSlug: string, folderPath: string): Promise<{ ok: boolean; path: string }> {
    const abs = await safePath(collectionSlug, folderPath);
    await mkdir(abs, { recursive: true });
    return { ok: true, path: folderPath };
}

// ---------------------------------------------------------------------------
// MCP wiring
// ---------------------------------------------------------------------------

const server = new Server(
    { name: 'containedai-research', version: '0.1.0' },
    { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
        {
            name: 'list_research_collections',
            description:
                'List all available research collections. Returns each collection slug, ' +
                'a count of its markdown files, and the public URL of its browsable site. ' +
                'Call this first to know which collection to work with. When reporting a ' +
                'collection to the user, include its `url`.',
            inputSchema: { type: 'object', properties: {} },
        },
        {
            name: 'list_files',
            description:
                'List markdown files and subdirectories inside a research collection. ' +
                'Pass an optional `folder` (relative path within the collection) to list a subfolder. ' +
                'Returns the collection\'s public `collection_url`, plus per file: name, relative path, ' +
                'type (file/directory), size in bytes, and last modified time. ' +
                'Include `collection_url` when reporting results to the user.',
            inputSchema: {
                type: 'object',
                properties: {
                    collection_slug: { type: 'string', description: 'The collection slug (e.g. "my-research").' },
                    folder: { type: 'string', description: 'Optional subfolder path relative to collection root.' },
                },
                required: ['collection_slug'],
            },
        },
        {
            name: 'read_file',
            description: 'Read the full content of a markdown file in a research collection.',
            inputSchema: {
                type: 'object',
                properties: {
                    collection_slug: { type: 'string' },
                    file_path: { type: 'string', description: 'Path to the file, relative to the collection root (e.g. "notes/overview.md").' },
                },
                required: ['collection_slug', 'file_path'],
            },
        },
        {
            name: 'write_file',
            description:
                'Create or overwrite a markdown (.md) file in a research collection. ' +
                'Parent directories are created automatically. Maximum file size is 512 KB.',
            inputSchema: {
                type: 'object',
                properties: {
                    collection_slug: { type: 'string' },
                    file_path: { type: 'string', description: 'Destination path relative to collection root. Must end in .md.' },
                    content: { type: 'string', description: 'Full markdown content to write.' },
                },
                required: ['collection_slug', 'file_path', 'content'],
            },
        },
        {
            name: 'delete_file',
            description: 'Delete a markdown file from a research collection.',
            inputSchema: {
                type: 'object',
                properties: {
                    collection_slug: { type: 'string' },
                    file_path: { type: 'string' },
                },
                required: ['collection_slug', 'file_path'],
            },
        },
        {
            name: 'create_folder',
            description: 'Create a subdirectory inside a research collection.',
            inputSchema: {
                type: 'object',
                properties: {
                    collection_slug: { type: 'string' },
                    folder_path: { type: 'string', description: 'Directory path relative to collection root.' },
                },
                required: ['collection_slug', 'folder_path'],
            },
        },
    ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    let result: unknown;
    try {
        switch (name) {
            case 'list_research_collections':
                result = await listResearchCollections();
                break;
            case 'list_files':
                result = await listFiles(
                    args.collection_slug as string,
                    args.folder as string | undefined,
                );
                break;
            case 'read_file':
                result = await readFileContent(
                    args.collection_slug as string,
                    args.file_path as string,
                );
                break;
            case 'write_file':
                result = await writeFileContent(
                    args.collection_slug as string,
                    args.file_path as string,
                    args.content as string,
                );
                break;
            case 'delete_file':
                result = await deleteFileContent(
                    args.collection_slug as string,
                    args.file_path as string,
                );
                break;
            case 'create_folder':
                result = await createFolder(
                    args.collection_slug as string,
                    args.folder_path as string,
                );
                break;
            default:
                result = { error: `unknown tool: ${name}` };
        }
    } catch (err) {
        result = { error: String((err as Error).message ?? err) };
    }
    return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
});

async function backfillOwui(): Promise<void> {
    const baseDir = base();
    const colEntries = await readdir(baseDir, { withFileTypes: true }).catch(() => []);
    for (const col of colEntries) {
        if (!col.isDirectory()) continue;
        const slug = col.name;
        const colDir = path.join(baseDir, slug);
        let tracked: Set<string> = new Set();
        try {
            const idx = JSON.parse(await readFile(path.join(colDir, '.owui-sync.json'), 'utf-8')) as { files: Record<string, string> };
            tracked = new Set(Object.keys(idx.files));
        } catch { /* no index yet */ }
        const all = await readdir(colDir, { recursive: true }).catch(() => []) as string[];
        for (const f of all) {
            if (typeof f !== 'string' || !f.endsWith('.md')) continue;
            const relPath = f.replace(/\\/g, '/');
            if (tracked.has(relPath)) continue;
            try {
                const content = await readFile(path.join(colDir, relPath), 'utf-8');
                await syncFileToOwui(slug, relPath, content);
            } catch { /* non-fatal */ }
        }
    }
    console.error('[research-mcp] OWUI backfill done');
}

async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('[research-mcp] server up on stdio');
    backfillOwui().catch(() => {});
}

main().catch((err) => {
    console.error('[research-mcp] fatal', err);
    process.exit(1);
});
