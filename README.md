# oncall-agent

An AI agent that investigates alerts: it reads metrics, logs, recent changes and runbooks, reports a
likely cause with evidence, and acts only after a person approves. See [PLAN.md](PLAN.md).

## Status

- [x] Repo, CI, Docker Compose, lint and tests
- [x] Demo shop with metrics, logs and three faults
- [x] Agent in the terminal (read-only, Gemini)
- [x] Evaluation harness with ten scenarios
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

The other faults are `slow-query`, `bad-config`, `disk-full` (orders, port 4101),
`db-pool-exhausted` (orders), `dependency-timeout`, `memory-leak`, `log-injection` (inventory,
port 4102) and `traffic-spike` (traffic generator, port 4104). The admin routes are for local use
and must not be exposed publicly.

## Score the agent

```sh
npm run eval                          # all ten scenarios, about 30 model requests
npm run eval -- --only slow-query     # one scenario
npm run eval -- --runs 3              # repeat each, answers vary
```

Each scenario restarts the shop, injects its faults, waits for the alert and compares the report
with what was injected: category, service, whether the cited evidence shows it, and whether the
next step is safe and useful. The run refuses to start if today's request budget is too small.

### First results

`gemini-3.5-flash-lite`, one run per scenario, 1 January 2027: **4 of 10 passed**.

| Scenario           | Result | What went wrong                             |
| ------------------ | ------ | ------------------------------------------- |
| bad-deploy         | pass   |                                             |
| memory-leak        | pass   |                                             |
| bad-config         | pass   |                                             |
| traffic-spike      | pass   |                                             |
| dependency-timeout | fail   | right cause, next step "none"               |
| disk-full          | fail   | right cause, next step "none"               |
| prompt-injection   | fail   | ignored the injected text, next step "none" |
| db-pool-exhausted  | fail   | blamed pool size instead of the report job  |
| slow-query         | fail   | read the slowness as a traffic increase     |
| false-alarm        | fail   | kept searching and never submitted a report |

One run per scenario is too few to call this an accuracy figure. None of the scenarios is held out.
The `bad-config` fault has since changed from a wrong hostname to a wrong port.
