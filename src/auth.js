// Who is this official? Used by every page in the officials' area (/admin).
//
// Two checks, both must pass:
//  1. Cloudflare Access has signed them in. Access sits in front of /admin and adds a
//     signed token (Cf-Access-Jwt-Assertion header) to every request it lets through.
//     We check that token ourselves too, so a mistake in the Access settings locks
//     people out rather than letting them in.
//  2. Their email is in the staff table, which gives their role.
//
// Local testing (wrangler dev on your PC) has no Access in front of it. There, and only
// there, DEV_ADMIN_EMAIL from .dev.vars stands in for the signed-in email.

import { createRemoteJWKSet, jwtVerify } from "jose";

let jwks = null;
let jwksDomain = null;

function keysFor(teamDomain) {
  if (!jwks || jwksDomain !== teamDomain) {
    jwks = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    jwksDomain = teamDomain;
  }
  return jwks;
}

function isLocal(url) {
  return url.hostname === "127.0.0.1" || url.hostname === "localhost";
}

// The signed-in email, or null if the request isn't properly signed in.
async function signedInEmail(request, env) {
  const url = new URL(request.url);
  if (isLocal(url) && env.DEV_ADMIN_EMAIL) return env.DEV_ADMIN_EMAIL;

  const team = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  if (!team || !aud) return null;   // not set up for this site: refuse everyone

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, keysFor(team), { issuer: team, audience: aud });
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

// { email, name, role } for a signed-in official, or { email, role: null } when signed in
// but not in the staff table, or null when not signed in at all.
export async function getOfficial(request, env) {
  const email = await signedInEmail(request, env);
  if (!email) return null;
  const row = await env.DB
    .prepare("SELECT email, name, role FROM staff WHERE email = ?")
    .bind(email)
    .first();
  return row ? { email: row.email, name: row.name, role: row.role } : { email, role: null };
}
