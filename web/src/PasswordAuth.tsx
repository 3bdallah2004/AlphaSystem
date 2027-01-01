import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "./api/client";
import type { AuthUser, PasswordIssued } from "./api/client";

export type PasswordStep = "login" | "signup" | "recover";
type Lang = "ar" | "en";

const MIN_PASSWORD_LENGTH = 8;

const text = {
  en: {
    loginTitle: "Sign in to Alpha", loginIntro: "Sign in to access your workspace.",
    signupTitle: "Create your account", signupIntro: "Your cases are private to your account.",
    recoverTitle: "Reset your password", recoverIntro: "Enter the recovery code you saved when you created the account.",
    username: "Username", usernameHint: "3-32 English letters, digits, dot, dash or underscore.",
    password: "Password", newPassword: "New password", currentPassword: "Current password",
    confirm: "Confirm password", recoveryCode: "Recovery code",
    passwordHint: `At least ${MIN_PASSWORD_LENGTH} characters.`, mismatch: "The passwords do not match.",
    show: "Show", hide: "Hide", login: "Sign in", signup: "Create account", recover: "Reset password",
    working: "Please wait...", toSignup: "Create an account", toRecover: "Forgot password?", toLogin: "Back to sign in",
    noCode: "No recovery code? Ask the administrator to reset your password.",
    codeTitle: "Save your recovery code",
    codeIntro: "This code is the only way to reset your password if you forget it. It is shown once.",
    copy: "Copy code", copied: "Copied", saved: "I saved it, continue",
    change: "Change password", cancel: "Cancel", done: "Done",
    changed: "Password changed. Other devices were signed out, and your old recovery code no longer works.",
  },
  ar: {
    loginTitle: "تسجيل الدخول إلى Alpha", loginIntro: "سجّل الدخول للوصول إلى بياناتك.",
    signupTitle: "إنشاء حساب جديد", signupIntro: "قضاياك خاصة بحسابك فقط.",
    recoverTitle: "إعادة تعيين كلمة المرور", recoverIntro: "أدخل رمز الاسترداد الذي حفظته عند إنشاء الحساب.",
    username: "اسم المستخدم", usernameHint: "من 3 إلى 32: أحرف إنجليزية وأرقام ونقطة وشرطة.",
    password: "كلمة المرور", newPassword: "كلمة المرور الجديدة", currentPassword: "كلمة المرور الحالية",
    confirm: "تأكيد كلمة المرور", recoveryCode: "رمز الاسترداد",
    passwordHint: `${MIN_PASSWORD_LENGTH} أحرف على الأقل.`, mismatch: "كلمتا المرور غير متطابقتين.",
    show: "إظهار", hide: "إخفاء", login: "تسجيل الدخول", signup: "إنشاء الحساب", recover: "إعادة التعيين",
    working: "يرجى الانتظار...", toSignup: "إنشاء حساب جديد", toRecover: "نسيت كلمة المرور؟", toLogin: "العودة لتسجيل الدخول",
    noCode: "ليس لديك رمز استرداد؟ اطلب من مسؤول النظام إعادة تعيين كلمة المرور.",
    codeTitle: "احفظ رمز الاسترداد",
    codeIntro: "هذا الرمز هو الطريقة الوحيدة لاستعادة حسابك إذا نسيت كلمة المرور. يظهر مرة واحدة فقط.",
    copy: "نسخ الرمز", copied: "تم النسخ", saved: "حفظته، متابعة",
    change: "تغيير كلمة المرور", cancel: "إلغاء", done: "تم",
    changed: "تم تغيير كلمة المرور. تم تسجيل الخروج من الأجهزة الأخرى، ولم يعد رمز الاسترداد القديم صالحًا.",
  },
};

function PasswordField({ lang, label, hint, value, onChange, autoComplete }: {
  lang: Lang; label: string; hint?: string; value: string; onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label>
        {label}
        <span className="password-input">
          <input type={visible ? "text" : "password"} value={value} autoComplete={autoComplete} maxLength={256} required
            aria-label={label} onChange={(event) => onChange(event.target.value)} />
          <button type="button" aria-label={`${visible ? text[lang].hide : text[lang].show}: ${label}`}
            onClick={() => setVisible((shown) => !shown)}>{visible ? text[lang].hide : text[lang].show}</button>
        </span>
      </label>
      {hint && <small>{hint}</small>}
    </div>
  );
}

function RecoveryCode({ lang, code, action, onDone }: { lang: Lang; code: string; action: string; onDone: () => void }) {
  const t = text[lang];
  const [copied, setCopied] = useState(false);
  return (
    <div className="recovery-code">
      <p>{t.codeIntro}</p>
      <code>{code}</code>
      <button className="button button-secondary" type="button"
        onClick={() => { navigator.clipboard?.writeText(code).then(() => setCopied(true), () => undefined); }}>
        {copied ? t.copied : t.copy}
      </button>
      <button className="button button-primary" type="button" onClick={onDone}>{action}</button>
    </div>
  );
}

function useSubmit() {
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const submit = async (action: () => Promise<void>) => {
    setError("");
    setWorking(true);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setWorking(false);
    }
  };
  return { error, setError, working, submit };
}

export function PasswordSignIn({ lang, step, onStep, signup, onSignedIn }: {
  lang: Lang; step: PasswordStep; onStep: (step: PasswordStep) => void; signup: boolean;
  onSignedIn: (user: AuthUser) => void;
}) {
  const t = text[lang];
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [issued, setIssued] = useState<PasswordIssued | null>(null);
  const { error, setError, working, submit } = useSubmit();

  const go = (next: PasswordStep) => {
    setPassword("");
    setConfirm("");
    setCode("");
    setError("");
    onStep(next);
  };
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (step !== "login" && password !== confirm) {
      setError(t.mismatch);
      return;
    }
    void submit(async () => {
      if (step === "login") onSignedIn(await api.passwordLogin(username, password, lang));
      else if (step === "signup") setIssued(await api.passwordSignup(username, password, lang));
      else setIssued(await api.passwordRecover(username, code, password, lang));
    });
  };

  if (issued) {
    return <>
      <h1 id="login-title">{t.codeTitle}</h1>
      <RecoveryCode lang={lang} code={issued.recovery_code} action={t.saved} onDone={() => onSignedIn(issued.user)} />
    </>;
  }
  return <>
    <h1 id="login-title">{t[`${step}Title`]}</h1>
    <p>{t[`${step}Intro`]}</p>
    <form className="password-login" onSubmit={send}>
      <div className="field">
        <label>
          {t.username}
          <input value={username} dir="ltr" autoComplete="username" autoCapitalize="none" spellCheck={false}
            aria-label={t.username} maxLength={64} required onChange={(event) => setUsername(event.target.value)} />
        </label>
        {step === "signup" && <small>{t.usernameHint}</small>}
      </div>
      {step === "recover" && <div className="field">
        <label>
          {t.recoveryCode}
          <input value={code} dir="ltr" autoComplete="off" autoCapitalize="characters" spellCheck={false}
            aria-label={t.recoveryCode} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" maxLength={64} required
            onChange={(event) => setCode(event.target.value)} />
        </label>
        <small>{t.noCode}</small>
      </div>}
      <PasswordField key={step} lang={lang} label={step === "recover" ? t.newPassword : t.password} value={password}
        hint={step === "login" ? undefined : t.passwordHint} onChange={setPassword}
        autoComplete={step === "login" ? "current-password" : "new-password"} />
      {step !== "login" && <PasswordField lang={lang} label={t.confirm} value={confirm} onChange={setConfirm}
        autoComplete="new-password" />}
      {error && <p className="login-error" role="alert">{error}</p>}
      <button className="button button-primary" type="submit" disabled={working}>{working ? t.working : t[step]}</button>
    </form>
    <div className="login-links">
      {step === "login" ? <>
        {signup && <button className="link-button" type="button" onClick={() => go("signup")}>{t.toSignup}</button>}
        <button className="link-button" type="button" onClick={() => go("recover")}>{t.toRecover}</button>
      </> : <button className="link-button" type="button" onClick={() => go("login")}>{t.toLogin}</button>}
    </div>
  </>;
}

export function ChangePassword({ lang, username }: { lang: Lang; username: string }) {
  const t = text[lang];
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const { error, setError, working, submit } = useSubmit();

  const close = () => {
    setOpen(false);
    setCurrent("");
    setPassword("");
    setConfirm("");
    setCode("");
    setError("");
  };
  if (code) {
    return <section className="password-change">
      <p className="account-success" role="status">{t.changed}</p>
      <RecoveryCode lang={lang} code={code} action={t.done} onDone={close} />
    </section>;
  }
  if (!open) {
    return <button className="button button-secondary" type="button" onClick={() => setOpen(true)}>{t.change}</button>;
  }
  return (
    <form className="password-login" aria-label={t.change} onSubmit={(event) => {
      event.preventDefault();
      if (password !== confirm) {
        setError(t.mismatch);
        return;
      }
      void submit(async () => setCode((await api.passwordChange(current, password, lang)).recovery_code));
    }}>
      {/* Tells a password manager which account the new password belongs to. */}
      <input type="text" autoComplete="username" value={username} readOnly hidden />
      <PasswordField lang={lang} label={t.currentPassword} value={current} onChange={setCurrent} autoComplete="current-password" />
      <PasswordField lang={lang} label={t.newPassword} hint={t.passwordHint} value={password} onChange={setPassword} autoComplete="new-password" />
      <PasswordField lang={lang} label={t.confirm} value={confirm} onChange={setConfirm} autoComplete="new-password" />
      {error && <p className="login-error" role="alert">{error}</p>}
      <button className="button button-primary" type="submit" disabled={working}>{working ? t.working : t.change}</button>
      <button className="button button-secondary" type="button" onClick={close}>{t.cancel}</button>
    </form>
  );
}
