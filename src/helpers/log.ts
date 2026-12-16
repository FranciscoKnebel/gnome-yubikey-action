const PREFIX = "[gnome-yubikey-action]";

export function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error === "string") return error;
  if (typeof error === "number" || typeof error === "boolean" || typeof error === "bigint") {
    return String(error);
  }
  if (typeof error === "object" && error !== null) {
    if ("message" in error && typeof error.message === "string") {
      const name = "name" in error && typeof error.name === "string" ? error.name : "Error";
      return `${name}: ${error.message}`;
    }
  }
  if (typeof error === "symbol") return error.toString();
  try {
    return JSON.stringify(error) ?? "unknown error";
  } catch {
    return "unknown error";
  }
}

export function logError(message: string, error?: unknown): void {
  if (error === undefined) {
    console.error(`${PREFIX} ${message}`);
    return;
  }
  console.error(`${PREFIX} ${message}: ${describeError(error)}`);
}

export function logWarn(message: string, ...args: unknown[]): void {
  if (args.length === 0) {
    console.warn(`${PREFIX} ${message}`);
    return;
  }
  console.warn(`${PREFIX} ${message}`, ...args);
}

export function logDebug(message: string): void {
  console.debug(`${PREFIX} ${message}`);
}
