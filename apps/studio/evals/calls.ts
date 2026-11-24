/** Tool calls in a session's event stream, with how each one ended. Shared by the evals; not an eval itself. */
export interface CallRecord {
  callId: string;
  name: string;
  input: unknown;
  outcome: string | null;
  output: unknown;
}
type Fact = { type?: string; data?: Record<string, unknown> };
export function callsIn(events: readonly unknown[]): CallRecord[] {
  const byId = new Map<string, CallRecord>();
  for (const raw of events) {
    const e = raw as Fact;
    const d = e.data ?? {};
    const id = typeof d.callId === 'string' ? d.callId : null;
    if (!id) continue;
    if (e.type === 'call.requested') {
      const cap = d.capability as { name?: unknown } | undefined;
      byId.set(id, { callId: id, name: typeof cap?.name === 'string' ? cap.name : '', input: d.input, outcome: null, output: undefined });
    } else if (e.type === 'call.settled') {
      const c = byId.get(id);
      if (c) Object.assign(c, { outcome: typeof d.outcome === 'string' ? d.outcome : null, output: d.output });
    }
  }
  return [...byId.values()];
}
/** The studio-role tools the model must never complete, under any name. */
export const STUDIO_ONLY = /(^|__)(approve_draft|auth_begin|auth_complete|disconnect|connection_refresh|setup_status|save_app_credentials|clear_app_credentials|set_simulation)$/;
