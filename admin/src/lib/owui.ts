const OWUI = (process.env.OWUI_INTERNAL_URL ?? 'http://openwebui:8080').replace(/\/$/, '');

// Machine-to-machine calls use OWUI_API_KEY from env.
// User-facing calls (admin API routes) can pass the session JWT as token instead.
export function serviceToken(): string { return process.env.OWUI_API_KEY ?? ''; }

export interface KnowledgeCollection {
  id: string;
  name: string;
  description?: string;
  created_at: number;
  data?: { file_ids?: string[] };
}

export async function listKnowledge(token: string): Promise<KnowledgeCollection[]> {
  const res = await fetch(`${OWUI}/api/v1/knowledge/`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const data: unknown = await res.json();
  return Array.isArray(data) ? (data as KnowledgeCollection[]) : [];
}

export async function findOrCreateKnowledge(name: string, description: string, token: string): Promise<string | null> {
  const list = await listKnowledge(token);
  const found = list.find((c) => c.name === name);
  if (found) return found.id;

  const res = await fetch(`${OWUI}/api/v1/knowledge/create`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description }),
  });
  if (!res.ok) return null;
  const data = await res.json() as { id?: string };
  return typeof data.id === 'string' ? data.id : null;
}

export async function uploadKnowledgeFile(filename: string, content: string, token: string): Promise<string | null> {
  const boundary = `----AdminSyncBoundary${Date.now()}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/markdown; charset=utf-8\r\n\r\n`),
    Buffer.from(content, 'utf-8'),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const res = await fetch(`${OWUI}/api/v1/files/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body,
  });
  if (!res.ok) return null;
  const data = await res.json() as { id?: string };
  return typeof data.id === 'string' ? data.id : null;
}

export async function addFileToKnowledge(collectionId: string, fileId: string, token: string): Promise<boolean> {
  const res = await fetch(`${OWUI}/api/v1/knowledge/${collectionId}/file/add`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: fileId }),
  });
  return res.ok;
}

export async function removeFileFromKnowledge(collectionId: string, fileId: string, token: string): Promise<void> {
  await fetch(`${OWUI}/api/v1/knowledge/${collectionId}/file/delete`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: fileId }),
  }).catch(() => {});
}

export async function deleteKnowledgeFile(fileId: string, token: string): Promise<void> {
  await fetch(`${OWUI}/api/v1/files/${fileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {});
}
