// Emails sent when a registration arrives. Plan: docs/registration-database-schema.md (Emails).
//
// Email needs the club's own domain. Until it is set up there is no EMAIL binding in
// wrangler.jsonc, so these functions only log that an email was skipped – never the
// address or any content.
//
// When the domain is ready: add the email binding to wrangler.jsonc, set CLUB_EMAIL
// and FROM_EMAIL to real addresses, and check send() below against Cloudflare's docs.

// To the club: says only that a form arrived. No names or details, because emails get
// forwarded and sit in inboxes for years.
export function sendClubNotification(env, { possibleUpdate }) {
  const text = possibleUpdate
    ? "A new junior registration has arrived. It may be an update to an existing player.\n\nPlease log in to the club's admin area to view it."
    : "A new junior registration has arrived.\n\nPlease log in to the club's admin area to view it.";
  return send(env, "club notification", {
    to: env.CLUB_EMAIL,
    subject: "New junior registration",
    text,
  });
}

// To the parent: a receipt with the child's first name only. No medical details and no
// copy of their answers.
export function sendParentReceipt(env, { to, childFirstName }) {
  return send(env, "parent receipt", {
    to,
    subject: "Junior registration received – Keymer & Hassocks Cricket Club",
    text:
      `Thank you – we've received ${childFirstName}'s junior registration.\n\n` +
      "A member of the junior section will be in touch. If you didn't send this form, " +
      "please contact the club.\n\nKeymer & Hassocks Cricket Club",
  });
}

async function send(env, kind, message) {
  if (!env.EMAIL || !env.FROM_EMAIL || !message.to) {
    console.log(`Email skipped (${kind}): email is not set up yet.`);
    return;
  }
  try {
    await env.EMAIL.send({ from: env.FROM_EMAIL, ...message });
  } catch (err) {
    // The registration is already saved; a failed email must not undo it.
    console.error(`Email failed (${kind}): ${err?.message ?? err}`);
  }
}
