export default function ActivateSuccessPage() {
  return (
    <main style={{ maxWidth: 480, margin: "10vh auto", padding: "0 24px" }}>
      <h1 style={{ fontSize: 28, fontWeight: 700, marginBottom: 8 }}>You&apos;re signed in</h1>
      <p style={{ color: "#9aa3ad", lineHeight: 1.5 }}>
        Switch back to your AI client and call the <code>complete_login</code> tool with the device code from earlier.
        It&apos;ll return your bearer token, which you add to your MCP client&apos;s configuration.
      </p>
      <p style={{ color: "#9aa3ad", marginTop: 16 }}>You can close this tab.</p>
    </main>
  );
}
