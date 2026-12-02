import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, serverErrorResponse } from "@/lib/api/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PAGE_SIZE, parseListQuery } from "@/lib/cooperatives/paging";

/** One page of review actions taken on a cooperative (from the audit log). */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;
    const { id } = await ctx.params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const { page, from, to } = parseListQuery(request.url);
    const db = createSupabaseAdminClient();
    const { data: rows, count, error } = await db
      .from("audit_log").select("id, admin_id, action, metadata, created_at", { count: "exact" })
      .eq("target_type", "coop_group").eq("target_id", id).order("created_at", { ascending: false }).range(from, to);
    if (error) return serverErrorResponse(error);

    const adminIds = [...new Set((rows ?? []).map((r) => r.admin_id).filter(Boolean))] as string[];
    const { data: admins } = adminIds.length ? await db.from("profiles").select("id, name, email").in("id", adminIds) : { data: [] as { id: string; name: string | null; email: string | null }[] };
    const nameById = new Map((admins ?? []).map((a) => [a.id, a.name ?? a.email ?? "Admin"]));

    return NextResponse.json({
      data: {
        page, pageSize: PAGE_SIZE, total: count ?? 0,
        rows: (rows ?? []).map((r) => ({ ...r, admin_name: r.admin_id ? nameById.get(r.admin_id) ?? "Admin" : "System" })),
      },
    });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
