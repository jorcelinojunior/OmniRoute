// @vitest-environment jsdom
//
// EditConnectionModal — "validation not supported" must render as a neutral
// N/A badge, never "Invalid". Providers without a live session probe (e.g.
// lmarena cookie) return `{ unsupported: true }` from /api/providers/validate.
// The Add modal was fixed for this in #5565/#5567 but the Edit modal still
// collapsed the tri-state to success/failed and painted "Invalid" — this guards
// the parity fix (reuses the shared validationBadgeProps helper).
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

const mod = await import(
  "../../../src/app/(dashboard)/dashboard/providers/[id]/components/modals/EditConnectionModal"
);
const EditConnectionModal = mod.default as unknown as React.ComponentType<
  Record<string, unknown>
>;

const containers: Array<{ root: ReturnType<typeof createRoot>; el: HTMLDivElement }> = [];

function render(props: Record<string, unknown>) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  act(() => {
    root.render(
      React.createElement(EditConnectionModal, {
        isOpen: true,
        onSave: async () => undefined,
        onClose: () => {},
        ...props,
      })
    );
  });
  containers.push({ root, el });
  return el;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  )!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function waitFor(fn: () => boolean, timeoutMs = 2000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  // /validate reports the provider has no live validator (unsupported:true).
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (String(url).includes("/api/providers/validate")) {
        return Promise.resolve({
          ok: false,
          json: () =>
            Promise.resolve({ error: "Provider validation not supported", unsupported: true }),
        } as Response);
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ valid: true }) } as Response);
    })
  );
});

afterEach(() => {
  for (const { root, el } of containers.splice(0)) {
    act(() => root.unmount());
    el.remove();
  }
  vi.unstubAllGlobals();
});

describe("EditConnectionModal — unsupported validation renders N/A, not Invalid", () => {
  it("shows the neutral N/A badge (never 'invalid') after checking an unsupported cookie", async () => {
    const el = render({
      providerId: "lmarena",
      connection: {
        id: "conn-1",
        provider: "lmarena",
        apiKey: "arena-auth-prod-v1.0=abc; arena-auth-prod-v1.1=def",
      },
    });

    // The Edit modal never pre-fills the credential (security) — type it so the
    // "Check cookie" button enables and handleValidate runs.
    const apiKeyInput = el.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(apiKeyInput).toBeTruthy();
    setInputValue(apiKeyInput, "arena-auth-prod-v1.0=abc; arena-auth-prod-v1.1=def");

    const checkBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      /check|cookie/i.test(b.textContent || "")
    );
    expect(checkBtn).toBeTruthy();
    act(() => {
      checkBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // RED on pre-fix code: the badge read `validationResult === "success" ? valid : invalid`,
    // so an `unsupported` response rendered the "invalid" label.
    await waitFor(() => (el.textContent?.includes("N/A") ?? false));
    expect(el.textContent).not.toContain("invalid");
  });
});
