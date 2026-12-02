/**
 * Renders an illustrated story scene the agent wrote itself, as a background task (design 14.6, 14.17 rewritten). The
 * agent writes the composition — SVG, canvas, Three.js, GSAP — a deliberate, scoped exception to "the agent never
 * writes free composition HTML": the render worker already runs HyperFrames sandboxed (no page network, a disposable
 * per-job folder, no tokens in its environment) regardless of who authored the composition, and `hyperframes
 * lint`/`check` already rejects a non-deterministic or malformed one before anything renders.
 */
import { defineWorkflowTool } from 'eve/tools';
import * as z from 'zod/v4';
import { MAX_SCENE_HTML_CHARS, MAX_SCENE_SCRIPT_CHARS, storySceneInputSchema } from '@poltergeist/clip-spec/story-scene';
import { runMediaJob } from '../lib/job-workflow.ts';

export default defineWorkflowTool({
  description:
    'Render an illustrated 9:16 story video (1080x1920) from a scene you write yourself, with narrate_story_scene\'s narration as its sound. First call narrate_story_scene with the narration text; you need the word times it returns before writing this scene, so the visuals land on the right word. ' +
    'bodyHtml is what goes inside the composition root: SVG, canvas, a Three.js mount point, plain divs with CSS — draw the scene in code, not a description of one. script is your own JavaScript that builds a single paused GSAP timeline at window.__timelines[\'story\'] (gsap is already loaded); read window.__storyWords (one {word, startS} per spoken word, in order) to time the visuals to the voice. ' +
    'No <script> tags inside bodyHtml, no network calls, no iframe: the render runs fully offline and only ever produces a video file. audio_id and words are exactly what narrate_story_scene returned. Runs in the background: you get a receipt now and the video, on a card, in a later message.',
  inputSchema: z
    .object({
      scene: storySceneInputSchema.extend({ bodyHtml: z.string().min(1).max(MAX_SCENE_HTML_CHARS), script: z.string().min(1).max(MAX_SCENE_SCRIPT_CHARS) }),
      audio_id: z.string().regex(/^audio_[0-9a-f]{16}$/).describe("narrate_story_scene's audio_id"),
      words: z.array(z.object({ word: z.string(), start_s: z.number() })).max(2000).describe("narrate_story_scene's words, unchanged"),
      quality: z.enum(['draft', 'standard']).default('standard'),
    })
    .strict(),
  label: { start: () => 'Drawing the scene', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Drawing the scene', complete: () => 'Scene drawn' },
  task: runMediaJob,
});
