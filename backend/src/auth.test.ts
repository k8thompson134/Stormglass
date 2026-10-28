import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import { registerAuth } from "./auth.js";

function buildApp(token: string | null) {
  const app = Fastify();
  registerAuth(app, token);
  app.get("/api/weather/history", async (request) => ({ authed: request.hasValidToken }));
  app.get("/api/symptoms", async () => ({ ok: true }));
  app.post("/api/settings/location", async () => ({ ok: true }));
  app.post("/api/push/subscribe", async () => ({ ok: true }));
  app.get("/api/new-route", async () => ({ ok: true }));
  app.get("/health", async () => ({ ok: true }));
  return app;
}

const bearer = { authorization: "Bearer secret" };

describe("registerAuth", () => {
  it("lets public weather reads through without a token, marked unauthenticated", async () => {
    const res = await buildApp("secret").inject({ url: "/api/weather/history?hours=24" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ authed: false });
  });

  it("marks requests with the right token as authenticated", async () => {
    const res = await buildApp("secret").inject({ url: "/api/weather/history", headers: bearer });
    expect(res.json()).toEqual({ authed: true });
  });

  it("requires the token for symptoms, changing location, and routes not on the public list", async () => {
    const app = buildApp("secret");
    expect((await app.inject({ url: "/api/symptoms?days=30" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/settings/location" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/new-route" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/symptoms", headers: { authorization: "Bearer wrong" } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/symptoms", headers: bearer })).statusCode).toBe(200);
  });

  it("treats HEAD on a public GET route as public, and HEAD on a private one as private", async () => {
    const app = buildApp("secret");
    expect((await app.inject({ method: "HEAD", url: "/api/weather/history" })).statusCode).toBe(200);
    expect((await app.inject({ method: "HEAD", url: "/api/symptoms" })).statusCode).toBe(401);
  });

  it("leaves push subscriptions and non-API paths open", async () => {
    const app = buildApp("secret");
    expect((await app.inject({ method: "POST", url: "/api/push/subscribe" })).statusCode).toBe(200);
    expect((await app.inject({ url: "/health" })).statusCode).toBe(200);
  });

  it("allows everything when no token is configured", async () => {
    const app = buildApp(null);
    expect((await app.inject({ url: "/api/symptoms" })).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/weather/history" })).json()).toEqual({ authed: true });
  });
});
