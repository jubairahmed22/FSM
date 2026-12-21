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

describe('[NOT-001] staff notifications and the delivery log', () => {
  const visitEvent = (eventId: string, payload: Record<string, unknown>): DomainEventJob => ({
    eventId,
    eventType: 'visit.staff_email_requested',
    organizationId: '0190a0a0-0000-7000-8000-000000000001',
    aggregateType: 'visit',
    aggregateId: '0190a0a0-0000-7000-8000-000000000003',
    occurredAt: new Date().toISOString(),
    schemaVersion: 1,
    payload: {
      to: 'tess@example.test',
      kind: 'assigned',
      organizationDisplayName: 'Acme',
      jobNumber: 'J-0001',
      jobTitle: 'Boiler <service>',
      location: 'Home',
      when: 'Monday, 4 May 2026, 09:00 – 11:00',
      recipientName: 'Tess',
      visitUrl: 'http://localhost:3000/field/visits/x',
      messageId: '0190a0a0-0000-7000-8000-000000000009',
      ...payload,
    },
  });

  it('[SCH-002] emails the technician and records the message as sent', async () => {
    const sent: OutgoingEmail[] = [];
    const outcomes: unknown[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({
        mailer: { send: async (m) => void sent.push(m) },
        redis,
        recordDelivery: async (_e, id, outcome) => void outcomes.push({ id, ...outcome }),
      }),
    );
    await process({
      data: visitEvent(`evt-${Date.now()}-${Math.random()}`, {}),
    } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Acme: You were put on a visit for J-0001 Boiler <service>.');
    expect(sent[0]!.text).toContain('When: Monday, 4 May 2026, 09:00 – 11:00');
    expect(sent[0]!.html).toContain('Boiler &#60;service&#62;');
    expect(sent[0]!.text).toContain('Open the visit: http://localhost:3000/field/visits/x');
    expect(sent[0]!.html).toContain('Open visit');
    expect(outcomes).toEqual([{ id: '0190a0a0-0000-7000-8000-000000000009', status: 'sent' }]);
  });

  it('records a failure without the address, then sent once a retry works', async () => {
    let attempts = 0;
    const outcomes: { status: string; error?: string }[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({
        mailer: {
          send: async () => {
            attempts += 1;
            if (attempts === 1) throw new Error('mailbox tess@example.test unavailable');
          },
        },
        redis,
        recordDelivery: async (_e, _id, outcome) => void outcomes.push(outcome),
      }),
    );
    const job = {
      data: visitEvent(`evt-${Date.now()}-${Math.random()}`, { kind: 'cancelled' }),
    } as unknown as Job<DomainEventJob>;
    await expect(process(job)).rejects.toThrow('unavailable');
    await process(job);
    expect(outcomes).toEqual([
      { status: 'failed', error: 'mailbox [address] unavailable' },
      { status: 'sent' },
    ]);
  });

  it('[NOT-002] customer visit email carries no staff link', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({ mailer: { send: async (m) => void sent.push(m) }, redis }),
    );
    const event = visitEvent(`evt-${Date.now()}-${Math.random()}`, {
      kind: 'rescheduled',
      recipientName: undefined,
      jobUrl: undefined,
    });
    await process({
      data: { ...event, eventType: 'visit.customer_email_requested' },
    } as unknown as Job<DomainEventJob>);
    expect(sent[0]!.subject).toBe('Acme: Your visit has a new time.');
    expect(sent[0]!.text).not.toContain('/app/');
  });

  it('[NOT-002] sends the day-before reminder with the time and place', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({ mailer: { send: async (m) => void sent.push(m) }, redis }),
    );
    const event = visitEvent(`evt-${Date.now()}-${Math.random()}`, {
      kind: 'reminder',
      recipientName: undefined,
      jobUrl: undefined,
    });
    await process({
      data: { ...event, eventType: 'visit.customer_email_requested' },
    } as unknown as Job<DomainEventJob>);
    expect(sent[0]!.subject).toBe('Acme: A reminder: your visit is tomorrow.');
    expect(sent[0]!.text).toContain('When: ');
    expect(sent[0]!.text).toContain('Where: ');
  });

  it('[JOB-002] shows the customer instructions staff made shareable, escaped', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({ mailer: { send: async (m) => void sent.push(m) }, redis }),
    );
    const send = (kind: string) =>
      process({
        data: {
          ...visitEvent(`evt-${Date.now()}-${Math.random()}`, {
            kind,
            recipientName: undefined,
            jobUrl: undefined,
            instructions: 'Park on the drive.\nThe dog is <friendly>.',
          }),
          eventType: 'visit.customer_email_requested',
        },
      } as unknown as Job<DomainEventJob>);
    await send('scheduled');
    expect(sent[0]!.text).toContain('Notes for your visit:\nPark on the drive.');
    expect(sent[0]!.html).toContain('Park on the drive.<br>The dog is &#60;friendly&#62;.');
    // A cancelled visit needs no directions.
    await send('cancelled');
    expect(sent[1]!.text).not.toContain('Park on the drive');
  });
});

describe('[REQ-006] request acknowledgement consumer', () => {
  const ackEvent = (eventId: string): DomainEventJob => ({
    eventId,
    eventType: 'request.acknowledgement_requested',
    organizationId: '0190a0a0-0000-7000-8000-000000000001',
    aggregateType: 'request',
    aggregateId: '0190a0a0-0000-7000-8000-000000000003',
    occurredAt: new Date().toISOString(),
    schemaVersion: 1,
    payload: {
      to: 'casey@example.test',
      organizationDisplayName: 'Acme',
      customerName: 'Casey <Customer>',
      requestNumber: 'R-0007',
      title: 'Leaking tap',
      preferredDate: 'Monday, 4 May 2026',
      preferredWindow: 'Morning',
      preferencesUrl: 'http://localhost:3000/portal/email-preferences#tok',
      messageId: '0190a0a0-0000-7000-8000-000000000010',
    },
  });

  it('sends one escaped acknowledgement per event, even when the event is redelivered', async () => {
    const sent: OutgoingEmail[] = [];
    const outcomes: unknown[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({
        mailer: { send: async (m) => void sent.push(m) },
        redis,
        recordDelivery: async (_e, id, outcome) => void outcomes.push({ id, ...outcome }),
      }),
    );
    const event = ackEvent(`evt-${Date.now()}-${Math.random()}`);
    await process({ data: event } as unknown as Job<DomainEventJob>);
    await process({ data: event } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Acme: we received your request R-0007');
    expect(sent[0]!.text).toContain('Preferred time: Monday, 4 May 2026, Morning');
    expect(sent[0]!.html).toContain('Casey &#60;Customer&#62;');
    expect(sent[0]!.text).not.toContain('/app/');
    // CRM-005: every customer service email carries their own preferences link.
    expect(sent[0]!.text).toContain(
      'Change your preferences: http://localhost:3000/portal/email-preferences#tok',
    );
    expect(sent[0]!.html).toContain('href="http://localhost:3000/portal/email-preferences#tok"');
    expect(outcomes).toEqual([
      { id: '0190a0a0-0000-7000-8000-000000000010', status: 'sent' },
      { id: '0190a0a0-0000-7000-8000-000000000010', status: 'sent' },
    ]);
  });
});

describe('[CUS-005] portal sign-in consumer', () => {
  it('sends one link per customer account, escaped, once per event', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({
        mailer: { send: async (m) => void sent.push(m) },
        redis,
        recordDelivery: async () => undefined,
      }),
    );
    const event: DomainEventJob = {
      eventId: `evt-${Date.now()}-${Math.random()}`,
      eventType: 'portal.sign_in_requested',
      organizationId: '0190a0a0-0000-7000-8000-000000000001',
      aggregateType: 'portal_sign_in',
      aggregateId: '0190a0a0-0000-7000-8000-000000000004',
      occurredAt: new Date().toISOString(),
      schemaVersion: 1,
      payload: {
        to: 'casey@example.test',
        organizationDisplayName: 'Acme',
        links: [
          {
            customerName: 'Casey <Home>',
            url: 'http://localhost:3000/portal/account/acme/verify?token=a',
          },
          {
            customerName: 'Casey Ltd',
            url: 'http://localhost:3000/portal/account/acme/verify?token=b',
          },
        ],
        expiresMinutes: 20,
        messageId: '0190a0a0-0000-7000-8000-000000000011',
      },
    };
    await process({ data: event } as unknown as Job<DomainEventJob>);
    await process({ data: event } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Sign in to Acme');
    expect(sent[0]!.text).toContain('expires in 20 minutes');
    expect(sent[0]!.text).toContain(
      'Casey Ltd: http://localhost:3000/portal/account/acme/verify?token=b',
    );
    expect(sent[0]!.html).toContain('Sign in as Casey &#60;Home&#62;');
  });
});

describe('[VIS-030] review request consumer', () => {
  it('sends the same direct review link once, with no gating or incentive wording', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({
        mailer: { send: async (m) => void sent.push(m) },
        redis,
        recordDelivery: async () => undefined,
      }),
    );
    const event: DomainEventJob = {
      eventId: `evt-${Date.now()}-${Math.random()}`,
      eventType: 'review.request_email_requested',
      organizationId: '0190a0a0-0000-7000-8000-000000000001',
      aggregateType: 'job',
      aggregateId: '0190a0a0-0000-7000-8000-000000000003',
      occurredAt: new Date().toISOString(),
      schemaVersion: 1,
      payload: {
        to: 'casey@example.test',
        organizationDisplayName: 'Acme',
        customerName: 'Casey <Customer>',
        reviewUrl: 'https://reviews.example.test/acme',
        preferencesUrl: 'http://localhost:3000/portal/email-preferences#tok',
        messageId: '0190a0a0-0000-7000-8000-000000000011',
      },
    };
    await process({ data: event } as unknown as Job<DomainEventJob>);
    await process({ data: event } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Acme: would you review our work?');
    expect(sent[0]!.text).toContain('Leave a review: https://reviews.example.test/acme');
    expect(sent[0]!.html).toContain('href="https://reviews.example.test/acme"');
    expect(sent[0]!.html).toContain('Casey &#60;Customer&#62;');
    expect(sent[0]!.text).toContain('whatever your experience was');
    for (const banned of [/happy/i, /satisf/i, /discount/i, /reward/i, /5[- ]star/i, /gift/i]) {
      expect(sent[0]!.text).not.toMatch(banned);
    }
    expect(sent[0]!.text).toContain(
      'Change your preferences: http://localhost:3000/portal/email-preferences#tok',
    );
  });
});

describe('[FIN-007] refund update consumer', () => {
  it('asks an approver once, escaped, and tells the requester when a refund fails', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({
        mailer: { send: async (m) => void sent.push(m) },
        redis,
        recordDelivery: async () => undefined,
      }),
    );
    const base = {
      eventType: 'refund.update_email_requested',
      organizationId: '0190a0a0-0000-7000-8000-000000000001',
      aggregateType: 'invoice',
      aggregateId: '0190a0a0-0000-7000-8000-000000000004',
      occurredAt: new Date().toISOString(),
      schemaVersion: 1,
    };
    const payload = {
      to: 'olive@example.test',
      organizationDisplayName: 'Acme',
      recipientName: 'Olive <Owner>',
      invoiceNumber: 'INV-0007',
      amount: '400.00',
      currency: 'USD',
      requestedByName: 'Fin Finance',
      invoiceUrl: 'http://localhost:3000/app/invoices/0190a0a0-0000-7000-8000-000000000004',
      messageId: '0190a0a0-0000-7000-8000-000000000012',
    };
    const approval: DomainEventJob = {
      ...base,
      eventId: `evt-${Date.now()}-${Math.random()}`,
      payload: { ...payload, event: 'approval_needed', detail: 'Job <cancelled>' },
    };
    await process({ data: approval } as unknown as Job<DomainEventJob>);
    await process({ data: approval } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Refund of USD 400.00 on INV-0007 needs your approval');
    expect(sent[0]!.text).toContain('Fin Finance asked to refund USD 400.00 on invoice INV-0007.');
    expect(sent[0]!.html).toContain('Job &#60;cancelled&#62;');
    expect(sent[0]!.html).toContain('Olive &#60;Owner&#62;');

    const failed: DomainEventJob = {
      ...base,
      eventId: `evt-${Date.now()}-${Math.random()}`,
      payload: {
        ...payload,
        event: 'failed',
        requestedByName: null,
        detail: "The customer's card has expired or was cancelled.",
      },
    };
    await process({ data: failed } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.subject).toBe('Refund of USD 400.00 on INV-0007 did not go through');
    expect(sent[1]!.text).toContain('the customer has not been paid back');
    expect(sent[1]!.text).toContain("The customer's card has expired or was cancelled.");
  });
});

describe('[FIN-006] [NOT-001] payment receipt, payment alert and new request consumers', () => {
  it('sends each once, escaped', async () => {
    const sent: OutgoingEmail[] = [];
    const process = createDomainEventProcessor(
      logger,
      createHandlers({
        mailer: { send: async (m) => void sent.push(m) },
        redis,
        recordDelivery: async () => undefined,
      }),
    );
    const base = {
      organizationId: '0190a0a0-0000-7000-8000-000000000001',
      aggregateType: 'invoice',
      aggregateId: '0190a0a0-0000-7000-8000-000000000004',
      occurredAt: new Date().toISOString(),
      schemaVersion: 1,
    };
    const money = {
      organizationDisplayName: 'Acme <Heating>',
      invoiceNumber: 'INV-0009',
      title: 'Boiler <service>',
      amount: '£25.00',
      method: 'Cash',
      receivedOn: '4 March 2030',
      balance: '£35.00',
      paidInFull: false,
    };
    const receipt: DomainEventJob = {
      ...base,
      eventId: `evt-${Date.now()}-${Math.random()}`,
      eventType: 'payment.receipt_email_requested',
      payload: { ...money, to: 'paula@example.test', customerName: 'Paula <Payer>' },
    };
    await process({ data: receipt } as unknown as Job<DomainEventJob>);
    await process({ data: receipt } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Acme <Heating>: payment received for invoice INV-0009');
    expect(sent[0]!.text).toContain('Still to pay: £35.00');
    expect(sent[0]!.html).toContain('Paula &#60;Payer&#62;');
    expect(sent[0]!.html).not.toContain('<service>');

    await process({
      data: {
        ...base,
        eventId: `evt-${Date.now()}-${Math.random()}`,
        eventType: 'payment.received_email_requested',
        payload: {
          ...money,
          to: 'olive@example.test',
          recipientName: 'Olive',
          customerName: 'Paula Payer',
          paidInFull: true,
          balance: '£0.00',
          invoiceUrl: 'http://localhost:3000/app/invoices/0190a0a0-0000-7000-8000-000000000004',
        },
      },
    } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.subject).toBe('Paula Payer paid £25.00 on invoice INV-0009');
    expect(sent[1]!.text).toContain('The invoice is now paid in full.');

    await process({
      data: {
        ...base,
        aggregateType: 'request',
        eventId: `evt-${Date.now()}-${Math.random()}`,
        eventType: 'request.received_email_requested',
        payload: {
          to: 'olive@example.test',
          organizationDisplayName: 'Acme',
          recipientName: 'Olive',
          requestNumber: 'REQ-0003',
          title: 'Radiator <cold>',
          customerName: 'Robin',
          customerEmail: 'robin@example.test',
          customerPhone: '',
          requestUrl: 'http://localhost:3000/app/requests/0190a0a0-0000-7000-8000-000000000005',
        },
      },
    } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(3);
    expect(sent[2]!.subject).toBe('New web request REQ-0003 from Robin');
    expect(sent[2]!.text).not.toContain('Phone:');
    expect(sent[2]!.html).toContain('Radiator &#60;cold&#62;');

    await process({
      data: {
        ...base,
        aggregateType: 'quote',
        eventId: `evt-${Date.now()}-${Math.random()}`,
        eventType: 'quote.approval_email_requested',
        payload: {
          to: 'olive@example.test',
          organizationDisplayName: 'Acme',
          recipientName: 'Olive',
          requesterName: 'Dee',
          quoteNumber: 'Q-0007',
          title: 'Boiler <large>',
          total: '£1,500.00',
          quoteUrl: 'http://localhost:3000/app/quotes/0190a0a0-0000-7000-8000-000000000006',
        },
      },
    } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(4);
    expect(sent[3]!.subject).toBe('Approval needed: quote Q-0007, Boiler <large>');
    expect(sent[3]!.text).toContain('Dee asked you to approve quote Q-0007 (£1,500.00)');
    expect(sent[3]!.html).toContain('Boiler &#60;large&#62;');

    await process({
      data: {
        ...base,
        aggregateType: 'project',
        eventId: `evt-${Date.now()}-${Math.random()}`,
        eventType: 'collaborator.comment_email_requested',
        payload: {
          to: 'cleo@partner.test',
          organizationDisplayName: 'Acme',
          recipientName: 'Cleo',
          projectName: 'Roof <north>',
          collaborationUrl:
            'http://localhost:3000/collaborate/0190a0a0-0000-7000-8000-000000000007',
        },
      },
    } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(5);
    expect(sent[4]!.subject).toBe('New comments on Roof <north>');
    expect(sent[4]!.text).toContain('/collaborate/0190a0a0-0000-7000-8000-000000000007');
    expect(sent[4]!.html).toContain('Roof &#60;north&#62;');

    await process({
      data: {
        ...base,
        aggregateType: 'project',
        eventId: `evt-${Date.now()}-${Math.random()}`,
        eventType: 'collaborator.reply_email_requested',
        payload: {
          to: 'olive@example.test',
          organizationDisplayName: 'Acme',
          recipientName: 'Olive',
          collaboratorName: 'Cleo',
          projectName: 'Roof',
          excerpt: 'Flashing <loose> here',
          projectUrl: 'http://localhost:3000/app/projects/0190a0a0-0000-7000-8000-000000000008',
        },
      },
    } as unknown as Job<DomainEventJob>);
    expect(sent).toHaveLength(6);
    expect(sent[5]!.subject).toBe('Cleo commented on Roof');
    expect(sent[5]!.text).toContain('Flashing <loose> here');
    expect(sent[5]!.html).toContain('Flashing &#60;loose&#62; here');
  });
});
