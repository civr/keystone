import type { ProtocolForm } from "./protocols";

/** One line of a connection test (internal/httpapi/app_check.go). */
export interface AppCheck {
  label: string;
  state: "ok" | "warn" | "fail";
  detail: string;
}

/** The addresses Keystone itself will open for this app. */
export function checkTargets(
  url: string,
  p: ProtocolForm,
): { label: string; url: string }[] {
  const t = [{ label: "App address", url: url.trim() }];
  if (
    p.protocol === "vault" &&
    p.vault.mode !== "copy" &&
    p.vault.login_url.trim()
  )
    t.push({ label: "Login form", url: p.vault.login_url.trim() });
  if (p.protocol === "gate" && p.gate.upstream.trim())
    t.push({ label: "Gate upstream", url: p.gate.upstream.trim() });
  return t;
}

const host = (u: string) => (URL.canParse(u) ? new URL(u).host : "");

/** What can be told without a request: OpenID Connect needs https and the app's own host. */
export function oidcChecks(
  issuer: string,
  url: string,
  p: ProtocolForm,
): AppCheck[] {
  if (p.protocol !== "oidc") return [];
  const out: AppCheck[] = [];
  if (issuer.startsWith("http://"))
    out.push({
      label: "Keystone address",
      state: "warn",
      detail: `Keystone runs on ${issuer}. Many apps (Radarr, Sonarr, Proxmox) only accept an https issuer with a trusted certificate.`,
    });
  const own = host(url);
  for (const r of p.oidc.redirect_uris
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean))
    if (own && host(r) && host(r) !== own)
      out.push({
        label: "Redirect URI",
        state: "warn",
        detail: `${r} is on another host than the app address (${own}). Check that it is the one the app sends.`,
      });
  return out;
}
