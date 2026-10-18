# Surface checklist, by application shape

Read this only when the stack at hand does not obviously fit the examples in
`SKILL.md` step 2. It does not replace that step's judgment — it widens the
list of places to check before deciding a surface is fully mapped.

## HTTP API (REST/GraphQL, server-rendered or API-only)

- Entry points: route/controller handlers, GraphQL resolvers, middleware
  that runs before a handler (it can be the actual entry point if it reads
  the request), file upload endpoints, WebSocket message handlers.
- Trust boundaries: authentication middleware, authorization checks
  (role/permission, object ownership), tenant-id extraction and propagation,
  rate limiting (its absence is a `hive-vuln-business-logic` concern, not
  this skill's).
- Sinks: ORM/raw SQL calls, template rendering, redirect targets built from
  request data, outbound HTTP calls (SSRF-relevant), file writes from
  user-controlled paths or content, response headers set from request data.

## Background worker / queue consumer

- Entry points: the message handler itself, any dead-letter/retry handler
  that re-parses a stored payload, scheduled-job entry functions.
- Trust boundaries: whether the message's claimed tenant/job id is
  re-verified against the database before acting on it, rather than trusted
  from the message body alone.
- Sinks: the same data-store/external-call/render sinks as an HTTP API, plus
  deserialization of the message payload itself.

## CLI tool

- Entry points: argument/flag parsing, config file loading, stdin.
- Trust boundaries: usually weaker by design (the operator is trusted), so
  prioritize sinks reachable from a config file or input file the tool
  reads, which may come from a less-trusted source than the operator who
  invoked the CLI.
- Sinks: filesystem writes, subprocess calls, network calls the CLI makes on
  the operator's behalf.

## Webhook receiver

- Entry points: the webhook route itself, before signature verification.
- Trust boundaries: the signature/HMAC check — confirm it runs on the raw
  body before any parsing, and that the comparison is constant-time
  (overlaps with `hive-vuln-csrf`'s session/credential distinction when the
  webhook also accepts a session cookie).
- Sinks: whatever the webhook payload drives after verification — usually a
  queue write or a direct state change, which then has its own entry-point
  surface on the consuming side.
