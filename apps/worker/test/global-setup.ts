import type { TestProject } from 'vitest/node';
import { createTestDatabase, type TestDatabaseUrls } from '@fsm/database/testing';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrls: TestDatabaseUrls;
  }
}

export default async function setup(project: TestProject) {
  project.provide('databaseUrls', await createTestDatabase('fsm_test_worker'));
}
