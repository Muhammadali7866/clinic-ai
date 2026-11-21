import "dotenv/config";
import { z } from "zod";

const Env = z.object({
  ANTHROPIC_API_KEY: z.string().min(1),
  MODEL: z.string().min(1),
  DATABASE_URL: z.string().url(),
  INPUT_PRICE_PER_M: z.coerce.number().default(0),
  OUTPUT_PRICE_PER_M: z.coerce.number().default(0),
});

export const config = Env.parse(process.env);
