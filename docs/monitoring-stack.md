# Optional private Prometheus/Grafana staging stack

This builds on the private exporter in PR #33. The standard distributed stack is unchanged unless the monitoring overlay is supplied. Prometheus and Grafana are pinned to version tags v3.17.0 and 13.4.0 respectively. See upstream release notes and verify image digests and security advisories before production deployment.

- The original loopback exporter remains on 9464, inaccessible from other containers. An optional authenticated scrape endpoint binds only the API interface in 172.30.43.0/24 on port 9465. It is disabled without a secret file, refuses production mode, uses constant-time token comparison, exact Host, no browser Origin/Fetch Metadata, bounded connections and no raw player data. There is no public mapping or game-gateway route.
- Prometheus discovers API replicas via Docker DNS A records and retains only the monitoring subnet. No Docker socket, database credential or arbitrary container discovery. A shared random bearer is mounted only into API and Prometheus. Prometheus is on monitoring and dashboard networks; Grafana is only on the dashboard network, not backend/monitoring. Grafana is published on host loopback 3001 only. Sign-up and anonymous access are disabled, no default password is supplied, telemetry and update checks are disabled. Data source and overview dashboard are provisioned from read-only files.
- The 5s scrape, 7d/256 MB TSDB retention settings and container limits are local starting budgets, not total disk caps or capacity guarantees. Alert rules are visible in Prometheus; no Alertmanager or external notification delivery is configured. Service discovery can remove stopped targets instead of showing a permanently down target. Healthy-target count is not a desired-replica count.
- This is local staging: HTTP bearer traffic is confined to the trusted Docker network, not TLS; container/host administrators remain trusted. Do not expose Prometheus or Grafana to the Internet. For cross-host collection use TLS/authenticated transport, secret management, access review and supported image/security patch policies. The dashboard network permits ordinary Docker networking; it is not a production tenant boundary.

## Start on Windows

After #33 and this PR are integrated and verified, ensure the generated GLBs and current API image are available. Back up the distributed database before changing the deployment. From the repository:

    $env:ARENA_MONITORING_SECRET_DIR = node apps/api/scripts/monitoring-secrets.mjs "$HOME\arena-monitoring-secrets"
    docker compose -f compose.distributed.yaml -f compose.monitoring.yaml up -d --build --scale api=3 --wait

The secret generator prints a new directory, not credentials. Keep that directory outside the repo, with private host ACLs (on POSIX the unique directory has mode 0700; readable files are needed for non-root Compose containers). Restrict Windows directory access and disk access. Reuse the same directory for later starts, not newly generated passwords against an existing Grafana data volume. Changing the secret file does not reset the already initialized Grafana admin password; use documented operator password rotation. Restart API/Prometheus as needed when rotating scrape credentials. Never upload the files or commit them.

Open http://127.0.0.1:3001 and sign in as arena-operator with the password from the grafana-password file in that directory. The Chess Arena folder contains the provisioned API overview. Do not paste your credentials into chats or logs.

Use both compose files for monitoring lifecycle operations. To stop just monitoring, stop grafana and prometheus with both compose files. To stop the full stack, use down without -v. The named PostgreSQL, Prometheus and Grafana volumes retain data; do not delete your database volume. If a local VPN conflicts with the new monitoring subnet, select an agreed private subnet and change the endpoint binding, DNS relabel filter and Compose IPAM together. Port 3001 must be free.

## Verification

CI builds the actual optional overlay, verifies authenticated scraping of all three replicas, wrong/missing bearer and browser-origin rejection, no listener on game-network interfaces, no published API/Prometheus port, protected Grafana access, provisioning and real PromQL data. After the existing gateway failover test stops one disposable API container, discovery must converge to the surviving replicas. The base API, WASM, browser and failover suites remain required. No real-device or production load claim follows from this smoke test.

References: https://prometheus.io/docs/prometheus/latest/configuration/configuration/ and https://grafana.com/docs/grafana/latest/administration/provisioning/ and https://grafana.com/docs/grafana/latest/setup-grafana/configure-docker/
