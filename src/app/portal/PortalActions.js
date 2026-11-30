"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/shared/components/Button.js";
import { CUSTOMER_LOGIN_PATH, CUSTOMER_SESSION_PATH } from "@/shared/constants/customerPortal.js";

export default function PortalActions() {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setError("");
    setSigningOut(true);
    try {
      const response = await fetch(CUSTOMER_SESSION_PATH, { method: "DELETE" });
      if (!response.ok) throw new Error("Sign-out failed");
      window.location.replace(CUSTOMER_LOGIN_PATH);
    } catch {
      setError("Could not sign out. Try again.");
      setSigningOut(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button icon="refresh" aria-label="Refresh" loading={refreshing} onClick={() => startRefresh(() => router.refresh())}>Refresh</Button>
      <Button variant="outline" icon="logout" aria-label="Sign out" onClick={signOut} loading={signingOut}>Sign out</Button>
      {error && <p role="alert" className="basis-full text-xs text-danger">{error}</p>}
    </div>
  );
}
