/**
 * Web search for a boxed pi: Brave Search, with the API key kept on the host.
 *
 * The extension is copied into the box's `pi/extensions/`, where pi auto-discovers it (added on
 * 2026-12 by the same profile). It never holds the real token. The profile's `[egress.brave]` route
 * gives the process a placeholder in `BRAVE_SEARCH_TOKEN`, this file sends that placeholder in
 * `X-Subscription-Token`, and Box's gateway swaps in the real key on the wire. Measured against
 * api.search.brave.com: `HTTP 200` with real results.
 *
 * The host's own `@e9n/pi-brave-search` package is not used inside the box: it reads its key from
 * settings.json (which this profile does not copy the apiKey of, and which holds a literal key), and
 * its npm package is not installed in the box's agent directory.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const ENDPOINT = "https://api.search.brave.com/res/v1/web/search";

function text(value: string) {
  return { content: [{ type: "text" as const, text: value }], details: {} };
}

interface BraveResult {
  title?: string;
  url?: string;
  description?: string;
  age?: string;
}

interface BraveResponse {
  web?: { results?: BraveResult[] };
  error?: { detail?: string; code?: string };
}

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "search",
    label: "Web Search",
    description:
      "Search the web using Brave Search. Returns titles, URLs and descriptions for each result. " +
      "Use this to find current information, documentation, news, or answers to questions.",
    parameters: Type.Object({
      query: Type.String({ description: "Search query" }),
      count: Type.Optional(
        Type.Number({ description: "Number of results (1-20, default 5)", minimum: 1, maximum: 20 }),
      ),
    }),

    async execute(_toolCallId, params) {
      const token = process.env["BRAVE_SEARCH_TOKEN"];
      if (token === undefined || token === "") {
        return text(
          "Brave Search is not configured in this box: BRAVE_SEARCH_TOKEN is unset. The profile needs " +
            "the [egress.brave] route with keychain://brave-search, and the keychain item must exist.",
        );
      }
      const count = Math.min(20, Math.max(1, params.count ?? 5));
      const url = `${ENDPOINT}?${new URLSearchParams({ q: params.query, count: String(count) }).toString()}`;

      let res: Response;
      try {
        res = await fetch(url, {
          headers: { Accept: "application/json", "X-Subscription-Token": token },
        });
      } catch (error) {
        return text(`Search error: ${(error as Error).message}`);
      }
      if (!res.ok) {
        const body = await res.text();
        let detail = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(body) as BraveResponse;
          detail = parsed.error?.detail ?? parsed.error?.code ?? detail;
        } catch {
          /* not JSON - keep the status */
        }
        return text(`Search error: ${detail}`);
      }
      const data = (await res.json()) as BraveResponse;
      const results = data.web?.results ?? [];
      if (results.length === 0) return text(`No results found for: ${params.query}`);
      const formatted = results
        .map((r, i) => {
          let entry = `${i + 1}. **${r.title ?? ""}**\n   ${r.url ?? ""}\n   ${r.description ?? ""}`;
          if (r.age) entry += `\n   _${r.age}_`;
          return entry;
        })
        .join("\n\n");
      return text(`Search results for "${params.query}" (${results.length} results):\n\n${formatted}`);
    },
  });
}
