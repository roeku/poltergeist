import { describe, expect, it } from 'vitest';
import { demoState } from '../src/lib/demo.ts';
import { GET, PUT } from '../src/app/api/demo/route.ts';

describe('demo mode (set on the server host)', () => {
  it('mirrors POLTERGEIST_DEMO', () => {
    expect(demoState({ POLTERGEIST_DEMO: '1' })).toEqual({ on: true, source: 'env' });
    expect(demoState({ POLTERGEIST_DEMO: '0' })).toEqual({ on: false, source: 'env' });
    expect(demoState({})).toEqual({ on: false, source: 'default' });
  });

  it('cannot be switched from the Studio', async () => {
    const headers = { host: '127.0.0.1:3000', 'x-poltergeist': '1', 'content-type': 'application/json' };
    const res = await PUT(new Request('http://127.0.0.1:3000/api/demo', { method: 'PUT', headers, body: JSON.stringify({ on: false }) }));
    expect(res.status).toBe(409);
    expect((await (await GET(new Request('http://127.0.0.1:3000/api/demo', { headers: { host: '127.0.0.1:3000' } }))).json()).on).toBeTypeOf('boolean');
  });
});
