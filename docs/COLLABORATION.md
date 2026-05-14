# CafeBoost - Collaboration & AI Synergy Guide

This document explains how humans and AI agents work together on CafeBoost across different machines and environments.

## 1. Migration: Moving to a New Machine (Windows/VPS)
1. **Clone:** `git clone https://github.com/golepu/cafeboost.git`
2. **Setup:** Run `bash scripts/setup.sh`.
3. **Validate:** Run `bash scripts/validate-setup.sh`.
4. **Local DB:** Install Docker and run `npm run supabase:start`.
5. **Private Context:** Manually copy `~/.gemini/GEMINI.md` to your new home directory to keep your personal "Tech Lead" preferences.

## 2. Remote Employee Workflow (The Fork & PR Model)
To keep the `main` and `develop` branches stable, all external contributors follow this flow:
1. **Fork:** The employee forks the repository to their own GitHub account.
2. **Branch:** They create a feature branch (e.g., `feat/new-ui-widget`).
3. **Test:** They MUST run `npm run test` and `npm run typecheck` before pushing.
4. **PR:** They open a Pull Request to your `develop` branch.
5. **Staging Review:** 
   - GitHub Actions will deploy their code to your **Staging** project.
   - You review the Vercel **Preview Link** (which is safe and isolated).
6. **Merge:** Once satisfied, you merge the PR into `develop`, and eventually into `main` for production.

## 3. Multi-AI Agent Synergy (Gemini + Claude + Others)
Our "Institutional Memory" system ensures different AI agents don't fight:
- **GEMINI.md (Shared Knowledge):** This is the "Brain" of the project. Every AI agent reads this first. It contains our "Thick-DB" mandate and RLS rules.
- **CLAUDE.md (Task Execution):** Contains Claude-specific instructions and project summaries.
- **The Rule of Self-Documentation:** Every agent is mandated to update `GEMINI.md` or `MEMORY.md` whenever they finish a major task. This ensures the *next* agent (even if it's a different brand of AI) knows exactly what happened.

## 4. Git & Branch Safety
- **main:** Production (Stable).
- **develop:** Staging (Where testing happens).
- **feature/*:** Individual work.
- **Never push directly to main.** Always go through a PR to ensure the CI/CD quality gates (Lint, Test) pass.
