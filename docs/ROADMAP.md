# BriefReady — Future Roadmap

## Immediate Release Operations (Environment Configuration)
1. **Provision Managed MySQL (`MYSQL_URL`):** Supply a production MySQL 8+ connection string (e.g., PlanetScale / AWS RDS / Aiven with TLS), run `npm run migrate`, and execute `npm run test:mysql` to certify live MySQL persistence.
2. **Replace Live `GEMINI_API_KEY`:** Configure a valid Google AI Studio key so live unmocked Gemini analysis executes without falling back to secondary providers.

## Phase 1: Reliability & Serverless Scaling
- **Shared Rate-Limit Store:** Move `express-rate-limit` counters from per-process memory to Redis so multi-instance serverless deployments share OTP/AI throttles consistently.
- **Scanned-PDF OCR Pipeline:** Render PDF pages to images and route image-only PDFs automatically through `tesseract.js` / Gemini Vision rather than only flagging them as non-searchable.

## Phase 2: Workflow Integrations
- **Tracker Export:** One-click checklist export to Markdown, CSV, Jira, Linear, or GitHub Issues.
- **Diffable Revisions:** Side-by-side comparison across re-analyses showing newly added vs preserved manual checklist items.
- **Role-Based Team Sharing:** Read-only client sign-off links for reviewing Clarifying Questions and Confirmed Quotes without exposing workspace edit controls.
