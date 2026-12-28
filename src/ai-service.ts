import { parse as parseYaml } from "yaml";
import { buildJournalPlan } from "./planner.js";
import { type RawJournalConfig, resolveConfig } from "./schema.js";

export const MAX_YAML_BYTES = 128 * 1024; // 128 KB cap to stay well inside free-tier KV limits
export const CONFIG_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
export const SHORT_ID_PATTERN = /^[a-z0-9]{6,16}$/;
export const MCP_PROTOCOL_VERSION = "2025-03-26";

export interface ConfigStore {
  get(id: string): Promise<string | null>;
  put(id: string, yaml: string, ttlSeconds: number): Promise<void>;
}

export interface ConfigSummary {
  paper: string;
  width_mm: number;
  height_mm: number;
  page_mode: string;
  year: number;
  start_date: string;
  end_date: string;
  total_pages: number;
  folded_sheets: number;
  sample_page_names: string[];
  warning_count: number;
  warnings: string[];
}

export type ValidationResult =
  | { ok: true; summary: ConfigSummary }
  | { ok: false; error: string; code: "too_large" | "invalid_yaml" | "invalid_config" };

export type SaveConfigResult =
  | { ok: true; id: string; preview_url: string; summary: ConfigSummary }
  | { ok: false; error: string; code: "too_large" | "invalid_yaml" | "invalid_config" };

export interface McpContext {
  store: ConfigStore;
  workbenchUrl: string;
  guideMarkdown: string;
  presets: Record<string, string>;
}

export interface McpHttpResponse {
  status: number;
  body?: unknown;
}

const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // unambiguous lowercase alphanumeric

export function generateShortId(length = 8): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += ID_ALPHABET[bytes[i]! % ID_ALPHABET.length];
  }
  return out;
}

export function isValidShortId(id: string): boolean {
  return SHORT_ID_PATTERN.test(id);
}

export function buildPreviewUrl(workbenchUrl: string, id: string): string {
  const base = workbenchUrl.endsWith("/") ? workbenchUrl : `${workbenchUrl}/`;
  const url = new URL(base);
  url.searchParams.set("id", id);
  return url.toString();
}

export function validateYamlConfig(yamlText: string): ValidationResult {
  const byteLength = new TextEncoder().encode(yamlText).byteLength;
  if (byteLength === 0) {
    return { ok: false, code: "invalid_yaml", error: "YAML config is empty." };
  }
  if (byteLength > MAX_YAML_BYTES) {
    return {
      ok: false,
      code: "too_large",
      error: `YAML config is ${byteLength} bytes, exceeding the ${MAX_YAML_BYTES}-byte limit.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(yamlText, { merge: true });
  } catch (err) {
    return {
      ok: false,
      code: "invalid_yaml",
      error: `YAML syntax error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      code: "invalid_config",
      error: "Top-level YAML document must be a mapping/object.",
    };
  }

  try {
    const config = resolveConfig(parsed as RawJournalConfig);
    const plan = buildJournalPlan(config);
    const totalPages = plan.units.reduce((acc, u) => acc + (u.kind === "spread" ? 2 : 1), 0);
    const samplePageNames = plan.units.slice(0, 12).map((u) => u.bookmark);
    const allWarnings = plan.warnings ?? [];
    const uniqueWarnings = Array.from(new Set(allWarnings.map((w) => w.message))).slice(0, 5);

    return {
      ok: true,
      summary: {
        paper: plan.paper.preset,
        width_mm: plan.paper.width_mm,
        height_mm: plan.paper.height_mm,
        page_mode: plan.paper.page_mode,
        year: plan.meta.year,
        start_date: plan.meta.start_date,
        end_date: plan.meta.end_date,
        total_pages: totalPages,
        folded_sheets: Math.ceil(totalPages / 4),
        sample_page_names: samplePageNames,
        warning_count: allWarnings.length,
        warnings: uniqueWarnings,
      },
    };
  } catch (err) {
    return {
      ok: false,
      code: "invalid_config",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function saveValidatedConfig(
  store: ConfigStore,
  workbenchUrl: string,
  yamlText: string,
): Promise<SaveConfigResult> {
  const validation = validateYamlConfig(yamlText);
  if (!validation.ok) return validation;

  const id = generateShortId(8);
  await store.put(id, yamlText, CONFIG_TTL_SECONDS);

  return {
    ok: true,
    id,
    preview_url: buildPreviewUrl(workbenchUrl, id),
    summary: validation.summary,
  };
}

const MCP_TOOLS = [
  {
    name: "get_guide",
    description:
      "Read the JournalGrid Universal Tabular YAML specification (AI_GUIDE.md). Always call this before writing a new JournalGrid YAML config from scratch.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "get_preset",
    description:
      "Fetch a working starter JournalGrid v2 YAML preset ('weekly-slim', 'hobonichi-5year', or 'grid-fit-demo' for the 2-sheet A4 Print & Creep calibration test) to adapt instead of writing YAML from scratch.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Preset name: 'weekly-slim' (default), 'hobonichi-5year', or 'grid-fit-demo'.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "validate_and_preview",
    description:
      "Validate a JournalGrid YAML config against the real schema and planner. If invalid, returns the exact error so you can fix and retry before replying. If valid, stores it under a short ID (30-day TTL) and returns a clickable live preview URL for the user.",
    inputSchema: {
      type: "object",
      properties: {
        yaml: {
          type: "string",
          description: "The complete JournalGrid YAML configuration string.",
        },
      },
      required: ["yaml"],
      additionalProperties: false,
    },
  },
  {
    name: "get_config",
    description:
      "Load a previously saved JournalGrid YAML config by its short ID (e.g. 'a8f2k9x1') so you can make iterative edits without asking the user to paste the whole YAML.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "The short config ID shared by the user or returned by validate_and_preview.",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
] as const;

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcOk(id: string | number | null | undefined, result: unknown): McpHttpResponse {
  return {
    status: 200,
    body: {
      jsonrpc: "2.0",
      id: id ?? null,
      result,
    },
  };
}

function rpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
): McpHttpResponse {
  return {
    status: 200,
    body: {
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code, message },
    },
  };
}

function toolText(text: string, isError = false): Record<string, unknown> {
  return isError
    ? { content: [{ type: "text", text }], isError: true }
    : { content: [{ type: "text", text }] };
}

export async function handleMcpRequest(
  rawBody: unknown,
  ctx: McpContext,
): Promise<McpHttpResponse> {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return rpcError(null, -32600, "Invalid JSON-RPC request object.");
  }

  const req = rawBody as JsonRpcRequest;
  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return rpcError(req.id, -32600, "Invalid JSON-RPC 2.0 payload.");
  }

  // Notifications have no id and expect 202 Accepted with no body
  if (req.method.startsWith("notifications/")) {
    return { status: 202 };
  }

  switch (req.method) {
    case "initialize": {
      const clientVersion =
        typeof req.params?.protocolVersion === "string"
          ? req.params.protocolVersion
          : MCP_PROTOCOL_VERSION;
      return rpcOk(req.id, {
        protocolVersion: clientVersion,
        capabilities: {
          tools: {},
        },
        serverInfo: {
          name: "journal-grid-mcp",
          version: "0.1.0",
        },
        instructions:
          "Use get_guide and get_preset to understand JournalGrid's Universal Tabular YAML format. Always call validate_and_preview before replying to the user, fix any validation errors automatically, and share the clickable preview_url and short config ID with the user.",
      });
    }

    case "ping":
      return rpcOk(req.id, {});

    case "tools/list":
      return rpcOk(req.id, { tools: MCP_TOOLS });

    case "tools/call": {
      const name = typeof req.params?.name === "string" ? req.params.name : "";
      const args =
        req.params?.arguments && typeof req.params.arguments === "object"
          ? (req.params.arguments as Record<string, unknown>)
          : {};

      if (name === "get_guide") {
        const preamble = [
          "WORKFLOW: Draft valid JournalGrid YAML based on this spec, then ALWAYS call `validate_and_preview` to verify it and generate a clickable preview link for the user. If `validate_and_preview` returns an error, fix the YAML and retry before answering the user.",
          "",
        ].join("\n");
        return rpcOk(req.id, toolText(preamble + ctx.guideMarkdown));
      }

      if (name === "get_preset") {
        const requested = typeof args.name === "string" && args.name.trim() ? args.name.trim() : "weekly-slim";
        const yamlText = ctx.presets[requested];
        if (!yamlText) {
          const available = Object.keys(ctx.presets).join(", ");
          return rpcOk(
            req.id,
            toolText(`Unknown preset "${requested}". Available presets: ${available}`, true),
          );
        }
        return rpcOk(req.id, toolText(yamlText));
      }

      if (name === "validate_and_preview") {
        const yamlText = typeof args.yaml === "string" ? args.yaml : "";
        const saved = await saveValidatedConfig(ctx.store, ctx.workbenchUrl, yamlText);
        if (!saved.ok) {
          return rpcOk(
            req.id,
            toolText(
              `Validation failed (${saved.code}): ${saved.error}\n\nFix the YAML and call validate_and_preview again.`,
              true,
            ),
          );
        }

        const s = saved.summary;
        const lines = [
          "Valid JournalGrid config saved!",
          `Preview URL: ${saved.preview_url}`,
          `Config ID: ${saved.id} (expires in 30 days)`,
          `Paper: ${s.paper} (${s.width_mm}x${s.height_mm}mm, ${s.page_mode})`,
          `Dates: ${s.start_date} to ${s.end_date} (${s.total_pages} pages total)`,
          `First pages: ${s.sample_page_names.join(", ")}`,
        ];
        if (s.warning_count > 0) {
          lines.push(
            `Warnings (${s.warning_count} total): ${s.warnings.join(" | ")}`,
          );
        }
        return rpcOk(req.id, toolText(lines.join("\n")));
      }

      if (name === "get_config") {
        const id = typeof args.id === "string" ? args.id.trim().toLowerCase() : "";
        if (!isValidShortId(id)) {
          return rpcOk(
            req.id,
            toolText(`Invalid config ID "${id}". Expected 6-16 lowercase letters/digits.`, true),
          );
        }
        const yamlText = await ctx.store.get(id);
        if (!yamlText) {
          return rpcOk(
            req.id,
            toolText(`Config ID "${id}" was not found (it may have expired after 30 days).`, true),
          );
        }
        return rpcOk(req.id, toolText(yamlText));
      }

      return rpcError(req.id, -32602, `Unknown tool: ${name}`);
    }

    default:
      return rpcError(req.id, -32601, `Method not found: ${req.method}`);
  }
}
