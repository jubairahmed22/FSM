import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

/** Monday 1 March 2027; London is on GMT, so local time equals UTC. */
const MONDAY = '2027-03-01';
const at = (date: string, time: string, hours: number) => {
  const start = new Date(`${date}T${time}:00Z`);
  return {
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + hours * 3_600_000).toISOString(),
  };
};

describe('[SCH-001][SCH-002][SCH-003][SCH-004][SCH-005][TEAM-001][TEAM-002] scheduling', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );

  beforeAll(async () => {
    app = await createTestApp();
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Sam', lastName: 'Schedule' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '3 Rota St', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = async (title: string, priority = 'normal') =>
      (
        await owner.agent
          .post('/api/v1/jobs')
          .set(h)
          .send({ customerId: customer.id, serviceLocationId: location.id, title, priority })
          .expect(201)
      ).body;
    return { owner, h, job };
  }

  it('[TEAM-001][TEAM-002] edits member profiles with skills and personal working hours, audited', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const members = await s.owner.agent.get('/api/v1/members').set(s.h).expect(200);
    const tara = members.body.data.find((m: { id: string }) => m.id === tech.membershipId);
    expect(tara).toMatchObject({ jobTitle: '', skills: [], workingHours: null, version: 1 });

    const week = [1, 2, 3, 4, 5, 6, 7].map((day) => ({
      day,
      open: day <= 4,
      start: '07:00',
      end: '15:00',
    }));
    const updated = await s.owner.agent
      .patch(`/api/v1/members/${tech.membershipId}/profile`)
      .set(s.h)
      .send({
        version: 1,
        jobTitle: 'Senior engineer',
        skills: ['Gas safe', 'gas SAFE', 'Boilers'],
        workingHours: week,
      })
      .expect(200);
    expect(updated.body).toMatchObject({
      jobTitle: 'Senior engineer',
      skills: ['Gas safe', 'Boilers'],
      workingHours: week,
      version: 2,
    });
    const stale = await s.owner.agent
      .patch(`/api/v1/members/${tech.membershipId}/profile`)
      .set(s.h)
      .send({ version: 1, jobTitle: 'Lost' })
      .expect(409);
    expect(stale.body.code).toBe('version_conflict');
    const bad = await s.owner.agent
      .patch(`/api/v1/members/${tech.membershipId}/profile`)
      .set(s.h)
      .send({ version: 2, workingHours: week.map((d) => ({ ...d, end: '06:00' })) })
      .expect(422);
    expect(bad.body.errors[0].path).toMatch(/^body\.workingHours\.0/);
    await tech.agent
      .patch(`/api/v1/members/${tech.membershipId}/profile`)
      .set(s.h)
      .send({ version: 2, jobTitle: 'Boss' })
      .expect(403);

    const audit = await s.owner.agent
      .get('/api/v1/audit-events?action=membership.profile_updated')
      .set(s.h)
      .expect(200);
    expect(audit.body.data[0].metadata).toMatchObject({
      changed: ['jobTitle', 'skills', 'workingHours'],
      from: { jobTitle: '', skills: [], workingHours: null },
      to: { jobTitle: 'Senior engineer' },
    });

    // The schedule reports Friday as outside Tara's hours, though the business is open.
    const schedule = await s.owner.agent
      .get(`/api/v1/schedule?from=${MONDAY}T00:00:00Z&to=2027-03-08T00:00:00Z`)
      .set(s.h)
      .expect(200);
    expect(schedule.body.timezone).toBe('Europe/London');
    const person = schedule.body.people.find((p: { userId: string }) => p.userId === tech.userId);
    expect(person).toMatchObject({
      jobTitle: 'Senior engineer',
      skills: ['Gas safe', 'Boilers'],
      usesOrganizationHours: false,
    });
    const check = await s.owner.agent
      .post('/api/v1/schedule/conflicts')
      .set(s.h)
      .send({ ...at('2027-03-05', '09:00', 2), userIds: [tech.userId] })
      .expect(200);
    expect(check.body).toMatchObject({
      blocking: false,
      people: [
        {
          name: 'Tara Tech',
          conflicts: [
            {
              kind: 'outside_hours',
              blocking: false,
              message: 'Outside working hours (5 Mar 2027, 09:00–11:00)',
            },
          ],
        },
      ],
    });
  });

  it('[ORG-002] people without their own hours follow the business hours saved in settings', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician', 'Olu Orghours');
    const saturday = '2027-03-06';
    const conflicts = async () =>
      (
        await s.owner.agent
          .post('/api/v1/schedule/conflicts')
          .set(s.h)
          .send({ ...at(saturday, '10:00', 2), userIds: [tech.userId] })
          .expect(200)
      ).body.people[0].conflicts;

    // A new business is closed at weekends, so Saturday is outside Olu's hours.
    expect(await conflicts()).toEqual([
      expect.objectContaining({
        kind: 'outside_hours',
        message: 'Outside working hours (6 Mar 2027, 10:00–12:00)',
      }),
    ]);

    // The owner opens on Saturday mornings and writes dates year first.
    const current = await s.owner.agent.get('/api/v1/settings/business').set(s.h).expect(200);
    const {
      updatedAt: _u,
      nextDocumentNumbers: _n,
      logoUrl: _l,
      organization: { slug: _s, ...organization },
      businessHours,
      ...rest
    } = current.body;
    await s.owner.agent
      .put('/api/v1/settings/business')
      .set(s.h)
      .send({
        ...rest,
        organization,
        dateFormat: 'ymd',
        businessHours: businessHours.map((d: { day: number }) =>
          d.day === 6 ? { day: 6, open: true, start: '09:00', end: '13:00' } : d,
        ),
      })
      .expect(200);

    // 10:00–12:00 is now inside the business's hours; 12:00–14:00 runs past closing at 13:00.
    expect(await conflicts()).toEqual([]);
    const late = await s.owner.agent
      .post('/api/v1/schedule/conflicts')
      .set(s.h)
      .send({ ...at(saturday, '12:00', 2), userIds: [tech.userId] })
      .expect(200);
    expect(late.body.people[0].conflicts).toEqual([
      expect.objectContaining({
        kind: 'outside_hours',
        message: 'Outside working hours (2027-03-06 13:00–14:00)',
      }),
    ]);
    const schedule = await s.owner.agent
      .get(`/api/v1/schedule?from=${MONDAY}T00:00:00Z&to=2027-03-08T00:00:00Z`)
      .set(s.h)
      .expect(200);
    expect(
      schedule.body.people.find((p: { userId: string }) => p.userId === tech.userId),
    ).toMatchObject({ usesOrganizationHours: true });
  });

  it('[SCH-003] refuses double-bookings and time off unless overridden with a reason, audited', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const dispatcher = await s.owner.addMember('dispatcher', 'Dee Dispatch');
    const first = await s.job('Boiler service');
    const second = await s.job('Radiator leak');

    const booked = await dispatcher.agent
      .post(`/api/v1/jobs/${first.id}/visits`)
      .set(s.h)
      .send({ ...at(MONDAY, '09:00', 2), assigneeIds: [tech.userId] })
      .expect(201);
    const firstVisit = booked.body.visits[0];

    // Overlapping 10:00–12:00 is refused and explained.
    const refused = await dispatcher.agent
      .post(`/api/v1/jobs/${second.id}/visits`)
      .set(s.h)
      .send({ ...at(MONDAY, '10:00', 2), assigneeIds: [tech.userId] })
      .expect(409);
    expect(refused.body).toMatchObject({
      code: 'schedule_conflict',
      detail: `Tara Tech: Already booked on ${first.number} Boiler service (1 Mar 2027, 09:00–11:00).`,
      conflicts: [
        {
          userId: tech.userId,
          conflicts: [{ kind: 'overlap', blocking: true, visitId: firstVisit.id }],
        },
      ],
    });
    const after = await s.owner.agent.get(`/api/v1/jobs/${second.id}`).set(s.h).expect(200);
    expect(after.body.visits).toEqual([]); // nothing half-written

    // Back-to-back is fine; rescheduling a visit does not clash with itself.
    const adjacent = await dispatcher.agent
      .post(`/api/v1/jobs/${second.id}/visits`)
      .set(s.h)
      .send({ ...at(MONDAY, '11:00', 1), assigneeIds: [tech.userId] })
      .expect(201);
    const secondVisit = adjacent.body.visits[0];
    await dispatcher.agent
      .patch(`/api/v1/visits/${firstVisit.id}`)
      .set(s.h)
      .send({ version: firstVisit.version, ...at(MONDAY, '08:30', 2) })
      .expect(200);

    // Moving the second visit onto the first needs an override; dispatchers hold it.
    const moving = await dispatcher.agent
      .patch(`/api/v1/visits/${secondVisit.id}`)
      .set(s.h)
      .send({ version: secondVisit.version, ...at(MONDAY, '09:00', 1) })
      .expect(409);
    expect(moving.body.code).toBe('schedule_conflict');
    const overridden = await dispatcher.agent
      .patch(`/api/v1/visits/${secondVisit.id}`)
      .set(s.h)
      .send({
        version: secondVisit.version,
        ...at(MONDAY, '09:00', 1),
        override: { reason: 'Customer emergency, two-person job' },
      })
      .expect(200);
    expect(overridden.body.visits[0].startAt).toBe(`${MONDAY}T09:00:00.000Z`);
    const audit = await s.owner.agent
      .get('/api/v1/audit-events?action=visit.conflict_overridden')
      .set(s.h)
      .expect(200);
    expect(audit.body.data[0].metadata).toMatchObject({
      reason: 'Customer emergency, two-person job',
      visitId: secondVisit.id,
      conflicts: [
        { userId: tech.userId, conflicts: [{ kind: 'overlap', visitId: firstVisit.id }] },
      ],
    });

    // Time off blocks a new assignment; overriding needs the permission.
    const off = await dispatcher.agent
      .post('/api/v1/availability-blocks')
      .set(s.h)
      .send({
        userId: tech.userId,
        kind: 'time_off',
        title: 'Dentist',
        ...at('2027-03-02', '13:00', 2),
      })
      .expect(201);
    expect(off.body).toMatchObject({
      block: { kind: 'time_off', title: 'Dentist', user: { name: 'Tara Tech' }, cancelled: false },
      clashingVisits: [],
    });
    const third = await s.job('Tap washer');
    const unstaffed = await dispatcher.agent
      .post(`/api/v1/jobs/${third.id}/visits`)
      .set(s.h)
      .send(at('2027-03-02', '14:00', 1))
      .expect(201);
    const assign = await dispatcher.agent
      .post(`/api/v1/visits/${unstaffed.body.visits[0].id}/assignments`)
      .set(s.h)
      .send({ userId: tech.userId })
      .expect(409);
    expect(assign.body.conflicts[0].conflicts[0]).toMatchObject({
      kind: 'time_off',
      blockId: off.body.block.id,
      message: 'On time off: Dentist (2 Mar 2027, 13:00–15:00)',
    });
    const tech2 = await s.owner.addMember('technician', 'Ben Tech');
    await tech2.agent
      .post(`/api/v1/visits/${unstaffed.body.visits[0].id}/assignments`)
      .set(s.h)
      .send({ userId: tech.userId, override: { reason: 'Please' } })
      .expect(403);

    // Cancelling the time off frees the slot; cancelled entries stay listed on request.
    await dispatcher.agent
      .post(`/api/v1/availability-blocks/${off.body.block.id}/cancel`)
      .set(s.h)
      .send({ version: 1 })
      .expect(200);
    await dispatcher.agent
      .post(`/api/v1/visits/${unstaffed.body.visits[0].id}/assignments`)
      .set(s.h)
      .send({ userId: tech.userId })
      .expect(200);
    const listed = await s.owner.agent
      .get(
        `/api/v1/availability-blocks?from=2027-03-02T00:00:00Z&to=2027-03-03T00:00:00Z&includeCancelled=true`,
      )
      .set(s.h)
      .expect(200);
    expect(listed.body.data).toMatchObject([{ title: 'Dentist', cancelled: true, version: 2 }]);
    await dispatcher.agent
      .post(`/api/v1/availability-blocks/${off.body.block.id}/cancel`)
      .set(s.h)
      .send({ version: 2 })
      .expect(409);

    // A block over booked work reports the clash without moving anything.
    const blocked = await dispatcher.agent
      .post('/api/v1/availability-blocks')
      .set(s.h)
      .send({ userId: tech.userId, kind: 'block', title: 'Van MOT', ...at(MONDAY, '08:00', 4) })
      .expect(201);
    expect(blocked.body.clashingVisits.map((v: { id: string }) => v.id).sort()).toEqual(
      [firstVisit.id, secondVisit.id].sort(),
    );
    await tech.agent
      .post('/api/v1/availability-blocks')
      .set(s.h)
      .send({ userId: tech.userId, kind: 'block', title: 'Me', ...at(MONDAY, '18:00', 1) })
      .expect(403);
  });

  it('[SCH-001][SCH-004] shows the calendar range and a queue where nothing is hidden', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const bare = await s.job('No visits yet', 'urgent');
    const waiting = await s.job('Needs a slot', 'high');
    await s.owner.agent.post(`/api/v1/jobs/${waiting.id}/visits`).set(s.h).send({}).expect(201);
    const unstaffedJob = await s.job('Booked, nobody on it');
    await s.owner.agent
      .post(`/api/v1/jobs/${unstaffedJob.id}/visits`)
      .set(s.h)
      .send(at(MONDAY, '13:00', 1))
      .expect(201);
    const lateJob = await s.job('Should have happened');
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await s.owner.agent
      .post(`/api/v1/jobs/${lateJob.id}/visits`)
      .set(s.h)
      .send({
        ...at(yesterday, '09:00', 1),
        assigneeIds: [tech.userId],
        override: { reason: 'Test' },
      })
      .expect(201);
    const cancelledJob = await s.job('Called off');
    const cancelled = await s.owner.agent
      .post(`/api/v1/jobs/${cancelledJob.id}/visits`)
      .set(s.h)
      .send({ ...at(MONDAY, '15:00', 1), assigneeIds: [tech.userId] })
      .expect(201);
    await s.owner.agent
      .post(`/api/v1/visits/${cancelled.body.visits[0].id}/cancel`)
      .set(s.h)
      .send({ version: 1, reason: 'Customer away' })
      .expect(200);

    const queue = await s.owner.agent.get('/api/v1/schedule/queue').set(s.h).expect(200);
    const titles = (list: { job: { title: string } }[]) => list.map((v) => v.job.title);
    expect(titles(queue.body.unscheduled)).toEqual(['Needs a slot']);
    expect(titles(queue.body.unassigned)).toEqual(['Booked, nobody on it']);
    expect(titles(queue.body.overdue)).toEqual(['Should have happened']);
    // Urgent first; the job whose only visit was cancelled is back in the queue.
    expect(queue.body.jobsWithoutVisits.map((j: { id: string }) => j.id)).toEqual([
      bare.id,
      cancelledJob.id,
    ]);
    expect(queue.body.counts).toEqual({
      unscheduled: 1,
      unassigned: 1,
      overdue: 1,
      jobsWithoutVisits: 2,
    });

    const schedule = await s.owner.agent
      .get(`/api/v1/schedule?from=${MONDAY}T00:00:00Z&to=2027-03-02T00:00:00Z`)
      .set(s.h)
      .expect(200);
    expect(
      schedule.body.visits.map((v: { job: { title: string }; status: string }) => [
        v.job.title,
        v.status,
      ]),
    ).toEqual([
      ['Booked, nobody on it', 'scheduled'],
      ['Called off', 'cancelled'],
    ]);
    expect(schedule.body.people.map((p: { name: string }) => p.name)).toEqual([
      'Olive Owner',
      'Tara Tech',
    ]);

    const tooLong = await s.owner.agent
      .get(`/api/v1/schedule?from=${MONDAY}T00:00:00Z&to=2027-06-01T00:00:00Z`)
      .set(s.h)
      .expect(422);
    expect(tooLong.body.errors[0].path).toBe('query.to');
    await tech.agent
      .get(`/api/v1/schedule?from=${MONDAY}T00:00:00Z&to=2027-03-02T00:00:00Z`)
      .set(s.h)
      .expect(403);
  });
  it('[SCH-003] two dispatchers booking the same technician at once: exactly one wins', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const jobs = await Promise.all([s.job('Race A'), s.job('Race B'), s.job('Race C')]);
    const results = await Promise.all(
      jobs.map((j) =>
        s.owner.agent
          .post(`/api/v1/jobs/${j.id}/visits`)
          .set(s.h)
          .send({ ...at(MONDAY, '10:00', 1), assigneeIds: [tech.userId] }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });
  it('[SCH-005][PRD 17.2] another organization cannot see or cancel time off by id', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const off = await s.owner.agent
      .post('/api/v1/availability-blocks')
      .set(s.h)
      .send({ userId: tech.userId, kind: 'time_off', title: 'Leave', ...at(MONDAY, '09:00', 8) })
      .expect(201);
    const other = await setup();
    const res = await other.owner.agent
      .post(`/api/v1/availability-blocks/${off.body.block.id}/cancel`)
      .set(other.h)
      .send({ version: 1 })
      .expect(404);
    expect(res.body.code).toBe('block_not_found');
    const listed = await other.owner.agent
      .get(`/api/v1/availability-blocks?from=${MONDAY}T00:00:00Z&to=2027-03-02T00:00:00Z`)
      .set(other.h)
      .expect(200);
    expect(listed.body.data).toEqual([]);
    const check = await other.owner.agent
      .post('/api/v1/schedule/conflicts')
      .set(other.h)
      .send({ ...at(MONDAY, '09:00', 1), userIds: [tech.userId] })
      .expect(422);
    expect(check.body.errors[0].code).toBe('unknown_member');
  });
});
