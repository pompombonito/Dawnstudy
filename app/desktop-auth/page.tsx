"use client";
import { useEffect, useRef, useState } from "react";
import { Wordmark } from "../components/WorkspaceNavigation";

const API = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
const CLIENT = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "";
type Login = {token: string; user: {id: string; email: string; display_name: string}};
export default function DesktopApprovalPage() {
  const [id, setId] = useState("");
  const [login, setLogin] = useState<Login | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const button = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const request = location.hash.slice(1);
    if (/^[0-9a-f]{64}$/.test(request)) setId(request);
    else setError("No valid desktop sign-in request. Start again in Dawnstudy Desktop.");
  }, []);

  useEffect(() => {
    if (!id || !CLIENT || !API || login || done) return;
    let active = true;
    function render() {
      if (!active || !window.google || !button.current) return;
      button.current.innerHTML = "";
      window.google.accounts.id.initialize({client_id: CLIENT, callback: async response => {
        if (!active) return;
        setBusy(true); setError("");
        try {
          const result = await fetch(API + "/api/auth/google", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({credential:response.credential}),cache:"no-store"});
          if (!result.ok) throw new Error("Google sign-in was not accepted. Use an eligible account.");
          const data = await result.json();
          if (active && typeof data.token === "string" && data.user?.email) setLogin(data);
        } catch (e) { if (active) setError(e instanceof Error ? e.message : "Google sign-in failed."); }
        finally { if (active) setBusy(false); }
      }});
      window.google.accounts.id.renderButton(button.current, {theme:"outline",size:"large",shape:"rectangular",text:"continue_with"});
    }
    const existing = document.getElementById("desktop-google-identity") as HTMLScriptElement | null;
    const script = existing || document.createElement("script");
    const failed = () => { if(active) setError("Google sign-in could not load. Refresh this page."); };
    if (window.google) render();
    else {
      script.addEventListener("load", render);
      script.addEventListener("error", failed);
      if (!existing) { script.id="desktop-google-identity";script.src="https://accounts.google.com/gsi/client";script.async=true;script.defer=true;document.head.appendChild(script); }
    }
    return () => { active=false;script.removeEventListener("load",render);script.removeEventListener("error",failed); };
  }, [id, login, done]);

  async function approve() {
    if (!login || !id || busy) return;
    setBusy(true);setError("");
    try {
      const response = await fetch(API + "/api/auth/desktop/approve", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+login.token},body:JSON.stringify({request_id:id}),cache:"no-store"});
      if (!response.ok) throw new Error("This request is expired, already approved, or unavailable. Start again in the desktop app.");
      setDone(true);setLogin(null);
      history.replaceState(null,"",location.pathname);
    } catch(e) {setError(e instanceof Error ? e.message : "Approval failed.");}
    finally {setBusy(false);}
  }

  return <main className="desktop-approval-page"><section className="auth-modal desktop-approval-card" aria-labelledby="approval-title">
    <div className="auth-main"><div className="auth-brand"><Wordmark/></div><h2 id="approval-title">Sign in to Dawnstudy Desktop</h2>
      {done ? <p role="status">Approved. Return to your desktop app. You can close this tab.</p> : <>
        {id && <><p>Only continue if you started sign-in in your own Dawnstudy Desktop app.</p>
          <p>Check that this code matches your desktop: <strong>{id.slice(0,8).toUpperCase()}</strong></p>
          {!login ? <><div ref={button}/>{(!CLIENT || !API) && <p role="alert">Google sign-in is not configured.</p>}</> : <>
            <p>Sign in as <strong>{login.user.email}</strong>?</p>
            <button type="button" className="desktop-auth-action" disabled={busy} onClick={() => void approve()}>Approve desktop sign-in</button>
            <button type="button" className="text-button" disabled={busy} onClick={() => setLogin(null)}>Choose a different account</button>
          </>}
          {busy && <p role="status">Working…</p>}
          <p>If you did not request this, close this tab. Never approve a code sent by someone else.</p>
        </>}
        {error && <p className="auth-error" role="alert">{error}</p>}
      </>}
    </div></section></main>;
}
