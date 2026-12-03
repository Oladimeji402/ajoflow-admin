import { NextResponse } from "next/server";
import { requireAdmin, serverErrorResponse } from "@/lib/api/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/** Wallet adjustments: those waiting for a second admin, and recent history. */
export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.error || !auth.user) return auth.error!;
    const db = createSupabaseAdminClient();
    const { data: rows, error } = await db.from("wallet_adjustment_requests")
      .select("id, user_id, direction, amount, reason, requested_by, status, decided_by, decided_at, reference, created_at")
      .order("created_at", { ascending: false }).limit(100);
    if (error) return NextResponse.json({ data: { me: auth.user.id, rows: [] }, available: false });

    const ids = [...new Set((rows ?? []).flatMap((r) => [r.user_id, r.requested_by, r.decided_by]).filter(Boolean))] as string[];
    const { data: people } = ids.length ? await db.from("profiles").select("id, name, email").in("id", ids) : { data: [] as { id: string; name: string | null; email: string | null }[] };
    const who = new Map((people ?? []).map((p) => [p.id, p.name ?? p.email ?? "Unknown"]));
    return NextResponse.json({
      available: true,
      data: { me: auth.user.id, rows: (rows ?? []).map((r) => ({ ...r, user_name: who.get(r.user_id) ?? "Unknown", requested_by_name: who.get(r.requested_by) ?? "Unknown", decided_by_name: r.decided_by ? who.get(r.decided_by) ?? "Unknown" : null })) },
    });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
