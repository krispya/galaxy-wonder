// Keep the assistant prompts and generated API catalog on the same relay.
const defaultRelay = 'https://galaxy-wonder-relay-test.galaxy-wonder.workers.dev';

export function isLoopback(link: string) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(link).hostname);
}

export function relayOrigin(configured?: string) {
  const address = configured?.trim() || defaultRelay;
  if (address === 'off') return '';
  const url = new URL(address);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.href))) {
    throw new Error('VITE_AGENT_RELAY must use HTTPS or a local HTTP server.');
  }
  return url.origin;
}
