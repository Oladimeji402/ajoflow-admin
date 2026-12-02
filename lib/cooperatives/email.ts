import { after } from "next/server";
import { Resend } from "resend";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getUserAppUrl } from "@/lib/app-urls";

/** Sender must be on a domain verified in Resend. Override with COOP_EMAIL_FROM if needed. */
const FROM = process.env.COOP_EMAIL_FROM || "AjoFlow <noreply@ajoflow.com>";

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export type CoopEmail = { title: string; body: string; href?: string };

/** Build the message. Names and reasons are user-typed, so everything is escaped. Links only ever point at our own app. */
export function renderCoopEmail({ title, body, href }: CoopEmail) {
  const base = getUserAppUrl();
  const link = href && href.startsWith("/") && !href.startsWith("//") ? `${base}${href}` : `${base}/cooperatives`;
  const subject = title.replace(/[\r\n]+/g, " ").slice(0, 150);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0D1A6E">
  <p style="font-size:13px;font-weight:bold;margin:0 0 16px">AjoFlow</p>
  <h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(subject)}</h1>
  <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 20px">${escapeHtml(body).replace(/\n/g, "<br>")}</p>
  <p style="margin:0 0 24px"><a href="${escapeHtml(link)}" style="background:#1A35D4;color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:10px;font-size:14px;font-weight:bold">Open AjoFlow</a></p>
  <p style="font-size:12px;color:#94A3B8;margin:0">You received this because of your cooperative membership on AjoFlow. We will never ask for your password or PIN by email.</p>
</div>`;
  return { subject, html, text: `${subject}\n\n${body}\n\n${link}` };
}

async function deliver(userIds: string[], message: CoopEmail) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return;
  const { data: people } = await createSupabaseAdminClient().from("profiles").select("email, status").in("id", userIds);
  const resend = new Resend(key);
  const { subject, html, text } = renderCoopEmail(message);
  // One email per person: recipients never see each other's addresses.
  for (const p of people ?? []) {
    if (!p.email || p.status !== "active") continue;
    const { error } = await resend.emails.send({ from: FROM, to: [p.email], subject, html, text });
    if (error) console.error("[coop email]", error.name, error.message);
  }
}

/** Send after the response has gone out. Never throws: email must not undo or delay the action that caused it. */
export async function emailUsers(userIds: string[], message: CoopEmail) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (ids.length === 0) return;
  const run = async () => {
    try { await deliver(ids, message); } catch (e) { console.error("[coop email]", e); }
  };
  try { after(run); } catch { await run(); }
}
