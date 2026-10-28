import type { FastifyInstance } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    hasValidToken: boolean;
  }
}

// The public site reads weather and manages its own push subscriptions without a
// token; everything else under /api/ (symptoms, changing the polled location, the
// briefing, and any route added later) needs the bearer token. Matched on the route
// pattern, not the raw URL, so query strings don't matter.
const PUBLIC_ROUTES = new Set([
  "GET /api/weather/current",
  "GET /api/weather/history", // symptomSeverity is left out without a token
  "GET /api/weather/pressure-baseline",
  "GET /api/weather/aqi-forecast",
  "GET /api/weather/aqi-burden",
  "GET /api/settings",
  "GET /api/geocode",
]);

export function isPublicRoute(method: string, route: string | undefined): boolean {
  if (!route) return false;
  // Push alerts are open to any visitor and scoped by their own subscription endpoint.
  if (route.startsWith("/api/push/")) return true;
  // Fastify answers HEAD on every GET route, so a public GET is public for HEAD too
  // (uptime monitors probe with HEAD).
  return PUBLIC_ROUTES.has(`${method === "HEAD" ? "GET" : method} ${route}`);
}

// With no token configured (local dev) every request counts as authorized.
export function registerAuth(app: FastifyInstance, token: string | null): void {
  app.decorateRequest("hasValidToken", false);
  app.addHook("onRequest", async (request, reply) => {
    request.hasValidToken = !token || request.headers.authorization === `Bearer ${token}`;
    if (!request.url.startsWith("/api/") || request.hasValidToken) return;
    if (isPublicRoute(request.method, request.routeOptions.url)) return;
    return reply.status(401).send({ error: "Unauthorized" });
  });
}
