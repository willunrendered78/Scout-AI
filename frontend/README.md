# ScoutAI frontend

React + Vite + Tailwind CSS dashboard for ScoutAI. Three connected screens: **Scout Patrol** → **Prospect Audit** → **Suri Outreach**.

## Run it

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm test           # Vitest + Testing Library
npm run build && npm run preview   # production build at http://localhost:4173
```

## Demo mode (default)

`VITE_DATA_MODE=demo` uses fictional prospects and sample audits from `src/api/demoAdapter.js`
(state persists in localStorage; the footer has **Reset demo data** and **Simulate API errors**).
Suri's drafts in demo mode come from a local template, not a live service. Nothing is ever sent.

## Swapping in the real API

Screens only import `api` from `src/api/index.js`. `src/api/liveAdapter.js` is a stub that invents no URLs:
implement each method once the Django route exists, then set `VITE_DATA_MODE=live`
(see `.env.example`). Claude/Anthropic keys stay in Django, never in the browser.

Confirmed today (`backend/prospects/models.py`): `Prospect(id, business_name, city, contacted, owner)`.
No routes, serializers or CORS yet. The screens additionally need:

| Capability | Fields / behavior the UI expects |
|---|---|
| List / get / create prospect | `name`, `city`, `category` (plumbing / hvac / mobile_mechanic), `websiteUrl`, `stage`, `notes` (optional `position {lat,lng}`; otherwise pins sit near the city center) |
| Update prospect | `stage` (needs_audit, audited, draft_ready, contacted, meeting_booked), `notes`, `websiteUrl` |
| Run / get mobile audit | `score`, `ranAt`, `sourceUrl`, `findings[]` (`id`, `title`, `shortTitle`, `severity`, `evidence {summary, metric, sourceUrl, testedAt, method}`, `whyItMayMatter`, `suggestedFix`) |
| Choose finding | `chosenFindingId` per audit |
| Generate draft (Suri) | returns an unsaved `{subject, body}` from the chosen finding + notes + optional booking link |
| Save / get draft | `{to, subject, body, findingId, bookingLink, status: "not_sent"}` |
| Auth | how the browser authenticates (session cookie + CSRF, or token) |

Enforce per-user prospect access in Django (see `.claude/skills/scout-check-prospect-access`).
