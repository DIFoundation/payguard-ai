// Regenerates the frontend ABIs from the forge build output.
//   cd contracts && forge build && cd .. && node scripts/export-abi.mjs
import { readFileSync, writeFileSync } from "node:fs";

const targets = [
  { artifact: "PayGuardSettlement", out: "settlementAbi", name: "settlementAbi" },
  { artifact: "PayGuardInbox", out: "inboxAbi", name: "inboxAbi" },
];

for (const t of targets) {
  const art = JSON.parse(readFileSync(`contracts/out/${t.artifact}.sol/${t.artifact}.json`, "utf8"));
  const abi = art.abi.filter((e) => ["function", "event", "error"].includes(e.type));
  writeFileSync(
    `src/lib/blockchain/${t.out}.ts`,
    `// AUTO-GENERATED from contracts/out/${t.artifact}.sol (forge build). Do not edit by hand.\n` +
      "// Regenerate: cd contracts && forge build && cd .. && node scripts/export-abi.mjs\n" +
      `export const ${t.name} = ${JSON.stringify(abi, null, 2)} as const;\n`,
  );
  console.log(`${t.artifact}: wrote ${abi.length} ABI entries`);
}
