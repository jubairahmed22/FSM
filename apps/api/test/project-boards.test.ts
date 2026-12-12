import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

type Board = {
  id: string;
  version: number;
  columns: { id: string; name: string; count: number }[];
  cards: { columnId: string; position: number; project: { id: string; name: string } }[];
};

const minutesFromNow = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
/** Project names per column, in order. */
const layout = (b: Board) =>
  Object.fromEntries(
    b.columns.map((c) => [
      c.name,
      b.cards.filter((k) => k.columnId === c.id).map((k) => k.project.name),
    ]),
  );

describe('[VIS-014] project boards', () => {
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

  it('places, moves and removes projects on columns; columns with cards cannot be removed', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const tara = await owner.addMember('technician', 'Tara Tech');
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Bo', lastName: 'Ard' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '5 Beam St', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Loft insulation' })
        .expect(201)
    ).body;
    await owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(h)
      .send({
        startAt: minutesFromNow(60),
        endAt: minutesFromNow(120),
        assigneeIds: [tara.userId],
        override: { reason: 'Test window' },
      })
      .expect(201);
    const loft = job.project.id as string;
    const make = async (name: string) =>
      (
        await owner.agent
          .post('/api/v1/projects')
          .set(h)
          .send({ name, customerId: customer.id })
          .expect(201)
      ).body.id as string;
    const porch = await make('Porch');
    const shed = await make('Shed');

    let board: Board = (
      await owner.agent.post('/api/v1/project-boards').set(h).send({ name: 'Pipeline' }).expect(201)
    ).body;
    expect(board.columns.map((c) => c.name)).toEqual(['To do', 'In progress', 'Done']);
    await owner.agent.post('/api/v1/project-boards').set(h).send({ name: 'pipeline' }).expect(409);
    const [todo, doing, done] = board.columns.map((c) => c.id) as [string, string, string];
    const place = async (projectId: string, columnId: string, position?: number) =>
      (
        await owner.agent
          .post(`/api/v1/project-boards/${board.id}/cards`)
          .set(h)
          .send({ projectId, columnId, position })
          .expect(200)
      ).body as Board;

    await place(loft, todo);
    await place(porch, todo);
    board = await place(shed, todo, 0);
    expect(layout(board)).toEqual({
      'To do': ['Shed', 'J-0001 · Loft insulation', 'Porch'],
      'In progress': [],
      Done: [],
    });
    board = await place(loft, doing);
    board = await place(porch, doing, 0);
    expect(layout(board)).toEqual({
      'To do': ['Shed'],
      'In progress': ['Porch', 'J-0001 · Loft insulation'],
      Done: [],
    });
    // Reordering within a column keeps one card per project.
    board = await place(porch, doing, 5);
    expect(layout(board)['In progress']).toEqual(['J-0001 · Loft insulation', 'Porch']);

    // The technician sees only the assigned project on the board, and cannot move cards.
    const techBoard: Board = (
      await tara.agent.get(`/api/v1/project-boards/${board.id}`).set(h).expect(200)
    ).body;
    expect(techBoard.cards.map((c) => c.project.name)).toEqual(['J-0001 · Loft insulation']);
    expect(techBoard.columns.map((c) => c.count)).toEqual([0, 1, 0]);
    await tara.agent
      .post(`/api/v1/project-boards/${board.id}/cards`)
      .set(h)
      .send({ projectId: loft, columnId: done })
      .expect(403);

    // Columns: a column with cards cannot be removed; rename, reorder and add keep cards.
    const blocked = await owner.agent
      .patch(`/api/v1/project-boards/${board.id}`)
      .set(h)
      .send({
        columns: [
          { id: doing, name: 'Doing' },
          { id: done, name: 'Done' },
        ],
        version: board.version,
      })
      .expect(409);
    expect(blocked.body.code).toBe('column_not_empty');
    board = (
      await owner.agent
        .patch(`/api/v1/project-boards/${board.id}`)
        .set(h)
        .send({
          name: 'Sales pipeline',
          columns: [
            { id: doing, name: 'On site' },
            { id: todo, name: 'Booked' },
            { name: 'Invoiced' },
            { id: done, name: 'Done' },
          ],
          version: board.version,
        })
        .expect(200)
    ).body;
    expect(layout(board)).toEqual({
      'On site': ['J-0001 · Loft insulation', 'Porch'],
      Booked: ['Shed'],
      Invoiced: [],
      Done: [],
    });
    const stale = await owner.agent
      .patch(`/api/v1/project-boards/${board.id}`)
      .set(h)
      .send({ name: 'Old', version: board.version - 1 })
      .expect(409);
    expect(stale.body.code).toBe('edit_conflict');
    const foreign = await owner.agent
      .post(`/api/v1/project-boards/${board.id}/cards`)
      .set(h)
      .send({ projectId: shed, columnId: '01890000-0000-7000-8000-000000000000' })
      .expect(404);
    expect(foreign.body.code).toBe('column_not_found');

    // Remove a card; list counts follow.
    board = (
      await owner.agent
        .delete(`/api/v1/project-boards/${board.id}/cards/${porch}`)
        .set(h)
        .expect(200)
    ).body;
    expect(layout(board)['On site']).toEqual(['J-0001 · Loft insulation']);
    const listed = (await owner.agent.get('/api/v1/project-boards').set(h).expect(200)).body.data;
    expect(listed[0].columns.map((c: { count: number }) => c.count)).toEqual([1, 1, 0, 0]);

    // Archived boards keep their cards but refuse changes until restored.
    const archived: Board = (
      await owner.agent
        .post(`/api/v1/project-boards/${board.id}/archive`)
        .set(h)
        .send({ version: board.version })
        .expect(200)
    ).body;
    expect(archived.cards).toHaveLength(2);
    const refused = await owner.agent
      .post(`/api/v1/project-boards/${board.id}/cards`)
      .set(h)
      .send({ projectId: porch, columnId: done })
      .expect(409);
    expect(refused.body.code).toBe('board_archived');
    expect((await owner.agent.get('/api/v1/project-boards').set(h).expect(200)).body.data).toEqual(
      [],
    );
    await owner.agent
      .post(`/api/v1/project-boards/${board.id}/restore`)
      .set(h)
      .send({ version: archived.version })
      .expect(200);

    // Card changes are on each project's timeline; reorders within a column are not.
    const timeline = (
      await owner.agent.get(`/api/v1/projects/${porch}/activity`).set(h).expect(200)
    ).body.data;
    expect(
      timeline
        .map((e: { body: string }) => e.body)
        .filter((a: string) => a.startsWith('project.board_')),
    ).toEqual([
      'project.board_card_removed',
      'project.board_card_moved',
      'project.board_card_added',
    ]);
    const { rows } = await sql.query<{ action: string }>(
      `select action from audit_events where organization_id = $1 and action like 'project_board.%'
         order by id`,
      [owner.organizationId],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'project_board.created',
      'project_board.updated',
      'project_board.archived',
      'project_board.restored',
    ]);
  });
});
