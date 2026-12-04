/** ElevenLabsService (design 14.17): the key is encrypted like the LLM key, never shown back, and never leaves this
 * service except through resolveKey, which only the agent's narration step calls. */
import { describe, expect, it } from 'vitest';
import { ElevenLabsService } from '../src/lib/agent/elevenlabs-settings.ts';
import { memStore } from './helpers.ts';

describe('ElevenLabsService', () => {
  it('reports not configured before anything is saved', async () => {
    const svc = new ElevenLabsService(memStore().store);
    expect(await svc.view()).toEqual({ configured: false, keyLast4: null });
  });

  it('saves a key, encrypted, and the public view never carries the plain key', async () => {
    const { store, db } = memStore();
    const svc = new ElevenLabsService(store);
    const view = await svc.save('sk_elevenlabs_supersecret_1234');
    expect(view).toEqual({ configured: true, keyLast4: '1234' });
    const row = db.prepare('SELECT value_enc FROM settings').get() as { value_enc: Buffer };
    expect(row.value_enc.toString('latin1')).not.toContain('supersecret');
  });

  it('trims the pasted key before saving', async () => {
    const svc = new ElevenLabsService(memStore().store);
    const view = await svc.save('  sk_padded_key_5678  ');
    expect(view.keyLast4).toBe('5678');
  });

  it('refuses an empty or whitespace-only key', async () => {
    const svc = new ElevenLabsService(memStore().store);
    await expect(svc.save('')).rejects.toThrow();
    await expect(svc.save('   ')).rejects.toThrow();
  });

  it('resolveKey returns the saved key for the agent step, and null before anything is saved', async () => {
    const svc = new ElevenLabsService(memStore().store);
    expect(await svc.resolveKey()).toBeNull();
    await svc.save('sk_real_key_9999');
    expect(await svc.resolveKey()).toBe('sk_real_key_9999');
  });

  it('clear removes the key, and the view goes back to not configured', async () => {
    const svc = new ElevenLabsService(memStore().store);
    await svc.save('sk_to_be_removed_0000');
    expect((await svc.view()).configured).toBe(true);
    await svc.clear();
    expect(await svc.view()).toEqual({ configured: false, keyLast4: null });
    expect(await svc.resolveKey()).toBeNull();
  });

  it('saving again replaces the earlier key rather than keeping both', async () => {
    const svc = new ElevenLabsService(memStore().store);
    await svc.save('sk_first_key_1111');
    await svc.save('sk_second_key_2222');
    expect(await svc.resolveKey()).toBe('sk_second_key_2222');
    expect((await svc.view()).keyLast4).toBe('2222');
  });
});
