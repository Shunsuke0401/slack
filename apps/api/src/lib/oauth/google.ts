import { loadConfig } from "../../config.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export interface GoogleUser {
  email: string;
  email_verified: boolean;
  name: string;
  sub: string;
}

export function buildAuthUrl(state: string): string {
  const config = loadConfig();
  const params = new URLSearchParams({
    client_id: config.GOOGLE_CLIENT_ID,
    redirect_uri: `${config.OAUTH_REDIRECT_BASE}/oauth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    access_type: "online",
    state,
    prompt: "select_account",
  });
  return `${AUTH_URL}?${params.toString()}`;
}

export async function exchangeCodeForUser(code: string): Promise<GoogleUser> {
  const config = loadConfig();

  const tokenRes = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.GOOGLE_CLIENT_ID,
      client_secret: config.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${config.OAUTH_REDIRECT_BASE}/oauth/google/callback`,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    const body = await tokenRes.text();
    throw new Error(`Google token exchange failed: ${tokenRes.status} ${body}`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token: string };

  const userRes = await fetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });

  if (!userRes.ok) {
    const body = await userRes.text();
    throw new Error(`Google userinfo failed: ${userRes.status} ${body}`);
  }

  const user = (await userRes.json()) as GoogleUser;

  if (!user.email_verified) {
    throw new Error("Google account email is not verified");
  }

  return user;
}
