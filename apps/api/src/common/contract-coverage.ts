import type { INestApplication } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import type { RouteContract } from '@fsm/contracts';
import { CONTRACT_METADATA } from './contract.js';

/**
 * Fails startup unless every HTTP handler is bound with @Contract and every registered contract
 * has a handler. This keeps the OpenAPI document, the access rules and the running API in step.
 */
export function assertContractCoverage(app: INestApplication, routes: readonly RouteContract[]) {
  const discovery = app.get(DiscoveryService);
  const scanner = app.get(MetadataScanner);
  const problems: string[] = [];
  const implemented = new Set<string>();

  for (const wrapper of discovery.getControllers()) {
    const instance = wrapper.instance as Record<string, unknown> | undefined;
    if (!instance) continue;
    const prototype = Object.getPrototypeOf(instance) as object;
    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = (prototype as Record<string, unknown>)[name] as object;
      if (Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
      const route = Reflect.getMetadata(CONTRACT_METADATA, handler) as RouteContract | undefined;
      if (!route) {
        problems.push(`${wrapper.name}.${name} is a route handler without @Contract`);
      } else if (implemented.has(route.operationId)) {
        problems.push(`${route.operationId} is implemented more than once`);
      } else {
        implemented.add(route.operationId);
      }
    }
  }
  for (const route of routes) {
    if (!implemented.has(route.operationId)) {
      problems.push(
        `${route.operationId} (${route.method.toUpperCase()} ${route.path}) has no handler`,
      );
    }
  }
  const registered = new Set(routes.map((r) => r.operationId));
  for (const id of implemented) {
    if (!registered.has(id))
      problems.push(`${id} is implemented but missing from the route registry`);
  }
  if (problems.length > 0) {
    throw new Error(`Contract coverage check failed:\n  - ${problems.join('\n  - ')}`);
  }
}
