import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const CONFIG_PATH = path.join(os.homedir(), ".config", "tavily", "config.json");
const API_URL = "https://api.tavily.com/search";

interface TavilyConfig {
  api_key?: string;
}

interface TavilyResult {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
  published_date?: string;
}

function loadApiKey(): string {
  const envKey = process.env.TAVILY_API_KEY?.trim();
  if (envKey) return envKey;

  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as TavilyConfig;
    if (cfg.api_key?.trim()) return cfg.api_key.trim();
  } catch {
    // ignore; handled below
  }

  throw new Error(
    `Tavily API key not configured. Set TAVILY_API_KEY or create ${CONFIG_PATH} with {"api_key":"tvly-..."}. Do not commit this secret.`
  );
}

function compactText(value: unknown, max = 500): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function normalizeQueries(params: { query?: string; queries?: string[] }): string[] {
  const items = [params.query, ...(params.queries ?? [])]
    .map((q) => String(q ?? "").trim())
    .filter(Boolean);
  const deduped = [...new Set(items)];
  if (!deduped.length) throw new Error("Provide query or queries.");
  if (deduped.length > 3) {
    throw new Error("Too many Tavily queries. Merge related topics into one concise query; max 3 queries per tool call to protect the free quota.");
  }
  return deduped;
}

async function callTavily(apiKey: string, body: Record<string, unknown>, signal?: AbortSignal) {
  const res = await fetch(API_URL, {
    method: "POST",
    signal,
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.error || data?.detail || data?.message || text || res.statusText;
    throw new Error(`Tavily API failed (HTTP ${res.status}): ${msg}`);
  }
  return data;
}

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "tavily_search",
    label: "Tavily Search",
    description:
      "High-quality web search via Tavily. Use sparingly: merge related questions into one concise query, use basic depth and small max_results by default, and cite returned URLs. Secrets are read only from TAVILY_API_KEY or ~/.config/tavily/config.json.",
    promptSnippet:
      "Use Tavily only when high-quality fresh web search is needed. Before calling, combine related search intent into the fewest concise queries and keep max_results small to avoid exceeding the monthly free quota.",
    parameters: Type.Object({
      query: Type.Optional(Type.String({
        description: "Single concise search query. Prefer this over multiple queries to save quota.",
      })),
      queries: Type.Optional(Type.Array(Type.String(), {
        description: "Optional related queries. Each query may consume Tavily quota; max 3. Prefer merging into one query.",
      })),
      max_results: Type.Optional(Type.Number({
        description: "Results per query. Default 5; keep small to save tokens/quota.",
        minimum: 1,
        maximum: 10,
      })),
      search_depth: Type.Optional(Type.Union([
        Type.Literal("basic"),
        Type.Literal("advanced"),
      ], {
        description: "Default basic. Use advanced only when basic is insufficient; advanced may consume more quota.",
      })),
      topic: Type.Optional(Type.Union([
        Type.Literal("general"),
        Type.Literal("news"),
        Type.Literal("finance"),
      ], {
        description: "Search topic. Default general; use news/finance only when appropriate.",
      })),
      days: Type.Optional(Type.Number({
        description: "For news-style recency filtering when supported by Tavily.",
        minimum: 1,
        maximum: 30,
      })),
      include_answer: Type.Optional(Type.Boolean({
        description: "Ask Tavily for a short synthesized answer. Default true.",
      })),
      include_domains: Type.Optional(Type.Array(Type.String(), {
        description: "Optional domain allowlist, e.g. ['sec.gov','reuters.com'].",
      })),
      exclude_domains: Type.Optional(Type.Array(Type.String(), {
        description: "Optional domain blocklist.",
      })),
    }),
    async execute(_toolCallId, params, signal) {
      const apiKey = loadApiKey();
      const queries = normalizeQueries(params as { query?: string; queries?: string[] });
      const maxResults = Math.max(1, Math.min(10, Number((params as any).max_results ?? 5)));
      const searchDepth = (params as any).search_depth ?? "basic";
      const topic = (params as any).topic ?? "general";
      const includeAnswer = (params as any).include_answer ?? true;

      const responses = [];
      for (const q of queries) {
        const body: Record<string, unknown> = {
          query: q,
          max_results: maxResults,
          search_depth: searchDepth,
          topic,
          include_answer: includeAnswer,
          include_raw_content: false,
          include_images: false,
        };
        if ((params as any).days) body.days = (params as any).days;
        if ((params as any).include_domains?.length) body.include_domains = (params as any).include_domains;
        if ((params as any).exclude_domains?.length) body.exclude_domains = (params as any).exclude_domains;
        responses.push({ query: q, response: await callTavily(apiKey, body, signal) });
      }

      const seen = new Set<string>();
      const results: Array<TavilyResult & { query: string }> = [];
      const answers: Array<{ query: string; answer: string }> = [];
      for (const { query, response } of responses) {
        if (response.answer) answers.push({ query, answer: compactText(response.answer, 1200) });
        for (const r of (response.results ?? []) as TavilyResult[]) {
          const url = String(r.url ?? "");
          if (!url || seen.has(url)) continue;
          seen.add(url);
          results.push({
            query,
            title: compactText(r.title, 160),
            url,
            content: compactText(r.content, 700),
            score: r.score,
            published_date: r.published_date,
          });
        }
      }

      const payload = {
        source: "tavily",
        quota_note: `Tavily used ${queries.length} query/query-like request(s). Prefer one merged concise query and small max_results to preserve the free monthly quota.`,
        query_count: queries.length,
        search_depth: searchDepth,
        topic,
        answers,
        results,
      };

      return {
        content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
        details: payload,
      };
    },
  });

  pi.registerCommand("tavily-status", {
    description: "Check whether Tavily search API key is configured (does not reveal the key).",
    handler: async (_args, ctx) => {
      try {
        loadApiKey();
        ctx.ui.notify("Tavily API key is configured.", "success");
      } catch (err) {
        ctx.ui.notify(err instanceof Error ? err.message : String(err), "warn");
      }
    },
  });
}
