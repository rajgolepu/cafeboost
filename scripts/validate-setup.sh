#!/bin/bash
set -e
echo "🧪 Running Onboarding Validation Test..."
if [ ! -f .env.local ]; then echo "❌ ERROR: .env.local missing."; exit 1; fi
if [ ! -d node_modules ]; then echo "❌ ERROR: node_modules missing."; exit 1; fi
command -v npx >/dev/null 2>&1 || { echo "❌ ERROR: npx not installed."; exit 1; }
echo "🔍 Checking if project compiles..."
npm run typecheck
echo "✅ VALIDATION SUCCESSFUL: Your environment is ready."
