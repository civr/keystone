import { describe, expect, it } from "vitest";
import { checkTargets, oidcChecks } from "./appCheck";
import { protocolForm } from "./protocols";

describe("app check", () => {
  it("tests the addresses Keystone opens itself", () => {
    const f = protocolForm(null);
    f.protocol = "vault";
    f.vault.mode = "form";
    f.vault.login_url = "https://sab.home.lan/login";
    expect(checkTargets("https://sab.home.lan", f).map((t) => t.label)).toEqual(
      ["App address", "Login form"],
    );
    f.vault.mode = "copy";
    expect(checkTargets("https://sab.home.lan", f)).toHaveLength(1);
  });
  it("warns about an http issuer and a redirect on another host", () => {
    const f = protocolForm(null);
    f.protocol = "oidc";
    f.oidc.redirect_uris = "https://pve.home.lan:8006\nhttps://other.lan/cb";
    const got = oidcChecks(
      "http://10.0.0.5:8080",
      "https://pve.home.lan:8006",
      f,
    );
    expect(got.map((c) => c.label)).toEqual([
      "Keystone address",
      "Redirect URI",
    ]);
    expect(
      oidcChecks("https://id.home.lan", "https://pve.home.lan:8006", {
        ...f,
        oidc: { ...f.oidc, redirect_uris: "https://pve.home.lan:8006" },
      }),
    ).toEqual([]);
  });
});
