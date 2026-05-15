# ☕ CafeBoost: Professional Cafe Operations & Engagement Platform

CafeBoost is an all-in-one B2B2C SaaS platform designed to modernize cafe operations. It bridges the gap between customer experience (Progressive Web App) and kitchen efficiency (Kitchen Display System), all powered by a robust, multi-tenant Supabase architecture.

## 🌟 Key Features
- **Omnichannel Ordering:** QR-based table ordering, web-app ordering, and walk-in support.
- **KDS (Kitchen Display System):** Real-time, tablet-optimized interface for kitchen staff.
- **Loyalty & Rewards:** Automated point earning and redemption system.
- **Table Management:** Live status tracking and reservation booking.
- **Hybrid Analytics:** High-performance reporting combining historical materialized views with live transactional data.
- **Global Payments:** Fully integrated Razorpay support with secure webhook handling.

---

## 🏗️ Technical Architecture
- **Frontend:** React 18, Vite, TypeScript, Tailwind CSS, Radix UI.
- **Backend:** Supabase (PostgreSQL, Auth, Realtime, Edge Functions).
- **Mobile:** Progressive Web App (PWA) with offline-first capabilities.
- **Strategy:** "Thick-Database" model—business logic is centralized in the database for multi-client consistency.
- **Governance:** Strict Local -> Staging -> Production pipeline (See [COLLABORATION.md](docs/COLLABORATION.md)).

---

## 📚 Documentation Portal
Choose your path based on your role:

### 👑 For Project Owners & Tech Leads
- **[Leadership Guide](docs/LEADERSHIP.md):** Architectural mandates, strategic roadmap, and deployment governance.
- **[Staging Isolation Guide](docs/LEADERSHIP.md#6-achieving-perfect-staging-isolation):** How to manage environment separation.

### 👩‍💻 For Developers (Human & AI)
- **[Onboarding & Setup](CONTRIBUTING.md):** Local environment configuration (Node, Docker, Supabase).
- **[Collaboration & AI Synergy](docs/COLLABORATION.md):** How to work across machines, handle Forking/PRs, and coordinate with AI agents.
- **[Developer Notes](CLAUDE.md):** Quick-reference for common tasks and build commands.

---

## 🚀 Quick Start (Local Setup)

1. **Clone & Setup:**
   \`\`\`bash
   git clone https://github.com/golepu/cafeboost.git
   cd cafeboost
   bash scripts/setup.sh
   \`\`\`

2. **Start Local Database:**
   Ensure Docker is running, then:
   \`\`\`bash
   npm run supabase:start
   \`\`\`

3. **Verify Environment:**
   \`\`\`bash
   bash scripts/validate-setup.sh
   \`\`\`

4. **Launch Frontend:**
   \`\`\`bash
   npm run dev
   \`\`\`

---

## 🔒 License
**Proprietary and Confidential.**  
Copyright (c) 2026 CafeBoost. All rights reserved.  
Refer to the [LICENSE](LICENSE) file for full legal restrictions.
