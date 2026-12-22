import Fastify from "fastify";
import { query } from "./db.js";

const app = Fastify({ logger: true });
const demo = process.argv.includes("--demo");

app.get("/health", async () => {
  await query("select 1");
  return { ok: true };
});

if (demo) {
  const { registerBookingDemo } = await import("./bookingDemo.js");
  registerBookingDemo(app);
}

await app.listen({ port: 3000, host: demo ? "127.0.0.1" : "0.0.0.0" });
