import { z } from "zod";

export const PAGE_SIZE = 10;

const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  q: z.string().trim().max(80).default(""),
  status: z.string().trim().max(20).default(""),
  role: z.string().trim().max(20).default(""),
});

/** Parse ?page= &q= &status= &role=. Anything invalid falls back to a safe default instead of erroring. */
export function parseListQuery(url: string) {
  const sp = new URL(url).searchParams;
  const parsed = querySchema.safeParse({
    page: sp.get("page") ?? undefined,
    q: sp.get("q") ?? undefined,
    status: sp.get("status") ?? undefined,
    role: sp.get("role") ?? undefined,
  });
  const v = parsed.success ? parsed.data : querySchema.parse({});
  return { ...v, from: (v.page - 1) * PAGE_SIZE, to: (v.page - 1) * PAGE_SIZE + PAGE_SIZE - 1 };
}

/**
 * Allow-list for anything that goes into a PostgREST filter or an ILIKE pattern: letters (any language), digits,
 * spaces, dot, hyphen and slash. Everything else, including quotes, commas, brackets, semicolons, % and _, becomes a space.
 */
export function safeSearch(q: string) {
  return q.replace(/[^\p{L}\p{N}\s.\-/]/gu, " ").replace(/\s+/g, " ").trim();
}
