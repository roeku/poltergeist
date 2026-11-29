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
  {
    slug: 'podcast-speaker-follow',
    name: 'Podcast, follow the speaker',
    aspect: '9:16',
    minLengthS: 20,
    maxLengthS: 60,
    captions: true,
    template: null,
    instructions: `# Podcast, follow the speaker
A vertical 1080x1920 clip cut from a podcast or interview recorded with two or more people in one wide shot. The crop follows whoever is talking and cuts to the next person when the speaker changes.
## What the render does for you
- \`render_clip\` with \`reframe: "speaker"\` and the podcast's \`transcript_id\` finds the faces in the video, measures how much each mouth moves, and matches that to the transcript's speech. While someone talks, the face with the clearest mouth movement is the speaker. The crop holds on them and cuts to the next speaker after about half a second of clear movement.
- If it cannot tell (one face, no speech in the range, two mouths moving at once, the faces hidden), it says why in the clip's notes and uses the usual reframe.
## Steps
1. Ingest the video, transcribe it and call \`analyze_signals\` as usual. Pick moments from the speech.
2. Render with \`reframe: "speaker"\`, \`transcript_id\` set and captions on.
3. Read \`reframe_used\` and the notes in the result. If it says "speaker", tell the user how many speakers it followed. If it fell back, say why in one sentence and offer reframe "blur" for a wide shot with the whole table in it.
## Be honest about limits
- It follows mouth movement matched to speech. It does not recognise voices or people. A person who laughs, chews or talks over someone can pull the crop to the wrong face. Tell the user to watch the clip.
- It needs the faces to be visible and fairly large in the wide shot. Side-on or tiny faces are missed.
- Do not claim the clip will hold viewers. The predicted-response signal is a prediction, not measured retention.
`,
  },
  {
    slug: 'gameplay-highlights',
    name: 'Gameplay highlights',
    aspect: '9:16',
    minLengthS: 10,
    maxLengthS: 45,
    captions: false,
    template: null,
    instructions: `# Gameplay highlights
Short vertical clips cut from gameplay or other footage with little or no speech, picked by how loud and busy the moments are.
## Steps
1. Ingest the video. Do not transcribe it unless the user says there is commentary worth captioning.
2. Call \`find_highlights\` with the video_id. Defaults are 8 windows of 20 seconds. Pass \`top_n\` and \`window_s\` when the user asked for something else.
3. Show the picks in one short list: time range, score and the reasons the tool gave. Use \`offer_choices\` to let the user pick which to render.
4. Render each with \`render_clip\`, \`captions: false\` and no transcript_id. Use reframe "blur" for wide gameplay unless the user wants a centre crop.
## Be honest about limits
- The windows are ranked by loudness peaks against their surroundings, how much the picture moves and scene changes. That finds the loud and busy parts. It does not know what happens in the game, so a loud menu or a cutscene can rank high. Say so and ask the user to look at the picks.
- A video without sound is ranked on movement and scene changes only. The result says so.
- Do not claim a highlight will perform. The scores rank moments inside this video only.
`,
  },
  {
    slug: 'lofi-longform',
    name: 'Lo-fi long-form',
    aspect: '16:9',
    minLengthS: 600,
    maxLengthS: 21600,
    captions: false,
    template: null,
    instructions: `# Lo-fi long-form
A long 16:9 video (1920x1080): several audio tracks played in order over one looping picture, with the tracklist as chapters in the YouTube description.
## What the render does for you
- \`render_lofi\` joins the tracks in the order you give, over a still image or a short video clip that loops for the whole length. 1 to 60 tracks, up to 6 hours, 1920x1080.
- Timestamps come from the tracks' own lengths (minus the crossfade, 0 to 6 seconds), so they match the audio. It returns \`tracklist\`: lines like "00:00 Title", ready for the description.
- In a channel with a brand kit the logo is added. Intro, outro and captions do not apply to this format.
## Steps
1. The tracks and the picture must be in the library. Uploads and the imports folder both take audio files (mp3, wav, m4a, flac, ogg, aac) and images (png, jpg, webp). Use \`search_library\` for what is there. If the order or the picture is not clear, ask with \`offer_choices\`.
2. Call \`render_lofi\` with \`track_video_ids\` in play order and \`visual_video_id\`. Pass \`titles\` when the file names are not good titles.
3. When it finishes, call \`check_caption\`, then \`social__create_draft\` for platform "youtube" with a title and the returned \`tracklist\` pasted into the caption (the description) exactly as returned, then a short sentence about the music. The tool result's notes say if YouTube will not make chapters (fewer than three tracks, or two tracks closer than 10 seconds).
4. Say that approval is the user's click on the draft card.
## Be honest about limits
- It makes the video from the tracks the user gave. Use only music the user has the right to upload. Say so if the user is unsure.
- A still picture is encoded at 5 frames per second, which is normal for this kind of video and keeps long videos quick to make.
- Rendering a long video takes time: progress shows in the card. Do not promise a finish time.
- Do not claim the video will perform. There is no predicted-response signal for audio-only material.
`,
  },
];
