import { query } from "../db.js";
import { embedQuery } from "./embed.js";

export type Hit = { id: number; source: string; heading: string; text: string; score?: number };
export type Mode = "dense" | "sparse" | "hybrid";

export async function denseSearch(question: string, limit = 20): Promise<Hit[]> {
  const v = JSON.stringify(await embedQuery(question));
  return query<Hit>(
    `SELECT id, source, heading, text, 1 - (embedding <=> $1::vector) AS score
     FROM chunks ORDER BY embedding <=> $1::vector LIMIT $2`,
    [v, limit],
  );
}

export async function sparseSearch(question: string, limit = 20): Promise<Hit[]> {
  const words = question.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  if (words.length === 0) return [];
  const tsq = words.join(" | "); // OR, so a long question can still match
  return query<Hit>(
    `SELECT id, source, heading, text, ts_rank(tsv, to_tsquery('english', $1)) AS score
     FROM chunks WHERE tsv @@ to_tsquery('english', $1)
     ORDER BY score DESC LIMIT $2`,
    [tsq, limit],
  );
}

export function rrf(lists: Hit[][], k = 60): Hit[] {
  const score = new Map<number, number>();
  const item = new Map<number, Hit>();
  for (const list of lists) {
    list.forEach((h, i) => {
      score.set(h.id, (score.get(h.id) ?? 0) + 1 / (k + i + 1));
      item.set(h.id, h);
    });
  }
  return [...score].sort((a, b) => b[1] - a[1]).map(([id]) => item.get(id)!);
}

export async function search(question: string, mode: Mode = "hybrid", topK = 5) {
  const [dense, sparse] = await Promise.all([
    mode === "sparse" ? [] : denseSearch(question),
    mode === "dense" ? [] : sparseSearch(question),
  ]);
  const hits = mode === "dense" ? dense : mode === "sparse" ? sparse : rrf([dense, sparse]);
  return {
    hits: hits.slice(0, topK),
    bestDense: dense[0]?.score ?? 0,
    sparseCount: sparse.length,
  };
}
