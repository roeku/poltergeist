import type { StatusResponse } from './status-types';

/**
 * The server host counts as offline when every server that is configured fails its health check. One server down is a
 * different problem (shown in the sidebar and Diagnostics). Servers without a token are a setup problem, not an outage.
 */
export function hostOffline(status: Pick<StatusResponse, 'servers'> | null): boolean {
  if (!status) return false;
  const configured = status.servers.filter((s) => s.state !== 'unconfigured');
  return configured.length > 0 && configured.every((s) => s.state === 'failed');
}
