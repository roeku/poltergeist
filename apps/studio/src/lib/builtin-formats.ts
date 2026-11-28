/** Formats that ship with Poltergeist. Each workspace gets them the first time its formats are read. */
import type { FormatInput } from './formats-md.ts';

export const BUILTIN_FORMATS: (FormatInput & { slug: string })[] = [
  {
    slug: 'podcast-over-gameplay',
    name: 'Podcast over gameplay',
    aspect: '9:16',
    minLengthS: 20,
    maxLengthS: 60,
    captions: true,
    template: 'split_screen',
    instructions: `# Podcast over gameplay

A vertical 1080x1920 video with a podcast on the top half and gameplay on the bottom half. The podcast is what people hear. The gameplay is a quiet second layer under it.

## What the render does for you
- \`render_clip\` with \`second_video_id\` stacks the two videos: main (podcast) on top, second (gameplay) below. Each half is cropped to fill its area.
- \`split\` is the podcast's share of the height. Default 0.5 (half and half). Use 0.6 when the speaker's face matters, 0.4 when the gameplay is the point.
- The podcast keeps full volume. The gameplay is turned down to 20% (\`second_volume\`, 0 to 2). A silent gameplay file is fine.
- Captions come from the podcast transcript and sit at the seam between the two halves.
- The gameplay is cut to the same length. Leave \`second_start_s\` out and the server picks its most active stretch, or pass a start the user gave.

## Steps
1. Find the two videos. If the user did not say which is which, call \`search_library\` and then ask with \`offer_choices\` (podcast, gameplay). Never guess from a file name alone when two files fit.
2. Transcribe and analyse the PODCAST only, never the gameplay. The moment comes from the podcast's speech.
3. Choose 20 to 60 second moments with a clear first sentence. Load the \`hook-scoring\` skill and call \`propose_hooks\` as usual.
4. Render the ones the user picks with \`render_clip\`: \`video_id\` is the podcast, \`second_video_id\` the gameplay, \`transcript_id\` the podcast's transcript so captions are burned in.
5. Say what you did in one or two sentences: the range, the split, the gameplay start.

## Be honest about limits
- There is no speaker detection or face following in the split layout yet. The podcast half follows the usual reframe setting (\`auto\` follows a face when one is on screen for most of the range, otherwise centre-crops).
- Gameplay is chosen by how much is moving on screen, not by what happens in the game.
- Do not claim the clip will hold viewers. The predicted-response signal is a prediction, not measured retention.
`,
  },
];
