# Savepoint 2.0

Savepoint is a single-account game library with Polish and English interfaces, 24 themes, and optional animated backgrounds. Track platforms, editions, play status, and covers. Browse, filter, and sort the library or import and export it as JSON. Optional Gemini features identify games from photos, suggest covers, and flag duplicate entries for review.

Cloudflare Pages serves the frontend from `public/`. Pages Functions run the API on Cloudflare Workers. D1 stores games and sessions, R2 stores private cover copies, and Turnstile protects sign-in. The frontend requires no build step.

## Back up and restore your collection

Choose **Export data** in the application menu. Savepoint reads the latest collection from the server and checks its version. If another tab changes the collection during the download, retry the export. Keep the downloaded JSON file private.

- **Include private covers and duplicate decisions** is on by default. When either is present, the file includes a version 2 snapshot and each distinct private image once. Covers without a stored copy retain their source link. Savepoint reports how many links have no private file.
- Turn the option off for a smaller JSON array of games and cover links. Savepoint also uses this format when the collection has no private copies or decisions. It still accepts older JSON arrays.
- A backup can hold up to 100,000 games and duplicate decisions combined. Game data and metadata are limited to 40 MiB, with a separate 40 MiB limit on normalized rows. Private images can add up to 512 MiB before base64 encoding, with a 5 MiB limit per image. Keep the downloaded file in its original form so that byte offsets and checksums remain valid.

Choose **Import data** and review the counts before confirming. Import replaces the current collection and its duplicate decisions. Export a fresh backup first if you want to keep them. Importing a games-only array clears the previous duplicate decisions.

Savepoint checks the file and any included checksums before asking for confirmation. Games and decisions are then saved together in one D1 transaction. A change in another tab after the version check cancels the replacement. Private covers are restored separately to R2 after the collection reloads. Existing valid copies are reused. If storage is full or a transfer fails, keep the backup file. Check the current collection for later edits before repeating an import.

## Review and edit games

**Select matching games** adds the latest search results to your selection. **Select all games** includes the entire collection. A later filter can hide selected games. Check the hidden count and title preview in the confirmation dialog before deleting. Bulk deletion cannot be undone.

Duplicate review initially compares one representative of an identical title and platform group with its other members. Select **Compare every copy with every other copy** for an exhaustive comparison of identical entries. Review one page at a time. Skipping suggestions leaves them undecided.

## Deploy to Cloudflare Pages

Use a Cloudflare account with D1 and R2 enabled. For the command-line steps, install Node.js 22 or later and npm, then open a terminal in the GitHub repository root. Workers Paid is recommended for large imports and photo recognition because these workflows can use more CPU time or subrequests than the Free plan allows. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

### 1. Connect the GitHub repository

1. In the Cloudflare dashboard, open **Workers & Pages → Create application → Pages → Connect to Git**.
2. Authorize Cloudflare to access the GitHub repository and select `savepoint-game-library`.
3. Set the following values and select **Save and Deploy**.

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Framework preset | None |
| Build command | Leave blank |
| Build output directory | `public` |
| Root directory | Leave blank to use the repository root |

Cloudflare builds the Pages Functions from the root-level `functions/` directory. The application can accept sign-ins after you complete the storage and Turnstile setup below. [Cloudflare Pages Git integration guide](https://developers.cloudflare.com/pages/get-started/git-integration/)

### 2. Create and connect D1 and R2

Create one D1 database and one private R2 bucket. These example names can be customized.

```bash
npx wrangler@4 login
npx wrangler@4 d1 create savepoint-db
npx wrangler@4 r2 bucket create savepoint-covers
```

Copy the configuration template to a local file.

```bash
cp wrangler.cleanup.jsonc wrangler.cleanup.local.jsonc
```

In the local file, set `database_name` and `database_id` to the database created above and set `bucket_name` to the same private R2 bucket used by Pages. Then initialize the database.

```bash
npx wrangler@4 d1 migrations apply DB --remote --config wrangler.cleanup.local.jsonc
```

In your Pages project, set the **Production** Functions compatibility date to `2026-12-22` or newer. Open **Settings → Bindings** for **Production** and add both bindings. Keep public access disabled on the R2 bucket. [Pages Functions bindings](https://developers.cloudflare.com/pages/functions/bindings/)

| Binding name | Type | Resource |
| --- | --- | --- |
| `DB` | D1 database | The database created above |
| `COVERS` | R2 bucket | The private bucket created above |

### 3. Configure sign-in

1. Choose your production hostname. Use the project's `pages.dev` address or attach your own hostname under **Custom domains**.
2. Create a Cloudflare Turnstile widget and authorize that hostname in the widget settings. Use production Turnstile keys. [Turnstile setup](https://developers.cloudflare.com/turnstile/get-started/)
3. Run `node scripts/password.mjs` and enter the password you want to use. The script prints the salt and hash for the application.
4. Under your Pages project's **Settings → Variables and Secrets**, add the following to **Production**. Use the Secret type where indicated.

| Name | Type | Value |
| --- | --- | --- |
| `APP_USERNAME` | Secret | Your chosen Savepoint username |
| `APP_PASSWORD_SALT` | Secret | Salt printed by the password script |
| `APP_PASSWORD_HASH` | Secret | Hash printed by the password script |
| `TURNSTILE_SITE_KEY` | Text | Public site key for your Turnstile widget |
| `TURNSTILE_SECRET_KEY` | Secret | Private secret key for the same widget |
| `APP_ORIGIN` | Text | Optional production origin, such as `https://savepoint.example.com`, with no trailing slash. Set it to restrict the API to a single origin. |
| `COVER_BACKUP_ALLOWED_HOSTS` | Text | Optional comma-separated list of trusted HTTPS hostnames for cover previews and private copies. The list applies to the source and each redirect. Savepoint serves covers through its own origin and displays the cover placeholder when a trusted copy is unavailable. |

### 4. Enable AI and email notifications

Add these Production variables and secrets for the features you want to enable.

| Feature | Configuration |
| --- | --- |
| Gemini photo recognition, cover selection, and duplicate detection | Set `AI_ENABLED` to `true` and store `GEMINI_API_KEY` as a secret. Optional text settings are `GEMINI_MODEL` (default `gemini-3.5-flash-lite`) and `AI_HOURLY_LIMIT` (default `20`). |
| IGDB cover search | Set `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET` as secrets from your Twitch application. |
| SteamGridDB cover search | Set `STEAMGRIDDB_API_KEY` as a secret. Wikipedia cover suggestions use a public API. |

Login notifications require `MAIL_FROM` and `MAIL_TO`. Save either address as a secret if it should be hidden in the dashboard. Set the variables for your chosen sending method.

- **SMTP mailbox.** Set `SMTP_HOST` to your provider's SMTP hostname and save the mailbox password as the `SMTP_PASSWORD` secret. Savepoint connects with implicit TLS on port 465 and uses `MAIL_FROM` as the SMTP username. You can keep the site's `pages.dev` hostname.
- **Cloudflare Email Service.** Leave `SMTP_HOST` unset. Set `CF_EMAIL_ACCOUNT_ID` as text and `CF_EMAIL_TOKEN` as a secret. Use an API token with permission to send email, a domain onboarded for sending, and a verified recipient on Workers Free. [Cloudflare Email Service setup](https://developers.cloudflare.com/email-service/get-started/send-emails/)

### 5. Redeploy and verify

1. In the Pages project's **Deployments** tab, redeploy the production commit so the Functions receive the bindings and variables. Future commits to `main` deploy through the GitHub integration.
2. Deploy the scheduled cleanup Worker from the same local configuration. It has no public URL. Every 15 minutes it clears expired records and removes a bounded batch of cover copies that have been unused for at least 24 hours.

   ```bash
   npx wrangler@4 deploy --config wrangler.cleanup.local.jsonc
   ```

3. Open your production HTTPS URL and sign in. Save a test game, refresh the page, and sign out. Check photo recognition, cover search, duplicate detection, and email delivery if you configured those integrations.

If you enable preview deployments, configure preview credentials and storage separately.

### Update an existing deployment

Apply the pending D1 migrations from the updated checkout before merging it into the production branch. The transfer, authentication, and cover-usage migrations add fields and tables that the preceding release can ignore during a rollback. A deliberately restored password needs a newly generated salt and hash so its retired credential fingerprint stays retired.

```bash
npx wrangler@4 d1 migrations apply DB --remote --config wrangler.cleanup.local.jsonc
```

After Pages is deployed, redeploy the cleanup Worker with the `DB` and `COVERS` bindings from the production project.

## Run locally

Copy the example variables and generate credentials. Put the username, salt, and hash in `.dev.vars` before starting Pages. The example includes Cloudflare's local test keys, which require internet access to Turnstile.

```bash
install -m 600 .dev.vars.example .dev.vars
node scripts/password.mjs
npx wrangler@4 d1 migrations apply DB --local --config wrangler.cleanup.jsonc
npx wrangler@4 pages dev public --port 8788 --compatibility-date 2026-12-22 --d1 DB=00000000-0000-0000-0000-000000000000 --r2 COVERS=savepoint-covers
```

For the local smoke test, use an empty local database and leave `AI_ENABLED=false`. Set `SAVEPOINT_TEST_USERNAME` and `SAVEPOINT_TEST_PASSWORD` in your shell to the local account credentials, then run `node tests/wrangler-smoke.mjs http://127.0.0.1:8788`.
