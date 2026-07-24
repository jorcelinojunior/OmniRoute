/**
 * arenaRecaptcha.ts — mint a fresh reCAPTCHA Enterprise v3 token for arena.ai.
 *
 * arena.ai's `/nextjs-api/stream/create-evaluation` rejects every request that
 * lacks a fresh, single-use reCAPTCHA Enterprise v3 token (action `chat_submit`).
 * That token is what the browser produces invisibly on each send — a raw HTTP
 * executor cannot generate it, so LMArena otherwise 403s "recaptcha validation
 * failed". This reuses the shared browserPool to run `grecaptcha.enterprise.execute`
 * in a real Chromium context, exactly as arena's own frontend does.
 *
 * Verified end-to-end (headed + headless, 2026-07-23): minted token + TLS dispatch
 * → HTTP 200 streaming from create-evaluation.
 *
 * Opt-in: only runs when the browser pool is enabled (OMNIROUTE_BROWSER_POOL != off)
 * and a session cookie is available. Any failure returns null so the caller can fall
 * back to a manually-supplied token. Never logs the cookie or token value (Rule #1).
 */
import {
  acquireBrowserContext,
  openPage,
  type PooledContext,
} from "./browserPool.ts";

export const ARENA_RECAPTCHA_SITE_KEY = "6LeTGMcsAAAAALuIlkVwIxaAuZA8VledA6d3Nnb0";
export const ARENA_RECAPTCHA_ACTION = "chat_submit";
const ARENA_ORIGIN = "https://arena.ai/";
const CONTEXT_KEY = "lmarena-recaptcha";

interface MintLog {
  info?: (scope: string, msg: string) => void;
  warn?: (scope: string, msg: string) => void;
  error?: (scope: string, msg: string) => void;
}

/** Injectable browserPool surface — real by default, faked in unit tests. */
export interface ArenaRecaptchaDeps {
  acquireBrowserContext: typeof acquireBrowserContext;
  openPage: typeof openPage;
}

const defaultDeps: ArenaRecaptchaDeps = { acquireBrowserContext, openPage };

/** Shape of the grecaptcha Enterprise API injected on arena.ai (browser-side). */
interface GrecaptchaWindow {
  grecaptcha?: {
    enterprise?: {
      ready: (cb: () => void) => void;
      execute: (siteKey: string, opts: { action: string }) => Promise<string>;
    };
  };
}

/** In-page: wait for grecaptcha Enterprise, then execute the chat_submit action. */
async function executeInPage(
  page: Awaited<ReturnType<typeof openPage>>,
  siteKey: string,
  action: string
): Promise<string | null> {
  await page.waitForFunction(
    () => !!(window as unknown as GrecaptchaWindow).grecaptcha?.enterprise?.execute,
    { timeout: 15000 }
  );
  return page.evaluate(
    ({ siteKey: k, action: a }: { siteKey: string; action: string }) =>
      new Promise<string | null>((resolve) => {
        const g = (window as unknown as GrecaptchaWindow).grecaptcha?.enterprise;
        if (!g?.execute) return resolve(null);
        try {
          g.ready(() =>
            g
              .execute(k, { action: a })
              .then((t: string) => resolve(t || null))
              .catch(() => resolve(null))
          );
        } catch {
          resolve(null);
        }
      }),
    { siteKey, action }
  );
}

/**
 * Mint a fresh reCAPTCHA Enterprise v3 token for an arena.ai session.
 * Returns null on any failure (pool disabled, no cookie, grecaptcha absent, timeout).
 */
export async function mintArenaRecaptchaToken(
  opts: { cookie: string; log?: MintLog },
  deps: ArenaRecaptchaDeps = defaultDeps
): Promise<string | null> {
  const { cookie, log } = opts;
  if (!cookie || !cookie.trim()) return null;

  let page: Awaited<ReturnType<typeof openPage>> | null = null;
  try {
    const pooled: PooledContext = await deps.acquireBrowserContext(CONTEXT_KEY, {
      cookieDomain: "arena.ai",
      cookieString: cookie,
      warmupUrl: ARENA_ORIGIN,
    });
    page = await deps.openPage(pooled);
    if (page.url() !== ARENA_ORIGIN) {
      await page.goto(ARENA_ORIGIN, { waitUntil: "domcontentloaded", timeout: 30000 });
    }
    const token = await executeInPage(page, ARENA_RECAPTCHA_SITE_KEY, ARENA_RECAPTCHA_ACTION);
    if (!token) {
      log?.warn?.("arenaRecaptcha", "grecaptcha returned no token");
      return null;
    }
    log?.info?.("arenaRecaptcha", `minted token (len ${token.length})`);
    return token;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log?.warn?.("arenaRecaptcha", `mint failed: ${msg}`);
    return null;
  } finally {
    if (page) await page.close().catch(() => undefined);
  }
}
