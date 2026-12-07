/**
 * The visitor's IP as this server sees it.
 *
 * Moved out of the contact abuse guard when the guard itself moved to the shared mail service
 * (LAC-9922). The service keys its limiter on the IP we forward, not on its own
 * `x-forwarded-for`, because every caller it sees is a site server, so this value is the whole
 * basis of per-visitor limiting and must be the visitor, never us.
 */
export const clientIp = (forwarded: string | string[] | undefined, fallback?: string): string => {
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return raw?.split(',')[0]?.trim() || fallback || 'unknown';
};
