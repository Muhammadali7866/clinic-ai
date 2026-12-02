import { readdirSync, readFileSync } from "node:fs";
import { pool, query } from "../db.js";
import { chunkMarkdown } from "./chunk.js";
import { embed } from "./embed.js";

await pool.query(`
  DROP TABLE IF EXISTS chunks;
  CREATE TABLE chunks (
    id serial PRIMARY KEY,
    source text NOT NULL,
    heading text NOT NULL,
    text text NOT NULL,
    embedding vector(384) NOT NULL,
    tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED
  );
  CREATE INDEX chunks_tsv_idx ON chunks USING gin (tsv);
  CREATE INDEX chunks_emb_idx ON chunks USING hnsw (embedding vector_cosine_ops);
`);

const dir = new URL("../../docs/", import.meta.url);
const chunks = readdirSync(dir)
  .filter((f) => f.endsWith(".md"))
  .flatMap((f) => chunkMarkdown(f, readFileSync(new URL(f, dir), "utf8")));
console.log(`${chunks.length} chunks`);

for (let i = 0; i < chunks.length; i += 16) {
  const batch = chunks.slice(i, i + 16);
  const vectors = await embed(batch.map((c) => c.text));
  for (let j = 0; j < batch.length; j++) {
    await query(
      "INSERT INTO chunks (source, heading, text, embedding) VALUES ($1, $2, $3, $4::vector)",
      [batch[j].source, batch[j].heading, batch[j].text, JSON.stringify(vectors[j])],
    );
  }
}
console.log("ingested");
await pool.end();
