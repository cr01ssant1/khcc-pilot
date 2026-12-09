// Small helpers for JSON responses.

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

// A failed request: one or more messages the form can show to the parent.
export function fail(status, ...errors) {
  return json({ ok: false, errors }, status);
}
