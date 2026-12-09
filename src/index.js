// Cloudflare Worker for the club website.
// Static pages are served straight from the repo (see "assets" in wrangler.jsonc);
// only requests to /api/* reach this code.

import { handleRegistration } from "./registrations.js";
import { json } from "./http.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/registrations") {
      if (request.method !== "POST") {
        return json({ ok: false, errors: ["Method not allowed."] }, 405, { Allow: "POST" });
      }
      return handleRegistration(request, env, ctx);
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ ok: false, errors: ["Not found."] }, 404);
    }

    return env.ASSETS.fetch(request);
  },
};
