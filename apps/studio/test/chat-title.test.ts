import { describe, expect, it } from 'vitest';
import { chatTitle } from '../src/lib/store/pg-chats.ts';
describe('chatTitle', () => {
  it('keeps upload locations out of the title', () => {
    expect(chatTitle('I uploaded a video (talk.mp4). It is on the media server at: /srv/data/users/local/uploads/talk-1a2b3c.mp4\n\nFind 3 hooks')).toBe('Uploaded talk.mp4. Find 3 hooks');
    expect(chatTitle('I uploaded a video (talk.mp4). Upload URL: https://x.private.blob.vercel-storage.com/uploads/u/talk.mp4')).toBe('Uploaded talk.mp4.');
  });
  it('collapses whitespace, caps the length, and has a fallback', () => {
    expect(chatTitle('  a\n\nb  ')).toBe('a b');
    expect(chatTitle('x'.repeat(200))).toHaveLength(80);
    expect(chatTitle('   ')).toBe('New séance');
  });
});
