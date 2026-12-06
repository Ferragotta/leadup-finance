# LeadUp Finance

LeadUp Finance is a React/Vite frontend with an Express/Prisma API. The working flows are authenticated payment requests, role-scoped approvals, timesheets, user management, and voucher generation. Payment confirmation and the persisted cashbook are guarded by a production feature flag; receipt entry, report generation, and department/project administration remain incomplete.

## Local frontend

1. Install Node.js LTS and npm.
2. From the project root, run `npm ci`.
3. Configure `VITE_API_URL` in the local Vite environment.
4. Run `npm run dev`.

The backend and dedicated test database setup are documented in `backend/README.md`. Do not use production database URLs for local development or automated tests.

## Deployment preparation

The repository includes `render.yaml` for the backend and `vercel.json` for the frontend. Set deployment environment variables in Render and Vercel's private project settings; never put credentials in this repository. Required variables and the guarded test workflow are documented in `backend/README.md`.

The mandatory first-login password-change flow is included in the backend and frontend. Apply its migration before deploying code that reads the new field.

Production deployment, production migration execution, payment-confirmation enablement, and real account provisioning require management approval. The production provisioning script is separate and is not part of deployment. Do not enable payment confirmation until payment authority and the cashbook transaction conventions have been approved.
