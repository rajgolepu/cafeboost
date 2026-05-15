# 🚀 CafeBoost - Contributor Onboarding Guide

Welcome to the team! This guide ensures a smooth setup for both Windows and Linux/WSL environments. Follow these steps exactly to avoid the "Ghost Configuration" issues common during environment migrations.

---

## 🛠️ Step 1: Install Global Tools

| Tool | Version | Purpose |
| :--- | :--- | :--- |
| **Node.js** | `v20+` | The engine that runs our frontend and scripts. |
| **Docker Desktop** | `Latest` | Runs our local database. **Must be running.** |
| **Git** | `Latest` | Version control. |

---

## 🏗️ Step 2: Clone & Initialize

1. **Clone the repo:**
   ```bash
   git clone https://github.com/golepu/cafeboost.git
   cd cafeboost
   ```

2. **Install Dependencies:**
   ```bash
   npm install
   ```

---

## 🗄️ Step 3: Start Local Infrastructure

1. **Ensure Docker Desktop is open and running.**
2. **Start Supabase:**
   ```bash
   npx supabase start
   ```
3. **Important for Windows Users:** If you see "Stopped services" (like `edge_runtime`), it's okay initially. If you need Edge Functions, start them with `npx supabase functions serve --no-verify-jwt`.

---

## 🔗 Step 4: Configure Environment

**CRITICAL:** To avoid network resolution errors (`ERR_CONNECTION_REFUSED`), always use `127.0.0.1` instead of `localhost` on native Windows.

1. **Create your local env file:**
   ```bash
   cp .env.example .env.local
   ```

2. **Update `.env.local`:**
   Open the file and fill in values from `npx supabase status`:
   - `VITE_SUPABASE_URL`: `http://127.0.0.1:54321`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`: The `anon` key.
   - `VITE_SUPABASE_PROJECT_ID`: The project ID (e.g., `qeocxmqqhhvulfwvahdg`).

3. **Check for Ghost Files:** Ensure `.env.development` or `.env` are not overriding your `.env.local` with old URLs (especially from WSL migrations).

---

## ✅ Step 5: Clear Browser "Ghosts" (Mandatory)

If you have previously worked on this project in a different environment (like WSL), your browser **will** cache old configurations.

1. **Open Chrome/Edge** and go to `http://localhost:8080`.
2. **Open DevTools (F12)** -> **Application Tab**.
3. **Clear Site Data:** Click "Storage" in the left sidebar and then **"Clear site data"**. This wipes Service Workers and old Session Storage tokens that cause "Failed to fetch".

---

## 🚀 Step 6: Launch

1. **Local Mode:**
   ```bash
   npm run dev
   ```
2. **Staging Mode (Cloud):**
   ```bash
   npm run dev -- --mode staging
   ```

---

## 🆘 Common Issues & Fixes

### 1. "Failed to fetch" or "ERR_CONNECTION_REFUSED"
- **Cause:** Browser is trying to hit the wrong IP/Port (often `localhost:5433` or a WSL IP).
- **Fix:** Double-check `.env.local` uses `http://127.0.0.1:54321`. Clear browser storage (Step 5).

### 2. Blank White Page
- **Cause:** A `ReferenceError` (usually `process.env` being used instead of `import.meta.env`).
- **Fix:** Ensure all environment variables in frontend code use `import.meta.env`.

### 3. Integrated VS Code Browser Issues
- **Cause:** Limited network permissions.
- **Fix:** **Always use a standalone browser** (Chrome/Edge) for the most reliable development experience.

---

## 🏛️ The "Dual-Engine" Team Protocol
- **Gemini (CTO):** Manages strategy, CLIs, and project-wide architecture.
- **OpenClaude/Mimo (Engineer):** Manages heavy coding and refactoring.
- **You (Partner):** Drives the vision and performs final verification.
