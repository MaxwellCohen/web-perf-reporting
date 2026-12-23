import { describe, expect, it } from "vitest";
import { previews, toWranglerConfig } from "./wrangler-config.mjs";

const built = {
  name: "api",
  kv_namespaces: [{ binding: "KV", id: "prod-kv" }],
  d1_databases: [{ binding: "DB", database_id: "prod-db", migrations_dir: "./db/migrations" }],
  r2_buckets: [{ binding: "RESULTS_BUCKET", bucket_name: "prod-bucket" }],
  queues: { producers: [{ binding: "QUEUE_CRUX", queue: "crux" }] },
};

describe("toWranglerConfig", () => {
  it("adds preview resources and leaves production bindings alone", () => {
    const config = toWranglerConfig(built, "../../db/migrations");
    expect(config.previews).toEqual(previews);
    expect(config.kv_namespaces).toEqual(built.kv_namespaces);
    expect(config.d1_databases).toEqual([
      { binding: "DB", database_id: "prod-db", migrations_dir: "../../db/migrations" },
    ]);
  });

  it("rejects a production binding with no preview resource", () => {
    const config = { ...built, kv_namespaces: [{ binding: "CACHE", id: "prod-cache" }] };
    expect(() => toWranglerConfig(config, "")).toThrow("CACHE");
  });

  it("rejects a preview binding that points at production", () => {
    const config = { ...built, kv_namespaces: previews.kv_namespaces };
    expect(() => toWranglerConfig(config, "")).toThrow("production resource");
  });
});
