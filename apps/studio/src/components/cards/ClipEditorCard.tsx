'use client';
import { SlidersHorizontal } from 'lucide-react';
import type { PoltergeistDataParts } from '@/lib/ui-types';
import { ClipEditor } from '../editor/ClipEditor';
import { useChatActions } from './ChatActions';
import { CardFrame, cardAnchor } from './frame';
/** The visual editor, inline in the chat (design 14.9): opened by the agent's open_clip_editor. Apply saves, then tells the agent. */
export function ClipEditorCard({ data }: { data: PoltergeistDataParts['clipEditor'] }) {
  const { send, readOnly, setPointing } = useChatActions();
  return (
    <CardFrame label="Clip editor" anchor={cardAnchor('editor', data.clipId)} icon={<SlidersHorizontal className="size-4.5" />} title="Edit the clip" subtitle="Change the range, the framing or the captions, then Apply.">
      <ClipEditor
        clipId={data.clipId}
        initial={data.editor}
        analysisId={data.analysisId}
        transcriptId={data.transcriptId}
        readOnly={readOnly === true}
        onApplied={(text, context) => send(text, { clientContext: context })}
        onPointing={setPointing}
      />
    </CardFrame>
  );
}
