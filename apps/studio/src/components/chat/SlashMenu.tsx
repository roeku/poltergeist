'use client';
import { cn } from '@/lib/utils';
import type { SlashCommand } from '@/lib/client/slash';
export const MENU_ID = 'slash-menu';
export const optionId = (name: string) => `slash-option-${name}`;
/**
 * The "/" command list: a listbox whose options the textarea points at with aria-activedescendant, so a screen reader hears the
 * active command while focus stays in the message box. Picking never sends anything to the model.
 */
export function SlashMenu({ commands, active, onPick, onHover }: { commands: SlashCommand[]; active: number; onPick: (c: SlashCommand) => void; onHover: (i: number) => void }) {
  if (commands.length === 0) {
    return (
      <div className="surface absolute bottom-full left-0 z-20 mb-2 w-full max-w-md rounded-xl border px-3 py-2.5 text-sm text-muted-foreground shadow-lg" role="status">
        No command matches. Press Enter to send it as a message.
      </div>
    );
  }
  return (
    <ul id={MENU_ID} role="listbox" aria-label="Commands" className="surface absolute bottom-full left-0 z-20 mb-2 max-h-72 w-full max-w-md overflow-y-auto rounded-xl border p-1 shadow-lg">
      {commands.map((c, i) => (
        <li
          key={c.name}
          id={optionId(c.name)}
          role="option"
          aria-selected={i === active}
          // The textarea keeps focus: pressing an option must not move it.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(c)}
          onMouseMove={() => i !== active && onHover(i)}
          className={cn('flex cursor-pointer flex-wrap items-baseline gap-x-2 rounded-lg px-2.5 py-1.5 text-sm', i === active ? 'bg-accent text-accent-foreground' : 'text-foreground/90')}
        >
          <span className="font-mono text-xs">/{c.name}{c.arg ? ` ${c.arg}` : ''}</span>
          <span className="text-xs text-muted-foreground">{c.summary}</span>
        </li>
      ))}
    </ul>
  );
}
