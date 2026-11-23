import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { ToolError, defineTool } from '@poltergeist/shared';
import { resolveClipPath, type AppContext } from '../context.ts';
import { editDraft, insertDraft, listDrafts, requireDraft } from '../domain/drafts.ts';
import { sha256File } from '../domain/hash.ts';
import { defaultYouTubeTitle, normalizeHashtags } from '../domain/limits.ts';
import { publishDraft } from '../publish.ts';
import { draftIdSchema, draftListResult, draftResult, hashtagsSchema, platformSchema, postResult, privacySchema, toDraftOut } from './schemas.ts';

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
          state: z.enum(['connected', 'NEEDS_REAUTH', 'simulation']),
          handle: z.string().nullable(),
        })),
      }),
    },
    async () => ({
      type: 'connection_status' as const,
      demo: ctx.demo,
      connections: (['x', 'youtube'] as const).map((platform) => {
        const a = ctx.account(platform);
        const simulated = ctx.selectPublisher(platform).dryRun;
        return { platform, state: a?.state === 'NEEDS_REAUTH' ? ('NEEDS_REAUTH' as const) : simulated ? ('simulation' as const) : ('connected' as const), handle: a?.handle ?? null };
      }),
    }),
  );

  defineTool(
    server,
    'create_draft',
    {
      description:
        'Create a platform-specific post draft for a rendered clip. The draft starts as PENDING_APPROVAL and cannot be published until the user approves it on the draft card. ' +
        'X: caption plus hashtags must fit 280 weighted characters. YouTube Shorts: provide a title (max 100 chars); #Shorts is added to the description.',
      input: z.object({
        clip_id: z.string().min(1).max(64),
        clip_path: z.string().min(1).max(4096),
        platform: platformSchema,
        caption: z.string().min(1).max(10000),
        hashtags: hashtagsSchema.default([]),
        title: z.string().min(1).max(300).optional(),
        privacy: privacySchema.default('private'),
      }).strict(),
      output: draftResult,
    },
    async (a) => {
      const clip = resolveClipPath(ctx.outputDir, a.clip_path);
      const acct = ctx.account(a.platform);
      const title = a.platform === 'youtube' ? (a.title ?? defaultYouTubeTitle(a.caption, ctx.limits.ytTitleMax)) : null;
      const d = insertDraft(ctx.db, {
        clip_id: a.clip_id,
        clip_path: clip,
        clip_sha256: await sha256File(clip),
        platform: a.platform,
        account_id: acct?.accountId ?? 'simulation',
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
      }).strict(),
      output: draftResult,
    },
    async (a) => {
      const { draft_id, ...rest } = a;
      if (Object.values(rest).every((v) => v === undefined)) {
        throw new ToolError('INVALID_INPUT', 'Nothing to update', { fields: [{ field: '(root)', reason: 'provide at least one field to change' }] });
      }
      const d = editDraft(ctx.db, draft_id, {
        ...(rest.caption !== undefined ? { caption: rest.caption.trim() } : {}),
        ...(rest.hashtags !== undefined ? { hashtags: normalizeHashtags(rest.hashtags) } : {}),
        ...(rest.title !== undefined ? { title: rest.title } : {}),
        ...(rest.privacy !== undefined ? { privacy: rest.privacy } : {}),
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
