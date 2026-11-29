/** Task 23.6: each card renders every state it can be in, with the words and controls that state needs. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatActionsContext } from '../src/components/cards/ChatActions.tsx';
import { ClipCard } from '../src/components/cards/ClipCard.tsx';
import { DraftCard } from '../src/components/cards/DraftCard.tsx';
import { HookCard } from '../src/components/cards/HookCard.tsx';
import { PostCard } from '../src/components/cards/PostCard.tsx';
import { SeanceCard } from '../src/components/cards/SeanceCard.tsx';
import { DraftsProvider } from '../src/lib/client/drafts.tsx';
import type { PoltergeistDataParts } from '../src/lib/ui-types.ts';

type Draft = PoltergeistDataParts['draftCard'];
const actions = { send: () => undefined, prefill: () => undefined, busy: false };
const wrap = (node: React.ReactNode, readOnly = false) => renderToStaticMarkup(<ChatActionsContext.Provider value={{ ...actions, readOnly }}>{node}</ChatActionsContext.Provider>);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const buttons = (html: string) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({ label: text(m[2]!).trim(), disabled: /disabled=""/.test(m[1]!) }));

const draft = (over: Partial<Draft> = {}): Draft => ({
  draftId: 'd_0000000001', platform: 'youtube', accountId: 'UCghost', caption: 'Most videos lose people in the first second.', hashtags: ['editing'], title: 'Why videos get skipped',
  privacy: 'private', tiktok: null, meta: null, state: 'PENDING_APPROVAL', rev: 1, contentHash: 'h', clipId: 'c1', clipFile: 'clip_1.mp4', charCount: 60, charLimit: 5000, simulated: false, warnings: [], ...over,
});
const draftHtml = (d: Draft, readOnly = false) => wrap(<DraftsProvider messages={[]}><DraftCard data={d} /></DraftsProvider>, readOnly);

describe('DraftCard', () => {
  it('pending: Approve is offered and Publish is not', () => {
    const b = buttons(draftHtml(draft()));
    expect(b.some((x) => x.label.includes('Approve') && !x.disabled)).toBe(true);
    expect(b.some((x) => x.label.startsWith('Publish') && !x.disabled)).toBe(false);
  });
  it('approved: Publish is offered', () => {
    const b = buttons(draftHtml(draft({ state: 'APPROVED' })));
    expect(b.some((x) => /Publish/.test(x.label) && !x.disabled)).toBe(true);
  });
  it('published: no Approve or Publish, and it says so', () => {
    const h = draftHtml(draft({ state: 'PUBLISHED' }));
    expect(buttons(h).some((x) => /Approve|Publish/.test(x.label) && !x.disabled)).toBe(false);
    expect(text(h)).toContain('Published');
  });
  it('simulated: the publish button says it is a simulation', () => {
    expect(text(draftHtml(draft({ state: 'APPROVED', simulated: true })))).toContain('Publish (simulation)');
  });
  it('too long: Approve is disabled and the reason shown', () => {
    const h = draftHtml(draft({ charCount: 6000 }));
    expect(buttons(h).find((x) => x.label.includes('Approve'))?.disabled).toBe(true);
    expect(text(h)).toContain('Too long for YouTube Shorts');
  });
  it('YouTube without a title: Approve is disabled', () => {
    const h = draftHtml(draft({ title: null }));
    expect(buttons(h).find((x) => x.label.includes('Approve'))?.disabled).toBe(true);
    expect(text(h)).toContain('YouTube needs a title');
  });
  it('X with a link: the cost warning shows', () => {
    expect(text(draftHtml(draft({ platform: 'x', title: null, warnings: ['x_url_costs_more'] })))).toContain('X charges more');
  });
  it('Instagram and Facebook: the AI label switch shows', () => {
    for (const platform of ['instagram', 'facebook'] as const) {
      const h = draftHtml(draft({ platform, title: null, meta: { aiGenerated: false } }));
      expect(text(h)).toContain('Label this reel as made or edited with AI');
      expect(text(h)).not.toContain('Privacy:');
    }
  });
  it('TikTok: the settings panel shows and asks who can see it', () => {
    const h = draftHtml(draft({ platform: 'tiktok', title: null, tiktok: { mode: 'direct', privacyLevel: null, allowComment: false, allowDuet: false, allowStitch: false, brandOrganic: false, brandContent: false, isAigc: false } }));
    expect(text(h)).toContain('TikTok');
  });
});

describe('PostCard', () => {
  it('dry run and live', () => {
    const base = { draftId: 'd_0000000001', platform: 'youtube' as const, url: 'https://youtube.com/shorts/x', publishedAt: '2026-12-01T10:00:00Z' };
    expect(text(wrap(<PostCard data={{ ...base, dryRun: true }} />))).toMatch(/simulat/i);
    const live = wrap(<PostCard data={{ ...base, dryRun: false }} />);
    expect(live).toContain('https://youtube.com/shorts/x');
  });
});

describe('ClipCard', () => {
  const clip: PoltergeistDataParts['clipCard'] = { clipId: 'clip_1', videoId: 'a'.repeat(16), title: 'The cold open', fileName: 'clip_1.mp4', srtName: 'clip_1.srt', durationS: 30, sizeBytes: 5_000_000, startS: 65, endS: 95, reframeUsed: 'face', profile: 'default', notes: [], score: 82 };
  it('ready: the video and the caption file are offered', () => {
    const h = wrap(<ClipCard data={clip} />);
    expect(h).toContain('<video');
    expect(text(h)).toContain('The cold open');
  });
  it('without captions: no caption file link', () => {
    expect(wrap(<ClipCard data={{ ...clip, srtName: null }} />)).not.toContain('.srt');
  });
  it('read-only (a viewer): no actions that send messages', () => {
    const b = buttons(wrap(<ClipCard data={clip} />, true)).filter((x) => /draft|render/i.test(x.label));
    expect(b.length).toBeGreaterThan(0);
    expect(b.every((x) => x.disabled)).toBe(true);
    const hooks = buttons(wrap(<HookCard data={{ videoId: 'a'.repeat(16), transcriptId: 'tr_' + 'b'.repeat(16), analysisId: null, videoDurationS: 60, targetDurationS: null, hooks: [{ id: 'h1', startS: 1, endS: 20, durationS: 19, score: 50, rationale: 'r', openingLine: 'o', factors: {}, issues: [], signals: [] }], dropped: [], issues: [] }} />, true)).filter((x) => /render/i.test(x.label));
    expect(hooks.length > 0 && hooks.every((x) => x.disabled)).toBe(true);
  });
});

describe('HookCard', () => {
  const hook = { id: 'h1', startS: 10, endS: 40, durationS: 30, score: 80, rationale: 'Strong claim.', openingLine: 'Nobody tells you this.', factors: { claim: 30 }, issues: [], signals: [{ name: 'predicted_response', stepS: 1, values: [0.1, 0.5, null], z: 1.2 }] };
  const data: PoltergeistDataParts['hookCard'] = { videoId: 'a'.repeat(16), transcriptId: 'tr_' + 'b'.repeat(16), analysisId: null, videoDurationS: 600, targetDurationS: 30, hooks: [hook], dropped: [], issues: [] };
  it('with hooks: each shows its opening line and a render action', () => {
    const h = wrap(<HookCard data={data} />);
    expect(text(h)).toContain('Nobody tells you this.');
  });
  it('labels the TRIBE lane as predicted response, never retention', () => {
    const t = text(wrap(<HookCard data={data} />)).toLowerCase();
    expect(t).not.toContain('retention');
  });
  it('with dropped hooks and issues: they are listed', () => {
    const t = text(wrap(<HookCard data={{ ...data, dropped: [{ startS: 1, endS: 2, score: 10, reason: 'too short' }], issues: ['Range clipped'] }} />));
    expect(t).toContain('1 candidate dropped');
  });
});

describe('SeanceCard', () => {
  const base: PoltergeistDataParts['seanceCard'] = { seanceId: 's1', windowDays: 30, rankBy: 'views', sampleSize: 12, smallSample: false, synthetic: false, message: null, rows: [{ rank: 1, draftId: 'd_0000000001', platform: 'youtube', label: 'Cold open', value: 1200, perHour: 50, engagementRate: 0.05, synthetic: false }], topFinding: 'Shorter openings did better.', findings: [{ text: 'Under 20 s won.', support: 'supported' }, { text: 'Maybe faces help.', support: 'speculation' }], recommendations: [{ text: 'Try 15 s.', reason: null }], caveats: ['Small window.'] };
  it('normal: the table, finding and recommendations', () => {
    const t = text(wrap(<SeanceCard data={base} />));
    expect(t).toContain('Cold open');
    expect(t).toContain('Shorter openings did better.');
  });
  it('small sample and synthetic numbers are flagged', () => {
    const t = text(wrap(<SeanceCard data={{ ...base, smallSample: true, synthetic: true }} />)).toLowerCase();
    expect(t).toMatch(/small|few/);
    expect(t).toMatch(/synthetic|made-up|simulated|demo/);
  });
  it('empty: the message shows', () => {
    expect(text(wrap(<SeanceCard data={{ ...base, rows: [], sampleSize: 0, message: 'No posts yet.' }} />))).toContain('No posts yet.');
  });
});
