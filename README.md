# ScoutAI

ScoutAI is a private prospecting and website-audit dashboard I’m building for my Code Platoon capstone. I’m its first user. My goal is to start better conversations with owner-operated service businesses in Raleigh–Durham, starting with plumbers, HVAC companies, and mobile mechanics.

When I reach out to a local business, I want to lead with something concrete. For example, if a plumber’s phone number isn’t tappable on mobile, that gives me a specific issue to discuss. ScoutAI keeps the prospect, the evidence, and the outreach draft together so I don’t have to piece them together across a spreadsheet, a separate audit tool, and email templates. A website finding is a conversation starter, not proof that a business is losing customers.

## MVP workflow

1. **Scout Patrol:** Add a prospect and open its record from a map or list.
2. **Prospect Audit:** Run a mobile homepage audit, save the findings and notes, and choose one observation to lead with.
3. **Suri Outreach:** Have Suri use the saved evidence and notes to draft a short, personalized email. Review and edit the draft, optionally add a booking link, and copy it for manual sending.
4. **Track the outcome:** Update the prospect’s stage as the conversation progresses, including whether a meeting was booked.

## Design and stack

| Layer | Technology and role |
| --- | --- |
| Frontend | React, Vite, and Tailwind CSS for a responsive dashboard based on three wireframes. The design uses near-black backgrounds, smoke-gray panels, and mint accents for primary actions. |
| Backend | Python, Django, and Django REST Framework for the planned API, authentication, and user-scoped prospect data. |
| Database | PostgreSQL for persistent records. |
| Local development | Docker Compose for the Django and PostgreSQL services. |
| AI | Suri is the planned Claude-powered drafting assistant. Requests go through Django so the API key stays out of the browser. |

## Project status

The Django/PostgreSQL scaffold is in the repository. The frontend, DRF endpoints, live maps and audits, and Suri integration are MVP work in progress. The workflow above describes the intended experience, not a claim that the full flow is live. Outreach remains manual: ScoutAI does not send emails automatically.

## Run the backend locally

**Prerequisites:** Git and Docker with Docker Compose.

~~~sh
git clone https://github.com/willunrendered78/Scout-AI.git
cd Scout-AI
~~~

Create a `.env` file beside `compose.yaml` with local-only values:

~~~dotenv
POSTGRES_DB=scoutai
POSTGRES_USER=scoutai
POSTGRES_PASSWORD=replace-with-a-local-password
~~~

Then run:

~~~sh
docker compose up -d --build
docker compose exec backend python manage.py migrate
docker compose exec backend python manage.py check
~~~

The Compose configuration exposes Django at `http://localhost:8001`. To run the Django test suite:

~~~sh
docker compose exec backend python manage.py test
~~~

Frontend setup commands will be documented when the Vite app is committed. Keep `.env` and any keys out of version control. Use fictional records for public demos.

## Author

Will Sheppard · [GitHub](https://github.com/willunrendered78)
