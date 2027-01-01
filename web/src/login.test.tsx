import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, LoginPage } from "./App";
import { ChangePassword } from "./PasswordAuth";

const user = { id: 3, provider: "password", name: "murad", display_name: null, email: null, picture: null, role: "user" };
const issued = { user, recovery_code: "AAAAA-BBBBB-CCCCC-DDDDD" };
const failure = (message: string, status: number) =>
  () => new Response(JSON.stringify({ error: { code: "error", message } }), { status });

describe("username and password accounts", () => {
  let reply: () => Response;
  let signup: boolean;
  let sent: Array<{ path: string; body: unknown }>;

  beforeEach(() => {
    signup = true;
    sent = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split("?")[0];
      if (path.startsWith("/api/auth/password/")) {
        sent.push({ path: path.replace("/api/auth/password/", ""), body: JSON.parse(String(init?.body)) });
        return reply();
      }
      return new Response(JSON.stringify({ google: true, facebook: false, signup }));
    }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  function open() {
    const onSignedIn = vi.fn();
    render(<MemoryRouter initialEntries={["/login?lang=en"]}><LocaleProvider><LoginPage onSignedIn={onSignedIn} /></LocaleProvider></MemoryRouter>);
    return onSignedIn;
  }

  it("signs in", async () => {
    reply = () => new Response(JSON.stringify(user));
    const onSignedIn = open();
    type("Username", "murad");
    type("Password", "a secret");
    press("Sign in");
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(user));
    expect(sent).toEqual([{ path: "login", body: { username: "murad", password: "a secret" } }]);
  });

  it("shows the server's message and allows another try", async () => {
    reply = failure("Incorrect username or password.", 401);
    const onSignedIn = open();
    type("Username", "murad");
    type("Password", "a secret");
    press("Sign in");
    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect username or password.");
    expect(onSignedIn).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled());
  });

  it("creates an account and shows the recovery code before continuing", async () => {
    reply = () => new Response(JSON.stringify(issued), { status: 201 });
    const onSignedIn = open();
    fireEvent.click(await screen.findByRole("button", { name: "Create an account" }));
    type("Username", "murad");
    type("Password", "a long secret");
    type("Confirm password", "a different one");
    press("Create account");
    expect(screen.getByRole("alert")).toHaveTextContent("The passwords do not match.");
    expect(sent).toEqual([]);

    type("Confirm password", "a long secret");
    press("Create account");
    expect(await screen.findByText(issued.recovery_code)).toBeInTheDocument();
    expect(sent).toEqual([{ path: "signup", body: { username: "murad", password: "a long secret" } }]);
    expect(onSignedIn).not.toHaveBeenCalled();
    press("I saved it, continue");
    expect(onSignedIn).toHaveBeenCalledWith(user);
  });

  it("hides sign-up when the server has it turned off", async () => {
    signup = false;
    open();
    await screen.findByText("Facebook sign-in is not configured on the server.");
    expect(screen.queryByRole("button", { name: "Create an account" })).not.toBeInTheDocument();
  });

  it("resets a forgotten password with the recovery code", async () => {
    reply = () => new Response(JSON.stringify(issued));
    const onSignedIn = open();
    press("Forgot password?");
    type("Username", "murad");
    type("Recovery code", "OLD-CODE");
    type("New password", "a long secret");
    type("Confirm password", "a long secret");
    press("Reset password");
    expect(await screen.findByText(issued.recovery_code)).toBeInTheDocument();
    expect(sent).toEqual([{ path: "recover", body: { username: "murad", recovery_code: "OLD-CODE", new_password: "a long secret" } }]);
    press("I saved it, continue");
    expect(onSignedIn).toHaveBeenCalledWith(user);
  });

  it("changes the password and shows the new recovery code", async () => {
    reply = () => new Response(JSON.stringify(issued));
    render(<ChangePassword lang="en" username="murad" />);
    press("Change password");
    type("Current password", "old secret");
    type("New password", "a long secret");
    type("Confirm password", "a long secret");
    press("Change password");
    expect(await screen.findByText(issued.recovery_code)).toBeInTheDocument();
    expect(sent).toEqual([{ path: "change", body: { current_password: "old secret", new_password: "a long secret" } }]);
    press("Done");
    expect(screen.getByRole("button", { name: "Change password" })).toBeInTheDocument();
  });
});
