import { pino } from 'pino';
import { afterAll, describe, expect, it } from 'vitest';
import { createHandlers, createDomainEventProcessor } from '../src/consumers.js';
import type { OutgoingEmail } from '../src/email/mailer.js';
import { createRedis, type DomainEventJob } from '../src/queues.js';
import type { Job } from 'bullmq';

const logger = pino({ level: 'silent' });
const redis = createRedis(process.env.REDIS_URL ?? 'redis://localhost:6379');
afterAll(() => redis.disconnect());

function invitationEvent(eventId: string): DomainEventJob {
  return {
    eventId,
    eventType: 'invitation.email_requested',
    organizationId: '0190a0a0-0000-7000-8000-000000000001',
    aggregateType: 'invitation',
    aggregateId: '0190a0a0-0000-7000-8000-000000000002',
    occurredAt: new Date().toISOString(),
    schemaVersion: 1,
    payload: {
      to: 'dana@example.test',
      organizationDisplayName: 'Acme <Heating>',
      inviterName: 'Olive Owner',
      roleName: 'Dispatcher',
      expiresAt: '2030-01-08T10:00:00.000Z',
      acceptUrl: 'http://localhost:3000/invite#abc',
    },
  };
}

describe('[ORG-003] invitation email consumer', () => {
  it('sends one escaped email per event, even when the event is redelivered', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({ mailer: { send: async (m) => void sent.push(m) }, redis }),
    );
    const event = invitationEvent(`evt-${Date.now()}-${Math.random()}`);
    await process({ data: event } as Job<DomainEventJob>);
    await process({ data: event } as Job<DomainEventJob>);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'dana@example.test',
      subject: 'Olive Owner invited you to Acme <Heating>',
    });
    expect(sent[0]!.text).toContain('http://localhost:3000/invite#abc');
    expect(sent[0]!.html).toContain('Acme &#60;Heating&#62;');
    expect(sent[0]!.html).not.toContain('<Heating>');
  });

  it('lets a failed send be retried', async () => {
    let attempts = 0;
    const process = createDomainEventProcessor(
      logger,
      createHandlers({
        mailer: {
          send: async () => {
            attempts += 1;
            if (attempts === 1) throw new Error('smtp down');
          },
        },
        redis,
      }),
    );
    const job = {
      data: invitationEvent(`evt-${Date.now()}-${Math.random()}`),
    } as Job<DomainEventJob>;
    await expect(process(job)).rejects.toThrow('smtp down');
    await process(job);
    expect(attempts).toBe(2);
  });

  it('rejects a malformed payload instead of sending', async () => {
    const process = createDomainEventProcessor(
      logger,
      createHandlers({ mailer: { send: async () => {} }, redis }),
    );
    const event: DomainEventJob = {
      ...invitationEvent(`evt-${Date.now()}`),
      payload: { to: 'nope' },
    };
    await expect(process({ data: event } as Job<DomainEventJob>)).rejects.toThrow();
  });
});

describe('[QUO-003] quote email consumer', () => {
  it('emails the customer link once, escaped, without internal data', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({ mailer: { send: async (m) => void sent.push(m) }, redis }),
    );
    const event: DomainEventJob = {
      ...invitationEvent(`evt-${Date.now()}-${Math.random()}`),
      eventType: 'quote.email_requested',
      aggregateType: 'quote',
      payload: {
        to: 'quinn@example.test',
        organizationDisplayName: 'Acme <Heating>',
        quoteNumber: 'Q-0007',
        title: 'New boiler',
        total: '$1,250.00',
        expiryDate: '2030-01-31',
        viewUrl: 'http://localhost:3000/portal/quote#tok',
        linkId: '0190a0a0-0000-7000-8000-000000000003',
      },
    };
    await process({ data: event } as Job<DomainEventJob>);
    await process({ data: event } as Job<DomainEventJob>);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'quinn@example.test',
      subject: 'Quote Q-0007 from Acme <Heating>',
    });
    expect(sent[0]!.text).toContain('http://localhost:3000/portal/quote#tok');
    expect(sent[0]!.html).toContain('Acme &#60;Heating&#62;');
  });

  it('[VIS-019] emails a share link without the passcode', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({ mailer: { send: async (m) => void sent.push(m) }, redis }),
    );
    await process({
      data: {
        ...invitationEvent(`evt-${Date.now()}-${Math.random()}`),
        eventType: 'share.email_requested',
        aggregateType: 'share_link',
        payload: {
          to: 'pat@example.test',
          organizationDisplayName: 'Acme <Roofing>',
          title: 'Roof photos',
          kind: 'gallery',
          expiresAt: '2030-02-01T10:00:00.000Z',
          hasPasscode: true,
          viewUrl: 'http://localhost:3000/share#tok',
        },
      },
    } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Acme <Roofing> shared photos with you: Roof photos');
    expect(sent[0]!.text).toContain('http://localhost:3000/share#tok');
    expect(sent[0]!.text).toContain('until 2030-02-01');
    expect(sent[0]!.text).toContain('passcode they gave you');
    expect(sent[0]!.html).toContain('Acme &#60;Roofing&#62;');
  });
});
