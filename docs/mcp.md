# Luma MCP server (local)

One store of tasks, notes and handoffs that every AI client on this machine shares. It replaces the parts of Todoist and Notion listed under Scope. Remote `/api/mcp` (issue #4) is not built yet; it will reuse `mcp/server.ts` once Clerk works.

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

Works: tasks with projects, labels, priorities, due dates, recurrence, subtasks and note links; Markdown notes with folders and tags; search; trash and restore; handoffs; a change history by client.

Not yet: importing from Todoist or Notion, calendar, reminders, attachments, sharing, databases, sync between devices, and a web UI for notes. The web app cannot open this local database because it signs in through Clerk.

## Where data lives

Everything is on this machine, in the ignored `.convex/` folder. **Deleting that folder deletes your data, and nothing backs it up for you.** The backend listens on 127.0.0.1 only. The MCP server signs short-lived tokens with `.luma/signing-key.pem`, and Convex checks ownership on every call. Anyone who can read your files can read your data.

Each deployment has its own signing key (`LUMA_JWKS`, `LUMA_SIGNING_KEY`). `CLERK_JWT_ISSUER_DOMAIN=none` means browser sign-in is off.

## Reaching it from other machines

The backend also serves MCP over HTTP at `http://127.0.0.1:3211/mcp`, for clients that send `Authorization: Bearer luma_…`. Each client gets its own revocable token, and only its hash is stored. It is not exposed beyond this machine yet; hosting is undecided, and there is no command for issuing tokens yet.
