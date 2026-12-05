# LSR website API

Greta exposes a read-only public feed for the LSR website. The website calls Greta at runtime, so schedule changes do not require a website rebuild. The GridOS bearer token stays in Greta's existing `simgrid__token` configuration and is never sent to browsers.

## Routes

All routes use `GET` and are under Greta's existing HTTP server:

| Route | Response |
| --- | --- |
| `/api/v1/championships` | Array of championships, including races |
| `/api/v1/championships/:id` | One championship, or 404 |
| `/api/v1/events` | Races across championships, sorted by start time |
| `/api/v1/events/:id` | One race, or 404 |
| `/api/v1/calendar` | Future races that have not ended |

Example response from `/api/v1/championships` (illustrative values):

```json
[
  {
    "id": 42,
    "name": "Midweek League",
    "game": "Assetto Corsa Competizione",
    "startDate": "2027-01-01T18:00:00.000Z",
    "endDate": null,
    "image": null,
    "url": "https://www.thesimgrid.com/championships/42",
    "registrationOpen": true,
    "roundCount": 1,
    "races": [
      {
        "id": 7,
        "championshipId": 42,
        "name": "Spa",
        "track": "Spa",
        "startsAt": "2027-01-01T18:00:00.000Z",
        "ended": false
      }
    ]
  }
]
```

Fields that are absent in GridOS are `null`; undocumented description, class, and session details are not invented. `events` and `calendar` return race objects in the same shape as `races`. All dates are ISO 8601 UTC. An empty collection returns `[]`.

## Data flow and refresh

Greta uses its existing `SimgridHttpConfig` with its server-side bearer token. The feed requests the championship collection, then uses the existing championship detail route for any collection item without a `races` array. The list is cached in memory for five minutes and concurrent website requests share a refresh. On a GridOS failure, Greta serves the last good list for another minute. Before any successful fetch, it returns HTTP 503. A restart clears the in-memory cache.

The website can fetch `/api/v1/calendar` and `/api/v1/championships` on page load and periodically while open. It should show a retry or temporary-unavailable state on 503. Responses allow browser caching for 60 seconds. Greta accepts at most 60 requests per IP per minute on these routes, and limits its own feed refresh to 15 GridOS requests per minute. Existing bot calls also consume GridOS quota, so operators should monitor the combined traffic.

## Configuration and deployment

Set the GitHub Actions **production variable** `LSR_WEBSITE_ORIGIN` to the official website's exact HTTPS origin (for example `https://example.com`, with no path or trailing slash). It is serialized into Greta's deployed environment. When absent, Greta does not emit a cross-origin allow header; same-origin and server-to-server requests still work. Do not put a GridOS token into website JavaScript. No new package, database table, or CMS is required.

Greta's existing `SIMGRID__URL` and `SIMGRID__TOKEN` deployment secrets remain required. The bot must be publicly reachable over HTTPS for a browser-hosted website to call these endpoints. Keep any existing private webhook routes protected as before. If a reverse proxy handles CORS, configure it consistently with the application response.

## GridOS validation before deployment

The repository's existing bot code verifies the `v1/championships/:id` detail response and its nested `races`. The collection request uses `v1/championships` with `limit` and `offset` and expects GridOS's documented `data` and `pagination.total_count` wrapper. The public OpenAPI file was inaccessible from this development environment, and no production token was used. Carsten should verify this collection route and wrapper with Greta's actual GridOS account before deployment. If that token cannot list all LSR championships, the collection route or token permissions must be adjusted. No events should be published from this API until that check succeeds.
