// src/app/api/access-request/route.ts
// POST { email } — the single entry point for the /signin page.
//
// Bifurcates server-side so the admin-vs-waitlist decision relies only on
// ADMIN_EMAIL (a server-side env var). It is no longer dependent on
// NEXT_PUBLIC_ADMIN_EMAIL being inlined at the production build time, which
// silently routed the admin into the waitlist branch on Vercel deploys that
// were built before the public var was available.
//
//   - admin email   -> server-side `signIn("nodemailer", ...)` sends the
//                      magic link; respond { outcome: "magic_link_sent" }
//   - any other email -> respond { outcome: "needs_waitlist_confirm" } and
//                      let the client render the consent UI; no magic link
//                      is ever sent, and nothing is written to the waitlist
//                      until the user clicks "Notify me" (POST /api/waitlist).

import { NextResponse } from "next/server";
import { signIn } from "@/auth";
import { apiError, handleRouteError, newRequestId } from "@/lib/api-error";
import { isInboxEmail } from "@/lib/inbox-contract";

export const runtime = "nodejs";

interface AccessRequestBody {
  email?: unknown;
}

export async function POST(req: Request): Promise<Response> {
  const requestId = newRequestId();
  const body = (await req.json().catch(() => ({}))) as AccessRequestBody;
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

  // Same rule as POST /api/waitlist (the Inbox's own), so an address that
  // could never join the waitlist is refused here, before the consent step.
  if (!isInboxEmail(email)) {
    return apiError(400, "A valid email is required.", requestId);
  }

  const adminEmail = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  const isAdmin = adminEmail.length > 0 && email === adminEmail;

  if (!isAdmin) {
    // Don't tell the caller whether the address was rejected or simply
    // didn't match — both produce the same response and the same UI.
    return NextResponse.json({ outcome: "needs_waitlist_confirm" });
  }

  try {
    await signIn("nodemailer", {
      email,
      redirect: false,
      redirectTo: "/coach",
    });
    return NextResponse.json({ outcome: "magic_link_sent" });
  } catch (err) {
    // Auth.js wraps the underlying error as { name: "AdapterError", cause },
    // and `err.message` is the bare class name — useless on its own.
    // handleRouteError unwraps one level of `cause` so the failure mode
    // (missing table, SMTP refused, etc.) appears in the redacted server log
    // under a request id; the client gets a generic message and that id.
    return handleRouteError("access-request", err, requestId);
  }
}
