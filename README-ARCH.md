Arquitetura Local (Z.ai + SerpAPI opcional + Cache DynamoDB via LocalStack)

Visão Geral
- Backend Node/Express integra com Z.ai (API compatível com OpenAI) para extrair produtos em JSON estruturado.
- SerpAPI é opcional e fornece evidências (links/trechos) que enriquecem o prompt.
- Resultados são cacheados em DynamoDB (LocalStack) com TTL para reduzir custo e latência.
- Apenas fontes brasileiras são consideradas (.br/allowlist) e ofertas são normalizadas para BRL.

Componentes
- backend/server.js: API `POST /api/resolve`
  - Busca evidências (SerpAPI) — opcional.
  - Gera JSON com Z.ai (`ZAI_API_KEY`, `ZAI_BASE_URL`, `ZAI_MODEL`).
  - Armazena/recupera cache em DynamoDB (LocalStack).
  - Filtra/normaliza fontes e ofertas para domínios brasileiros e moeda BRL.
- localstack/: inicializa DynamoDB local e habilita TTL (script `init/ready.d/01-create-dynamodb.sh`).
- frontend/ (Angular 17): aponta para `http://localhost:3301` via `frontend/proxy.conf.json`.

Variáveis de Ambiente (backend/.env)
- ZAI_API_KEY (obrigatório): sua chave de API Z.ai
- ZAI_BASE_URL (obrigatório): `https://api.z.ai/api/paas/v4`
- ZAI_MODEL (opcional): ex.: `glm-4-32b-0414-128k`
- SERPAPI_KEY (opcional): ativa busca de evidências
- DynamoDB/LocalStack:
  - DDB_TABLE=ProductCache
  - AWS_REGION=us-east-1
  - AWS_ENDPOINT=http://localhost:4566
  - CACHE_TTL_SECONDS=21600 (6h)

Como Rodar (end‑to‑end)
1) Subir LocalStack (DynamoDB)
   - Na raiz: `docker compose up -d localstack`
   - Logs: `docker logs -f localstack` (procure por “DynamoDB ready.”)

2) Backend
   - `cd backend && npm install`
   - `npm run dev`
   - API: `http://localhost:3301/api/resolve`

3) Frontend (Angular)
   - `cd ../frontend && npm install`
   - `npm start`
   - App: `http://localhost:4200`

Teste Rápido (PowerShell)
- Básico (lista):
  - `curl -Method POST http://localhost:3301/api/resolve -Headers @{ "Content-Type" = "application/json" } -Body '{ "query":"PlayStation 5", "region":"BR", "currency":"BRL" }'`
  - Resposta: minimal (name, category, bestOffer)
- Completo (detalhado):
  - `curl -Method POST http://localhost:3301/api/resolve -Headers @{ "Content-Type" = "application/json" } -Body '{ "query":"PlayStation 5", "region":"BR", "currency":"BRL", "mode":"full" }'`
  - Resposta: produto canônico (<=10 atributos da categoria), offers/sources filtrados
- Comparação de 2–3 itens:
  - `curl -Method POST http://localhost:3301/api/compare -Headers @{ "Content-Type" = "application/json" } -Body '{ "items":["TV Samsung 50 4K","LG 50 4K","TCL 50 4K"], "region":"BR", "currency":"BRL" }'`
  - Resposta: `{ products: [ ProductFull... ] }`

Comparativo Inteligente (IA)
- `POST /api/compare/ai`
  - Body: `{ products: ProductFull[] }` ou `{ items: string[] }` (o backend resolve em modo full)
  - Limite configurável: `COMPARE_MAX_ITEMS` (default 4)
  - Resposta: `{ createdAt, products: Light[], report }` onde `report` contém `summary.commentary` (texto da IA) e `attributeFindings` por atributo.

Modelo de Dados (JSON)
- Chaves principais: `name`, `category`, `attributes`, `attributeDefs`, `offers`, `sources`, `ai`
- Regras atuais:
  - sources: somente domínios brasileiros; deduplicado por URL.
  - offers: somente URLs BR; price numérico; currency="BRL"; storeName inferido do host quando ausente.
  - ai: `{ provider: "zai", model: <ZAI_MODEL>, promptVersion: "v1" }`.

Comandos Úteis — DynamoDB (LocalStack)
Pré‑requisito: AWS CLI (ou awslocal). Use o endpoint `http://localhost:4566`.

- Listar tabelas
  - `aws --endpoint-url http://localhost:4566 dynamodb list-tables`

- Descrever tabela
  - `aws --endpoint-url http://localhost:4566 dynamodb describe-table --table-name ProductCache`

- Scan (listar itens)
  - Sem jq (Windows):
    - `aws --endpoint-url http://localhost:4566 dynamodb scan --table-name ProductCache > scan.json`
    - `Get-Content scan.json | ConvertFrom-Json | Select-Object -ExpandProperty Items | Format-List`
  - Com jq (Unix):
    - `aws --endpoint-url http://localhost:4566 dynamodb scan --table-name ProductCache | jq '.Items | length'`

- Apagar um item específico
  - Requer a chave: pk, sk (veja o scan para descobrir os valores)
  - Exemplo:
    - `aws --endpoint-url http://localhost:4566 dynamodb delete-item --table-name ProductCache --key '{"pk":{"S":"q#<hash>"},"sk":{"S":"v#BR#BRL"}}'`

- Limpar tudo (cache)
  - Opção A (recriar tabela):
    - `aws --endpoint-url http://localhost:4566 dynamodb delete-table --table-name ProductCache`
    - Reinicie o LocalStack para recriar automaticamente:
      - `docker restart localstack`
      - O script `localstack/init/ready.d/01-create-dynamodb.sh` recria a tabela e habilita TTL (idempotente).
  - Opção B (apagar todos os itens via script):
    - Faça um scan e use `batch-write-item` para deletar (podemos fornecer um script sob demanda).

Observação sobre MongoDB
- Este projeto não usa MongoDB; o armazenamento local é DynamoDB (via LocalStack).
- Para visualização, use AWS CLI/awslocal (acima) ou ferramentas como NoSQL Workbench/Dynobase.

Produção — Notas rápidas
- Aponte o backend para AWS DynamoDB real (remova `AWS_ENDPOINT`).
- Mantenha a mesma tabela/TTL (ProductCache com TTL em `ttl`).
- Configure `ZAI_API_KEY`, `ZAI_BASE_URL` e `ZAI_MODEL` conforme o ambiente.

Troubleshooting
- 401/403 ao chamar Z.ai: verifique `ZAI_API_KEY`.
- 404/host inválido: ajuste `ZAI_BASE_URL` (ex.: `https://api.z.ai/v1`).
- Sem evidências: defina `SERPAPI_KEY` (opcional). Sem ela, a resposta funciona sem links externos.
- LocalStack não sobe: `docker logs -f localstack`, verifique porta 4566 livre.

Referência Rápida — Z.ai API (compatível OpenAI)
- Endpoint compatível: `https://api.z.ai/api/paas/v4`
- Exemplo de chamada (curl) chat.completions:
  - `curl -X POST "$ZAI_BASE_URL/chat/completions" -H "Authorization: Bearer $ZAI_API_KEY" -H "Content-Type: application/json" -d '{"model":"glm-4-32b-0414-128k","messages":[{"role":"system","content":"Fale apenas JSON"},{"role":"user","content":"Diga oi"}]}'`
- No backend usamos a SDK `openai` apontando `baseURL` para a Z.ai e lendo `ZAI_API_KEY`/`ZAI_MODEL`.

MongoDB (opcional, se desejar usar)
- Este projeto usa DynamoDB (LocalStack) para cache. Caso queira inspecionar dados em Mongo (para outros fins), você pode rodar localmente:
- Subir Mongo local:
  - `docker run -d --name mongo -p 27017:27017 mongo:7`
- Acessar shell do Mongo (mongosh):
  - `docker exec -it mongo mongosh`
- Listar databases e coleções:
  - `show dbs`
  - `use minhaBase`
  - `show collections`
- Consultar e limpar dados (exemplos):
  - `db.minhaColecao.find().limit(5)`
  - `db.minhaColecao.deleteMany({})` (apaga todos os documentos)
  - `db.minhaColecao.drop()` (apaga a coleção)
  - `db.dropDatabase()` (apaga a base atual)
