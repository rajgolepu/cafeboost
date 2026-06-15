# CafeBoost — OCI Server Master Plan
## Revised: 2026-05-31 | All-in-One on Oracle Cloud

---

## WHY OCI INSTEAD OF 3 MACHINES

Original plan (Windows): 3 machines needed
  - Windows Laptop (8GB) → CTO/Orchestrator
  - AWS EC2 (1GB free tier) → Engineer/DevOps
  - Android Termux → Monitor

Problems with 3-machine setup:
  - 3x complexity — sync issues, network failures
  - Laptop off = CTO goes down
  - AWS 1GB RAM too small for dev work
  - Termux limited, no persistent sessions

OCI Server solves EVERYTHING:
  - 4 ARM cores, 24GB RAM, 170GB disk
  - 24/7 running, always online
  - $0/month (Always Free tier)
  - Can run ALL agent roles on one machine
  - Persistent sessions, no sync needed

---

## CONSOLIDATED ARCHITECTURE (Single OCI Server)

┌─────────────────────────────────────────────────────────────┐
│                    DISCORD SERVER                            │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────────────┐│
│  │ #orchestrator│ │ #engineering │ │ #monitor             ││
│  │ Task briefs  │ │ Code updates │ │ Alerts/Health        ││
│  │ Decisions    │ │ PR links     │ │ Errors               ││
│  │ Strategy     │ │ Bug fixes    │ │ Uptime               ││
│  └──────┬───────┘ └──────┬───────┘ └──────────┬───────────┘│
└─────────┼────────────────┼────────────────────┼────────────┘
          │                │                    │
          ▼                ▼                    ▼
┌─────────────────────────────────────────────────────────────┐
│              OCI SERVER (129.159.20.189)                     │
│              4 ARM cores | 24GB RAM | 170GB                  │
│                                                             │
│  ┌─────────────────────────────────────────────────────┐    │
│  │                HERMES AGENT (Gateway)                │    │
│  │                                                     │    │
│  │  ┌───────────┐ ┌───────────┐ ┌───────────────────┐  │    │
│  │  │ORCHESTRATOR│ │ ENGINEER  │ │    DEVOPS         │  │    │
│  │  │(CTO Role) │ │(Code+Fix) │ │(Deploy+Infra)     │  │    │
│  │  └───────────┘ └───────────┘ └───────────────────┘  │    │
│  │  ┌───────────┐ ┌───────────┐ ┌───────────────────┐  │    │
│  │  │ REVIEWER  │ │ RESEARCHER│ │    MONITOR        │  │    │
│  │  │(Code Rev) │ │(YouTube+  │ │(Watchdog+Cron)    │  │    │
│  │  │           │ │ Web+Papers│ │                   │  │    │
│  │  └───────────┘ └───────────┘ └───────────────────┘  │    │
│  └─────────────────────────────────────────────────────┘    │
│                                                             │
│  MEMORY:                                                    │
│  ┌─────────────────────────────────────────────────────┐    │
│  │ Hindsight (deep knowledge graph) — 850+ memories    │    │
│  │ Built-in (quick session memory)                     │    │
│  │ Skills (120+ procedural skills)                     │    │
│  └─────────────────────────────────────────────────────┘    │
│                                                             │
│  MCP SERVERS:                                               │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐      │
│  │ GitHub   │ │ Supabase │ │  Figma   │ │  Sentry  │      │
│  │ (repos,  │ │ (DB ops, │ │ (design  │ │ (errors, │      │
│  │  PRs,    │ │  queries,│ │  extract,│ │  alerts) │      │
│  │  issues) │ │  migrate)│ │  tokens) │ │          │      │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘      │
│  ┌──────────┐                                              │
│  │ Vercel   │                                              │
│  │ (deploy, │                                              │
│  │  envvars)│                                              │
│  └──────────┘                                              │
│                                                             │
│  TOOLS:                                                    │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐      │
│  │ gh CLI   │ │supabase  │ │ vercel   │ │ sentry   │      │
│  │          │ │  CLI     │ │  CLI     │ │  CLI     │      │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘      │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐      │
│  │ node/npm │ │ python3  │ │playwright│ │  git     │      │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘      │
│                                                             │
│  INFRASTRUCTURE:                                           │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐      │
│  │ VNC/noVNC│ │ fail2ban │ │WireGuard │ │  SSH     │      │
│  │ (remote  │ │ (brute   │ │  VPN     │ │ (key     │      │
│  │  desktop)│ │  force)  │ │          │ │  auth)   │      │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘      │
│                                                             │
│  DASHBOARD (Future):                                       │
│  ┌─────────────────────────────────────────────────────┐    │
│  │  Mission Control UI (localhost:4568)                 │    │
│  │  - Project health overview                          │    │
│  │  - Agent task status                                │    │
│  │  - Build/deploy pipeline                            │    │
│  │  - Error rates, uptime                              │    │
│  └─────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────┘

---

## PHASE 0: EQUIP THE AGENT (NOW — Week 0)

### What We Already Have ✓
| Item | Status |
|------|--------|
| OCI Server | ✓ Running, 4 ARM, 24GB RAM |
| VNC + noVNC | ✓ Working (port 6080) |
| SSH key-based | ✓ Configured |
| Fail2ban | ✓ Active, 19 IPs banned |
| WireGuard VPN | ✓ Configured (wg0:51820) |
| Hindsight Memory | ✓ 850+ memories, auto-injection |
| Discord Bot | ✓ CafeBoost Bot#9345 |
| Hermes Gateway | ✓ 24/7 on OCI (port 8642) |
| Node.js v20 | ✓ Installed |
| Python 3.12 | ✓ Installed |
| Playwright | ✓ v1.60.0 |
| MCP: GitHub | ✓ Configured (needs token) |
| MCP: Supabase | ✓ Configured (needs key) |
| MCP: Figma | ✓ Configured (needs key) |
| MCP: Sentry | ✓ Configured (needs key) |
| MCP: Vercel | ✓ Configured (needs key) |
| 120+ Skills | ✓ Loaded (cafeboost, business, devops, etc.) |

### What Needs Setup 🔧
| Item | Status | Action |
|------|--------|--------|
| GitHub Token | ✗ Keys in file, need to configure | Step 1 |
| Vercel Token | ✗ Keys in file, need to configure | Step 1 |
| Figma Token | ✗ Keys in file, need to configure | Step 1 |
| Sentry Token | ✗ Keys in file, need to configure | Step 1 |
| Supabase Key | ✗ Keys in file, need to configure | Step 1 |
| gh CLI | ✗ Not installed | Step 2 |
| Supabase CLI | ✗ Not installed | Step 2 |
| Vercel CLI | ✗ Not installed | Step 2 |
| Sentry CLI | ✗ Not installed | Step 2 |
| CafeBoost repo | ✗ Not cloned on OCI | Step 3 |
| MCP verification | ✗ Need to test all 5 servers | Step 4 |
| Razorpay keys | ✗ Not in .env (maybe in Supabase) | Step 5 |

### Step-by-Step Execution

**Step 1: Configure API Keys (5 min)**
```bash
# Add to ~/.local/share/hermes/.env:
GITHUB_TOKEN=github_pat_...5C5m
VERCEL_TOKEN=vcp_2ujQ6VKkT1Wz80IppfwTjzFg4Uzk7tF1D1Bemul94G0hggYcQD3MWByX
FIGMA_TOKEN=figd_Qz2jS4NVcXAZW0N88Ga55XdY7Huccyj4cgZ4U9U8
SENTRY_AUTH_TOKEN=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
SUPABASE_ACCESS_TOKEN=sbp_e89df6a99ba33fe5cc834450405e9a2096d6dab5
```

**Step 2: Install CLI Tools (10 min)**
```bash
# GitHub CLI
curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg | sudo dd of=/usr/share/keyrings/githubcli-archive-keyring.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list > /dev/null
sudo apt update && sudo apt install gh -y
echo "$GITHUB_TOKEN" | gh auth login --with-token

# Supabase CLI
npm install -g supabase

# Vercel CLI
npm install -g vercel

# Sentry CLI
npm install -g @sentry/cli
```

**Step 3: Clone CafeBoost (2 min)**
```bash
cd ~
gh repo clone golepu/cafeboost
cd cafeboost
npm ci
```

**Step 4: Verify All MCP Servers (5 min)**
Test each MCP server:
- GitHub: list repos, issues, PRs
- Supabase: list tables, run query
- Figma: get file info
- Sentry: list projects, issues
- Vercel: list deployments

**Step 5: Discover & Configure Razorpay Keys**
Check Supabase edge function secrets for Razorpay keys.
If not available, configure from existing Vercel env vars.

---

## PHASE 1: KNOWLEDGE EXPANSION (Week 1-2)

### 1.1 YouTube Research — SaaS/Cafe Industry
Analyze top YouTube videos on:
- Indian cafe market trends
- SaaS product-market fit
- Restaurant tech stack comparisons
- Customer retention strategies
- QR ordering systems (competitor analysis)
- Indian payment systems (UPI, Razorpay)

Output: Research documents in skills/references/

### 1.2 Competitor Analysis
Research competitors:
- DotPe, PetPooja, POSist, Torqus
- International: Toast, Square, Lightspeed
- Features comparison, pricing, gaps

Output: Competitor matrix in knowledge base

### 1.3 Indian Cafe Market Deep Dive
- Market size and growth
- Payment preferences (UPI vs cards)
- Customer behavior patterns
- Regional differences (Mumbai vs Delhi vs Bangalore)

Output: Market analysis in Hindsight memory

### 1.4 SaaS Best Practices
- Pricing strategies for Indian market
- Onboarding flow optimization
- Churn reduction tactics
- Customer success metrics

Output: Playbooks in skills/

### 1.5 Tech Stack Optimization
- React performance patterns
- Supabase scaling strategies
- Edge function best practices
- PWA optimization for Indian mobile users

Output: Technical references in skills/

---

## PHASE 2: CAFÉBOOST AUDIT (Week 2)

### 2.1 Full Codebase Audit
Run comprehensive audit on cloned repo:
- TypeScript errors and `any` usage
- ESLint violations
- Test coverage gaps
- Bundle size analysis
- Accessibility issues

### 2.2 Backend Audit
- RLS policy gaps
- Edge function security
- Database performance
- Migration health

### 2.3 Production Readiness Review
Re-evaluate the 8-phase plan:
- What's already fixed (security audit done)
- What's still critical (P0: refund, loyalty, Sentry, rate limiting, redirect)
- What can be deferred

### 2.4 Prioritized Issue List
Create detailed, actionable issue list in:
- GitHub Issues (for tracking)
- Hindsight memory (for context)
- Skills references (for agent knowledge)

---

## PHASE 3: BUILD DASHBOARD (Week 2-3)

### 3.1 Mission Control UI
Build a lightweight dashboard (React + Tailwind) on OCI:
- Project health overview
- Agent task status (what's in progress)
- Build/deploy pipeline status
- Error rates from Sentry
- Uptime monitoring
- Revenue/metrics from Supabase

Host on OCI server (nginx/express), access via browser.

### 3.2 Monitoring Stack
Set up lightweight monitoring:
- Health check cron (every 5 min)
- Sentry error alerts → Discord
- GitHub webhook receiver → Discord
- Supabase database alerts
- Uptime monitoring (free: UptimeRobot or self-hosted)

---

## PHASE 4: CAFÉBOOST DEVELOPMENT (Week 3+)

### 4.1 P0 — Critical Fixes First
1. Fix refund flow (broken — never calls Razorpay API)
2. Fix loyalty double-credit (points added twice on refund)
3. Fix Sentry configuration (no error tracking)
4. Add rate limiting (auth vulnerable to brute force)
5. Fix open redirect (security vulnerability via returnTo)

### 4.2 P1 — High Priority Next Sprint
- UI/UX modernization
- Search functionality
- Staff dashboard fixes
- Owner auth flow hardening
- Payment webhook reliability

### 4.3 P2 — Production Readiness
- Type safety (remove `any` types)
- Testing (component + E2E)
- SEO (structured data, sitemap, canonical URLs)
- Performance (caching, chunk optimization)
- PWA cleanup

### 4.4 P3 — Growth Features
- Loyalty program enhancements
- Multi-currency support
- Analytics dashboard
- Marketing tools
- Staff scheduling

---

## AGENT ROLES (All on OCI)

| Role | Responsibility | Trigger |
|------|---------------|---------|
| **Orchestrator (CTO)** | Task planning, prioritization, strategy | Daily briefing, new requests |
| **Engineer** | Code implementation, bug fixes | Assigned tasks |
| **DevOps** | Deployments, migrations, infrastructure | After code review |
| **Reviewer** | Code review, security checks | PR opened |
| **Researcher** | YouTube analysis, web research, papers | Research tasks |
| **Monitor** | Health checks, error alerts, uptime | Cron (every 5-15 min) |

---

## DAILY WORKFLOW

```
08:00  Monitor    → Health check, overnight errors
09:00  CTO        → Daily brief (Discord #orchestrator)
10:00  Engineer   → Start coding (assigned issues)
12:00  Engineer   → Push code, open PR
13:00  Reviewer   → Review PR, security check
14:00  DevOps     → Deploy to staging
15:00  CTO        → Approve production deploy
17:00  Monitor    → Evening status report
20:00  Researcher → YouTube/market research (cron)
```

---

## COST: $0/month

| Service | Cost |
|---------|------|
| OCI Server | $0 (Always Free) |
| Hermes Agent | $0 (open source) |
| MCP Servers | $0 (free/open source) |
| Discord | $0 (free) |
| Supabase | $0 (free tier) |
| Vercel | $0 (free tier / Hobby) |
| GitHub | $0 (free tier) |
| Sentry | $0 (free tier) |
| Figma | $0 (free tier) |
| Razorpay | % per transaction (no monthly) |
| **Total** | **$0/month** |

---

## FILES
- This plan: ~/cafeboost/OCI_MASTER_PLAN.md
- Architecture diagram: ~/Downloads/caf eboost-architecture-diagram.txt
- API keys: ~/Downloads/Hermes_Tokens@cafeboost.txt
- CafeBoost repo: ~/cafeboost/ (to be cloned)
- Skills: ~/.local/share/hermes/skills/
- Hindsight: ~/.local/share/hermes/hindsight/
