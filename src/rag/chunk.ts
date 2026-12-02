export type Chunk = { source: string; heading: string; text: string };

export function chunkMarkdown(source: string, md: string, maxWords = 120, overlap = 20): Chunk[] {
  const title = md.match(/^# (.+)$/m)?.[1] ?? source;
  const sections = md.split(/^## /m).slice(1); // part 0 is just the title line
  const out: Chunk[] = [];
  for (const sec of sections) {
    const [headingLine, ...rest] = sec.split("\n");
    const heading = headingLine.trim();
    const words = rest.join(" ").split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i += maxWords - overlap) {
      const body = words.slice(i, i + maxWords).join(" ");
      out.push({ source, heading, text: `${title} > ${heading}\n${body}` });
      if (i + maxWords >= words.length) break;
    }
  }
  return out;
}
