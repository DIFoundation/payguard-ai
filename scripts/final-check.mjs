#!/usr/bin/env node
/**
 * PayGuard pre-submission audit, run against the LOCAL repository (not GitHub).
 *
 *   node scripts/final-check.mjs [--quick] [--skip-build]
 *
 *   --quick       static checks only (no typecheck, lint, tests, build or forge)
 *   --skip-build  run everything except `pnpm build`
 *   FORGE_FLAGS   extra flags for forge, e.g. FORGE_FLAGS="--offline"
 *
 * Exit code 1 if anything FAILs. WARN means "look at this before submitting".
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";

const args = new Set(process.argv.slice(2));
const QUICK = args.has("--quick");
const SKIP_BUILD = QUICK || args.has("--skip-build");
const FORGE_FLAGS = process.env.FORGE_FLAGS ?? "";

const results = [];
const add = (area, check, status, detail = "") => {
  results.push({ area, check, status, detail });
  const icon = { PASS: "✓", WARN: "!", FAIL: "✗", SKIP: "-" }[status];
  console.log(`  ${icon} [${area}] ${check}${detail ? `: ${detail}` : ""}`);
};

const sh = (cmd, opts = {}) => {
  const r = spawnSync(cmd, { shell: true, encoding: "utf8", timeout: opts.timeout ?? 600_000, cwd: opts.cwd });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
const read = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const ADDR = /0x[0-9a-fA-F]{40}\b/;
const lower = (s) => s.toLowerCase();

const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "out", "cache", "broadcast"]);

/** Every text file we care about, skipping dependencies, build output and vendored contract libraries. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (SKIP_DIRS.has(name) || p.replace(/\\/g, "/") === "contracts/lib") continue;
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (st.size < 2_000_000) out.push(p);
  }
  return out;
}

console.log("\nPayGuard final check\n");

// ------------------------------------------------------------------------------------------ tools
{
  const major = Number(process.versions.node.split(".")[0]);
  add("tools", "Node 20+", major >= 20 ? "PASS" : "FAIL", `v${process.versions.node}`);
  add("tools", "pnpm available", sh("pnpm --version").ok ? "PASS" : "FAIL");
  add("tools", "forge available", sh("forge --version").ok ? "PASS" : "WARN", "needed for the contract tests");
}

// ------------------------------------------------------------------------------------------ git
if (existsSync(".git")) {
  const status = sh("git status --porcelain").out.trim();
  const lines = status ? status.split("\n") : [];
  add("git", "no uncommitted changes", lines.length === 0 ? "PASS" : "WARN", lines.length ? `${lines.length} change(s): ${lines.slice(0, 6).map((l) => l.trim()).join(", ")}${lines.length > 6 ? ", …" : ""}` : "");
  const upstream = sh("git rev-parse --abbrev-ref --symbolic-full-name @{u}");
  if (upstream.ok) {
    const ahead = Number(sh("git rev-list --count @{u}..HEAD").out.trim() || 0);
    const behind = Number(sh("git rev-list --count HEAD..@{u}").out.trim() || 0);
    add("git", "in sync with the remote branch", ahead === 0 && behind === 0 ? "PASS" : "WARN", `${ahead} commit(s) not pushed, ${behind} not pulled (${upstream.out.trim()})`);
  } else {
    add("git", "remote branch configured", "WARN", "no upstream set; cannot compare with GitHub");
  }
  const tracked = sh("git ls-files").out.split("\n").filter(Boolean);
  const secretFiles = tracked.filter((f) => /(^|\/)\.env(\..+)?$/.test(f) && !f.endsWith(".example"));
  add("git", "no .env files are tracked", secretFiles.length === 0 ? "PASS" : "FAIL", secretFiles.join(", "));
  const junk = tracked.filter((f) => /^(tmp|\.marscode)\//.test(f) || /(^|\/)(broadcast|cache|out)\//.test(f) || f.endsWith(".DS_Store"));
  add("git", "no build output or editor junk is tracked", junk.length === 0 ? "PASS" : "WARN", junk.slice(0, 5).join(", "));
  const sub = read(".gitmodules");
  add("git", "OpenZeppelin is a pinned submodule", /openzeppelin-contracts/.test(sub) ? "PASS" : "WARN", "judges need `git clone --recurse-submodules`");
} else {
  add("git", "git repository", "SKIP", "not a git checkout, so uncommitted changes cannot be detected");
}

// ------------------------------------------------------------------------------------------ config
const parseEnv = (text) =>
  Object.fromEntries(text.split("\n").map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, "")]));
const envFile = existsSync(".env.local") ? ".env.local" : existsSync(".env") ? ".env" : null;
const env = envFile ? parseEnv(read(envFile)) : {};
if (!envFile) {
  add("config", "environment file", "WARN", "no .env.local found; the app needs NEXT_PUBLIC_PAYGUARD_SETTLEMENT and a WalletConnect project id");
} else {
  const need = (k, level = "FAIL", why = "") => add("config", k, env[k] ? "PASS" : level, env[k] ? "set" : `missing${why ? ` (${why})` : ""}`);
  need("NEXT_PUBLIC_PAYGUARD_SETTLEMENT", "FAIL", "protected payments and agent mode need it");
  need("NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID", "FAIL", "wallet connection fails without it");
  need("NEXT_PUBLIC_PAYGUARD_REGISTRY", "WARN", "registered-recipient checks need it");
  need("NEXT_PUBLIC_PAYGUARD_INBOX", "WARN", "inbox features stay hidden");
  need("GEMINI_API_KEY", "WARN", "the AI assistant is disabled");
  for (const k of ["NEXT_PUBLIC_PAYGUARD_SETTLEMENT", "NEXT_PUBLIC_PAYGUARD_REGISTRY", "NEXT_PUBLIC_PAYGUARD_INBOX"]) {
    if (env[k] && !new RegExp(`^${ADDR.source}$`).test(env[k])) add("config", `${k} is a valid address`, "FAIL", env[k]);
  }
  if (lower(env.AI_MODEL ?? "") === "gemini-2.0-flash") add("config", "AI_MODEL", "WARN", "gemini-2.0-flash has been retired; leave AI_MODEL empty");
  if (env.GEMINI_API_KEY && /^NEXT_PUBLIC_/.test("GEMINI_API_KEY")) add("config", "Gemini key is server-only", "FAIL");
}
{
  // Every env var the code reads should be documented in .env.example.
  const used = new Set();
  for (const f of walk("src").filter((p) => /\.(ts|tsx)$/.test(p))) {
    for (const m of read(f).matchAll(/process\.env\.([A-Z0-9_]+)/g)) used.add(m[1]);
  }
  const example = read(".env.example");
  const missing = [...used].filter((k) => !example.includes(k));
  add("config", ".env.example documents every variable the code reads", missing.length === 0 ? "PASS" : "WARN", missing.join(", "));
}

// ------------------------------------------------------------------------------------------ addresses
{
  const docs = [read("README.md"), read("docs/DEPLOYED.md")].join("\n");
  for (const [k, label] of [["NEXT_PUBLIC_PAYGUARD_SETTLEMENT", "Settlement"], ["NEXT_PUBLIC_PAYGUARD_REGISTRY", "Registry"], ["NEXT_PUBLIC_PAYGUARD_INBOX", "Inbox"]]) {
    if (!env[k]) continue;
    add("addresses", `${label} address is documented (README / DEPLOYED.md)`, lower(docs).includes(lower(env[k])) ? "PASS" : "WARN", env[k]);
  }
  if (env.NEXT_PUBLIC_PAYGUARD_INBOX && /not deployed yet/i.test(docs)) {
    add("addresses", "docs still say the inbox is 'not deployed yet'", "WARN", "update README.md and docs/DEPLOYED.md");
  }
  const spec = read("docs/DEPLOYED.md");
  const found = [...new Set((spec.match(new RegExp(ADDR.source, "g")) ?? []).map(lower))];
  add("addresses", "docs/DEPLOYED.md lists contract addresses", found.length >= 2 ? "PASS" : "WARN", `${found.length} address(es)`);
}

// ------------------------------------------------------------------------------------------ ABI sync
{
  const targets = [["PayGuardSettlement", "settlementAbi"], ["PayGuardInbox", "inboxAbi"]];
  for (const [artifact, file] of targets) {
    const art = `contracts/out/${artifact}.sol/${artifact}.json`;
    const ts = `src/lib/blockchain/${file}.ts`;
    if (!existsSync(art)) { add("abi", `${file} matches the compiled contract`, "SKIP", "run `forge build` first"); continue; }
    if (!existsSync(ts)) { add("abi", `${file} matches the compiled contract`, "FAIL", `${ts} is missing; run node scripts/export-abi.mjs`); continue; }
    const compiled = JSON.parse(read(art)).abi.filter((e) => ["function", "event", "error"].includes(e.type));
    const m = read(ts).match(/=\s*(\[[\s\S]*\])\s*as const;/);
    let same = false;
    try { same = !!m && JSON.stringify(JSON.parse(m[1])) === JSON.stringify(compiled); } catch { /* malformed */ }
    add("abi", `${file} matches the compiled contract`, same ? "PASS" : "FAIL", same ? "" : "run `cd contracts && forge build && cd .. && node scripts/export-abi.mjs`");
  }
}

// ------------------------------------------------------------------------------------------ quality gates
let vitestCount = null;
let foundryCount = null;
if (QUICK) {
  add("tests", "typecheck, lint, tests, build, forge", "SKIP", "--quick");
} else {
  sh("pnpm exec next typegen");
  const tc = sh("pnpm typecheck");
  add("tests", "pnpm typecheck", tc.ok ? "PASS" : "FAIL", tc.ok ? "" : (tc.out.match(/error TS\d+.*/g) ?? []).slice(0, 2).join(" | "));
  const lint = sh("pnpm lint");
  add("tests", "pnpm lint", lint.ok ? "PASS" : "FAIL", lint.ok ? "" : (lint.out.match(/\d+ problems?.*/) ?? [""])[0]);
  const vt = sh("pnpm test");
  vitestCount = Number((vt.out.match(/Tests\s+(\d+) passed/) ?? [])[1] ?? NaN);
  add("tests", "pnpm test (Vitest)", vt.ok ? "PASS" : "FAIL", Number.isNaN(vitestCount) ? (vt.out.match(/\d+ failed.*/) ?? [""])[0] : `${vitestCount} passed`);
  if (SKIP_BUILD) add("tests", "pnpm build", "SKIP", "--skip-build");
  else {
    const b = sh("pnpm build");
    add("tests", "pnpm build", b.ok ? "PASS" : "FAIL", b.ok ? "" : (b.out.match(/(Failed to compile|Type error|Error:).*/) ?? [""])[0]);
  }
  if (existsSync("contracts") && sh("forge --version").ok) {
    const fb = sh(`forge build ${FORGE_FLAGS}`, { cwd: "contracts" });
    add("tests", "forge build", fb.ok ? "PASS" : "FAIL", fb.ok ? "" : (fb.out.match(/Error.*/) ?? [""])[0]);
    const ft = sh(`forge test ${FORGE_FLAGS}`, { cwd: "contracts" });
    foundryCount = Number((ft.out.match(/(\d+) tests passed/) ?? [])[1] ?? NaN);
    add("tests", "forge test (Foundry)", ft.ok ? "PASS" : "FAIL", Number.isNaN(foundryCount) ? (ft.out.match(/\d+ failed.*/) ?? [""])[0] : `${foundryCount} passed`);
  } else {
    add("tests", "forge test (Foundry)", "SKIP", "forge not installed");
  }
}

// ------------------------------------------------------------------------------------------ documentation
{
  const mdFiles = ["README.md", ...(existsSync("docs") ? readdirSync("docs").filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`) : [])];

  if (Number.isFinite(vitestCount) || Number.isFinite(foundryCount)) {
    const stale = [];
    for (const f of mdFiles) {
      for (const line of read(f).split("\n")) {
        for (const m of line.matchAll(/(\d+)\s+(Foundry|Vitest)\s+tests/gi)) {
          const want = /foundry/i.test(m[2]) ? foundryCount : vitestCount;
          if (Number.isFinite(want) && Number(m[1]) !== want) stale.push(`${f}: "${m[0]}" (actual ${want})`);
        }
        for (const m of line.matchAll(/(Vitest|Foundry)[^\n(]*\((\d+)\s+tests\)/gi)) {
          const want = /foundry/i.test(m[1]) ? foundryCount : vitestCount;
          if (Number.isFinite(want) && Number(m[2]) !== want) stale.push(`${f}: "${m[0].slice(0, 40)}" (actual ${want})`);
        }
        const row = line.match(/`(pnpm test|forge test)[^`]*`\s*\|\s*(\d+) passing/);
        if (row) {
          const want = row[1] === "pnpm test" ? vitestCount : foundryCount;
          if (Number.isFinite(want) && Number(row[2]) !== want) stale.push(`${f}: "${row[1]} ... ${row[2]} passing" (actual ${want})`);
        }
      }
    }
    add("docs", "documented test counts match the real counts", stale.length === 0 ? "PASS" : "WARN", stale.slice(0, 3).join(" | "));
  } else {
    add("docs", "documented test counts match the real counts", "SKIP", QUICK ? "--quick" : "needs a passing test run to know the real counts");
  }

  const rolling = mdFiles.filter((f) => /rolling (24|daily)/i.test(read(f)));
  add("docs", "the 24h cap is not called a 'rolling window'", rolling.length === 0 ? "PASS" : "WARN", rolling.length ? `${rolling.join(", ")} (the contract uses a fixed window from the first spend)` : "");

  const retired = mdFiles.filter((f) => /AI_MODEL=gemini-2\.0-flash/.test(read(f))) .concat(/AI_MODEL=gemini-2\.0-flash/.test(read(".env.example")) ? [".env.example"] : []);
  add("docs", "no doc recommends the retired gemini-2.0-flash", retired.length === 0 ? "PASS" : "WARN", retired.join(", "));

  const broken = [];
  for (const f of mdFiles) {
    for (const m of read(f).matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
      const link = m[1];
      if (/^(https?:|mailto:)/.test(link)) continue;
      if (!existsSync(resolve(dirname(f), link))) broken.push(`${f} -> ${link}`);
    }
  }
  add("docs", "relative links in README and docs/ resolve", broken.length === 0 ? "PASS" : "WARN", broken.slice(0, 4).join(" | "));

  const required = ["README.md", "docs/SYSTEM_ARCHITECTURE.md", "docs/SMART_CONTRACT_SPEC.md", "docs/SECURITY.md", "docs/TESTING.md", "docs/DEPLOYMENT.md", "docs/DEPLOYED.md", "docs/LIVE_TRANSACTIONS.md", "docs/HACKATHON_SUBMISSION.md", "LICENSE", ".env.example"];
  const gone = required.filter((f) => !existsSync(f));
  add("docs", "required submission files exist", gone.length === 0 ? "PASS" : "FAIL", gone.join(", "));
}

// ------------------------------------------------------------------------------------------ live proof
{
  const rep = read("docs/LIVE_TRANSACTIONS.md");
  if (!rep) add("proof", "docs/LIVE_TRANSACTIONS.md", "FAIL", "missing: run `pnpm smoke`");
  else if (/Not generated yet/i.test(rep)) add("proof", "live proof report", "FAIL", "still the placeholder: run `pnpm smoke`");
  else {
    add("proof", "live proof report passed", /All checks passed/.test(rep) ? "PASS" : "FAIL", /All checks passed/.test(rep) ? "" : "contains failures");
    const when = rep.match(/on (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/);
    add("proof", "report date", when ? "PASS" : "WARN", when ? when[1] : "no date found");
    const hasInbox = /PayGuardInbox/.test(rep) && /## PayGuardInbox/.test(rep) && !/PayGuardInbox \| not configured/.test(rep);
    add("proof", "report covers the inbox", hasInbox ? "PASS" : (env.NEXT_PUBLIC_PAYGUARD_INBOX ? "WARN" : "SKIP"), hasInbox ? "" : "the report predates the inbox: run `pnpm smoke` with INBOX set (or `pnpm smoke --only inbox`)");
    const partial = ["docs/LIVE_TRANSACTIONS_inbox.md"].filter(existsSync);
    if (!hasInbox && partial.length) add("proof", "partial inbox report found", "PASS", partial.join(", "));
  }
}

// ------------------------------------------------------------------------------------------ hygiene
{
  const PUBLIC_TEST_KEYS = [
    "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  ];

  const hits = [];

  for (const f of walk(".")) {
    if (
      /\.(png|ico|jpg|jpeg|gif|webp|woff2?|lock|zip)$/.test(f) ||
      /pnpm-lock/.test(f) ||
      /^contracts[\\/]+lib/.test(f)
    ) continue;

    const filename = f.split(/[\\/]/).pop();
    // Local environment files are configuration, not source.
    // .env.example remains included in the security scan.
    const isLocalEnv = /^\.env(?:\.|$)/.test(filename) && filename !== ".env.example";

    if (isLocalEnv) continue;

    const content = read(f);

    for (const m of content.matchAll(
      /(PRIVATE_KEY|_KEY)\s*=\s*(0x[0-9a-fA-F]{64})\b/g
    )) {
      if (
        !PUBLIC_TEST_KEYS.some((k) =>
          lower(m[2]).includes(k)
        )
      ) {
        hits.push(`${f}: ${m[1]}=0x…`);
      }
    }

    for (const m of content.matchAll(
      /AIza[0-9A-Za-z_-]{30,}|sk-[A-Za-z0-9]{24,}/g
    )) {
      hits.push(`${f}: ${m[0].slice(0, 8)}…`);
    }
  }

  add(
    "hygiene",
    "no private keys or API keys in source",
    hits.length === 0 ? "PASS" : "FAIL",
    hits.slice(0, 4).join(" | ")
  );

  // Keep the tracked environment-file check separate.
  // const trackedEnv = execFileSync(
  //   "git",
  //   ["ls-files"],
  //   { encoding: "utf8" }
  // )
  //   .split("\n")
  //   .filter((f) =>
  //     /(^|\/)\.env(?:$|\.)/.test(f) &&
  //     !/(^|\/)\.env\.example$/.test(f)
  //   );

  // add(
  //   "hygiene",
  //   "no environment files tracked except .env.example",
  //   trackedEnv.length === 0 ? "PASS" : "FAIL",
  //   trackedEnv.join(", ")
  // );

  const leftovers = ["tmp", ".marscode"]
    .filter(existsSync)
    .concat(
      existsSync("src")
        ? readdirSync("src")
            .filter((f) => f.startsWith("zz_tmp"))
            .map((f) => `src/${f}`)
        : []
    );

  add(
    "hygiene",
    "no stray temp or editor folders",
    leftovers.length === 0 ? "PASS" : "WARN",
    leftovers.join(", ")
  );

  add(
    "hygiene",
    ".env.smoke is git-ignored",
    /\.env/.test(read(".gitignore")) ? "PASS" : "WARN",
    "the smoke test uses a throwaway key; keep it out of git"
  );
}

// ------------------------------------------------------------------------------------------ summary
const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\n${count("PASS")} passed, ${count("WARN")} warning(s), ${count("FAIL")} failed, ${count("SKIP")} skipped\n`);
for (const r of results.filter((r) => r.status === "FAIL")) console.log(`  FAIL  [${r.area}] ${r.check}${r.detail ? `: ${r.detail}` : ""}`);
for (const r of results.filter((r) => r.status === "WARN")) console.log(`  WARN  [${r.area}] ${r.check}${r.detail ? `: ${r.detail}` : ""}`);
console.log("");
process.exit(count("FAIL") > 0 ? 1 : 0);
