import { ExternalLink, PartyPopper } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PoltergeistDataParts } from '@/lib/ui-types';
import { CardFrame, Chip, cardAnchor } from './frame';
import { PLATFORM_NAME } from './platform';

export function PostCard({ data }: { data: PoltergeistDataParts['postCard'] }) {
  const safe = !data.dryRun && /^https:\/\//.test(data.url); // a simulated post has no real page to open
  const name = PLATFORM_NAME[data.platform];
  return (
    <CardFrame
      label="Published post"
      anchor={cardAnchor('post', data.draftId)}
      icon={<PartyPopper className="size-4.5" />}
      title={data.dryRun ? `Simulated ${name} post` : `Live on ${name}`}
      subtitle={`${new Date(data.publishedAt).toLocaleString()}${data.dryRun ? '. Nothing was sent to the platform.' : ''}`}
      badges={data.dryRun ? <Chip tone="candle">simulation</Chip> : <Chip tone="ecto">live</Chip>}
      footer={
        safe ? (
          <Button variant="outline" size="sm" render={<a href={data.url} target="_blank" rel="noreferrer noopener" />} nativeButton={false} className="gap-1.5">
            <ExternalLink /> Open post
          </Button>
        ) : undefined
      }
    >
      {!data.dryRun && <p className="truncate font-mono text-xs text-muted-foreground">{data.url}</p>}
    </CardFrame>
  );
}
