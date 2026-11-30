import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InviteCard } from '../src/components/workspace/InviteCard.tsx';
import { InviteForm } from '../src/components/workspace/InviteForm.tsx';
describe('the invite form', () => {
  const html = renderToStaticMarkup(<InviteForm initialEmail="sam@example.com" initialRole="publisher" busy={false} onSend={() => undefined} />);
  it('is filled in, with Send invite as its only button', () => {
    expect(html).toMatch(/<input[^>]*type="email"[^>]*value="sam@example.com"/);
    expect(html).toMatch(/<option value="publisher" selected/);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('Send invite');
  });
  it('is a form the person submits: nothing here sends on its own', () => expect(html).toMatch(/<form/));
  it('writes a prefilled email as a value, not as markup', () => {
    const h = renderToStaticMarkup(<InviteForm initialEmail={'"><img src=x onerror=alert(1)>'} busy={false} onSend={() => undefined} />);
    expect(h).not.toContain('<img');
  });
});
describe('the invite card before the role is known', () => {
  it('shows no form until it knows the person is an owner', () => {
    const h = renderToStaticMarkup(<InviteCard email="sam@example.com" role="editor" />);
    expect(h).not.toContain('<form');
    expect(h).not.toContain('Send invite');
  });
});
