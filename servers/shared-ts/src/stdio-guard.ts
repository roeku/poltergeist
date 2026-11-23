// Import FIRST in every server entry point. Anything written with console.log/info/debug
// would corrupt the MCP stdout stream, so route it to stderr.
import { format } from 'node:util';

const toStderr = (...args: unknown[]): void => {
  process.stderr.write(format(...args) + '\n');
};

console.log = toStderr;
console.info = toStderr;
console.debug = toStderr;
