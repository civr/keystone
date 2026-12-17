import type { App } from './apps';

/**
 * A ready-made assignment for Claude (or another coding assistant) to build
 * Keystone sign-in into an app of your own. The client secret is left out:
 * it goes into the app's environment by hand, not into a chat.
 */
export function connectPrompt(issuer: string, app: App): string {
	const o = app.config?.oidc;
	if (!o) return '';
	const signedOut = o.logout_uris?.[0];
	const uris = (label: string, list: string[]) => `- ${label}: ${list.join(' , ')}`;
	const env = [`OIDC_ISSUER=${issuer}`, `OIDC_CLIENT_ID=${o.client_id}`];
	if (!o.public) env.push('OIDC_CLIENT_SECRET=<I fill this in myself; never put it in code, git or a reply>');
	env.push('OIDC_ADMIN_GROUP=admins');
	return `Make "${app.name}" sign in with Keystone, my own OpenID Connect provider. Keystone becomes the only way to sign in: the app keeps no passwords and has no registration page.

Settings (read them from the environment, and add them to the example env file):
${env.join('\n')}

Registered in Keystone, exactly like this:
${uris('Redirect URI', o.redirect_uris)}
${signedOut ? uris('After signing out', o.logout_uris!) : '- After signing out: nothing registered, so Keystone shows its own sign-in page'}
If the app needs another address, tell me so I can add it in Keystone.

How it must work:
1. Use a well-known, maintained OIDC library for this stack. Do not write the protocol or token checks yourself. Load the endpoints from OIDC_ISSUER/.well-known/openid-configuration.
2. Authorization code flow with PKCE (S256), state and nonce. Scopes: openid profile email groups.
3. ${
		o.public
			? 'This app has no server, so there is no client secret. Keep tokens in memory, not in localStorage. If the app does have an API, that API must check the token on every request.'
			: 'The server does the code exchange (client_secret_basic). After that the app uses its own session in an HttpOnly, Secure, SameSite=Lax cookie; tokens never reach the browser.'
	}
4. Check the ID token: signature (JWKS), iss, aud, exp and nonce.
5. Recognise a person by the "sub" claim, never by e-mail or username, because those can change. Create the account at the first sign-in. Show "name", "preferred_username" and "email".
6. "groups" is a list of group names. Someone in OIDC_ADMIN_GROUP is an admin in the app; everyone else is a normal user. Update this at every sign-in and check it on the server.
7. Without a session, a page sends the browser straight to Keystone and returns to that page afterwards. An API call answers 401.
8. Signing out ends the app's session and then sends the browser to the end_session_endpoint with id_token_hint${signedOut ? ` and post_logout_redirect_uri=${signedOut}` : ''}.
9. Close every route that is not meant to be public, and list the routes you leave open.

Does the app already have users? Do not delete or link them by yourself: first tell me how you would move them over.
Finish with tests for a visitor without a session, a normal user and an admin, and tell me which environment variables I have to set.`;
}
