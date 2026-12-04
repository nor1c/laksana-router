"use client";

import Image from "next/image";
import Link from "next/link";
import { APP_CONFIG } from "@/shared/constants/config.js";
import { CUSTOMER_LOGIN_PATH } from "@/shared/constants/customerPortal.js";
import { useState, useEffect } from "react";
// Imported per module, not from the shared barrel: this route is the first
// paint for an unauthenticated visitor, so it must not pull the whole barrel.
import Card from "@/shared/components/Card";
import Button from "@/shared/components/Button";
import Input from "@/shared/components/Input";

export default function AdminLoginForm() {
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [resetHint, setResetHint] = useState("");
  const [retryAfter, setRetryAfter] = useState(0);
  const [loading, setLoading] = useState(false);
  const [showDefaultPassword, setShowDefaultPassword] = useState(false);

  // Countdown for rate-limit
  useEffect(() => {
    if (retryAfter <= 0) return;
    const id = setInterval(() => setRetryAfter((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(id);
  }, [retryAfter]);

  useEffect(() => {
    const controller = new AbortController();
    let timeoutId;
    async function checkAuth() {
      timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch("/api/auth/status", {
          cache: "no-store",
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (res.ok) {
          const data = await res.json();
          setShowDefaultPassword(data.showDefaultPassword === true);
        }
      } catch {
        clearTimeout(timeoutId);
      }
    }
    checkAuth();
    return () => {
      controller.abort();
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setResetHint("");

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, pin }),
      });

      if (res.ok) {
        window.location.assign("/dashboard");
      } else {
        const data = await res.json();
        setError(data.error || "Invalid password");
        if (data.resetHint) setResetHint(data.resetHint);
        if (data.retryAfter) setRetryAfter(Number(data.retryAfter));
      }
    } catch (err) {
      setError("An error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-bg p-4 relative overflow-hidden">
      <div className="relative z-10 w-full max-w-md">
        <div className="text-center mb-8">
          <Image src="/favicon.svg" alt="" width={44} height={44} className="mx-auto mb-3" />
          <h1 className="text-3xl font-bold text-primary mb-2">{APP_CONFIG.name}</h1>
          <p className="text-text-muted">Enter your password and admin PIN to access the dashboard</p>
        </div>

        <Card>
          <form onSubmit={handleLogin} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium">Password</label>
              <Input
                type="password"
                placeholder="Enter password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoFocus
              />
              <label className="text-sm font-medium mt-2">Admin PIN</label>
              <Input
                type="password"
                placeholder="Enter 6-digit PIN"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                required
              />
              {error && <p className="text-xs text-red-500">{error}</p>}
              {retryAfter > 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Locked. Retry in <span className="font-mono">{retryAfter}s</span>.
                </p>
              )}
              {resetHint && (
                <p className="text-xs text-text-muted">
                  Forgot password or PIN? Open <code className="bg-sidebar px-1 rounded">laksana-router</code> CLI on the host → <b>Settings</b> → <b>Set/Replace Dashboard Password</b> or <b>Set/Replace Dashboard PIN</b>.
                </p>
              )}
            </div>

            <Button
              type="submit"
              variant="primary"
              className="w-full"
              loading={loading}
              disabled={retryAfter > 0}
            >
              {retryAfter > 0 ? `Wait ${retryAfter}s` : "Login"}
            </Button>

            {showDefaultPassword && (
              <p className="text-xs text-center text-amber-600 dark:text-amber-400">
                New installation default: <code className="bg-sidebar px-1 rounded">123456</code>. Change it before exposing the dashboard.
              </p>
            )}
          </form>
        </Card>
        <p className="mt-5 text-center text-sm">
          <Link href={CUSTOMER_LOGIN_PATH} className="text-text-muted underline-offset-4 hover:text-text-main hover:underline">
            Customer sign in with API key
          </Link>
        </p>
      </div>
    </div>
  );
}
