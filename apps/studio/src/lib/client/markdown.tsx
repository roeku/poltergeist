import type { ReactNode } from 'react';

/**
 * A deliberately small Markdown subset: headings, paragraphs, bullet and numbered lists, **bold**, `code`, and fenced code blocks.
 * It builds React elements and never injects HTML, and it does not render links or images, so model output cannot smuggle in markup or URLs.
 */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    out.push(
      tok.startsWith('`') ? (
        <code key={`${keyBase}-${i++}`} className="rounded bg-background px-1.5 py-0.5 font-mono text-[0.85em] text-primary">
          {tok.slice(1, -1)}
        </code>
      ) : (
        <strong key={`${keyBase}-${i++}`} className="font-semibold">
          {tok.slice(2, -2)}
        </strong>
      ),
    );
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const bullet = /^\s*[-*]\s+/;
const numbered = /^\s*\d+[.)]\s+/;
const headingLine = /^#{1,6}\s+\S/;

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (line.trimStart().startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith('```')) code.push(lines[i++]!);
      i++;
      blocks.push(
        <pre key={key++} className="scrollbar-thin my-2 overflow-x-auto rounded-lg border border-border bg-background p-3 font-mono text-[0.85em] leading-relaxed">
          {code.join('\n')}
        </pre>,
      );
      continue;
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const big = heading[1]!.length <= 2;
      const Tag = big ? 'h3' : 'h4'; // the page already has its own h1, so chat headings start at h3
      blocks.push(
        <Tag key={key++} className={big ? 'mb-1 mt-4 text-base font-semibold text-foreground first:mt-0' : 'mb-1 mt-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground first:mt-0'}>
          {inline(heading[2]!, `h${key}`)}
        </Tag>,
      );
      i++;
      continue;
    }
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const re = ordered ? numbered : bullet;
      const items: string[] = [];
      while (i < lines.length && re.test(lines[i]!)) items.push(lines[i++]!.replace(re, ''));
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(
        <Tag key={key++} className={`my-2 space-y-1 pl-5 ${ordered ? 'list-decimal' : 'list-disc'} marker:text-muted-foreground`}>
          {items.map((t, n) => (
            <li key={n}>{inline(t, `l${key}-${n}`)}</li>
          ))}
        </Tag>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() !== '' && !lines[i]!.trimStart().startsWith('```') && !bullet.test(lines[i]!) && !numbered.test(lines[i]!) && !headingLine.test(lines[i]!)) para.push(lines[i++]!);
    blocks.push(
      <p key={key++} className="my-2 first:mt-0 last:mb-0">
        {para.flatMap((p, n) => [n > 0 ? <br key={`br${n}`} /> : null, ...inline(p, `p${key}-${n}`)])}
      </p>,
    );
  }
  return <>{blocks}</>;
}
