import type { UIMessage } from 'ai';
import * as z from 'zod/v4';
import { showCardSchema } from './show-cards.ts';

export const SERVER_STATES = ['connecting', 'up', 'down', 'reconnecting', 'failed'] as const;
export type ServerState = (typeof SERVER_STATES)[number];

export const dataSchemas = {
  toolProgress: z.object({
    tool: z.string(),
    progress: z.number(),
    total: z.number().optional(),
    message: z.string().optional(),
  }),
  hookCard: z.object({
    videoId: z.string(),
    transcriptId: z.string(),
    analysisId: z.string().nullable(),
    videoDurationS: z.number(),
    targetDurationS: z.number().nullable(),
    hooks: z.array(
      z.object({
        id: z.string(),
        startS: z.number(),
        endS: z.number(),
        durationS: z.number(),
        score: z.number(),
        rationale: z.string(),
        openingLine: z.string(),
        factors: z.record(z.string(), z.number()),
        issues: z.array(z.string()),
        signals: z.array(z.object({ name: z.string(), stepS: z.number(), values: z.array(z.number().nullable()), z: z.number().nullable() })),
      }),
    ),
    dropped: z.array(z.object({ startS: z.number(), endS: z.number(), score: z.number(), reason: z.string() })),
    issues: z.array(z.string()),
  }),
  clipCard: z.object({
    clipId: z.string(),
    videoId: z.string(),
    title: z.string().nullable(),
    fileName: z.string().nullable(),
    srtName: z.string().nullable(),
    durationS: z.number(),
    sizeBytes: z.number(),
    startS: z.number(),
    endS: z.number(),
    reframeUsed: z.string(),
    profile: z.string(),
    notes: z.array(z.string()),
    score: z.number().nullable(),
  }),
  explainerCard: z.object({
    videoId: z.string(),
    explainerId: z.string(),
    title: z.string().nullable(),
    fileName: z.string().nullable(),
    durationS: z.number(),
    sizeBytes: z.number(),
    width: z.number(),
    height: z.number(),
    scenes: z.number(),
    notes: z.array(z.string()),
  }),
  clipEditor: z.object({
    clipId: z.string().regex(/^cs_[0-9a-f]{16}$/),
    editor: z.enum(['range', 'reframe', 'captions']),
    analysisId: z.string().regex(/^sg_[0-9a-f]{16}$/).nullable(),
    transcriptId: z.string().regex(/^tr_[0-9a-f]{16}$/).nullable(),
  }),
  draftCard: z.object({
    draftId: z.string(),
    platform: z.enum(['x', 'youtube', 'tiktok', 'instagram', 'facebook']),
    accountId: z.string(),
    caption: z.string(),
    hashtags: z.array(z.string()),
    title: z.string().nullable(),
    privacy: z.enum(['public', 'unlisted', 'private']),
    /** TikTok post settings the person chooses on the card; null for other platforms. */
    tiktok: z
      .object({
        mode: z.enum(['direct', 'inbox']),
        privacyLevel: z.enum(['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY']).nullable(),
        allowComment: z.boolean(),
        allowDuet: z.boolean(),
        allowStitch: z.boolean(),
        brandOrganic: z.boolean(),
        brandContent: z.boolean(),
        isAigc: z.boolean(),
      })
      .nullable(),
    /** Instagram and Facebook Reels settings the person chooses on the card; null for other platforms. */
    meta: z.object({ aiGenerated: z.boolean() }).nullable(),
    state: z.enum(['PENDING_APPROVAL', 'APPROVED', 'PUBLISHED']),
    rev: z.number(),
    contentHash: z.string(),
    clipId: z.string(),
    clipFile: z.string().nullable(),
    charCount: z.number(),
    charLimit: z.number(),
    simulated: z.boolean(),
    warnings: z.array(z.string()),
  }),
  postCard: z.object({
    draftId: z.string(),
    platform: z.enum(['x', 'youtube', 'tiktok', 'instagram', 'facebook']),
    url: z.string(),
    publishedAt: z.string(),
    dryRun: z.boolean(),
  }),
  seanceCard: z.object({
    seanceId: z.string(),
    windowDays: z.number(),
    rankBy: z.string(),
    sampleSize: z.number(),
    smallSample: z.boolean(),
    synthetic: z.boolean(),
    message: z.string().nullable(),
    rows: z.array(
      z.object({
        rank: z.number(),
        draftId: z.string(),
        platform: z.string(),
        label: z.string(),
        value: z.number(),
        perHour: z.number().nullable(),
        engagementRate: z.number().nullable(),
        synthetic: z.boolean(),
      }),
    ),
    topFinding: z.string().nullable(),
    findings: z.array(z.object({ text: z.string(), support: z.enum(['supported', 'speculation']) })),
    recommendations: z.array(z.object({ text: z.string(), reason: z.string().nullable() })),
    caveats: z.array(z.string()),
  }),
  choiceCard: z.object({
    callId: z.string(),
    question: z.string(),
    options: z.array(z.string()),
  }),
  showCard: showCardSchema,
  serverStatus: z.object({
    server: z.string(),
    state: z.enum(SERVER_STATES),
    attempt: z.number().optional(),
    message: z.string().optional(),
  }),
};

export type PoltergeistDataParts = { [K in keyof typeof dataSchemas]: z.infer<(typeof dataSchemas)[K]> };
export type PoltergeistUIMessage = UIMessage<never, PoltergeistDataParts>;
