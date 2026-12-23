/**
 * Isolated resources for `wrangler preview` (non-production branch builds).
 * They live here because Void rejects `cloudflare.previews` in void.config.ts.
 * Every production binding needs an entry, or the build fails.
 */
export const previews = {
  kv_namespaces: [{ binding: "KV", id: "40c6d96ec7d14fc4871a056b58c43441" }],
  d1_databases: [{ binding: "DB", database_id: "7401df6e-b3f2-41bc-a6d3-792817284e9d" }],
  r2_buckets: [{ binding: "RESULTS_BUCKET", bucket_name: "api-results-preview" }],
  queues: {
    producers: [
      { binding: "QUEUE_CRUX", queue: "crux-preview" },
      { binding: "QUEUE_PAGESPEED", queue: "pagespeed-preview" },
    ],
  },
};

/** Maps each storage or queue binding to the resource it points at. */
function resources(config) {
  return new Map([
    ...(config.kv_namespaces ?? []).map((b) => [b.binding, b.id]),
    ...(config.d1_databases ?? []).map((b) => [b.binding, b.database_id]),
    ...(config.r2_buckets ?? []).map((b) => [b.binding, b.bucket_name]),
    ...(config.queues?.producers ?? []).map((b) => [b.binding, b.queue]),
  ]);
}

/**
 * Turns Void's generated config into one that wrangler can deploy.
 * `migrationsDir` is relative to the generated config; Void writes it relative
 * to the project root, where `wrangler d1 migrations apply` would not find it.
 */
export function toWranglerConfig(built, migrationsDir) {
  const production = resources(built);
  const preview = resources(previews);
  for (const [binding, resource] of production) {
    if (!preview.has(binding)) {
      throw new Error(`Add a preview resource for ${binding} in scripts/wrangler-config.mjs`);
    }
    if (preview.get(binding) === resource) {
      throw new Error(`Preview binding ${binding} points at the production resource`);
    }
  }
  return {
    ...built,
    d1_databases: (built.d1_databases ?? []).map((db) => ({ ...db, migrations_dir: migrationsDir })),
    previews,
  };
}
