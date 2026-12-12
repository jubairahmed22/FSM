import { describe, expect, it } from 'vitest';
import { ROLE_TEMPLATES } from './roles.js';
import {
  isPrivateAddress,
  isWebhookSuccess,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  webhookRetryDelayMs,
  webhookUrlProblem,
} from './webhooks.js';

describe('webhooks (VIS-032)', () => {
  it('labels every subscribable event', () => {
    expect(Object.keys(WEBHOOK_EVENT_LABELS).sort()).toEqual([...WEBHOOK_EVENT_TYPES].sort());
  });

  it('backs off exponentially with bounded jitter', () => {
    expect(webhookRetryDelayMs(1, () => 0.5)).toBe(30_000);
    expect(webhookRetryDelayMs(2, () => 0.5)).toBe(120_000);
    expect(webhookRetryDelayMs(3, () => 0)).toBe(Math.round(480_000 * 0.8));
    expect(webhookRetryDelayMs(3, () => 1)).toBe(Math.round(480_000 * 1.2));
    expect(webhookRetryDelayMs(20, () => 0.5)).toBe(6 * 60 * 60 * 1000);
  });

  it('treats only 2xx as success', () => {
    expect(isWebhookSuccess(200)).toBe(true);
    expect(isWebhookSuccess(204)).toBe(true);
    expect(isWebhookSuccess(301)).toBe(false);
    expect(isWebhookSuccess(500)).toBe(false);
    expect(isWebhookSuccess(null)).toBe(false);
  });

  it('recognises private and loopback addresses', () => {
    for (const host of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      '[::1]',
      'fd00::1',
      '::ffff:10.0.0.1',
      '100.64.0.1',
    ]) {
      expect(isPrivateAddress(host), host).toBe(true);
    }
    for (const host of ['8.8.8.8', '172.32.0.1', 'example.com', '2606:4700::1111']) {
      expect(isPrivateAddress(host), host).toBe(false);
    }
  });

  it('validates endpoint URLs', () => {
    const strict = { allowInsecure: false };
    expect(webhookUrlProblem('https://hooks.example.com/fsm', strict)).toBeNull();
    expect(webhookUrlProblem('not a url', strict)).toBe('invalid');
    expect(webhookUrlProblem('ftp://example.com', strict)).toBe('invalid');
    expect(webhookUrlProblem('http://hooks.example.com', strict)).toBe('https_required');
    expect(webhookUrlProblem('https://user:pw@example.com', strict)).toBe(
      'credentials_not_allowed',
    );
    expect(webhookUrlProblem('https://localhost/x', strict)).toBe('private_address');
    expect(webhookUrlProblem('https://169.254.169.254/latest', strict)).toBe('private_address');
    expect(webhookUrlProblem('http://127.0.0.1:9000/hook', { allowInsecure: true })).toBeNull();
  });

  it('gives integrations.manage to owners and admins only', () => {
    const holders = Object.values(ROLE_TEMPLATES)
      .filter((r) => r.permissions.includes('integrations.manage'))
      .map((r) => r.key);
    expect(holders.sort()).toEqual(['admin', 'owner']);
  });
});
