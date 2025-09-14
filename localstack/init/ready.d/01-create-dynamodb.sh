#!/usr/bin/env sh
# BusyBox/Dash sh não suporta 'pipefail'; use somente -eu
set -eu

echo "[init] Creating DynamoDB table: ProductCache"
awslocal dynamodb create-table \
  --table-name ProductCache \
  --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S \
  --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE \
  --billing-mode PAY_PER_REQUEST >/dev/null 2>&1 || true

echo "[init] Enabling TTL on ProductCache (ttl)"
awslocal dynamodb update-time-to-live \
  --table-name ProductCache \
  --time-to-live-specification Enabled=true,AttributeName=ttl >/dev/null 2>&1 || true

echo "[init] DynamoDB ready."
