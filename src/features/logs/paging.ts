// Reads a token-paged list one page at a time (the emulator drops connections under bursts). A page with no items ends
// the walk even when it carries a token: the emulator, like DynamoDB with filters, returns a token after the last events.
export async function fetchPages<P, T>(
  call: (token: string | undefined) => Promise<P>,
  read: (page: P) => { items: T[]; next?: string },
  maxPages: number,
): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  let token: string | undefined;
  for (let n = 0; n < maxPages; n++) {
    const { items: got, next } = read(await call(token));
    items.push(...got);
    token = got.length ? next : undefined;
    if (!token) return { items, truncated: false };
  }
  return { items, truncated: true };
}
