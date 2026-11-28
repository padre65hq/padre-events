import "server-only";

/**
 * Sends one plain email from info@padre65.com through Microsoft Graph.
 *
 * Off until the Graph keys are added to Vercel (MAIL_GRAPH_TENANT_ID,
 * MAIL_GRAPH_CLIENT_ID, MAIL_GRAPH_CLIENT_SECRET, optional MAIL_FROM). While off,
 * nothing that depends on it sends anything: "Forgot your code?" falls back to
 * "email info@padre65.com", and admins send set-code links themselves.
 */

const FROM = () => process.env.MAIL_FROM || "info@padre65.com";

export function mailConfigured(): boolean {
  return Boolean(process.env.MAIL_GRAPH_TENANT_ID && process.env.MAIL_GRAPH_CLIENT_ID && process.env.MAIL_GRAPH_CLIENT_SECRET);
}

let cached: { token: string; expiresAt: number } | null = null;

async function token(): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const res = await fetch(`https://login.microsoftonline.com/${process.env.MAIL_GRAPH_TENANT_ID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.MAIL_GRAPH_CLIENT_ID ?? "",
      client_secret: process.env.MAIL_GRAPH_CLIENT_SECRET ?? "",
      scope: "https://graph.microsoft.com/.default",
    }),
  });
  if (!res.ok) throw new Error(`mail: token ${res.status}`);
  const data = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  if (!mailConfigured()) throw new Error("mail: not configured");
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(FROM())}/sendMail`, {
    method: "POST",
    headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json" },
    body: JSON.stringify({
      message: { subject, body: { contentType: "Text", content: text }, toRecipients: [{ emailAddress: { address: to } }] },
      saveToSentItems: true,
    }),
  });
  if (!res.ok) throw new Error(`mail: send ${res.status}`);
}
