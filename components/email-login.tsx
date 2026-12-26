"use client";
import { useEffect, useRef, useState } from "react";
import { Mail, X, LoaderCircle, ArrowRight } from "lucide-react";
import { newPassword } from "@/lib/auth-input";
export type Viewer = { id: string; email: string };
export async function userApi(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "操作失败，请稍后重试。");
  if(typeof window!=="undefined"&&init?.method==="PUT"&&url.includes("/feedback"))window.dispatchEvent(new Event("personalization-updated"));
  return data;
}
type Mode = "password" | "login" | "register" | "reset";
export default function EmailLogin({ onClose, onLogin }: {
  onClose: () => void; onLogin: (user: Viewer) => void;
}) {
  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [countdown, setCountdown] = useState(0);
  const emailInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    emailInput.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  const needsNewPassword = mode === "register" || mode === "reset";
  useEffect(() => {
    const id = setInterval(() => setCountdown((x) => Math.max(0, x - 1)), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [busy, onClose]);
  function changeMode(next: Mode) {
    setMode(next); setPassword(""); setConfirm(""); setCode(""); setSent(false); setError("");
  }
  async function send() {
    setError(""); setBusy(true);
    try {
      await userApi("/api/auth/code", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, intent: mode }),
      });
      setSent(true); setCountdown(60);
    } catch (e) { setError(e instanceof Error ? e.message : "验证码发送失败。"); }
    finally { setBusy(false); }
  }
  async function submit() {
    setError("");
    if (needsNewPassword) {
      if (!newPassword.safeParse(password).success) {
        setError("密码需为8～64位，包含大小写字母、数字及特殊字符，不能含空格。"); return;
      }
      if (password !== confirm) { setError("两次输入的密码不一致。"); return; }
    }
    setBusy(true);
    try {
      const data = await userApi(mode === "password" ? "/api/auth/password" : "/api/auth/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "password" ? { email, password } : {
          intent: mode, code, ...(needsNewPassword ? { password } : {}),
        }),
      });
      onLogin(data.user); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : "登录失败，请重试。"); }
    finally { setBusy(false); }
  }
  const title = mode === "register" ? "注册，发现你的好口味。" : mode === "reset" ? "设置／找回密码" : "登录，留下你的口味。";
  return <div className="login-overlay">
    <section className="email-dialog" role="dialog" aria-modal="true" aria-labelledby="email-login-title">
      <button className="icon-button dialog-close" aria-label="关闭登录" disabled={busy} onClick={onClose}><X size={20} /></button>
      <div className="detail-mark"><Mail size={24} /></div>

      <h2 id="email-login-title">{title}</h2>
      <p className="detail-muted">{mode === "register" ? "验证邮箱并设置密码，注册成功后自动登录。" : mode === "reset" ? "验证邮箱后设置新密码，也适用于之前只用验证码登录的账号。" : "使用邮箱密码或验证码登录，评价可以跨设备保留。"}</p>
      {(mode === "password" || mode === "login") && <div className="auth-tabs" role="tablist" aria-label="登录方式">
        <button type="button" role="tab" aria-selected={mode === "password"} disabled={busy} onClick={() => changeMode("password")}>密码登录</button>
        <button type="button" role="tab" aria-selected={mode === "login"} disabled={busy} onClick={() => changeMode("login")}>验证码登录</button>
      </div>}
      <form onSubmit={(e) => { e.preventDefault(); void (mode !== "password" && !sent ? send() : submit()); }}>
        <label className="detail-field">邮箱
          <input ref={emailInput} type="email" autoComplete="username" maxLength={254} value={email} disabled={busy || sent} placeholder="你的邮箱地址" required onChange={(e) => setEmail(e.target.value)} />
        </label>
        {mode !== "password" && sent && <>
          <p className="detail-note" role="status">验证码已发送，请查看邮箱及垃圾邮件，10分钟内有效。</p>
          <label className="detail-field">6位验证码
            <input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} required disabled={busy} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          </label>
        </>}
        {(mode === "password" || (needsNewPassword && sent)) && <label className="detail-field">{needsNewPassword ? "设置密码" : "密码"}
          <input type="password" autoComplete={needsNewPassword ? "new-password" : "current-password"} maxLength={needsNewPassword ? 64 : 128} minLength={needsNewPassword ? 8 : 1} value={password} required disabled={busy} onChange={(e) => setPassword(e.target.value)} />
        </label>}
        {needsNewPassword && sent && <>
          <p className="detail-note">8～64位，包含大小写字母、数字和特殊字符，不含空格。</p>
          <label className="detail-field">确认密码
            <input type="password" autoComplete="new-password" maxLength={64} value={confirm} required disabled={busy} onChange={(e) => setConfirm(e.target.value)} />
          </label>
        </>}
        {error && <p className="error-banner" role="alert">{error}</p>}
        <button className="primary-button login-submit" disabled={busy}>
          {busy && <LoaderCircle size={16} className="spin" />}
          {mode === "password" ? "登录" : !sent ? "获取验证码" : mode === "register" ? "验证并注册" : mode === "reset" ? "验证并设置密码" : "验证并登录"}<ArrowRight size={16} />
        </button>
        {sent && <div className="login-alternatives">
          <button type="button" className="text-button" disabled={busy || countdown > 0} onClick={() => void send()}>{countdown > 0 ? `${countdown}秒后重新发送` : "重新发送"}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => { setSent(false); setCode(""); setError(""); }}>换个邮箱</button>
        </div>}
      </form>
      <div className="login-alternatives auth-links">
        {mode === "register" || mode === "reset" ? <button type="button" className="text-button" disabled={busy} onClick={() => changeMode("password")}>返回登录</button> : <>
          <button type="button" className="text-button" disabled={busy} onClick={() => changeMode("register")}>没有账号？验证邮箱注册</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => changeMode("reset")}>设置／找回密码</button>
        </>}
      </div>
    </section>
  </div>;
}
