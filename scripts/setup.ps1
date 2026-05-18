# CafeBoost Onboarding Setup (Windows PowerShell)
# Usage: powershell -ExecutionPolicy Bypass -File scripts/setup.ps1

$ErrorActionPreference = "Stop"

Write-Host "🚀 Starting CafeBoost Onboarding Setup..." -ForegroundColor Cyan

# 1. Install Dependencies
Write-Host "📦 Installing npm dependencies..." -ForegroundColor Yellow
npm install

# 2. Setup Lefthook (Git Hooks)
Write-Host "⚓ Installing Git hooks..." -ForegroundColor Yellow
npx lefthook install

# 3. Handle Environment Variables
if (-not (Test-Path ".env.local")) {
    Write-Host "📄 Creating .env.local from example..." -ForegroundColor Yellow
    Copy-Item ".env.local.example" ".env.local"
    Write-Host "⚠️  Action Required: Update .env.local with your specific credentials from 'npx supabase status'." -ForegroundColor Magenta
}

# 4. Local Supabase Check
Write-Host "🐳 Starting local Supabase environment..." -ForegroundColor Yellow
npx supabase start

Write-Host "✅ Setup complete! Read docs/LEADERSHIP.md and CONTRIBUTING.md to get started." -ForegroundColor Green
