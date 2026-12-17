/** Render a changed manifest line without exposing URL credentials (§8.2, §9.2). */

import { displayText, displayUrl } from "../../../refs/display-url.ts";
import { looksLikeSchemelessHost } from "../../../refs/git-url.ts";
import { sanitizeLine } from "../../../util/redact.ts";

export function displayManifestRef(ref: string): string {
  if (ref.startsWith("./")) return sanitizeLine(ref);
  // Pasted browser links may carry a token in the fragment, even without a scheme.
  if (looksLikeSchemelessHost(ref)) return displayText(ref.split("#", 1)[0]!);
  if (!ref.includes("://")) return displayText(ref);
  const url = URL.parse(ref);
  // Keep clean lines as written, including host case and explicit ports.
  if (url && !url.username && !url.password && !url.search && !url.hash) return sanitizeLine(ref);
  return displayUrl(ref.split("#", 1)[0]!);
}
