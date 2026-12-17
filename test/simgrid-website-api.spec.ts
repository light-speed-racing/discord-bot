import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HttpService } from '@nestjs/axios';
import { HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Request, Response } from 'express';
import { SimgridApiController } from '../src/simgrid/simgrid-api.controller';
import { SimgridService } from '../src/simgrid/simgrid.service';
import { RootConfig } from '../src/config/config';
import { CronExpression } from '@nestjs/schedule';

const championship = {
  id: 42,
  name: 'Midweek League',
  game_name: 'ACC',
  accepting_registrations: 1,
  image: 'https://example.com/image.jpg',
  url: 'https://www.thesimgrid.com/championships/42',
  races: [{ id: 7, race_name: 'Spa', track: 'Spa', starts_at: '2099-01-01T18:00:00Z', ended: false }],
  private_token: 'never expose this',
};

type Upstream = Record<string, unknown | (() => Promise<unknown>)>;
function feed(responses: Upstream, calls: string[] = []) {
  const service = new SimgridService({
    axiosRef: {
      async get(url: string, options?: { params?: { offset?: number } }) {
        calls.push(`${url}?offset=${options?.params?.offset ?? 0}`);
        const body = responses[`${url}?offset=${options?.params?.offset ?? 0}`] ?? responses[url];
        if (body instanceof Error) throw body;
        return { data: typeof body === 'function' ? await body() : body };
      },
    },
  } as unknown as HttpService);
  return { service, calls };
}

function collection(items: readonly unknown[], total = items.length) {
  return { data: items, pagination: { total_count: total } };
}

function controller(service: SimgridService, ip = '192.0.2.1', websiteOrigin?: string) {
  const headers: Record<string, string> = {};
  const request = { ip, headers: { 'x-forwarded-for': '203.0.113.99' } } as unknown as Request;
  const response = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
    vary: (name: string) => {
      headers.Vary = headers.Vary ? `${headers.Vary}, ${name}` : name;
    },
  } as unknown as Response;
  return { api: new SimgridApiController(service, { websiteOrigin } as RootConfig), request, response, headers };
}

describe('Simgrid website feed', () => {
  it('schedules refresh every five minutes', () => {
    const options = Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', SimgridService.prototype.refreshPublicFeed);
    assert.equal(options.cronTime, CronExpression.EVERY_5_MINUTES);
  });

  it('starts synchronization on initialization and returns 503 until the first complete snapshot', async () => {
    const { service, calls } = feed({ 'v1/championships': collection([championship]) });
    assert.throws(() => service.websiteChampionships(), ServiceUnavailableException);
    service.onModuleInit();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(service.websiteChampionships()[0].id, 42);
    assert.deepEqual(calls, ['v1/championships?offset=0']);
  });

  it('enriches collection summaries, maps races, and excludes private fields', async () => {
    const { service, calls } = feed({
      'v1/championships': collection([{ id: 42, name: 'Midweek League' }]),
      'v1/championships/42': championship,
    });
    await service.refreshPublicFeed();
    const championships = service.websiteChampionships();
    assert.equal(championships[0].registrationOpen, true);
    assert.equal(championships[0].roundCount, 1);
    assert.equal(service.websiteEvents()[0].championshipId, 42);
    assert.equal(service.websiteCalendar().length, 1);
    assert.equal(service.websiteEventById(7).name, 'Spa');
    assert.equal(service.websiteChampionshipById(42).name, 'Midweek League');
    assert.equal(JSON.stringify(championships).includes('private_token'), false);
    assert.deepEqual(calls, ['v1/championships?offset=0', 'v1/championships/42?offset=0']);
  });

  it('replaces snapshots on refresh without mutating published data or upstream objects', async () => {
    const responses: Upstream = { 'v1/championships': collection([championship]) };
    const { service } = feed(responses);
    await service.refreshPublicFeed();
    const previous = service.websiteChampionships();
    assert.ok(Object.isFrozen(previous));
    assert.ok(Object.isFrozen(previous[0]));
    assert.ok(Object.isFrozen(previous[0].races));
    assert.ok(Object.isFrozen(previous[0].races[0]));
    assert.equal(Object.isFrozen(championship), false);
    responses['v1/championships'] = collection([{ ...championship, name: 'Updated League' }]);
    await service.refreshPublicFeed();
    assert.equal(previous[0].name, 'Midweek League');
    assert.equal(service.websiteChampionships()[0].name, 'Updated League');
  });

  it('serves the previous snapshot during an in-flight refresh and skips overlapping runs', async () => {
    const responses: Upstream = { 'v1/championships': collection([championship]) };
    const { service, calls } = feed(responses);
    await service.refreshPublicFeed();
    let release: (value: unknown) => void = () => undefined;
    responses['v1/championships'] = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    const refreshing = service.refreshPublicFeed();
    await service.refreshPublicFeed();
    assert.equal(calls.length, 2);
    assert.equal(service.websiteChampionships()[0].name, 'Midweek League');
    release(collection([{ ...championship, name: 'Next League' }]));
    await refreshing;
    assert.equal(service.websiteChampionships()[0].name, 'Next League');
  });

  it('retains the last good snapshot on an upstream or validation failure', async () => {
    const responses: Upstream = { 'v1/championships': collection([championship]) };
    const { service } = feed(responses);
    await service.refreshPublicFeed();
    responses['v1/championships'] = new Error('private upstream detail');
    await service.refreshPublicFeed();
    assert.equal(service.websiteChampionships()[0].id, 42);
    responses['v1/championships'] = collection([{ id: -1, name: 'Invalid' }]);
    await service.refreshPublicFeed();
    assert.equal(service.websiteChampionships()[0].id, 42);
    responses['v1/championships'] = collection([
      { ...championship, races: [{ ...championship.races[0], starts_at: 'bad date' }] },
    ]);
    await service.refreshPublicFeed();
    assert.equal(service.websiteChampionships()[0].id, 42);
  });

  it('returns 503 after an initial failure, then recovers on a later refresh', async () => {
    const responses: Upstream = { 'v1/championships': new Error('GridOS unavailable') };
    const { service } = feed(responses);
    await service.refreshPublicFeed();
    assert.throws(() => service.websiteEvents(), ServiceUnavailableException);
    responses['v1/championships'] = collection([championship]);
    await service.refreshPublicFeed();
    assert.equal(service.websiteEvents().length, 1);
  });

  it('paginates without publishing an incomplete snapshot', async () => {
    const responses: Upstream = {
      'v1/championships?offset=0': collection([championship], 2),
      'v1/championships?offset=1': new Error('second page failed'),
    };
    const { service } = feed(responses);
    await service.refreshPublicFeed();
    assert.throws(() => service.websiteChampionships(), ServiceUnavailableException);
    responses['v1/championships?offset=1'] = collection(
      [{ ...championship, id: 43, name: 'Second', races: [{ ...championship.races[0], id: 8 }] }],
      2,
    );
    await service.refreshPublicFeed();
    assert.deepEqual(
      service.websiteChampionships().map((item) => item.id),
      [42, 43],
    );
  });

  it('paces upstream requests after fifteen calls in one minute', async () => {
    const summaries = Array.from({ length: 15 }, (_, index) => ({ id: index + 1, name: `League ${index + 1}` }));
    const responses: Upstream = { 'v1/championships': collection(summaries) };
    summaries.forEach((item) => {
      responses[`v1/championships/${item.id}`] = { ...item, races: [] };
    });
    const { service, calls } = feed(responses);
    const originalTimeout = global.setTimeout;
    const delays: number[] = [];
    global.setTimeout = ((callback: () => void, delay: number) => {
      delays.push(delay);
      queueMicrotask(callback);
      return {} as NodeJS.Timeout;
    }) as typeof setTimeout;
    try {
      await service.refreshPublicFeed();
    } finally {
      global.setTimeout = originalTimeout;
    }
    assert.equal(calls.length, 16);
    assert.equal(delays.length, 1);
    assert.ok(delays[0] > 0);
  });

  it('accepts empty and nullable fields, and rejects unknown IDs', async () => {
    const { service } = feed({ 'v1/championships': collection([{ id: 9, name: 'New', races: [] }]) });
    await service.refreshPublicFeed();
    assert.equal(service.websiteChampionships()[0].game, null);
    assert.equal(service.websiteChampionships()[0].roundCount, null);
    assert.deepEqual(service.websiteEvents(), []);
    assert.throws(() => service.websiteChampionshipById(99), NotFoundException);
    assert.throws(() => service.websiteEventById(99), NotFoundException);
  });
});

describe('Simgrid website API controller', () => {
  it('registers only five GET routes under the SimGrid namespace', () => {
    assert.equal(Reflect.getMetadata('path', SimgridApiController), 'api/v1/simgrid');
    const paths = ['championships', 'championships/:id', 'events', 'events/:id', 'calendar'];
    const methods = ['championships', 'championship', 'events', 'event', 'calendar'];
    methods.forEach((method, index) => {
      const handler = SimgridApiController.prototype[method as keyof SimgridApiController];
      assert.equal(Reflect.getMetadata('path', handler), paths[index]);
      assert.equal(Reflect.getMetadata('method', handler), 0);
    });
  });

  it('sets Vary for every origin and does not cache 503 responses', () => {
    const { service } = feed({});
    const { api, request, response, headers } = controller(service);
    assert.throws(() => api.championships(undefined, request, response), ServiceUnavailableException);
    assert.equal(headers.Vary, 'Origin');
    assert.equal(headers['Cache-Control'], 'no-store');
    assert.equal(headers['Access-Control-Allow-Origin'], undefined);
  });

  it('allows only the configured website origin and varies all responses by Origin', async () => {
    const { service } = feed({ 'v1/championships': collection([]) });
    await service.refreshPublicFeed();
    const allowed = controller(service, '192.0.2.1', 'https://lsr.example.com');
    allowed.api.events('https://lsr.example.com', allowed.request, allowed.response);
    assert.equal(allowed.headers['Access-Control-Allow-Origin'], 'https://lsr.example.com');
    assert.equal(allowed.headers.Vary, 'Origin');
    const denied = controller(service, '192.0.2.2', 'https://lsr.example.com');
    denied.api.events('https://other.example.com', denied.request, denied.response);
    assert.equal(denied.headers['Access-Control-Allow-Origin'], undefined);
    assert.equal(denied.headers.Vary, 'Origin');
  });

  it('applies a per-client limit without trusting a forwarded header itself', async () => {
    const { service } = feed({ 'v1/championships': collection([]) });
    await service.refreshPublicFeed();
    const { api, request, response, headers } = controller(service);
    for (let count = 0; count < 60; count++) api.events(undefined, request, response);
    assert.equal(headers['Cache-Control'], 'public, max-age=60');
    assert.throws(
      () => api.events(undefined, request, response),
      (error: unknown) => error instanceof HttpException && error.getStatus() === 429,
    );
    const other = controller(service, '192.0.2.2');
    api.events(undefined, other.request, other.response);
  });

  it('rejects invalid IDs with 404', async () => {
    const { service } = feed({ 'v1/championships': collection([]) });
    await service.refreshPublicFeed();
    const { api, request, response } = controller(service);
    for (const id of ['0', '-1', 'abc', '1.5', '99999999999999999999']) {
      assert.throws(() => api.championship(id, undefined, request, response), NotFoundException);
      assert.throws(() => api.event(id, undefined, request, response), NotFoundException);
    }
  });
});

describe('website OpenAPI contract', () => {
  it('documents all routes, parameters, nullable fields, arrays, and errors', () => {
    const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../docs/website-api.openapi.json'), 'utf8'));
    assert.equal(spec.openapi, '3.0.3');
    assert.deepEqual(Object.keys(spec.paths), [
      '/api/v1/simgrid/championships',
      '/api/v1/simgrid/championships/{id}',
      '/api/v1/simgrid/events',
      '/api/v1/simgrid/events/{id}',
      '/api/v1/simgrid/calendar',
    ]);
    Object.values(spec.paths).forEach((pathItem: { get: { responses: Record<string, unknown> } }) => {
      assert.ok(pathItem.get.responses['200']);
      assert.ok(pathItem.get.responses['429']);
      assert.ok(pathItem.get.responses['503']);
    });
    assert.ok(spec.paths['/api/v1/simgrid/events/{id}'].get.responses['404']);
    assert.equal(spec.components.schemas.Race.properties.startsAt.nullable, true);
    assert.equal(spec.components.schemas.Championship.properties.races.type, 'array');
    assert.equal(spec.components.parameters.Id.schema.minimum, 1);
  });
});
