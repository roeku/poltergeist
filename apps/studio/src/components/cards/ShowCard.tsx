'use client';
import { Cable, CalendarClock, Inbox, LayoutTemplate, Library, LifeBuoy, Tv, UserPlus } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCurrentChannel } from '@/lib/client/chat-channel';
import { useRole } from '@/lib/client/role';
import { commandsFor } from '@/lib/client/slash';
import type { ShowCardData } from '@/lib/show-cards';
import { ChannelsView } from '../channels/ChannelsView';
import { ConnectionsPanel } from '../connections/ConnectionsPanel';
import { ConnectResult } from '../connections/ConnectResult';
import { FormatsView } from '../formats/FormatsView';
import { LibraryView } from '../library/LibraryView';
import { ReviewView } from '../review/ReviewView';
import { InviteCard } from '../workspace/InviteCard';
import { ScheduleView } from '../schedule/ScheduleView';
import { CardFrame } from './frame';
/** The séance's channel (or the named one). An unsorted séance gets the list, so the person can pick a channel. */
function ChannelCard({ channelId }: { channelId: string | null }) {
  const current = useCurrentChannel();
  const id = channelId ?? current;
  return id ? <ChannelsView only={id} /> : (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">This séance is unsorted: it has no channel, so no channel style guide applies. Pick one below.</p>
      <ChannelsView />
    </div>
  );
}
function Help() {
  const role = useRole();
  return (
    <ul className="space-y-1.5 text-sm" aria-label="Commands">
      {commandsFor(role ?? 'viewer').map((c) => (
        <li key={c.name} className="flex flex-wrap items-baseline gap-x-2">
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">/{c.name}{c.arg ? ` ${c.arg}` : ''}</code>
          <span className="text-muted-foreground">{c.summary}</span>
        </li>
      ))}
    </ul>
  );
}
interface Shape {
  label: string;
  title: string;
  subtitle?: string;
  icon: ReactNode;
  body: ReactNode;
}
function shape(d: ShowCardData): Shape | null {
  switch (d.kind) {
    case 'review':
      return { label: 'Review queue', title: 'Waiting for approval', subtitle: 'Oldest first, across channels. Each draft is approved on its own card; nothing is approved in bulk.', icon: <Inbox className="size-4" />, body: <ReviewView /> };
    case 'schedule':
      return { label: 'Schedule', title: 'What goes out when', subtitle: 'Per account, with the last 7 days. Change a time or cancel a post that has not started. A draft edited after it was scheduled is never posted.', icon: <CalendarClock className="size-4" />, body: <ScheduleView /> };
    case 'connections':
      return { label: 'Connections', title: 'Where the posts go', subtitle: 'YouTube, TikTok, Instagram and Facebook. Until an account is connected, posts are simulated and the rest of the studio works the same.', icon: <Cable className="size-4" />, body: <ConnectionsPanel /> };
    case 'connected':
      return { label: d.outcome === 'connected' ? 'Connected' : 'Sign-in failed', title: d.outcome === 'connected' ? 'Connected' : 'The sign-in did not finish', icon: <Cable className="size-4" />, body: <ConnectResult platform={d.platform} outcome={d.outcome} reason={d.reason} /> };
    case 'channel':
      return { label: 'Channel', title: 'Channel', subtitle: 'Style guide, banned words, shapes, accounts and brand kit. The agent follows the style guide when it writes; owners edit it here.', icon: <Tv className="size-4" />, body: <ChannelCard channelId={d.channelId} /> };
    case 'channels':
      return { label: 'Channels', title: 'Channels', subtitle: 'Each channel is a brand or purpose with its own style, accounts and kinds of video.', icon: <Tv className="size-4" />, body: <ChannelsView /> };
    case 'library':
      return { label: 'Library', title: 'Library', subtitle: 'Everything uploaded, imported or rendered in this workspace. “Use this” tells the agent which one you mean.', icon: <Library className="size-4" />, body: <LibraryView key={`${d.query}|${d.tags.join(',')}`} initialQuery={d.query ?? ''} initialTags={d.tags} /> };
    case 'formats':
      return { label: 'Formats', title: 'Formats', subtitle: 'A format is a kind of video you make again and again. Owners switch formats on for the channels that use them.', icon: <LayoutTemplate className="size-4" />, body: <FormatsView channelId={d.channelId} /> };
    case 'invite':
      return { label: 'Invite someone', title: 'Invite someone', subtitle: 'Filled in for you. Nothing is sent until you press Send invite.', icon: <UserPlus className="size-4" />, body: <InviteCard key={`${d.email}|${d.role}`} email={d.email} role={d.role} /> };
    case 'help':
      return { label: 'Commands', title: 'Commands', subtitle: 'Type / in the message box. These open cards without asking the model.', icon: <LifeBuoy className="size-4" />, body: <Help /> };
    default:
      return null;
  }
}
/** The card that stands in for a page: the agent's show tools, the "/" commands and the old page addresses all open it. */
export function ShowCard({ data }: { data: ShowCardData }) {
  const s = shape(data);
  if (!s) return null;
  return (
    <CardFrame label={s.label} title={s.title} subtitle={s.subtitle} icon={s.icon} anchor={`card-show-${data.kind}`}>
      {s.body}
    </CardFrame>
  );
}
