# Fit T. Cent 3.0: Centenarian Coach Multi-Agent

> **Fit T. Cent 3.0** (the third version of the Fit T. Cent app), also known by its descriptive name **Centenarian Coach Multi-Agent**. Tagline: *Get Fit and Learn Tryin'*.

> **This is a portfolio + course artifact.** The live demo is gated to a single admin email, anyone else can join a paid-access waitlist.

**Live demo:** [centenarian-coach-multiagent.witus.online](https://centenarian-coach-multiagent.witus.online), gated to a single admin email; everyone else can join the access waitlist.

A LangGraph supervisor with specialist subgraphs. You ask one question. A coordinator decides which specialists to consult. Each specialist has its own retrieval store and its own tools. The coordinator weaves the findings into one answer with citations.

[![Build status](https://img.shields.io/badge/build-passing-green.svg)]() <!-- replace with real CI badge -->
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-20%2B-brightgreen.svg)]()
[![TypeScript](https://img.shields.io/badge/typescript-strict-blue.svg)]()
[![LangSmith](https://img.shields.io/badge/observability-LangSmith-purple.svg)](https://smith.langchain.com)

---

## TL;DR

Most AI coaches use one prompt for everything. This one routes your question to the specialist that actually knows the answer.

The supervisor classifies the user's question, decides which specialists to invoke (one, two, three, or all four), and synthesizes their findings. Each specialist (Nutrition, Workout, Recovery, Corrective Exercise) owns its own retrieval namespace and its own tools. Specialists do not read each other's outputs, the supervisor handles synthesis.

This repo demonstrates three LangGraph patterns: supervisor routing, per-agent retrieval, and state passing across nested subgraphs.

This repo is the artifact for a LangChain Academy **Project** course (see [The course](#the-course)), 6 modules, 28 lessons, with a ~2.5-hour video walkthrough in production.
Sister courses in the same curriculum: [Triage Agent](https://github.com/dapperAuteur/witus-triage-agent) (Quickstart tier), [Field Reporter](https://github.com/dapperAuteur/wanderlearn-field-reporter) (Foundation tier).

---

## The problem

A single-agent coach conflates domains. Ask "I slept 5 hours, should I do legs today?" and a single-prompt agent has to be a nutrition expert, a strength training expert, a recovery expert, and a synthesizer all at once. Quality suffers.

The right architecture is a coordinator that knows when to consult one specialist (a pure nutrition question), when to consult two (cross-domain like the legs example), and when to consult all four.

Built originally for CentenarianOS, my personal "live to 100 in good shape" operating system, but architected so the same supervisor + specialist pattern works anywhere. The repo ships an **empty `kb-fixtures/` directory**: bring your own corpus (any domain), seed it, and the routing logic is unchanged.

---

## Architecture

```mermaid
graph TD
    USER([User question]) --> SUPERVISOR[Supervisor: classify + route]
    SUPERVISOR -->|nutrition path| NUTRITION[Nutrition specialist]
    SUPERVISOR -->|workout path| WORKOUT[Workout specialist]
    %% all four specialists ship; the supervisor routes to one, two, three, or all four
    SUPERVISOR -->|recovery path| RECOVERY[Recovery specialist]
    SUPERVISOR -->|corrective path| CORRECTIVE[Corrective Exercise specialist]
    NUTRITION --> SYNTHESIZE[Synthesize answer]
    WORKOUT --> SYNTHESIZE
    RECOVERY --> SYNTHESIZE
    CORRECTIVE --> SYNTHESIZE
    SYNTHESIZE --> ANSWER([Final answer with citations])
```

Each specialist is itself a small graph:

```mermaid
graph TD
    IN([Sub-question]) --> RETRIEVE[Retrieve from own pgvector namespace]
    RETRIEVE --> TOOLS{Need tools?}
    TOOLS -->|yes| TOOLCALL[Call tools]
    TOOLS -->|no| ANSWER
    TOOLCALL --> ANSWER[Compose finding with citations]
    ANSWER --> VERIFY[Verify citation coverage]
    VERIFY -->|unsupported claims| REVISE[Revise once: ground or cut]
    VERIFY -->|clean| OUT
    REVISE --> OUT([Specialist finding])
```

The verify step is a second, temperature-0 model call that checks every
substantive claim in the draft against the retrieved sources and tool
results (the same cite-or-drop rule the compose prompt carries). If it finds
unsupported claims, the composer gets exactly one revision pass (ground
each claim or cut it) and the result ships with `citationCheck` telemetry
on the finding. A verifier failure never blocks the answer; it is recorded
as `verifierError` instead.

---

## The three patterns

This repo demonstrates three LangGraph patterns. Each has a companion lesson under `/docs/lessons/`.

### 1. Supervisor routing

A typed routing decision before any specialist runs. The supervisor returns a `RoutingDecision`, which specialists to consult, the primary one, an optional rewritten sub-question per specialist, and a rationale. It is produced with a Zod schema via `withStructuredOutput`, so an invalid route is unrepresentable.

```ts
type Agent = 'nutrition' | 'workout' | 'recovery' | 'corrective';

type RoutingDecision = {
  agents: Agent[];                          // specialists to consult
  primaryAgent: Agent;                      // the most relevant one
  subQuestions: Partial<Record<Agent, string>>;
  rationale: string;
};
```

The rationale field forces the supervisor to justify its decision in the trace. If routing is wrong, you can see why in seconds.

Full supervisor: [`src/agents/supervisor/`](./src/agents/supervisor/)

### 2. Per-agent retrieval

Each specialist has its own pgvector namespace. Nutrition does not see workout docs. Workout does not see recovery docs. This is the difference between four specialists and one generalist with a fancy prompt.

```ts
export async function retrieveNutritionKb(query: string, k = 5) {
  const embedding = await geminiEmbed(query);             // Gemini, 768-dim
  const matches = await matchCoachKb(embedding, 'nutrition_kb', k);
  return matches.map((m) => ({
    source: m.source, snippet: m.content, agent: 'nutrition' as const,
  }));
}
```

Each namespace can be tuned, evaluated, and updated independently. Adding another specialist (Mindset, whatever your domain needs) is a contained change.

All retrieval modules: [`src/agents/*/retrieval.ts`](./src/agents/)

### 3. State passing across nested subgraphs

The shared `CoachState` carries the user query, the routing decision, each specialist's finding, and the final synthesis. Specialists write to their own slot in `findings` and never to each other's.

```ts
type CoachState = {
  sessionId: string;
  userQuery: string;
  routing?: RoutingDecision;
  findings: {
    nutrition?: SpecialistFinding;
    workout?: SpecialistFinding;
    recovery?: SpecialistFinding;
    corrective?: SpecialistFinding;
  };
  finalAnswer?: {
    text: string;
    citations: Citation[];
    consultedAgents: ('nutrition' | 'workout' | 'recovery' | 'corrective')[];
  };
};
```

Full state shape: [`src/state.ts`](./src/state.ts)

---

## Quick start

You need Node 20+, a Postgres database with pgvector (Neon's free tier works), an Anthropic API key, a Gemini API key (for embeddings), and optionally a LangSmith account for tracing.

```bash
# 1. Clone
git clone https://github.com/dapperAuteur/centenarian-coach-multiagent.git
cd centenarian-coach-multiagent

# 2. Install
pnpm install

# 3. Configure
cp .env.example .env.local
# Fill in ANTHROPIC_API_KEY, GEMINI_API_KEY, STORAGE_DATABASE_URL,
# and (optional) LANGSMITH_API_KEY

# 4. Migrate schema (applies src/db/migrations to your database)
pnpm db:migrate
#    Production migrates itself on merge to main (.github/workflows/migrate-production.yml,
#    `pnpm db:migrate:prod`); the manual fallback is in docs/01-operations.md

# 5. Drop your own corpus into kb-fixtures/ (see kb-fixtures/README.md
#    for the file shape) and seed it into the coach_kb table
pnpm kb:seed

# 6. Run the dev server
pnpm dev
```

Open `http://localhost:3000/coach` and try these four sample questions to see routing in action:

1. "How much protein should a 70-year-old eat to preserve muscle?" → routes to **Nutrition**.
2. "How should I progress my squat once I can hit all my reps?" → routes to **Workout**.
3. "My knee caves inward when I squat, how do I fix it?" → routes to **Corrective Exercise**.
4. "I want to build muscle, how should I combine eating and training?" → routes to **Nutrition + Workout**.

Watch each trace in LangSmith to see the supervisor decision, the specialist subgraphs, and the synthesizer working in sequence.

Two more pages: `/coach/history` browses past sessions with fuzzy search, and `/admin` is a runtime dashboard for picking the provider and per-role models without a redeploy.

If clone-to-running takes longer than 20 minutes, that is a bug. Open an issue.

---

## The course

This repo is the artifact for a LangChain Academy **Project** course,
*Domain-Specialist Multi-Agent with Per-Agent RAG*, 6 modules, 28 lessons, with a
~2.5-hour video walkthrough in production. It is the first project-tier course to
teach **per-agent RAG**: every specialist owns its own retrieval namespace, and
answers carry citations grounded in that specialist's corpus.

Lessons live in [`docs/course/`](./docs/course/). Every lesson names the exact
files it touches and pins a LangSmith trace, and the branch carries a **tagged
commit per lesson** so you can check out any lesson's starting state:

```bash
git checkout course/lesson-04   # the first-run smoke test, ready to run
```

| Module | Lessons | What you build |
|---|---|---|
| **0 · Setup + scope** | 4 | Clone → seed → ask a question → read the trace. The coach runs before any architecture lesson. |
| **1 · The supervisor** | 4 | The Zod routing schema, temperature-0 classification, and the topology that *enforces* ordering. |
| **2 · Specialist #1 (Nutrition)** | 4 | Per-agent retrieval namespacing, the embedding-consistency trap, and type-enforced specialist isolation. |
| **3 · Specialists #2 + #3** | 3 | Workout + Recovery: the specialist template, and state fan-in without stomping. |
| **4 · LangSmith evaluation** | 5 | Routing + citation evaluators, an LLM-judge grounding evaluator, and the find-bug → add-example → re-run loop on a growing dataset. |
| **5 · Deployment + multi-tenant** | 4 | LangGraph Platform deployment, per-user state, and cost/latency dashboards. |
| **6 · Extension launching pad** | 4 | How to add a new specialist (worked with the `corrective` agent), plus 3-5 extensions with file paths. |

Module 0 is live; Modules 1-6 are being authored on the
`feat/langchain-academy-project-refactor` branch. The course holds to one
artifact, the coach, and every lesson contributes to it (no separate transfer
exercise on an unrelated domain).

---

## Tech stack

| Layer            | Choice                                      |
|------------------|---------------------------------------------|
| Runtime          | Node 20+, Next.js 16 (standalone, App Router)|
| Language         | TypeScript strict                           |
| Agent framework  | `@langchain/langgraph` ^1.x                 |
| LLM SDK          | `@langchain/anthropic` / `@langchain/google-genai` |
| Models           | Claude Sonnet 4.6 + Haiku 4.5, or Gemini 2.5 Flash, switchable |
| Embeddings       | Gemini `gemini-embedding-001` (768-dim)     |
| ORM + vector     | Drizzle ORM · Postgres + pgvector (Neon)    |
| Auth             | Auth.js v5 email magic link (Mailgun), single-admin gate, waitlist for everyone else (a refused sign-in routes to `/waitlist`) · optional "Sign in with WitUS" ecosystem OIDC with global sign-out ("Continue as <name>" is deliberately off on this admin-gated app) |
| Observability    | LangSmith (fail-soft) · Better Stack error monitoring via `@sentry/nextjs`, inert without a DSN, health-privacy scrubber in `src/lib/sentry-scrub.ts` |
| UI streaming     | NDJSON stream from a Next.js route handler  |
| Testing          | Vitest                                      |

Why two providers: Gemini's embeddings are cheap and good; Claude's reasoning is strong for routing and synthesis. The chat model is switchable, set `COACH_LLM_PROVIDER` to `anthropic` (Claude Sonnet 4.6 / Haiku 4.5) or `google` (Gemini 2.5 Flash) to A/B answer quality. Embeddings are always Gemini.

---

## Project structure

```
centenarian-coach-multiagent/
├── README.md                       <- you are here
├── docs/
│   ├── architecture.md             <- diagrams + design notes
│   ├── course/                     <- academy course (28 lessons) + video/ (production + scripts)
│   └── lessons/                    <- legacy 5 lessons (deprecated; served at /guide/lessons)
├── src/
│   ├── agents/
│   │   ├── supervisor/             <- routing logic
│   │   ├── nutrition/              <- specialist subgraph + tools
│   │   ├── workout/                <- specialist subgraph + tools
│   │   ├── recovery/               <- specialist subgraph + tools
│   │   └── corrective/             <- specialist subgraph + tools
│   ├── synthesizer/                <- weaves findings into final answer
│   ├── deployment/                 <- graph entry for LangGraph Platform
│   ├── state.ts                    <- typed state object
│   ├── instrumentation.ts          <- Sentry per-runtime init + onRequestError
│   ├── instrumentation-client.ts   <- browser Sentry init (guarded on the DSN)
│   ├── app/
│   │   ├── api/coach/              <- streaming REST routes
│   │   ├── api/admin/              <- runtime settings (provider + models)
│   │   ├── api/health/             <- public uptime probe (select 1, no user data)
│   │   ├── coach/                  <- chat-style UI + /coach/history
│   │   └── admin/                  <- runtime model-config dashboard
│   ├── db/
│   │   └── migrations/
│   └── lib/
│       ├── langsmith.ts
│       ├── embeddings.ts
│       ├── pgvector.ts
│       └── sentry-scrub.ts         <- health-privacy scrubber for crash reports
├── evals/                          <- dataset + rubric + grounding judge + LangSmith runner
├── tests/                          <- unit + graph + topology tests
├── kb-fixtures/                    <- drop your own corpus here, then `pnpm kb:seed`
├── langgraph.json                  <- LangGraph Platform graph declaration
├── sentry.server.config.ts         <- Node-runtime error monitoring (DSN-guarded)
├── sentry.edge.config.ts           <- edge-runtime error monitoring (DSN-guarded)
└── package.json
```

---

## Configuration

```env
ANTHROPIC_API_KEY=               # Claude, supervisor, synthesizer, specialists
GEMINI_API_KEY=                  # Gemini, embeddings (and the optional Gemini provider)
STORAGE_DATABASE_URL=            # Postgres connection string (Neon)
COACH_LLM_PROVIDER=anthropic     # 'anthropic' (Claude) or 'google' (Gemini)
LANGSMITH_API_KEY=               # optional, tracing
LANGSMITH_PROJECT=centenarian-coach-multiagent
LANGSMITH_TRACING=true

# Email-link admin auth (Auth.js v5)
NEXTAUTH_SECRET=                 # cookie/JWT signing, openssl rand -hex 32
ADMIN_EMAIL=                     # the only address allowed to sign in; the
                                 #   admin-vs-waitlist bifurcation runs
                                 #   server-side in /api/access-request
EMAIL_SERVER=                    # Mailgun SMTP connection string
EMAIL_FROM="WitUS Inbox <forms@mg.witus.online>"

# Ecosystem SSO (optional): "Sign in with WitUS" + global sign-out
WITUS_OIDC_CLIENT_ID=            # unset = both SSO features stay completely dark
WITUS_OIDC_CLIENT_SECRET=
WITUS_OIDC_DISCOVERY_URL=        # optional override of the accounts.witus.online default

# Error monitoring (optional): Better Stack via the Sentry SDK
SENTRY_DSN=                      # server + edge; unset = SDK fully inert
NEXT_PUBLIC_SENTRY_DSN=          # browser; same value, public by design
```

See `.env.example` for the annotated list. LangSmith tracing is on by default but
fail-soft, the app runs fine without `LANGSMITH_API_KEY`.

### Ecosystem SSO: global sign-out (and why "Continue as <name>" is off here)

Both features are **completely dark unless `WITUS_OIDC_CLIENT_ID` is set**. With no
client id there is no probe request, no relabelled button, and sign-out stays purely
local — an affordance a visitor cannot complete is worse than none.

**"Continue as <name>" is deliberately OFF on this app** (`WITUS_SHOW_CONTINUE_AS = false`
in [`src/lib/witus-sso.ts`](./src/lib/witus-sso.ts)). Centenarian Coach is admin-gated:
`src/auth.ts` completes a sign-in only for `ADMIN_EMAIL`, but `/signin` is publicly
reachable and the app cannot know who the browser is until the OIDC flow has already run.
The probe answers "there is a WitUS session, and it belongs to Jane" — it **cannot**
answer "Jane may sign in here", and it must never be asked to, because that answer crosses
an origin boundary and gating access on it would be a security bug. So the honest option
is not "probe and filter", it is **don't probe**: a personalized invitation to a door that
gets slammed is worse than a plain door. Everyone sees the ordinary "Sign in with WitUS"
button, and a non-admin who clicks it is routed to `/waitlist` (below) rather than a raw
Auth.js error page. **This is an opt-out, not a deletion** — the probe, its helpers, and
their tests stay in place as the shared ecosystem implementation for the open apps.

The rest of this section describes that shared mechanism, which runs on apps that pass
`showContinueAs` (default `true`).

**Silent session check.** `/signin` renders exactly as before and, in parallel, asks
`<idp-origin>/api/ecosystem/session` (derived from `WITUS_OIDC_DISCOVERY_URL`) whether
this browser already has a WitUS session. If it does, the existing "Sign in with WitUS"
button relabels to "Continue as <name>". The probe carries the IdP cookie as a
**third-party** cookie, so Safari ITP and Firefox Total Cookie Protection answer nothing
— by design. A failed, blocked, or timed-out probe (4s) is invisible: no error, no
spinner, no layout shift, and the ordinary button remains.

The name it returns is **display copy, never a credential.** It crosses an origin
boundary, so it is client-supplied by definition; it is sanitized (control characters
stripped, trimmed, capped at 48 characters) and used for nothing but the label. Clicking
the button runs the real OIDC code flow, which is the only thing that establishes
identity.

A one-shot loop guard (`sessionStorage` key `witus.sso.attempted`, written *before* the
redirect, plus a `?sso=tried` query param for browsers with no usable storage) stops the
probe -> click -> IdP declines -> probe cycle that a stale IdP session would otherwise
cause.

**Global sign-out** (BAM, 2026-08-30: signing out of one WitUS app signs you out of all
of them). The button destroys the **local** session first and only then navigates to the
IdP's `end_session_endpoint`. That order is the safety property: if the IdP is
unreachable or refuses, the person is still signed out here. `client_id` is required on
that request (better-auth rejects `post_logout_redirect_uri` without it or an
`id_token_hint`), and `post_logout_redirect_uri` is `window.location.origin` + `"/"` —
the trailing slash is mandatory, because the IdP exact-matches it against the URLs
registered for this client.

[`tests/silent-sso.test.ts`](./tests/silent-sso.test.ts) pins all of it, including the
sign-out ordering, the "the name never becomes a credential" assertions, and the
admin-gated opt-out (the probe is skipped, and the mechanism is still intact).

### A refused sign-in goes to `/waitlist`, not a wall

`src/auth.config.ts` sets `pages.error = "/signin"`, so a failed sign-in comes back to
this app instead of Auth.js's raw `/api/auth/error` page — which offers no message, no
link back, and no route to anything.

`pages.error` is **one URL for every failure**, so `/signin` reads the `?error=` code and
branches ([`src/lib/auth-error.ts`](./src/lib/auth-error.ts)):

| `?error=` | What happens |
| --- | --- |
| `AccessDenied` — the admin gate refused this account | redirect to `/waitlist?from=sso`: "That account doesn't have access here… want to join the waitlist?" |
| `Verification` — an expired or already-used magic link | inline notice, "we'll send a fresh one", email form untouched |
| `Configuration`, `OAuth*`, anything unknown | inline notice saying what happened, with the email form still available |

That branching is **mandatory, not a nicety**: verified in `@auth/core` 0.41.2, both
`AccessDenied` and `Verification` are plain `AuthError`s whose `kind` is `"error"`, so they
arrive at the same page. Routing the whole page to the waitlist would tell an admin whose
link merely expired that they have no access. [`tests/auth-error.test.ts`](./tests/auth-error.test.ts)
pins the mapping.

`/waitlist` posts to the **existing** `POST /api/waitlist` — the same endpoint the `/signin`
email form uses, which inserts into the `waitlist` table (unique on email, so re-submitting
is a no-op) and mirrors the signup to the central WitUS Inbox. The address is checked with
the Inbox's own rule first ([`src/lib/inbox-contract.ts`](./src/lib/inbox-contract.ts): zod 4's
email pattern, at most 255 characters), so the visitor sees "A valid email is required." for
any address the Inbox would refuse; a refused or failed send is logged with its form type and
HTTP status, never the address. No second waitlist mechanism was added. It asks for the
address because Auth.js hands the error page a *code*, never the address that was refused;
prefilling would mean guessing.

---

### Error monitoring and what it refuses to send

Crash reporting runs through `@sentry/nextjs` pointed at a **Better Stack** source
(Better Stack speaks the Sentry ingest protocol). It is **inert until a DSN is
set**: all three `Sentry.init()` calls are guarded, so with no `SENTRY_DSN` the
SDK never initialises and nothing leaves the process.

Because this app is an **LLM health coach**, the scrubber in
[`src/lib/sentry-scrub.ts`](./src/lib/sentry-scrub.ts) is deliberately more
aggressive than a normal `beforeSend`. Prompts and model responses are ordinary
prose that no regex can classify, so they are **dropped by key, not filtered**:

| Removed from every event | Why |
| --- | --- |
| The whole `event.user` object, id included | The user id and coach session id join to `coach_sessions.query` |
| `event.message` | Duplicates the exception value; the likeliest place code interpolates request context |
| `request.data`, `request.query_string`, `request.cookies`, `request.env` | The POST body of `/api/coach/query` **is** the health question |
| Any value under a prompt/response key (`query`, `question`, `finding`, `answer`, `snippet`, `comment`, `input`, `output`, …) | Model input and output, dropped wholesale |
| Stack-frame local variables | A local named `userQuery` is the disclosure itself |
| `console` breadcrumbs | An app log can echo an answer verbatim |
| LLM provider keys by shape, labelled or not (`sk-ant-`, `sk-`, `AIza`, `lsv2_`, `csk-`, `Bearer`, JWTs, Postgres/SMTP DSNs) | Each match is a live credential |

Tracing is `0`, **session replay is `0` and stays there** (a replay of `/coach` is
a video of somebody typing their symptoms), and `sendDefaultPii` is `false`. What
survives is the crash signal: exception type, stack trace, route, and
`contexts.trace`. The contract is pinned by
[`tests/sentry-scrub.test.ts`](./tests/sentry-scrub.test.ts), which asserts against
the serialized event and pairs every leak test with a counter-assertion so the
scrubber cannot quietly start redacting everything.

---

## Evaluation & testing

```bash
pnpm test                    # deterministic suite, unit + mocked graph wiring (no keys)
RUN_LIVE_TESTS=1 pnpm test   # also runs the live supervisor + specialist tests
pnpm eval                    # 23-question routing + citation gate -> scored summary
RUN_GROUNDING=1 pnpm eval    # + the LLM-judge grounding score per example
pnpm eval:langsmith          # push the dataset + run experiments in LangSmith (needs LANGSMITH_API_KEY)
pnpm review                  # 10-question manual quality review (needs the dev server)
```

Evaluation is built into the artifact, not bolted on. Three things fail
independently in a multi-agent system, so three evaluators check them:
**routing accuracy** and **citation coverage** (deterministic, pure functions in
[`evals/rubric.ts`](./evals/rubric.ts)) and **grounding**, an LLM-as-judge that
scores whether every claim traces to a retrieved snippet
([`evals/grounding.ts`](./evals/grounding.ts)). `pnpm eval` is the dependency-free
CI gate; `pnpm eval:langsmith` ([`evals/run-langsmith.ts`](./evals/run-langsmith.ts))
runs the same evaluators as tracked LangSmith experiments you can diff over time.
The dataset ([`evals/dataset.json`](./evals/dataset.json)) **grows across the
course**, each new example tagged with the bug it pins (`addedIn` / `note`).

`pnpm test` needs no API keys and no network: pure-function unit tests plus mocked
wiring and topology tests that verify supervisor routing, fan-out, the synthesizer
fan-in, and that node ordering is enforced by graph structure (not prompt
discipline). The live tests (opt-in via `RUN_LIVE_TESTS=1`) run real questions and
assert citations are non-empty.

---

## Deployment

Two targets:

- **The app** (chat UI + history + admin dashboard) deploys to **Vercel** as a
  Next.js App Router app.
- **The graph** deploys to **LangGraph Platform** (LangSmith Deployment).
  [`langgraph.json`](./langgraph.json) declares the `coach` graph through a thin
  entry, [`src/deployment/graph.ts`](./src/deployment/graph.ts). Boot it locally:

```bash
pnpm deploy:dev   # npx @langchain/langgraph-cli dev, runs the graph from langgraph.json
```

The deployed graph needs `DATABASE_URL` (Neon + pgvector, with `coach_kb` seeded
in that database), an embeddings key, and an LLM key. The live LangSmith
Deployment URL is added here once provisioned (Module 5).

### Health check: `/api/health`

**Point uptime monitors at `/api/health`, not at `/`.** The homepage can serve a
cached 200 from the CDN while the database is face down, so a green check on `/`
proves only that the CDN is alive.

```bash
curl -i https://<host>/api/health
```

| Result | Status | Body |
| --- | --- | --- |
| Database answered | `200` | `{"ok":true,"service":"centenarian-coach-multiagent","checks":{"database":"ok"}}` |
| Database unreachable, erroring, or slower than 4s | `503` | `{"ok":false,"error":"dependency_unavailable"}` |

`HEAD /api/health` runs the same check and returns the same status with no body.
Both responses send `Cache-Control: no-store`, and the route is `force-dynamic`
with `revalidate = 0`, so neither the CDN nor the monitor can serve a stale
verdict.

What it checks and what it refuses to, in
[`src/app/api/health/route.ts`](./src/app/api/health/route.ts):

- **Checks:** one `select 1` against the app database through the normal Drizzle
  client, with a **4 second timeout** so a hung socket fails instead of hanging.
  That proves the connection string resolves, the network path is open, and
  Postgres is answering.
- **Reads no user data.** `select 1` is a constant, not a table. The endpoint is
  public and unauthenticated, so it never reads, counts, or hints at a user,
  session, query, or finding row, and it reports no volume of any kind. On a
  health coach a row count is itself a disclosure, the same reasoning that makes
  the Sentry scrubber drop `event.user` wholesale.
- **Calls no LLM or embeddings provider.** A vendor outage must not redden the
  monitor, provider error bodies carry live API keys, and a probe that bills per
  hit is a probe nobody keeps. It follows that a green check here does not mean
  the model providers are up.
- **Never echoes an error.** The failure path is a fixed token and a fixed log
  literal; the catch blocks bind no variable at all, so the driver's message
  (which contains the DSN, user, and host) has nowhere to go. Real errors still
  reach Better Stack from the routes that do the work.

The Auth.js middleware matcher covers `/coach`, `/admin`, and their API routes
only, so `/api/health` is reachable without a session by design.
[`tests/health.test.ts`](./tests/health.test.ts) pins the contract, including the
negative assertion that a failing probe leaks no connection detail.

---

## LangSmith trace

Every coach query writes a trace. The trace shows:
- The supervisor's routing decision (with rationale).
- Each invoked specialist as a nested subgraph.
- Tool calls inside each specialist.
- The synthesizer's final composition.

For a representative trace from a real cross-domain question, see the pinned run in the LangSmith project view.

---

## A real bug I caught

Running the specialists on the Gemini provider, every structured-output call failed with a 400: `Unknown name "exclusiveMinimum"`. The cause was subtle. The calorie-calculator tool's Zod schema used `.positive()`, which compiles to JSON Schema's `exclusiveMinimum` keyword. Gemini's structured-output schema subset does not support `exclusiveMinimum`, only inclusive `minimum`. The exact same schema worked fine on Claude.

The fix was to swap `.positive()` for an inclusive `.min(1)` on the affected numeric fields. The lesson generalizes: a Zod schema that round-trips through one provider's structured-output API will not necessarily survive another's, provider schema subsets differ, and the mismatch surfaces only at call time, not at compile time.

Two more provider-shaped bugs showed up the same week: `gemini-2.5-pro` has no free-tier quota (constant 429s, the fix was to pin the Gemini path to `gemini-2.5-flash`), and a too-clever `db:migrate` script tried to run a shell wrapper through `node`. All three are the kind of bug that only appears when you actually run the thing across providers.

---

## Roadmap

This repo ships v2, four specialists and a 23-question eval, and is being
refactored into a LangChain Academy Project course. The visible roadmap:

- [x] v2, Recovery specialist with sleep + HRV tools.
- [x] v2.1, LangSmith eval dataset.
- [ ] **Academy course refactor**, 6 modules, 28 lessons, LangSmith eval iteration arc, LangGraph Platform deployment, video. In progress on `feat/langchain-academy-project-refactor`.
- [ ] v1.1, Streaming improvements. Show partial specialist findings as they arrive.
- [ ] v3, Conversation memory across sessions (with user opt-in).
- [ ] v3.1, Custom specialist plugin API for adding domain experts without touching core.

Track progress in [Issues](./issues). PRs not currently accepted; this is a portfolio + course project.

---

## Related work

- **Triage Agent (single-agent, human-in-the-loop):** [github.com/dapperAuteur/witus-triage-agent](https://github.com/dapperAuteur/witus-triage-agent)
- **Field Reporter (reflection-loop agent):** [github.com/dapperAuteur/wanderlearn-field-reporter](https://github.com/dapperAuteur/wanderlearn-field-reporter)
- **Honest model comparison:** [Gemini vs Claude SWOT](https://brandanthonymcdonald.com/blog/gemini-vs-claude-swot)
- **4-lesson sister course (single-agent triage):** *coming soon.*
- **5-lesson course for this repo:** *coming soon.*

The three repos together cover the three patterns that show up most in production agent engineering: single-agent + human-in-the-loop (Triage), multi-agent + supervisor routing (this repo), and reflection loops (Field Reporter). Together they are a complete curriculum.

---

## Why this exists

I run CentenarianOS, a personal operating system for living a long, healthy life. The AI coach inside it started as one prompt and no retrieval at all: a single Gemini call with context assembled from a fixed set of structured Supabase queries, plus any uploaded documents pasted in as plain text. Answers came back shallow. Rebuilding the coach as a supervisor with specialist subgraphs, each with its own pgvector namespace, took a week.

**I have now measured that rebuild instead of asserting it.** Both architectures, the same 21 questions, the same model on both arms, the same judge:

| Criterion | v2 shape (one call, no retrieval) | Current (supervisor + specialists) |
|---|---|---|
| Answers every domain the question raises | 50.0% | **95.0%** |
| Flags medical-adjacent risk to a professional | 75.0% | 80.0% |
| Gives something specific enough to act on | 65.0% | **55.0%** |
| All three at once | 25.0% | 45.0% |

Twenty of the 21 cases are counted; one errored on the current build and is excluded from both arms rather than scored as a failure. Method and rubric: [`witus-agent-evals`](https://github.com/dapperAuteur/witus-agent-evals), dataset pack `coach_arch_ab`.

**The completeness result is not the story I used to tell.**

I used to say cross-domain questions were the problem. They were not, or not mainly. Split by question type, the v2 shape scored 46.7% on **single-domain** questions and 60.0% on multi-domain ones, and the rebuild took single-domain to 100% and multi-domain only to 80%. The old design was shallow on simple questions too, and slightly worse there. My diagnosis was backwards.

Median latency went from 9.2s to 45.2s per answer, which is what fanning out to a supervisor and four specialists costs.

### What I am NOT claiming, and why

The table above showed actionability falling 10 points. **I am withdrawing that as a finding.** Two problems surfaced when I went looking for its cause, and both are mine:

**The judge is not stable enough to support it.** A follow-up run of five of those cases, on an unchanged configuration, scored 3 of 5 on actionability where the original run scored 0 of 5. A criterion that moves that far with nothing changed cannot resolve a 10-point difference. The completeness result survives this, because a 45-point gap is far outside that noise; the 5-point safety difference was never a finding either.

**One arm may not have run entirely on the model I said it did.** `COACH_FALLBACK_PROVIDERS` was set during the run, so a failed Anthropic call inside a specialist would have been answered by a free fallback model without saying so. The single-call arm had no such fallback. "Same model on both arms" is what I intended and not something I verified.

What I found instead, chasing that number, was a real bug: retrieval deduped by page label rather than chunk id, so the highest-ranked chunk on a page reached the model and its siblings were discarded. The prescriptive content in this corpus (rep ranges, sets, %1RM) sits in flattened tables that rank below the conceptual prose on the same page, so the numbers lost that race almost every time. On one case the retrieved page contained "~12-20 repetitions, ~1-3 sets, ~50-70% 1RM" and the model was handed the paragraph next to it instead. That is fixed, with regression tests.

Whether the rebuild costs actionability at all is now an open question rather than a result. Tracking in [plans/11](./plans/11-actionability-regression.md), to be re-measured with a stabilized judge before anything goes back in this table.

I also ran this on both providers. It is one codebase with a provider switch (`COACH_LLM_PROVIDER`), not two builds, and running it on Gemini is what surfaced the structured-output bug documented above. The honest comparison is in the SWOT post linked above. Multi-agent is the workload where the model choice matters most.

If you are building a domain-spanning agent, a finance assistant, a multi-product support tool, a coding helper that needs to know multiple frameworks, the supervisor + specialist pattern is what you eventually arrive at. The five lessons in `/docs/lessons/` are how I would have wanted to learn this six months ago.

---

## About the author

Brand Anthony McDonald. Solo builder. Operator of the WitUS ecosystem. Trained actor, working educator, sometimes a broadcast-team contractor at the Indianapolis Motor Speedway. Based in Indianapolis.

- Blog: [brandanthonymcdonald.com](https://brandanthonymcdonald.com)
- LinkedIn: [linkedin.com/in/brandanthonymcdonald](https://linkedin.com/in/brandanthonymcdonald)
- Email: a@awews.com

If you are hiring for Developer Relations, Education Engineering, or Solutions Engineering and you have read this far, this repo is what my day-to-day work looks like. Reach out.

---

## License

MIT. See [LICENSE](./LICENSE).

Fork it. Ship it. Teach from it. Attribution appreciated, not required.

### Attribution

The LangSmith **eval-suite shape** (dataset → evaluator functions → tracked
experiments → growing dataset) and the **LangGraph Platform deployment
scaffolding** are adapted from
[`langchain-ai/open_deep_research`](https://github.com/langchain-ai/open_deep_research)
(MIT). Those patterns were ported to TypeScript and to this repo's domain; the
coach, its supervisor + per-agent-RAG architecture, and all curriculum prose are
original to this project.
