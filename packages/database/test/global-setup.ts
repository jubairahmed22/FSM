import type { TestProject } from 'vitest/node';
import { createTestDatabase, type TestDatabaseUrls } from '../src/testing.js';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrls: TestDatabaseUrls;
  }
}

export default async function setup(project: TestProject) {
  project.provide('databaseUrls', await createTestDatabase('fsm_test_database'));
}
