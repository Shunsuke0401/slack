"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3001";

const ERROR_MESSAGES: Record<string, string> = {
  unknown_code: "We couldn't find that activation code. Please re-run `login` in your AI client.",
  already_used: "That activation code has already been used.",
  expired: "That activation code has expired. Please re-run `login` in your AI client.",
  oauth_failed: "Sign-in failed. Please try again.",
};

function ActivateInner() {
  const searchParams = useSearchParams();
  const [code, setCode] = useState("");

  useEffect(() => {
    const fromUrl = searchParams.get("code");
    if (fromUrl) setCode(fromUrl.toUpperCase());
  }, [searchParams]);

  const error = searchParams.get("error");
  const errorMessage = error ? ERROR_MESSAGES[error] ?? "Something went wrong." : null;

  const startOAuth = (provider: "google" | "microsoft") => {
    if (!code) return;
    const u = new URL(`${API_BASE_URL}/oauth/${provider}/start`);
    u.searchParams.set("user_code", code);
    window.location.href = u.toString();
  };

  return (
    <main style={{ maxWidth: 480, margin: "10vh auto", padding: "0 24px" }}>
      <h1 style={{ fontSize: 28, fontWeight: 700, marginBottom: 8 }}>Activate device</h1>
      <p style={{ color: "#9aa3ad", lineHeight: 1.5 }}>
        Enter the code shown by your AI client, then sign in. We&apos;ll bind this device to your verified email.
      </p>

      {errorMessage && (
        <div
          role="alert"
          style={{
            marginTop: 16,
            padding: "10px 12px",
            background: "#3f1d1d",
            color: "#fca5a5",
            borderRadius: 8,
            border: "1px solid #6c2a2a",
          }}
        >
          {errorMessage}
        </div>
      )}

      <label style={{ display: "block", marginTop: 24 }}>
        <span style={{ display: "block", fontSize: 14, marginBottom: 6 }}>Device code</span>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="ABCD-1234"
          style={{
            width: "100%",
            padding: "10px 12px",
            fontSize: 18,
            letterSpacing: 2,
            background: "#161922",
            border: "1px solid #2a2f3a",
            color: "#e6e8eb",
            borderRadius: 8,
            fontFamily: "ui-monospace, monospace",
          }}
        />
      </label>

      <div style={{ display: "grid", gap: 8, marginTop: 24 }}>
        <button
          type="button"
          onClick={() => startOAuth("google")}
          disabled={!code}
          style={{
            padding: "10px 16px",
            borderRadius: 8,
            background: "#fff",
            color: "#111",
            border: "none",
            cursor: code ? "pointer" : "not-allowed",
            opacity: code ? 1 : 0.6,
          }}
        >
          Continue with Google
        </button>
        <button
          type="button"
          onClick={() => startOAuth("microsoft")}
          disabled={!code}
          style={{
            padding: "10px 16px",
            borderRadius: 8,
            background: "#0078d4",
            color: "#fff",
            border: "none",
            cursor: code ? "pointer" : "not-allowed",
            opacity: code ? 1 : 0.6,
          }}
        >
          Continue with Microsoft
        </button>
      </div>
    </main>
  );
}

export default function ActivatePage() {
  return (
    <Suspense fallback={null}>
      <ActivateInner />
    </Suspense>
  );
}
