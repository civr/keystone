import type { ProtocolForm } from './protocols';

/**
 * Ready-made app settings: pick one, enter the app's address, and the
 * protocol, redirect URIs and tile address follow. `hint` says what it
 * does; `steps` what to do in the app itself, shown once the app is saved.
 */
export interface AppTemplate {
	id: string;
	name: string;
	color: string;
	hint: string;
	steps?: string[];
	/** The tile's address from the app's base address. */
	tile?: (base: string) => string;
	apply: (base: string, f: ProtocolForm) => void;
}

const host = (base: string) => {
	try {
		return new URL(base).hostname;
	} catch {
		return '';
	}
};

const oidc = (redirect: (b: string) => string) => (base: string, f: ProtocolForm) => {
	f.protocol = 'oidc';
	f.oidc.redirect_uris = redirect(base);
};

/** Radarr 7, Sonarr 5 and later have their own OpenID Connect sign-in. */
const arr = (id: string, name: string, color: string, since: number): AppTemplate => ({
	id,
	name,
	color,
	hint: `For ${name} ${since} or newer, opened over https. Older: choose “Vault” under Sign-in and press “Find automatically”.`,
	steps: [
		'Fill in “E-mail address” under “Owner’s account in the app” above and save. This is the one person who may sign in.',
		`In ${name}: Settings › General › Security. Authentication: OIDC. Authentication Required: Enabled.`,
		'OIDC Authority is the issuer below. Copy the client ID and secret too, and keep the scopes as they are.',
		'OIDC User is the same e-mail address. Save and restart.',
		'Phone apps and other tools keep using the API key.'
	],
	apply: (b, f) => {
		f.protocol = 'oidc';
		f.oidc.redirect_uris = `${b}/signin-oidc`;
		f.oidc.logout_uris = `${b}/signout-callback-oidc`;
	}
});

export const TEMPLATES: AppTemplate[] = [
	{
		id: 'app',
		name: 'My own app',
		color: '#007aff',
		hint: 'For an app you build yourself. After saving you get a prompt for Claude that builds Keystone sign-in into it.',
		apply: (b, f) => {
			f.protocol = 'oidc';
			f.oidc.redirect_uris = `${b}/auth/callback`;
			f.oidc.logout_uris = `${b}/`;
		}
	},
	{
		id: 'jellyfin',
		name: 'Jellyfin',
		color: '#00a4dc',
		hint: 'Sign in to Jellyfin with your Keystone username and password, on the TV and phone apps too.',
		steps: [
			'In Jellyfin: Dashboard › Plugins. Install “LDAP Authentication” and restart.',
			'LDAP server and port: the server below. Turn on Secure LDAP and Skip SSL verification (Keystone signs its own certificate).',
			'Bind user and base DN: the values below, with the bind password.',
			'Search filter (objectClass=inetOrgPerson), search attributes uid, uid attribute uid, username attribute uid.',
			'Keep one local Jellyfin administrator, for when Keystone is down.'
		],
		apply: (_b, f) => {
			f.protocol = 'ldap';
			f.ldap.slug = 'jellyfin';
		}
	},
	arr('radarr', 'Radarr', '#ffc230', 7),
	arr('sonarr', 'Sonarr', '#35c5f4', 5),
	{
		id: 'sabnzbd',
		name: 'SABnzbd',
		color: '#f5a623',
		hint: 'SABnzbd has no single sign-on, so Keystone fills in its login with each person’s own SABnzbd login from their vault. Keystone and SABnzbd must share a domain and both use https.',
		apply: (b, f) => {
			f.protocol = 'vault';
			f.vault.mode = 'form';
			f.vault.login_url = `${b}/login/`;
		}
	},
	{
		id: 'homeassistant',
		name: 'Home Assistant',
		color: '#18bcf2',
		hint: 'Uses the “OpenID Connect/SSO” integration from HACS. The phone app works with it as well.',
		steps: [
			'In HACS install “OpenID Connect/SSO Authentication” (christiaangoossens/hass-oidc-auth) and restart Home Assistant.',
			'Settings › Devices & services › Add integration. Enter the client ID and discovery address below; there is no secret.',
			'To keep your own Home Assistant user, turn on automatic user linking, sign in once, and turn it off again. The usernames must match.',
			'New people in the Keystone group “admins” become administrators.',
			'Keep the normal Home Assistant login, for when Keystone is down.'
		],
		tile: (b) => `${b}/auth/oidc/welcome`,
		apply: (b, f) => {
			f.protocol = 'oidc';
			f.oidc.public = true;
			f.oidc.redirect_uris = `${b}/auth/oidc/callback`;
		}
	},
	{
		id: 'proxmox',
		name: 'Proxmox VE',
		color: '#e57000',
		hint: 'Proxmox signs you in with Keystone through an OpenID Connect realm. Use the address you open Proxmox with, port included (often :8006).',
		steps: [
			'Sign in to Proxmox as root@pam. Datacenter › Permissions › Realms › Add › OpenID Connect Server.',
			'Issuer URL, Client ID and Client Key: copy them from below (the client secret is the key). Realm: keystone. Username claim: username. Turn on Autocreate Users.',
			'Sign out, choose the realm “keystone” on the login page and sign in once. You have no rights yet.',
			'As root@pam: Datacenter › Permissions › Add › User Permission. Path /, your user (for example thijs@keystone), role Administrator.',
			'Keep root@pam with its own password, for when Keystone is down.'
		],
		apply: (b, f) => {
			f.protocol = 'oidc';
			// Proxmox sends the page's origin (with port, no path) as its redirect.
			f.oidc.redirect_uris = URL.canParse(b) ? new URL(b).origin : b;
		}
	},
	{
		id: 'paloalto',
		name: 'Palo Alto',
		color: '#fa582d',
		hint: 'Administrators sign in to the firewall’s web page with Keystone (SAML). SSH keeps its own login.',
		steps: [
			'Keep a local administrator with its own password. Without it you are locked out when Keystone is down.',
			'Download the IdP metadata below. On the firewall: Device › Server Profiles › SAML Identity Provider › Import. Turn off “Validate Identity Provider Certificate”, as Keystone signs its own.',
			'Device › Authentication Profile › Add: type SAML, that server profile, username attribute “username”. Under Advanced allow your users.',
			'Device › Administrators › Add: the same username as in Keystone, with this authentication profile. Commit.',
			'On the firewall’s login page choose “Use Single Sign-On”. The clocks may differ by at most a minute.',
			'After replacing the SAML key in Keystone, import the metadata again.'
		],
		apply: (b, f) => {
			// PAN-OS names itself with the port, also when it is the default one.
			const sp = `https://${host(b)}:443/SAML20/SP`;
			f.protocol = 'saml';
			f.saml.entity_id = sp;
			f.saml.acs_url = `${sp}/ACS`;
		}
	},
	{
		id: 'grafana',
		name: 'Grafana',
		color: '#f46800',
		hint: 'In grafana.ini enable [auth.generic_oauth] with the client ID and secret, and the issuer’s authorize, token and userinfo addresses.',
		apply: oidc((b) => `${b}/login/generic_oauth`)
	},
	{
		id: 'nextcloud',
		name: 'Nextcloud',
		color: '#0082c9',
		hint: 'Install “OpenID Connect user backend” (user_oidc) and register a provider with Keystone’s discovery address.',
		apply: oidc((b) => `${b}/apps/user_oidc/code`)
	},
	{
		id: 'gitea',
		name: 'Gitea / Forgejo',
		color: '#609926',
		hint: 'Site administration › Authentication sources › Add › OAuth2 › OpenID Connect, named “keystone”.',
		apply: oidc((b) => `${b}/user/oauth2/keystone/callback`)
	},
	{
		id: 'portainer',
		name: 'Portainer',
		color: '#13bef9',
		hint: 'Settings › Authentication › OAuth › Custom with Keystone’s authorize, token and userinfo addresses.',
		apply: oidc((b) => b)
	},
	{
		id: 'nimbus',
		name: 'Project Nimbus',
		color: '#5856d6',
		hint: 'In Nimbus: Settings › Sign-in › generic OIDC with Keystone’s address, the client ID and secret.',
		apply: oidc((b) => `${b}/api/auth/sso/callback`)
	},
	{
		id: 'bastion',
		name: 'Bastion',
		color: '#1d1d1f',
		hint: 'In Bastion: Admin › Keystone (SAML), with Keystone’s IdP metadata address.',
		apply: (b, f) => {
			f.protocol = 'saml';
			f.saml.entity_id = `${b}/api/auth/saml/metadata`;
			f.saml.acs_url = `${b}/api/auth/saml/acs`;
		}
	},
	{
		id: 'router',
		name: 'Router or NAS',
		color: '#8e8e93',
		hint: 'Keystone keeps the username and password; set “Sign in for me” with the login form’s address if the page is a classic form.',
		apply: (_b, f) => {
			f.protocol = 'vault';
		}
	}
];
