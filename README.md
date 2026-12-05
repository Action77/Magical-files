# File Repository

A starter file repository using:
- GitHub for source control
- Netlify for the static frontend
- Cloudflare Workers for the API
- Cloudflare D1 for metadata
- Cloudflare R2 for file objects

## Current scope
- Public file listing and downloads
- Admin password login
- Admin upload with group, version number, and remark
- Admin delete
- Previous versions are grouped by the explicit group name
- Maximum upload size: 50 MB
- Storage warning threshold: 8 GB (soft warning; not a hard quota)

## Important security setup
Never put the admin password, Cloudflare API token, R2 keys, or signing secrets in frontend files or GitHub.
Set `ADMIN_PASSWORD` and `AUTH_SECRET` as Worker secrets.
Set `ALLOWED_ORIGIN` as a Worker variable to your Netlify site origin, e.g. `https://your-site.netlify.app`.

## 1. Create Cloudflare resources
1. Create an R2 bucket named `file-repository`.
2. Create a D1 database named `file-repository-db`.
3. Apply `migrations/0001_init.sql` to the D1 database.
4. Install Wrangler locally: `npm install -g wrangler`
5. Log in: `wrangler login`

## 2. Configure Worker
Edit `worker/wrangler.toml` and replace `YOUR_D1_DATABASE_ID` with your D1 database ID.
From the `worker` directory:
```bash
wrangler secret put ADMIN_PASSWORD
wrangler secret put AUTH_SECRET
```
Use a long unique admin password and a random secret of at least 32 characters.
Then deploy:
```bash
wrangler deploy
```
Copy the deployed Worker URL.

## 3. Configure frontend
Edit `public/config.js` and set `API_BASE` to the deployed Worker URL (without a trailing slash).

## 4. Deploy frontend to Netlify
Push this repository to GitHub. In Netlify, import the GitHub repository.
Set the publish directory to `public`. No build command is required.
After deployment, set the Worker `ALLOWED_ORIGIN` variable to the exact Netlify site origin, then redeploy the Worker.

## 5. Test
- Open the Netlify URL.
- Public users can browse and download.
- Sign in with the Admin password to upload or delete.
- Use a consistent group name for related versions (e.g. `Exception`).
- Enter the numeric version (e.g. 9 for V9). The highest number is displayed as latest.

## Notifications
This starter includes in-page browser notifications while the site is open and polling for newly uploaded files.
True background push notifications (when the browser/site is closed) require Web Push VAPID keys and browser subscription setup. That is a separate production step and is not represented as completed here.

## Storage note
R2's published free allowance is 10 GB-month of Standard storage, 1 million Class A operations/month and 10 million Class B operations/month, with no R2 internet egress fee. 10 GB is the allowance, not a guaranteed hard cap. Configure billing alerts and keep usage below 8 GB for a buffer.
