---
inclusion: fileMatch
fileMatchPattern: "servers/**"
---

# MCP server rules

- stdio only. Never write to stdout except MCP protocol messages. Logs go to stderr. Python: no `print`. TypeScript: no `console.log` (import `stdio-guard` first).
- Validate every tool input (Pydantic or Zod, forbid extra fields). Failures return `isError: true` with `structuredContent` `{ "type": "error", "error": { "code", "message", "details" } }`. Invalid input uses code `INVALID_INPUT` with `details.fields`.
- Unexpected exceptions return `INTERNAL_ERROR` with a generic message. Log the stack to stderr only.
- Every success result is a JSON object with a `type` field.
- Never include secrets or tokens in results, errors, or logs. Pass everything through `redact()`.
- Long tools emit progress notifications at least every 10 seconds, honor cancellation, and delete partial files.
- Use argument arrays for subprocesses, never a shell.
