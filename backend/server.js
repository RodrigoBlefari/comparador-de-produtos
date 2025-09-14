// Servidor Express que integra com Claude (Anthropic) + cache DynamoDB (LocalStack)
// - POST /api/resolve { query, region?, currency? }

import "dotenv/config";
import express from "express";
import cors from "cors";
import fetch from "node-fetch";
import OpenAI from "openai";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(cors());

const openai = new OpenAI({
  apiKey: process.env.ZAI_API_KEY,
  baseURL: process.env.ZAI_BASE_URL || undefined,
  maxRetries: 2,
  timeout: 30000,
});
const MODEL = process.env.ZAI_MODEL || "gpt-4o-mini";

// SerpAPI (opcional)
const SERPAPI_KEY = process.env.SERPAPI_KEY || "";

// DynamoDB (cache)
const DDB_TABLE = process.env.DDB_TABLE || "ProductCache";
const DDB_TTL_SECONDS = Number(process.env.CACHE_TTL_SECONDS || 21600); // 6h
const AWS_REGION = process.env.AWS_REGION || "us-east-1";
const AWS_ENDPOINT =
  process.env.AWS_ENDPOINT || process.env.LOCALSTACK_URL || "";

const ddbClient = new DynamoDBClient({
  region: AWS_REGION,
  ...(AWS_ENDPOINT
    ? {
        endpoint: AWS_ENDPOINT,
        credentials: { accessKeyId: "test", secretAccessKey: "test" },
      }
    : {}),
});
const ddb = DynamoDBDocumentClient.from(ddbClient);
const DEBUG_ZAI = (process.env.DEBUG_ZAI || "1") === "1";
const COMPARE_MAX_ITEMS = Number(process.env.COMPARE_MAX_ITEMS || 4);

// --- Simple file-backed repository for CRUD (/api/products) ---
const DATA_DIR = path.join(process.cwd(), "backend", "data");
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");

function ensureDataFile() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(PRODUCTS_FILE)) fs.writeFileSync(PRODUCTS_FILE, "[]", "utf-8");
  } catch (e) {
    console.error("[CRUD] Falha ao preparar arquivo de dados", e);
  }
}

function readProducts() {
  ensureDataFile();
  try {
    const raw = fs.readFileSync(PRODUCTS_FILE, "utf-8");
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeProducts(list) {
  ensureDataFile();
  fs.writeFileSync(PRODUCTS_FILE, JSON.stringify(list, null, 2), "utf-8");
}

function validateCrudProduct(body, partial = false) {
  const errors = [];
  const p = body || {};
  function isStr(x) { return typeof x === "string" && x.trim().length > 0; }
  if (!partial) {
    if (!isStr(p.name)) errors.push("name obrigatorio");
    if (!isStr(p.category)) errors.push("category obrigatorio");
  }
  if (p.offers && !Array.isArray(p.offers)) errors.push("offers deve ser array");
  if (p.attributes && typeof p.attributes !== "object") errors.push("attributes deve ser objeto");
  return errors;
}

function newId() {
  return crypto.randomBytes(8).toString("hex");
}

// JSON Schema (essencial, pode ser expandido)
const productJsonSchema = {
  type: "object",
  required: ["name", "category", "attributes", "offers", "sources", "ai"],
  properties: {
    name: { type: "string" },
    category: { type: "string" },
    brand: { type: "string" },
    model: { type: "string" },
    description: { type: "string" },
    images: { type: "array", items: { type: "string" } },
    attributes: {
      type: "object",
      additionalProperties: {
        type: "object",
        properties: {
          valueNumber: { type: "number" },
          valueText: { type: "string" },
          unit: { type: "string" },
          source: { type: "string" },
        },
      },
    },
    attributeDefs: {
      type: "object",
      additionalProperties: {
        type: "object",
        required: ["key", "label", "type", "better"],
        properties: {
          key: { type: "string" },
          label: { type: "string" },
          type: {
            type: "string",
            enum: ["number", "string", "boolean", "enum"],
          },
          unit: { type: "string" },
          better: { type: "string", enum: ["higher", "lower", "target"] },
          targetValue: { type: "number" },
          weight: { type: "number" },
          order: { type: "number" },
          format: { type: "string" },
        },
      },
    },
    offers: {
      type: "array",
      items: {
        type: "object",
        required: ["storeName", "url", "price", "currency", "fetchedAt"],
        properties: {
          storeName: { type: "string" },
          url: { type: "string" },
          price: { type: "number" },
          currency: { type: "string" },
          fetchedAt: { type: "string" },
          availability: { type: "string" },
        },
      },
    },
    sources: {
      type: "array",
      items: {
        type: "object",
        required: ["url", "fetchedAt"],
        properties: {
          url: { type: "string" },
          title: { type: "string" },
          snippet: { type: "string" },
          fetchedAt: { type: "string" },
        },
      },
    },
    ai: {
      type: "object",
      required: ["provider", "model", "promptVersion"],
      properties: {
        provider: { type: "string" },
        model: { type: "string" },
        confidence: { type: "number" },
        promptVersion: { type: "string" },
      },
    },
  },
};

async function fetchEvidence(query) {
  const now = new Date().toISOString();
  if (!SERPAPI_KEY) {
    return { evidenceText: "", sources: [] };
  }
  try {
    const url = new URL("https://serpapi.com/search.json");
    url.searchParams.set("engine", "google");
    url.searchParams.set("q", `${query} site:.br`);
    url.searchParams.set("hl", "pt-BR");
    url.searchParams.set("gl", "br");
    url.searchParams.set("google_domain", "google.com.br");
    url.searchParams.set("location", "Brazil");
    url.searchParams.set("num", "10");
    url.searchParams.set("api_key", SERPAPI_KEY);
    const res = await fetch(url.toString());
    const data = await res.json();
    const items = (data.organic_results || []).slice(0, 12);
    const brItems = items.filter((r) => isBrazilianUrl(r.link));
    const top = brItems.slice(0, 8);
    const lines = top.map((r, i) => `(${i + 1}) ${r.title} - ${r.link}`);
    const sources = top.map((r) => ({
      url: r.link,
      title: r.title,
      snippet: r.snippet || "",
      fetchedAt: now,
    }));
    return { evidenceText: lines.join(" "), sources };
  } catch (e) {
    return { evidenceText: "", sources: [] };
  }
}

function normalize(s) {
  return (s || "").toLowerCase().normalize("NFKD").replace(/\s+/g, " ").trim();
}

function cacheKey(query, region, currency) {
  const norm = normalize(`${query}|${region}|${currency}`);
  const hash = crypto
    .createHash("sha256")
    .update(norm)
    .digest("hex")
    .slice(0, 32);
  return { pk: `q#${hash}`, sk: `v#${region}#${currency}` };
}

function hostnameFromUrl(u) {
  try {
    return new URL(u).hostname || "";
  } catch {
    return "";
  }
}

const BR_HOST_ALLOWLIST = new Set([
  "amazon.com.br",
  "mercadolivre.com.br",
  "shopee.com.br",
  "kabum.com.br",
  "magazineluiza.com.br",
  "casasbahia.com.br",
  "pontofrio.com.br",
  "extra.com.br",
  "americanas.com.br",
  "submarino.com.br",
  "terabyteshop.com.br",
  "pichau.com.br",
  "fastshop.com.br",
  "carrefour.com.br",
  "lojasrenner.com.br",
  "centauro.com.br",
]);

function isBrazilianUrl(u) {
  const host = hostnameFromUrl(u).toLowerCase();
  if (!host) return false;
  if (host.endsWith(".br")) return true;
  // Accept global hosts with explicit BR path
  try {
    const url = new URL(u);
    const path = (url.pathname || "").toLowerCase();
    if (/apple\.com$/.test(host) && /\/br\//.test(path)) return true;
    if (/samsung\.com$/.test(host) && /\/br\//.test(path)) return true;
  } catch {}
  return BR_HOST_ALLOWLIST.has(host);
}

// --- LLM JSON helpers ---
function stripCodeFences(text) {
  if (!text) return "";
  const fence = text.match(/```(?:json)?\s*([\s\s]*?)\s*```/i);
  if (fence) return fence[1];
  return text.replace(/^```|```$/g, "");
}

function toAscii(input) {
  if (typeof input !== "string") return input;
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // diacrÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â­tico
    .replace(/ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â§/g, "c")
    .replace(/ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¡/g, "C")
    .replace(
      /[ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦ÃƒÂ¢Ã¢â€šÂ¬Ã…â€œÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â]/g,
      '"'
    )
    .replace(
      /[ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¹Ãƒâ€¦Ã¢â‚¬Å“ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢]/g,
      "'"
    )
    .replace(
      /[ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã¢â‚¬Å“ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â]/g,
      "-"
    );
}

function sanitizeStringsDeep(v) {
  if (v == null) return v;
  if (typeof v === "string") return toAscii(v);
  if (Array.isArray(v)) return v.map(sanitizeStringsDeep);
  if (typeof v === "object") {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = sanitizeStringsDeep(val);
    return out;
  }
  return v;
}

function safeParseProduct(text) {
  let t = String(text || "").trim();
  t = stripCodeFences(t);
  // best effort: try direct
  try {
    return JSON.parse(t);
  } catch {}
  // try extract object boundaries
  const s = t.indexOf("{");
  const e = t.lastIndexOf("}");
  if (s >= 0 && e > s) {
    const mid = t.slice(s, e + 1);
    try {
      return JSON.parse(mid);
    } catch {}
  }
  // try ASCII + parse
  t = toAscii(t);
  try {
    return JSON.parse(t);
  } catch {}
  return {};
}

// --- Simple price enrichment from source pages (best-effort) ---
function parseBRL(text) {
  if (!text) return null;
  // Match patterns like R$ 2.999,90 or 2.999,90
  const re = /(R\$\s*)?(\d{1,3}(?:\.\d{3})*)(,\d{2})/g;
  let best = null;
  for (const m of text.matchAll(re)) {
    const num = m[2].replace(/\./g, "") + "." + m[3].slice(1);
    const val = Number(num);
    if (isFinite(val)) best = best == null ? val : Math.min(best, val);
  }
  return best;
}

async function fetchTextWithTimeout(url, ms = 5000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { "user-agent": "Mozilla/5.0" },
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

async function enrichOffersFromSources(product, now) {
  try {
    const sources = Array.isArray(product.sources) ? product.sources : [];
    const candidates = sources.filter((s) => isBrazilianUrl(s.url)).slice(0, 5);
    const found = [];
    for (const s of candidates) {
      try {
        const html = await fetchTextWithTimeout(s.url, 5000);
        const price = parseBRL(html);
        if (typeof price === "number" && isFinite(price)) {
          const host = hostnameFromUrl(s.url);
          found.push({
            storeName: host.replace(/^www\./, ""),
            url: s.url,
            price,
            currency: "BRL",
            fetchedAt: now,
          });
        }
      } catch {}
    }
    if (found.length) {
      const merged = Array.isArray(product.offers)
        ? product.offers.slice()
        : [];
      for (const o of found)
        if (!merged.find((x) => x.url === o.url)) merged.push(o);
      product.offers = merged
        .filter((o) => typeof o.price === "number" && isFinite(o.price))
        .sort((a, b) => a.price - b.price)
        .slice(0, 10);
    }
  } catch {}
}

// --- Canonical attribute catalogs (<=10 entries, ordered) ---
const CANONICAL_ATTRS = {
  smartphone: [
    {
      key: "screen_size_in",
      label: "tela",
      type: "number",
      unit: "in",
      better: "higher",
      weight: 1,
      order: 1,
      format: "0.0",
    },
    {
      key: "refresh_hz",
      label: "taxa_de_atualizacao",
      type: "number",
      unit: "Hz",
      better: "higher",
      weight: 2,
      order: 2,
    },
    {
      key: "ram_gb",
      label: "ram",
      type: "number",
      unit: "GB",
      better: "higher",
      weight: 3,
      order: 3,
    },
    {
      key: "storage_gb",
      label: "armazenamento",
      type: "number",
      unit: "GB",
      better: "higher",
      weight: 4,
      order: 4,
    },
    {
      key: "battery_mah",
      label: "bateria",
      type: "number",
      unit: "mAh",
      better: "higher",
      weight: 5,
      order: 5,
    },
    {
      key: "main_camera_mp",
      label: "camera_traseira",
      type: "number",
      unit: "MP",
      better: "higher",
      weight: 6,
      order: 6,
    },
    {
      key: "front_camera_mp",
      label: "camera_frontal",
      type: "number",
      unit: "MP",
      better: "higher",
      weight: 7,
      order: 7,
    },
    {
      key: "chipset",
      label: "chipset",
      type: "string",
      better: "higher",
      weight: 8,
      order: 8,
    },
    {
      key: "weight_g",
      label: "peso",
      type: "number",
      unit: "g",
      better: "lower",
      weight: 9,
      order: 9,
    },
    {
      key: "launch_year",
      label: "ano_lancamento",
      type: "number",
      better: "higher",
      weight: 10,
      order: 10,
    },
  ],
  tv: [
    {
      key: "screen_size_in",
      label: "tela",
      type: "number",
      unit: "in",
      better: "higher",
      weight: 1,
      order: 1,
    },
    {
      key: "panel_type",
      label: "painel",
      type: "enum",
      better: "higher",
      weight: 2,
      order: 2,
    },
    {
      key: "resolution",
      label: "resolucao",
      type: "enum",
      better: "higher",
      weight: 3,
      order: 3,
    },
    {
      key: "refresh_hz",
      label: "taxa_de_atualizacao",
      type: "number",
      unit: "Hz",
      better: "higher",
      weight: 4,
      order: 4,
    },
    {
      key: "hdr",
      label: "hdr",
      type: "boolean",
      better: "higher",
      weight: 5,
      order: 5,
    },
    {
      key: "hdmi_ports",
      label: "hdmi",
      type: "number",
      better: "higher",
      weight: 6,
      order: 6,
    },
    {
      key: "smart_os",
      label: "sistema",
      type: "string",
      better: "higher",
      weight: 7,
      order: 7,
    },
    {
      key: "power_w",
      label: "potencia",
      type: "number",
      unit: "W",
      better: "lower",
      weight: 8,
      order: 8,
    },
  ],
  gpu: [
    {
      key: "vram_gb",
      label: "vram",
      type: "number",
      unit: "GB",
      better: "higher",
      weight: 1,
      order: 1,
    },
    {
      key: "memory_type",
      label: "memoria",
      type: "enum",
      better: "higher",
      weight: 2,
      order: 2,
    },
    {
      key: "tdp_w",
      label: "tdp",
      type: "number",
      unit: "W",
      better: "lower",
      weight: 3,
      order: 3,
    },
    {
      key: "boost_mhz",
      label: "boost",
      type: "number",
      unit: "MHz",
      better: "higher",
      weight: 4,
      order: 4,
    },
    {
      key: "base_mhz",
      label: "base",
      type: "number",
      unit: "MHz",
      better: "higher",
      weight: 5,
      order: 5,
    },
    {
      key: "cuda_cores",
      label: "nucleos",
      type: "number",
      better: "higher",
      weight: 6,
      order: 6,
    },
    {
      key: "bus_bits",
      label: "barramento",
      type: "number",
      unit: "bit",
      better: "higher",
      weight: 7,
      order: 7,
    },
    {
      key: "bandwidth_gbps",
      label: "largura_banda",
      type: "number",
      unit: "GB/s",
      better: "higher",
      weight: 8,
      order: 8,
    },
  ],
  cpu: [
    {
      key: "cores",
      label: "nucleos",
      type: "number",
      better: "higher",
      weight: 1,
      order: 1,
    },
    {
      key: "threads",
      label: "threads",
      type: "number",
      better: "higher",
      weight: 2,
      order: 2,
    },
    {
      key: "base_ghz",
      label: "base",
      type: "number",
      unit: "GHz",
      better: "higher",
      weight: 3,
      order: 3,
    },
    {
      key: "boost_ghz",
      label: "boost",
      type: "number",
      unit: "GHz",
      better: "higher",
      weight: 4,
      order: 4,
    },
    {
      key: "tdp_w",
      label: "tdp",
      type: "number",
      unit: "W",
      better: "lower",
      weight: 5,
      order: 5,
    },
    {
      key: "l3_mb",
      label: "cache_l3",
      type: "number",
      unit: "MB",
      better: "higher",
      weight: 6,
      order: 6,
    },
  ],
  notebook: [
    {
      key: "screen_size_in",
      label: "tela",
      type: "number",
      unit: "in",
      better: "higher",
      weight: 1,
      order: 1,
    },
    {
      key: "cpu",
      label: "cpu",
      type: "string",
      better: "higher",
      weight: 2,
      order: 2,
    },
    {
      key: "ram_gb",
      label: "ram",
      type: "number",
      unit: "GB",
      better: "higher",
      weight: 3,
      order: 3,
    },
    {
      key: "storage_gb",
      label: "armazenamento",
      type: "number",
      unit: "GB",
      better: "higher",
      weight: 4,
      order: 4,
    },
    {
      key: "gpu",
      label: "gpu",
      type: "string",
      better: "higher",
      weight: 5,
      order: 5,
    },
    {
      key: "weight_kg",
      label: "peso",
      type: "number",
      unit: "kg",
      better: "lower",
      weight: 6,
      order: 6,
    },
    {
      key: "battery_wh",
      label: "bateria",
      type: "number",
      unit: "Wh",
      better: "higher",
      weight: 7,
      order: 7,
    },
  ],
  generic: [
    {
      key: "dimension_l_cm",
      label: "comprimento",
      type: "number",
      unit: "cm",
      better: "target",
      weight: 1,
      order: 1,
    },
    {
      key: "dimension_w_cm",
      label: "largura",
      type: "number",
      unit: "cm",
      better: "target",
      weight: 2,
      order: 2,
    },
    {
      key: "dimension_h_cm",
      label: "altura",
      type: "number",
      unit: "cm",
      better: "target",
      weight: 3,
      order: 3,
    },
    {
      key: "weight_kg",
      label: "peso",
      type: "number",
      unit: "kg",
      better: "lower",
      weight: 4,
      order: 4,
    },
  ],
};

function detectCanonicalCategory(query, modelCategory) {
  const q = toAscii(String(query || "")).toLowerCase();
  const c = toAscii(String(modelCategory || "")).toLowerCase();
  const txt = q + " " + c;
  if (/(smart ?phone|celular|iphone|android|samsung|xiaomi|motorola)/.test(txt))
    return "smartphone";
  if (/(tv|televisao|oled|qled|uhd|4k|8k)/.test(txt)) return "tv";
  if (/(gpu|placa de video|rtx|radeon|graphics)/.test(txt)) return "gpu";
  if (/(cpu|processador|ryzen|intel|core i[3579]|x3d)/.test(txt)) return "cpu";
  if (/(notebook|laptop|ultrabook|macbook)/.test(txt)) return "notebook";
  return "smartphone"; // default mais comum
}

function enforceCanonical(product, canonList, now) {
  const defs = {};
  const attrs = product.attributes || {};
  const limited = canonList.slice(0, 10);
  for (const d of limited) {
    defs[d.key] = {
      key: d.key,
      label: d.label,
      type: d.type,
      unit: d.unit,
      better: d.better,
      targetValue: d.targetValue,
      weight: d.weight,
      order: d.order,
      format: d.format,
    };
  }
  const newAttrs = {};
  for (const d of limited) {
    const a = attrs[d.key];
    if (a && typeof a === "object") newAttrs[d.key] = a;
  }
  product.attributeDefs = defs;
  product.attributes = newAttrs;
  // limita offers a 10 tambÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©m
  if (Array.isArray(product.offers))
    product.offers = product.offers.slice(0, 10);
  // fontes jÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ filtradas acima
  if (Array.isArray(product.sources))
    product.sources = product.sources.slice(0, 10);
}

async function getFromCache(query, region, currency) {
  try {
    const { pk, sk } = cacheKey(query, region, currency);
    const out = await ddb.send(
      new GetCommand({ TableName: DDB_TABLE, Key: { pk, sk } })
    );
    const item = out.Item;
    if (!item) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (item.ttl && nowSec >= item.ttl) return null;
    return item.product || null;
  } catch {
    return null;
  }
}

async function putInCache(query, region, currency, product) {
  try {
    const { pk, sk } = cacheKey(query, region, currency);
    const nowSec = Math.floor(Date.now() / 1000);
    const ttl = nowSec + DDB_TTL_SECONDS;
    await ddb.send(
      new PutCommand({
        TableName: DDB_TABLE,
        Item: { pk, sk, product, ttl, createdAt: new Date().toISOString() },
      })
    );
  } catch (err) {
    console.error(
      "[ZAI] Erro na chamada",
      err?.status || "",
      err?.message || err
    );
    try {
      const data = err?.response?.data;
      if (data)
        console.error(
          "[ZAI] Detalhes do erro:",
          typeof data === "string" ? data.slice(0, 400) : data
        );
    } catch {}
  }
}

function pickBestOffer(offers) {
  if (!Array.isArray(offers) || !offers.length) return undefined;
  const sorted = [...offers]
    .filter((o) => typeof o?.price === "number" && isFinite(o.price))
    .sort((a, b) => a.price - b.price);
  return sorted[0];
}
app.post("/api/resolve", async (req, res) => {
  try {
    const { query, region = "BR", currency = "BRL" } = req.body || {};
    const mode = String(
      req.body?.mode || req.query?.mode || "basic"
    ).toLowerCase(); // basic | full
    if (!query || typeof query !== "string") {
      return res.status(400).json({
        error:
          "query Query nÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â£o obrigatÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â³ria",
      });
    }

    const now = new Date().toISOString();

    // 1) Cache lookup
    const cached = await getFromCache(query, region, currency);
    if (cached) {
      return res.json({
        ...cached,
        cache: { hit: true, provider: "dynamodb" },
      });
    }

    const { evidenceText, sources: fetchedSourcesRaw } = await fetchEvidence(
      query
    );
    const fetchedSources = (
      Array.isArray(fetchedSourcesRaw) ? fetchedSourcesRaw : []
    ).filter((s) => isBrazilianUrl(s.url));

    const sys = [
      "voce e um extrator de dados de produtos.",
      "Responda SOMENTE JSON valido, conforme o JSON Schema fornecido.",
      "Considere APENAS lojas e fontes brasileiras (.br) e precos em BRL.",
      "NÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â£o invente URLs. Use apenas as evidencias fornecidas quando houver.",
      "Para numeros, preencha valueNumber e unit quando possivel.",
      "Ofertas: retorne as mais baratas com fetchedAt em ISO atual.",
      "Se nao houver evidencia de links, retorne um array vazio em offers.",
    ].join(" ");

    // Categoria canÃƒÆ’Ã‚Â´nica para instruir o LLM (antes do parse)
    const promptCat = detectCanonicalCategory(query, "");
    const promptCanonList =
      CANONICAL_ATTRS[promptCat] || CANONICAL_ATTRS.smartphone;

    const user = [
      `Consulta do cliente: "${query}"`,
      evidenceText
        ? " Evidencias (top resultados): " + evidenceText
        : " Sem evidencias externas fornecidas.",
      ` Regiao: ${region} | Moeda: ${currency}`,
      `  Atributos CANONICOS (${promptCat}): use SOMENTE estas chaves (<=10) e nesta ORDEM. ` +
        JSON.stringify(promptCanonList),
    ].join(" ");

    // geraÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â§ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â£o via Z.ai no bloco abaixo

    let contentText = "";

    // GeraÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â§ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â£o com Z.ai (compatÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â­vel OpenAI)
    try {
      console.log("[ZAI] Chamando chat.completions", {
        model: MODEL,
        baseURL: process.env.ZAI_BASE_URL || "(default)",
        query,
      });
      const completion = await openai.chat.completions.create(
        {
          model: MODEL,
          temperature: 0.2,
          messages: [
            {
              role: "system",
              content:
                sys +
                " Retorne SOMENTE JSON. nao inclua comentarios, markdown ou crases. use apenas ASCII (sem acentos).",
            },
            {
              role: "user",
              content:
                user + "  JSON Schema: " + JSON.stringify(productJsonSchema),
            },
          ],
        },
        { removeUndefinedValues: true, timeout: 30000 }
      );
      console.log("[ZAI] Resposta recebida", {
        id: completion?.id,
        choices: completion?.choices?.length,
        finish_reason: completion?.choices?.[0]?.finish_reason,
      });
      contentText = completion.choices?.[0]?.message?.content || contentText;
      if (DEBUG_ZAI) {
        const prev = (contentText || "").slice(0, 200);
        console.log(
          "[ZAI] contentText tamanho:",
          (contentText || "").length,
          "preview:",
          prev
        );
      }
    } catch (err) {
      console.error(
        "[ZAI] Erro na chamada",
        err?.status || "",
        err?.message || err
      );
      try {
        const data = err?.response?.data;
        if (data)
          console.error(
            "[ZAI] Detalhes do erro:",
            typeof data === "string" ? data.slice(0, 400) : data
          );
      } catch {}
    }

    let product = safeParseProduct(contentText);
    if (!product || typeof product !== "object" || Array.isArray(product)) {
      if (DEBUG_ZAI) {
        console.warn(
          "[ZAI] JSON invalido. Preview:",
          (contentText || "").slice(0, 200)
        );
      }
      product = {};
    }
    product = sanitizeStringsDeep(product);
    // Enforce atributos canonicos (max 10 e ordem fixa)
    const wantedCat = detectCanonicalCategory(query, product.category);
    const canonList = CANONICAL_ATTRS[wantedCat] || CANONICAL_ATTRS.smartphone;
    enforceCanonical(product, canonList, now);

    // PÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¾ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â³s-processamento mÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¾ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â­nimo
    product.query = product.query || query;
    product.id = product.id || "p_" + Math.random().toString(36).slice(2);
    product.createdAt = product.createdAt || now;
    product.updatedAt = now;
    product.ai = product.ai || {
      provider: "zai",
      model: MODEL,
      promptVersion: "v1",
    };

    // Mescla fontes do buscador
    const mergedSources = Array.isArray(product.sources) ? product.sources : [];
    fetchedSources.forEach((src) => {
      if (!mergedSources.find((s) => s.url === src.url))
        mergedSources.push(src);
    });
    product.sources = mergedSources;

    // Filtra fontes somente brasileiras e normaliza dados
    try {
      product.sources = (Array.isArray(product.sources) ? product.sources : [])
        .filter((s) => s && isBrazilianUrl(s.url))
        .map((s) => ({
          url: s.url,
          title: s.title || "",
          snippet: s.snippet || "",
          fetchedAt: s.fetchedAt || now,
        }))
        .filter((s, idx, arr) => arr.findIndex((x) => x.url === s.url) === idx);
    } catch {}

    // Normaliza ofertas (apenas lojas brasileiras, BRL, preÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â§o numÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©rico)
    try {
      const offersIn = Array.isArray(product.offers) ? product.offers : [];
      const offers = offersIn
        .filter((o) => o && typeof o.url === "string" && isBrazilianUrl(o.url))
        .filter((o) => typeof o.price === "number" && isFinite(o.price))
        .map((o) => {
          const host = hostnameFromUrl(o.url);
          return {
            storeName: o.storeName || host.replace(/^www\./, ""),
            url: o.url,
            price: o.price,
            currency: "BRL",
            fetchedAt: o.fetchedAt || now,
            availability: o.availability || undefined,
          };
        });
      product.offers = offers;
    } catch {}
    if (!product.offers || product.offers.length === 0) {
      try {
        await enrichOffersFromSources(product, now);
      } catch {}
    } // Garante chaves mÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â­nimas do schema
    if (!product.name || typeof product.name !== "string")
      product.name = String(query);
    if (!product.category || typeof product.category !== "string")
      product.category = "product";
    if (!product.attributes || typeof product.attributes !== "object")
      product.attributes = {};
    if (!product.attributeDefs || typeof product.attributeDefs !== "object")
      product.attributeDefs = {};

    // 2) Cache write
    await putInCache(query, region, currency, product);

    // Basic mode: return minimal info (best offer)
    if (mode !== "full") {
      const best = pickBestOffer(product.offers);
      return res.json({
        id: product.id,
        query: product.query || query,
        name: product.name,
        category: product.category,
        bestOffer: best
          ? {
              storeName: best.storeName,
              url: best.url,
              price: best.price,
              currency: best.currency,
              fetchedAt: best.fetchedAt,
            }
          : undefined,
        createdAt: product.createdAt,
        updatedAt: product.updatedAt,
        ai: product.ai,
        cache: { hit: false, provider: "dynamodb" },
      });
    }

    return res.json({
      ...product,
      cache: { hit: false, provider: "dynamodb" },
    });
  } catch (err) {
    console.error("Erro /api/resolve", err);
    return res
      .status(500)
      .json({ error: "Falha ao resolver produto", details: String(err) });
  }
});

// Comparison endpoint: resolves up to 5 items in full mode and returns array
app.post("/api/compare", async (req, res) => {
  try {
    const { items, region = "BR", currency = "BRL" } = req.body || {};
    const list = Array.isArray(items) ? items : [];
    if (list.length < 2) {
      return res.status(400).json({ error: "forneca ao menos 2 itens" });
    }
    const limited = list.slice(0, COMPARE_MAX_ITEMS);
    const base = `http://localhost:${PORT}`;
    const results = await Promise.all(
      limited.map(async (q) => {
        try {
          const r = await fetch(`${base}/api/resolve`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ query: q, region, currency, mode: "full" }),
          });
          return await r.json();
        } catch (e) {
          return {
            id: `err_${Math.random().toString(36).slice(2)}`,
            name: String(q),
            category: "product",
            attributes: {},
            attributeDefs: {},
            offers: [],
            sources: [],
            ai: { provider: "zai", model: MODEL, promptVersion: "v1" },
            error: String(e),
          };
        }
      })
    );
    return res.json({ products: results });
  } catch (err) {
    console.error("Erro /api/compare", err);
    return res
      .status(500)
      .json({ error: "Falha ao comparar", details: String(err) });
  }
});

// IA comparison endpoint: accepts full products or queries, returns structured report + commentary
app.post("/api/compare/ai", async (req, res) => {
  try {
    const {
      products: inputProducts,
      items,
      region = "BR",
      currency = "BRL",
    } = req.body || {};
    let prods = Array.isArray(inputProducts) ? inputProducts : [];
    if (!prods.length && Array.isArray(items) && items.length) {
      // fetch full products using items (queries)
      const base = `http://localhost:${PORT}`;
      const limited = items.slice(0, COMPARE_MAX_ITEMS);
      prods = await Promise.all(
        limited.map(async (q) => {
          try {
            const r = await fetch(`${base}/api/resolve`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                query: q,
                region,
                currency,
                mode: "full",
              }),
            });
            return await r.json();
          } catch {
            return null;
          }
        })
      );
      prods = prods.filter(Boolean);
    }
    if (!prods.length || prods.length < 2) {
      return res
        .status(400)
        .json({ error: "forneca 2 a 4 produtos para comparar" });
    }
    prods = prods.slice(0, COMPARE_MAX_ITEMS);

    const now = new Date().toISOString();
    const light = prods.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      attributes: p.attributes || {},
      attributeDefs: p.attributeDefs || {},
      bestOffer:
        Array.isArray(p.offers) && p.offers.length
          ? {
              storeName: p.offers[0]?.storeName,
              url: p.offers[0]?.url,
              price: p.offers[0]?.price,
              currency: p.offers[0]?.currency,
            }
          : undefined,
    }));

    const compareSchema = {
      type: "object",
      required: ["category", "products", "attributeFindings", "summary"],
      properties: {
        category: { type: "string" },
        products: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "name"],
            properties: {
              id: { type: "string" },
              name: { type: "string" },
              pros: { type: "array", items: { type: "string" } },
              cons: { type: "array", items: { type: "string" } },
              score: { type: "number" },
            },
          },
        },
        attributeFindings: {
          type: "array",
          items: {
            type: "object",
            required: ["key", "label", "insight"],
            properties: {
              key: { type: "string" },
              label: { type: "string" },
              insight: { type: "string" },
              winnerProductId: { type: "string" },
            },
          },
        },
        summary: {
          type: "object",
          required: ["commentary", "verdict"],
          properties: {
            commentary: { type: "string" },
            verdict: { type: "string" },
          },
        },
      },
    };

    const sys = [
      "Voce e um assistente que compara produtos. Responda SOMENTE JSON ASCII, sem markdown/crases.",
      "Use apenas os atributos disponiveis em attributeDefs/attributes. Limite a 10 achados por atributo.",
      "Seja direto e objetivo no commentary. ",
    ].join(" ");

    const user = [
      "Compare os seguintes produtos e produza um relatorio estruturado.",
      "Produtos:",
      JSON.stringify(light),
      "JSON Schema do relatorio:",
      JSON.stringify(compareSchema),
    ].join("");
    const completion = await openai.chat.completions.create({
      model: MODEL,
      temperature: 0.2,
      messages: [
        { role: "system", content: sys },
        { role: "user", content: user },
      ],
    });
    const text = completion.choices?.[0]?.message?.content || "";
    let report = safeParseProduct(text);
    report = sanitizeStringsDeep(report);
    return res.json({ createdAt: now, products: light, report });
  } catch (err) {
    console.error("Erro /api/compare/ai", err);
    return res
      .status(500)
      .json({ error: "Falha no comparativo IA", details: String(err) });
  }
});

// --- CRUD de Produtos (persistido em arquivo) ---
// Modelo simplificado: reutiliza parcialmente estrutura do Product (id, name, category, attributes, offers)
app.get("/api/products", (req, res) => {
  try {
    const list = readProducts();
    return res.json(list);
  } catch (e) {
    return res.status(500).json({ error: "Falha ao listar produtos" });
  }
});

app.get("/api/products/:id", (req, res) => {
  const { id } = req.params;
  const list = readProducts();
  const it = list.find((x) => x.id === id);
  if (!it) return res.status(404).json({ error: "nao encontrado" });
  return res.json(it);
});

app.post("/api/products", (req, res) => {
  const body = req.body || {};
  const errors = validateCrudProduct(body, false);
  if (errors.length) return res.status(400).json({ errors });
  const now = new Date().toISOString();
  const item = {
    id: newId(),
    name: String(body.name).trim(),
    category: String(body.category || "product").trim(),
    description: String(body.description || ""),
    attributes: typeof body.attributes === "object" && body.attributes ? body.attributes : {},
    offers: Array.isArray(body.offers) ? body.offers : [],
    sources: Array.isArray(body.sources) ? body.sources : [],
    createdAt: now,
    updatedAt: now,
  };
  const list = readProducts();
  list.unshift(item);
  writeProducts(list);
  return res.status(201).json(item);
});

app.put("/api/products/:id", (req, res) => {
  const { id } = req.params;
  const body = req.body || {};
  const errors = validateCrudProduct(body, true);
  if (errors.length) return res.status(400).json({ errors });
  const list = readProducts();
  const idx = list.findIndex((x) => x.id === id);
  if (idx === -1) return res.status(404).json({ error: "nao encontrado" });
  const current = list[idx];
  const updated = {
    ...current,
    ...body,
    name: body.name != null ? String(body.name).trim() : current.name,
    category: body.category != null ? String(body.category).trim() : current.category,
    updatedAt: new Date().toISOString(),
  };
  list[idx] = updated;
  writeProducts(list);
  return res.json(updated);
});

app.delete("/api/products/:id", (req, res) => {
  const { id } = req.params;
  const list = readProducts();
  const idx = list.findIndex((x) => x.id === id);
  if (idx === -1) return res.status(404).json({ error: "nao encontrado" });
  const [removed] = list.splice(idx, 1);
  writeProducts(list);
  return res.json({ ok: true, id: removed.id });
});

// Em dev, servimos somente a API. Front fica em http://localhost:4200 (Angular)
const PORT = 3301;
app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});
