import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequestResponse, requireAdmin, serverErrorResponse } from "@/lib/api/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { logAdminAction } from "@/lib/admin-audit";

const bodySchema = z.object({ decision: z.enum(["approve", "reject"]) });

/** Approve or reject a queued adjustment. The database refuses if you requested it yourself. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAdmin();
    if (auth.error || !auth.user) return auth.error!;
    const { id } = await ctx.params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return badRequestResponse("Invalid request.");

    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("admin_wallet_adjust_decide", { p_actor: auth.user.id, p_request: id, p_decision: parsed.data.decision });
    if (error) return serverErrorResponse(error);
    const r = data as { ok?: boolean; code?: string; user_id?: string; direction?: string; amount?: number; reference?: string; balance?: number; balance_before?: number; balance_after?: number } | null;
    if (!r?.ok) {
      const messages: Record<string, [number, string]> = {
        cannot_decide_own: [403, "You requested this adjustment, so a different admin must decide it."],
        not_pending: [409, "This request was already decided. Refresh the page."],
        forbidden: [403, "Only active admins can decide this."],
        insufficient_balance: [400, `The user's balance (₦${Number(r?.balance ?? 0).toLocaleString("en-NG")}) is too low for this debit. Reject it instead.`],
        not_found: [404, "Request not found."],
      };
      const [status, message] = messages[r?.code ?? ""] ?? [400, "That did not work."];
      return NextResponse.json({ error: message, code: r?.code }, { status });
    }

    await logAdminAction({ adminId: auth.user.id, action: `wallet_adjustment_${parsed.data.decision}`, targetType: "wallet_adjustment_request", targetId: id,
      before: { status: "pending" }, after: { status: r.code }, metadata: { userId: r.user_id, reference: r.reference, amount: r.amount, direction: r.direction } });

    if (r.code === "applied" && r.user_id) {
      await db.from("notifications").insert({
        user_id: r.user_id, type: "wallet_adjustment",
        title: r.direction === "credit" ? "Your wallet was credited" : "Your wallet was debited",
        body: `₦${Number(r.amount).toLocaleString("en-NG")} ${r.direction === "credit" ? "was added to" : "was removed from"} your wallet by our team. Reference ${r.reference}.`,
        metadata: { reference: r.reference },
      });
    }
    return NextResponse.json({ data: { ok: true, result: r.code } });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
