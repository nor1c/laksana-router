"use client";

import { useState } from "react";
import Button from "@/shared/components/Button.js";
import Input from "@/shared/components/Input.js";
import { CUSTOMER_PORTAL_PATH, CUSTOMER_SESSION_PATH } from "@/shared/constants/customerPortal.js";

export default function CustomerLoginForm() {
  const [apiKey, setApiKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function signIn(event) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const response = await fetch(CUSTOMER_SESSION_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      if (response.ok) {
        setApiKey("");
        window.location.replace(CUSTOMER_PORTAL_PATH);
        return;
      }
      const data = await response.json();
      setError(data.error || "Could not sign in. Try again.");
    } catch {
      setError("Could not sign in. Try again.");
    }
    setLoading(false);
  }

  return (
    <form method="post" onSubmit={signIn} className="mt-6 grid gap-3">
      <label htmlFor="customer-api-key" className="text-sm font-medium">API key</label>
      <Input id="customer-api-key" type="password" autoComplete="off" spellCheck={false}
        autoCapitalize="none" placeholder="Paste your API key" value={apiKey}
        onChange={(event) => setApiKey(event.target.value)}
        aria-invalid={Boolean(error)} aria-describedby={error ? "customer-sign-in-error" : undefined}
        disabled={loading} required />
      {error && <p id="customer-sign-in-error" role="alert" className="text-sm text-danger">{error}</p>}
      <Button type="submit" loading={loading} disabled={!apiKey.trim()} size="lg" className="mt-1">
        Sign in
      </Button>
    </form>
  );
}
