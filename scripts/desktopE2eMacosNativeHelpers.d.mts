export const DESKTOP_E2E_MACOS_NATIVE_HELPERS: readonly string[];

export function prepareDesktopE2eMacosNativeHelpers(input: Readonly<{
  directory: string;
  sourceDirectory: string;
  execute?: (
    file: string,
    args: readonly string[],
    options: Readonly<{ encoding: "utf8"; timeout: number }>
  ) => Promise<unknown>;
  parallelism?: number;
}>): Promise<string>;
