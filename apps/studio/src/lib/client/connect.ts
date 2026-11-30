'use client';
import { api } from './api';
/**
 * Starts a platform sign-in and leaves for the platform. Passing the séance's id makes the Studio bring the person back to it
 * (the connect route remembers it in a short cookie); without one they come back to the connections card.
 */
export async function beginConnect(platform: 'youtube' | 'tiktok' | 'facebook', chatId?: string): Promise<never> {
  const r = await api<{ authorizeUrl: string }>(`/api/connections/${platform}/connect`, { method: 'POST', json: chatId ? { chatId } : {} });
  window.location.assign(r.authorizeUrl);
  return new Promise<never>(() => undefined); // keep the spinner while the browser leaves
}
