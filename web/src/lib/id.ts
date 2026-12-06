// crypto.randomUUID only exists in secure contexts, and a self-hosted LAN
// install may be served over plain HTTP. getRandomValues works everywhere.
export function createId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const random = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${random}`;
}
