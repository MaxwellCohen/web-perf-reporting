// Makes the Void build deployable with plain wrangler (Cloudflare Workers Builds).
// `void deploy` runs its own build and does not use this script.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { toWranglerConfig } from "./wrangler-config.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const generated = resolve(root, "dist/ssr/wrangler.json");
const pointer = resolve(root, ".wrangler/deploy/config.json");

if (!existsSync(generated)) {
  throw new Error(`Expected build output at ${generated}`);
}

const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

const migrationsDir = relative(dirname(generated), resolve(root, "db/migrations"));
writeJson(generated, toWranglerConfig(JSON.parse(readFileSync(generated, "utf8")), migrationsDir));

// Without this pointer a bare `wrangler deploy` finds no config, runs auto-setup
// and breaks the Void build.
mkdirSync(dirname(pointer), { recursive: true });
writeJson(pointer, { configPath: relative(dirname(pointer), generated) });

// Vite also emits output for the `cf` CLI, and wrangler refuses to deploy while it exists.
rmSync(resolve(root, ".cloudflare/output"), { recursive: true, force: true });

console.log(`Prepared ${relative(root, generated)} for wrangler`);
