/**
 * Fetch logs over [fromBlock, toBlock], shrinking the block range when the RPC rejects it.
 *
 * Public RPCs often cap `eth_getLogs` ranges (and the cap is rarely documented). This tries the
 * whole range first; on error it halves the span and continues, down to `minSpan`. The span stays
 * small for the remaining chunks once it has had to shrink. Results are returned in block order.
 */
export async function fetchLogsInRanges<T>(
  fetcher: (from: bigint, to: bigint) => Promise<T[]>,
  fromBlock: bigint,
  toBlock: bigint,
  opts: { minSpan?: bigint; maxRequests?: number } = {},
): Promise<T[]> {
  const minSpan = opts.minSpan ?? 1_000n;
  const maxRequests = opts.maxRequests ?? 300;
  if (toBlock < fromBlock) return [];

  const out: T[] = [];
  let span = toBlock - fromBlock + 1n;
  let cursor = fromBlock;
  let requests = 0;

  while (cursor <= toBlock) {
    if (++requests > maxRequests) {
      throw new Error("The RPC range limit is too small to scan the full history.");
    }
    const end = cursor + span - 1n > toBlock ? toBlock : cursor + span - 1n;
    try {
      out.push(...(await fetcher(cursor, end)));
      cursor = end + 1n;
    } catch (e) {
      if (span <= minSpan) throw e;
      span = span / 2n < minSpan ? minSpan : span / 2n;
    }
  }
  return out;
}
