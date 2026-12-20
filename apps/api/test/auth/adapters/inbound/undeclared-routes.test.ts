import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { Public } from '../../../../src/auth/adapters/inbound/http/permission.decorators.js';
import { findUndeclaredRoutes } from '../../../../src/auth/adapters/inbound/http/undeclared-routes.js';
import { startTestApp } from '../../../fakes/test-app.js';

@Controller('fixture')
class FixtureController {
  @Get('declared')
  @Public()
  declared(): string {
    return 'ok';
  }

  @Get('forgotten')
  forgotten(): string {
    return 'oops';
  }
}

@Module({ controllers: [FixtureController] })
class FixtureModule {}

describe('findUndeclaredRoutes', () => {
  it('finds no undeclared route in the app', async () => {
    const { app } = await startTestApp();
    expect(findUndeclaredRoutes(app)).toStrictEqual([]);
    await app.close();
  });

  it('names a route that declares nothing', async () => {
    const app = await NestFactory.create(FixtureModule, { logger: false });
    expect(findUndeclaredRoutes(app)).toStrictEqual(['FixtureController.forgotten']);
    await app.close();
  });
});
