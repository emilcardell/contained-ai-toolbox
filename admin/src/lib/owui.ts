const OWUI = process.env.OWUI_INTERNAL_URL ?? 'http://openwebui:8080';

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
