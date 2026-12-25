import { browser } from "@wdio/globals";

import type { RionStudioApi } from "../../../src/shared/api";

interface RendererCallResult {
  error?: string;
  ok: boolean;
  value?: unknown;
}

export async function rendererCall<K extends keyof RionStudioApi>(
  method: K,
  ...args: Parameters<RionStudioApi[K]>
): Promise<Awaited<ReturnType<RionStudioApi[K]>>> {
  const result = await browser.execute(
    (
      methodName: string,
      methodArgs: unknown[]
    ) => new Promise<RendererCallResult>((done) => {
      type AsyncMethod = (...values: unknown[]) => Promise<unknown>;
      const api = window.rionStudio as unknown as Record<string, AsyncMethod>;
      const callable = api[methodName];
      if (!callable) {
        done({ error: `Unknown renderer bridge method: ${methodName}`, ok: false });
        return;
      }
      void callable(...methodArgs).then(
        (value) => done({ ok: true, value }),
        (error: unknown) => done({
          // Bridge failures reach the page as coded plain objects.
          error: typeof error === "object" && error !== null && "message" in error &&
            typeof error.message === "string" ? error.message : String(error),
          ok: false
        })
      );
    }),
    String(method),
    args as unknown[]
  ) as RendererCallResult;
  if (!result.ok) throw new Error(result.error ?? `Renderer bridge method ${String(method)} failed`);
  return result.value as Awaited<ReturnType<RionStudioApi[K]>>;
}
