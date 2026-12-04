import { readFileSync } from "node:fs";
import { pool } from "./db.js";

try {
  const schemaSql = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  await pool.query(schemaSql);
  console.log("Clinic tables reset and demo data loaded");
} finally {
  await pool.end();
}
