# 18. Google sign-in and email setup

Both are optional for local work. Put every value in `server/.env`, then restart the API.

## Account emails

| `AUTH_EMAIL_MODE` | What happens |
| --- | --- |
| `preview` | Each email is saved as a page in `server/.mail`. **Nothing is sent.** Not allowed in production |
| `smtp` | Emails are sent through your mail server |
| `off` | Registration and password reset answer `503 EMAIL_UNAVAILABLE` |

If it is empty, the API uses `smtp` when `SMTP_HOST` is set, and `off` otherwise. The example file uses `preview`.

### Preview

```powershell
Get-ChildItem server\.mail | Sort-Object LastWriteTime | Select-Object -Last 1 | Invoke-Item
```

This opens the newest email in your browser. Git ignores the folder. The files contain working links, so delete them when you are done.

### A real mail server

```ini
AUTH_EMAIL_MODE=smtp
SMTP_HOST=<server from your provider>
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<user name>
SMTP_PASSWORD=<password>
MAIL_FROM=<an address your provider lets you send from>
```

- Port 587 upgrades to an encrypted connection. For port 465, set `SMTP_SECURE=true`.
- Set up SPF, DKIM, and DMARC for your domain with the provider. Otherwise messages may be marked as spam.
- The website says that an email was requested, not that it arrived. A failed delivery is logged without the address or link.
- Test with your own address first. **Real delivery has not been tested in this project yet.**

## Google

The buttons stay hidden until Google is configured.

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create or choose a project.
2. Set up the **OAuth consent screen** with only the `openid`, `email`, and `profile` scopes. While the app is in testing mode, add your own account as a test user.
3. Create an **OAuth client ID** of the type **Web application**.
4. Add this **authorized redirect URI**. It must match exactly:

```
http://localhost:5173/api/v1/auth/google/callback
```

5. Copy the ID and secret:

```ini
APP_ORIGIN=http://localhost:5173
GOOGLE_CLIENT_ID=<client ID>
GOOGLE_CLIENT_SECRET=<client secret>
```

6. Restart the API and open `http://localhost:5173/login`. Use the same address as `APP_ORIGIN`, not `127.0.0.1`.

For production, register `https://<your-domain>/api/v1/auth/google/callback` as a second address. It must be the **website's** address, not the address of the API host, because the cookies belong to the website.

### If it does not work

| Message | Cause |
| --- | --- |
| `redirect_uri_mismatch` on Google's page | The redirect address differs from the one above |
| "Google sign-in was not completed" | It was cancelled, took more than 10 minutes, or the site was opened at another address |
| "already has a FOODBOX account" | Sign in with the password, then link Google under Account Security |
| No Google button | The ID or secret is missing. See `GET /api/v1/auth/options` |

**Sign-in with a real Google account has not been tested yet.** Automated tests use a local server that follows the same protocol, including its signed tokens.

## Names in the Phase 3 brief

| Brief | This project | Reason |
| --- | --- | --- |
| `JWT_ACCESS_SECRET` | `AUTH_SECRET` | Also protects CSRF tokens and digests. A label keeps one use from being accepted as another |
| `AUTH_ACCESS_TTL_MINUTES` | `ACCESS_TOKEN_TTL_SECONDS` | Already existed |
| `APP_BASE_URL` | `APP_ORIGIN` | Already existed |
| `SMTP_PASS` | `SMTP_PASSWORD` | Already existed |
