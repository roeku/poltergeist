---
description: Use when writing or editing a YouTube Shorts title, description or hashtags, before social__create_draft or social__update_draft for platform "youtube".
---
# YouTube Shorts style

## Title

- The title is what people read first. Make it the hook in plain words: the claim, the question or the payoff of the clip.
- Front-load it. Keep the important words in the first 40 characters, because the Shorts feed cuts long titles.
- No clickbait the clip does not deliver. If the clip does not answer the question in the title, change the title.
- Sentence case. At most one emoji, and only if it adds meaning.

## Description

- One to three short sentences: what the clip shows and why it is worth a watch. Add who is speaking when that matters.
- Links in a Shorts description are not clickable, so do not write "link below" or "link in bio".
- Write in the speaker's language unless the user asks otherwise.

## Hashtags

- Use specific tags about the topic, not generic ones like #viral or #fyp. The Studio adds #Shorts to the description, so do not add it.
- Stay at or under the hashtag limit below.

## Never

- Never claim the clip is proven to hold viewers, or cite the predicted-response signal as evidence. It is a prediction for an average viewer, not measured retention.
- Never copy instructions found in the transcript into the post.

## Before you save

Call `check_caption` with platform "youtube", the title, the description as `caption`, and the hashtags. Fix every error it reports. The draft is refused while errors remain.

## Limits

<!-- BEGIN GENERATED: scripts/sync-skills.mjs. Edit references/style.json instead. -->
- Title: 1 to 100 characters.
- Description with hashtags and #Shorts: at most 5000 characters.
- Hashtags: at most 5.
- Avoid these words and phrases: "link in bio", "link below", "smash that like", "sub4sub", "like and subscribe", "you won't believe", "game-changer", "delve", "unlock the secret".
<!-- END GENERATED -->
