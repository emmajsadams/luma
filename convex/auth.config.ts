import type { AuthConfig } from "convex/server";
// Exactly one provider. Convex rejects the deploy if a variable read here is unset, so this fails closed.
// "local" trusts a key pair generated on this machine (scripts/local.ts); never use it on a cloud deployment.
const issuer = process.env.CLERK_JWT_ISSUER_DOMAIN!;
export default {
  providers: issuer === "local"
    ? [{ type: "customJwt", issuer: "https://local.luma.invalid", applicationID: "luma-local", algorithm: "ES256", jwks: process.env.LUMA_LOCAL_JWKS! }]
    : [{ domain: issuer, applicationID: "convex" }],
} satisfies AuthConfig;
