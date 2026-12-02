import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, serverErrorResponse } from "@/lib/api/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PAGE_SIZE, parseListQuery, safeSearch } from "@/lib/cooperatives/paging";

/** One page of a cooperative's payments, newest first. Server-side paging (10 per page). */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;
    const { id } = await ctx.params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const { page, q, from, to } = parseListQuery(request.url);
    const db = createSupabaseAdminClient();

    let query = db.from("coop_contributions").select("id, member_id, amount, period_label, reference, created_at", { count: "exact" }).eq("group_id", id);
    const needle = safeSearch(q);
    if (needle) {
      // Match a reference or period directly; or match member names, then filter by those members.
      const { data: named } = await db.from("coop_members").select("user_id").eq("group_id", id).ilike("display_name", `%${needle}%`).limit(200);
      const ids = (named ?? []).map((m) => m.user_id);
      const byMember = ids.length ? `,member_id.in.(${ids.join(",")})` : "";
      query = query.or(`reference.ilike.%${needle}%,period_label.ilike.%${needle}%${byMember}`);
    }
    const { data: rows, count, error } = await query.order("created_at", { ascending: false }).range(from, to);
    if (error) return serverErrorResponse(error);

    const memberIds = [...new Set((rows ?? []).map((r) => r.member_id))];
    const { data: names } = memberIds.length ? await db.from("coop_members").select("user_id, display_name, member_no").eq("group_id", id).in("user_id", memberIds) : { data: [] };
    const nameById = new Map((names ?? []).map((n) => [n.user_id, n]));

    return NextResponse.json({
      data: {
        page, pageSize: PAGE_SIZE, total: count ?? 0,
        rows: (rows ?? []).map((r) => ({ ...r, member_name: nameById.get(r.member_id)?.display_name ?? "Member", member_no: nameById.get(r.member_id)?.member_no ?? null })),
      },
    });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
