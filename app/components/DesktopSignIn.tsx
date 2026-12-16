"use client";
import { useEffect, useRef, useState } from "react";

const API = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
type Login = {token: string; user: {id: string; username: string; email: string; display_name: string}};
const valid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

async function post(path: string, body: object, signal: AbortSignal) {
  const response = await fetch(API + "/api/auth/desktop/" + path, {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) throw new Error(response.status === 404 || response.status === 410
    ? "Sign-in expired or unavailable. Start a new request."
    : response.status === 429 ? "Too many sign-in requests. Try again shortly."
    : "Sign-in service unavailable. Try again.");
  return {status: response.status, data: await response.json()};
}

export default function DesktopSignIn({onLogin}: {onLogin: (data: Login) => void}) {
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function begin() {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const signal = current.signal;
    setRequest(""); setError(""); setBusy(true);
    try {
      if (!API) throw new Error("Dawnstudy sign-in is not configured.");
      const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
      const {data} = await post("start", {challenge}, signal);
      if (!valid(data.request_id)) throw new Error("Invalid sign-in response.");
      if (signal.aborted) return;
      const id = data.request_id;
      setRequest(id);
      const end = Date.now() + 300000;
      while (!signal.aborted && Date.now() < end) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        if (signal.aborted) return;
        const result = await post("redeem", {request_id: id, verifier}, signal);
        if (signal.aborted) return;
        if (result.status === 202) continue;
        if (typeof result.data.token !== "string" || !result.data.user?.id) throw new Error("Invalid session response.");
        onLogin(result.data as Login);
        return;
      }
      if (!signal.aborted) throw new Error("Sign-in expired. Start again.");
    } catch (caught) {
      if (!signal.aborted) setError(caught instanceof Error ? caught.message : "Sign-in failed.");
    } finally {
      if (!signal.aborted) { setBusy(false); setRequest(""); }
    }
  }

  return <div className="desktop-signin">
    {!request && <button type="button" className="desktop-auth-action" disabled={busy} onClick={() => void begin()}>{busy ? "Preparing secure sign-in…" : "Continue with Google in your browser"}</button>}
    {request && <>
      <p>Verify this code in your browser: <strong>{request.slice(0,8).toUpperCase()}</strong></p>
      <a className="desktop-auth-action" href={`/desktop-auth#${request}`} target="_blank" rel="noopener noreferrer">Open browser to sign in</a>
      <p role="status">Waiting for your approval. Keep Dawnstudy open.</p>
      <button type="button" className="text-button" onClick={() => {controller.current?.abort(); setBusy(false); setRequest("");}}>Cancel</button>
    </>}
    {error && <p role="alert" className="auth-error">{error}</p>}
  </div>;
}
