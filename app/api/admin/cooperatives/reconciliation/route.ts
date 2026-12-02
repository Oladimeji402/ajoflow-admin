import { NextResponse } from "next/server";
import { requireAdmin, serverErrorResponse } from "@/lib/api/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { logAdminAction } from "@/lib/admin-audit";

/** Latest reconciliation runs (newest first). */
export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;
    const { data, error } = await createSupabaseAdminClient().from("coop_recon_runs")
      .select("id, ran_at, contributions, ledger_debits, contributions_total, ledger_total, missing_ledger, mismatched, orphaned_debits, detail")
      .order("ran_at", { ascending: false }).limit(20);
    if (error) return NextResponse.json({ data: [], available: false });
    return NextResponse.json({ data, available: true });
  } catch (error) {
    return serverErrorResponse(error);
  }
}

/** Run a reconciliation now. Read-only against payments; it only records the result. */
export async function POST() {
  try {
    const auth = await requireAdmin();
    if (auth.error || !auth.user) return auth.error!;
    const { data, error } = await createSupabaseAdminClient().rpc("coop_reconcile");
    if (error) return serverErrorResponse(error);
    await logAdminAction({ adminId: auth.user.id, action: "cooperative_reconcile_run", targetType: "coop_recon", targetId: String((data as { run_id?: string })?.run_id ?? "run"), metadata: { ok: (data as { ok?: boolean })?.ok } });
    return NextResponse.json({ data });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
