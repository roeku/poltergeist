import { cn } from '@/lib/utils';

export const PLATFORM_NAME = { x: 'X', youtube: 'YouTube Shorts', tiktok: 'TikTok' } as const;
export type PlatformId = keyof typeof PLATFORM_NAME;

/** Platform marks, drawn simply. Used to say where a draft goes, not as endorsement. */
export function PlatformMark({ platform, className }: { platform: PlatformId; className?: string }) {
  if (platform === 'x') {
    return (
      <svg viewBox="0 0 24 24" className={cn('size-4', className)} aria-hidden="true" fill="currentColor">
        <path d="M17.8 3h3.1l-6.8 7.7 8 10.3h-6.3l-4.9-6.4L5.3 21H2.2l7.3-8.3L1.8 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z" />
      </svg>
    );
  }
  if (platform === 'tiktok') {
    return (
      <svg viewBox="0 0 24 24" className={cn('size-4', className)} aria-hidden="true" fill="currentColor">
        <path d="M16.6 2h-3.4v13.4a2.9 2.9 0 1 1-2.1-2.8V9.1a6.4 6.4 0 1 0 5.5 6.3V8.6a8 8 0 0 0 4.6 1.5V6.7a4.7 4.7 0 0 1-4.6-4.7Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={cn('size-4', className)} aria-hidden="true">
      <rect x="1.5" y="5" width="21" height="14" rx="4" fill="currentColor" />
      <path d="m10 9 5.2 3L10 15V9Z" fill="var(--background)" />
    </svg>
  );
}
