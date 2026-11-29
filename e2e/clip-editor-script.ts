import { FakeOpenAI, type Reply } from '../apps/studio/test/helpers.ts';
type Msg = { role: string; content?: unknown; tool_calls?: unknown[]; tool_call_id?: string };
const text = (c: unknown): string => (typeof c === 'string' ? c : JSON.stringify(c ?? ''));
let counter = 0;
const call = (name: string, args: unknown): Reply => FakeOpenAI.toolCall(name, args, `call_${++counter}`);
/** A model that sets a clip up, opens the editor, and re-renders the revision the person saved. It reads ids from the tool results, as a real one would. */
export function editorModel(_n: number, body: Record<string, unknown>): Reply {
  const tools = ((body.tools as { function: { name: string } }[] | undefined) ?? []).map((t) => t.function.name);
  const messages = (body.messages as Msg[]) ?? [];
  if (tools.includes('echo') && !tools.includes('inspect_video')) return call('echo', { word: 'ping' });
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  const ask = text(messages[lastUser]?.content);
  const thisTurn = messages.slice(lastUser + 1).filter((m) => m.role === 'tool').length;
  if (/I changed clip (cs_[0-9a-f]{16}).*\(rev (\d+)\)/.test(ask)) {
    const id = /(cs_[0-9a-f]{16})/.exec(ask)![1]!;
    const steps: [string, unknown][] = [
      ['get_clip_spec', { clip_id: id }],
      ['render_clip_spec', { clip_id: id, quality: 'fast', brand: 'none' }],
    ];
    const step = steps[thisTurn];
    return step ? call(step[0], step[1]) : FakeOpenAI.text('Rendered the new revision. Look at the card.');
  }
  if (/open the editor for clip (cs_[0-9a-f]{16})/i.test(ask)) {
    const id = /(cs_[0-9a-f]{16})/.exec(ask)![1]!;
    return thisTurn === 0 ? call('open_clip_editor', { clip_id: id, editor: 'range' }) : FakeOpenAI.text('The editor is open. Drag the range, then Apply.');
  }
  return FakeOpenAI.text('Ok.');
}
