import { v7 } from 'uuid';

/** Opaque, time-ordered identifier (UUIDv7) used for every primary key. */
export const newId = (): string => v7();
