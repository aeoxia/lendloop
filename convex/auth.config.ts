import type { AuthConfig } from "convex/server";

// Clerk issues the JWT; Convex verifies it. Activate the Convex integration in the Clerk
// dashboard (or create a JWT template named "convex") and set CLERK_JWT_ISSUER_DOMAIN on the
// Convex deployment.
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
