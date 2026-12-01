import { readFileSync } from 'node:fs';

// Package metadata is the single source for the application release version.
export const APP_VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;
