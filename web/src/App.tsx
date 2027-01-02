import { Icon } from "@mdi/react";
import {
  mdiAlertCircleOutline,
  mdiArrowLeft,
  mdiArrowRight,
  mdiCalendar,
  mdiChartBar,
  mdiCheckCircleOutline,
  mdiChevronDown,
  mdiChevronLeft,
  mdiChevronRight,
  mdiArrowDown,
  mdiArrowExpand,
  mdiArrowCollapse,
  mdiCheck,
  mdiContentCopy,
  mdiDeleteOutline,
  mdiFormatQuoteClose,
  mdiDownload,
  mdiFileDocumentOutline,
  mdiClose,
  mdiEmail,
  mdiGithub,
  mdiHistory,
  mdiMapMarkerOutline,
  mdiMenu,
  mdiMessageTextOutline,
  mdiMagnify,
  mdiPaperclip,
  mdiPlus,
  mdiTranslate,
  mdiWhatsapp,
} from "@mdi/js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Component,
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ErrorInfo, FormEvent, ReactNode } from "react";
import {
  Link,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useBlocker,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { api, Attachment, AuthProviders, AuthUser, CaseDetail, CaseSummary, ChatAction, ChatMessage, GeoPoint } from "./api/client";
import { ChangePassword, PasswordSignIn } from "./PasswordAuth";
import type { PasswordStep } from "./PasswordAuth";
import { Language, translate } from "./i18n";
import ThemeSwitcher from "./components/ThemeSwitcher";
import { readSession, readStoredValue, writeSession, writeStoredValue } from "./storage";
import { ChatCasePicker } from "./components/ChatCasePicker";
import { ChatSuggestions, ChatInput, matchesInConversation, type ChatDraft, type ComposerTool } from "./components/ChatTools";

const MapCanvas = lazy(() => import("./components/MapCanvas"));
const LocationPicker = lazy(() => import("./components/LocationPicker"));
const CASE_TYPES = ["عام", "سرقة", "احتيال مالي", "جرائم إلكترونية", "اعتداء", "فقدان أو اختفاء", "أخرى"];
const CASE_TYPE_EN: Record<string, string> = {
  عام: "General", سرقة: "Theft", "احتيال مالي": "Financial fraud", "جرائم إلكترونية": "Cybercrime",
  اعتداء: "Assault", "فقدان أو اختفاء": "Missing person", أخرى: "Other",
};
const caseTypeLabel = (value: string, lang: Language) => lang === "en" ? CASE_TYPE_EN[value] ?? value : value;
const SEARCH_HISTORY_KEY = "alpha-search-history";
const SEARCH_HISTORY_LIMIT = 8;

function loadSearchHistory(): string[] {
  const saved = readStoredValue(SEARCH_HISTORY_KEY);
  if (!saved) return [];
  try {
    const parsed: unknown = JSON.parse(saved);
    return Array.isArray(parsed)
      ? parsed.filter((query): query is string => typeof query === "string" && query.trim().length > 0).slice(0, SEARCH_HISTORY_LIMIT)
      : [];
  } catch {
    return [];
  }
}

type Locale = { lang: Language; t: (key: Parameters<typeof translate>[1]) => string; toggle: () => void };
const LocaleContext = createContext<Locale | null>(null);

function useLocale(): Locale {
  const locale = useContext(LocaleContext);
  if (!locale) throw new Error("LocaleProvider is missing");
  return locale;
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const stored = readStoredValue("alpha-language");
  const lang = (params.get("lang") === "en" || params.get("lang") === "ar"
    ? params.get("lang")
    : stored === "en" ? "en" : "ar") as Language;

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    writeStoredValue("alpha-language", lang);
  }, [lang]);

  useEffect(() => {
    if (!params.has("lang")) {
      const next = new URLSearchParams(params);
      next.set("lang", lang);
      setParams(next, { replace: true });
    }
  }, [lang, params, setParams]);

  const value = useMemo<Locale>(() => ({
    lang,
    t: (key) => translate(lang, key),
    toggle: () => {
      const next = new URLSearchParams(params);
      next.set("lang", lang === "ar" ? "en" : "ar");
      setParams(next);
    },
  }), [lang, params, setParams]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

type AuthContextValue = { user: AuthUser; updateUser: (user: AuthUser) => void };
const AuthContext = createContext<AuthContextValue | null>(null);

function useAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

function AuthGate() {
  const { lang } = useLocale();
  const testUser: AuthUser = {
    id: 1,
    provider: "google",
    name: "Test user",
    display_name: null,
    email: "test@example.com",
    picture: null,
    role: "user",
  };
  const [user, setUser] = useState<AuthUser | null | undefined>(
    import.meta.env.MODE === "test" ? testUser : undefined,
  );
  const [authError, setAuthError] = useState(false);
  const [authAttempt, setAuthAttempt] = useState(0);

  useEffect(() => {
    if (import.meta.env.MODE === "test") return;
    let active = true;
    setAuthError(false);
    api.authMe(lang).then((value) => {
      if (active) setUser(value);
    }).catch(() => {
      if (active) setAuthError(true);
    });
    return () => { active = false; };
  }, [authAttempt, lang]);

  if (user === undefined) {
    return (
      <main className="login-page">
        <section className="login-card">
          {authError
            ? <>
                <p className="login-error" role="alert">
                  {lang === "ar" ? "تعذر التحقق من تسجيل الدخول. تحقق من الاتصال وحاول مجددًا." : "Unable to verify your sign-in. Check your connection and try again."}
                </p>
                <button className="button button-primary" onClick={() => setAuthAttempt((attempt) => attempt + 1)}>
                  {lang === "ar" ? "إعادة المحاولة" : "Retry"}
                </button>
              </>
            : <p>{lang === "ar" ? "جاري التحقق..." : "Checking..."}</p>}
        </section>
      </main>
    );
  }
  if (!user) return <LoginPage onSignedIn={setUser} />;

  return (
    <AuthContext.Provider value={{ user, updateUser: setUser }}>
      <LocaleContext.Consumer>
        {(locale) => (
          <AppErrorBoundary lang={locale?.lang ?? "ar"}>
            <Routes>
              <Route element={<AppShell key={user.id} />}>
                <Route index element={<Navigate to="/cases" replace />} />
                <Route path="/login" element={<Navigate to="/cases" replace />} />
                <Route path="/cases" element={<RegisterPage />} />
                <Route path="/cases/map" element={<MapPage />} />
                <Route path="/cases/chart" element={<CaseChartPage />} />
                <Route path="/cases/new" element={<CaseEditor />} />
                <Route path="/cases/:id/edit" element={<CaseEditor />} />
                <Route path="/cases/:id" element={<Workspace mode="report" />} />
                <Route path="/cases/:id/sources" element={<Workspace mode="sources" />} />
                <Route path="/cases/:id/chat" element={<LegacyChatRedirect />} />
                <Route path="/cases/:id/chat/sources" element={<LegacyChatRedirect sources />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="*" element={<Navigate to="/cases" replace />} />
              </Route>
            </Routes>
          </AppErrorBoundary>
        )}
      </LocaleContext.Consumer>
    </AuthContext.Provider>
  );
}

export function LoginPage({ onSignedIn }: { onSignedIn: (user: AuthUser) => void }) {
  const { lang, toggle } = useLocale();
  const [step, setStep] = useState<PasswordStep>("login");
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [providersError, setProvidersError] = useState(false);
  useEffect(() => {
    let active = true;
    api.authProviders().then((value) => {
      if (active) setProviders(value);
    }).catch(() => {
      if (active) setProvidersError(true);
    });
    return () => { active = false; };
  }, []);
  const error = new URLSearchParams(window.location.search).get("error");
  const arabic = lang === "ar";
  const errorText = error
    ? (error === "google_not_configured"
      ? (arabic ? "تسجيل Google غير مفعّل بعد؛ يلزم إعداد OAuth في Google Cloud." : "Google login is not configured yet. OAuth settings are required.")
      : error === "facebook_not_configured"
        ? (arabic ? "تسجيل Facebook غير مفعّل بعد؛ يلزم إعداد App في Meta." : "Facebook login is not configured yet. Meta app settings are required.")
      : error === "not_allowed"
        ? (arabic ? "هذا الحساب غير مصرّح له بالدخول. تواصل مع مسؤول النظام." : "This account is not allowed to sign in. Contact the administrator.")
      : error.startsWith("google")
        ? (arabic ? "تعذر تسجيل الدخول عبر Google. حاول مرة أخرى." : "Google login failed. Please try again.")
      : error.startsWith("facebook")
        ? (arabic ? "تعذر تسجيل الدخول عبر Facebook. حاول مرة أخرى." : "Facebook login failed. Please try again.")
        : (arabic ? "تعذر تسجيل الدخول. حاول مرة أخرى." : "Login failed. Please try again."))
    : "";
  return (
    <main className="login-page" dir={arabic ? "rtl" : "ltr"}>
      <section className="login-card" aria-labelledby="login-title">
        <svg className="brand-mark login-brand" aria-hidden="true" viewBox="0 0 100 96">
          <path d="M50 2 58 17 21 90H3L10 76Z" fill="#3aa6ff" />
          <path d="m50 2 47 90H72L38 40Z" fill="#1e7bff" />
        </svg>
        {step === "login" && errorText && <p className="login-error" role="alert">{errorText}</p>}
        {providersError && <p className="login-error" role="alert">
          {arabic ? "تعذر تحميل خيارات تسجيل الدخول. أعد تحميل الصفحة." : "Unable to load sign-in options. Please reload the page."}
        </p>}
        <PasswordSignIn lang={lang} step={step} onStep={setStep} signup={Boolean(providers?.signup)} onSignedIn={onSignedIn} />
        {step === "login" && <>
          <p className="login-divider">{arabic ? "أو" : "or"}</p>
          <a className={`button google-login${providers?.google ? "" : " provider-disabled"}`}
            href={providers?.google ? "/api/auth/google/login" : undefined}
            aria-disabled={!providers?.google}>
            {arabic ? "المتابعة باستخدام Google" : "Continue with Google"}
          </a>
          {providers && !providers.google && <p className="login-provider-status">
            {arabic ? "تسجيل الدخول عبر Google غير مفعّل على الخادم." : "Google sign-in is not configured on the server."}
          </p>}
          <a className={`button button-primary facebook-login${providers?.facebook ? "" : " provider-disabled"}`}
            href={providers?.facebook ? "/api/auth/facebook/login" : undefined}
            aria-disabled={!providers?.facebook}>
            {arabic ? "المتابعة باستخدام Facebook" : "Continue with Facebook"}
          </a>
          {providers && !providers.facebook && <p className="login-provider-status">
            {arabic ? "تسجيل الدخول عبر Facebook غير مفعّل على الخادم." : "Facebook sign-in is not configured on the server."}
          </p>}
          {!providers && !providersError && <p className="login-provider-status">
            {arabic ? "جاري تحميل خيارات تسجيل الدخول..." : "Loading sign-in options..."}
          </p>}
        </>}
        <button className="button button-secondary" onClick={toggle}>
          {arabic ? "English" : "العربية"}
        </button>
      </section>
    </main>
  );
}

function localizedPath(path: string, search: string, lang: Language) {
  const [pathname, routeQuery = ""] = path.split("?", 2);
  const params = new URLSearchParams(search);
  params.delete("step");
  params.delete("flow");
  params.delete("suggest_failed");
  new URLSearchParams(routeQuery).forEach((value, key) => params.set(key, value));
  params.set("lang", lang);
  return `${pathname}?${params.toString()}`;
}

function App() {
  return (
    <LocaleProvider>
      <AuthGate />
    </LocaleProvider>
  );
}

class AppErrorBoundary extends Component<{ children: ReactNode; lang: Language }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Application rendering failed", error, info);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    const english = this.props.lang === "en";
    return (
      <main className="app-error" role="alert">
        <Icon path={mdiAlertCircleOutline} size={1.4} />
        <h1>{english ? "Something went wrong" : "حدث خطأ غير متوقع"}</h1>
        <p>{english ? "Reload the page to continue." : "أعد تحميل الصفحة للمتابعة."}</p>
        <button className="button button-primary" onClick={() => window.location.reload()}>
          {english ? "Reload page" : "إعادة تحميل الصفحة"}
        </button>
      </main>
    );
  }
}

type AskAssistant = (prompt: string, tool?: ComposerTool) => void;
const AskContext = createContext<AskAssistant | null>(null);

function AppShell() {
  const ask = useRef<AskAssistant>(null);
  const { lang, t, toggle } = useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuClosing, setMenuClosing] = useState(false);
  const menuCloseTimer = useRef<number | null>(null);
  const isAbout = location.pathname === "/about";
  const openMenu = () => {
    if (menuCloseTimer.current !== null) window.clearTimeout(menuCloseTimer.current);
    setMenuClosing(false);
    setMenuOpen(true);
  };
  const closeMenu = () => {
    if (!menuOpen || menuClosing) return;
    setMenuClosing(true);
    menuCloseTimer.current = window.setTimeout(() => {
      setMenuOpen(false);
      setMenuClosing(false);
      menuCloseTimer.current = null;
    }, 190);
  };

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen, menuClosing]);

  useEffect(() => () => {
    if (menuCloseTimer.current !== null) window.clearTimeout(menuCloseTimer.current);
  }, []);

  return (
    <div className="app">
      <header className={`topbar ${isAbout ? "topbar-about" : ""}`} dir="ltr">
        <Link to={localizedPath("/cases", location.search, lang)} className="brand">
          <svg className="brand-mark" aria-hidden="true" viewBox="0 0 100 96">
            <defs>
              <linearGradient id="alpha-mark-left" x1=".1" x2=".5" y1="0" y2="1">
                <stop offset="0" stopColor="#3aa6ff" /><stop offset="1" stopColor="#0a52f0" />
              </linearGradient>
              <linearGradient id="alpha-mark-right" x1="0" x2=".6" y1="0" y2="1">
                <stop offset="0" stopColor="#1e7bff" /><stop offset="1" stopColor="#0836c8" />
              </linearGradient>
            </defs>
            <path d="M50 2 58 17 21 90H3L10 76Z" fill="url(#alpha-mark-left)" />
            <path d="m50 2 47 90H72L38 40Z" fill="url(#alpha-mark-right)" />
            <path d="M19 74h42l-9 16H8Z" fill="url(#alpha-mark-left)" />
          </svg>
          <span><strong>{t("brand")}</strong><small>{t("tagline")}</small></span>
        </Link>
        <div className="top-actions">
          <ThemeSwitcher lang={lang} />
          {!isAbout && <ServiceStatus />}
          {!isAbout && <button className="button button-primary button-small new-case-button" onClick={() => {
            navigate(localizedPath("/cases/new?step=1", location.search, lang));
          }}>
            <Icon path={mdiPlus} size={0.8} /><span>{t("newCase")}</span>
          </button>}
          <div className="language-switch" role="group" aria-label={t("language")}>
            <button className={lang === "ar" ? "active" : ""} aria-pressed={lang === "ar"}
              onClick={() => lang !== "ar" && toggle()}>العربية</button>
            <button className={lang === "en" ? "active" : ""} aria-pressed={lang === "en"}
              onClick={() => lang !== "en" && toggle()}>English</button>
          </div>
          <AccountMenu />
          {!isAbout && <button className="icon-button mobile-menu-button" aria-label={t("menu")} aria-expanded={menuOpen}
            onClick={openMenu}><Icon path={mdiMenu} size={1} /></button>
          }
        </div>
      </header>
      <main className={`main-content ${isAbout ? "main-content-about" : ""}`}>
        <AskContext.Provider value={(prompt, tool) => ask.current?.(prompt, tool)}>
          <div className="route-view" key={location.pathname}><Outlet /></div>
        </AskContext.Provider>
      </main>
      {!isAbout && <ChatWidget ref={ask} />}
      {menuOpen && <div className={`mobile-menu-backdrop ${menuClosing ? "menu-closing" : ""}`} onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeMenu();
      }}>
        <section className="mobile-menu-panel" dir={lang === "ar" ? "rtl" : "ltr"} role="dialog" aria-modal="true" aria-label={t("menu")}>
          <div className="mobile-menu-heading"><strong>{t("menu")}</strong>
            <button className="icon-button" aria-label={t("close")} onClick={closeMenu}><Icon path={mdiClose} size={0.9} /></button>
          </div>
          <Link onClick={closeMenu} to={localizedPath("/about", location.search, lang)}>{t("about")}</Link>
          <Link onClick={closeMenu} to={localizedPath("/cases/new?step=1", location.search, lang)}>{t("newCase")}</Link>
          <div className="mobile-menu-service"><ServiceStatus /></div>
          <button className="button button-secondary" onClick={() => { closeMenu(); toggle(); }}>
            <Icon path={mdiTranslate} size={0.9} />{t("language")}
          </button>
        </section>
      </div>}
    </div>
  );
}

function AccountMenu() {
  const { lang, t } = useLocale();
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [logoutError, setLogoutError] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const user = auth?.user;
    setDisplayName(user?.display_name || user?.name || "");
  }, [auth?.user.display_name, auth?.user.name]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOutside);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, [open]);

  if (!auth) return null;
  const { user } = auth;
  const name = user.display_name || user.name || t("investigator");
  const provider = t(user.provider === "google" ? "googleProvider"
    : user.provider === "facebook" ? "facebookProvider" : "passwordProvider");

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setSaved(false);
    setProfileError("");
    try {
      const updated = await api.updateAuthProfile(displayName.trim(), lang);
      auth.updateUser(updated);
      setDisplayName(updated.display_name || updated.name || "");
      setSaved(true);
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : t("profileSaveError"));
    } finally {
      setSaving(false);
    }
  };

  const signOut = async () => {
    setLogoutError(false);
    try {
      await api.logout();
      window.location.assign(`/login?lang=${lang}`);
    } catch {
      setLogoutError(true);
    }
  };

  return (
    <div className="account-menu" ref={panelRef} dir={lang === "ar" ? "rtl" : "ltr"}>
      <button className="account-trigger" aria-label={`${t("account")}: ${name}`}
        aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((value) => !value)}>
        <span className="account-avatar" aria-hidden="true">{Array.from(name)[0] || "?"}</span>
        <span className="account-trigger-name">{name}</span>
        <Icon path={mdiChevronDown} size={0.7} />
      </button>
      {open && <section className="account-panel" role="dialog" aria-label={t("accountDetails")}>
        <h2>{t("accountDetails")}</h2>
        <div className="account-details">
          <div><span>{t("email")}</span><strong>{user.email || t("notProvided")}</strong></div>
          <div><span>{t("signInMethod")}</span><strong>{provider}</strong></div>
        </div>
        <form className="account-form" onSubmit={saveProfile}>
          <label htmlFor="account-display-name">{t("displayName")}</label>
          <input id="account-display-name" value={displayName} maxLength={80} required
            onChange={(event) => { setDisplayName(event.target.value); setSaved(false); setProfileError(""); }} />
          <button className="button button-primary" type="submit" disabled={saving}>
            {saving ? t("saving") : t("saveProfile")}
          </button>
          {saved && <p className="account-success" role="status">{t("profileSaved")}</p>}
          {profileError && <p className="login-error" role="alert">{profileError}</p>}
        </form>
        {user.provider === "password" && <ChangePassword lang={lang} username={user.name ?? ""} />}
        {logoutError && <p className="login-error" role="alert">{t("logoutFailed")}</p>}
        <button className="button button-secondary account-signout" onClick={signOut}>{lang === "ar" ? "تسجيل الخروج" : "Sign out"}</button>
      </section>}
    </div>
  );
}

function ServiceStatus() {
  const { lang, t } = useLocale();
  const { data, isError } = useQuery({
    queryKey: ["health", lang],
    queryFn: async () => {
      const response = await fetch(`/api/health?lang=${lang}`);
      if (!response.ok) throw new Error("Health request failed");
      return response.json() as Promise<{ level: string; message: string }>;
    },
    refetchInterval: 60_000,
  });
  const level = isError ? "error" : data?.level ?? "checking";
  return (
    <span className={`service-status service-${level}`} title={data?.message ?? t("service")}>
      <i /> <span>{t("service")}</span>
    </span>
  );
}

function PageHeading({ eyebrow, title, detail, children }: {
  eyebrow?: string; title: string; detail?: string; children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{detail && <p>{detail}</p>}</div>
      {children && <div className="heading-actions">{children}</div>}
    </div>
  );
}

function CaseStatus({ value }: { value: string }) {
  const { t } = useLocale();
  const keys: Record<string, Parameters<typeof translate>[1]> = {
    draft: "draft", analyzing: "analyzing", analyzed: "analyzed", failed: "failed",
  };
  return <span className={`status-pill status-${value}`}>{t(keys[value] ?? "draft")}</span>;
}

function Severity({ value }: { value: string | null }) {
  const { t } = useLocale();
  if (!value) return <span className="severity-none">—</span>;
  const key = value === "high" || value === "medium" || value === "low" ? value : "low";
  return <span className={`severity severity-${key}`}><i />{t(key)}</span>;
}

function SearchFilters({ compact = false }: { compact?: boolean }) {
  const { lang, t } = useLocale();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get("q") ?? "");
  const [history, setHistory] = useState(loadSearchHistory);
  const historyRef = useRef(history);

  useEffect(() => setText(params.get("q") ?? ""), [params]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = new URLSearchParams(params);
      const query = text.trim();
      if (query) next.set("q", query);
      else next.delete("q");
      if (next.toString() !== params.toString()) setParams(next, { replace: true });

      if (query && query !== (params.get("q") ?? "")) {
        const updatedHistory = [
          query,
          ...historyRef.current.filter((item) => item.toLocaleLowerCase() !== query.toLocaleLowerCase()),
        ].slice(0, SEARCH_HISTORY_LIMIT);
        historyRef.current = updatedHistory;
        setHistory(updatedHistory);
        writeStoredValue(SEARCH_HISTORY_KEY, JSON.stringify(updatedHistory));
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [text, params, setParams]);

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };

  return (
    <div className={`search-filters ${compact ? "filters-compact" : ""}`}>
      <label className="search-field">
        <Icon path={mdiMagnify} size={0.9} />
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t("search")}
          list={`search-history-${compact ? "compact" : "register"}`}
          autoComplete="off"
        />
        <datalist id={`search-history-${compact ? "compact" : "register"}`}>
          {history.map((query) => <option key={query} value={query} />)}
        </datalist>
      </label>
      <select aria-label={t("type")} value={params.get("type") ?? ""} onChange={(event) => setFilter("type", event.target.value)}>
        <option value="">{t("type")} · {t("all")}</option>
        {CASE_TYPES.map((value) => <option key={value} value={value}>{caseTypeLabel(value, lang)}</option>)}
      </select>
      <select aria-label={t("status")} value={params.get("status") ?? ""} onChange={(event) => setFilter("status", event.target.value)}>
        <option value="">{t("status")} · {t("all")}</option>
        <option value="analyzed">{t("analyzed")}</option><option value="analyzing">{t("analyzing")}</option>
        <option value="draft">{t("draft")}</option><option value="failed">{t("failed")}</option>
      </select>
      <select aria-label={t("severity")} value={params.get("severity") ?? ""} onChange={(event) => setFilter("severity", event.target.value)}>
        <option value="">{t("severity")} · {t("all")}</option>
        <option value="high">{t("high")}</option><option value="medium">{t("medium")}</option><option value="low">{t("low")}</option>
      </select>
    </div>
  );
}

function useCaseResults() {
  const { lang } = useLocale();
  const [params] = useSearchParams();
  const query = new URLSearchParams(params);
  query.delete("lang");
  return useQuery({
    queryKey: ["cases", query.toString(), lang],
    queryFn: () => api.cases(query, lang),
  });
}

type CaseStats = {
  total?: number;
  by_status?: Record<string, number>;
  by_type_severity?: [string, string, number][];
};

function typeSeverityRows(stats: CaseStats | undefined, lang: Language) {
  return CASE_TYPES.map((type) => ({
    key: type,
    label: caseTypeLabel(type, lang),
    counts: {
      high: stats?.by_type_severity?.find(([caseType, severity]) => caseType === type && severity === "high")?.[2] ?? 0,
      medium: stats?.by_type_severity?.find(([caseType, severity]) => caseType === type && severity === "medium")?.[2] ?? 0,
      low: stats?.by_type_severity?.find(([caseType, severity]) => caseType === type && severity === "low")?.[2] ?? 0,
      unknown: stats?.by_type_severity?.find(([caseType, severity]) => caseType === type && severity === "unknown")?.[2] ?? 0,
    },
  }));
}

function RegisterPage() {
  const { lang, t } = useLocale();
  const ask = useContext(AskContext);
  const location = useLocation();
  const results = useCaseResults();
  const cases = results.data?.cases ?? [];
  const stats = results.data?.stats as CaseStats | undefined;
  const lastCaseId = readStoredValue("alpha-last-case");
  const lastCaseName = readSession("alpha-last-case-name");
  return (
    <section className="register-page">
      <PageHeading eyebrow="ALPHA / REGISTER" title={t("allCases")} />
      <div className="register-summary" aria-label={t("caseSummary")}>
        <span className="register-total">{stats?.total ?? results.data?.count ?? 0} {t("casesInRegister")}</span>
        <SummaryStat status="analyzed" label={t("analyzed")} value={stats?.by_status?.analyzed ?? 0} />
        <SummaryStat status="analyzing" label={t("analyzing")} value={stats?.by_status?.analyzing ?? 0} />
        <SummaryStat status="draft" label={t("drafts")} value={stats?.by_status?.draft ?? 0} />
        <SummaryStat status="failed" label={t("needsReanalysis")} value={stats?.by_status?.failed ?? 0} />
      </div>
      <div className="register-actions">
        {lastCaseId && <Link className="continue-case" to={localizedPath(`/cases/${lastCaseId}`, location.search, lang)}>
          <Icon path={mdiHistory} size={0.85} />{t("continueLastCase")}
          <span>{lastCaseName || `#${lastCaseId}`}</span>
        </Link>}
        <div className="register-action-buttons">
          {cases.length > 1 && <button type="button" className="button button-secondary button-small"
            onClick={() => ask?.("", "cases")}>
            <Icon path={mdiMessageTextOutline} size={0.8} />{t("compareInChat")}
          </button>}
          <a className="button button-secondary button-small" href={`/api/cases/export.csv?lang=${lang}`}>
            <Icon path={mdiDownload} size={0.8} />{t("exportCsv")}
          </a>
          <Link className="button button-secondary button-small" to={localizedPath("/cases/map", location.search, lang)}>
            <Icon path={mdiMapMarkerOutline} size={0.8} />{t("map")}
          </Link>
          <Link className="button button-secondary button-small" to={localizedPath("/cases/chart", location.search, lang)}>
            <Icon path={mdiChartBar} size={0.8} />{t("chart")}
          </Link>
        </div>
      </div>
      <SearchFilters />
      <div className="register-result-meta">
        <span>{t("showingCases")} <strong>{cases.length}</strong> {t("ofCases")} <strong>{results.data?.count ?? 0}</strong></span>
        <Link to={localizedPath("/cases/map", location.search, lang)}>
          <Icon path={mdiMapMarkerOutline} size={0.75} />{t("mapCoverage")}
        </Link>
      </div>
      {results.isPending ? <Loading /> : results.isError ? <ErrorPanel message={t("error")} /> : cases.length === 0 ? (
        <EmptyState title={t("noCases")} />
      ) : (
        <>
          <div className="table-wrap desktop-register">
            <table className="case-table">
              <thead><tr><th>{t("caseNumber")}</th><th>{t("caseName")}</th><th>{t("type")}</th>
                <th>{t("status")}</th><th>{t("severity")}</th><th>{t("attachments")}</th>
                <th>{t("addedAt")}</th><th>{t("open")}</th></tr></thead>
              <tbody>{cases.map((item) => (
                <CaseTableRow key={item.id} item={item} search={location.search} lang={lang} />
              ))}</tbody>
            </table>
          </div>
          <div className="case-cards">{cases.map((item) =>
            <CaseCard key={item.id} item={item} search={location.search} lang={lang} />)}</div>
        </>
      )}
    </section>
  );
}

function CaseTypeSeverityChart({ title, rows }: {
  title: string;
  rows: { key: string; label: string; counts: Record<"high" | "medium" | "low" | "unknown", number> }[];
}) {
  const { t } = useLocale();
  const severities = [
    ["high", t("high"), "severity-high"],
    ["medium", t("medium"), "severity-medium"],
    ["low", t("low"), "severity-low"],
    ["unknown", t("unclassified"), "severity-unknown"],
  ] as const;
  const maxCount = Math.max(1, ...rows.map(({ counts }) => Object.values(counts).reduce((sum, count) => sum + count, 0)));

  return (
    <section className="case-chart case-type-severity-chart" role="group" aria-label={title}>
      <h2>{title}</h2>
      <div className="severity-chart-legend">
        {severities.map(([key, label, color]) => (
          <span key={key}><i className={color} />{label}</span>
        ))}
      </div>
      <div className="case-type-severity-rows">
        {rows.map(({ key, label, counts }) => {
          const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
          return (
            <div
              className="case-type-severity-row"
              key={key}
              role="group"
              aria-label={`${label}: ${severities.map(([severity, severityLabel]) => `${severityLabel} ${counts[severity]}`).join(", ")}`}
            >
              <div className="case-type-severity-heading">
                <span className="case-chart-label">{label}</span>
                <strong>{total}</strong>
              </div>
              <div className="severity-stacked-track" aria-hidden="true">
                {severities.map(([severity, , color]) => counts[severity] > 0 && (
                  <span
                    key={severity}
                    className={color}
                    style={{ width: `${counts[severity] / maxCount * 100}%` }}
                  />
                ))}
              </div>
              <div className="case-type-severity-counts">
                {severities.map(([severity, , color]) => (
                  <span key={severity} className={color}>{counts[severity]}</span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function SummaryStat({ status, label, value }: { status: string; label: string; value: number }) {
  return <span className={`summary-stat summary-stat-${status}`}><i /><span><strong>{value}</strong> {label}</span></span>;
}

function rememberCase(id: number) {
  writeStoredValue("alpha-last-case", String(id));
}

function prefetchCase(client: ReturnType<typeof useQueryClient>, id: number, lang: Language) {
  return client.prefetchQuery({
    queryKey: ["case", String(id), lang],
    queryFn: () => api.case(id, lang),
  });
}

function CaseCard({ item, search, lang }: { item: CaseSummary; search: string; lang: Language }) {
  const { t } = useLocale();
  const client = useQueryClient();
  const prefetch = () => void prefetchCase(client, item.id, lang);
  return (
    <Link className="case-card" to={localizedPath(`/cases/${item.id}`, search, lang)}
      onMouseEnter={prefetch} onFocus={prefetch} onClick={() => rememberCase(item.id)}>
      <div className="case-card-top"><span className="ltr">{item.case_number || `#${item.id}`}</span><CaseStatus value={item.status} /></div>
      <strong>{item.case_name || t("untitled")}</strong>
      <div className="case-card-facts"><span>{caseTypeLabel(item.case_type, lang)}</span><Severity value={item.severity} /></div>
      <div className="case-card-extra"><span><Icon path={mdiPaperclip} size={0.75} />{item.attachment_count ?? 0}</span>
        <time className="ltr">{item.timestamp.slice(0, 10)}</time></div>
      <span className="case-card-open">{t("open")}<Icon path={lang === "ar" ? mdiChevronLeft : mdiChevronRight} size={0.8} /></span>
    </Link>
  );
}

function CaseTableRow({ item, search, lang }: { item: CaseSummary; search: string; lang: Language }) {
  const { t } = useLocale();
  const client = useQueryClient();
  const prefetch = () => void prefetchCase(client, item.id, lang);
  return (
    <tr>
      <td className="ltr muted-cell">{item.case_number || `#${item.id}`}</td>
      <td><strong>{item.case_name || t("untitled")}</strong><small>{item.location || t("noLocation")}</small></td>
      <td>{caseTypeLabel(item.case_type, lang)}</td><td><CaseStatus value={item.status} /></td>
      <td><Severity value={item.severity} /></td>
      <td><span className="table-attachment-count"><Icon path={mdiPaperclip} size={0.75} />{item.attachment_count ?? 0}</span></td>
      <td className="ltr muted-cell">{item.timestamp.slice(0, 10)}</td>
      <td><Link className="table-open" onMouseEnter={prefetch} onFocus={prefetch} onClick={() => rememberCase(item.id)}
        to={localizedPath(`/cases/${item.id}`, search, lang)}>{t("open")} <Icon path={lang === "ar" ? mdiChevronLeft : mdiChevronRight} size={0.8} /></Link></td>
    </tr>
  );
}

function Workspace({ mode }: { mode: "report" | "sources" }) {
  const { id = "" } = useParams();
  const { lang, t } = useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const results = useCaseResults();
  const caseQuery = useQuery({
    queryKey: ["case", id, lang],
    queryFn: () => api.case(id, lang),
    refetchInterval: (query) => query.state.data?.status === "analyzing" ? 1000 : false,
  });
  const current = caseQuery.data;
  const resultCases = results.data?.cases ?? [];
  const index = resultCases.findIndex((item) => String(item.id) === id);
  const previous = index > 0 ? resultCases[index - 1] : undefined;
  const next = index >= 0 && index < resultCases.length - 1 ? resultCases[index + 1] : undefined;
  const querySuffix = location.search;
  const backTarget = localizedPath("/cases", querySuffix, lang);
  const isSources = mode === "sources";
  const previousId = previous?.id;
  const nextId = next?.id;

  useEffect(() => {
    if (current) {
      writeStoredValue("alpha-last-case", String(current.id));
      if (current.case_name) writeSession("alpha-last-case-name", current.case_name);
    }
  }, [current?.case_name, current?.id]);

  useEffect(() => {
    for (const neighborId of [previousId, nextId]) {
      if (neighborId !== undefined) {
        void prefetchCase(client, neighborId, lang);
      }
    }
  }, [client, lang, nextId, previousId]);

  const analyze = useMutation({
    mutationFn: () => api.analyze(Number(id), lang),
    onSuccess: () => client.invalidateQueries({ queryKey: ["case", id] }),
  });
  const remove = useMutation({
    mutationFn: () => api.removeCase(Number(id), lang),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["cases"] });
      navigate(backTarget);
    },
  });

  if (caseQuery.isPending) return <Loading />;
  if (!current || caseQuery.isError) return <ErrorPanel message={t("error")} />;

  const sourcesPath = `/cases/${id}/sources`;
  const dataPath = `/cases/${id}`;

  return (
    <div className={`workspace ${isSources ? "workspace-sources" : ""}`}>
      <aside className="results-pane">
        <div className="pane-title"><span>{t("results")}</span><span className="count-badge">{resultCases.length}</span></div>
        <SearchFilters compact />
        <div className="result-list">
          {resultCases.map((item) => (
            <Link key={item.id} aria-current={String(item.id) === id ? "page" : undefined}
              className={`result-item ${String(item.id) === id ? "selected" : ""}`}
              onClick={() => rememberCase(item.id)}
              to={localizedPath(`/cases/${item.id}`, querySuffix, lang)}>
              <div className="result-top"><span className="ltr">{item.case_number || `#${item.id}`}</span><CaseStatus value={item.status} /></div>
              <strong>{item.case_name || t("untitled")}</strong>
              <small>{item.case_type} · {item.location || t("noLocation")}</small>
            </Link>
          ))}
        </div>
        <Link className="map-shortcut" to={localizedPath("/cases/map", querySuffix, lang)}>
          <Icon path={mdiMapMarkerOutline} size={0.9} />{t("map")}<Icon path={mdiChevronLeft} size={0.8} />
        </Link>
      </aside>
      <section className="case-pane">
        {isSources ? (
          <>
            <div className="case-header">
              <Link className="back-link" to={backTarget}><Icon path={lang === "ar" ? mdiArrowRight : mdiArrowLeft} size={0.8} />{t("backResults")}</Link>
              <div className="case-title-row">
                <div>
                  <div className="eyebrow ltr">{current.case_number || `CASE-${current.id}`}</div>
                  <h1>{current.case_name || t("untitled")}</h1>
                </div>
                <div className="case-header-actions">
                  <button className="icon-button" title={t("previous")} disabled={!previous}
                    onClick={() => {
                      if (!previous) return;
                      rememberCase(previous.id);
                      navigate(localizedPath(`/cases/${previous.id}/sources`, querySuffix, lang));
                    }}>
                    <Icon path={lang === "ar" ? mdiChevronRight : mdiChevronLeft} size={0.9} />
                  </button>
                  <button className="icon-button" title={t("next")} disabled={!next}
                    onClick={() => {
                      if (!next) return;
                      rememberCase(next.id);
                      navigate(localizedPath(`/cases/${next.id}/sources`, querySuffix, lang));
                    }}>
                    <Icon path={lang === "ar" ? mdiChevronLeft : mdiChevronRight} size={0.9} />
                  </button>
                  <Link className="button button-secondary button-small" to={localizedPath(`/cases/${id}/edit?step=2&flow=review`, querySuffix, lang)}>{t("edit")}</Link>
                </div>
              </div>
              <div className="fact-line"><span>{caseTypeLabel(current.case_type, lang)}</span><span><Icon path={mdiMapMarkerOutline} size={0.75} />{current.location || t("noLocation")}</span>
                {current.date && <span><Icon path={mdiCalendar} size={0.75} />{current.date}</span>}
                <CaseStatus value={current.status} /><Severity value={current.severity} /></div>
            </div>
            <div className="source-layout">
              <aside className="source-sidebar" dir={lang === "ar" ? "rtl" : "ltr"}>
                <SourcesInspector caseId={Number(id)} caseDetail={current} returnTo={dataPath} />
              </aside>
              <div className="source-main" dir={lang === "ar" ? "rtl" : "ltr"}>
                <div className="mode-tabs">
                  <NavLink end className="active" to={localizedPath(`/cases/${id}`, querySuffix, lang)}><Icon path={mdiFileDocumentOutline} size={0.8} />{t("report")}</NavLink>
                  <Link to={localizedPath(sourcesPath, querySuffix, lang)}><Icon path={mdiPaperclip} size={0.8} />{t("sources")}<span className="tab-count">{current.attachments.length}</span></Link>
                </div>
                <ReportView caseDetail={current} onAnalyze={() => analyze.mutate()} busy={analyze.isPending}
                  onDelete={() => window.confirm(t("deleteConfirm")) && remove.mutate()} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="mobile-result-nav">
              <Link className="back-link" to={backTarget}>
                <Icon path={lang === "ar" ? mdiArrowRight : mdiArrowLeft} size={0.8} />{t("backResults")}
              </Link>
              <div className="mobile-result-pager">
                <button className="icon-button" title={t("previous")} aria-label={t("previous")} disabled={!previous}
                  onClick={() => {
                    if (!previous) return;
                    rememberCase(previous.id);
                    navigate(localizedPath(`/cases/${previous.id}`, querySuffix, lang));
                  }}>
                  <Icon path={lang === "ar" ? mdiChevronRight : mdiChevronLeft} size={0.85} />
                </button>
                <span>{index >= 0 ? index + 1 : "–"} / {resultCases.length}</span>
                <button className="icon-button" title={t("next")} aria-label={t("next")} disabled={!next}
                  onClick={() => {
                    if (!next) return;
                    rememberCase(next.id);
                    navigate(localizedPath(`/cases/${next.id}`, querySuffix, lang));
                  }}>
                  <Icon path={lang === "ar" ? mdiChevronLeft : mdiChevronRight} size={0.85} />
                </button>
              </div>
            </div>
            <div className="case-header">
              <Link className="back-link" to={backTarget}><Icon path={lang === "ar" ? mdiArrowRight : mdiArrowLeft} size={0.8} />{t("backResults")}</Link>
              <div className="case-title-row">
                <div>
                  <div className="eyebrow ltr">{current.case_number || `CASE-${current.id}`}</div>
                  <h1>{current.case_name || t("untitled")}</h1>
                </div>
                <div className="case-header-actions">
                  <button className="icon-button" title={t("previous")} disabled={!previous}
                    onClick={() => {
                      if (!previous) return;
                      rememberCase(previous.id);
                      navigate(localizedPath(`/cases/${previous.id}`, querySuffix, lang));
                    }}>
                    <Icon path={lang === "ar" ? mdiChevronRight : mdiChevronLeft} size={0.9} />
                  </button>
                  <button className="icon-button" title={t("next")} disabled={!next}
                    onClick={() => {
                      if (!next) return;
                      rememberCase(next.id);
                      navigate(localizedPath(`/cases/${next.id}`, querySuffix, lang));
                    }}>
                    <Icon path={lang === "ar" ? mdiChevronLeft : mdiChevronRight} size={0.9} />
                  </button>
                  <Link className="button button-secondary button-small" to={localizedPath(`/cases/${id}/edit?step=2&flow=review`, querySuffix, lang)}>{t("edit")}</Link>
                </div>
              </div>
              <div className="fact-line"><span>{caseTypeLabel(current.case_type, lang)}</span><span><Icon path={mdiMapMarkerOutline} size={0.75} />{current.location || t("noLocation")}</span>
                {current.date && <span><Icon path={mdiCalendar} size={0.75} />{current.date}</span>}
                <CaseStatus value={current.status} /><Severity value={current.severity} /></div>
            </div>
            <div className="mode-tabs">
              <NavLink end to={localizedPath(`/cases/${id}`, querySuffix, lang)}><Icon path={mdiFileDocumentOutline} size={0.8} />{t("report")}</NavLink>
              <Link to={localizedPath(sourcesPath, querySuffix, lang)}><Icon path={mdiPaperclip} size={0.8} />{t("sources")}<span className="tab-count">{current.attachments.length}</span></Link>
            </div>
            {results.data && index < 0 && <div className="notice notice-info filter-warning">{t("noLongerMatches")}</div>}
            <ReportView caseDetail={current} onAnalyze={() => analyze.mutate()} busy={analyze.isPending}
              onDelete={() => window.confirm(t("deleteConfirm")) && remove.mutate()} />
          </>
        )}
      </section>
    </div>
  );
}

function ReportView({ caseDetail, onAnalyze, busy, onDelete }: {
  caseDetail: CaseDetail; onAnalyze: () => void; busy: boolean; onDelete: () => void;
}) {
  const { lang, t } = useLocale();
  const [version, setVersion] = useState<number | null>(null);
  const report = caseDetail.report;
  const items = report ? Object.entries(report) : [];
  const currentVersion = caseDetail.versions.find((item) => item.id === version);
  const previousReport = currentVersion ? parseReportText(currentVersion.report_text) : null;
  return (
    <div className="report-view">
      <div className="report-toolbar">
        <label className="version-select"><span>{t("report")}</span>
          <select value={version ?? ""} onChange={(event) => setVersion(event.target.value ? Number(event.target.value) : null)}>
            <option value="">—</option>
            {caseDetail.versions.map((entry, i) => <option value={entry.id} key={entry.id}>{t("previous")} {i + 1}</option>)}
          </select>
        </label>
        {version !== null && <button className="text-button" onClick={() => setVersion(null)}>{t("currentReport")}</button>}
        <a className="text-button" href={`/api/cases/${caseDetail.id}/report.txt?lang=${lang}${version ? `&version=${version}` : ""}`}>
          {t("download")}
        </a>
        <button className="text-button danger-text" onClick={onDelete}>{t("delete")}</button>
      </div>
      {version !== null && <div className="notice notice-info">{t("previousReport")}</div>}
      {caseDetail.status === "analyzing" && <div className="notice notice-info"><span className="spinner" />{t("analyzing")}</div>}
      {caseDetail.status === "failed" && <div className="notice notice-danger"><Icon path={mdiAlertCircleOutline} size={0.9} />{t("failed")}</div>}
      {caseDetail.status === "draft" && <div className="notice notice-info">{t("noReport")}</div>}
      {currentVersion ? previousReport ? <ReportDocument items={Object.entries(previousReport)} previous /> :
        <ReportDocument text={currentVersion.report_text} previous /> :
        items.length ? <ReportDocument items={items} /> : caseDetail.report_raw ? <ReportDocument text={caseDetail.report_raw} /> : null}
      {(caseDetail.status === "draft" || caseDetail.status === "failed") && (
        <div className="report-empty-action"><button className="button button-primary" onClick={onAnalyze} disabled={busy}>
          <Icon path={mdiCheckCircleOutline} size={0.85} />{caseDetail.status === "failed" ? t("reanalyze") : t("analyze")}
        </button></div>
      )}
    </div>
  );
}

function parseReportText(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/);
  const candidate = fenced?.[1] ?? trimmed;
  if (!candidate.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(candidate);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function AskButton({ title, prompt, excerpt }: { title: string; prompt: string; excerpt?: string }) {
  const { t } = useLocale();
  const ask = useContext(AskContext);
  const prepare = () => {
    // Include the displayed text even when a historical report is selected.
    const passage = excerpt?.trim() ?? "";
    const quote = passage.length > 2000 ? passage.slice(0, 2000) + "…" : passage;
    ask?.(quote ? `${prompt}\n\n${t("excerpt")} · ${title}\n${quote}` : prompt);
  };
  return <button type="button" className="ask-alpha" aria-label={`${t("askAlpha")} · ${title}`} onClick={prepare}>
    <Icon path={mdiMessageTextOutline} size={0.72} />{t("askAlpha")}
  </button>;
}

function reportText(value: unknown): string {
  if (Array.isArray(value)) return value.map(reportText).join("\n");
  if (value && typeof value === "object") {
    return Object.entries(value).map(([label, part]) => `${label} — ${reportText(part)}`).join("\n");
  }
  return String(value ?? "—");
}

function ReportDocument({ items, text, previous }: { items?: [string, unknown][]; text?: string; previous?: boolean }) {
  const { t } = useLocale();
  const source = previous ? t("previousReport") : t("report");
  if (text) return <article className="report-document">
    <div className="raw-ask"><AskButton title={source} prompt={t("askSection")} excerpt={text} /></div>
    <pre>{text}</pre>
  </article>;
  return (
    <article className="report-document">
      {items?.map(([title, value], index) => (
        <section className={`report-section ${index === 0 ? "report-lead" : ""}`} key={title}>
          <div className="section-kicker">{String(index + 1).padStart(2, "0")}</div>
          <div className="report-body">
            <div className="report-heading"><h2>{title}</h2>
              <AskButton title={`${source} · ${title}`} prompt={t("askSection")} excerpt={reportText(value)} />
            </div>
            <ReportValue value={value} />
          </div>
        </section>
      ))}
    </article>
  );
}

function ReportValue({ value }: { value: unknown }) {
  if (Array.isArray(value)) return <ul>{value.map((item, i) => <li key={i}>{reportText(item)}</li>)}</ul>;
  if (value && typeof value === "object") {
    return <dl className="report-fields">{Object.entries(value).map(([key, item]) =>
      <div key={key}><dt>{key}</dt><dd>{reportText(item)}</dd></div>)}</dl>;
  }
  return <p>{String(value ?? "—")}</p>;
}

function SourcesInspector({ caseId, caseDetail, returnTo }: {
  caseId: number; caseDetail: CaseDetail; returnTo: string;
}) {
  const { lang, t } = useLocale();
  const location = useLocation();
  const client = useQueryClient();
  const [preview, setPreview] = useState<{ text: string; errors: string[] } | null>(null);
  const files = useQuery({ queryKey: ["attachments", caseId, lang], queryFn: () => api.attachments(caseId, lang) });
  const previewMutation = useMutation({
    mutationFn: () => api.previewRead(caseId, lang),
    onSuccess: setPreview,
  });
  const uploadMutation = useMutation({
    mutationFn: (input: File[]) => api.upload(caseId, input, lang),
    onSuccess: () => {
      setPreview(null);
      void client.invalidateQueries({ queryKey: ["attachments", caseId] });
      void client.invalidateQueries({ queryKey: ["case", String(caseId)] });
    },
  });
  return (
    <div className="sources-view">
      <div className="sources-heading">
        <div className="sources-heading-row">
          <Link className="back-link" to={localizedPath(returnTo, location.search, lang)}><Icon path={lang === "ar" ? mdiArrowRight : mdiArrowLeft} size={0.8} />{t("backResults")}</Link>
          <Link className="icon-button" aria-label={t("close")} title={t("close")}
            to={localizedPath(returnTo, location.search, lang)}><Icon path={mdiClose} size={0.8} /></Link>
        </div>
        <div className="eyebrow">{t("sources")}</div><h1>{t("sources")}</h1><p>{caseDetail.case_name || t("untitled")}</p>
      </div>
      <section className="source-section">
        <div className="section-heading">
          <div><span className="eyebrow">01 / REPORT</span><h2>{t("originalReport")}</h2></div>
          <Link className="button button-secondary button-small"
            to={localizedPath(`/cases/${caseId}/edit?step=2&flow=review&editOriginal=1`, location.search, lang)}>
            {t("edit")}
          </Link>
        </div>
        <div className="original-text">{caseDetail.case_text}</div>
        <AskButton title={t("originalReport")} prompt={t("askOriginal")} />
      </section>
      <section className="source-section">
        <div className="section-heading"><div><span className="eyebrow">02 / EVIDENCE</span><h2>{t("attachment")}</h2></div>
          <label className="button button-secondary button-small">{t("upload")}<input className="sr-only" type="file" multiple
            disabled={uploadMutation.isPending} onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              if (files.length) uploadMutation.mutate(files);
              event.target.value = "";
            }} /></label>
        </div>
        {files.isPending ? <Loading /> : files.isError ? <div className="notice notice-danger">{t("attachmentsLoadError")}</div> :
          (files.data?.length ? <div className="attachment-list">{files.data.map((file) =>
            <AttachmentRow key={file.id} file={file} />)}</div> : <p className="muted">{t("noAttachments")}</p>)}
        {uploadMutation.isPending && <div className="notice notice-info">{t("loading")}</div>}
        {uploadMutation.data?.uploaded ? <div className="notice notice-info">{t("uploadComplete")}: {uploadMutation.data.uploaded}</div> : null}
        {uploadMutation.data?.errors.map((error) => <div className="notice notice-danger" key={error.name}>{error.name}: {error.error}</div>)}
        {uploadMutation.isError && <div className="notice notice-danger">{uploadMutation.error.message}</div>}
        <button className="button button-ghost" onClick={() => previewMutation.mutate()} disabled={previewMutation.isPending}>
          {t("previewRead")}
        </button>
        {previewMutation.isError && <div className="notice notice-danger">{t("previewError")} {previewMutation.error.message}</div>}
        {preview && <div className="preview-box">
          {preview.text && <AskButton title={t("attachment")} prompt={t("askPreview")} excerpt={preview.text} />}
          <pre>{preview.text || t("readError")}</pre>{preview.errors.map((error) => <p key={error}>{error}</p>)}</div>}
      </section>
      <section className="source-section location-card"><span className="eyebrow">03 / LOCATION</span><h2>{t("location")}</h2>
        <p>{caseDetail.location || t("noLocation")}</p>
        {caseDetail.latitude != null && caseDetail.longitude != null && (
          <div className="source-map">
            <Suspense fallback={<Loading />}>
              <MapCanvas cases={[caseDetail]} search={location.search} lang={lang} untitled={t("untitled")} />
            </Suspense>
          </div>
        )}
        {caseDetail.latitude != null && caseDetail.longitude != null &&
          <a target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${caseDetail.latitude}&mlon=${caseDetail.longitude}#map=14/${caseDetail.latitude}/${caseDetail.longitude}`}>
            {caseDetail.latitude.toFixed(4)}, {caseDetail.longitude.toFixed(4)}
          </a>}
      </section>
    </div>
  );
}

function AttachmentRow({ file }: { file: Attachment }) {
  const { lang, t } = useLocale();
  const state = file.read_status ?? "will_read";
  const label = state === "read" ? t("read") : state === "unread" ? t("unread") : t("willRead");
  return (
    <div className="attachment-row">
      <span className="file-icon"><Icon path={mdiFileDocumentOutline} size={1} /></span>
      <span className="attachment-name"><strong>{file.file_name}</strong><small>{file.kind} · {Math.max(1, Math.round(file.size / 1024))} KB</small></span>
      <span className={`read-state read-${state}`}>{label}</span>
      <a className="icon-button" title={t("attachment")} href={`/api/attachments/${file.id}/file?lang=${lang}`} target="_blank" rel="noreferrer">↗</a>
    </div>
  );
}

function LegacyChatRedirect({ sources = false }: { sources?: boolean }) {
  const { id = "" } = useParams();
  const location = useLocation();
  return <Navigate to={`/cases/${id}${sources ? "/sources" : ""}${location.search}`} replace />;
}

/** The case open on the current page, if any: the assistant gets its full details. */
function useOpenCaseId(): number | null {
  const location = useLocation();
  const match = location.pathname.match(/^\/cases\/(\d+)(\/|$)/);
  return match ? Number(match[1]) : null;
}

type ChatSubmission = ChatDraft & { caseId: number | null; lang: Language; key: string; scope: string };

function ChatWidget({ ref }: { ref: React.Ref<AskAssistant> }) {
  const { lang, t } = useLocale();
  const auth = useAuth();
  const location = useLocation();
  const client = useQueryClient();
  const openCaseId = useOpenCaseId();
  const userId = auth?.user.id;
  const openKey = `alpha-chat-open:${userId}`;
  const [open, setOpen] = useState(() => readSession(openKey) === "1");
  const [large, setLarge] = useState(false);
  const [tool, setTool] = useState<ComposerTool>(null);
  const [search, setSearch] = useState<string | null>(null);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const panelRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const [away, setAway] = useState(false);
  const [hasNewMessages, setHasNewMessages] = useState(false);
  const sending = useRef(false);
  const submissions = useRef(new Map<string, ChatSubmission>());
  const messageKey = ["messages", userId];
  // The transcript is shared. Unsent text and uploads belong to the case in view.
  const scope = `alpha-chat-draft:${userId}:${openCaseId ?? "register"}`;
  const drafts = useRef(new Map<string, ChatDraft>());
  const [draft, setDraft] = useState<ChatDraft>(() => ({ text: readSession(scope) ?? "", files: [] }));
  const activeScope = useRef(scope);
  useLayoutEffect(() => {
    activeScope.current = scope;
    setDraft(drafts.current.get(scope) ?? { text: readSession(scope) ?? "", files: [] });
    setTool(null);
  }, [scope]);

  function saveDraft(next: ChatDraft, key = scope) {
    drafts.current.set(key, next);
    writeSession(key, next.text);
    if (key === activeScope.current) setDraft(next);
  }
  function jumpToEnd() {
    nearBottom.current = true;
    setAway(false);
    setHasNewMessages(false);
    if (transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
  }
  function insertPrompt(prompt: string, nextTool: ComposerTool = null) {
    setOpen(true);
    setTool(nextTool);
    setSearch(null);
    if (!prompt) return;
    const text = draft.text.trim() ? draft.text + "\n\n" + prompt : prompt;
    saveDraft({ ...draft, text });
    requestAnimationFrame(() => {
      const input = inputRef.current;
      input?.focus();
      input?.setSelectionRange(text.length, text.length);
    });
  }
  useImperativeHandle(ref, () => insertPrompt);

  const close = () => {
    setOpen(false);
    setTool(null);
    setSearch(null);
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }));
  };
  useEffect(() => {
    writeSession(openKey, open ? "1" : "");
    if (!open) return;
    if (!panelRef.current?.contains(document.activeElement)) {
      const target = window.matchMedia?.("(pointer: coarse)").matches ? panelRef : inputRef;
      target.current?.focus({ preventScroll: true });
    }
  }, [open, openKey]);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      if (tool) setTool(null);
      else if (search !== null) setSearch(null);
      else close();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [open, tool, search]);

  const openCase = useQuery({
    queryKey: ["case", String(openCaseId), lang],
    queryFn: () => api.case(openCaseId!, lang),
    enabled: open && openCaseId !== null,
  });
  const messages = useQuery({
    queryKey: messageKey,
    queryFn: () => api.messages(lang),
    enabled: (query) => open || Boolean(query.state.data?.some((row) => row.status === "pending")),
    refetchInterval: (query) => query.state.data?.some((message) =>
      message.status === "pending" || message.action?.status === "applying") ? 1000 : false,
  });
  const refresh = () => client.invalidateQueries({ queryKey: messageKey });
  const send = useMutation({
    mutationFn: (input: ChatSubmission) => {
      const form = new FormData();
      form.set("text", input.text);
      form.set("request_id", input.key);
      if (input.caseId !== null) form.set("case_id", String(input.caseId));
      input.files.forEach((file) => form.append("files", file));
      return api.sendMessage(form, input.lang);
    },
    onError: (_error, input) => {
      const latest = drafts.current.get(input.scope);
      saveDraft({
        text: latest?.text ? [input.text, latest.text].filter(Boolean).join("\n\n") : input.text,
        files: input.files,
      }, input.scope);
    },
    onSuccess: async (result, input) => {
      submissions.current.delete(input.scope);
      setFileErrors(result.file_errors ?? []);
      await refresh();
    },
    onSettled: () => { sending.current = false; },
  });
  const clear = useMutation({
    mutationFn: () => api.clearMessages(lang),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: messageKey });
      client.setQueryData(messageKey, []);
      setFileErrors([]);
      setSearch(null);
      retry.reset();
      decide.reset();
      jumpToEnd();
    },
  });
  const retry = useMutation({
    mutationFn: (messageId: number) => api.retry(messageId, lang),
    onSettled: refresh,
  });
  const decide = useMutation({
    mutationFn: ({ messageId, confirm }: { messageId: number; confirm: boolean }) =>
      confirm ? api.confirmAction(messageId, lang) : api.cancelAction(messageId, lang),
    onSettled: async () => {
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: ["cases"] }),
        client.invalidateQueries({ queryKey: ["case"] })]);
    },
  });
  const rows = messages.data ?? [];
  const pending = rows.some((row) => row.status === "pending" || row.action?.status === "applying");
  const query = search?.trim() ?? "";
  const visible = matchesInConversation(rows, query);
  const lastReply = rows.filter((row) => row.role === "assistant" && row.status !== "pending").length;
  const previousReply = useRef(lastReply);
  useLayoutEffect(() => {
    if (!open || query) return;
    if (nearBottom.current) jumpToEnd();
    else if (lastReply > previousReply.current) setHasNewMessages(true);
    previousReply.current = lastReply;
  }, [open, messages.data, lastReply, query, large, send.isPending, tool]);

  function sendCurrent() {
    if (sending.current || clear.isPending || (!draft.text.trim() && !draft.files.length)) return;
    const previous = submissions.current.get(scope);
    const sameRequest = previous && previous.text === draft.text && previous.lang === lang && previous.files === draft.files;
    const input = sameRequest ? previous : { ...draft, caseId: openCaseId, lang, key: crypto.randomUUID(), scope };
    submissions.current.set(scope, input);
    sending.current = true;
    saveDraft({ text: "", files: [] });
    setSearch(null);
    setTool(null);
    setFileErrors([]);
    jumpToEnd();
    send.mutate(input);
    inputRef.current?.focus();
  }

  if (!open) {
    return (
      <button ref={launcher} className="chat-launcher" aria-label={t("openAssistant")} title={t("openAssistant")}
        onClick={() => { jumpToEnd(); setOpen(true); }}>
        <Icon path={mdiMessageTextOutline} size={1.1} />
        {pending && <span className="chat-launcher-dot" />}
      </button>
    );
  }
  const history = rows.length > 0 || send.isPending;
  const suggestions = <ChatSuggestions lang={lang} focused={openCaseId !== null} onInsert={insertPrompt} />;
  const expandLabel = t(large ? "closeLarge" : "openLarge");
  const current = openCase.data;
  const lockActions = clear.isPending || decide.isPending || retry.isPending;
  return (
    <section ref={panelRef} tabIndex={-1} className={`chat-panel${large ? " chat-large" : ""}`}
      dir={lang === "ar" ? "rtl" : "ltr"} role="dialog" aria-label={t("assistant")}>
      <div className="conversation">
        <div className="conversation-top">
          <img src="/alpha-mark.svg" width="28" height="28" alt="" />
          <div className="chat-title"><h2>{t("assistant")}</h2>
            <small>{pending ? t("replying") : t("registerScope")}</small>
          </div>
          <div className="chat-panel-actions">
            <button className="icon-button" aria-label={t("searchChat")} title={t("searchChat")} aria-expanded={search !== null}
              onClick={() => { setSearch(search === null ? "" : null); setTool(null); }}>
              <Icon path={mdiMagnify} size={0.86} />
            </button>
            <button className="icon-button chat-expand" aria-label={expandLabel} title={expandLabel} onClick={() => setLarge(!large)}>
              <Icon path={large ? mdiArrowCollapse : mdiArrowExpand} size={0.82} />
            </button>
            <button className="icon-button chat-clear" aria-label={t("clearChat")} title={t("clearChat")}
              disabled={!rows.length || lockActions || send.isPending}
              onClick={() => window.confirm(t("clearChatWarning")) && clear.mutate()}>
              <Icon path={mdiDeleteOutline} size={0.84} />
            </button>
            <button className="icon-button" aria-label={t("close")} title={t("close")} onClick={close}>
              <Icon path={mdiClose} size={0.9} />
            </button>
          </div>
        </div>
        {openCaseId !== null && (
          <div className="chat-focus">
            <Icon path={mdiFileDocumentOutline} size={0.78} />
            <span>{t("askingAbout")}</span>
            <Link to={localizedPath(`/cases/${openCaseId}`, location.search, lang)} onClick={close}>
              <bdi dir="ltr">{current?.case_number || `#${openCaseId}`}</bdi>
              {current?.case_name ? ` · ${current.case_name}` : ""}
            </Link>
          </div>
        )}
        {search !== null && <div className="chat-search">
          <Icon path={mdiMagnify} size={0.85} />
          <input autoFocus type="search" value={search} aria-label={t("searchChat")} placeholder={t("searchChat")}
            onChange={(event) => { setSearch(event.target.value); jumpToEnd(); }} />
          <button className="icon-button" aria-label={t("searchClear")} onClick={() => setSearch(null)}>
            <Icon path={mdiClose} size={0.75} />
          </button>
        </div>}
        {messages.isError && <div className="chat-warning" role="alert">{t("error")}
          <button className="text-button" onClick={() => void messages.refetch()}>{t("retry")}</button>
        </div>}
        <div className="chat-scroll">
          <div className="transcript" role="log" aria-label={t("allChat")} aria-live={query ? "off" : "polite"}
            ref={transcriptRef} onScroll={(event) => {
              const element = event.currentTarget;
              nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 75;
              setAway(!nearBottom.current);
              if (nearBottom.current) setHasNewMessages(false);
            }}>
            {messages.isPending ? <Loading /> : !messages.isError && !history && !query ? (
              <div className="chat-welcome">
                <h3>{t(openCaseId === null ? "askGeneral" : "askCase")}</h3>
                <p>{t("assistantHint")}</p>
                {suggestions}
              </div>
            ) : query && !visible.length ? <p className="chat-no-results">{t("noMatchesChat")}</p> :
              visible.map((message) => (
                <MessageBubble key={message.id} message={message} onRetry={() => retry.mutate(message.id)}
                  onDecide={(confirm) => decide.mutate({ messageId: message.id, confirm })}
                  onQuote={insertPrompt} onNavigate={close} deciding={lockActions}
                  decideError={decide.isError && decide.variables?.messageId === message.id ? decide.error.message : ""} />
              ))}
            {send.isPending && !query && !rows.some((row) => row.request_id === send.variables.key) &&
              <div className="message-row message-mine">
                <div className="message-meta">{t("sendingChat")}</div>
                <div className="message-bubble" dir="auto">{send.variables.text || send.variables.files.map((f) => f.name).join(", ")}</div>
              </div>}
          </div>
          {away && !query && <button className="new-reply-button button button-secondary button-small"
            aria-label={t(hasNewMessages ? "newReply" : "showLatest")} onClick={jumpToEnd}>
            <Icon path={mdiArrowDown} size={0.8} />{hasNewMessages && t("newReply")}
          </button>}
        </div>
        {tool === "cases" && <ChatCasePicker key={scope} lang={lang} openCaseId={openCaseId}
          onInsert={insertPrompt} onClose={() => { setTool(null); inputRef.current?.focus(); }} />}
        {tool === "suggestions" && history && <div className="chat-prompt-tray">{suggestions}</div>}
        {fileErrors.length > 0 && <div className="chat-warning" role="alert">
          <button className="icon-button" aria-label={t("close")} onClick={() => setFileErrors([])}><Icon path={mdiClose} size={0.75} /></button>
          <strong>{t("fileErrorChat")}</strong>{fileErrors.map((error, i) => <p key={i}>{error}</p>)}
        </div>}
        {(send.isError || clear.isError || retry.isError) && <div className="chat-warning" role="alert">
          {(send.error ?? clear.error ?? retry.error)?.message}
          <button className="icon-button" aria-label={t("close")} onClick={() => {
            if (send.isError) send.reset();
            if (clear.isError) clear.reset();
            if (retry.isError) retry.reset();
          }}><Icon path={mdiClose} size={0.75} /></button>
        </div>}
        <ChatInput lang={lang} draft={draft} inputRef={inputRef} onChange={saveDraft}
          hasHistory={history} tool={tool} onTool={(next) => { setTool(next); setSearch(null); }}
          sending={send.isPending} disabled={clear.isPending} onSend={sendCurrent} />
      </div>
    </section>
  );
}

type MessageBubbleProps = {
  message: ChatMessage;
  onQuote: AskAssistant;
  onNavigate: () => void;
  onRetry: () => void;
  onDecide: (confirm: boolean) => void;
  deciding: boolean;
  decideError: string;
};

function MessageBubble({ message, onRetry, onDecide, deciding, decideError, onQuote, onNavigate }: MessageBubbleProps) {
  const { lang, t } = useLocale();
  const location = useLocation();
  const [copy, setCopy] = useState<"done" | "failed" | null>(null);
  useEffect(() => {
    if (!copy) return;
    const timer = window.setTimeout(() => setCopy(null), 2400);
    return () => window.clearTimeout(timer);
  }, [copy]);
  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopy("done");
    } catch { setCopy("failed"); }
  };
  const auth = useAuth();
  const mine = message.role === "user";
  const investigatorName = message.author_name || auth?.user.display_name || auth?.user.name || t("investigator");
  return (
    <article className={`message-row ${mine ? "message-mine" : "message-theirs"}`}>
      <div className="message-meta">
        <span>{mine ? investigatorName : "Alpha"}</span>
        {message.focus_case_id && <Link dir="ltr" onClick={onNavigate}
          to={localizedPath(`/cases/${message.focus_case_id}`, location.search, lang)}
          aria-label={t("relatedCase") + " #" + message.focus_case_id}>#{message.focus_case_id}</Link>}
        {message.status === "failed" && <span>{t("chatFailed")}</span>}
      </div>
      {(message.status !== "ok" || message.content || !message.action) && <div className="message-bubble">
        {message.status === "pending" ? <span className="typing" aria-label={t("replying")} role="status"><i /><i /><i /></span> :
          <span dir="auto">{message.content}</span>}
        {message.status === "failed" && <div className="message-error">{message.error}</div>}
      </div>}
      {message.status === "ok" && message.action && (
        <ActionCard action={message.action} onDecide={onDecide} deciding={deciding} error={decideError} onNavigate={onNavigate} />
      )}
      {message.attachments?.map((file) => <AttachmentRow key={file.id} file={file} />)}
      {message.status === "failed" && <button className="text-button" disabled={deciding} onClick={onRetry}>{t("retry")}</button>}
      {!mine && message.status === "ok" && message.content && <div className="reply-tools">
        <button onClick={copyMessage}><Icon path={copy === "done" ? mdiCheck : mdiContentCopy} size={0.7} />
          {t(copy === "done" ? "replyCopied" : "copyReply")}</button>
        <button onClick={() => onQuote("“" + message.content + "”\n")}><Icon path={mdiFormatQuoteClose} size={0.78} />{t("quoteReply")}</button>
        {copy === "failed" && <span role="alert">{t("copyFailed")}</span>}
      </div>}
    </article>
  );
}

const ACTION_TITLES = {
  create_case: "actionCreate", update_case: "actionUpdate", analyze_case: "actionAnalyze", unknown: "actionUnknown",
} as const;
const ACTION_STATUSES = {
  pending: "actionPending", applying: "actionApplying", confirmed: "actionConfirmed",
  cancelled: "actionCancelled", failed: "actionFailed", invalid: "actionInvalid",
} as const;
const FIELD_LABELS = {
  case_name: "caseName", case_number: "caseNumber", case_type: "type", location: "location",
  date: "date", case_text: "caseText", severity: "severity",
} as const;

/** A change to the register that a reply proposes; nothing is saved until it is confirmed. */
function ActionCard({ action, onDecide, deciding, error, onNavigate }: {
  onNavigate: () => void;
  action: ChatAction;
  onDecide: (confirm: boolean) => void;
  deciding: boolean;
  error: string;
}) {
  const { lang, t } = useLocale();
  const location = useLocation();
  const shown = (field: string, value: string | null) => {
    if (value === null || value === "") return <span className="muted">{t("actionEmptyValue")}</span>;
    if (field === "case_type") return caseTypeLabel(value, lang);
    if (field === "severity" && (value === "high" || value === "medium" || value === "low")) return t(value);
    return value;
  };
  const title = t(ACTION_TITLES[action.type] ?? "actionUnknown");
  const target = action.case_number || (action.case_id ? `#${action.case_id}` : "");
  return (
    <div className={`action-card action-${action.status}`} role="group" aria-label={title}>
      <div className="action-card-head">
        <strong>{title}{action.type !== "create_case" && target && <> <span className="ltr">{target}</span></>}</strong>
        <span className="action-state">{t(ACTION_STATUSES[action.status] ?? "actionInvalid")}</span>
      </div>
      {action.changes.length > 0 && (
        <dl className="action-changes">
          {action.changes.map((change) => (
            <div key={change.field}>
              <dt>{t(FIELD_LABELS[change.field])}</dt>
              <dd>
                {action.type === "update_case" && <><del>{shown(change.field, change.before)}</del><span aria-hidden="true"> → </span></>}
                <ins>{shown(change.field, change.after)}</ins>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {action.append_text && <div className="action-append"><small className="muted">{t("actionAppend")}</small><p>{action.append_text}</p></div>}
      {action.type === "analyze_case" && action.status === "pending" && <p className="muted action-note">{t("actionAnalyzeHint")}</p>}
      {action.error && <div className="message-error">{action.error}</div>}
      {error && <div className="message-error">{error}</div>}
      {action.status === "pending" && (
        <div className="action-buttons">
          <button className="button button-primary button-small" disabled={deciding} onClick={() => onDecide(true)}>{t("confirmAction")}</button>
          <button className="button button-secondary button-small" disabled={deciding} onClick={() => onDecide(false)}>{t("cancelAction")}</button>
        </div>
      )}
      {action.status === "confirmed" && action.case_id && (
        <Link className="text-button" onClick={onNavigate} to={localizedPath(`/cases/${action.case_id}`, location.search, lang)}>
          {t("showCase")} <span className="ltr">{action.case_number}</span>
        </Link>
      )}
    </div>
  );
}

function CaseEditor() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const { lang, t } = useLocale();
  const navigate = useNavigate();
  const client = useQueryClient();
  const location = useLocation();
  const [params] = useSearchParams();
  const step = Number(params.get("step") ?? (isEdit ? 2 : 1));
  const [caseText, setCaseText] = useState("");
  const [editingOriginal, setEditingOriginal] = useState(() => params.get("editOriginal") === "1");
  const [flowError, setFlowError] = useState("");
  const [suggestionPending, setSuggestionPending] = useState(false);
  const [suggestionFailed, setSuggestionFailed] = useState(false);
  const [fields, setFields] = useState({
    case_name: "", case_number: "", case_type: "عام", location: "", date: "",
  });
  const [newAttachmentsUploaded, setNewAttachmentsUploaded] = useState(false);
  const [point, setPoint] = useState<GeoPoint | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [locationNotice, setLocationNotice] = useState("");
  const savedValues = useRef<{ caseText: string; fields: typeof fields; point: GeoPoint | null } | null>(null);
  const locationValue = useRef("");
  const hydratedCaseId = useRef<string | null>(null);
  const skipBlock = useRef(false);
  const createInProgress = useRef(false);
  const saveInProgress = useRef(false);
  const [saving, setSaving] = useState(false);
  const sourceText = useRef(caseText);
  sourceText.current = caseText;
  const suggestionAbort = useRef<AbortController | null>(null);
  const suggestedCaseId = useRef<string | null>(null);
  const suggestionCancelled = useRef(false);
  useEffect(() => () => {
    suggestionCancelled.current = true;
    suggestionAbort.current?.abort();
    suggestedCaseId.current = null;
  }, []);
  const caseQuery = useQuery({
    queryKey: ["case", id, lang],
    queryFn: () => api.case(id!, lang),
    enabled: isEdit,
  });
  const attachments = useQuery({
    queryKey: ["attachments", id, lang],
    queryFn: () => api.attachments(id!, lang),
    enabled: isEdit,
  });
  useEffect(() => {
    const item = caseQuery.data;
    if (item && hydratedCaseId.current !== id) {
      savedValues.current = {
        caseText: item.case_text,
        point: item.latitude == null || item.longitude == null
          ? null : { latitude: item.latitude, longitude: item.longitude },
        fields: {
          case_name: item.case_name ?? "", case_number: item.case_number ?? "", case_type: item.case_type || "عام",
          location: item.location ?? "", date: item.date ?? "",
        },
      };
      setCaseText(item.case_text);
      sourceText.current = item.case_text;
      setFields(savedValues.current.fields);
      locationValue.current = savedValues.current.fields.location;
      setPoint(savedValues.current.point);
      hydratedCaseId.current = id ?? null;
    }
  }, [caseQuery.data, id]);
  const create = useMutation({ mutationFn: () => api.createCase(caseText, lang) });
  const patch = useMutation({
    mutationFn: (payload: Partial<CaseDetail>) => api.patchCase(Number(id), payload, lang),
  });
  const upload = useMutation({
    mutationFn: (files: File[]) => api.upload(Number(id), files, lang, { reanalyze: false }),
    onSuccess: async (result) => {
      if (result.uploaded > 0) setNewAttachmentsUploaded(true);
      await client.invalidateQueries({ queryKey: ["attachments", id] });
      await client.invalidateQueries({ queryKey: ["cases"] });
    },
  });
  const geocode = useMutation({
    mutationFn: (query: string) => api.geocode(query, lang),
    onSuccess: (result, query) => {
      if (fields.location.trim() !== query) return;
      setPoint(result);
      setLocationNotice(result ? "" : t("locationNotFound"));
    },
  });
  const isDirty = (savedValues.current
    ? caseText !== savedValues.current.caseText || JSON.stringify(fields) !== JSON.stringify(savedValues.current.fields) ||
      JSON.stringify(point) !== JSON.stringify(savedValues.current.point)
    : !isEdit && step === 1 && Boolean(caseText.trim())) || upload.isPending || newAttachmentsUploaded;
  const blocker = useBlocker(() => isDirty && !skipBlock.current);

  useEffect(() => {
    if (!isDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [isDirty]);

  const samples = useQuery({
    queryKey: ["samples", lang],
    queryFn: async () => {
      const response = await fetch(`/api/samples?lang=${lang}`);
      if (!response.ok) throw new Error("Could not load samples");
      return response.json() as Promise<{ text: string; name: string }[]>;
    },
    enabled: !isEdit,
  });

  const updateField = (key: keyof typeof fields, value: string) => {
    setFields((current) => ({ ...current, [key]: value }));
    if (key === "location") {
      locationValue.current = value;
      setPoint(null);
      setLocationNotice("");
    }
  };
  useEffect(() => {
    const item = caseQuery.data;
    if (!isEdit || params.get("flow") !== "new" || step !== 2 || !item || suggestedCaseId.current === id) return;
    suggestedCaseId.current = id ?? null;
    suggestionAbort.current?.abort();
    const controller = new AbortController();
    suggestionAbort.current = controller;
    const originalText = item.case_text;
    const isCurrent = () => !controller.signal.aborted && !suggestionCancelled.current && sourceText.current === originalText;
    suggestionCancelled.current = false;
    setSuggestionPending(true);
    setSuggestionFailed(false);
    const initialFields = {
      case_name: item.case_name ?? "",
      case_type: item.case_type || "عام",
      location: item.location ?? "",
      date: item.date ?? "",
    };
    const initialPoint = item.latitude == null || item.longitude == null
      ? null : { latitude: item.latitude, longitude: item.longitude };
    void api.suggest(Number(id), lang, controller.signal).then((suggestion) => {
      if (!isCurrent()) return;
      setFields((current) => ({
        ...current,
        case_name: current.case_name === initialFields.case_name
          ? suggestion.case_name ?? current.case_name : current.case_name,
        case_type: current.case_type === initialFields.case_type
          ? suggestion.case_type ?? current.case_type : current.case_type,
        location: current.location === initialFields.location
          ? suggestion.location ?? current.location : current.location,
        date: current.date === initialFields.date
          ? suggestion.date ?? current.date : current.date,
      }));
      const { latitude, longitude } = suggestion;
      if (latitude != null && longitude != null) {
        setPoint((current) => current?.latitude === initialPoint?.latitude &&
          current?.longitude === initialPoint?.longitude
          ? { latitude, longitude } : current);
      }
      const suggestedLocation = suggestion.location;
      const canApplyLocation = locationValue.current === initialFields.location;
      if (suggestedLocation && canApplyLocation) {
        locationValue.current = suggestedLocation;
        void api.geocode(suggestedLocation, lang).then((point) => {
          if (!isCurrent() || locationValue.current !== suggestedLocation) return;
          if (point) {
            setPoint((current) => current?.latitude === initialPoint?.latitude &&
              current?.longitude === initialPoint?.longitude ? point : current);
          }
        }).catch(() => {
          if (isCurrent() && locationValue.current === suggestedLocation) {
            setLocationNotice(t("locationNotFound"));
          }
        });
      }
    }).catch(() => {
      if (isCurrent()) setSuggestionFailed(true);
    }).finally(() => {
      if (suggestionAbort.current === controller) setSuggestionPending(false);
    });
  }, [caseQuery.data, id, isEdit, lang, params, step]);
  const nextStep = async () => {
    if (createInProgress.current) return;
    createInProgress.current = true;
    setFlowError("");
    try {
      const created = await create.mutateAsync();
      const stepPath = `/cases/${created.id}/edit?step=2&flow=new`;
      skipBlock.current = true;
      navigate(localizedPath(stepPath, location.search, lang));
    } catch (error) {
      setFlowError(error instanceof Error ? error.message : t("unknownError"));
    } finally {
      createInProgress.current = false;
    }
  };
  const save = async (analyze: boolean) => {
    if (saveInProgress.current) return;
    saveInProgress.current = true;
    setSaving(true);
    suggestionCancelled.current = true;
    suggestionAbort.current?.abort();
    setSuggestionPending(false);
    setFlowError("");
    const analyzeUpdatedCase = analyze || newAttachmentsUploaded;
    try {
      const { case: updatedCase } = await patch.mutateAsync({
        ...fields,
        case_text: caseText,
        latitude: point?.latitude ?? null,
        longitude: point?.longitude ?? null,
      });
      if (analyzeUpdatedCase) await api.analyze(Number(id), lang);
      client.setQueryData<CaseDetail>(["case", id, lang], {
        ...updatedCase,
        status: analyzeUpdatedCase ? "analyzing" : updatedCase.status,
      });
      setNewAttachmentsUploaded(false);
      savedValues.current = { caseText, fields: { ...fields }, point };
      skipBlock.current = true;
      void client.invalidateQueries({ queryKey: ["case", id] });
      void client.invalidateQueries({ queryKey: ["cases"] });
      navigate(localizedPath(`/cases/${id}`, location.search, lang));
    } catch (error) {
      setFlowError(error instanceof Error ? error.message : t("unknownError"));
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  };

  if (isEdit && caseQuery.isPending) return <Loading />;
  if (isEdit && caseQuery.isError) return <ErrorPanel message={t("error")} />;
  return (
    <div className={`editor-layout ${isEdit && params.get("flow") !== "new" ? "editor-layout-review" : ""}`}>
      <aside className="editor-results" dir={lang === "ar" ? "rtl" : "ltr"}>
        <Link className="back-link" to={localizedPath(isEdit ? `/cases/${id}` : "/cases", location.search, lang)}>
          <Icon path={lang === "ar" ? mdiArrowRight : mdiArrowLeft} size={0.8} />{isEdit ? t("backResults") : t("allCases")}
        </Link>
        {step === 2 ? (
          <div className="editor-original">
            <div className="editor-original-heading"><h2>{t("originalReport")}</h2>
              <button className="text-button" type="button" onClick={() => setEditingOriginal((value) => !value)}>
              {editingOriginal ? t("done") : t("edit")}
              </button>
            </div>
            {editingOriginal ? <textarea aria-label={t("originalReport")} value={caseText}
              onChange={(event) => setCaseText(event.target.value)} /> :
              <p>{caseText || t("noReport")}</p>}
          </div>
        ) : (
          <div className="editor-note"><span className="eyebrow">ALPHA / WORKSPACE</span><h2>{isEdit ? t("edit") : t("newCase")}</h2>
            <p>{t("aboutDescription")}</p></div>
        )}
      </aside>
      <section className="editor-main" dir={lang === "ar" ? "rtl" : "ltr"}>
        <PageHeading eyebrow={`STEP 0${step} / 02`} title={step === 1 ? t("stepOne") :
          isEdit && params.get("flow") !== "new" ? t("reviewBeforeSave") : t("stepTwo")} />
        {(params.get("suggest_failed") === "1" || suggestionFailed) &&
          <div className="notice notice-info">{t("suggestionFailed")}</div>}
        {suggestionPending && <div className="notice notice-info"><span className="spinner" />{t("suggestingDetails")}</div>}
        <div className="stepper"><span className={step === 1 ? "active" : "complete"}>01 <small>{t("stepOne")}</small></span>
          <i /><span className={step === 2 ? "active" : ""}>02 <small>{t("stepTwo")}</small></span></div>
        {step === 1 && !isEdit ? (
          <section className="editor-card">
            <label className="field-label" htmlFor="case-text">{t("caseText")}</label>
            <textarea id="case-text" className="large-textarea" value={caseText} onChange={(event) => setCaseText(event.target.value)}
              placeholder={t("stepOne")} minLength={20} rows={10} />
            <div className="field-hint"><span>{caseText.length} / 20</span>
              <label className="select-sample">{t("useSample")}<Icon path={mdiChevronDown} size={0.8} />
                <select value="" onChange={(event) => {
                  const sample = samples.data?.[Number(event.target.value)];
                  if (sample && (!caseText.trim() || window.confirm(t("useSample")))) setCaseText(sample.text);
                }}>
                  <option value="">—</option>{samples.data?.map((sample, index) => <option value={index} key={sample.name}>{sample.name}</option>)}
                </select>
              </label>
            </div>
            <div className="editor-footer"><span className="muted">20 {lang === "ar" ? "حرفاً كحد أدنى" : "characters minimum"}</span>
              <button className="button button-primary" onClick={() => void nextStep()} disabled={caseText.trim().length < 20 || create.isPending}>
                {t("nextStep")}<Icon path={lang === "ar" ? mdiChevronLeft : mdiChevronRight} size={0.8} />
              </button>
            </div>
            {flowError && <p className="form-error">{flowError}</p>}
          </section>
        ) : (
          <section className="editor-card">
            <div className="form-grid">
              <Field label={t("caseName")} value={fields.case_name} onChange={(value) => updateField("case_name", value)} />
              <Field label={t("caseNumber")} value={fields.case_number} onChange={(value) => updateField("case_number", value)} />
              <label className="field"><span>{t("type")}</span><select value={fields.case_type} onChange={(event) => updateField("case_type", event.target.value)}>
                {CASE_TYPES.map((value) => <option value={value} key={value}>{caseTypeLabel(value, lang)}</option>)}
              </select></label>
              <Field label={t("date")} type="date" lang={lang} value={fields.date}
                onChange={(value) => updateField("date", value)} />
              <Field label={t("location")} value={fields.location} onChange={(value) => updateField("location", value)} />
            </div>
            <div className="location-tools">
              <button className="button button-secondary button-small" onClick={() => geocode.mutate(fields.location.trim())}
                disabled={!fields.location.trim() || geocode.isPending}>
                {geocode.isPending ? t("loading") : t("findLocation")}
              </button>
              <button className="button button-ghost button-small" onClick={() => setMapOpen(true)}>{t("chooseOnMap")}</button>
              {point && <span className="muted ltr">{point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</span>}
            </div>
            {(locationNotice || geocode.isError) && <div className="notice notice-danger">
              {locationNotice || `${t("geocodeError")} ${geocode.error?.message ?? ""}`}
            </div>}
            <div className="editor-location-preview">
              {point ? (
                <Suspense fallback={<Loading />}>
                  <MapCanvas cases={[{
                    id: Number(id), case_name: fields.case_name, case_number: fields.case_number,
                    case_type: fields.case_type, status: "draft", severity: null, location: fields.location,
                    latitude: point.latitude, longitude: point.longitude, date: fields.date, timestamp: "",
                  }]} search={location.search} lang={lang} untitled={t("untitled")} />
                </Suspense>
              ) : (
                <button className="button button-ghost" type="button" onClick={() => setMapOpen(true)}>
                  <Icon path={mdiMapMarkerOutline} size={0.85} />{t("chooseOnMap")}
                </button>
              )}
            </div>
            {isEdit && <>
              <label className="upload-zone">{t("upload")}<input type="file" multiple disabled={upload.isPending}
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  if (files.length) upload.mutate(files);
                  event.target.value = "";
                }} /></label>
              {upload.isPending && <div className="notice notice-info">{t("loading")}</div>}
              {upload.data?.uploaded ? <div className="notice notice-info">{t("uploadComplete")}: {upload.data.uploaded}</div> : null}
              {upload.data?.errors.map((error) => <div className="notice notice-danger" key={error.name}>{error.name}: {error.error}</div>)}
              {upload.isError && <div className="notice notice-danger">{upload.error.message}</div>}
              {attachments.isPending ? <Loading /> : attachments.isError ?
                <div className="notice notice-danger">{t("attachmentsLoadError")}</div> :
                (attachments.data?.length ? <div className="attachment-list">{attachments.data.map((file) =>
                  <AttachmentRow key={file.id} file={file} />)}</div> : <p className="muted">{t("noAttachments")}</p>)}
            </>}
            <div className="editor-footer editor-footer-wrap">
              <button className="button button-secondary" onClick={() => void save(false)} disabled={saving || patch.isPending || geocode.isPending || upload.isPending}>{isEdit ? t("save") : t("saveDraft")}</button>
              <button className="button button-primary" onClick={() => void save(true)} disabled={saving || patch.isPending || geocode.isPending || upload.isPending}>{t("saveAnalyze")}</button>
            </div>
            {flowError && <p className="form-error">{flowError}</p>}
          </section>
        )}
      </section>
      {mapOpen && <div className="dialog-backdrop">
        <section className="map-dialog" role="dialog" aria-modal="true" aria-labelledby="map-picker-title">
          <div className="map-dialog-heading"><div><h2 id="map-picker-title">{t("chooseOnMap")}</h2><p>{t("mapPickHint")}</p></div>
            <button className="icon-button" aria-label={t("close")} onClick={() => setMapOpen(false)}><Icon path={mdiClose} size={0.9} /></button>
          </div>
          <Suspense fallback={<Loading />}><LocationPicker point={point} onChange={(nextPoint) => {
            setPoint(nextPoint);
            setLocationNotice("");
          }} /></Suspense>
          <div className="map-dialog-footer">
            {point && <span className="muted ltr">{point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</span>}
            <button className="button button-primary" onClick={() => setMapOpen(false)}>{t("save")}</button>
          </div>
        </section>
      </div>}
      {blocker.state === "blocked" && <div className="dialog-backdrop">
        <section className="confirm-dialog" role="alertdialog" aria-modal="true"
          aria-labelledby="unsaved-title" aria-describedby="unsaved-description">
          <h2 id="unsaved-title">{t("unsavedChanges")}</h2>
          <p id="unsaved-description">{t("leaveWithoutSaving")}</p>
          <div className="confirm-actions">
            <button className="button button-secondary" onClick={() => blocker.reset()}>{t("stay")}</button>
            <button className="button button-danger" onClick={() => blocker.proceed()}>{t("leave")}</button>
          </div>
        </section>
      </div>}
    </div>
  );
}

function Field({ label, value, onChange, type = "text", lang }: {
  label: string; value: string; onChange: (value: string) => void; type?: string; lang?: string;
}) {
  return <label className="field"><span>{label}</span><input type={type} lang={lang} value={value}
    onChange={(event) => onChange(event.target.value)} /></label>;
}

function MapPage() {
  const { lang, t } = useLocale();
  const location = useLocation();
  const results = useCaseResults();
  return (
    <section className="register-page">
      <PageHeading eyebrow="ALPHA / MAP" title={t("map")} detail={t("allCases")} />
      {results.isPending ? <Loading /> : results.isError ? <ErrorPanel message={t("error")} /> :
        <Suspense fallback={<Loading />}><MapCanvas cases={results.data?.cases ?? []} search={location.search}
          lang={lang} untitled={t("untitled")} /></Suspense>}
    </section>
  );
}

function CaseChartPage() {
  const { lang, t } = useLocale();
  const results = useCaseResults();
  const stats = results.data?.stats as CaseStats | undefined;
  return (
    <section className="register-page chart-page">
      <PageHeading eyebrow="ALPHA / CHART" title={t("chart")} detail={t("allCases")} />
      {results.isPending ? <Loading /> : results.isError ? <ErrorPanel message={t("error")} /> : (
        <CaseTypeSeverityChart title={t("typeSeveritySummary")} rows={typeSeverityRows(stats, lang)} />
      )}
    </section>
  );
}

function AboutPage() {
  const { lang, t } = useLocale();
  const location = useLocation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const aboutName = t("aboutName");
  const [firstName, ...restName] = aboutName.split(" ");
  const startVideo = () => {
    const video = videoRef.current;
    if (!video) return;
    void video.play().then(
      () => setPlaybackBlocked(false),
      () => setPlaybackBlocked(true),
    );
  };
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let active = true;
    void video.play().then(
      () => { if (active) setPlaybackBlocked(false); },
      () => { if (active) setPlaybackBlocked(true); },
    );
    return () => {
      active = false;
      video.pause();
    };
  }, []);
  const features = [
    { title: t("featCases"), detail: t("featCasesDetail"), icon: "cases" },
    { title: t("featAI"), detail: t("featAIDetail"), icon: "ai" },
    { title: t("featFast"), detail: t("featFastDetail"), icon: "fast" },
    { title: t("featPrivate"), detail: t("featPrivateDetail"), icon: "private" },
  ];
  return (
    <section className="about-page" dir={lang === "ar" ? "rtl" : "ltr"}>
      <div className="about-media">
        <video ref={videoRef} autoPlay muted playsInline preload="auto">
        <source src="/api/assets/about-video-user.mp4" type="video/mp4" />
        </video>
        <div className="about-scrim" aria-hidden="true" />
        {playbackBlocked && <button className="about-play-button" onClick={startVideo}>{t("playVideo")}</button>}
        <nav className="about-social" aria-label={t("contact")}>
          <a href="https://wa.me/97056939064" target="_blank" rel="noreferrer" aria-label="WhatsApp" title="WhatsApp">
            <Icon path={mdiWhatsapp} size={1} />
          </a>
          <a href="https://github.com/3bdallah2004" target="_blank" rel="noreferrer" aria-label="GitHub" title="GitHub">
            <Icon path={mdiGithub} size={1} />
          </a>
          <a href="mailto:pcabdallah501@gmail.com" aria-label="Email" title="Email">
            <Icon path={mdiEmail} size={1} />
          </a>
        </nav>
        <div className="about-copy">
          <h1 className="about-name">
            <span>{firstName}</span>{" "}<span className="about-name-accent">{restName.join(" ")}</span>
          </h1>
          <p>{t("aboutDescription")}</p>
          <Link className="about-cta" to={localizedPath("/cases", location.search, lang)}>
            {lang === "ar" && <Icon path={mdiChevronRight} size={0.95} />}
            {t("discoverMore")}
            {lang === "en" && <Icon path={mdiChevronRight} size={0.95} />}
          </Link>
        </div>
        <ul className="about-features" aria-label={t("aboutFeatures")}>
          {features.map(({ title, detail, icon }) => (
            <li className="about-feature" key={title}>
              <span className={`about-feature-icon about-feature-icon-${icon}`} aria-hidden="true">
                {icon === "cases" && <svg viewBox="0 0 24 24"><path d="M3 8h18v12H3zM8 8V5h8v3M3 12h18M10 12v2h4v-2" /></svg>}
                {icon === "ai" && <svg viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" /></svg>}
                {icon === "fast" && <svg viewBox="0 0 24 24"><path d="m13 2-9 12h7l-1 8 10-13h-7z" /></svg>}
                {icon === "private" && <svg viewBox="0 0 24 24"><path d="m12 3 8 3v6c0 5-3.4 8.3-8 9.5C7.4 20.3 4 17 4 12V6z" /></svg>}
              </span>
              <h2>{title}</h2>
              <p>{detail}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Loading() {
  const { t } = useLocale();
  return <div className="loading"><span className="spinner" />{t("loading")}</div>;
}

function ErrorPanel({ message }: { message: string }) {
  return <div className="error-panel"><Icon path={mdiAlertCircleOutline} size={1} /><span>{message}</span></div>;
}

function EmptyState({ title }: { title: string }) {
  return <div className="empty-state"><span className="empty-icon"><Icon path={mdiFileDocumentOutline} size={1.3} /></span><p>{title}</p></div>;
}

export default App;
