/** Per-protocol app settings for Instellingen › Apps (mirrors internal/apps). */
import type { App, AppConfig, GateSignIn, GateSignInMode, Protocol, VaultMode } from './apps';

export const PROTOCOLS: { value: Protocol; label: string; help: string }[] = [
	{ value: 'link', label: 'Link', help: 'Just a tile; the app handles sign-in itself.' },
	{ value: 'saml', label: 'SAML', help: 'Keystone signs you in with SAML 2.0 (for example Bastion).' },
	{ value: 'oidc', label: 'OpenID Connect', help: 'Keystone is the app’s OIDC provider (for example Project Nimbus).' },
	{ value: 'ldap', label: 'LDAP', help: 'The app checks your password through keystone-ldap (for example Jellyfin).' },
	{ value: 'gate', label: 'Gate', help: 'keystone-gate lets only signed-in people through and tells the app who they are (for example Home Assistant).' },
	{ value: 'vault', label: 'Vault', help: 'For apps with only a username and password: everyone signs in with a login from their own vault, or one shared login. Keystone fills it in or copies the password.' }
];

/** Suggested gate exceptions for native apps (spec §10). */
export const BYPASS_PRESETS: { name: string; paths: string[] }[] = [
	{ name: 'Home Assistant', paths: ['/api/', '/auth/token'] },
	{ name: 'Jellyfin', paths: ['/Users/AuthenticateByName', '/socket', '/emby/'] }
];

/** Editable form state: lists as one-per-line text. */
export interface ProtocolForm {
	protocol: Protocol;
	account: { username: string; email: string; display_name: string };
	saml: { entity_id: string; acs_url: string; idp_initiated: boolean };
	oidc: { redirect_uris: string; logout_uris: string; public: boolean; no_pkce: boolean };
	ldap: { slug: string };
	gate: {
		host: string;
		bypass: string;
		/** '' is off. */
		sign_in: GateSignInMode | '';
		upstream: string;
		login_path: string;
		user_field: string;
		pass_field: string;
		header: string;
	};
	vault: { mode: VaultMode; personal: boolean; login_url: string; user_field: string; pass_field: string; login_page: string };
	requireMFA: boolean;
}

export function protocolForm(app: App | null): ProtocolForm {
	const c: AppConfig = app?.config ?? {};
	return {
		protocol: app?.protocol ?? 'link',
		account: { username: '', email: '', display_name: '', ...c.account },
		saml: { entity_id: '', acs_url: '', idp_initiated: false, ...c.saml },
		oidc: {
			redirect_uris: (c.oidc?.redirect_uris ?? []).join('\n'),
			logout_uris: (c.oidc?.logout_uris ?? []).join('\n'),
			public: c.oidc?.public ?? false,
			no_pkce: c.oidc?.no_pkce ?? false
		},
		ldap: { slug: c.ldap?.slug ?? '' },
		gate: {
			host: c.gate?.host ?? '',
			bypass: (c.gate?.bypass_paths ?? []).join('\n'),
			sign_in: c.gate?.sign_in?.mode ?? '',
			upstream: c.gate?.sign_in?.upstream ?? '',
			login_path: c.gate?.sign_in?.login_path ?? '',
			user_field: c.gate?.sign_in?.user_field ?? 'username',
			pass_field: c.gate?.sign_in?.pass_field ?? 'password',
			header: c.gate?.sign_in?.header ?? ''
		},
		vault: {
			mode: c.vault?.mode ?? 'copy',
			// New apps use each person's own login; older ones keep their shared one.
			personal: app ? !!c.vault?.personal : true,
			login_url: c.vault?.login_url ?? '',
			user_field: c.vault?.user_field ?? 'username',
			pass_field: c.vault?.pass_field ?? 'password',
			login_page: c.vault?.login_page ?? ''
		},
		requireMFA: c.require_mfa ?? false
	};
}

const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);

function gateSignIn(g: ProtocolForm['gate']): GateSignIn {
	const mode = g.sign_in as GateSignInMode;
	if (mode === 'basic') return { mode };
	if (mode === 'header') return { mode, header: g.header.trim() };
	if (mode === 'jellyfin') return { mode, upstream: g.upstream.trim() };
	return {
		mode,
		upstream: g.upstream.trim(),
		login_path: g.login_path.trim(),
		user_field: g.user_field.trim(),
		pass_field: g.pass_field.trim()
	};
}

/** The protocol and config to send; only the chosen protocol's section. */
export function protocolPayload(f: ProtocolForm): { protocol: Protocol; config: AppConfig } {
	const a = f.account;
	const config: AppConfig = {
		account: { username: a.username.trim(), email: a.email.trim(), display_name: a.display_name.trim() },
		require_mfa: f.requireMFA && f.protocol !== 'ldap'
	};
	switch (f.protocol) {
		case 'saml':
			config.saml = { entity_id: f.saml.entity_id.trim(), acs_url: f.saml.acs_url.trim(), idp_initiated: f.saml.idp_initiated };
			break;
		case 'oidc':
			config.oidc = {
				redirect_uris: lines(f.oidc.redirect_uris),
				logout_uris: lines(f.oidc.logout_uris),
				public: f.oidc.public,
				no_pkce: f.oidc.no_pkce && !f.oidc.public
			} as AppConfig['oidc'];
			break;
		case 'ldap':
			config.ldap = { slug: f.ldap.slug.trim() };
			break;
		case 'gate':
			config.gate = { host: f.gate.host.trim().toLowerCase(), bypass_paths: lines(f.gate.bypass) };
			if (f.gate.sign_in) config.gate.sign_in = gateSignIn(f.gate);
			break;
		case 'vault':
			config.vault =
				f.vault.mode === 'copy'
					? { mode: 'copy', ...(f.vault.personal ? { personal: true } : {}) }
					: {
							mode: f.vault.mode,
							...(f.vault.personal ? { personal: true } : {}),
							login_url: f.vault.login_url.trim(),
							user_field: f.vault.user_field.trim(),
							pass_field: f.vault.pass_field.trim(),
							...(f.vault.mode === 'form' && f.vault.login_page.trim() ? { login_page: f.vault.login_page.trim() } : {})
						};
			break;
	}
	return { protocol: f.protocol, config };
}

const LOCAL = ['.lan', '.local', '.home.arpa', '.internal', '.localhost'];

/** Absolute URL without fragment; plain http only for home-network hosts. */
function appUrl(raw: string): boolean {
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return false;
	}
	if (u.hash || u.username) return false;
	if (u.protocol === 'https:') return true;
	if (u.protocol !== 'http:') return false;
	const h = u.hostname.toLowerCase();
	return /^[\d.]+$/.test(h) || h.startsWith('[') || LOCAL.some((s) => h.endsWith(s) || h === s.slice(1));
}

/** First problem as {field, message} using the API's field names, or null. */
export function protocolError(f: ProtocolForm): { field: string; message: string } | null {
	const p = protocolPayload(f);
	const c = p.config;
	if (p.protocol === 'saml') {
		if (!c.saml!.entity_id) return { field: 'config.saml.entity_id', message: 'Enter the app’s entity ID.' };
		if (!appUrl(c.saml!.acs_url))
			return { field: 'config.saml.acs_url', message: 'The ACS URL must be absolute; http only for addresses on your home network.' };
	}
	if (p.protocol === 'oidc') {
		const uris = c.oidc!.redirect_uris;
		if (uris.length < 1 || uris.length > 10) return { field: 'config.oidc.redirect_uris', message: 'Enter 1 to 10 redirect URIs.' };
		if (!uris.every(appUrl))
			return { field: 'config.oidc.redirect_uris', message: 'Each redirect URI must be an absolute URL without a # part; http only on your home network.' };
		if (!(c.oidc!.logout_uris ?? []).every(appUrl))
			return { field: 'config.oidc.logout_uris', message: 'Each sign-out address must be an absolute URL without a # part; http only on your home network.' };
	}
	if (p.protocol === 'ldap' && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(c.ldap!.slug))
		return { field: 'config.ldap.slug', message: 'Use 1 to 32 lowercase letters, digits or dashes.' };
	if (p.protocol === 'gate') {
		if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(c.gate!.host))
			return { field: 'config.gate.host', message: 'Enter the app’s host name, such as ha.home.lan.' };
		if (!c.gate!.bypass_paths.every((x) => x.startsWith('/') && !/[\s?#]/.test(x)))
			return { field: 'config.gate.bypass_paths', message: 'Each exception is a path starting with /.' };
		const si = c.gate!.sign_in;
		if (si?.mode === 'header' && !/^[A-Za-z0-9-]{1,64}$/.test(si.header ?? ''))
			return { field: 'config.gate.sign_in.header', message: 'Enter a header name such as X-Api-Key.' };
		if (si && ['form', 'json', 'jellyfin'].includes(si.mode)) {
			if (!/^https?:\/\/[^/?#\s@]+/i.test(si.upstream ?? '') || /[?#]/.test(si.upstream ?? ''))
				return { field: 'config.gate.sign_in.upstream', message: 'Enter the address Keystone uses to reach the app, such as http://jellyfin:8096.' };
			if (si.mode !== 'jellyfin' && (!si.login_path?.startsWith('/') || si.login_path.startsWith('//')))
				return { field: 'config.gate.sign_in.login_path', message: 'Enter the path of the login, starting with /.' };
		}
	}
	if (f.protocol === 'vault' && c.vault?.mode !== 'copy' && !appUrl(c.vault?.login_url ?? ''))
		return { field: 'config.vault.login_url', message: 'Enter the address the login form is sent to.' };
	return null;
}

/** "Jellyfin Média!" → "jellyfin-media" (an LDAP subtree name). */
export function slugify(name: string): string {
	const s = name
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 32);
	return s || 'app';
}

/**
 * Values to copy into the app's own settings, per protocol. issuer is
 * Keystone's public address, which SAML and OIDC apps must use even when
 * this page was opened on another one.
 */
export function connectionInfo(origin: string, app: App, issuer = origin): { label: string; value: string }[] {
	const host = new URL(origin).hostname;
	const c = app.config ?? {};
	switch (app.protocol) {
		case 'saml':
			return [
				{ label: 'IdP metadata', value: `${issuer}/saml/metadata` },
				{ label: 'IdP entity ID', value: `${issuer}/saml/metadata` },
				{ label: 'SSO address', value: `${issuer}/saml/sso` }
			];
		case 'oidc':
			return [
				{ label: 'Issuer', value: issuer },
				{ label: 'Discovery', value: `${issuer}/.well-known/openid-configuration` },
				{ label: 'Client ID', value: c.oidc?.client_id ?? '' }
			];
		case 'ldap': {
			const ou = `ou=${c.ldap?.slug ?? ''},dc=keystone`;
			return [
				{ label: 'Server', value: `ldaps://${host}:636` },
				{ label: 'Bind DN', value: `cn=bind,${ou}` },
				{ label: 'Search base', value: ou },
				{ label: 'User filter', value: '(uid={0})' }
			];
		}
		case 'gate':
			return [
				{ label: 'Forward-auth address', value: `http://${host}:8081/verify` },
				{ label: 'Headers to the app', value: 'X-Keystone-User, X-Keystone-Email, X-Keystone-Name' }
			];
	}
	return [];
}

/** An app Keystone recognised, with the sign-in that works for it. */
export interface KnownApp {
	name: string;
	protocol: 'gate' | 'vault' | 'oidc';
	mode: string;
	login_path?: string;
	user_field?: string;
	pass_field?: string;
	note?: string;
}

/** What Keystone found on an app's page (POST /apps/login-form). */
export interface DetectedLogin {
	page_url: string;
	/** The login form; absent when only the app was recognised. */
	login_url?: string;
	method?: string;
	user_field?: string;
	pass_field?: string;
	extra?: string[];
	token?: boolean;
	app: KnownApp | null;
	notes: string[] | null;
}
