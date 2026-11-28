import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { ToolError, defineTool } from '@poltergeist/shared';
import { ACCOUNT_ID_RE, accountLabel, getAccount, listAccounts, type Account } from '../auth/accounts.ts';
import { resolveClipPath, type AppContext } from '../context.ts';
import { editDraft, insertDraft, listDrafts, requireDraft } from '../domain/drafts.ts';
import { sha256File } from '../domain/hash.ts';
import { PLATFORMS, defaultYouTubeTitle, normalizeHashtags, type Platform } from '../domain/limits.ts';
import { metaOptionsSchema, tiktokOptionsSchema } from '../domain/options.ts';
import { publishDraft } from '../publish.ts';
import { draftIdSchema, draftListResult, draftResult, hashtagsSchema, platformSchema, postResult, privacySchema, toDraftOut } from './schemas.ts';

type ConnectionRow = { platform: Platform; account_id: string | null; state: 'connected' | 'NEEDS_REAUTH' | 'simulation'; handle: string | null };
/**
 * The account a new draft posts as: the one named, or the only one on the platform. With several and none named the
 * agent must choose, so it is told which exist. No account at all means a simulated draft.
 */
export function chooseAccount(ctx: AppContext, platform: Platform, accountId: string | undefined): Account | undefined {
  if (accountId) {
    const a = getAccount(ctx, accountId);
    if (!a || a.platform !== platform) throw new ToolError('INVALID_INPUT', 'That account is not connected for this platform', { fields: [{ field: 'account_id', reason: `not a ${platform} account` }] });
    return a;
  }
  const all = listAccounts(ctx, platform);
  if (all.length > 1) {
    throw new ToolError('INVALID_INPUT', `Several ${platform} accounts are connected: ${all.map(accountLabel).join(', ')}. Pass account_id.`, { fields: [{ field: 'account_id', reason: 'required when several accounts are connected' }] });
  }
  return all[0];
}

export function registerAgentTools(server: McpServer, ctx: AppContext): void {
  const actor = ctx.role === 'studio' ? 'user' : 'agent';

  defineTool(
    server,
    'connection_status',
    {
      description: 'Show which social accounts are connected and whether publishing is simulated. Never returns tokens.',
      input: z.object({}).strict(),
      output: z.object({
        type: z.literal('connection_status'),
        demo: z.boolean(),
        connections: z.array(z.object({
          platform: platformSchema,
          /** Poltergeist's id for the account; null for a platform with no account (simulation). */
          account_id: z.string().nullable(),
          state: z.enum(['connected', 'NEEDS_REAUTH', 'simulation']),
          handle: z.string().nullable(),
        })),
      }),
    },
    async () => ({
      type: 'connection_status' as const,
      demo: ctx.demo,
      connections: PLATFORMS.flatMap((platform): ConnectionRow[] => {
        const accounts = listAccounts(ctx, platform);
        if (!accounts.length) return [{ platform, account_id: null, state: 'simulation' as const, handle: null }];
        return accounts.map((a) => {
          const simulated = ctx.selectPublisher(platform, a.externalId).dryRun;
          return { platform, account_id: a.id, state: a.state === 'NEEDS_REAUTH' ? ('NEEDS_REAUTH' as const) : simulated ? ('simulation' as const) : ('connected' as const), handle: a.handle };
        });
      }),
    }),
  );

  defineTool(
    server,
    'create_draft',
    {
      description:
        'Create a platform-specific post draft for a rendered clip. The draft starts as PENDING_APPROVAL and cannot be published until the user approves it on the draft card. ' +
        'X: caption plus hashtags must fit 280 weighted characters. YouTube Shorts: provide a title (max 100 chars); #Shorts is added to the description. ' +
        'TikTok: caption plus hashtags up to 2200 characters, no title; the user chooses privacy and interaction settings on the card, and privacy here is ignored. ' +
        'Instagram and Facebook Reels: caption plus hashtags up to 2200 characters, no title; the clip must be 9:16, 3 to 90 seconds, 24 to 60 fps. The user decides the AI disclosure on the card. ' +
        'Pass account_id (from connection_status or the channel) when the platform has more than one connected account.',
      input: z.object({
        clip_id: z.string().min(1).max(64),
        clip_path: z.string().min(1).max(4096),
        platform: platformSchema,
        caption: z.string().min(1).max(10000),
        hashtags: hashtagsSchema.default([]),
        title: z.string().min(1).max(300).optional(),
        privacy: privacySchema.default('private'),
        account_id: z.string().regex(ACCOUNT_ID_RE).optional(),
      }).strict(),
      output: draftResult,
    },
    async (a) => {
      const clip = resolveClipPath(ctx.outputDir, a.clip_path);
      const acct = chooseAccount(ctx, a.platform, a.account_id);
      const title = a.platform === 'youtube' ? (a.title ?? defaultYouTubeTitle(a.caption, ctx.limits.ytTitleMax)) : null;
      const d = insertDraft(ctx.db, {
        clip_id: a.clip_id,
        clip_path: clip,
        clip_sha256: await sha256File(clip),
        platform: a.platform,
        account_id: acct?.externalId ?? 'simulation',
        caption: a.caption.trim(),
        hashtags: normalizeHashtags(a.hashtags),
        title,
        privacy: a.privacy,
      }, ctx.limits, actor, ctx.now());
      return { type: 'draft' as const, draft: toDraftOut(ctx, d) };
    },
  );

  defineTool(
    server,
    'update_draft',
    {
      description: 'Edit a draft. Any edit resets an APPROVED draft to PENDING_APPROVAL so the user must approve the new text again. Published drafts cannot be edited.',
      input: z.object({
        draft_id: draftIdSchema,
        caption: z.string().min(1).max(10000).optional(),
        hashtags: hashtagsSchema.optional(),
        title: z.string().min(1).max(300).optional(),
        privacy: privacySchema.optional(),
        // TikTok settings are the person's choice (TikTok's posting rules), so only the Studio can change them.
        ...(ctx.role === 'studio' ? { options: tiktokOptionsSchema.partial().or(metaOptionsSchema.partial()).optional() } : {}),
      }).strict(),
      output: draftResult,
    },
    async (a) => {
      const { draft_id, ...rest } = a as typeof a & { options?: Record<string, unknown> };
      if (Object.values(rest).every((v) => v === undefined)) {
        throw new ToolError('INVALID_INPUT', 'Nothing to update', { fields: [{ field: '(root)', reason: 'provide at least one field to change' }] });
      }
      const d = editDraft(ctx.db, draft_id, {
        ...(rest.caption !== undefined ? { caption: rest.caption.trim() } : {}),
        ...(rest.hashtags !== undefined ? { hashtags: normalizeHashtags(rest.hashtags) } : {}),
        ...(rest.title !== undefined ? { title: rest.title } : {}),
        ...(rest.privacy !== undefined ? { privacy: rest.privacy } : {}),
        ...(rest.options !== undefined ? { options: rest.options } : {}),
      }, ctx.limits, actor, ctx.now());
      return { type: 'draft' as const, draft: toDraftOut(ctx, d) };
    },
  );

  defineTool(
    server,
    'get_draft',
    { description: 'Get one draft with its current state and content hash.', input: z.object({ draft_id: draftIdSchema }).strict(), output: draftResult },
    async (a) => ({ type: 'draft' as const, draft: toDraftOut(ctx, requireDraft(ctx.db, a.draft_id)) }),
  );

  defineTool(
    server,
    'list_drafts',
    {
      description: 'List drafts, newest first. Optionally filter by state or platform.',
      input: z.object({
        state: z.enum(['PENDING_APPROVAL', 'APPROVED', 'PUBLISHED']).optional(),
        platform: platformSchema.optional(),
        limit: z.number().int().min(1).max(100).default(25),
      }).strict(),
      output: draftListResult,
    },
    async (a) => ({ type: 'draft_list' as const, drafts: listDrafts(ctx.db, a).map((d) => toDraftOut(ctx, d)) }),
  );

  defineTool(
    server,
    'publish_draft',
    {
      description:
        'Publish a draft that the user has already approved on the draft card. Fails with NOT_APPROVED otherwise. You cannot approve drafts yourself: ask the user to click Approve on the card.',
      input: z.object({ draft_id: draftIdSchema }).strict(),
      output: postResult,
    },
    async (a, tool) => {
      const r = await publishDraft(ctx, a.draft_id, tool);
      return {
        type: 'post' as const,
        draft_id: r.draft.id,
        platform: r.draft.platform,
        platform_post_id: r.post.platformPostId,
        url: r.post.url,
        published_at: new Date(r.post.publishedAt).toISOString(),
        dry_run: r.post.dryRun,
        already_published: r.alreadyPublished,
      };
    },
  );
}
