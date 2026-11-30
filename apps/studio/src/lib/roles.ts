/** Roles without the database: the browser needs to hide what a role cannot use. Same order as db/schema.ts (a test keeps them equal). */
export const ROLE_ORDER = ['viewer', 'editor', 'publisher', 'owner'] as const;
export type RoleName = (typeof ROLE_ORDER)[number];
export const atLeast = (role: RoleName, min: RoleName): boolean => ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(min);
