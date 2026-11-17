# Database pool saturated

1. Compare `db_pool_in_use_ratio` and `db_pool_waiting` with the request rate.
2. Full pool without more traffic means something is holding connections.
3. Read the logs to find what checks connections out.
