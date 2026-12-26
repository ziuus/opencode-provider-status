import { tool, type PluginInput, type Hooks } from "@opencode-ai/plugin";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";

const execFileAsync = promisify(execFile);
const PROVIDER_STATUS_SCRIPT = join(homedir(), "bin", "provider-status");

export interface ProviderMetadata {
  note: string;
  latency_ms?: number;
  latency_source?: "helper_reported";
}

export interface ProviderInfo {
  name: string;
  available: boolean | null;
  models: string[];
  quota_left: number | null;
  quota_pct: number | null;
  responseTimeMs: number | null;
  responseTime: string;
  billing_verified: false;
  error: string | null;
  metadata: ProviderMetadata;
}

export interface EnrichedProviderStatus {
  [key: string]: any;
  _check_duration_ms?: number;
  _fastest_provider?: {
    name: string;
    responseTimeMs: number;
    responseTime: string;
    metric_scope: "reported_probe_latency";
  } | null;
  _billing_verified: false;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonnegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function formatDuration(ms: number | null | undefined): string {
  if (nonnegative(ms) === null) return "—";
  if (ms! < 1000) return `${Math.round(ms!)}ms`;
  return `${(ms! / 1000).toFixed(2)}s`;
}

function providerKey(key: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(key) &&
    !["error", "message", "status", "constructor", "prototype"].includes(key);
}

function normalizeProvider(key: string, raw: unknown): ProviderInfo | null {
  if (!record(raw) || !["available", "models", "quota_left", "quota_pct", "responseTimeMs", "metadata"].some(k => Object.hasOwn(raw, k))) {
    return null;
  }
  const reportedError = raw.error !== undefined && raw.error !== null && raw.error !== "";
  const metadata = record(raw.metadata) ? raw.metadata : {};
  const suppliedMs = nonnegative(metadata.latency_ms) ?? nonnegative(raw.responseTimeMs);
  const latency = suppliedMs === null ? null : Math.round(suppliedMs);
  const quotaLeft = nonnegative(raw.quota_left);
  const percent = nonnegative(raw.quota_pct);
  const quotaPct = percent !== null && percent <= 100 ? percent : null;
  const available = raw.available === false ? false : raw.available === true && !reportedError ? true : null;
  const models = Array.isArray(raw.models)
    ? [...new Set(raw.models.filter((m): m is string =>
        typeof m === "string" && m.trim().length > 0 && m.length <= 200 && !/[\x00-\x1f\x7f]/.test(m)))].slice(0, 1000)
    : [];
  const note = available === true ? "Helper reported available" :
    available === false ? "Helper reported unavailable" :
    "Availability unknown or conflicting";
  // Only structured status fields are preserved. Do not echo arbitrary
  // diagnostics, metadata, environment values or helper output.
  return {
    name: key, available, models,
    quota_left: quotaLeft, quota_pct: quotaPct,
    responseTimeMs: latency, responseTime: formatDuration(latency),
    billing_verified: false,
    error: reportedError ? "Helper reported a provider error" : null,
    metadata: {
      note,
      ...(latency === null ? {} : { latency_ms: latency, latency_source: "helper_reported" as const }),
    },
  };
}

export function enrichStatusWithMetrics(
  rawStatus: Record<string, unknown>,
  totalDurationMs: number
): EnrichedProviderStatus {
  const enriched: EnrichedProviderStatus = Object.create(null);
  let fastest: EnrichedProviderStatus["_fastest_provider"] = null;
  if (record(rawStatus)) {
    for (const key of Object.keys(rawStatus).filter(providerKey)) {
      const p = normalizeProvider(key, rawStatus[key]);
      if (!p) continue;
      enriched[key] = p;
      // A local helper can report a probe duration, not model inference speed.
      // Never manufacture individual timings from the total wrapper duration.
      if (p.available === true && p.responseTimeMs !== null &&
          (!fastest || p.responseTimeMs < fastest.responseTimeMs)) {
        fastest = {
          name: key, responseTimeMs: p.responseTimeMs, responseTime: p.responseTime,
          metric_scope: "reported_probe_latency",
        };
      }
    }
    const totalModels = nonnegative(rawStatus._total_models);
    if (totalModels !== null && Number.isInteger(totalModels)) enriched._total_models = totalModels;
  }
  enriched._check_duration_ms = Math.round(nonnegative(totalDurationMs) ?? 0);
  enriched._fastest_provider = fastest;
  enriched._billing_verified = false;
  return enriched;
}

export function formatProviderStatusTable(status: Record<string, unknown>): string {
  // Normalize again rather than trusting a caller-supplied fastest/provider
  // label or arbitrary string used in a Markdown table.
  const normalized = enrichStatusWithMetrics(status, nonnegative(status?._check_duration_ms) ?? 0);
  const providerKeys = Object.keys(normalized).filter(providerKey);
  if (providerKeys.length === 0) return "No provider status available.";
  const rows = providerKeys.map(key => {
    const p = normalized[key] as ProviderInfo;
    return {
      provider: key,
      status: p.available === true ? "🟢 UP" : p.available === false ? "🔴 DOWN" : "⚪ UNKNOWN",
      quota: p.quota_pct !== null ? `${p.quota_pct}%` :
        p.quota_left !== null ? String(p.quota_left) : "Unknown",
      responseTime: p.responseTime,
      note: p.metadata.note,
    };
  });
  const pad = (str: string, len: number) => str.padEnd(len, " ");
  const colWidths = {
    provider: Math.max(10, ...rows.map(r => r.provider.length)),
    status: Math.max(9, ...rows.map(r => r.status.length)),
    quota: Math.max(7, ...rows.map(r => r.quota.length)),
    responseTime: Math.max(13, ...rows.map(r => r.responseTime.length)),
    note: Math.max(8, ...rows.map(r => r.note.length)),
  };
  const header = `| ${pad("Provider", colWidths.provider)} | ${pad("Status", colWidths.status)} | ${pad("Quota", colWidths.quota)} | ${pad("Response Time", colWidths.responseTime)} | ${pad("Notes", colWidths.note)} |`;
  const separator = `|-${"-".repeat(colWidths.provider)}-|-${"-".repeat(colWidths.status)}-|-${"-".repeat(colWidths.quota)}-|-${"-".repeat(colWidths.responseTime)}-|-${"-".repeat(colWidths.note)}-|`;
  const lines = [header, separator];
  for (const r of rows) {
    lines.push(`| ${pad(r.provider, colWidths.provider)} | ${pad(r.status, colWidths.status)} | ${pad(r.quota, colWidths.quota)} | ${pad(r.responseTime, colWidths.responseTime)} | ${pad(r.note, colWidths.note)} |`);
  }
  lines.push("");
  if (normalized._fastest_provider) {
    lines.push(`⚡ Lowest reported probe latency: ${normalized._fastest_provider.name} (${normalized._fastest_provider.responseTime})`);
  }
  if (normalized._check_duration_ms) {
    lines.push(`⏱ Total helper execution time: ${formatDuration(normalized._check_duration_ms)}`);
  }
  lines.push("Helper-reported status only; billing/free access is not verified.");
  return lines.join("\n");
}

function noResult(message: string, attempted: boolean, duration: number, format: "json" | "table"): string {
  if (format === "table") return message;
  return JSON.stringify({
    error: message,
    _probe_attempted: attempted,
    _check_duration_ms: Math.round(nonnegative(duration) ?? 0),
    _billing_verified: false,
  }, null, 2);
}

export async function runProviderStatus(
  force: boolean = false,
  format: "json" | "table" = "json"
): Promise<string> {
  // The helper interface only documents --json. Do not promise a force
  // refresh (or additional provider access) by executing the same command.
  if (force) return noResult("Force refresh is not supported by the helper contract; no probe was run.", false, 0, format);
  const startTime = performance.now();
  try {
    // Execute exactly the user-installed helper, without shell interpolation.
    const { stdout } = await execFileAsync(PROVIDER_STATUS_SCRIPT, ["--json"], {
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
    });
    const duration = performance.now() - startTime;
    let raw: unknown;
    try { raw = JSON.parse(stdout); }
    catch { return noResult("Provider-status helper returned invalid JSON.", true, duration, format); }
    if (!record(raw)) return noResult("Provider-status helper returned invalid status data.", true, duration, format);
    const enriched = enrichStatusWithMetrics(raw, duration);
    if (!Object.keys(enriched).some(providerKey)) {
      return noResult("Provider-status helper returned no valid provider records.", true, duration, format);
    }
    enriched._probe_attempted = true;
    return format === "table" ? formatProviderStatusTable(enriched) : JSON.stringify(enriched, null, 2);
  } catch (err: unknown) {
    // Child-process errors may contain arbitrary stdout/stderr, shell paths,
    // environment details or credentials. Never return raw diagnostics.
    const error = record(err) ? err : {};
    const detail = error.code === "ENOENT" || error.code === "EACCES"
      ? "Provider-status helper is missing or not executable."
      : error.killed === true
      ? "Provider-status helper timed out or was stopped."
      : "Provider-status helper failed.";
    return noResult(detail, true, performance.now() - startTime, format);
  }
}

const plugin = async (_input: PluginInput): Promise<Hooks> => ({
  tool: {
    check_providers: tool({
      description:
        "Report availability, quota and probe timings from the user-installed provider-status helper. This helper may contact providers; only set probe=true with explicit user authorization. Results are advisory and do not verify billing/free access.",
      args: {
        probe: tool.schema.boolean().optional().default(false),
        force: tool.schema.boolean().optional().default(false),
        format: tool.schema.enum(["json", "table"]).optional().default("json"),
      },
      execute: async (args) => {
        if (args.probe !== true) {
          return noResult("No provider check performed. Explicitly authorize the local helper probe first.", false, 0, args.format ?? "json");
        }
        return runProviderStatus(args.force ?? false, args.format ?? "json");
      },
    }),
  },
});

export default plugin;
