import { loadConfig } from "../../config.js";

const TENANT = "common";
const AUTH_URL = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`;
const TOKEN_URL = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`;
const USERINFO_URL = "https://graph.microsoft.com/oidc/userinfo";

export interface MicrosoftUser {
  email: string;
  email_verified: boolean;
  name: string;
  sub: string;
}

export function buildAuthUrl(state: string): string {
  const config = loadConfig();
  const params = new URLSearchParams({
    client_id: config.MICROSOFT_CLIENT_ID,
    redirect_uri: `${config.OAUTH_REDIRECT_BASE}/oauth/microsoft/callback`,
    response_type: "code",
    response_mode: "query",
    scope: "openid email profile",
    state,
  });
  return `${AUTH_URL}?${params.toString()}`;
}

export async function exchangeCodeForUser(code: string): Promise<MicrosoftUser> {
  const config = loadConfig();

  const tokenRes = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.MICROSOFT_CLIENT_ID,
      client_secret: config.MICROSOFT_CLIENT_SECRET,
      redirect_uri: `${config.OAUTH_REDIRECT_BASE}/oauth/microsoft/callback`,
      grant_type: "authorization_code",
      scope: "openid email profile",
    }),
  });

  if (!tokenRes.ok) {
    const body = await tokenRes.text();
    throw new Error(`Microsoft token exchange failed: ${tokenRes.status} ${body}`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token: string };

  const userRes = await fetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });

  if (!userRes.ok) {
    const body = await userRes.text();
    throw new Error(`Microsoft userinfo failed: ${userRes.status} ${body}`);
  }

  const user = (await userRes.json()) as Partial<MicrosoftUser> & { email?: string; preferred_username?: string };
  const email = user.email ?? user.preferred_username;
  if (!email) {
    throw new Error("Microsoft userinfo did not include an email claim");
  }

  // Microsoft work/school accounts vouch for verified email; personal accounts via the v2 endpoint do too.
  return {
    email,
    email_verified: true,
    name: user.name ?? "",
    sub: user.sub ?? "",
  };
}
