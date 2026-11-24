import { redactString } from '@poltergeist/shared/redact';
import { guardRequest } from './guard.ts';
import { getViewer, type Viewer } from '../viewer.ts';
import { roleAtLeast, type Role } from '../workspaces.ts';

export function jsonError(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message: redactString(message) } }, { status, headers: { 'cache-control': 'no-store' } });
}

export function jsonOk(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** The signed-in user, or a 401 response (Req 20.2). */
export async function requireViewer(req: Request): Promise<Viewer | Response> {
  const viewer = await getViewer(req.headers);
  return viewer ?? jsonError(401, 'UNAUTHENTICATED', 'Sign in to use the Studio.');
}

/** A 403 unless the viewer's role in the current workspace is at least `min` (Req 28.2). */
export function requireRole(viewer: Viewer, min: Role): Response | null {
  if (roleAtLeast(viewer.workspace.role, min)) return null;
  return jsonError(403, 'FORBIDDEN', `This needs the ${min} role in ${viewer.workspace.name}; your role there is ${viewer.workspace.role}.`);
}

/**
 * Wraps a route: runs the origin/host/header guard first, checks the viewer's role (reading needs viewer, changing needs
 * editor, unless `role` says otherwise), parses a small JSON body for mutating methods, and never leaks an exception message.
 */
export async function route(
  req: Request,
  handler: (ctx: { body: unknown; viewer: Viewer }) => Promise<Response> | Response,
  opts: { maxBytes?: number; role?: Role } = {},
): Promise<Response> {
  const blocked = guardRequest(req);
  if (blocked) return blocked;
  const viewer = await requireViewer(req);
  if (viewer instanceof Response) return viewer;
  const forbidden = requireRole(viewer, opts.role ?? (['GET', 'HEAD'].includes(req.method) ? 'viewer' : 'editor'));
  if (forbidden) return forbidden;
  let body: unknown;
  if (!['GET', 'HEAD', 'DELETE'].includes(req.method)) {
    const text = await req.text();
    if (text.length > (opts.maxBytes ?? 20_000)) return jsonError(413, 'TOO_LARGE', 'The request is too large.');
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      return jsonError(400, 'BAD_REQUEST', 'The request body is not valid JSON.');
    }
  }
  try {
    return await handler({ body, viewer });
  } catch (e) {
    process.stderr.write(JSON.stringify({ t: new Date().toISOString(), level: 'error', src: 'route', msg: redactString(e instanceof Error ? (e.stack ?? e.message) : String(e)) }) + '\n');
    return jsonError(500, 'INTERNAL_ERROR', 'Something went wrong on the server. Details are in the Studio log.');
  }
}
