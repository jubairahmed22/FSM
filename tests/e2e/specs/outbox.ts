import pg from 'pg';

/**
 * Reads the invitation link the worker would email. E2E runs without SMTP, so the test reads the
 * queued email from the outbox as the schema owner (row-level security does not apply to it).
 */
export async function invitationLinkFor(email: string): Promise<string> {
  const client = new pg.Client({
    connectionString:
      process.env.E2E_DATABASE_URL ?? 'postgres://fsm_migrator:fsm_migrator_dev@localhost:5432/fsm',
  });
  await client.connect();
  try {
    const { rows } = await client.query<{ url: string }>(
      `select payload->>'acceptUrl' as url from outbox_events
       where event_type = 'invitation.email_requested' and payload->>'to' = $1
       order by id desc limit 1`,
      [email],
    );
    if (!rows[0]) throw new Error(`no invitation email queued for ${email}`);
    return new URL(rows[0].url).hash;
  } finally {
    await client.end();
  }
}

/** The customer quote link queued for `email` (QUO-003), as the fragment-bearing URL path. */
export async function quoteLinkFor(email: string): Promise<string> {
  const client = new pg.Client({
    connectionString:
      process.env.E2E_DATABASE_URL ?? 'postgres://fsm_migrator:fsm_migrator_dev@localhost:5432/fsm',
  });
  await client.connect();
  try {
    const { rows } = await client.query<{ url: string }>(
      `select payload->>'viewUrl' as url from outbox_events
       where event_type = 'quote.email_requested' and payload->>'to' = $1
       order by id desc limit 1`,
      [email],
    );
    if (!rows[0]) throw new Error(`no quote email queued for ${email}`);
    const url = new URL(rows[0].url);
    return `${url.pathname}${url.hash}`;
  } finally {
    await client.end();
  }
}

/** The customer invoice link queued for `email` (CUS-002), as the fragment-bearing URL path. */
export async function invoiceLinkFor(email: string): Promise<string> {
  const client = new pg.Client({
    connectionString:
      process.env.E2E_DATABASE_URL ?? 'postgres://fsm_migrator:fsm_migrator_dev@localhost:5432/fsm',
  });
  await client.connect();
  try {
    const { rows } = await client.query<{ url: string }>(
      `select payload->>'viewUrl' as url from outbox_events
       where event_type = 'invoice.email_requested' and payload->>'to' = $1
       order by id desc limit 1`,
      [email],
    );
    if (!rows[0]) throw new Error(`no invoice email queued for ${email}`);
    const url = new URL(rows[0].url);
    return `${url.pathname}${url.hash}`;
  } finally {
    await client.end();
  }
}

/** The email-preferences link in the latest customer service email queued for `email` (CRM-005). */
export async function preferencesLinkFor(email: string): Promise<string> {
  const client = new pg.Client({
    connectionString:
      process.env.E2E_DATABASE_URL ?? 'postgres://fsm_migrator:fsm_migrator_dev@localhost:5432/fsm',
  });
  await client.connect();
  try {
    const { rows } = await client.query<{ url: string }>(
      `select payload->>'preferencesUrl' as url from outbox_events
       where payload->>'preferencesUrl' is not null and payload->>'to' = $1
       order by id desc limit 1`,
      [email],
    );
    if (!rows[0]) throw new Error(`no service email queued for ${email}`);
    const url = new URL(rows[0].url);
    return `${url.pathname}${url.hash}`;
  } finally {
    await client.end();
  }
}

/** The first customer-portal sign-in link queued for `email` at `slug` (CUS-005), as a path. */
export async function portalLinkFor(email: string, slug: string): Promise<string> {
  const client = new pg.Client({
    connectionString:
      process.env.E2E_DATABASE_URL ?? 'postgres://fsm_migrator:fsm_migrator_dev@localhost:5432/fsm',
  });
  await client.connect();
  try {
    const { rows } = await client.query<{ url: string }>(
      `select payload->'links'->0->>'url' as url from outbox_events
       where event_type = 'portal.sign_in_requested' and payload->>'to' = $1
         and payload->'links'->0->>'url' like $2
       order by id desc limit 1`,
      [email, `%/portal/account/${slug}/verify?%`],
    );
    if (!rows[0]) throw new Error(`no portal sign-in email queued for ${email}`);
    const url = new URL(rows[0].url);
    return url.pathname + url.search;
  } finally {
    await client.end();
  }
}

/** The project collaborator invitation link queued for `email` (VIS-020), as its fragment. */
export async function collaboratorLinkFor(email: string): Promise<string> {
  const client = new pg.Client({
    connectionString:
      process.env.E2E_DATABASE_URL ?? 'postgres://fsm_migrator:fsm_migrator_dev@localhost:5432/fsm',
  });
  await client.connect();
  try {
    const { rows } = await client.query<{ url: string }>(
      `select payload->>'acceptUrl' as url from outbox_events
       where event_type = 'collaborator.invitation_email_requested' and payload->>'to' = $1
       order by id desc limit 1`,
      [email],
    );
    if (!rows[0]) throw new Error(`no collaborator invitation queued for ${email}`);
    return new URL(rows[0].url).hash;
  } finally {
    await client.end();
  }
}
