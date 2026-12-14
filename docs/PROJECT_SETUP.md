# GetFitGetRich - Project Setup

**CS353 Group Project | Group 03 | Sprint 1**  
**Status:** Initial setup for review. The technologies below are suggestions, not final decisions.

## What we're building

GetFitGetRich is a web app for tracking workouts, food and calories, and how much we spend on food. The aim is to keep fitness and food-budget goals together rather than using separate trackers.

## Suggested technologies
 
| Part | Suggestion | Why |
| --- | --- | --- |
| Frontend | React + Vite | Reusable components and a straightforward development setup |
| Backend | Node.js + Express | Simple way to build a REST API |
| Database | Supabase (PostgreSQL) | Hosted database for accounts and tracking data |
| Authentication | Supabase Auth | Handles sign-in and sessions without building password storage ourselves |
| Backend tests | Vitest + Supertest | Automated checks for API behaviour |
| Collaboration | MU GitLab + Microsoft Teams | Required project tools |

We should agree on the stack as a group before adding database or authentication dependencies.

## What's set up so far

- `frontend/` - Placeholder for the teammate working on the frontend; React has **not** been set up yet.
- `backend/src/app.js` - Express app, including `GET /api/health`.
- `backend/src/server.js` - Starts the API locally on port 3000.
- `backend/tests/health.test.js` - Automated test for the health-check endpoint.
- `docs/` - Space for setup notes, Scrum documentation and individual records.
- `.gitignore` - Keeps dependencies, build files and local secrets out of Git.

The health-check test is passing. Login/logout, database access and the actual frontend still need to be built.

## How to run the backend

You'll need Node.js and npm installed. From the root of the repository:

```bash
cd backend
npm install
npm test
npm run dev
```

Then open **http://localhost:3000/api/health**. You should see:

```json
{"status":"ok"}
```

Press **Ctrl + C** to stop the development server.

## Working together in GitLab

For each task, create a branch, make and test changes, then push it and open a merge request for review. Let's avoid committing directly to `main` so everyone's changes are easier to manage.

The initial setup is being proposed through the `setup/project-skeleton` branch and should be reviewed before merging.

## AI use

We can use AI for coding, ideas, debugging and tests, as encouraged in the module. We should check what it produces, test our work and briefly note significant AI assistance in our development records.

## What I'll work on next

**US2 - Backend login/logout:** Once we agree on authentication, I'll implement the backend side of sign-in/session handling, protection of user-only endpoints, and automated tests. I'll coordinate the API behaviour with whoever is building the login interface.

**Group decisions still needed:** Confirm the stack, agree on who owns frontend setup and database work, and finalise Sprint 1 tasks and estimates together.
