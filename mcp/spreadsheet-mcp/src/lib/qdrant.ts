// Qdrant client + helpers for the spreadsheets-meta collection.
import { QdrantClient } from '@qdrant/js-client-rest';

export const COLLECTION = process.env.QDRANT_COLLECTION ?? 'spreadsheets-meta';
const QDRANT_URL = process.env.QDRANT_URL ?? 'http://qdrant:6333';

export const qdrant = new QdrantClient({ url: QDRANT_URL });

export interface MetaPayload {
    spreadsheet_id: string;
    assignment: string;
    filename: string;
    download_path: string;
    summary: string;
}

/** Idempotent: create the collection + payload index if missing. */
export async function ensureCollection(): Promise<void> {
    const list = await qdrant.getCollections();
    const exists = list.collections.some((c) => c.name === COLLECTION);
    if (!exists) {
        await qdrant.createCollection(COLLECTION, {
            vectors: { size: 1024, distance: 'Cosine' },
        });
    }
    // Payload index on `assignment` so callers can scope.
    try {
        await qdrant.createPayloadIndex(COLLECTION, {
            field_name: 'assignment',
            field_schema: 'keyword',
        });
    } catch (e) {
        // 4xx if index already exists — ignore.
    }
}
