/** Render a changed manifest line without exposing URL credentials (§8.2, §9.2). */

import { displayText, displayUrl } from "../../../refs/display-url.ts";
import { sanitizeLine } from "../../../util/redact.ts";

/** Hide remote fragments and credentials for display only. Store the original manifest line. */
export function displayManifestRef(ref: string): string {
  if (ref.startsWith("./")) return sanitizeLine(ref);
  // Shorthands and pasted links can both carry tokens in the fragment.
  const visible = ref.split("#", 1)[0]!;
  if (!visible.includes("://")) return displayText(visible);
  const url = URL.parse(visible);
  // Keep clean lines as written, including host case and explicit ports.
  if (url && !url.username && !url.password && !url.search) return sanitizeLine(visible);
  return displayUrl(visible);
}
