/** Transcription as a background task (design 14.6). Same options as the media server's transcribe_video. */
import { defineWorkflowTool } from 'eve/tools';
import { z } from 'zod';
import { runMediaJob } from '../lib/job-workflow.ts';

export default defineWorkflowTool({
  description:
    "Transcribe a video's speech with word-level timestamps. Runs in the background: you get a receipt now and the result (transcript_id, language, word count, a short preview) in a later message. Cached by file content, model and options, so a repeat is quick.",
  inputSchema: z.object({
    video_id: z.string().regex(/^[0-9a-f]{16}$/),
    model_size: z.enum(['tiny', 'base', 'small', 'medium', 'large-v3']).default('base'),
    language: z.string().regex(/^[a-z]{2,3}$/).optional().describe("ISO code such as 'en'. Omit to auto-detect."),
    vad: z.boolean().default(true),
  }),
  label: { start: () => 'Transcribing', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Transcribing', complete: () => 'Transcribed' },
  task: runMediaJob,
});
