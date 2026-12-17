import { describe, expect, it } from 'vitest';
import type { App } from './apps';
import { connectPrompt } from './connectPrompt';

const app = (oidc: object): App => ({
	id: '1', name: 'Lookout', url: 'https://lookout.home.lan', color: '#007aff', icon: null, protocol: 'oidc', sort: 0, created_at: '',
	config: { oidc: { client_id: 'cid', redirect_uris: ['https://lookout.home.lan/auth/callback'], ...oidc } }
});

describe('connectPrompt', () => {
	it('names the registered addresses and leaves the secret to the person', () => {
		const p = connectPrompt('https://keystone.home.lan', app({ logout_uris: ['https://lookout.home.lan/'] }));
		expect(p).toContain('OIDC_ISSUER=https://keystone.home.lan\nOIDC_CLIENT_ID=cid\nOIDC_CLIENT_SECRET=<');
		expect(p).toContain('https://lookout.home.lan/auth/callback');
		expect(p).toContain('post_logout_redirect_uri=https://lookout.home.lan/');
	});
	it('has no secret for an app without a server', () => {
		expect(connectPrompt('https://k.lan', app({ public: true }))).not.toContain('OIDC_CLIENT_SECRET');
	});
});
