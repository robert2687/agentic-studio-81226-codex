# Private Studio on Cloudflare

This setup runs one Node process on your Mac behind Cloudflare Tunnel and Access. SQLite, Git repositories and local tools stay on the Mac. Both processes must stay running and the Mac must stay awake. This is a single-user workspace. Allow only your own identity because some routes, including release downloads, rely entirely on Access for remote authorization.

## One-time setup

1. Use a domain managed in your Cloudflare account. Pick a dedicated hostname such as `studio.example.com`. Before creating DNS, [create a self-hosted Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) for the entire hostname. Add an Allow policy for your exact email. Avoid bypass rules. Enable HTTPS redirection and bypass caching for the hostname.
2. Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/) on PATH or use the verified local binary in this checkout. From the project root, run the following commands in one shell.

   ```sh
   export PATH="$PWD/.cloudflare-tools:$PATH"
   cloudflared tunnel login
   cloudflared tunnel create agentic-studio
   umask 077
   cp -n .env.example .env
   ```

3. Edit the ignored `.env` file. Set `STUDIO_PUBLIC_HOST` to the hostname alone, `STUDIO_SETTINGS_PASSWORD` to a unique random password of at least 16 characters, and `CF_TUNNEL_ID` to the new UUID. Set `CF_ACCESS_TEAM` to the prefix before `.cloudflareaccess.com` and `CF_ACCESS_AUD` to the application's audience tag. Preserve your existing `STUDIO_CREDENTIAL_KEY` if used. Keep the tunnel credentials at `~/.cloudflared/<UUID>.json`. Keep all secrets outside Git. For GitHub OAuth use the same HTTPS callback in GitHub and `STUDIO_GITHUB_CALLBACK_URL` ending in `/api/github/oauth/callback`.
4. Run `npm run cloudflare:check`. This validates local configuration and credential file presence. It cannot verify the account policy. After confirming Access covers the whole hostname, run `cloudflared tunnel route dns agentic-studio studio.example.com` with your hostname.

## Start and verify

Stop any previous Studio process first. Never run two instances against the same data directory. In one terminal run `npm run start:cloudflare`. In another run `npm run deploy`. The latter validates the configuration, checks the origin and runs the named connector in the foreground. It does not create DNS or upload files.

In a signed-out private window open the HTTPS hostname and `/api/health`. Both must require Access sign-in. After signing in, check Settings login, generation, preview and download. Stop the connector immediately if anonymous requests reach Studio. The [connector validates the Access token](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/origin-parameters/) before forwarding. Studio checks forwarded headers but does not verify the signature itself. Keep port 4173 on loopback. Do not substitute an unprotected proxy or Quick Tunnel.

Press Ctrl+C in the connector terminal to stop remote access. Stop the hosted origin and run `npm start` without hosted environment variables for local-only use. Remove the tunnel DNS record before retiring its Access policy.

The archived `wrangler.static.jsonc` only publishes public assets. It cannot run Studio. See [Cloudflare's named tunnel guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/) for credential and routing details.
