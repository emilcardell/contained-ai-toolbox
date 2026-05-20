// bge-m3 embedding helper.
const EMBED_BASE = (process.env.EMBEDDINGS_BASE_URL ?? 'https://embed.example.com/v1').replace(/\/$/, '');
const EMBED_MODEL = process.env.EMBEDDINGS_MODEL ?? 'bge-m3';

export async function embed(text: string): Promise<number[]> {
    const res = await fetch(`${EMBED_BASE}/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: EMBED_MODEL, input: text }),
    });
    if (!res.ok) {
        throw new Error(`embed failed ${res.status}: ${await res.text()}`);
    }
    const j = (await res.json()) as { data: { embedding: number[] }[] };
    return j.data[0].embedding;
}
