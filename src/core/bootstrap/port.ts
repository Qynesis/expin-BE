import { createServer } from 'node:net';

function isPortFree(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => probe.close(() => resolve(true)))
      .listen({ port, host, exclusive: true });
  });
}

/**
 * Returns `preferred` if free, otherwise the next free port within `range`.
 * Throws if every port in [preferred, preferred + range] is taken.
 */
export async function findAvailablePort(
  preferred: number,
  host: string,
  range: number,
): Promise<number> {
  const last = Math.min(preferred + range, 65535);
  for (let port = preferred; port <= last; port++) {
    if (await isPortFree(port, host)) return port;
  }
  throw new Error(`No free port in range ${preferred}-${last} on ${host}`);
}
