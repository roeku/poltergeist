/**
 * The ONLY tools the LLM may call, by server. A tool a server exposes that is not listed here is never shown to the model.
 * This is an allowlist on purpose: if a server grows a new tool, the model does not get it until someone decides it is safe.
 *
 * Approval, OAuth, disconnect and token refresh are deliberately absent. They exist only in the studio-role social server,
 * which is never given to the model (Req 10.3, 10.4, 10.12).
 */
export const AGENT_TOOLS = {
  media: ['media_health', 'inspect_video', 'transcribe_video', 'get_transcript_segment', 'analyze_signals', 'get_signal_window', 'render_clip'],
  social: ['connection_status', 'create_draft', 'update_draft', 'get_draft', 'list_drafts', 'publish_draft'],
  analytics: ['fetch_metrics', 'get_post_timeseries', 'compare_posts', 'log_clip_features', 'save_seance', 'get_seance', 'list_seances'],
} as const satisfies Record<string, readonly string[]>;

/** Names that must never reach the model from any server, even if someone adds them to the allowlist by mistake. */
export const STUDIO_ONLY_TOOLS: ReadonlySet<string> = new Set(['approve_draft', 'auth_begin', 'auth_complete', 'disconnect', 'connection_refresh', 'setup_status', 'save_app_credentials', 'clear_app_credentials', 'set_simulation']);

export type AgentServerId = keyof typeof AGENT_TOOLS;
