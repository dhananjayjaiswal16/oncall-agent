# High error rate

1. Find which service returns 5xx first: compare `http_requests_total` by service and status.
2. Read that service's error logs.
3. Check whether a deployment happened shortly before the errors began.
4. A rollback is the usual fix when errors start right after a deployment.
