/** Speaks narration text with the channel's ElevenLabs voice, for an illustrated story video (design 14.17). A plain
 * tool, not a job: the model needs the word times back in this turn, to write the scene's GSAP timeline against them. */
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { generateNarration } from '../lib/narration.ts';
import { currentChannel, currentUser, currentWorkspace } from '../lib/user.ts';

export default defineTool({
  description:
    'Speak narration text aloud with this séance\'s channel voice (ElevenLabs) and get back the audio and one start time per spoken word, for render_story_scene. ' +
    'Call estimate_story_cost with this same text first and tell the person the rough cost before calling this: it spends real ElevenLabs credits and, through render_story_scene, your own model usage. ' +
    'The channel must have a voice picked in its brand kit, and the person must have an ElevenLabs API key saved in settings; either missing is reported back as an error you should relay, not retry blindly. ' +
    'Write the narration as plain sentences meant to be heard, not shown: write render_story_scene\'s on-screen scene after seeing the word times this returns, not before.',
  inputSchema: z.object({ text: z.string().min(1).max(5000) }).strict(),
  label: { start: () => 'Speaking the narration', complete: () => 'Narration ready' },
  async execute(input, ctx) {
    const scope = { workspace: currentWorkspace(ctx), user: currentUser(ctx) };
    const r = await generateNarration(scope, input.text, currentChannel(ctx));
    if (!r.ok) return { type: 'error', error: r.error };
    return { type: 'story_narration', audio_id: r.narration.audio_id, duration_s: r.narration.duration_s, words: r.narration.words };
  },
});
