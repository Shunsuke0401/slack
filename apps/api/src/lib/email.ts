import { loadConfig } from "../config.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const config = loadConfig();

  if (config.EMAIL_PROVIDER === "console") {
    console.log("[email:console]", JSON.stringify({ from: config.EMAIL_FROM, ...message }, null, 2));
    return;
  }

  if (config.EMAIL_PROVIDER === "resend") {
    if (!config.RESEND_API_KEY) {
      throw new Error("RESEND_API_KEY required when EMAIL_PROVIDER=resend");
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.EMAIL_FROM,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Resend send failed: ${res.status} ${body}`);
    }
    return;
  }

  if (config.EMAIL_PROVIDER === "postmark") {
    throw new Error("Postmark provider not yet implemented");
  }
}

export function inviteEmailBody(opts: {
  workspaceName: string;
  inviterEmail: string;
  inviteCode: string;
  activationUrl: string;
}): { subject: string; text: string } {
  return {
    subject: `${opts.inviterEmail} invited you to ${opts.workspaceName} on AI-native Slack`,
    text: [
      `${opts.inviterEmail} invited you to join ${opts.workspaceName}.`,
      "",
      "AI-native Slack runs entirely through your AI assistant (Claude Code, OpenCode, Cline, etc.) — there's no web UI to log into.",
      "",
      "To join:",
      `1. Sign in at ${opts.activationUrl} with the same email this was sent to.`,
      `2. In your AI client, run: redeem_invite("${opts.inviteCode}")`,
      "",
      "This code expires in 7 days and can only be redeemed by the email it was sent to.",
    ].join("\n"),
  };
}
