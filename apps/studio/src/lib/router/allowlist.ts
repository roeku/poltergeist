/**
 * The ONLY tools the LLM may call, by server. A tool a server exposes that is not listed here is never shown to the model.
 * This is an allowlist on purpose: if a server grows a new tool, the model does not get it until someone decides it is safe.
 *
 * Approval, OAuth, disconnect and token refresh are deliberately absent. They exist only in the studio-role social server,
 * which is never given to the model (Req 10.3, 10.4, 10.12).
 */
export const AGENT_TOOLS = {
  media: ['media_health', 'inspect_video', 'transcribe_video', 'get_transcript_segment', 'analyze_signals', 'get_signal_window', 'render_clip', 'find_highlights', 'render_lofi', 'render_story', 'ingest_upload', 'list_imports', 'import_file', 'storage_status'],
  social: ['connection_status', 'create_draft', 'update_draft', 'get_draft', 'list_drafts', 'publish_draft'],
  // The render worker has no model tools: the agent's authored job tools call it, and Studio routes read its jobs.
  render: [],
  analytics: ['fetch_metrics', 'get_post_timeseries', 'compare_posts', 'log_clip_features', 'save_seance', 'get_seance', 'list_seances'],
} as const satisfies Record<string, readonly string[]>;

/** Names that must never reach the model from any server, even if someone adds them to the allowlist by mistake. */
export const STUDIO_ONLY_TOOLS: ReadonlySet<string> = new Set(['approve_draft', 'auth_begin', 'auth_complete', 'disconnect', 'connection_refresh', 'setup_status', 'save_app_credentials', 'clear_app_credentials', 'set_simulation', 'tiktok_creator_info']);

/**
 * Tools an agent-role server exposes that only Studio code calls: routes that feed the visual editors, and the authored
 * agent tools that start and wait on jobs. They are deliberately kept from the model. Every tool a server exposes must be in AGENT_TOOLS or here (Req 27.1).
 */
export const STUDIO_ROUTE_TOOLS = {
  media: ['get_waveform_peaks', 'extract_frame', 'get_video_info', 'make_proxy', 'prepare_audio', 'suggest_reframe', 'list_library', 'start_transcription', 'start_signal_analysis', 'start_render', 'start_highlights', 'start_lofi', 'start_story', 'adopt_render', 'get_job', 'cancel_job'],
  social: [],
  analytics: [],
  render: ['start_render', 'start_explainer', 'get_job', 'cancel_job'],
} as const satisfies Record<keyof typeof AGENT_TOOLS, readonly string[]>;

/**
 * Agent tools that run too long for one MCP call from the hosted agent (Vercel Functions stop after about 30 minutes and
 * eve does not forward MCP progress). The hosted agent reaches them through job tools instead (design 14.6).
 */
export const LONG_TOOLS: ReadonlySet<string> = new Set(['transcribe_video', 'analyze_signals', 'render_clip', 'find_highlights', 'render_lofi', 'render_story']);

/** What the hosted agent's MCP connection to each server allows: the allowlist minus the long tools. */
export function connectionTools(server: keyof typeof AGENT_TOOLS): string[] {
  return AGENT_TOOLS[server].filter((t) => !LONG_TOOLS.has(t) && !STUDIO_ONLY_TOOLS.has(t));
}

export type AgentServerId = keyof typeof AGENT_TOOLS;
