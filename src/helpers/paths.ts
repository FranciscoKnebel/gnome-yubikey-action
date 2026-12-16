import { SOCKET_FILE_NAME } from "../constants.js";

export function isValidSocketPath(path: string): boolean {
  // Linux sockaddr_un.sun_path has 108 bytes including the trailing NUL.
  return (
    path.startsWith("/") && !path.includes("\0") && new TextEncoder().encode(path).length <= 107
  );
}

export function expandHomePath(path: string, home: string): string {
  const trimmed = path.trim();
  if (trimmed === "~") return home;
  if (trimmed.startsWith("~/")) return `${home}/${trimmed.slice(2)}`;
  return trimmed;
}

export function resolveDetectorSocketPath(
  configuredPath: string,
  runtimeDir: string,
  home: string,
): string {
  const expanded = expandHomePath(configuredPath, home);
  if (expanded.length > 0) return expanded;
  const base = runtimeDir.trim().length > 0 ? runtimeDir : "/run/user";
  return `${base.replace(/\/+$/, "")}/${SOCKET_FILE_NAME}`;
}
