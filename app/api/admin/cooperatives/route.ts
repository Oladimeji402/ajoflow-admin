import { NextResponse } from "next/server";
import { requireAdmin, serverErrorResponse } from "@/lib/api/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * All cooperatives with member counts and recorded totals, for the verification queue.
 * Reads through the service role: coop tables are not readable by other users' sessions.
 */
export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;

    const db = createSupabaseAdminClient();
    const { data: groups, error } = await db
      .from("coop_groups")
      .select("id, name, registration_no, state, status, rejection_reason, plan_name, plan_amount, plan_frequency, bank_name, bank_account_no, bank_account_name, created_by, created_at, verified_at")
      .order("created_at", { ascending: false });

    // The migration may not be applied yet.
    if (error) return NextResponse.json({ data: [], available: false });

    const ids = (groups ?? []).map((g) => g.id);
    const [{ data: members }, { data: contributions }, { data: creators }, { data: docs }] = await Promise.all([
      ids.length ? db.from("coop_members").select("group_id, status").in("group_id", ids) : Promise.resolve({ data: [] }),
      ids.length ? db.from("coop_contributions").select("group_id, amount").in("group_id", ids) : Promise.resolve({ data: [] }),
      ids.length
        ? db.from("profiles").select("id, name, email, phone").in("id", (groups ?? []).map((g) => g.created_by))
        : Promise.resolve({ data: [] }),
      ids.length ? db.from("coop_documents").select("group_id").in("group_id", ids) : Promise.resolve({ data: [] }),
    ]);

    const memberCount = new Map<string, number>();
    for (const m of members ?? []) if (m.status === "active") memberCount.set(m.group_id, (memberCount.get(m.group_id) ?? 0) + 1);
    const total = new Map<string, number>();
    for (const c of contributions ?? []) total.set(c.group_id, (total.get(c.group_id) ?? 0) + Number(c.amount));
    const docCount = new Map<string, number>();
    for (const d of docs ?? []) docCount.set(d.group_id, (docCount.get(d.group_id) ?? 0) + 1);
    const creatorById = new Map((creators ?? []).map((p) => [p.id, p]));

    return NextResponse.json({
      available: true,
      data: (groups ?? []).map((g) => ({
        ...g,
        member_count: memberCount.get(g.id) ?? 0,
        recorded_total: total.get(g.id) ?? 0,
        document_count: docCount.get(g.id) ?? 0,
        creator: creatorById.get(g.created_by) ?? null,
      })),
    });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
