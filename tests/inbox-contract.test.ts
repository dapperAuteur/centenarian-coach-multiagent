// tests/inbox-contract.test.ts
// The WitUS Inbox (witus-inbox app/api/ingest/route.ts) refuses the WHOLE
// submission with a 400 when submitter_email fails zod 4's
// z.string().email().max(255) or submitter_name is empty. Before 2026-12-09
// this app checked the waitlist address with a loose pattern and discarded
// the send's result inside after(), so a refused signup vanished without a
// log line. Each test names the old behavior it would have caught.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { isInboxEmail, toInboxSubmission } from "@/lib/inbox-contract";

const OLD_LOOSE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Addresses the old check let through that the Inbox refuses.
const LOOSE_BUT_REFUSED = [
  "a!b@x.io",
  "sam@example.c",
  "jane@gmail.c0m",
  ".lead@example.com",
  "two..dots@example.com",
  "a@b_c.com",
  `${"a".repeat(251)}@x.io`, // 256 characters, one over the cap
];

const mocks = vi.hoisted(() => ({
  sendToInbox: vi.fn(),
  afterCallbacks: [] as Array<() => Promise<void>>,
  inserted: [] as unknown[],
}));

vi.mock("@/lib/inbox-sender", () => ({ sendToInbox: mocks.sendToInbox }));
vi.mock("@/lib/db", () => ({
  getDb: () => ({
    insert: () => ({
      values: (v: unknown) => ({
        onConflictDoNothing: async () => {
          mocks.inserted.push(v);
        },
      }),
    }),
  }),
}));
vi.mock("@/auth", () => ({ signIn: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (fn: () => Promise<void>) => {
    mocks.afterCallbacks.push(fn);
  },
}));

const ENV_KEYS = ["INBOX_INGEST_URL", "INBOX_INGEST_SECRET", "INBOX_SOURCE_SLUG"] as const;
const savedEnv: Record<string, string | undefined> = {};
let errorSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.INBOX_INGEST_URL = "https://inbox.test/api/ingest";
  process.env.INBOX_INGEST_SECRET = "x".repeat(32);
  process.env.INBOX_SOURCE_SLUG = "coach";
  mocks.sendToInbox.mockReset();
  mocks.afterCallbacks.length = 0;
  mocks.inserted.length = 0;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.restoreAllMocks();
});

const allLogged = () => JSON.stringify([...errorSpy.mock.calls, ...logSpy.mock.calls]);

describe("isInboxEmail: the Inbox's own email rule", () => {
  it("uses the same email pattern as the Inbox's zod (4.3.6)", () => {
    // witus-inbox's lockfile pins zod 4.3.6; this is its regexes.email, read 2026-12-09.
    // If a zod bump here changes the pattern, this fails: compare it with the Inbox's zod
    // before updating the line, or the app will accept addresses the Inbox refuses.
    expect(z.regexes.email.source).toBe(
      String.raw`^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$`,
    );
  });

  it.each(LOOSE_BUT_REFUSED)("refuses %s, which the old loose pattern accepted", (addr) => {
    expect(OLD_LOOSE_EMAIL.test(addr)).toBe(true);
    expect(isInboxEmail(addr)).toBe(false);
  });

  it.each(["sam@example.com", "first.last+tag@sub.example.co.uk", `${"a".repeat(250)}@x.io`])(
    "accepts %s",
    (addr) => expect(isInboxEmail(addr)).toBe(true),
  );
});

describe("toInboxSubmission: the one shaping step before the send", () => {
  it("omits a blank or whitespace-only name instead of sending it", () => {
    for (const name of ["", "   "]) {
      expect(
        toInboxSubmission({ form_type: "x", submitter_name: name, payload: {} }),
      ).not.toHaveProperty("submitter_name");
    }
  });

  it("trims and caps the name at 255", () => {
    expect(toInboxSubmission({ form_type: "x", submitter_name: " Sam ", payload: {} }).submitter_name).toBe("Sam");
    expect(
      toInboxSubmission({ form_type: "x", submitter_name: "n".repeat(400), payload: {} }).submitter_name,
    ).toHaveLength(255);
  });

  it("never cuts a name in the middle of a character", () => {
    // 128 emoji are 256 UTF-16 units; a plain slice(0, 255) ends on a lone high
    // surrogate, which is not valid text once it reaches the Inbox's database.
    const name = toInboxSubmission({
      form_type: "x",
      submitter_name: "\u{1F600}".repeat(128),
      payload: {},
    }).submitter_name;
    expect(name).toBe("\u{1F600}".repeat(127));
    expect(/[\uD800-\uDBFF]$/.test(name ?? "")).toBe(false);
  });

  it("omits an email the Inbox would refuse", () => {
    for (const addr of [...LOOSE_BUT_REFUSED, "", "  "]) {
      expect(
        toInboxSubmission({ form_type: "x", submitter_email: addr, payload: {} }),
      ).not.toHaveProperty("submitter_email");
    }
  });

  it("allows only normal or high priority and caps form_type at 120", () => {
    expect(
      toInboxSubmission({ form_type: "x", priority: "urgent" as unknown as "high", payload: {} }).priority,
    ).toBe("normal");
    expect(toInboxSubmission({ form_type: "f".repeat(200), payload: {} }).form_type).toHaveLength(120);
  });
});

describe("submitToInbox: never silent, never logs the address", () => {
  it("logs a refusal with form_type and http_status", async () => {
    mocks.sendToInbox.mockResolvedValue({ ok: false, status: 400, detail: '{"ok":false}' });
    const { submitToInbox } = await import("@/lib/submit-to-inbox");
    const res = await submitToInbox({
      form_type: "waitlist-signup",
      submitter_email: "sam@example.com",
      payload: { email: "sam@example.com" },
    });
    expect(res.ok).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith("[inbox] refused", {
      source: "coach",
      form_type: "waitlist-signup",
      http_status: 400,
    });
    expect(allLogged()).not.toContain("sam@example.com");
  });

  it("catches a thrown fetch and logs status 0", async () => {
    mocks.sendToInbox.mockRejectedValue(new TypeError("fetch failed"));
    const { submitToInbox } = await import("@/lib/submit-to-inbox");
    const res = await submitToInbox({ form_type: "waitlist-signup", payload: {} });
    expect(res).toMatchObject({ ok: false, status: 0 });
    expect(errorSpy).toHaveBeenCalledWith("[inbox] send threw", {
      source: "coach",
      form_type: "waitlist-signup",
      http_status: 0,
    });
  });

  it("sends the shaped submission", async () => {
    mocks.sendToInbox.mockResolvedValue({ ok: true, status: 201, id: "id" });
    const { submitToInbox } = await import("@/lib/submit-to-inbox");
    await submitToInbox({
      form_type: "waitlist-signup",
      submitter_email: " sam@example.com ",
      submitter_name: "  ",
      payload: { a: 1 },
    });
    expect(mocks.sendToInbox.mock.calls[0][0].submission).toEqual({
      form_type: "waitlist-signup",
      submitter_email: "sam@example.com",
      priority: "normal",
      payload: { a: 1 },
    });
  });
});

describe("POST /api/waitlist", () => {
  const post = (email: string) =>
    new Request("http://localhost/api/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    });

  it("answers 400 for a!b@x.io, which the old check stored and the Inbox refused", async () => {
    const { POST } = await import("@/app/api/waitlist/route");
    const res = await POST(post("a!b@x.io"));
    expect(res.status).toBe(400);
    expect(mocks.inserted).toHaveLength(0);
    expect(mocks.afterCallbacks).toHaveLength(0);
  });

  it("logs the Inbox refusal from inside after() instead of discarding it", async () => {
    mocks.sendToInbox.mockResolvedValue({ ok: false, status: 400 });
    const { POST } = await import("@/app/api/waitlist/route");
    const res = await POST(post("sam@example.com"));
    expect(res.status).toBe(200);
    expect(mocks.afterCallbacks).toHaveLength(1);
    await mocks.afterCallbacks[0]();
    expect(errorSpy).toHaveBeenCalledWith("[inbox] refused", {
      source: "coach",
      form_type: "waitlist-signup",
      http_status: 400,
    });
  });

  it("a thrown fetch inside after() is caught, not an unhandled rejection", async () => {
    mocks.sendToInbox.mockRejectedValue(new TypeError("fetch failed"));
    const { POST } = await import("@/app/api/waitlist/route");
    await POST(post("sam@example.com"));
    await expect(mocks.afterCallbacks[0]()).resolves.toBeUndefined();
  });
});

describe("POST /api/access-request", () => {
  it("answers 400 for an address the Inbox would refuse", async () => {
    const { POST } = await import("@/app/api/access-request/route");
    const res = await POST(
      new Request("http://localhost/api/access-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "sam@example.c" }),
      }),
    );
    expect(res.status).toBe(400);
  });
});
