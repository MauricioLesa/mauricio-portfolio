import { PATH_METADATA } from '@nestjs/common/constants.js';
import type { INestApplicationContext } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { ROUTE_ACCESS } from './permission.decorators.js';

/** Every route handler, as `Controller.method`, that declares neither public access, a session nor a permission (FR-033, SC-001).
 * Checks the controller's own methods; an inherited handler is still refused by the guard at runtime. */
export function findUndeclaredRoutes(app: INestApplicationContext): string[] {
  const undeclared: string[] = [];
  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as (new (...args: never[]) => unknown) | undefined;
      if (typeof controller !== 'function') continue;
      const classAccess: unknown = Reflect.getMetadata(ROUTE_ACCESS, controller);
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler: unknown = (controller.prototype as Record<string, unknown>)[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        if (Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
        if (classAccess === undefined && Reflect.getMetadata(ROUTE_ACCESS, handler) === undefined) undeclared.push(`${controller.name}.${name}`);
      }
    }
  }
  return undeclared;
}
