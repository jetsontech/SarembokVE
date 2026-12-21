# Hosted WebSocket connection

Frontier uses `wss://sarembok.com/ws`. In the hosted layout, the edge proxy accepts TLS on port 443 and forwards the upgrade to the runtime on internal port 9000.

1. Obtain an authorized session through the configured session flow.
2. Connect to the WebSocket route and send the [Health example](API.md).
3. Match the response ID and check for an error before interpreting the result.
4. If the socket closes unexpectedly, reconcile outstanding task IDs before resubmitting work.

The server source sets the ping interval and timeout to 20 seconds each. Proxy settings and client behavior can also affect connection lifetime. A successful handshake does not verify inference, browser access or GPU availability.
