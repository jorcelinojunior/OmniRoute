/**
 * arenaRecaptcha — mint logic unit tests (no real browser).
 *
 * Verifies the browserPool-backed reCAPTCHA v3 minting: token returned on
 * success, null on every failure mode, page always closed, and the discovered
 * enterprise site key + `chat_submit` action pinned (the wrong action was the
 * original 403 root cause — see _tasks/superpowers/specs/lmarena-spike).
 *
 * Run:
 *   node --import tsx/esm --test tests/unit/arena-recaptcha-mint.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  mintArenaRecaptchaToken,
  ARENA_RECAPTCHA_SITE_KEY,
  ARENA_RECAPTCHA_ACTION,
  type ArenaRecaptchaDeps,
} from "../../open-sse/services/arenaRecaptcha.ts";

interface FakePage {
  url: () => string;
  goto: () => Promise<void>;
  waitForFunction: () => Promise<void>;
  evaluate: () => Promise<string | null>;
  close: () => Promise<void>;
}

function fakePage(evaluateResult: string | null, closedFlag: { closed: boolean }): FakePage {
  return {
    url: () => "about:blank",
    goto: async () => undefined,
    waitForFunction: async () => undefined,
    evaluate: async () => evaluateResult,
    close: async () => {
      closedFlag.closed = true;
    },
  };
}

function depsWith(page: FakePage | null, acquireThrows = false): ArenaRecaptchaDeps {
  return {
    acquireBrowserContext: async () => {
      if (acquireThrows) throw new Error("pool disabled");
      return {} as unknown as Awaited<ReturnType<ArenaRecaptchaDeps["acquireBrowserContext"]>>;
    },
    openPage: async () =>
      page as unknown as Awaited<ReturnType<ArenaRecaptchaDeps["openPage"]>>,
  } as unknown as ArenaRecaptchaDeps;
}

describe("mintArenaRecaptchaToken", () => {
  it("pins the arena enterprise site key and chat_submit action", () => {
    assert.equal(ARENA_RECAPTCHA_SITE_KEY, "6LeTGMcsAAAAALuIlkVwIxaAuZA8VledA6d3Nnb0");
    assert.equal(ARENA_RECAPTCHA_ACTION, "chat_submit");
  });

  it("returns null for an empty cookie without touching the pool", async () => {
    let acquired = false;
    const deps = {
      acquireBrowserContext: async () => {
        acquired = true;
        return {} as unknown as Awaited<ReturnType<ArenaRecaptchaDeps["acquireBrowserContext"]>>;
      },
      openPage: async () => null as unknown as Awaited<ReturnType<ArenaRecaptchaDeps["openPage"]>>,
    } as unknown as ArenaRecaptchaDeps;
    assert.equal(await mintArenaRecaptchaToken({ cookie: "  " }, deps), null);
    assert.equal(acquired, false);
  });

  it("returns the minted token and closes the page on success", async () => {
    const flag = { closed: false };
    const token = await mintArenaRecaptchaToken(
      { cookie: "arena-auth-prod-v1=abc" },
      depsWith(fakePage("0cAF-fresh-token", flag))
    );
    assert.equal(token, "0cAF-fresh-token");
    assert.equal(flag.closed, true, "page must be closed in finally");
  });

  it("returns null when grecaptcha yields no token, still closing the page", async () => {
    const flag = { closed: false };
    const token = await mintArenaRecaptchaToken(
      { cookie: "arena-auth-prod-v1=abc" },
      depsWith(fakePage(null, flag))
    );
    assert.equal(token, null);
    assert.equal(flag.closed, true);
  });

  it("returns null when the browser pool is unavailable", async () => {
    const token = await mintArenaRecaptchaToken(
      { cookie: "arena-auth-prod-v1=abc" },
      depsWith(null, true)
    );
    assert.equal(token, null);
  });
});
