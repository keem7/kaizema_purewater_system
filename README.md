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

## Historical workbook imports

Admins and employees (managers) can import `.xlsx` and `.xls` workbooks up to 4 MB from the **Historical Data Import** tab. Kaizema suggests the worksheet, header row, and column matches automatically; mapping rows follow the workbook's column order so they are easy to compare with the report. Review or adjust the suggestions, ignore unneeded columns, then review and correct the validated preview before confirming. You can cancel or start over before saving. Once saving begins, let the import finish so it does not leave a partial batch.

Daily manufacturing rows retain their original dates and use the existing daily records table, so they appear in the dashboard and date-range reports. Expense rows from compatible workbook tabs (including the Expense and BAI 593 layouts) use the existing Daily Expenses ledger and are included in its existing reports. Suggested categories can be reviewed and changed. Stock, production worksheet, sales worksheet, and Trip System rows use separate date-stamped operational ledgers and appear as selectable sections in date-range reports; they do not replace daily manufacturing records or normal distribution trips. Their mapped source values are preserved, and incomplete or invalid values are flagged rather than filled with assumptions. Calculated summary sheets such as End of Sale-Report should not be imported alongside their source rows.

Dates already in the system or repeated in the workbook are flagged; manufacturing imports skip existing records by default. Expense imports are retry-safe for rows from the same workbook and worksheet. Only admins can explicitly choose to replace a manufacturing record and review the import history from the import tab.
