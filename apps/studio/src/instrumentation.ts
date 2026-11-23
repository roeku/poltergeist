// Starts the MCP servers when the Studio starts, so the first chat does not wait for them.
// The Node-only code lives in another module and is imported dynamically: importing it here would also pull it into the Edge bundle.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { services } = await import('./lib/services.ts');
  services();
}
