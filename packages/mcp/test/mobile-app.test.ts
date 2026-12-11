import { describe, expect, it } from 'vitest';
import { FRAMEWORK_INFO, MOBILE_APP_MESSAGE } from '../src/catalog.js';
import { DocsStore } from '../src/docs-store.js';
import { SERVER_INSTRUCTIONS } from '../src/overview.js';
import { buildSetupGuide } from '../src/setup-guide.js';
import { docsSiteFetch } from './docs-site.js';
import { connect } from './helpers.js';

const store = new DocsStore({ fetch: docsSiteFetch().fn });

describe('mobile apps', () => {
  it('the message says it is not public, needs a paid licence, and who to ask', () => {
    expect(MOBILE_APP_MESSAGE).toContain('not public yet');
    expect(MOBILE_APP_MESSAGE).toContain('paid licence');
    expect(MOBILE_APP_MESSAGE).toContain('https://layermetry.com/contact?plan=enterprise');
  });

  it('the server instructions check for a mobile app before any web framework', () => {
    const mobile = SERVER_INSTRUCTIONS.indexOf('react-native or expo');
    expect(mobile).toBeGreaterThan(-1);
    expect(mobile).toBeLessThan(SERVER_INSTRUCTIONS.indexOf('check Next.js before React'));
  });

  it('a React Native app is not recognised as a React website', () => {
    for (const id of ['react-19', 'react-18'] as const) {
      expect(FRAMEWORK_INFO[id].detect).toContain('"react-native"');
    }
  });

  it('the guides a mobile app could be mistaken for say stop before the install step', async () => {
    for (const framework of ['react-19', 'react-18', 'javascript'] as const) {
      const { text } = await buildSetupGuide(store, framework, 'both');
      expect(text.indexOf('Stop if this is a mobile app')).toBeGreaterThan(-1);
      expect(text.indexOf('Stop if this is a mobile app')).toBeLessThan(text.indexOf('## 1. Install the package'));
    }
  });

  it('asking for a React Native guide, or for the options, gives the mobile answer', async () => {
    const { client } = await connect();
    try {
      const guide = await client.callTool({ name: 'get_setup_guide', arguments: { framework: 'react-native', editor: 'both' } }).catch((e: unknown) => ({ error: String(e) }));
      expect(JSON.stringify(guide)).toContain('not public yet');
      const options = await client.callTool({ name: 'list_options', arguments: {} });
      expect(JSON.stringify(options)).toContain('not public yet');
    } finally {
      await client.close();
    }
  });
});
