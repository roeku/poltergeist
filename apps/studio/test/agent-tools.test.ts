/**
 * The eve agent's tool surface (Req 16.9, 22.3, 27.1): the names the agent-wide policy allows, the connection allowlists,
 * and the user each turn runs as. router.real.test.ts already checks AGENT_TOOLS against what the live servers expose.
 */
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_TOOL_NAMES, AUTHORED_TOOLS, MEMORY_SLOTS, toolAllowed } from '../agent/lib/allowed.ts';
import { currentChannel, currentUser, currentWorkspace, scopeHeaders } from '../agent/lib/user.ts';
import { AGENT_TOOLS, connectionTools, LONG_TOOLS, STUDIO_ONLY_TOOLS } from '../src/lib/router/allowlist.ts';

describe('agent tool surface', () => {
  it('never allows a studio-role tool under any name', () => {
    for (const name of AGENT_TOOL_NAMES) {
      const bare = name.split('__').pop()!;
      expect(STUDIO_ONLY_TOOLS.has(bare), name).toBe(false);
      expect(name).not.toMatch(/approve|auth_|disconnect|connection_refresh|save_app_credentials|set_simulation/);
    }
  });

  it('allows exactly the connection allowlists plus the authored tools', () => {
    const expected = new Set<string>(AUTHORED_TOOLS);
    for (const s of Object.keys(AGENT_TOOLS) as (keyof typeof AGENT_TOOLS)[]) for (const t of connectionTools(s)) expected.add(`${s}__${t}`);
    expect([...AGENT_TOOL_NAMES].sort()).toEqual([...expected].sort());
  });

  it('lets eve look tools up and dispatch them, and denies everything else', () => {
    for (const n of ['eve__search', 'eve__tool', 'eve__skill', 'media__inspect_video', 'propose_hooks', 'check_caption', 'preferences__save_memory', 'preferences__remove_memory']) expect(toolAllowed(n), n).toBe(true);
    for (const n of ['bash', 'web_fetch', 'media__health', 'social__approve_draft', 'approve_draft', 'media__render_clip', 'eve__anything', 'preferences__anything', 'notes__save_memory']) expect(toolAllowed(n), n).toBe(false);
  });

  it('keeps long media tools off the connection (they run as jobs)', () => {
    for (const t of LONG_TOOLS) expect(connectionTools('media')).not.toContain(t);
    expect(connectionTools('media')).toContain('ingest_upload');
    expect(connectionTools('media')).toEqual(expect.arrayContaining(['list_imports', 'import_file', 'storage_status']));
  });

  it('declares every memory slot file and no other', () => {
    const files = readdirSync(new URL('../agent/memory', import.meta.url)).filter((f) => f.endsWith('.ts')).map((f) => f.replace(/\.ts$/, ''));
    expect(files.sort()).toEqual([...MEMORY_SLOTS].sort());
  });
  it('declares every authored tool file and no other', () => {
    const files = readdirSync(new URL('../agent/tools', import.meta.url)).filter((f) => f.endsWith('.ts')).map((f) => f.replace(/\.ts$/, ''));
    expect(files.sort()).toEqual([...AUTHORED_TOOLS].sort());
  });
});

describe('the user a turn runs as', () => {
  const ctx = (current: unknown) => ({ session: { auth: { current } } }) as Parameters<typeof currentUser>[0];
  it('is the signed-in user', () => {
    expect(currentUser(ctx({ principalType: 'user', principalId: 'b1946ac9-2c0d-4c5c-9f43-1c6a3d6e1b2f' }))).toBe('b1946ac9-2c0d-4c5c-9f43-1c6a3d6e1b2f');
  });
  it('maps eve local development to the local user', () => {
    expect(currentUser(ctx({ principalType: 'user', principalId: 'local-dev' }))).toBe('local');
  });
  it('refuses a turn with no user, a non-user principal, or an unsafe id', () => {
    for (const c of [null, undefined, { principalType: 'runtime', principalId: 'eve:app' }, { principalType: 'user', principalId: '../etc' }, { principalType: 'user', principalId: '' }]) {
      expect(() => currentUser(ctx(c))).toThrow(/UNAUTHENTICATED/);
    }
  });
});
describe('the workspace a turn runs in (Req 28.4)', () => {
  const p = (id: string, workspaceId?: string) => ({ principalType: 'user', principalId: id, attributes: workspaceId ? { workspaceId } : {} });
  const ctx = (current: unknown, initiator?: unknown) => ({ session: { auth: { current, initiator } } }) as Parameters<typeof currentWorkspace>[0];
  it('comes from the membership check on the request, and both headers go to the servers', () => {
    expect(currentWorkspace(ctx(p('u1', 'ws_team')))).toBe('ws_team');
    expect(scopeHeaders(ctx(p('u1', 'ws_team')))).toEqual({ 'x-poltergeist-workspace': 'ws_team', 'x-poltergeist-user': 'u1' });
    expect(currentWorkspace(ctx({ principalType: 'user', principalId: 'local-dev' }))).toBe('local');
  });
  it('refuses a turn without a checked workspace, or one sent from another workspace than the séance started in', () => {
    expect(() => currentWorkspace(ctx(p('u1')))).toThrow(/no workspace/);
    expect(() => currentWorkspace(ctx(p('u1', '../x')))).toThrow(/no workspace/);
    expect(() => currentWorkspace(ctx(p('u1', 'ws_b'), p('u1', 'ws_a')))).toThrow(/WORKSPACE_MISMATCH/);
    expect(currentWorkspace(ctx(p('u2', 'ws_a'), p('u1', 'ws_a')))).toBe('ws_a'); // a teammate continuing in the same workspace
  });
});
describe('the channel a turn runs in (Req 28.6)', () => {
  const ctx = (attributes: Record<string, unknown>) => ({ session: { auth: { current: { principalType: 'user', principalId: 'u1', attributes } } } }) as Parameters<typeof currentChannel>[0];
  it('comes only from the auth attributes, and must look like a channel id', () => {
    expect(currentChannel(ctx({ workspaceId: 'ws_a', channelId: 'ch_0123456789abcdef0123' }))).toBe('ch_0123456789abcdef0123');
    expect(currentChannel(ctx({ workspaceId: 'ws_a' }))).toBeNull();
    expect(currentChannel(ctx({ workspaceId: 'ws_a', channelId: '../x' }))).toBeNull();
  });
});
