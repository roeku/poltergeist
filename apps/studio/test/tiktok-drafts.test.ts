/** TikTok drafts in the Studio (Req 29.2): settings go only through the studio-role server, creator info is mapped safely. */
import { describe, expect, it } from 'vitest';
import { draftCard } from '../src/lib/agent/cards.ts';
import { editDraft, editInput, tiktokCreatorInfo } from '../src/lib/drafts-api.ts';
import type { ToolOutcome } from '../src/lib/router/normalize.ts';
import { tiktokBlocker } from '../src/lib/tiktok-settings.ts';

const draft = {
  id: 'd_0123456789', platform: 'tiktok', account_id: 'tt_open_1', caption: 'It lives.', hashtags: ['spooky'], title: null, privacy: 'private',
  tiktok: { mode: 'direct', privacy_level: null, allow_comment: false, allow_duet: false, allow_stitch: false, brand_organic: false, brand_content: false, is_aigc: false },
  state: 'PENDING_APPROVAL', rev: 1, content_hash: 'h'.repeat(64), clip_id: 'c', clip_path: '/data/workspaces/u/clips/c.mp4', char_count: 18, char_limit: 2200, simulated: false, warnings: [],
};
function caller(reply: (server: string, tool: string, args: Record<string, unknown>) => ToolOutcome) {
  const calls: { server: string; tool: string; args: Record<string, unknown> }[] = [];
  return { calls, call: async (server: string, tool: string, args: Record<string, unknown>) => (calls.push({ server, tool, args }), reply(server, tool, args)) };
}

describe('TikTok drafts', () => {
  it('map to a card with the settings, nothing chosen', () => {
    expect(draftCard(draft)?.data).toMatchObject({ platform: 'tiktok', tiktok: { mode: 'direct', privacyLevel: null, allowComment: false } });
    expect(draftCard({ ...draft, tiktok: { ...draft.tiktok, privacy_level: 'EVERYONE' } })?.data.tiktok?.privacyLevel).toBeNull();
    expect(draftCard({ ...draft, platform: 'youtube' })?.data.tiktok).toBeNull();
  });

  it('send setting changes to the studio-role server with its field names, and text edits to the agent-role one', async () => {
    const c = caller(() => ({ ok: true, data: { type: 'draft', draft } }));
    const edit = editInput.parse({ tiktok: { privacyLevel: 'SELF_ONLY', allowComment: true } });
    expect((await editDraft(c, draft.id, edit)).ok).toBe(true);
    expect(c.calls[0]).toEqual({ server: 'social-studio', tool: 'update_draft', args: { draft_id: draft.id, options: { privacy_level: 'SELF_ONLY', allow_comment: true } } });
    await editDraft(c, draft.id, editInput.parse({ caption: 'New text' }));
    expect(c.calls[1]).toEqual({ server: 'social', tool: 'update_draft', args: { draft_id: draft.id, caption: 'New text' } });
    expect(editInput.safeParse({ tiktok: {} }).success).toBe(false);
    expect(editInput.safeParse({ tiktok: { privacyLevel: 'EVERYONE' } }).success).toBe(false);
  });

  it('read creator info and drop anything unexpected', async () => {
    const c = caller(() => ({
      ok: true,
      data: { type: 'tiktok_creator_info', simulated: false, nickname: 'Ghost Tok', username: 'ghosttok', avatar_url: 'javascript:alert(1)', privacy_options: ['SELF_ONLY', 'NOPE'], comment_disabled: true, duet_disabled: false, stitch_disabled: false, max_duration_s: 300 },
    }));
    const r = await tiktokCreatorInfo(c, draft.id);
    expect(c.calls[0]!.server).toBe('social-studio');
    expect(r).toEqual({ ok: true, value: { simulated: false, nickname: 'Ghost Tok', username: 'ghosttok', avatarUrl: null, privacyOptions: ['SELF_ONLY'], commentDisabled: true, duetDisabled: false, stitchDisabled: false, maxDurationS: 300 } });
  });

  it('block approval until the account is read, privacy is chosen, disclosure is complete and the clip fits', () => {
    const t = draftCard(draft)!.data.tiktok!;
    const info = { simulated: false, nickname: 'G', username: 'g', avatarUrl: null, privacyOptions: ['SELF_ONLY' as const], commentDisabled: false, duetDisabled: false, stitchDisabled: false, maxDurationS: 60 };
    expect(tiktokBlocker(t, null, null, false, 10)).toMatch(/Loading/);
    expect(tiktokBlocker(t, null, 'Reconnect it.', false, 10)).toBe('Reconnect it.');
    expect(tiktokBlocker(t, info, null, false, 10)).toMatch(/Choose who can see/);
    const chosen = { ...t, privacyLevel: 'SELF_ONLY' as const };
    expect(tiktokBlocker(chosen, info, null, false, 10)).toBeNull();
    expect(tiktokBlocker(chosen, info, null, true, 10)).toMatch(/disclosure/);
    expect(tiktokBlocker(chosen, info, null, false, 75)).toMatch(/up to 60 s/);
    expect(tiktokBlocker({ ...t, mode: 'inbox' }, info, null, false, 10)).toBeNull();
  });
});
