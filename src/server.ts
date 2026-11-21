import Fastify from "fastify";
import { query } from "./db.js";

const app = Fastify({ logger: true });

app.get("/health", async () => {
  await query("select 1");
  return { ok: true };
});

await app.listen({ port: 3000, host: "0.0.0.0" });
