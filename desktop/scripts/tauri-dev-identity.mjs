import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Identifies a checkout without exposing its filesystem path over HTTP.
export const identity = createHash('sha256').update(realpathSync(fileURLToPath(new URL('../', import.meta.url)))).digest('hex');
export const identityPath = '/__lumina_dev_identity';
