---
inclusion: fileMatch
fileMatchPattern: "servers/**"
---

# MCP server rules

- Two transports: stdio (default, for Kiro and tests) and Streamable HTTP (`--transport=http --port=N`, hosted). In both, never write to stdout except MCP protocol messages. Logs go to stderr. Python: no `print`. TypeScript: no `console.log` (import `stdio-guard` first).
- HTTP mode binds to `127.0.0.1`, checks the Host header, refuses requests with an `Origin` header, requires the bearer service token for its role (constant-time compare), and requires `x-poltergeist-user`. The user id reaches tools through the request context, never through tool input. Each user gets their own data folder.
- Validate every tool input (Pydantic or Zod, forbid extra fields). Failures return `isError: true` with `structuredContent` `{ "type": "error", "error": { "code", "message", "details" } }`. Invalid input uses code `INVALID_INPUT` with `details.fields`.
- Unexpected exceptions return `INTERNAL_ERROR` with a generic message. Log the stack to stderr only.
- Every success result is a JSON object with a `type` field.
- Never include secrets or tokens in results, errors, or logs. Pass everything through `redact()`.
- Long work runs as a job: the tool returns `{ type: "job", job_id }` within a few seconds, `get_job` reports state and progress, and the job posts signed progress callbacks when a callback URL is given. Jobs honor cancellation and delete partial files. Over stdio, long tools still emit progress notifications at least every 10 seconds.
- Text placed into compositions (transcript words, titles, captions) is set through escaping or DOM APIs, never concatenated into HTML.
- Use argument arrays for subprocesses, never a shell.
