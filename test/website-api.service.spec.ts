import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpService } from '@nestjs/axios';
import { ServiceUnavailableException } from '@nestjs/common';
import { WebsiteApiService } from '../src/website-api/website-api.service';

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

function service(responses: Record<string, unknown>, calls: string[]) {
  return new WebsiteApiService({
    axiosRef: {
      async get(path: string) {
        calls.push(path);
        const body = responses[path];
        if (body instanceof Error) throw body;
        return { data: body };
      },
    },
  } as unknown as HttpService);
}

describe('WebsiteApiService', () => {
  it('enriches collection summaries with existing championship detail and excludes private fields', async () => {
    const calls: string[] = [];
    const feed = service(
      {
        'v1/championships': { data: [{ id: 42, name: 'Midweek League' }], pagination: { total_count: 1 } },
        'v1/championships/42': championship,
      },
      calls,
    );
    const championships = await feed.championships();
    assert.equal(championships[0].registrationOpen, true);
    assert.equal(championships[0].roundCount, 1);
    assert.equal((await feed.events())[0].championshipId, 42);
    assert.equal((await feed.calendar()).length, 1);
    assert.equal((await feed.eventById(7)).name, 'Spa');
    assert.equal((await feed.championshipById(42)).name, 'Midweek League');
    assert.equal(JSON.stringify(championships).includes('private_token'), false);
    assert.deepEqual(calls, ['v1/championships', 'v1/championships/42']);
  });

  it('handles an empty collection', async () => {
    const feed = service({ 'v1/championships': { data: [], pagination: { total_count: 0 } } }, []);
    assert.deepEqual(await feed.championships(), []);
    assert.deepEqual(await feed.events(), []);
  });

  it('serves the last good response during an upstream failure', async () => {
    const responses: Record<string, unknown> = {
      'v1/championships': { data: [championship], pagination: { total_count: 1 } },
    };
    const feed = service(responses, []);
    assert.equal((await feed.championships()).length, 1);
    responses['v1/championships'] = new Error('unavailable');
    (feed as unknown as { cache: { expiresAt: number } }).cache.expiresAt = 0;
    assert.equal((await feed.championships()).length, 1);
  });

  it('returns a safe 503 when GridOS is unavailable before the first load', async () => {
    const feed = service({ 'v1/championships': new Error('secret token') }, []);
    await assert.rejects(
      feed.championships(),
      (error: unknown) => error instanceof ServiceUnavailableException && !error.message.includes('secret token'),
    );
  });
});
