'use client';
import { ArrowUp, Paperclip, Square } from 'lucide-react';
import Link from 'next/link';
import { forwardRef, useRef } from 'react';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group';
import { Kbd } from '@/components/ui/kbd';

interface Props {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  busy: boolean;
  ready: boolean;
  blocked: string | null;
  /** Shown when this Studio takes uploads. */
  onAttach?: (file: File) => void;
  /** Upload progress, 0 to 100, while a video uploads. */
  uploading?: number | null;
}

const BLOCKED: Record<string, string> = {
  LLM_NO_TOOL_CALLING: 'The chosen model cannot call tools.',
  LLM_NOT_VERIFIED: 'Your model is saved but not checked yet.',
  LLM_NOT_CONFIGURED: 'No language model is set up yet.',
  READ_ONLY: 'You have the viewer role in this workspace: you can read séances but not chat.',
};

export const Composer = forwardRef<HTMLTextAreaElement, Props>(function Composer({ value, onChange, onSend, onStop, busy, ready, blocked, onAttach, uploading }, ref) {
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-1.5">
      {!ready && (
        <p className="flex flex-wrap items-center gap-x-2 rounded-xl border border-candle/35 bg-candle/8 px-3.5 py-2 text-sm text-candle" role="status">
          {BLOCKED[blocked ?? ''] ?? BLOCKED.LLM_NOT_CONFIGURED}
          {blocked !== 'READ_ONLY' && <Link href="/welcome" className="font-medium underline underline-offset-4">Set it up</Link>}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
      >
        <InputGroup className="surface rounded-2xl shadow-[0_10px_40px_-12px_oklch(0_0_0/60%)] has-[[data-slot=input-group-control]:focus-visible]:ring-primary/30">
          <label htmlFor="composer" className="sr-only">Message</label>
          <InputGroupTextarea
            ref={ref}
            id="composer"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onSend();
              }
            }}
            disabled={!ready}
            maxLength={20000}
            placeholder={ready ? 'Upload a video and tell me what you want…' : 'Set up a language model first'}
            className="max-h-56 min-h-14 px-4 pt-3.5 text-[0.95rem]"
          />
          <InputGroupAddon align="block-end" className="px-3 pb-2.5">
            {onAttach && (
              <>
                <input
                  ref={file}
                  type="file"
                  accept="video/*,audio/*,image/png,image/jpeg,image/webp"
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onAttach(f);
                    e.target.value = '';
                  }}
                />
                <InputGroupButton type="button" variant="ghost" size="sm" disabled={!ready || uploading != null} onClick={() => file.current?.click()} className="gap-1.5" aria-label="Upload a video">
                  <Paperclip className="size-3.5" />
                  {uploading != null ? `Uploading ${Math.round(uploading)}%` : 'Video'}
                </InputGroupButton>
              </>
            )}
            <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
              <Kbd>Enter</Kbd> to send, <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> for a new line
            </span>
            {busy ? (
              <InputGroupButton type="button" variant="destructive" size="sm" onClick={onStop} className="ml-auto gap-1.5" aria-label="Stop">
                <Square className="size-3 fill-current" /> Stop
              </InputGroupButton>
            ) : (
              <InputGroupButton type="submit" variant="default" size="sm" disabled={!ready || !value.trim()} className="ml-auto gap-1.5 px-3" aria-label="Send">
                Send <ArrowUp className="size-3.5" />
              </InputGroupButton>
            )}
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  );
});
