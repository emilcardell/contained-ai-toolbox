import pool from './db';

export type CollectionType = 'pdf' | 'spreadsheet' | 'research';

export interface Collection {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    type: CollectionType;
    owui_id: string | null;
    created_at: string;
    // research_meta joined fields
    quartz_url?: string | null;
    container_state?: string | null;
}

export function toSlug(name: string): string {
    return name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
}

export async function listCollections(type?: CollectionType): Promise<Collection[]> {
    const { rows } = await pool.query<Collection>(
        `SELECT c.*, rm.quartz_url, rm.container_state
         FROM collections c
         LEFT JOIN research_meta rm ON rm.collection_id = c.id
         WHERE c.deleted_at IS NULL
           AND ($1::text IS NULL OR c.type = $1)
         ORDER BY c.created_at DESC`,
        [type ?? null],
    );
    return rows;
}

export async function getCollection(id: string): Promise<Collection | null> {
    const { rows } = await pool.query<Collection>(
        `SELECT c.*, rm.quartz_url, rm.container_state, rm.starter_applied
         FROM collections c
         LEFT JOIN research_meta rm ON rm.collection_id = c.id
         WHERE c.id = $1 AND c.deleted_at IS NULL`,
        [id],
    );
    return rows[0] ?? null;
}

export async function createCollection(
    name: string,
    slug: string,
    description: string,
    type: CollectionType,
    owui_id?: string,
): Promise<Collection> {
    const { rows } = await pool.query<Collection>(
        `INSERT INTO collections (name, slug, description, type, owui_id)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [name, slug, description || null, type, owui_id ?? null],
    );
    return rows[0];
}

export async function softDeleteCollection(id: string): Promise<void> {
    await pool.query(
        `UPDATE collections SET deleted_at = now() WHERE id = $1`,
        [id],
    );
}

export async function insertResearchMeta(collectionId: string, quartzUrl: string, containerName: string): Promise<void> {
    await pool.query(
        `INSERT INTO research_meta (collection_id, quartz_url, container_name, starter_applied)
         VALUES ($1, $2, $3, true)
         ON CONFLICT (collection_id) DO NOTHING`,
        [collectionId, quartzUrl, containerName],
    );
}

export async function auditLog(action: string, userId: string | null, details: Record<string, unknown>): Promise<void> {
    await pool.query(
        `INSERT INTO audit_log (action, user_id, details) VALUES ($1, $2, $3)`,
        [action, userId, JSON.stringify(details)],
    ).catch(() => { /* non-fatal */ });
}
