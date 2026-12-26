# Authentication

Luma has one owner. There are no passwords or sign-up.

- **Local MCP (stdio):** signs short-lived tokens with `.luma/signing-key.pem`. See [mcp.md](mcp.md).
- **Other devices and browsers:** a device token from `pnpm luma:token`, checked by hash on every request. See [mcp.md](mcp.md) and [web.md](web.md).
- **Calendar feed:** its own read-only secret link. See [web.md](web.md).

All of them end as an identity signed with the same key. Convex verifies it, and every query and mutation takes the owner from it, never from the request.

## Clerk

The web app used Clerk until it moved to device tokens, because Clerk needs a hosted account and could not open the local database. `convex/auth.config.ts` still accepts a Clerk issuer through `CLERK_JWT_ISSUER_DOMAIN` for a possible hosted version (issue #5). `pnpm luma:setup` sets it to `none`, which accepts nobody.
