# LSR website API

Greta's existing `SimgridModule` serves a read-only website feed from its server-side GridOS connection. The browser never receives the GridOS bearer token. The contract for all five routes, including nullable fields and error responses, is in [website-api.openapi.json](website-api.openapi.json). No Swagger UI is exposed.

## Routes and example

| GET route | Response |
| --- | --- |
| `/api/v1/simgrid/championships` | Championship array with nested races |
| `/api/v1/simgrid/championships/:id` | One championship; 404 for an unknown or invalid ID |
| `/api/v1/simgrid/events` | Races across championships, sorted by start time |
| `/api/v1/simgrid/events/:id` | One race; 404 for an unknown or invalid ID |
| `/api/v1/simgrid/calendar` | Future races that have not ended |

Example championship response (illustrative values):

```json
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
    { "id": 7, "championshipId": 42, "name": "Spa", "track": "Spa", "startsAt": "2027-01-01T18:00:00.000Z", "ended": false }
  ]
}
```

Absent optional GridOS values become `null`; description, class and session fields are not invented. Dates are ISO 8601 UTC. An empty collection returns `[]`.

## Synchronization and website use

`SimgridService` starts a fetch on initialization and Nest's existing scheduler refreshes it every five minutes. A refresh reads the GridOS championship collection and the existing detail route when a collection item has no `races` array. The complete response is validated and published as one immutable in-memory snapshot. Refreshes cannot overlap. Readers see the previous snapshot during a refresh or after a failure. Until the first successful refresh, the endpoints return 503. A restart clears the snapshot.

The website can request `GET /api/v1/simgrid/calendar` and `GET /api/v1/simgrid/championships` on page load and periodically while open. It should show a temporary-unavailable state on 503. Successful responses allow 60 seconds of browser caching. The public endpoints accept 60 requests per client IP per minute; 429 and 503 responses use `Cache-Control: no-store`. The feed itself makes at most 15 GridOS requests per minute, reserving some of the documented 20/minute limit for Greta's other calls. Large collections may take longer than five minutes to refresh; the next scheduled run will skip while one is in progress. Existing bot calls also use GridOS and must be monitored against the shared quota.

```js
const response = await fetch(`${gretaBaseUrl}/api/v1/simgrid/calendar`);
if (!response.ok) throw new Error(`Calendar unavailable (${response.status})`);
const calendar = await response.json();
```

## Deployment decisions for Carsten

The repository starts a plain HTTP Nest server on `BOT_PORT`. Its Windows deployment guide uses a local HTTP health URL. No production reverse proxy, HTTPS termination, public Greta URL, or upstream rate limiter is documented here. Confirm these before rollout:

1. **Reachability and HTTPS:** Confirm Greta's public HTTPS URL and whether TLS ends at a reverse proxy. A browser calling Greta directly needs HTTPS; a same-origin website backend proxy can keep Greta private.
2. **CORS ownership:** `LSR_WEBSITE_ORIGIN` is an optional GitHub Actions production variable containing the official website's exact HTTPS origin. Set it only if the browser calls Greta directly and Greta should emit CORS headers. Leave it unset if a reverse proxy owns CORS or the website uses a same-origin backend proxy. Do not configure conflicting CORS policies in both places. Greta always emits `Vary: Origin` on these routes.
3. **Client IPs and rate limiting:** By default, Express uses the direct peer IP, so users behind one reverse proxy may share the 60/minute limit. If a single known proxy forwards requests, set the optional `GRETA_TRUSTED_PROXY_IP` production variable to that proxy's exact IP. Greta then trusts forwarded client IPs only from that peer. Confirm the proxy appends or replaces `X-Forwarded-For` correctly and blocks direct public access to Greta's HTTP port. Alternatively, enforce a per-client limit at the proxy and review whether Greta's application limit needs adjustment.
4. **GridOS:** Keep existing `SIMGRID__URL` and `SIMGRID__TOKEN` server-side secrets. Verify that `v1/championships` returns the expected `data` and `pagination.total_count` collection for the LSR token and includes all relevant championships. The existing bot code expects the `v1/championships/:id` detail and nested race shape; the collection response could not be checked with production credentials here. Do not publish the feed until this check succeeds.

No production variable or reverse proxy was changed by this PR. No new package, database table, or CMS is needed.
