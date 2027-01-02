export type CaseStatus = "draft" | "analyzing" | "analyzed" | "failed";
export type Severity = "high" | "medium" | "low" | null;
export type GeoPoint = { latitude: number; longitude: number };
export type Attachment = {
  id: number;
  file_name: string;
  mime_type: string;
  size: number;
  kind: string;
  description?: string | null;
  transcript?: string | null;
  read_status?: "read" | "will_read" | "unread";
};
export type CaseSummary = {
  id: number;
  case_name: string | null;
  case_number: string | null;
  case_type: string;
  status: CaseStatus;
  severity: Severity;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  date: string | null;
  timestamp: string;
  attachment_count?: number;
  attachment_bytes?: number;
};
export type CaseDetail = CaseSummary & {
  case_text: string;
  report: Record<string, unknown> | null;
  report_raw: string;
  versions: { id: number; timestamp: string; report_text: string }[];
  attachments: Attachment[];
};
export type ChatActionField =
  "case_name" | "case_number" | "case_type" | "location" | "date" | "case_text" | "severity";
export type ChatAction = {
  type: "create_case" | "update_case" | "analyze_case" | "unknown";
  status: "pending" | "applying" | "confirmed" | "cancelled" | "failed" | "invalid";
  case_id?: number | null;
  case_number?: string;
  case_name?: string;
  changes: { field: ChatActionField; before: string | null; after: string | null }[];
  append_text?: string | null;
  error?: string | null;
};
export type ChatMessage = {
  id: number;
  case_id: number;
  focus_case_id?: number | null;
  request_id?: string | null;
  role: "user" | "assistant";
  author_name?: string | null;
  content: string;
  status: "ok" | "pending" | "failed";
  error: string | null;
  reply_to: number | null;
  attachments: Attachment[];
  action?: ChatAction | null;
};
export type CaseListResponse = { cases: CaseSummary[]; stats: Record<string, unknown>; count: number };
export type APIError = { error?: { code?: string; message?: string } };
export type AuthUser = {
  id: number;
  provider: "facebook" | "google" | "password";
  name: string | null;
  display_name: string | null;
  email: string | null;
  picture: string | null;
  role: "user" | "admin";
};

export type AuthProviders = { google: boolean; facebook: boolean; signup?: boolean };
export type PasswordIssued = { user: AuthUser; recovery_code: string };

const postJson = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

async function request<T>(path: string, language: string, init?: RequestInit): Promise<T> {
  const separator = path.includes("?") ? "&" : "?";
  const response = await fetch(`${path}${separator}lang=${language}`, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as APIError;
    throw new Error(body.error?.message ?? `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function normalizeCaseDetail(detail: CaseDetail): CaseDetail {
  return {
    ...detail,
    case_text: typeof detail.case_text === "string" ? detail.case_text : "",
    versions: Array.isArray(detail.versions) ? detail.versions : [],
    attachments: Array.isArray(detail.attachments) ? detail.attachments : [],
  };
}

export const api = {
  authProviders: async () => {
    const response = await fetch("/api/auth/providers");
    if (!response.ok) throw new Error("Unable to load sign-in options.");
    return await response.json() as AuthProviders;
  },
  authMe: async (language: string) => {
    const response = await fetch(`/api/auth/me?lang=${language}`);
    if (response.status === 401) return null;
    if (!response.ok) throw new Error("Unable to verify login.");
    return await response.json() as AuthUser;
  },
  passwordLogin: (username: string, password: string, language: string) =>
    request<AuthUser>("/api/auth/password/login", language, postJson({ username, password })),
  passwordSignup: (username: string, password: string, language: string) =>
    request<PasswordIssued>("/api/auth/password/signup", language, postJson({ username, password })),
  passwordRecover: (username: string, recovery_code: string, new_password: string, language: string) =>
    request<PasswordIssued>("/api/auth/password/recover", language, postJson({ username, recovery_code, new_password })),
  passwordChange: (current_password: string, new_password: string, language: string) =>
    request<PasswordIssued>("/api/auth/password/change", language, postJson({ current_password, new_password })),
  updateAuthProfile: (displayName: string, language: string) =>
    request<AuthUser>("/api/auth/me", language, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ display_name: displayName }),
    }),
  logout: async () => {
    const response = await fetch("/api/auth/logout", { method: "POST" });
    if (!response.ok) throw new Error("Unable to sign out.");
  },
  cases: (query: URLSearchParams, language: string) =>
    request<CaseListResponse>(`/api/cases?${query.toString()}`, language),
  case: async (id: string | number, language: string) =>
    normalizeCaseDetail(await request<CaseDetail>(`/api/cases/${id}`, language)),
  messages: (language: string) =>
    request<ChatMessage[]>("/api/chat/messages", language),
  attachments: (id: string | number, language: string) =>
    request<Attachment[]>(`/api/cases/${id}/attachments`, language),
  createCase: async (case_text: string, language: string) =>
    normalizeCaseDetail(await request<CaseDetail>("/api/cases", language, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ case_text }),
    })),
  patchCase: async (id: number, patch: Partial<CaseDetail>, language: string) => {
    const result = await request<{ case: CaseDetail; duplicate_case_number: boolean }>(`/api/cases/${id}`, language, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    return { ...result, case: normalizeCaseDetail(result.case) };
  },
  suggest: (id: number, language: string, signal?: AbortSignal) =>
    request<Partial<CaseDetail>>(`/api/cases/${id}/suggest`, language, { method: "POST", signal }),
  analyze: (id: number, language: string) =>
    request<{ status: string }>(`/api/cases/${id}/analyze`, language, { method: "POST" }),
  removeCase: (id: number, language: string) =>
    request<void>(`/api/cases/${id}`, language, { method: "DELETE" }),
  sendMessage: (form: FormData, language: string) =>
    request<{ message_id: number; reply_id: number; files_saved?: number; file_errors?: string[] }>("/api/chat/messages", language, {
      method: "POST",
      body: form,
    }),
  confirmAction: (id: number, language: string) =>
    request<ChatAction>(`/api/messages/${id}/action/confirm`, language, { method: "POST" }),
  cancelAction: (id: number, language: string) =>
    request<ChatAction>(`/api/messages/${id}/action/cancel`, language, { method: "POST" }),
  clearMessages: (language: string) =>
    request<void>("/api/chat/messages", language, { method: "DELETE" }),
  retry: (id: number, language: string) =>
    request<{ status: string }>(`/api/messages/${id}/retry`, language, { method: "POST" }),
  upload: (id: number, files: FileList | File[], language: string,
    options: { reanalyze?: boolean } = {}) => {
    const form = new FormData();
    Array.from(files).forEach((file) => form.append("files", file));
    const query = options.reanalyze === false ? "?reanalyze=false" : "";
    return request<{ uploaded: number; errors: { name: string; error: string }[] }>(
      `/api/cases/${id}/attachments${query}`,
      language,
      { method: "POST", body: form },
    );
  },
  previewRead: (id: number, language: string) =>
    request<{ text: string; errors: string[] }>(
      `/api/cases/${id}/attachments/read-preview`,
      language,
      { method: "POST" },
    ),
  geocode: (query: string, language: string) =>
    request<GeoPoint | null>(`/api/geocode?q=${encodeURIComponent(query)}`, language),
};
