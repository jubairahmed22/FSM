import { describe, expect, it } from 'vitest';
import { normalizeEmbedOrigin, showcasePlace, showcasePublishRefusal } from './showcases.js';

const ok = {
  archived: false,
  consent: 'granted' as const,
  jobStatus: 'completed',
  approvedItems: 2,
  approvedItemsNotReady: 0,
};

describe('[VIS-029] showcase publishing rules', () => {
  it('publishes only with consent, a completed job and ready approved photos', () => {
    expect(showcasePublishRefusal(ok)).toBeNull();
    expect(showcasePublishRefusal({ ...ok, jobStatus: null })).toBeNull();
    expect(showcasePublishRefusal({ ...ok, archived: true })).toBe('archived');
    for (const consent of ['not_recorded', 'declined', 'withdrawn'] as const) {
      expect(showcasePublishRefusal({ ...ok, consent })).toBe('no_consent');
    }
    expect(showcasePublishRefusal({ ...ok, jobStatus: 'in_progress' })).toBe('job_not_completed');
    expect(showcasePublishRefusal({ ...ok, approvedItems: 0 })).toBe('no_approved_items');
    expect(showcasePublishRefusal({ ...ok, approvedItemsNotReady: 1 })).toBe('item_not_ready');
  });

  it('shows at most the town and region, and nothing unless chosen', () => {
    const where = { city: 'Leeds', region: 'West Yorkshire' };
    expect(showcasePlace('hidden', where)).toBeNull();
    expect(showcasePlace('city', where)).toBe('Leeds, West Yorkshire');
    expect(showcasePlace('city', { city: 'Leeds', region: ' ' })).toBe('Leeds');
    expect(showcasePlace('city', null)).toBeNull();
  });
});

describe('[VIS-029] portfolio embed sites', () => {
  it('accepts bare https origins and local testing only', () => {
    expect(normalizeEmbedOrigin('https://example.com')).toBe('https://example.com');
    expect(normalizeEmbedOrigin(' https://Shop.Example.co.uk/ ')).toBe(
      'https://shop.example.co.uk',
    );
    expect(normalizeEmbedOrigin('https://example.com:8443')).toBe('https://example.com:8443');
    expect(normalizeEmbedOrigin('http://localhost:3000')).toBe('http://localhost:3000');
    for (const bad of [
      '',
      'example.com',
      'http://example.com',
      'https://example.com/gallery',
      'https://*.example.com',
      'https://example.com?x=1',
      'https://user:pw@example.com',
      "https://example.com 'unsafe-inline'",
      'https://example.com;script-src *',
      'https://intranet',
      'javascript:alert(1)',
    ]) {
      expect(normalizeEmbedOrigin(bad), bad).toBeNull();
    }
  });
});
