import Link from "next/link";

export default function HomePage() {
  return (
    <main style={{ maxWidth: 640, margin: "10vh auto", padding: "0 24px" }}>
      <h1 style={{ fontSize: 32, fontWeight: 700, marginBottom: 8 }}>AI-native Slack</h1>
      <p style={{ color: "#9aa3ad", lineHeight: 1.5 }}>
        Talk to Claude. Message your team via MCP. There&apos;s no UI to open here — the AI client is the messaging
        client.
      </p>
      <p style={{ marginTop: 32 }}>
        <Link
          href="/activate"
          style={{
            display: "inline-block",
            padding: "10px 16px",
            borderRadius: 8,
            background: "#3b82f6",
            color: "white",
            textDecoration: "none",
          }}
        >
          Activate a device
        </Link>
      </p>
    </main>
  );
}
