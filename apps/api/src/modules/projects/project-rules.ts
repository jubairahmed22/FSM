import { workProjects, type Transaction } from '@fsm/database';

/**
 * PRD v1.1 C.1: every job has exactly one primary Work Project, created in the job's own
 * transaction so a job can never exist without its documentation space.
 */
export async function createJobProject(
  tx: Transaction,
  job: {
    organizationId: string;
    id: string;
    number: string;
    title: string;
    customerId: string;
    serviceLocationId: string;
  },
  timezone: string,
  userId: string,
): Promise<string> {
  const [row] = await tx
    .insert(workProjects)
    .values({
      organizationId: job.organizationId,
      name: `${job.number} · ${job.title}`.slice(0, 200),
      customerId: job.customerId,
      serviceLocationId: job.serviceLocationId,
      jobId: job.id,
      timezone,
      createdByUserId: userId,
    })
    .returning({ id: workProjects.id });
  return row!.id;
}
