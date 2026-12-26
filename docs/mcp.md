# Luma MCP server (local)

One store of tasks, notes, events and handoffs that every AI client on this machine shares. It replaces the parts of Todoist and Notion listed under Scope.

## Set up

    pnpm install
    pnpm luma:setup   # creates the local database and signing key; rerun after changing convex/

Then connect clients, replacing `/path/to/luma`:

    claude mcp add --scope user luma -- node --import /path/to/luma/node_modules/tsx/dist/loader.mjs /path/to/luma/mcp/stdio.ts
    codex mcp add luma -- node --import /path/to/luma/node_modules/tsx/dist/loader.mjs /path/to/luma/mcp/stdio.ts

Any client that runs stdio MCP servers can use the same command. The first tool call starts the backend if it is not running.

## Moving between clients

Say "hand this off" in one client, then "continue where I left off" in another. The first calls `save_handoff`; the second calls `get_handoff`, which also returns the current state of linked tasks.

## Scope

Works: tasks with projects, labels, priorities, due dates, recurrence, subtasks, note links and reminders; Markdown notes with folders and tags; search; trash and restore; handoffs; a change history by client.

Not yet: attachments, sharing with other people, and databases. Events are Luma's own; it does not read your existing calendars. People use the same data in the [web app](web.md).

## Where data lives

Everything is on this machine, in the ignored `.convex/` folder. **Deleting that folder deletes your data.** The backend listens on 127.0.0.1 only. The MCP server signs short-lived tokens with `.luma/signing-key.pem`, and Convex checks ownership on every call. Anyone who can read your files can read your data.

Each deployment has its own signing key (`LUMA_JWKS`, `LUMA_SIGNING_KEY`). `CLERK_JWT_ISSUER_DOMAIN=none` means browser sign-in is off.

## Run it as a service (macOS)

    pnpm luma:install     # start at login, restart if it stops, back up nightly at 3:30
    pnpm luma:backup      # back up now

Backups go to `~/Library/Application Support/Luma/backups`, and the newest 30 are kept. They are on the same disk, so they cover mistakes, not a dead drive; copy them elsewhere for that. To restore: `pnpm exec convex import --replace-all FILE.zip --env-file .luma/deploy.env`, which overwrites everything in Luma. Then run `pnpm luma:setup`; without it, notes from backups made before the web app existed stay missing from lists.

## Reaching it from other machines

    pnpm luma:share                  # tailnet only, HTTPS port 8447: the web app at / and MCP at /mcp
    pnpm luma:token create laptop    # prints the commands to run on that device
    pnpm luma:token list
    pnpm luma:token revoke laptop

Each device gets its own token, only its hash is stored, and the name shows up in the change history. Every token has full access to your data. A reminder (`remindAt`) is stored by Luma and shown by the [iPhone app](ios.md); without that app paired, nothing goes off.

The Claude and ChatGPT phone apps cannot connect: their connectors run on servers outside your tailnet.

To stop sharing: `tailscale serve --https=8447 off`.

## Importing

    pnpm luma:import todoist --token-file FILE --skip-project "Getting Started 👋"
    pnpm luma:import notion EXPORT.zip     # Notion: Settings > Export all workspace content > Markdown & CSV

Both preview first; add `--apply` to write. Running one again adds only new items and never overwrites edits made in Luma. Todoist sections become labels. Completed tasks, comments and attachments are not imported, and the preview says what was left out.
