// src/lib/submit-to-inbox.ts
// Thin wrapper around the verbatim WitUS Inbox sender. Reads the three
// INBOX_* env vars directly (matching this repo's convention: no validated
// env module). When any of them is unset, log once and short-circuit so dev
// and self-hosted setups work without the integration configured.
//
// Every send is shaped by `toInboxSubmission` (a blank name or an email the
// Inbox would refuse is left out, lengths capped). The callers run this inside
// `after()`, where nobody reads the result, so this wrapper never drops a
// failure silently: a refusal is logged with form_type and http_status, and a
// thrown fetch (DNS, TLS, reset) is caught and logged with status 0. Never the
// address, the name, the body or the secret. No retry: a 4xx is permanent, and
// the caller's local row is the copy of record.

import { sendToInbox, type InboxSubmission, type SendResult } from "./inbox-sender";
import { toInboxSubmission } from "./inbox-contract";

export async function submitToInbox(submission: InboxSubmission): Promise<SendResult> {
  const url = process.env.INBOX_INGEST_URL;
  const secret = process.env.INBOX_INGEST_SECRET;
  const slug = process.env.INBOX_SOURCE_SLUG;

  if (!url || !secret || !slug) {
    console.log("[inbox] dev-log fallback (env unset):", submission.form_type);
    return { ok: false as const, status: 0, detail: "env unset" };
  }

  const shaped = toInboxSubmission(submission);
  let result: SendResult;
  try {
    result = await sendToInbox({
      inboxUrl: url,
      hmacSecret: secret,
      sourceSlug: slug,
      submission: shaped,
    });
  } catch {
    console.error("[inbox] send threw", {
      source: slug,
      form_type: shaped.form_type,
      http_status: 0,
    });
    return { ok: false, status: 0, detail: "fetch threw" };
  }

  if (!result.ok) {
    console.error("[inbox] refused", {
      source: slug,
      form_type: shaped.form_type,
      http_status: result.status,
    });
  }
  return result;
}
