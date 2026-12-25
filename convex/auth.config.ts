import { AuthConfig } from "convex/server";

// Convex checks every Clerk token against this issuer before any function runs.
// Set CLERK_JWT_ISSUER_DOMAIN on the Convex deployment (see README).
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
