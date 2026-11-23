# oncall-agent

An AI agent that investigates alerts: it reads metrics, logs, recent changes and runbooks, reports a
likely cause with evidence, and acts only after a person approves. See [PLAN.md](PLAN.md).

## Status

- [x] Repo, CI, Docker Compose, lint and tests
- [x] Demo shop with metrics, logs and three faults
- [x] Agent in the terminal (read-only, Gemini)
- [ ] Evaluation harness
- [ ] API, web UI, approvals, deployment

## Run it

Needs Docker and Node 24.

```sh
npm ci
npm run up      # build and start everything
npm run smoke   # break the shop three ways and check that alerts fire
npm run down
```

| Service      | Local address                |
| ------------ | ---------------------------- |
| Gateway      | http://127.0.0.1:4100        |
| Orders       | http://127.0.0.1:4101        |
| Inventory    | http://127.0.0.1:4102        |
| Alerts seen  | http://127.0.0.1:4103/alerts |
| Loki         | http://127.0.0.1:4110        |
| Prometheus   | http://127.0.0.1:4191        |
| Alertmanager | http://127.0.0.1:4193        |

## Investigate an alert

Copy `.env.example` to `.env` and add a Gemini API key from [AI Studio](https://aistudio.google.com).
Break something (below), wait for the alert, then:

```sh
npm run investigate
```

The agent only reads: alerts, metrics, logs, deployments and runbooks. It caps its own requests per
day (`GEMINI_DAILY_BUDGET`) to stay inside the free tier. Tests use a fake model and send nothing. The free tier lets Google use
what is sent, so point it only at this synthetic demo data.

## Break it yourself

```sh
curl -X POST http://127.0.0.1:4101/admin/faults/bad-deploy
curl -X DELETE http://127.0.0.1:4101/admin/faults/bad-deploy
```

The other faults are `db-pool-exhausted` (orders, port 4101) and `dependency-timeout`
(inventory, port 4102). The admin routes are for local use and must not be exposed publicly.
