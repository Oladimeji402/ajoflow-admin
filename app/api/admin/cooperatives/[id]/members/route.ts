import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, serverErrorResponse } from "@/lib/api/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PAGE_SIZE, parseListQuery, safeSearch } from "@/lib/cooperatives/paging";

const STATUSES = new Set(["active", "pending", "suspended", "exited"]);
const ROLES = new Set(["member", "admin", "co_admin", "fin_officer", "auditor"]);

/** One page of a cooperative's members, with each member's total paid in. Server-side paging (10 per page). */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;
    const { id } = await ctx.params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const { page, q, status, role, from, to } = parseListQuery(request.url);
    const db = createSupabaseAdminClient();

    let query = db
      .from("coop_members")
      .select("user_id, display_name, member_no, role, status, joined_at", { count: "exact" })
      .eq("group_id", id);
    if (STATUSES.has(status)) query = query.eq("status", status);
    if (ROLES.has(role)) query = query.eq("role", role);
    const needle = safeSearch(q);
    if (needle) query = query.or(`display_name.ilike.%${needle}%,member_no.ilike.%${needle}%`);

    const { data: members, count, error } = await query.order("member_no", { ascending: true, nullsFirst: false }).order("display_name").range(from, to);
    if (error) return serverErrorResponse(error);

    // Totals for just the members on this page.
    const ids = (members ?? []).map((m) => m.user_id);
    const totals = new Map<string, { total: number; last: string | null; count: number }>();
    if (ids.length) {
      const { data: pays } = await db.from("coop_contributions").select("member_id, amount, created_at").eq("group_id", id).in("member_id", ids).order("created_at", { ascending: false }).limit(20000);
      for (const p of pays ?? []) {
        const t = totals.get(p.member_id) ?? { total: 0, last: null, count: 0 };
        t.total += Number(p.amount); t.count += 1; t.last = t.last ?? p.created_at;
        totals.set(p.member_id, t);
      }
    }

    return NextResponse.json({
      data: {
        page, pageSize: PAGE_SIZE, total: count ?? 0,
        rows: (members ?? []).map((m) => ({ ...m, paid_in: totals.get(m.user_id)?.total ?? 0, payments: totals.get(m.user_id)?.count ?? 0, last_paid: totals.get(m.user_id)?.last ?? null })),
      },
    });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
