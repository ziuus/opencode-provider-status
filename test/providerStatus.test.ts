import test from "node:test";
import assert from "node:assert/strict";
import {
  formatDuration,
  enrichStatusWithMetrics,
  formatProviderStatusTable,
} from "../dist/index.js";

test("Provider Status & Response Time Metrics", async (t) => {
  await t.test("formats duration strings correctly", () => {
    assert.equal(formatDuration(null), "—");
    assert.equal(formatDuration(undefined), "—");
    assert.equal(formatDuration(42), "42ms");
    assert.equal(formatDuration(450.4), "450ms");
    assert.equal(formatDuration(1500), "1.50s");
    assert.equal(formatDuration(2340), "2.34s");
  });

  await t.test("enriches provider status with response time metrics", () => {
    const mockRaw = {
      nvidia: {
        name: "nvidia",
        available: true,
        metadata: { latency_ms: 65, note: "connected" },
      },
      google: {
        name: "google",
        available: false,
        metadata: { note: "no key file" },
      },
      groq: {
        name: "groq",
        available: true,
        metadata: { latency_ms: 28, note: "ready" },
      },
      _total_models: 32,
    };

    const enriched = enrichStatusWithMetrics(mockRaw, 120);

    // Checks response time enrichment
    assert.equal(enriched.nvidia.responseTimeMs, 65);
    assert.equal(enriched.nvidia.responseTime, "65ms");

    assert.equal(enriched.groq.responseTimeMs, 28);
    assert.equal(enriched.groq.responseTime, "28ms");

    assert.equal(enriched.google.responseTimeMs, null);
    assert.equal(enriched.google.responseTime, "—");

    // Identifies fastest provider
    assert.ok(enriched._fastest_provider);
    assert.equal(enriched._fastest_provider.name, "groq");
    assert.equal(enriched._fastest_provider.responseTimeMs, 28);
    assert.equal(enriched._fastest_provider.responseTime, "28ms");
    assert.equal(enriched._check_duration_ms, 120);
  });

  await t.test("formats clean CLI table containing Response Time column", () => {
    const mockEnriched = {
      nvidia: {
        name: "nvidia",
        available: true,
        quota_pct: 100,
        responseTimeMs: 45,
        responseTime: "45ms",
        metadata: { note: "connected, 32 models" },
      },
      ollama: {
        name: "ollama",
        available: false,
        quota_pct: null,
        responseTime: "—",
        metadata: { note: "daemon not running" },
      },
      _fastest_provider: {
        name: "nvidia",
        responseTimeMs: 45,
        responseTime: "45ms",
      },
      _check_duration_ms: 150,
    };

    const table = formatProviderStatusTable(mockEnriched);
    assert.ok(table.includes("Provider"));
    assert.ok(table.includes("Status"));
    assert.ok(table.includes("Response Time"));
    assert.ok(table.includes("nvidia"));
    assert.ok(table.includes("45ms"));
    assert.ok(table.includes("🟢 UP"));
    assert.ok(table.includes("🔴 DOWN"));
    assert.ok(table.includes("Lowest reported probe latency: nvidia (45ms)"));
  });
});
