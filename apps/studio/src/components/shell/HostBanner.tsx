'use client';
import { ServerOff } from 'lucide-react';
import Link from 'next/link';
import { hostOffline } from '@/lib/client/host-status';
import { useStatus } from './useStatus';

/** Shown on every page while the server host (the M1) does not answer. Chats and drafts still open; uploads, renders and posting wait. */
export function HostBanner() {
  const status = useStatus(20_000);
  if (!hostOffline(status)) return null;
  return (
    <div role="alert" className="flex items-start gap-2.5 border-b border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
      <ServerOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        <strong className="font-medium">The server host is offline.</strong> Uploads, transcripts, renders and publishing will not work until it is back. Your chats and drafts are safe.{' '}
        <Link href="/diagnostics" className="underline underline-offset-4">See Diagnostics</Link>
      </p>
    </div>
  );
}
