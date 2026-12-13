import { randomBytes } from 'node:crypto';

// Local, in-process capabilities expire across restarts. Shared services
// must inject the same independently managed key into each trusted process.
const ephemeral = randomBytes(32).toString('hex');
export function defaultSigningSecret() {
  const key = process.env.SAREMBOK_CAPABILITY_SECRET;
  return key?.trim() ? key : ephemeral;
}
