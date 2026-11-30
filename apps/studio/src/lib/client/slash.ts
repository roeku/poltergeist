/**
 * The "/" commands of the message box. Pure logic, so the menu and the composer share it and tests can drive it.
 * A command opens a card in the séance without calling the model; text that starts with "/" but names no command (for
 * this role) is an ordinary message.
 */
import { atLeast, type RoleName } from '../roles.ts';
import type { ShowCardData } from '../show-cards.ts';
export interface SlashCommand {
  name: string;
  /** Shown after the name, for commands that take one. */
  arg?: string;
  summary: string;
  /** The lowest role that sees and may run it. */
  min: RoleName;
}
export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: 'review', summary: 'Drafts waiting for your approval', min: 'viewer' },
  { name: 'schedule', summary: 'What goes out when', min: 'viewer' },
  { name: 'connections', summary: 'Connect YouTube, TikTok, Instagram and Facebook', min: 'viewer' },
  { name: 'channel', summary: 'This séance’s channel: style guide, accounts, brand kit', min: 'viewer' },
  { name: 'channels', summary: 'All channels, and start one', min: 'viewer' },
  { name: 'library', arg: '[query]', summary: 'Uploads, imports and renders', min: 'viewer' },
  { name: 'formats', summary: 'Kinds of video, and which channels use them', min: 'viewer' },
  { name: 'invite', arg: '[email]', summary: 'Invite someone to this workspace', min: 'owner' },
  { name: 'new', summary: 'Start a new séance', min: 'editor' },
  { name: 'help', summary: 'List these commands', min: 'viewer' },
];
export const commandsFor = (role: RoleName): SlashCommand[] => SLASH_COMMANDS.filter((c) => atLeast(role, c.min));
/** The text after a leading "/" while the person is still choosing a command (no space typed yet), else null. */
export function slashQuery(value: string): string | null {
  return /^\/[^\s/]*$/.test(value) ? value.slice(1).toLowerCase() : null;
}
/** Commands whose name starts with the query first, then those that mention it. An empty query lists everything. */
export function filterCommands(query: string, role: RoleName): SlashCommand[] {
  const q = query.trim().toLowerCase();
  const all = commandsFor(role);
  if (!q) return all;
  const starts = all.filter((c) => c.name.startsWith(q));
  const rest = all.filter((c) => !c.name.startsWith(q) && (c.name.includes(q) || c.summary.toLowerCase().includes(q)));
  return [...starts, ...rest];
}
export type SlashAction = { type: 'card'; card: ShowCardData } | { type: 'new' } | { type: 'send' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** What Enter does with this text. Anything that is not a known, permitted command is sent as it is. */
export function resolveSlash(text: string, role: RoleName): SlashAction {
  const t = text.trim();
  const m = /^\/([a-z]+)(?:[ \t]+([^\n]*))?$/i.exec(t);
  if (!m) return { type: 'send' };
  const name = m[1]!.toLowerCase();
  const arg = (m[2] ?? '').trim();
  if (!commandsFor(role).some((c) => c.name === name)) return { type: 'send' };
  switch (name) {
    case 'review':
      return { type: 'card', card: { kind: 'review' } };
    case 'schedule':
      return { type: 'card', card: { kind: 'schedule' } };
    case 'connections':
      return { type: 'card', card: { kind: 'connections' } };
    case 'channel':
      return { type: 'card', card: { kind: 'channel', channelId: null } };
    case 'channels':
      return { type: 'card', card: { kind: 'channels' } };
    case 'library':
      return { type: 'card', card: { kind: 'library', query: arg.slice(0, 100) || null, tags: [] } };
    case 'formats':
      return { type: 'card', card: { kind: 'formats', channelId: null } };
    case 'invite':
      return { type: 'card', card: { kind: 'invite', email: EMAIL.test(arg) ? arg.slice(0, 254) : null, role: null } };
    case 'help':
      return { type: 'card', card: { kind: 'help' } };
    case 'new':
      return { type: 'new' };
    default:
      return { type: 'send' };
  }
}
/** Arrow keys wrap around; the result is the new active index. */
export function moveActive(index: number, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End', count: number): number {
  if (count <= 0) return 0;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return key === 'ArrowDown' ? (index + 1) % count : (index - 1 + count) % count;
}

export interface MenuKeyResult {
  handled: boolean;
  active: number;
  /** Esc: close the menu and leave the text as typed. */
  dismiss?: boolean;
  /** Enter runs the command (or fills it in when it takes an argument); Tab only fills it in. */
  pick?: 'run' | 'fill';
}
/** What a key does while the menu is open and has commands. Anything not handled goes on to the message box as usual. */
export function menuKey(key: string, m: { count: number; active: number; shift?: boolean }): MenuKeyResult {
  switch (key) {
    case 'ArrowDown':
    case 'ArrowUp':
    case 'Home':
    case 'End':
      return { handled: true, active: moveActive(m.active, key, m.count) };
    case 'Escape':
      return { handled: true, active: m.active, dismiss: true };
    case 'Enter':
      return m.shift ? { handled: false, active: m.active } : { handled: true, active: m.active, pick: 'run' };
    case 'Tab':
      return { handled: true, active: m.active, pick: 'fill' };
    default:
      return { handled: false, active: m.active };
  }
}
