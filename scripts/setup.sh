#!/bin/bash
set -e

echo "🚀 Starting CafeBoost Onboarding Setup..."

# 1. Install Dependencies
echo "📦 Installing npm dependencies..."
npm install

# 2. Setup Lefthook (Git Hooks)
echo "⚓ Installing Git hooks..."
npx lefthook install

# 3. Handle Environment Variables
if [ ! -f .env.local ]; then
    echo "📄 Creating .env.local from example..."
    cp .env.local.example .env.local
    echo "⚠️  Action Required: Update .env.local with your specific credentials."
fi

# 4. Local Supabase Check
if command -v supabase &> /dev/null; then
    echo "🐳 Starting local Supabase environment..."
    npx supabase start
else
    echo "❌ Supabase CLI not found. Please install it or run inside DevContainer."
fi

echo "✅ Setup complete! Read docs/LEADERSHIP.md and CONTRIBUTING.md to get started."
