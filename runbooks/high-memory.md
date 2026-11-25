# High memory

1. Check whether `process_resident_memory_bytes` keeps growing or has levelled off.
2. Compare with the request rate: memory that grows without more traffic suggests a leak.
3. Read that service's warnings for anything that grows without being released.
4. A restart frees the memory for a while but does not fix a leak.
