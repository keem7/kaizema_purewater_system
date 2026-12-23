# Kaizema Pure Water Dashboard

## Run locally

1. Install dependencies: `npm install`
2. Start the server: `npm start`
3. Open http://localhost:3000

## Structure

- frontend/: browser UI assets
- backend/: supabase API 
- .env.example: environment variables for deployment

## Defaults

- Employee login: Musa / bangs001
- Admin login: Admin / admin123

## Authentication

- Browser deployments use their current same-origin API.
- Tauri desktop builds use the configured production Vercel API.
- Passwords are stored as bcrypt hashes.
- Public registration creates employee accounts.
- Admin accounts can manage users and issue password-reset codes.

## Install on desktop

Open the deployed site in Chrome or Microsoft Edge and choose **Install on this PC**.
If the browser does not show its install prompt, open the browser menu and select
**Apps → Install this site as an app**. The Windows desktop installer is built with
`npm run build:desktop`.

## Reports and analytics

The existing date-filtered report builder and print/export tools are available to employees and admins. The separate performance analytics view remains admin-only. Historical production records remain unattributed unless their original employee was stored; new and updated records track the user who last saved them.

Daily records can be edited from the dashboard history; deletion remains admin-only. Worker Attendance includes both the existing live clock controls and a retrospective daily logbook with editable employee entries.
