/**
 * The caption check as a gate (Req 27.4): the agent-wide approval policy calls this for social__create_draft and
 * social__update_draft and denies the call, with the reasons, when the deterministic check finds errors. The model
 * cannot skip check_caption and still save a draft that breaks the rules.
 *
 * For an update, the saved draft is read first so the merged post is checked on its own platform. If the draft cannot
 * be read, only the platform-independent checks run and the social server's own validation still applies.
 */
import { captionRefusal, checkCaption, type CaptionInput } from '../../src/lib/captions/check.ts';
import type { CallResult } from './mcp.ts';

export const DRAFT_TOOLS = new Set(['social__create_draft', 'social__update_draft']);
export type DraftReader = (draftId: string, signal?: AbortSignal) => Promise<CallResult>;
export type GateDecision = { type: 'denied'; reason: string } | undefined;

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const strs = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** `channelBanned` is the séance channel's banned words (Req 28.6), on top of the platform's. */
export async function draftGate(toolName: string, toolInput: Record<string, unknown> | undefined, readDraft: DraftReader, signal?: AbortSignal, channelBanned: readonly string[] = []): Promise<GateDecision> {
  if (!DRAFT_TOOLS.has(toolName)) return undefined;
  const input = toolInput ?? {};
  let platform: unknown = input.platform;
  let post: CaptionInput = { caption: str(input.caption), title: str(input.title), hashtags: strs(input.hashtags) };
  if (toolName === 'social__create_draft') {
    post = { ...post, hashtags: post.hashtags ?? [] };
  } else {
    const id = str(input.draft_id);
    const saved = id ? await readDraft(id, signal).catch(() => null) : null;
    const draft = saved?.ok ? obj(obj(saved.data)?.draft) : undefined;
    if (draft) {
      platform = draft.platform;
      post = {
        caption: post.caption ?? str(draft.caption),
        title: post.title ?? (draft.title === null ? undefined : str(draft.title)),
        hashtags: post.hashtags ?? strs(draft.hashtags) ?? [],
      };
    }
  }
  const result = checkCaption(platform, post, channelBanned);
  return result.ok ? undefined : { type: 'denied', reason: captionRefusal(result) };
}
