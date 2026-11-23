import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../src/lib/client/markdown.tsx';

const html = (t: string) => renderToStaticMarkup(<Markdown text={t} />);

describe('Markdown', () => {
  it('renders headings (the case that showed literal ## in the chat)', () => {
    const h = html('## Hook 1: 3.42s – 12.26s · score 67/100\nOpening line: "Here is the truth"');
    expect(h).toContain('<h3');
    expect(h).toContain('Hook 1: 3.42s');
    expect(h).not.toContain('##');
    expect(html('### Notes')).toContain('<h4');
    expect(html('# Big')).toContain('<h3'); // chat headings never become an h1
  });

  it('ends a paragraph at a heading and keeps line breaks inside a paragraph', () => {
    const h = html('first line\nsecond line\n## Next\nafter');
    expect(h.match(/<p /g)).toHaveLength(2);
    expect(h).toContain('<br/>');
    expect(h.indexOf('second line')).toBeLessThan(h.indexOf('<h3'));
  });

  it('renders bold, inline code, bullet and numbered lists, and fenced code', () => {
    expect(html('a **bold** and `code`')).toMatch(/<strong[^>]*>bold<\/strong>.*<code[^>]*>code<\/code>/);
    expect(html('- one\n- two')).toMatch(/<ul[^>]*><li>one<\/li><li>two<\/li><\/ul>/);
    expect(html('1. first\n2) second')).toContain('<ol');
    expect(html('```\nconst x = 1;\n```')).toMatch(/<pre[^>]*>const x = 1;<\/pre>/);
  });

  it('never produces markup from model text', () => {
    const h = html('<script>alert(1)</script> <img src=x onerror=alert(1)> [click](javascript:alert(1)) ![x](http://evil/x.png)');
    expect(h).not.toContain('<script');
    expect(h).not.toContain('<img');
    expect(h).not.toContain('<a ');
    expect(h).not.toContain('href=');
    expect(h).toContain('&lt;script&gt;');
  });

  it('does not treat a # without a space as a heading', () => {
    expect(html('#hashtag is not a heading')).not.toContain('<h');
  });

  it('handles empty input and blank lines', () => {
    expect(html('')).toBe('');
    expect(html('\n\n\n')).toBe('');
  });
});
