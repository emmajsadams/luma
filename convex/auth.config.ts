import type { AuthConfig } from "convex/server";
// Two issuers. Luma signs short-lived tokens for its own MCP server, with a key unique to each deployment.
// Clerk signs in browsers; set CLERK_JWT_ISSUER_DOMAIN to "none" until it is configured.
// Convex rejects a deploy if a variable read here is unset, so a missing key fails closed.
const clerk = process.env.CLERK_JWT_ISSUER_DOMAIN!;
export default {
  providers: [
    { type: "customJwt" as const, issuer: "https://mcp.luma.invalid", applicationID: "luma-mcp", algorithm: "ES256" as const, jwks: process.env.LUMA_JWKS! },
    ...(clerk === "none" ? [] : [{ domain: clerk, applicationID: "convex" }]),
  ],
} satisfies AuthConfig;
