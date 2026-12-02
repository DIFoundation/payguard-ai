import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

/**
 * viem caches getBlockNumber() for about 4 seconds. A screen that reloads right after a transaction would
 * then scan only up to a stale block and miss the event it just caused (the new request, payment or
 * permission). Everything that reads logs must ask for a fresh block number.
 */
describe("log readers use a fresh block number", () => {
  it("no source file calls getBlockNumber() without cacheTime: 0", () => {
    const offenders = sourceFiles("src").filter((f) => /getBlockNumber\(\s*\)/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
