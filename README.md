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
