# FINDIGO — Your Lost Item. Its Way Back.

FINDIGO is an AI-Powered Lost & Found Detective platform designed to connect lost belongings with their rightful owners through structured visual analysis, explainable multi-signal matching, detective ownership verification, and tracked handover workflows.

---

## Key Capabilities

1. **Multi-Step Lost & Found Reporting**
   - Drag-and-drop photograph uploads (`JPG`, `JPEG`, `PNG`, `WEBP` up to 5 MB with magic-byte verification and client compression).
   - Strict separation between public item descriptions and encrypted confidential verification clues.
   - Custody tracking (`with_finder`, `security_desk`, `authorized_office`, `other_safe_custody`).

2. **AI Image & Semantic Analysis (`@google/genai`)**
   - Server-side analysis using `gemini-4-hydrogen` (vision + structured JSON schema) and `gemini-embedding-2` (semantic embeddings).
   - Never guesses unknown attributes—stores `"unknown"` when unconfirmed.
   - Automatically enters an honest **Heuristic Fallback Mode** (`aiSource: "heuristic-fallback"`) when `GEMINI_API_KEY` is unconfigured or unavailable, clearly surfaced in the UI.

3. **Hybrid 6-Signal Matching Engine**
   - Semantic description similarity (`25%`)
   - Visual characteristics (`25%`)
   - Category & brand compatibility (`15%`)
   - Distinctive features (`15%`)
   - Geographic proximity via Haversine distance (`10%`)
   - Temporal proximity (`10%`)
   - Weight normalization for missing fields, anti-inflation guard against category-only matches, duplicate report detection, and privacy-safe match explanations.

4. **Detective Ownership Verification**
   - Generates 3–5 tailored ownership questions from private confidential records without exposing answers.
   - Encrypts claimant answers at rest with AES-256-GCM.
   - Enforces rate limits (`5` attempts per case) and mandatory **human confirmation** before custody release or case completion.

5. **Agentic Recovery Workflow & Audit Logging**
   - 11-stage recovery lifecycle (`report_submitted` → `case_archived`) persisted in SQLite.
   - Controlled tool registry (`analyze_item_report`, `search_candidate_matches`, `calculate_match_confidence`, `generate_verification_questions`, `evaluate_verification_answers`, `create_recovery_case`, `send_user_notification`, `update_recovery_status`, `generate_case_summary`) logged in `agent_logs`.

6. **Protected Messaging, Notifications & Admin Console**
   - Participant-only case conversations, notification center with unread indicators, natural-language Explore & Search, and role-guarded Administrator Console (`/admin`).

---

## Project Structure

```text
server.ts                          # Express + Vite full-stack server entrypoint (port 3000)
src/
  App.tsx                          # Client SPA router
  context/AuthContext.tsx          # Session hydration & toast feedback
  lib/
    api.ts                         # Typed fetch wrapper with CSRF header
    matching/engine.ts             # Pure hybrid matching & duplicate detection engine
    matching/engine.test.ts        # node:test unit tests for matching
    verification/evaluator.ts      # Pure verification evaluator & recovery state machine
    verification/evaluator.test.ts # node:test unit tests for verification & privacy
    validation/schemas.ts          # Zod validation schemas
  server/
    db.ts                          # SQLite (node:sqlite) relational schema & row mappers
    security.ts                    # scrypt hashing, AES-256-GCM, HMAC cookies, rate limiting, upload checks
    ai/geminiService.ts            # @google/genai integration + fallback
    agents/recoveryAgent.ts        # Controlled tool-based recovery agent
    jobs.ts                        # Database-backed async processing queue with retries
    seed.ts                        # Idempotent demo seed data (8+ items, 6 match cases)
    routes.ts                      # REST API endpoints (/api/*)
  components/                      # Reusable UI, layout, and dashboard modules
  pages/                           # Landing, Explore, Auth, Report Wizards, Dashboard
supabase/
  migrations/001_initial_schema.sql # PostgreSQL + pgvector + RLS migration for Supabase
  seed.sql                          # Reference seed script for Supabase
```

---

## Demo Accounts (Seeded Automatically)

- **Owner Account**: `maya.chen@findigo.demo` / `FindigoDemo!2026`
- **Finder Account**: `liam.patel@findigo.demo` / `FindigoDemo!2026`
- **Administrator Account**: `admin@findigo.demo` / `FindigoAdmin!2026` (or `ADMIN_PASSCODE` env var)

*(All demo records are tagged `isDemo: true`, and platform statistics explicitly distinguish seeded demo items from live user submissions.)*

---

## Local Development & Verification

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Configure environment** (copy `.env.example` to `.env`):
   - `GEMINI_API_KEY`: Optional for local fallback, required for live Gemini Vision & Embeddings.
   - `SESSION_SECRET`: Optional 32+ character string for session cookies & AES-256-GCM encryption.
   - `ADMIN_PASSCODE`: Optional override for the administrator password.
3. **Run unit tests**:
   ```bash
   npm test
   ```
4. **TypeScript check & production build**:
   ```bash
   npm run lint
   npm run build
   ```
5. **Start the server**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

---

## Deployment (Node / Cloud Run or Vercel + Supabase)

- **Full-Stack Container / Cloud Run**: Build with `npm run build` and run `npm start` (`tsx server.ts` on port `3000`). Set `GEMINI_API_KEY`, `SESSION_SECRET`, `ADMIN_PASSCODE`, and `APP_URL`.
- **Supabase PostgreSQL Migration**: Apply `supabase/migrations/001_initial_schema.sql` to your Supabase project to provision normalized tables, `pgvector` embeddings, and Row Level Security policies.
