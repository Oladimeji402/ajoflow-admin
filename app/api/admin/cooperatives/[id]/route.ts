import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequestResponse, requireAdmin, serverErrorResponse } from "@/lib/api/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { logAdminAction } from "@/lib/admin-audit";
import { emailUsers } from "@/lib/cooperatives/email";

const DOC_BUCKET = "coop-documents";
const SIGNED_URL_SECONDS = 1800; // documents are private; links expire after 30 minutes

const idSchema = z.string().uuid();

const STOP = new Set(["co", "operative", "cooperative", "society", "societies", "ltd", "limited", "thrift", "credit", "multipurpose", "multi", "purpose", "and", "the", "of", "coop", "union", "association"]);
function tokens(s: string) {
  return new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t)));
}
/** A hint only: how much of the cooperative's distinctive name appears in the bank account name. */
function nameMatch(coopName: string, accountName: string | null) {
  if (!accountName) return { score: 0, level: "unknown" as const };
  const a = tokens(coopName);
  const b = tokens(accountName);
  if (a.size === 0 || b.size === 0) return { score: 0, level: "unknown" as const };
  let hit = 0;
  for (const t of a) if (b.has(t)) hit++;
  const score = Math.round((hit / a.size) * 100);
  return { score, level: score >= 70 ? ("good" as const) : score >= 40 ? ("partial" as const) : ("poor" as const) };
}

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const db = createSupabaseAdminClient();
    const { data: group, error } = await db.from("coop_groups").select("*").eq("id", id).maybeSingle();
    if (error) return serverErrorResponse(error);
    if (!group) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [{ data: creator }, { data: docs }, { data: paid }, { data: memberRows }, { count: activityCount }, { data: sameReg }, { data: sameName }] = await Promise.all([
      // Contact details only. National ID / BVN are never selected here.
      db.from("profiles").select("id, name, email, phone, created_at, status").eq("id", group.created_by).maybeSingle(),
      db.from("coop_documents").select("id, kind, storage_path, mime, size_bytes, sha256, created_at").eq("group_id", id),
      db.from("coop_contributions").select("amount").eq("group_id", id).limit(100000),
      db.from("coop_members").select("status").eq("group_id", id).limit(100000),
      db.from("audit_log").select("id", { count: "exact", head: true }).eq("target_type", "coop_group").eq("target_id", id),
      db.from("coop_groups").select("id, name, status, created_at").eq("registration_no", group.registration_no).neq("id", id),
      db.from("coop_groups").select("id, name, status, registration_no, created_at").ilike("name", group.name).neq("id", id),
    ]);

    const documents = await Promise.all(
      (docs ?? []).map(async (d) => {
        const { data: signed } = await db.storage.from(DOC_BUCKET).createSignedUrl(d.storage_path, SIGNED_URL_SECONDS);
        return { id: d.id, kind: d.kind, mime: d.mime, size_bytes: d.size_bytes, sha256: d.sha256, created_at: d.created_at, url: signed?.signedUrl ?? null };
      }),
    );

    const count = (st: string) => (memberRows ?? []).filter((m) => m.status === st).length;
    return NextResponse.json({
      data: {
        group,
        creator,
        documents,
        counts: {
          activeMembers: count("active"), pendingMembers: count("pending"), totalMembers: (memberRows ?? []).length,
          payments: (paid ?? []).length, paidIn: (paid ?? []).reduce((s, c) => s + Number(c.amount), 0),
          activity: activityCount ?? 0,
        },
        accountNameMatch: nameMatch(group.name, group.bank_account_name),
        possibleDuplicates: [
          ...(sameReg ?? []).map((g) => ({ ...g, reason: "Same registration number" })),
          ...(sameName ?? []).map((g) => ({ ...g, reason: "Same name" })),
        ],
      },
    });
  } catch (error) {
    return serverErrorResponse(error);
  }
}

const checklistSchema = z.object({
  certificateMatches: z.literal(true),   // certificate shows this name and registration number
  registrarConfirmed: z.literal(true),   // registration confirmed with the Registrar / state ministry
  byeLawsReviewed: z.literal(true),
  accountNameMatches: z.literal(true),   // bank account is in the cooperative's name
});

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("verify"), checklist: checklistSchema }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(10, "Give the applicant a clear reason (at least 10 characters).").max(500) }),
  z.object({ action: z.literal("request_changes"), note: z.string().trim().min(10, "Tell the applicant exactly what to fix (at least 10 characters).").max(500) }),
  z.object({ action: z.literal("freeze") }),
  z.object({ action: z.literal("unfreeze") }),
]);

const TRANSITIONS = {
  verify: { from: ["pending"], to: "active" },
  reject: { from: ["pending", "changes_requested"], to: "rejected" },
  request_changes: { from: ["pending"], to: "changes_requested" },
  freeze: { from: ["active"], to: "frozen" },
  unfreeze: { from: ["frozen"], to: "active" },
} as const;

/**
 * Review actions. Platform admins change a cooperative's status only; they cannot move, credit or debit its money.
 * Verify needs both documents on file and a completed checklist, and is recorded in the audit log.
 */
export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const auth = await requireAdmin();
    if (auth.error || !auth.user) return auth.error!;
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });

    let raw: unknown;
    try { raw = await request.json(); } catch { return badRequestResponse("Invalid JSON."); }
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) return badRequestResponse(parsed.error.issues[0]?.message ?? "Invalid request. Complete every checklist item before verifying.");
    const input = parsed.data;
    const t = TRANSITIONS[input.action];

    const db = createSupabaseAdminClient();

    if (input.action === "verify") {
      const { data: docs } = await db.from("coop_documents").select("kind").eq("group_id", id);
      const kinds = new Set((docs ?? []).map((d) => d.kind));
      if (!kinds.has("certificate") || !kinds.has("bye_laws")) {
        return NextResponse.json({ error: "Both the registration certificate and the bye-laws must be on file before this can be verified. Reject it so the applicant can resubmit." }, { status: 409 });
      }
    }

    const patch: Record<string, unknown> = { status: t.to };
    if (input.action === "verify") { patch.verified_at = new Date().toISOString(); patch.verified_by = auth.user.id; patch.rejection_reason = null; }
    if (input.action === "reject") patch.rejection_reason = input.reason;
    if (input.action === "request_changes") { patch.review_note = input.note; patch.changes_requested_at = new Date().toISOString(); }

    // Compare-and-set: only change the row if it is still in the expected state (two admins cannot both act).
    const { data, error } = await db.from("coop_groups").update(patch).eq("id", id).in("status", [...t.from]).select("id, name, status, created_by").maybeSingle();
    if (error) return serverErrorResponse(error);
    if (!data) return NextResponse.json({ error: "This cooperative was just changed by someone else. Refresh the page." }, { status: 409 });

    await logAdminAction({
      adminId: auth.user.id,
      action: `cooperative_${input.action}`,
      targetType: "coop_group",
      targetId: id,
      before: { status: t.from.join(" or ") },
      after: { status: t.to },
      metadata: {
        name: data.name,
        ...(input.action === "reject" ? { reason: input.reason } : {}),
        ...(input.action === "request_changes" ? { note: input.note } : {}),
        ...(input.action === "verify" ? { checklist: input.checklist } : {}),
      },
    });

    // Tell the applicant. A failed notification must never undo the decision.
    if (input.action === "request_changes") {
      const body = `${data.name}: ${input.note} Open the cooperative to replace your documents and send it back.`;
      await db.from("notifications").insert({ user_id: data.created_by, type: "coop_group_verification", title: "Changes needed on your cooperative application", body, metadata: { href: `/cooperatives/${id}/update`, groupId: id } });
      await emailUsers([data.created_by], { title: "Changes needed on your cooperative application", body, href: `/cooperatives/${id}/update` });
    }
    if (input.action === "verify" || input.action === "reject") {
      const { error: nErr } = await db.from("notifications").insert({
        user_id: data.created_by,
        type: "coop_group_verification",
        title: input.action === "verify" ? "Your cooperative is verified" : "Your cooperative application was not approved",
        body: input.action === "verify"
          ? `${data.name} is now live. Open it to invite members.`
          : `${data.name}: ${input.reason} You can register again with corrected documents.`,
        metadata: { href: input.action === "verify" ? `/cooperatives/${id}` : "/cooperatives/new", groupId: id },
      });
      if (nErr) console.error("[coop admin notify]", nErr.message);
      await emailUsers([data.created_by], {
        title: input.action === "verify" ? "Your cooperative is verified" : "Your cooperative application was not approved",
        body: input.action === "verify"
          ? `${data.name} is now live. Open it to invite members.`
          : `${data.name}: ${input.reason} You can register again with corrected documents.`,
        href: input.action === "verify" ? `/cooperatives/${id}` : "/cooperatives/new",
      });
    }

    return NextResponse.json({ data: { id: data.id, name: data.name, status: data.status } });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
