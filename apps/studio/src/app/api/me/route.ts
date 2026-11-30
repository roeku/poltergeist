import { jsonOk, route } from '@/lib/security/http';
/** Who is signed in, for the account menu. Name and email of the caller only; never anything of another user. */
export function GET(req: Request) {
  return route(req, ({ viewer }) => jsonOk({ name: viewer.name, email: viewer.email, mode: viewer.mode }));
}
