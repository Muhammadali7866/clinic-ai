import { pipeline } from "@huggingface/transformers";

let extractor: any;
async function getExtractor() {
  return (extractor ??= await pipeline("feature-extraction", "Xenova/bge-small-en-v1.5"));
}

// Returns one normalized 384-number vector per text. First run downloads the model.
export async function embed(texts: string[]): Promise<number[][]> {
  const ex = await getExtractor();
  const out = await ex(texts, { pooling: "mean", normalize: true });
  return out.tolist();
}

export async function embedQuery(q: string): Promise<number[]> {
  const prefix = "Represent this sentence for searching relevant passages: ";
  return (await embed([prefix + q]))[0];
}
