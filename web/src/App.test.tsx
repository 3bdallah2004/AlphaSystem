import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

const cases = {
  cases: [{
    id: 17,
    case_name: "Sample case",
    case_number: "ALP-2026-017",
    case_type: "سرقة",
    status: "analyzed",
    severity: "medium",
    location: "Central district",
    latitude: null,
    longitude: null,
    date: null,
    timestamp: "2026-10-26 10:00:00",
    attachment_count: 0,
    attachment_bytes: 0,
  }],
  stats: {
    total: 1,
    by_status: { analyzed: 1 },
    by_type: [["سرقة", 1]],
    by_severity: [["medium", 1]],
    by_type_severity: [["سرقة", "medium", 1]],
  },
  count: 1,
};

const caseDetail = {
  ...cases.cases[0],
  case_text: "A sample incident report.",
  report: { "Incident summary": "A sample analyzed report." },
  report_raw: "",
  versions: [],
  attachments: [],
};

function renderApp(initialEntry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [initialEntry] });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("application shell", () => {
  it("discards suggestions for an edited source without requesting extraction per keystroke", async () => {
    let finish!: (response: Response) => void;
    let calls = 0;
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/suggest")) {
        calls++;
        return new Promise<Response>((resolve) => { finish = resolve; });
      }
      if (url.startsWith("/api/cases/17?")) return new Response(JSON.stringify(caseDetail));
      if (url.startsWith("/api/health")) return new Response(JSON.stringify({ level: "success", message: "ready" }));
      return new Response(JSON.stringify([]));
    });
    renderApp("/cases/17/edit?step=2&flow=new&editOriginal=1&lang=en");
    const source = await screen.findByRole("textbox", { name: "Original report" });
    await waitFor(() => expect(calls).toBe(1));
    fireEvent.change(source, { target: { value: "A new complaint with different facts." } });
    fireEvent.change(source, { target: { value: "The latest complaint with different facts." } });
    finish(new Response(JSON.stringify({ case_name: "Stale title", location: "Stale place" })));
    await waitFor(() => expect(screen.queryByText("Suggesting case details in the background. You can continue filling the form.")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Case title")).toHaveValue("Sample case");
    expect(screen.getByLabelText("Location")).toHaveValue("Central district");
    expect(calls).toBe(1);
  });
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.removeItem("alpha-search-history");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify(caseDetail), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }));
  });

  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it("renders the register in the requested language", async () => {
    renderApp("/cases?lang=en");
    expect(await screen.findByRole("heading", { name: "All cases" })).toBeInTheDocument();
    expect(await screen.findAllByText("Sample case")).not.toHaveLength(0);
    expect(screen.getByRole("link", { name: "Export register CSV" })).toHaveAttribute("href", "/api/cases/export.csv?lang=en");
    expect(screen.getByRole("columnheader", { name: "Attachments" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Date added" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Cases by severity" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Cases by type and severity" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Chart" })).toHaveAttribute("href", "/cases/chart?lang=en");
    await waitFor(() => expect(document.documentElement.dir).toBe("ltr"));
  });

  it("suggests recent searches and remembers new register queries", async () => {
    localStorage.setItem("alpha-search-history", JSON.stringify(["financial fraud", "theft"]));
    renderApp("/cases?lang=en");

    const search = await screen.findByPlaceholderText("Search by title, number, or report text");
    expect(search).toHaveAttribute("list", "search-history-register");
    expect(document.querySelector("#search-history-register option[value='theft']")).not.toBeNull();

    fireEvent.change(search, { target: { value: "sample incident" } });
    await waitFor(() => expect(JSON.parse(localStorage.getItem("alpha-search-history") ?? "[]"))
      .toEqual(["sample incident", "financial fraud", "theft"]));
  });

  it("renders the type and severity chart on its own page", async () => {
    renderApp("/cases/chart?lang=en");
    expect(await screen.findByRole("heading", { name: "Chart" })).toBeInTheDocument();
    const typeSeverityChart = await screen.findByRole("group", { name: "Cases by type and severity" });
    expect(typeSeverityChart).toHaveTextContent("Theft");
    expect(typeSeverityChart).toHaveTextContent("Medium");
    expect(typeSeverityChart).toHaveTextContent("1");
    await waitFor(() => expect(document.documentElement.dir).toBe("ltr"));
  });

  it("prefetches case details when a case link is hovered", async () => {
    const requested: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify(caseDetail), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases?lang=en");
    await screen.findByRole("heading", { name: "All cases" });
    await waitFor(() => expect(document.querySelector(".table-open")).not.toBeNull());
    fireEvent.mouseEnter(document.querySelector(".table-open")!);
    await waitFor(() => expect(requested.some((url) => url.startsWith("/api/cases/17?"))).toBe(true));
  });

  it("shows About only in the menu while keeping All cases accessible from the brand", async () => {
    const playVideo = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    renderApp("/cases?lang=en");
    expect(await screen.findByRole("heading", { name: "All cases" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Alpha/ })).toHaveAttribute("href", "/cases?lang=en");
    expect(screen.queryByRole("link", { name: "All cases" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "About" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    const menu = screen.getByRole("dialog", { name: "Menu" });
    expect(within(menu).getAllByRole("link", { name: "About" })).toHaveLength(1);
    fireEvent.click(within(menu).getByRole("link", { name: "About" }));
    expect(await screen.findByRole("heading", { name: "Abdullah Haj Ali" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Discover more" })).toHaveAttribute("href", "/cases?lang=en");
    expect(screen.getByRole("list", { name: "Alpha System features" }).querySelectorAll("li")).toHaveLength(4);
    expect(screen.queryByRole("link", { name: "All cases" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("WhatsApp")).toBeInTheDocument();
    expect(screen.getByLabelText("GitHub")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    const video = document.querySelector("video");
    expect(video).toHaveProperty("autoplay", true);
    expect(video).toHaveProperty("muted", true);
    expect(video).toHaveProperty("playsInline", true);
    expect(playVideo).toHaveBeenCalled();
    expect(document.querySelector(".topbar-about")).toBeInTheDocument();
  });

  it("keeps a single About entry in the menu on desktop and mobile layouts", async () => {
    renderApp("/cases?lang=en");
    await screen.findByRole("heading", { name: "All cases" });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    const menu = screen.getByRole("dialog", { name: "Menu" });
    expect(within(menu).queryByRole("link", { name: "All cases" })).not.toBeInTheDocument();
    expect(within(menu).getAllByRole("link", { name: "About" })).toHaveLength(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector(".mobile-menu-backdrop")).toHaveClass("menu-closing");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument());
  });

  it("uploads the selected attachment before clearing the file input", async () => {
    const uploadBodies: FormData[] = [];
    const uploadUrls: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/cases/17/attachments?") && init?.method === "POST") uploadUrls.push(url);
      if (url.startsWith("/api/cases/17/attachments?")) {
        if (init?.method === "POST") {
          uploadBodies.push(init.body as FormData);
          return new Response(JSON.stringify({ uploaded: 1, errors: [], attachments: [] }), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify(caseDetail), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/17/edit?step=2&flow=review&lang=en");
    const input = await screen.findByLabelText("Add attachments");
    const file = new File(["valid upload"], "evidence.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByText(/Attachments uploaded: 1/)).toBeInTheDocument();
    expect(uploadBodies).toHaveLength(1);
    expect(uploadBodies[0].getAll("files")).toHaveLength(1);
    expect((uploadBodies[0].get("files") as File).name).toBe("evidence.txt");
    expect(uploadUrls[0]).toContain("reanalyze=false");
  });

  it("reanalyzes after a newly uploaded case attachment is saved", async () => {
    const requested: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requested.push(`${init?.method ?? "GET"} ${url}`);
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17/attachments?") && init?.method === "POST") {
        return new Response(JSON.stringify({ uploaded: 1, errors: [], attachments: [] }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?") && init?.method === "PATCH") {
        return new Response(JSON.stringify({ case: caseDetail, duplicate_case_number: false }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17/analyze?")) {
        return new Response(JSON.stringify({ status: "analyzing" }), { status: 202 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify(caseDetail), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/17/edit?step=2&flow=review&lang=en");

    fireEvent.change(await screen.findByLabelText("Add attachments"), {
      target: { files: [new File(["new evidence"], "evidence.txt", { type: "text/plain" })] },
    });
    await screen.findByText(/Attachments uploaded: 1/);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(requested.some((url) => url.startsWith("POST /api/cases/17/analyze?"))).toBe(true));
    expect(requested.find((url) => url.startsWith("POST /api/cases/17/attachments?"))).toContain("reanalyze=false");
  });

  it("starts a fresh analysis after saving an edited original report", async () => {
    const requests: Array<{ url: string; method: string; body?: string }> = [];
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      requests.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?") && method === "PATCH") {
        return new Response(JSON.stringify({
          case: { ...caseDetail, case_text: JSON.parse(String(init?.body)).case_text },
          duplicate_case_number: false,
        }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17/analyze?")) {
        return new Response(JSON.stringify({ status: "analyzing" }), { status: 202 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify(caseDetail), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/17/edit?step=2&flow=review&lang=en");

    await screen.findByRole("heading", { name: "Review case before saving" });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Original report" }), {
      target: { value: "Updated report with new shipment details." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save and analyze" }));

    await waitFor(() => expect(requests.some(({ url }) => url.startsWith("/api/cases/17/analyze?"))).toBe(true));
    const patch = requests.find(({ method }) => method === "PATCH");
    expect(JSON.parse(patch?.body ?? "{}").case_text).toBe("Updated report with new shipment details.");
  });

  it("keeps the report visible alongside the sources panel", async () => {
    renderApp("/cases/17/sources?lang=en");
    expect(await screen.findByRole("heading", { name: "Incident summary" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sources" })).toBeInTheDocument();
    expect(document.querySelector(".source-layout")).toBeInTheDocument();
  });

  it("renders a previous structured report with the report design", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify({
          ...caseDetail,
          versions: [{
            id: 42,
            timestamp: "2026-10-25 10:00:00",
            report_text: JSON.stringify({
              "Previous incident summary": "The earlier report remains structured.",
              "Evidence": ["First item", "Second item"],
            }),
          }],
        }), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/17?lang=en");

    await screen.findByRole("heading", { name: "Incident summary" });
    fireEvent.change(screen.getByLabelText("Report"), { target: { value: "42" } });

    expect(await screen.findByRole("heading", { name: "Previous incident summary" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Evidence" })).toBeInTheDocument();
    expect(screen.getByText("The earlier report remains structured.")).toBeInTheDocument();
    expect(document.querySelector(".report-document pre")).not.toBeInTheDocument();
    expect(document.querySelectorAll(".report-section")).toHaveLength(2);
  });

  it("opens the original report for editing from sources and saves its changes", async () => {
    let savedReport = "";
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?") && init?.method === "PATCH") {
        savedReport = JSON.parse(String(init.body)).case_text;
        return new Response(JSON.stringify({
          case: { ...caseDetail, case_text: savedReport },
          duplicate_case_number: false,
        }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify(caseDetail), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/17/sources?lang=en");

    const editOriginalLink = (await screen.findAllByRole("link", { name: "Edit" }))
      .find((link) => link.getAttribute("href")?.includes("editOriginal=1"));
    expect(editOriginalLink).toBeDefined();
    fireEvent.click(editOriginalLink!);
    const report = await screen.findByRole("textbox", { name: "Original report" });
    expect(report).toHaveValue(caseDetail.case_text);
    fireEvent.change(report, { target: { value: "Updated original report text." } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(savedReport).toBe("Updated original report text."));
  });

  it("renders older case details that do not include attachment and version lists", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?")) {
        const { attachments: _attachments, versions: _versions, ...legacyCase } = caseDetail;
        return new Response(JSON.stringify({ ...legacyCase, attachments: null, versions: {} }), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/17?lang=en");

    expect(await screen.findByRole("heading", { name: "Sample case" })).toBeInTheDocument();
    expect(screen.getByText("Sources")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Sources/ })).toHaveTextContent("0");
  });

  it("distinguishes new-case details from reviewing an existing case", async () => {
    renderApp("/cases/17/edit?step=2&flow=new&lang=en");
    expect(await screen.findByRole("heading", { name: "Case details" })).toBeInTheDocument();
    expect(screen.getByLabelText("Incident date")).toHaveAttribute("type", "date");
    expect(screen.getByLabelText("Incident date")).toHaveAttribute("lang", "en");
  });

  it("opens case details without waiting for background suggestions and prevents duplicate creation", async () => {
    const requests: Array<{ url: string; method: string }> = [];
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      requests.push({ url, method });
      if (url.startsWith("/api/cases?") && method === "POST") {
        return new Response(JSON.stringify(caseDetail), { status: 201 });
      }
      if (url.startsWith("/api/cases/17/suggest")) {
        return new Promise<Response>(() => {});
      }
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify(caseDetail), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/new?step=1&lang=en");
    fireEvent.change(await screen.findByLabelText("Incident report"), {
      target: { value: "A detailed incident report for testing the case creation flow." },
    });
    const nextButton = screen.getByRole("button", { name: "Continue" });
    fireEvent.click(nextButton);
    fireEvent.click(nextButton);

    expect(await screen.findByRole("heading", { name: "Case details" })).toBeInTheDocument();
    expect(await screen.findByText("Suggesting case details in the background. You can continue filling the form."))
      .toBeInTheDocument();
    expect(requests.filter(({ url, method }) => url.startsWith("/api/cases?") && method === "POST")).toHaveLength(1);
    expect(requests.filter(({ url }) => url.startsWith("/api/cases/17/suggest"))).toHaveLength(1);
  });

  it("fills suggested fields without waiting for the location lookup", async () => {
    const requests: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      requests.push(url);
      if (url.startsWith("/api/cases?") && method === "POST") {
        return new Response(JSON.stringify(caseDetail), { status: 201 });
      }
      if (url.startsWith("/api/cases/17/suggest")) {
        return new Response(JSON.stringify({ case_name: "Suggested title", location: "Ramallah" }), { status: 200 });
      }
      if (url.startsWith("/api/geocode")) return new Promise<Response>(() => {});
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify(caseDetail), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/new?step=1&lang=en");
    fireEvent.change(await screen.findByLabelText("Incident report"), {
      target: { value: "A detailed incident report for testing the case creation flow." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("heading", { name: "Case details" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Case title")).toHaveValue("Suggested title"));
    expect(screen.getByLabelText("Location")).toHaveValue("Ramallah");
    expect(requests.some((url) => url.startsWith("/api/geocode"))).toBe(true);
    expect(screen.queryByText("Suggesting case details in the background. You can continue filling the form."))
      .not.toBeInTheDocument();
  });

  it("navigates to the case immediately while register data refreshes after analysis starts", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17/attachments")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.startsWith("/api/cases/17/analyze")) {
        return new Response(JSON.stringify({ status: "analyzing" }), { status: 202 });
      }
      if (url.startsWith("/api/cases/17?") && init?.method === "PATCH") {
        return new Response(JSON.stringify({
          case: { ...caseDetail, status: "analyzed" },
          duplicate_case_number: false,
        }), { status: 200 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify({ ...caseDetail, status: "analyzing" }), { status: 200 });
      }
      if (url.startsWith("/api/cases?")) {
        return new Promise<Response>(() => {});
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/17/edit?step=2&flow=review&lang=en");
    fireEvent.click(await screen.findByRole("button", { name: "Save and analyze" }));

    expect(await screen.findByRole("heading", { name: "Sample case" })).toBeInTheDocument();
    expect(await screen.findAllByText("Analyzing")).not.toHaveLength(0);
  });

  it("places the original report before the form when reviewing an existing case", async () => {
    renderApp("/cases/17/edit?step=2&flow=review&lang=en");
    expect(await screen.findByRole("heading", { name: "Review case before saving" })).toBeInTheDocument();
    const layout = document.querySelector(".editor-layout");
    expect(layout).toHaveClass("editor-layout-review");
  });

  it("does not leak editor workflow parameters into general navigation", async () => {
    renderApp("/cases/17/edit?step=2&flow=review&suggest_failed=true&type=سرقة&lang=en");
    const casesLink = await screen.findByRole("link", { name: /^Alpha/ });
    expect(casesLink).toHaveAttribute("href", "/cases?type=%D8%B3%D8%B1%D9%82%D8%A9&lang=en");
  });

  it("switches direction and language without discarding filters", async () => {
    renderApp("/cases?type=سرقة&lang=en");
    const toggle = await screen.findAllByRole("button", { name: "العربية" }).then((buttons) => buttons[0]);
    fireEvent.click(toggle);
    await waitFor(() => expect(document.documentElement.dir).toBe("rtl"));
    expect(screen.getByRole("heading", { name: "كل القضايا" })).toBeInTheDocument();
    await waitFor(() => expect(
      vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("type=")),
    ).toBe(true));
  });

  describe("assistant tools", () => {
    function mockConversation(messages: unknown[] = []) {
      const sent: FormData[] = [];
      const fallback = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (!String(input).startsWith("/api/chat/messages")) return fallback(input, init);
        if (init?.method === "POST") {
          sent.push(init.body as FormData);
          return Response.json({ message_id: 1, reply_id: 2, file_errors: [] }, { status: 202 });
        }
        return Response.json(messages);
      });
      return sent;
    }

    async function openAssistant() {
      fireEvent.click(await screen.findByRole("button", { name: "Open the assistant" }));
      return within(await screen.findByRole("dialog", { name: "Alpha assistant" }));
    }

    it("compares cases chosen across searches and waits for send", async () => {
      const sent = mockConversation();
      const fallback = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (String(input).startsWith("/api/cases?")) return Response.json({
          ...cases, count: 2, cases: [...cases.cases, {
            ...cases.cases[0], id: 22, case_number: "ALP-2026-022", case_name: "Related file",
          }],
        });
        return fallback(input, init);
      });
      renderApp("/cases?lang=en");
      fireEvent.click(await screen.findByRole("button", { name: "Compare cases" }));
      const panel = within(await screen.findByRole("dialog", { name: "Alpha assistant" }));
      fireEvent.click(await panel.findByRole("checkbox", { name: /Sample case/ }));
      fireEvent.change(panel.getByRole("searchbox"), { target: { value: "٠٢٢" } });
      fireEvent.click(panel.getByRole("checkbox", { name: /Related file/ }));
      fireEvent.click(panel.getByRole("button", { name: "Compare cases" }));
      expect(panel.getByRole<HTMLTextAreaElement>("textbox").value).toContain("#17 and #22");
      expect(sent).toHaveLength(0);
      fireEvent.click(panel.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0].has("case_id")).toBe(false);
      expect(sent[0].get("text")).toContain("#17 and #22");
    });

    it("keeps the next draft when a slow send completes and handles a double Enter once", async () => {
      let finish!: (value: Response) => void;
      const sent: FormData[] = [];
      const fallback = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (String(input).startsWith("/api/chat/messages") && init?.method === "POST") {
          sent.push(init.body as FormData);
          return new Promise<Response>((resolve) => { finish = resolve; });
        }
        return fallback(input, init);
      });
      renderApp("/cases?lang=en");
      const panel = await openAssistant();
      const draft = panel.getByRole("textbox");
      fireEvent.change(draft, { target: { value: "First question" } });
      fireEvent.keyDown(draft, { key: "Enter" });
      fireEvent.keyDown(draft, { key: "Enter" });
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(draft).toHaveValue("");
      fireEvent.change(draft, { target: { value: "Another question" } });
      finish(Response.json({ message_id: 1, reply_id: 2 }));
      await waitFor(() => expect(panel.getByRole("button", { name: "Send" })).toBeEnabled());
      expect(draft).toHaveValue("Another question");
    });

    it("keeps a failed draft, reuses its request ID and reports rejected attachments", async () => {
      const sent: FormData[] = [];
      const fallback = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (!String(input).startsWith("/api/chat/messages") || init?.method !== "POST") return fallback(input, init);
        sent.push(init.body as FormData);
        return sent.length === 1
          ? Response.json({ error: { message: "Network issue" } }, { status: 502 })
          : Response.json({ message_id: 1, reply_id: 2, file_errors: ["example.zip rejected"] });
      });
      renderApp("/cases?lang=en");
      const panel = await openAssistant();
      const draft = panel.getByRole("textbox");
      fireEvent.change(draft, { target: { value: "Check these notes" } });
      fireEvent.change(panel.getByLabelText("Add attachments"), {
        target: { files: [new File(["notes"], "example.zip")] },
      });
      fireEvent.keyDown(draft, { key: "Enter", isComposing: true });
      fireEvent.keyDown(draft, { key: "Enter", shiftKey: true });
      expect(sent).toHaveLength(0);
      fireEvent.keyDown(draft, { key: "Enter" });
      expect(await panel.findByRole("alert")).toHaveTextContent("Network issue");
      expect(draft).toHaveValue("Check these notes");
      expect(panel.getByText("example.zip")).toBeInTheDocument();
      fireEvent.click(panel.getByRole("button", { name: "Send" }));
      expect(await panel.findByText("example.zip rejected")).toBeInTheDocument();
      expect(sent[0].get("request_id")).toBeTruthy();
      expect(sent[1].get("request_id")).toBe(sent[0].get("request_id"));
      expect(draft).toHaveValue("");
    });

    it("prepares an editable question from the selected report section before sending it to the open case", async () => {
      const sent = mockConversation();
      renderApp("/cases/17?lang=en");
      fireEvent.click(await screen.findByRole("button", { name: /Ask Alpha.*Incident summary/i }));
      const chat = within(await screen.findByRole("dialog", { name: "Alpha assistant" }));
      const draft = chat.getByPlaceholderText<HTMLTextAreaElement>("Write a message or attach a file…");
      await waitFor(() => expect(draft.value).toContain(caseDetail.report["Incident summary"]));
      const edited = draft.value + "\nWhich details need verification?";
      fireEvent.change(draft, { target: { value: edited } });
      expect(sent).toHaveLength(0);
      fireEvent.click(chat.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0].get("text")).toBe(edited);
      expect(sent[0].get("case_id")).toBe("17");
    });

    it("keeps files across selections and sends only the attachments left in the draft", async () => {
      const sent = mockConversation();
      renderApp("/cases?lang=en");
      const chat = await openAssistant();
      const input = screen.getByRole("dialog", { name: "Alpha assistant" }).querySelector('input[type="file"]')!;
      for (const name of ["first.txt", "second.txt"]) {
        fireEvent.change(input, { target: { files: [new File([name], name, { type: "text/plain" })] } });
      }
      fireEvent.click(chat.getByRole("button", { name: /Remove attachment.*first\.txt/i }));
      expect(chat.queryByText("first.txt")).not.toBeInTheDocument();
      fireEvent.click(chat.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0].getAll("files").map((file) => (file as File).name)).toEqual(["second.txt"]);
      expect(sent[0].has("case_id")).toBe(false);
    });

    it("keeps the answer with a matching question while searching the conversation", async () => {
      const base = { case_id: 0, status: "ok", attachments: [], error: null };
      mockConversation([
        { ...base, id: 1, role: "user", content: "Where is the invoice?", reply_to: null },
        { ...base, id: 2, role: "assistant", content: "See the second attachment.", reply_to: 1 },
        { ...base, id: 3, role: "user", content: "What is the timeline?", reply_to: null },
        { ...base, id: 4, role: "assistant", content: "The first event was at noon.", reply_to: 3 },
      ]);
      renderApp("/cases?lang=en");
      const chat = await openAssistant();
      await chat.findByText("The first event was at noon.");
      fireEvent.click(chat.getByRole("button", { name: "Search conversation" }));
      fireEvent.change(chat.getByRole("searchbox", { name: "Search conversation" }), { target: { value: "INVOICE" } });
      const panel = screen.getByRole("dialog", { name: "Alpha assistant" });
      expect(panel).toHaveTextContent("Where is the invoice?");
      expect(panel).toHaveTextContent("See the second attachment.");
      expect(panel).not.toHaveTextContent("What is the timeline?");
      expect(panel).not.toHaveTextContent("The first event was at noon.");
    });

    it("keeps a quick question unsent and restores its draft only when returning to that case", async () => {
      const sent = mockConversation();
      renderApp("/cases/17?lang=en");
      await screen.findByRole("heading", { name: "Sample case" });
      const chat = await openAssistant();
      fireEvent.click(await chat.findByRole("button", { name: "Case brief" }));
      const draft = () => screen.getByPlaceholderText<HTMLTextAreaElement>("Write a message or attach a file…");
      const question = draft().value;
      expect(question).toMatch(/summarize/i);
      fireEvent.click(screen.getByRole("link", { name: /^Alpha/ }));
      await screen.findByRole("heading", { name: "All cases" });
      expect(draft()).toHaveValue("");
      fireEvent.change(draft(), { target: { value: "A register question" } });
      fireEvent.click(await screen.findByRole("link", { name: "Open case" }));
      await screen.findByRole("heading", { name: "Sample case" });
      expect(draft()).toHaveValue(question);
      expect(sent).toHaveLength(0);
    });
  });

  it("offers one global assistant that sends the open case with each question", async () => {
    const sent: FormData[] = [];
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/chat/messages") && init?.method === "POST") {
        sent.push(init.body as FormData);
        return new Response(JSON.stringify({ message_id: 1, reply_id: 2 }), { status: 202 });
      }
      if (url.startsWith("/api/cases/17?")) {
        return new Response(JSON.stringify(caseDetail), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases/17?lang=en");

    expect(await screen.findByRole("heading", { name: "Sample case" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Conversation/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open the assistant" }));
    const panel = await screen.findByRole("dialog", { name: "Alpha assistant" });
    expect(await within(panel).findByText(/ALP-2026-017/)).toBeInTheDocument();

    fireEvent.change(within(panel).getByPlaceholderText("Write a message or attach a file…"), {
      target: { value: "Which cases look related?" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].get("text")).toBe("Which cases look related?");
    expect(sent[0].get("case_id")).toBe("17");
  });

  it("edits the account name and uses it for new chat messages", async () => {
    const requests: Array<{ url: string; method: string; body?: string }> = [];
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      requests.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/auth/me") && method === "PATCH") {
        return new Response(JSON.stringify({
          id: 1, provider: "google", name: "Test user", display_name: "Chosen investigator",
          email: "test@example.com", picture: null, role: "user",
        }), { status: 200 });
      }
      if (url.startsWith("/api/chat/messages") && method === "POST") {
        return new Response(JSON.stringify({ message_id: 1, reply_id: 2 }), { status: 202 });
      }
      if (url.startsWith("/api/chat/messages") && requests.some((sent) => sent.method === "POST")) {
        return new Response(JSON.stringify([{
          id: 1, case_id: 0, role: "user", content: "A new message", status: "ok", error: null, reply_to: null, attachments: [],
        }]), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases?lang=en");

    fireEvent.click(await screen.findByRole("button", { name: "Account: Test user" }));
    const account = screen.getByRole("dialog", { name: "Account details" });
    expect(within(account).getByText("test@example.com")).toBeInTheDocument();
    expect(within(account).getByText("Google")).toBeInTheDocument();
    fireEvent.change(within(account).getByLabelText("Investigator name"), {
      target: { value: "Chosen investigator" },
    });
    fireEvent.click(within(account).getByRole("button", { name: "Save name" }));
    expect(await within(account).findByRole("status")).toHaveTextContent("Name updated.");
    expect(requests.find(({ method, url }) => method === "PATCH" && url.startsWith("/api/auth/me"))?.body)
      .toBe(JSON.stringify({ display_name: "Chosen investigator" }));

    fireEvent.click(screen.getByRole("button", { name: "Open the assistant" }));
    const chat = await screen.findByRole("dialog", { name: "Alpha assistant" });
    fireEvent.change(within(chat).getByPlaceholderText("Write a message or attach a file…"), {
      target: { value: "A new message" },
    });
    fireEvent.click(within(chat).getByRole("button", { name: "Send" }));
    expect(await within(chat).findByText("Chosen investigator")).toBeInTheDocument();
  });

  it("applies a change proposed in the conversation only after it is confirmed", async () => {
    const action = {
      type: "update_case", status: "pending", case_id: 17, case_number: "ALP-2026-017", case_name: "Sample case",
      changes: [{ field: "severity", before: "medium", after: "high" }], append_text: null, error: null,
    };
    const reply = {
      id: 2, case_id: 0, role: "assistant", content: "I'll raise the severity once you confirm.", status: "ok",
      error: null, reply_to: 1, attachments: [], action,
    };
    const posted: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (url.startsWith("/api/messages/2/action/confirm") && init?.method === "POST") {
        posted.push(url);
        action.status = "confirmed";
        return new Response(JSON.stringify(action), { status: 200 });
      }
      if (url.startsWith("/api/chat/messages")) {
        return new Response(JSON.stringify([reply]), { status: 200 });
      }
      if (url.startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases?lang=en");

    fireEvent.click(await screen.findByRole("button", { name: "Open the assistant" }));
    const card = await screen.findByRole("group", { name: "Update case" });
    expect(within(card).getByText("Waiting for your confirmation")).toBeInTheDocument();
    expect(within(card).getByText("Medium")).toBeInTheDocument();
    expect(within(card).getByText("High")).toBeInTheDocument();
    expect(posted).toHaveLength(0);
    const casesFetched = vi.mocked(fetch).mock.calls.filter(([input]) => String(input).startsWith("/api/cases?")).length;

    fireEvent.click(within(card).getByRole("button", { name: "Confirm" }));
    expect(await within(card).findByText("Done")).toBeInTheDocument();
    expect(posted).toHaveLength(1);
    expect(within(card).queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /View case/ })).toHaveAttribute("href", "/cases/17?lang=en");
    // The register is fetched again, so the change shows up outside the conversation too.
    await waitFor(() => expect(
      vi.mocked(fetch).mock.calls.filter(([input]) => String(input).startsWith("/api/cases?")).length,
    ).toBeGreaterThan(casesFetched));
  });

  it("sends old per-case conversation links to the case report", async () => {
    renderApp("/cases/17/chat?lang=en");
    expect(await screen.findByRole("heading", { name: "Sample case" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Incident summary" })).toBeInTheDocument();
  });

  it("asks before leaving a new case with unsaved text", async () => {
    renderApp("/cases/new?step=1&lang=en");
    fireEvent.change(await screen.findByLabelText("Incident report"), {
      target: { value: "A detailed incident report that has not been saved." },
    });
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole("link", { name: /^Alpha/ }));
    expect(await screen.findByRole("alertdialog", { name: "Unsaved changes" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Stay on page" }));
    expect(screen.getByLabelText("Incident report")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: /^Alpha/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Leave page" }));
    expect(await screen.findByRole("heading", { name: "All cases" })).toBeInTheDocument();
  });

  it("shows an error when sign-out fails", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/auth/logout") return new Response("{}", { status: 500 });
      if (String(input).startsWith("/api/health")) {
        return new Response(JSON.stringify({ level: "success", message: "ready" }), { status: 200 });
      }
      if (String(input).startsWith("/api/cases")) {
        return new Response(JSON.stringify(cases), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    renderApp("/cases?lang=en");
    fireEvent.click(await screen.findByRole("button", { name: "Account: Test user" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to sign out. Please try again.");
  });
});
