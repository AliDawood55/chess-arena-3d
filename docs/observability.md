# Private per-replica metrics

First observability increment after the real-time integration (#31). It introduces no npm dependency or new public endpoint. The optional ARENA_METRICS_PORT environment variable enables a Prometheus text-format exporter on 127.0.0.1 only, in the same API process. Omit it to disable. Port 0 selects an ephemeral test port. Distributed staging uses 9464 inside each API container; no host mapping, NGINX proxy, or API route is added.

Inspect locally (from the project directory):

    docker compose -f compose.distributed.yaml exec -T --index 1 api node -e "fetch('http://127.0.0.1:9464/metrics').then(r=>{if(!r.ok)throw Error(String(r.status));return r.text()}).then(console.log)"

Repeat for indexes 2 and 3. This is a private operator interface, not a browser API. Exact loopback Host, no browser Origin/Fetch Metadata, no CORS, bounded connections and timeouts. Never publish or proxy this listener publicly.

Metrics: fixed-route and status-class request counts, non-stream response-duration histograms, open HTTP requests (including SSE), API admission rejection, ordinary PostgreSQL pool total/idle/waiting, SSE subscriptions and limit, listener state, notification/write counts and listener failures, process RSS/heap/uptime and lifetime p99 event-loop delay. SSE connection duration is intentionally excluded from HTTP latency histograms. The metrics scrape itself uses no database query and is not included in API counts. There are no dynamic labels, raw URLs, query strings, IPs, usernames, IDs, tokens, cookies, SQL, game positions or request bodies. Per-process counters reset on restart; p99 event-loop delay is over the lifetime of the enabled exporter, not a rolling window. Gauges are snapshots. A changed frame accepted by the writer is not proof of browser receipt.

This is the exporter foundation, not a deployed Prometheus/Grafana service or capacity claim. Add an authenticated private scrape transport/collector and retention before deploying a monitoring dashboard across hosts. Compare pool waiting, response histograms, CPU/memory and event-loop delay under multi-room workloads before deciding on PgBouncer, Redis or additional replicas.

Verification: API integration exercises the actual loopback HTTP listener, fixed labels, route/status counts, histogram accounting, authorization of the private listener and absence from the API. The Docker check reads all three actual container-local exporters and verifies no API ports are published and the gateway does not expose metrics. The full game/browser/SSE/WASM/static-delivery and failover suites remain required.

## Optional collector and dashboard

See [monitoring stack](monitoring-stack.md) for the separate private authenticated scrape transport, DNS discovery, provisioned dashboard and CI verification. The original loopback-only exporter is retained.
