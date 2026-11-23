/** Anything that looks like process.env. A plain record, so tests can pass a literal without faking NODE_ENV. */
export type Env = Record<string, string | undefined>;
