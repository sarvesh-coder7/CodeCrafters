# BriefReady

BriefReady is an AI-powered project requirement analysis and developer handoff platform. Clients and product teams can submit rough notes, conversations, documents (PDF, DOC, DOCX, TXT), and UI screenshots/images (JPG, PNG, WEBP, GIF), and BriefReady transforms them into a structured, evidence-grounded 16-section project development blueprint.

## Features

- **Supabase Authentication & Profiles:** Secure registration, login, logout, HttpOnly cookie + Bearer token sessions, and `public.profiles` sync.
- **Multi-Provider AI Analysis with Automatic Fallback:** Prioritizes configured AI providers (`groq`, `gemini`, `astra`, `grok`) with exponential-backoff retries on transient errors and immediate fallback on provider failures.
- **16-Section Structured Project Blueprint:** Generates Project Overview, Workflow, User Roles, Feature Breakdown, Tech Stack, Database Design, UI/UX Structure, Backend & APIs, User Journeys, Integrations, Security, Roadmap, Testing, Risks, Grouped Client Questions, and Final MVP Summary.
- **Source-Grounded Evidence Verification:** Verifies quoted phrases against client text and uploaded files, stripping placeholder metadata (`unknown`, `null`, `undefined`).
- **Document & Image Processing:** Extracts text from PDF/DOCX/TXT, runs OCR on uploaded images, and cleans up temporary uploads automatically.
- **Analysis History:** Authenticated users can view and delete their saved project briefs.

## Technology Stack

- **Frontend:** HTML5, CSS3, Vanilla JavaScript, Vite (`vite.config.js` with `/api` proxy)
- **Backend:** Node.js, Express.js, Helmet, CORS, Morgan, Multer, Zod
- **Authentication & Profiles:** Supabase Auth + Supabase PostgreSQL (`@supabase/supabase-js`)
- **Document/Image Processing:** `pdf-parse`, `mammoth`, `tesseract.js`
- **AI Providers:** Groq, Google Gemini, Astra AI, Grok (xAI)

## Project Structure

```text
CodeCrafters/
├── frontend/
│   ├── assets/
│   ├── css/
│   ├── js/
│   ├── index.html
│   ├── about.html
│   ├── analysepage.html
│   ├── history.html
│   ├── login.html
│   ├── profile.html
│   └── registration.html
├── backend/
│   ├── src/
│   │   ├── ai/
│   │   │   ├── providers/
│   │   │   └── providerManager.js
│   │   ├── config/
│   │   ├── controllers/
│   │   ├── middleware/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── utils/
│   │   ├── validators/
│   │   ├── app.js
│   │   └── server.js
│   ├── tests/
│   ├── .env.example
│   ├── .gitignore
│   └── package.json
├── scripts/
│   └── dev.js
├── .env.example
├── .gitignore
├── package.json
├── vite.config.js
└── README.md
```

## Prerequisites

- Node.js 22+ (for `node --watch`, `node:sqlite`, and `node:test`)
- npm 10+
- A Supabase project
- At least one configured AI provider API key (e.g., `GROQ_API_KEY` or `GEMINI_API_KEY`)

## Installation

```bash
npm install
cd backend
npm install
cd ..
```

## Environment Setup

1. Copy `backend/.env.example` to `backend/.env`.
2. Fill in your Supabase and AI provider credentials in `backend/.env` (never commit `.env` files).

### Supabase Setup

In `backend/.env`, configure:
- `SUPABASE_URL`: Your Supabase project URL
- `SUPABASE_PUBLISHABLE_KEY`: Your Supabase anon/publishable key
- `SUPABASE_SECRET_KEY`: Your Supabase service_role/secret key (server-side only)

Ensure `public.profiles` exists with columns `id` (UUID primary key referencing `auth.users`), `full_name` (text), `phone` (text), `created_at` (timestamptz), and `updated_at` (timestamptz) with Row Level Security enabled.

### AI Provider Configuration

Configure `AI_PRIMARY_PROVIDER` and `AI_FALLBACK_PROVIDERS` in `backend/.env`:

```env
AI_PRIMARY_PROVIDER=groq
AI_FALLBACK_PROVIDERS=gemini,astra,grok
AI_TIMEOUT_MS=45000
AI_MAX_RETRIES=2
```

Set the API key(s) for the providers you want active (`GROQ_API_KEY`, `GEMINI_API_KEY`, `ASTRA_API_KEY` + `ASTRA_BASE_URL` + `ASTRA_MODEL`, or `GROK_API_KEY`).

## Running the Application

- **Start both frontend and backend together (root):**
  ```bash
  npm run dev
  ```
- **Start backend only:**
  ```bash
  npm run dev:backend
  ```
- **Start frontend only:**
  ```bash
  npm run dev:frontend
  ```

URLs:
- Frontend: `http://localhost:5173`
- Backend: `http://localhost:5000`
- Health check: `http://localhost:5000/api/health`
- AI configuration health: `http://localhost:5000/api/ai/health`

## Testing & Linting

```bash
npm test
npm run lint
```

Tests use Node's built-in test runner (`node --test`) with mocked AI providers so they do not consume API quota.

## API Endpoints

- `GET /api/health` — Server and live Supabase connectivity check
- `GET /api/ai/health` — AI provider configuration status (no secret exposure)
- `POST /api/auth/register` — Register user via Supabase Auth and sync profile
- `POST /api/auth/login` — Authenticate user and issue session cookie + token
- `POST /api/auth/logout` — Clear session cookie
- `GET /api/auth/me` — Get current authenticated user
- `GET /api/users/me` — Get authenticated user's profile
- `PATCH /api/users/me` — Update authenticated user's profile
- `DELETE /api/users/me` — Delete authenticated user's account
- `POST /api/analyse` & `POST /api/analyzer/analyze` — Analyze conversation and attachments (authenticated)
- `GET /api/history`, `GET /api/history/:id`, `DELETE /api/history/:id` — Manage saved analyses (authenticated)

## Production Build & Deployment

```bash
npm run build
npm start
```

`npm run build` outputs the static frontend bundle to `dist/`, and `npm start` runs `backend/src/server.js` (set `NODE_ENV=production` and configure `CORS_ORIGIN` / `FRONTEND_URL` for your production domain).

## Troubleshooting

- **`Port 5000 is already in use`:** Another backend instance is already running on port 5000. Stop the existing `node` process or set a different `PORT` in `backend/.env` (and update `VITE_API_BASE_URL` if running Vite separately).
- **`All AI providers are currently unavailable`:** Check `GET /api/ai/health` to verify which provider keys and models are configured in `backend/.env`.
- **Supabase connection `degraded`:** Verify `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` in `backend/.env`.
