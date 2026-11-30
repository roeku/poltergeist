import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { ToolError, defineTool } from '@poltergeist/shared';
import { approveWithToken } from '../approval.ts';
import { ACCOUNT_ID_RE, listAccounts } from '../auth/accounts.ts';
import { authBegin, authComplete, connectionRefresh, disconnect } from '../auth/oauth.ts';
import type { AppContext } from '../context.ts';
import { draftIdSchema, draftResult, platformSchema, toDraftOut } from './schemas.ts';
import { requireDraft } from '../domain/drafts.ts';
import { PLATFORMS, type Platform } from '../domain/limits.ts';
import { TIKTOK_PRIVACY } from '../domain/options.ts';
import { creatorInfoFor } from '../platforms/tiktok.ts';
import { tiktokEnvApp } from '../auth/providers.ts';

/** Studio-role only. Never registered in the agent role. */
import { appSource, clearApp, providerOf, saveApp, setSimulate, simulating, storedApp } from '../auth/setup.ts';
import { redirectUri } from '../auth/oauth.ts';
export function registerStudioTools(server: McpServer, ctx: AppContext): void {
  defineTool(
    server,
    'approve_draft',
    {
      description: 'Approve a draft using a single-use approval token minted by the Studio after a user click.',
      input: z.object({ token: z.string().min(20).max(2000) }).strict(),
      output: draftResult,
    },
    async (a) => ({ type: 'draft' as const, draft: toDraftOut(ctx, approveWithToken(ctx.db, ctx.approvalKey, a.token, ctx.now(), ctx.userId)) }),
  );

  defineTool(
    server,
    'auth_begin',
    {
      description: 'Start the OAuth flow for a platform. Returns the authorization URL only. The PKCE verifier never leaves this server.',
      input: z.object({ platform: platformSchema }).strict(),
      output: z.object({ type: z.literal('auth_begin'), platform: platformSchema, authorize_url: z.string(), expires_at: z.string() }),
    },
    async (a) => {
      const r = authBegin(ctx, a.platform);
      return { type: 'auth_begin' as const, platform: a.platform, authorize_url: r.authorizeUrl, expires_at: new Date(r.expiresAt).toISOString() };
    },
  );

  defineTool(
    server,
    'auth_complete',
    {
      description: 'Finish the OAuth flow with the state and code from the callback. Validates state, exchanges the code, stores encrypted tokens.',
      input: z.object({ state: z.string().min(10).max(500), code: z.string().min(1).max(4000) }).strict(),
      output: z.object({
        type: z.literal('connection'),
        platform: platformSchema,
        account_id: z.string(),
        handle: z.string(),
        state: z.literal('connected'),
        /** Every account the sign-in added. Meta's one sign-in adds each Page and each linked Instagram account. */
        accounts: z.array(z.object({ platform: platformSchema, account_id: z.string(), handle: z.string() })),
      }),
    },
    async (a, tool) => {
      const r = await authComplete(ctx, a, tool.signal);
      return { type: 'connection' as const, platform: r.platform, account_id: r.accountId, handle: r.handle, state: 'connected' as const, accounts: r.accounts.map((x) => ({ platform: x.platform, account_id: x.accountId, handle: x.handle })) };
    },
  );

  defineTool(
    server,
    'disconnect',
    {
      description: 'Disconnect one account: revoke its tokens where supported and delete them locally.',
      input: z.object({ account_id: z.string().regex(ACCOUNT_ID_RE) }).strict(),
      output: z.object({ type: z.literal('disconnected'), platform: platformSchema, account_id: z.string(), revoked: z.boolean() }),
    },
    async (a, tool) => {
      const r = await disconnect(ctx, a.account_id, tool.signal);
      return { type: 'disconnected' as const, platform: r.platform, account_id: a.account_id, revoked: r.revoked };
    },
  );

  defineTool(
    server,
    'connection_refresh',
    {
      description: "Refresh one account's access token so other servers can make read calls.",
      input: z.object({ account_id: z.string().regex(ACCOUNT_ID_RE) }).strict(),
      output: z.object({ type: z.literal('refreshed'), account_id: z.string() }),
    },
    async (a, tool) => {
      await connectionRefresh(ctx, a.account_id, tool.signal);
      return { type: 'refreshed' as const, account_id: a.account_id };
    },
  );

  const setupOut = z.object({
    platform: platformSchema,
    /** False for X while live X posting is off. */
    available: z.boolean(),
    /** TikTok: the sandbox app is in use, so posts are visible only to the creator. */
    sandbox: z.boolean(),
    app: z.object({ source: z.enum(['env', 'saved', 'bundled', 'none']), client_id_hint: z.string().nullable(), has_secret: z.boolean() }),
    /** Every connected account on the platform (Req 29.1). */
    accounts: z.array(z.object({ id: z.string(), state: z.enum(['connected', 'NEEDS_REAUTH']), handle: z.string().nullable(), live: z.boolean() })),
    simulate: z.boolean(),
    forced_simulation: z.boolean(),
    live: z.boolean(),
    redirect_uri: z.string(),
  });
  const setupOf = (platform: Platform): z.infer<typeof setupOut> => {
    const p = providerOf(ctx, platform);
    const source = appSource(ctx, platform);
    return {
      platform,
      available: platform !== 'x' || ctx.xLive,
      sandbox: platform === 'tiktok' && source === 'env' && tiktokEnvApp(ctx.env).sandbox,
      app: { source, client_id_hint: p.clientId ? `…${p.clientId.slice(-6)}` : null, has_secret: Boolean(source === 'saved' ? storedApp(ctx, platform).clientSecret : p.clientSecret) },
      accounts: listAccounts(ctx, platform).map((a) => ({ id: a.id, state: a.state, handle: a.handle, live: !ctx.selectPublisher(platform, a.externalId).dryRun })),
      simulate: simulating(ctx, platform),
      forced_simulation: ctx.forcedSimulation,
      live: !ctx.selectPublisher(platform).dryRun,
      redirect_uri: redirectUri(ctx, platform),
    };
  };

  defineTool(
    server,
    'setup_status',
    {
      description: 'How each platform is set up: whose app credentials apply (never the values), the connected accounts, and whether posts go out for real.',
      input: z.object({}).strict(),
      output: z.object({ type: z.literal('setup_status'), demo: z.boolean(), platforms: z.array(setupOut) }),
    },
    async () => ({ type: 'setup_status' as const, demo: ctx.demo, platforms: PLATFORMS.map(setupOf) }),
  );
  defineTool(
    server,
    'tiktok_creator_info',
    {
      description: "The TikTok account a draft posts to and what it allows: privacy levels, interaction settings, longest video. The draft card shows these before approval (TikTok's posting rules).",
      input: z.object({ draft_id: draftIdSchema }).strict(),
      output: z.object({
        type: z.literal('tiktok_creator_info'),
        draft_id: z.string(),
        simulated: z.boolean(),
        nickname: z.string(),
        username: z.string(),
        avatar_url: z.string().nullable(),
        privacy_options: z.array(z.enum(TIKTOK_PRIVACY)),
        comment_disabled: z.boolean(),
        duet_disabled: z.boolean(),
        stitch_disabled: z.boolean(),
        max_duration_s: z.number(),
      }),
    },
    async (a, tool) => {
      const d = requireDraft(ctx.db, a.draft_id);
      if (d.platform !== 'tiktok') throw new ToolError('INVALID_INPUT', 'That is not a TikTok draft', { fields: [{ field: 'draft_id', reason: 'not tiktok' }] });
      const i = await creatorInfoFor(ctx, d, tool.signal);
      return {
        type: 'tiktok_creator_info' as const,
        draft_id: d.id,
        simulated: i.simulated,
        nickname: i.nickname,
        username: i.username,
        avatar_url: i.avatarUrl,
        privacy_options: i.privacyOptions,
        comment_disabled: i.commentDisabled,
        duet_disabled: i.duetDisabled,
        stitch_disabled: i.stitchDisabled,
        max_duration_s: i.maxDurationS,
      };
    },
  );

  defineTool(
    server,
    'save_app_credentials',
    {
      description: 'Save the client id and secret of the person’s own developer app for a platform. The secret is stored encrypted and never returned.',
      input: z.object({ platform: platformSchema, client_id: z.string().min(1).max(200), client_secret: z.string().min(1).max(500).optional() }).strict(),
      output: setupOut.extend({ type: z.literal('platform_setup') }),
    },
    async (a) => {
      if (appSource(ctx, a.platform) === 'env') throw new ToolError('INVALID_INPUT', 'This app is set by environment variables, which win over saved values. Remove them to manage it here.');
      saveApp(ctx, a.platform, a.client_id, a.client_secret);
      return { type: 'platform_setup' as const, ...setupOf(a.platform) };
    },
  );

  defineTool(
    server,
    'clear_app_credentials',
    {
      description: 'Forget the saved app credentials for a platform. The platform goes back to simulation.',
      input: z.object({ platform: platformSchema }).strict(),
      output: setupOut.extend({ type: z.literal('platform_setup') }),
    },
    async (a) => {
      clearApp(ctx, a.platform);
      return { type: 'platform_setup' as const, ...setupOf(a.platform) };
    },
  );

  defineTool(
    server,
    'set_simulation',
    {
      description: 'Choose whether a connected platform keeps simulating posts (true) or posts for real (false). Only the person can change this, from the connections card.',
      input: z.object({ platform: platformSchema, simulate: z.boolean() }).strict(),
      output: setupOut.extend({ type: z.literal('platform_setup') }),
    },
    async (a) => {
      setSimulate(ctx, a.platform, a.simulate);
      return { type: 'platform_setup' as const, ...setupOf(a.platform) };
    },
  );
}
