// Servidor Express com provedores: Anthropic (Claude), Ollama local e heurístico (sem custo)
// - POST /api/resolve { query, region?, currency? }

import "dotenv/config";
import express from "express";
import cors from "cors";
import fetch from "node-fetch";
import Anthropic from "@anthropic-ai/sdk";
import crypto from "crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(cors());

// Providers
const LLM_PROVIDER = (process.env.LLM_PROVIDER || "").toLowerCase(); // anthropic | ollama | none
const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3.1";
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-3-5-sonnet-20240620";

// Removido Anthropic; foco em Ollama ou heurística

// Anthropic (Claude)
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// SerpAPI (opcional)
const SERPAPI_KEY = process.env.SERPAPI_KEY || "";

// DynamoDB (cache)
const DDB_TABLE = process.env.DDB_TABLE || "ProductCache";
const DDB_TTL_SECONDS = Number(process.env.CACHE_TTL_SECONDS || 21600); // 6h
const AWS_REGION = process.env.AWS_REGION || "us-east-1";
const AWS_ENDPOINT = process.env.AWS_ENDPOINT || process.env.LOCALSTACK_URL || "";

const ddbClient = new DynamoDBClient({
  region: AWS_REGION,
  ...(AWS_ENDPOINT
    ? { endpoint: AWS_ENDPOINT, credentials: { accessKeyId: "test", secretAccessKey: "test" } }
    : {}),
});
const ddb = DynamoDBDocumentClient.from(ddbClient);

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
          type: { type: "string", enum: ["number", "string", "boolean", "enum"] },
          unit: { type: "string" },
          better: { type: "string", enum: ["higher", "lower", "target"] },
          targetValue: { type: "number" },
          weight: { type: "number" },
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
    url.searchParams.set("q", query);
    url.searchParams.set("hl", "pt-BR");
    url.searchParams.set("num", "10");
    url.searchParams.set("api_key", SERPAPI_KEY);
    const res = await fetch(url.toString());
    const data = await res.json();
    const items = (data.organic_results || []).slice(0, 8);
    const lines = items.map((r, i) => `(${i + 1}) ${r.title} - ${r.link}`);
    const sources = items.map((r) => ({ url: r.link, title: r.title, snippet: r.snippet || "", fetchedAt: now }));
    return { evidenceText: lines.join("\n"), sources };
  } catch (e) {
    return { evidenceText: "", sources: [] };
  }
}

function normalize(s) {
  return (s || "").toLowerCase().normalize("NFKD").replace(/\s+/g, " ").trim();
}

function cacheKey(query, region, currency) {
  const norm = normalize(`${query}|${region}|${currency}`);
  const hash = crypto.createHash("sha256").update(norm).digest("hex").slice(0, 32);
  return { pk: `q#${hash}`, sk: `v#${region}#${currency}` };
}

async function getFromCache(query, region, currency) {
  try {
    const { pk, sk } = cacheKey(query, region, currency);
    const out = await ddb.send(new GetCommand({ TableName: DDB_TABLE, Key: { pk, sk } }));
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
      new PutCommand({ TableName: DDB_TABLE, Item: { pk, sk, product, ttl, createdAt: new Date().toISOString() } })
    );
  } catch {}
}

// Sem Anthropic

async function generateWithOllama(system, user) {
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        stream: false,
        options: { temperature: 0.2 },
      }),
    });
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const data = await res.json();
    const contentText = data?.message?.content || data?.content || "";
    return String(contentText || "");
  } catch {
    return "";
  }
}

async function generateWithAnthropic(system, user) {
  try {
    const msg = await anthropic.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 2000,
      temperature: 0.2,
      system,
      messages: [{ role: "user", content: user }],
    });
    const contentText =
      msg.content?.[0]?.type === "text"
        ? msg.content?.[0]?.text
        : Array.isArray(msg.content)
        ? msg.content.map((c) => c.text || "").join("\n")
        : "";
    return String(contentText || "");
  } catch {
    return "";
  }
}

function heuristicProduct(query, sources) {
  const now = new Date().toISOString();
  const name = query.trim();
  const lower = name.toLowerCase();
  const category = /rtx|radeon|gpu|graphics|placa de vídeo|placa de video/.test(lower)
    ? "gpu"
    : /ryzen|intel|core|cpu|processador/.test(lower)
    ? "cpu"
    : /ssd|storage|nvme/.test(lower)
    ? "storage"
    : "product";
  const product = {
    id: "p_" + Math.random().toString(36).slice(2),
    name,
    category,
    brand: undefined,
    model: name.toUpperCase(),
    description: undefined,
    images: [],
    attributes: {},
    attributeDefs: {},
    offers: [],
    sources: sources || [],
    createdAt: now,
    updatedAt: now,
    ai: { provider: "mock", model: "heuristic", promptVersion: "v1" },
    query: name,
  };
  if (category === "gpu") {
    product.attributes = {
      vram_gb: { valueNumber: 12, unit: "GB" },
      memory_type: { valueText: "GDDR6" },
      tdp_w: { valueNumber: 300, unit: "W" },
    };
  } else if (category === "cpu") {
    product.attributes = {
      cores: { valueNumber: 8 },
      threads: { valueNumber: 16 },
      tdp_w: { valueNumber: 95, unit: "W" },
    };
  }
  return product;
}

app.post("/api/resolve", async (req, res) => {
  try {
    const { query, region = "BR", currency = "BRL" } = req.body || {};
    if (!query || typeof query !== "string") {
      return res.status(400).json({ error: "query é obrigatório" });
    }

    const now = new Date().toISOString();

    // 1) Cache lookup
    const cached = await getFromCache(query, region, currency);
    if (cached) {
      return res.json({ ...cached, cache: { hit: true, provider: "dynamodb" } });
    }

    const { evidenceText, sources: fetchedSources } = await fetchEvidence(query);

    const sys = [
      "Você é um extrator de dados de produtos.",
      "Responda SOMENTE JSON válido, conforme o JSON Schema fornecido.",
      "Não invente URLs. Use apenas as evidências fornecidas quando houver.",
      "Para números, preencha valueNumber e unit quando possível.",
      "Ofertas: retorne as mais baratas com fetchedAt em ISO atual.",
      "Se não houver evidência de links, retorne um array vazio em offers.",
    ].join(" ");

    const user = [
      `Consulta do cliente: "${query}"`,
      evidenceText ? "\nEvidências (top resultados):\n" + evidenceText : "\nSem evidências externas fornecidas.",
      `\nRegião: ${region} | Moeda: ${currency}`,
      "\n\nJSON Schema:\n" + JSON.stringify(productJsonSchema),
    ].join("\n");

    // Seleção do provedor
    const provider = LLM_PROVIDER || "ollama";
    let contentText = "";
    if (provider === "anthropic") {
      contentText = await generateWithAnthropic(
        sys + " Retorne somente JSON. Não inclua comentários ou texto fora do JSON.",
        user + "\n\nJSON Schema:\n" + JSON.stringify(productJsonSchema)
      );
    }
    if (provider === "ollama") {
      contentText = await generateWithOllama(sys + " Retorne somente JSON. Não inclua comentários ou texto fora do JSON.", user);
    }

    let product = {};
    try {
      product = contentText ? JSON.parse(contentText) : {};
    } catch {
      product = {};
    }

    if (!product || typeof product !== "object" || !product.name) {
      product = heuristicProduct(query, fetchedSources);
    } else {
      // Mescla fontes do buscador
      const mergedSources = Array.isArray(product.sources) ? product.sources : [];
      fetchedSources.forEach((src) => {
        if (!mergedSources.find((s) => s.url === src.url)) mergedSources.push(src);
      });
      product.sources = mergedSources;
    }

    // Atributos mínimos
    product.query = product.query || query;
    product.id = product.id || "p_" + Math.random().toString(36).slice(2);
    product.createdAt = product.createdAt || now;
    product.updatedAt = now;
    if (!product.ai) {
      if (provider === "ollama") {
        product.ai = { provider: "ollama", model: OLLAMA_MODEL, promptVersion: "v1" };
      } else {
        product.ai = { provider: "mock", model: "heuristic", promptVersion: "v1" };
      }
    }

    // 2) Cache write
    await putInCache(query, region, currency, product);

    return res.json({ ...product, cache: { hit: false, provider: "dynamodb" } });
  } catch (err) {
    console.error("Erro /api/resolve", err);
    return res.status(500).json({ error: "Falha ao resolver produto", details: String(err) });
  }
});

// Em dev, servimos somente a API. Front fica em http://localhost:4200 (Angular)
const PORT = 3301;
app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
  console.log(`LLM_PROVIDER: ${LLM_PROVIDER || "ollama"}`);
});
