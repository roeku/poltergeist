import { Cable, UserPlus, LayoutTemplate, Library, Tv, CalendarClock, Inbox, AudioLines, BookOpenText, Clapperboard, FileSearch, Film, Gauge, ListChecks, type LucideIcon, NotebookPen, PenLine, Radar, ScanSearch, Send, Sparkles, SlidersHorizontal, Stethoscope, TrendingUp, Waves } from 'lucide-react';

export interface ToolLabel {
  icon: LucideIcon;
  /** While it runs, after it finishes. */
  running: string;
  done: string;
}

const L = (icon: LucideIcon, running: string, done: string): ToolLabel => ({ icon, running, done });

/** Plain words for each tool, so the person reads what is happening instead of function names. */
export const TOOL_LABELS: Record<string, ToolLabel> = {
  media_health: L(Stethoscope, 'Checking the studio’s instruments', 'Checked the studio’s instruments'),
  ingest_upload: L(FileSearch, 'Fetching the upload', 'Fetched the upload'),
  search_library: L(FileSearch, 'Searching the library', 'Searched the library'),
  storage_status: L(FileSearch, 'Checking disk space', 'Checked disk space'),
  list_imports: L(FileSearch, 'Looking in the imports folder', 'Looked in the imports folder'),
  import_file: L(FileSearch, 'Importing the file', 'Imported the file'),
  inspect_video: L(FileSearch, 'Examining the video', 'Examined the video'),
  transcribe_video: L(AudioLines, 'Transcribing every word', 'Transcribed the video'),
  analyze_signals: L(Waves, 'Reading loudness, pace, cuts and faces', 'Read the signals'),
  get_signal_window: L(Radar, 'Studying a moment closely', 'Studied a moment'),
  get_transcript_segment: L(BookOpenText, 'Reading the transcript', 'Read the transcript'),
  show_review_queue: L(Inbox, 'Opening the review queue', 'Opened the review queue'),
  show_schedule: L(CalendarClock, 'Opening the schedule', 'Opened the schedule'),
  show_connections: L(Cable, 'Opening connections', 'Opened connections'),
  show_channel: L(Tv, 'Opening the channel', 'Opened the channel'),
  list_channels: L(Tv, 'Listing channels', 'Listed channels'),
  show_library: L(Library, 'Opening the library', 'Opened the library'),
  show_formats: L(LayoutTemplate, 'Opening formats', 'Opened formats'),
  prepare_invitation: L(UserPlus, 'Preparing an invitation', 'Prepared an invitation'),
  offer_choices: L(ListChecks, 'Asking you to choose', 'Asked you to choose'),
  propose_hooks: L(Sparkles, 'Checking hooks against the transcript', 'Checked the hooks'),
  open_clip_editor: L(SlidersHorizontal, 'Opening the editor', 'Opened the editor'),
  create_clip_spec: L(Clapperboard, 'Setting up the clip', 'Set up the clip'),
  get_clip_spec: L(FileSearch, 'Reading the clip', 'Read the clip'),
  update_clip_spec: L(PenLine, 'Editing the clip', 'Edited the clip'),
  undo_clip_spec: L(PenLine, 'Undoing the last change', 'Undid the last change'),
  render_clip_spec: L(Clapperboard, 'Rendering the clip', 'Rendered the clip'),
  render_lofi: L(Clapperboard, 'Making the long video', 'Made the long video'),
  render_explainer: L(Clapperboard, 'Making the explainer', 'Made the explainer'),
  estimate_story_cost: L(Gauge, 'Estimating the cost', 'Cost estimated'),
  narrate_story_scene: L(AudioLines, 'Speaking the narration', 'Narration ready'),
  render_story_scene: L(Clapperboard, 'Drawing the scene', 'Scene drawn'),
  find_highlights: L(Radar, 'Looking for the loud, busy moments', 'Found highlight candidates'),
  render_clip: L(Clapperboard, 'Rendering a vertical clip', 'Rendered a clip'),
  connection_status: L(Radar, 'Checking connected accounts', 'Checked connected accounts'),
  create_draft: L(PenLine, 'Writing a draft', 'Wrote a draft'),
  update_draft: L(PenLine, 'Editing a draft', 'Edited a draft'),
  get_draft: L(ScanSearch, 'Looking at a draft', 'Looked at a draft'),
  list_drafts: L(ListChecks, 'Listing drafts', 'Listed drafts'),
  publish_draft: L(Send, 'Publishing', 'Published'),
  fetch_metrics: L(Gauge, 'Gathering the numbers', 'Gathered the numbers'),
  get_post_timeseries: L(TrendingUp, 'Tracing a post over time', 'Traced a post over time'),
  compare_posts: L(TrendingUp, 'Ranking the posts', 'Ranked the posts'),
  log_clip_features: L(NotebookPen, 'Remembering what made this clip', 'Remembered this clip'),
  save_seance: L(NotebookPen, 'Writing down the séance', 'Wrote down the séance'),
  get_seance: L(BookOpenText, 'Reopening a séance', 'Reopened a séance'),
  list_seances: L(ListChecks, 'Listing séances', 'Listed séances'),
};
export const labelFor = (tool: string): ToolLabel => TOOL_LABELS[tool] ?? L(Film, `Running ${tool}`, `Ran ${tool}`);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const t = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** A short detail next to the title: the range rendered, the platform drafted for, the file looked at. */
export function detailFor(tool: string, input: unknown): string | undefined {
  if (!isObj(input)) return undefined;
  if (typeof input.start_s === 'number' && typeof input.end_s === 'number') return `${t(input.start_s)}–${t(input.end_s)}`;
  if (tool === 'import_file' && typeof input.name === 'string') return input.name;
  if (tool === 'inspect_video' && typeof input.path === 'string') return input.path.split('/').pop();
  if (tool === 'create_draft' && typeof input.platform === 'string') return input.platform === 'x' ? 'for X' : 'for YouTube Shorts';
  if (tool === 'transcribe_video' && typeof input.model_size === 'string') return `${input.model_size} model`;
  if (tool === 'propose_hooks' && Array.isArray(input.hooks)) return `${input.hooks.length} candidate${input.hooks.length === 1 ? '' : 's'}`;
  return undefined;
}
