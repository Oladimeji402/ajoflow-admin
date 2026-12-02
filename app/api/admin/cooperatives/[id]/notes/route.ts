import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequestResponse, requireAdmin, serverErrorResponse } from "@/lib/api/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { logAdminAction } from "@/lib/admin-audit";
import { PAGE_SIZE, parseListQuery } from "@/lib/cooperatives/paging";

type Ctx = { params: Promise<{ id: string }> };

/** Internal staff notes on a cooperative. Never shown to the applicant or members. 10 per page. */
export async function GET(request: Request, ctx: Ctx) {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;
    const { id } = await ctx.params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { page, from, to } = parseListQuery(request.url);
    const db = createSupabaseAdminClient();
    const { data: rows, count, error } = await db.from("coop_admin_notes").select("id, admin_id, note, created_at", { count: "exact" }).eq("group_id", id).order("created_at", { ascending: false }).range(from, to);
    if (error) return serverErrorResponse(error);
    const ids = [...new Set((rows ?? []).map((r) => r.admin_id))];
    const { data: admins } = ids.length ? await db.from("profiles").select("id, name, email").in("id", ids) : { data: [] as { id: string; name: string | null; email: string | null }[] };
    const nameOf = new Map((admins ?? []).map((a) => [a.id, a.name ?? a.email ?? "Admin"]));
    return NextResponse.json({ data: { page, pageSize: PAGE_SIZE, total: count ?? 0, rows: (rows ?? []).map((r) => ({ ...r, admin_name: nameOf.get(r.admin_id) ?? "Admin" })) } });
  } catch (error) {
    return serverErrorResponse(error);
  }
}

const bodySchema = z.object({ note: z.string().trim().min(1, "Write a note.").max(2000) });

export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireAdmin();
    if (auth.error || !auth.user) return auth.error!;
    const { id } = await ctx.params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return badRequestResponse(parsed.error.issues[0]?.message ?? "Invalid note.");
    const { error } = await createSupabaseAdminClient().from("coop_admin_notes").insert({ group_id: id, admin_id: auth.user.id, note: parsed.data.note });
    if (error) return serverErrorResponse(error);
    await logAdminAction({ adminId: auth.user.id, action: "cooperative_note_added", targetType: "coop_group", targetId: id, metadata: {} });
    return NextResponse.json({ data: { ok: true } }, { status: 201 });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
