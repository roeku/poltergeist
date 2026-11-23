/**
 * Next can bundle `instrumentation.ts` and each route separately, so the singletons made at startup may hold a different copy of an
 * error class than the route that catches it, and `instanceof` quietly returns false. Errors that cross that line are matched by name.
 */
export function isNamed(e: unknown, name: string): e is Error {
  return e instanceof Error && e.name === name;
}
