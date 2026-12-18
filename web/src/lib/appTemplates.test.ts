import { describe, expect, it } from 'vitest';
import { TEMPLATES } from './appTemplates';
import { protocolError, protocolForm, protocolPayload } from './protocols';

const fill = (id: string, base: string) => {
	const f = protocolForm(null);
	TEMPLATES.find((t) => t.id === id)!.apply(base, f);
	return f;
};

describe('app templates', () => {
	it('fill in settings Keystone accepts', () => {
		for (const t of TEMPLATES) expect(protocolError(fill(t.id, 'https://app.home.lan')), t.id).toBeNull();
	});
	it('have unique ids', () => {
		expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
	});
	it('names the firewall with its port, as PAN-OS does', () => {
		for (const base of ['https://fw.home.lan', 'https://fw.home.lan:443'])
			expect(protocolPayload(fill('paloalto', base)).config.saml).toMatchObject({
				entity_id: 'https://fw.home.lan:443/SAML20/SP',
				acs_url: 'https://fw.home.lan:443/SAML20/SP/ACS'
			});
	});
	it('gives Proxmox its page origin as redirect, port kept', () => {
		expect(fill('proxmox', 'https://pve.home.lan:8006/').oidc.redirect_uris).toBe('https://pve.home.lan:8006');
	});
});
