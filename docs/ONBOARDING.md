# 🚀 CafeBoost - Contributor Onboarding Guide

Welcome to the team! This guide will take you from a fresh clone to your first running development environment in minutes.

---

## 🛠️ Step 1: Install Global Tools

Before touching the code, ensure your machine has the following "Foundation" tools installed.

| Tool | Version | Purpose |
| :--- | :--- | :--- |
| **Node.js** | `v20+` | The engine that runs our frontend and scripts. |
| **Docker Desktop** | `Latest` | Runs our local database and Edge Functions. **Must be running.** |
| **Git** | `Latest` | Version control. |

### 🪟 Windows Users (Special Note)
We recommend using a terminal like **PowerShell** or **Git Bash**. To avoid permission errors, we use `npx` for all Supabase commands, which doesn't require global installation.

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
   *Note: This also installs the Supabase CLI locally in the project to ensure version consistency.*

---

## 🗄️ Step 3: Start Local Infrastructure

CafeBoost uses a "Local-First" development model. You will run a private copy of the entire Supabase stack on your machine.

1. **Ensure Docker Desktop is open and running.**
2. **Start Supabase:**
   ```bash
   npx supabase start
   ```
   *The first time you run this, it will download several Docker images. This may take 2-5 minutes depending on your internet.*

3. **Get your Keys:**
   Once it starts, you will see a list of URLs and Keys. Keep these handy or run `npx supabase status` later to see them again.

---

## 🔗 Step 4: Configure Environment

1. **Create your local env file:**
   ```bash
   cp .env.local.example .env.local
   ```

2. **Update `.env.local`:**
   Open the file and fill in the values from the `npx supabase status` command:
   - `VITE_SUPABASE_URL`: Usually `http://127.0.0.1:54321`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`: The `anon` key from the output.

---

## ✅ Step 5: Verify & Launch

1. **Run the validation script:**
   ```bash
   bash scripts/validate-setup.sh
   ```
   *This checks if your database is up, migrations are applied, and environment variables are correct.*

2. **Run Tests:**
   ```bash
   npm run test
   ```

3. **Launch the Frontend:**
   ```bash
   npm run dev
   ```
   Visit `http://localhost:8080` in your browser.

---

## 🔄 Step 6: The Workflow (CRITICAL)

To keep our production site stable, we follow a strict **PR-First** workflow.

1. **Branching:** Never work on `main` or `develop`.
   ```bash
   git checkout develop
   git pull
   git checkout -b feat/your-feature-name
   ```

2. **Database Changes:** If you need to change the database, create a migration:
   ```bash
   npx supabase migration new your_change_description
   ```

3. **Submitting Work:**
   - Push your branch to GitHub.
   - Open a **Pull Request** to the `develop` branch.
   - Wait for the **CI Robots** to turn green.
   - Tag the Project Lead (@golepu) for review.

---

## 🆘 Troubleshooting

- **Docker Error:** If `npx supabase start` fails, ensure Docker Desktop is open and has at least 4GB of RAM allocated.
- **Port Conflict:** If port `54321` is taken, you may need to stop other Supabase projects or edit `supabase/config.toml`.
- **EPERM on Windows:** If `npm install` fails with permissions, try running your terminal as Administrator just for that command.
