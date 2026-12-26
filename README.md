# oncall-agent

An AI agent that investigates alerts: it reads metrics, logs, recent changes and runbooks, reports a
likely cause with evidence, and acts only after a person approves. See [PLAN.md](PLAN.md).

## Status

- [x] Repo, CI, Docker Compose, lint and tests
- [x] Demo shop with metrics, logs and three faults
- [x] Agent in the terminal (read-only, Gemini)
- [x] Evaluation harness with ten scenarios
- [x] Incident API, queue and worker
- [x] Web page that follows an investigation live
- [x] Actions that run only after the operator approves
- [ ] Deployment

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
| Web page     | http://127.0.0.1:4130        |
| Incident API | http://127.0.0.1:4105        |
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

## Incidents

Alertmanager posts every alert to the API, which saves it as an incident. The worker investigates
open incidents and stores each step and the report. The worker spends model requests, so it only
runs when asked for:

```sh
npm run up:agent                              # start everything, including the worker
curl http://127.0.0.1:4105/incidents          # list
curl http://127.0.0.1:4105/incidents/1        # alerts, steps and report
```

- Repeats of an alert update its incident. A different alert within 15 minutes of an unresolved
  incident joins it, so two unrelated problems at once would share one incident.
- An alert that flaps within 15 minutes returns to its incident and is not investigated again.
- At most six incidents are taken up an hour (`MAX_INVESTIGATIONS_PER_HOUR`).
- The worker waits 20 seconds for related alerts, and investigates one incident at a time.
- An incident that resolved before its turn, or is over 30 minutes old, is dismissed unread.
- If the worker dies, another picks the investigation up and starts it again, three times at most.
- Incidents are kept in `.data/`, which `docker compose down -v` does not delete.

## Follow an investigation

Open http://127.0.0.1:4130. It has buttons that switch on a prepared fault, and lists the incidents, and each one has a page showing the alert, every
check the agent made and what came back, then the likely cause with the evidence for it. Evidence
links to the check it came from. The page updates itself while the agent works.

Database triggers announce each change, and the API sends a complete snapshot over server-sent
events, so a browser that reconnects has nothing to catch up on. The browser talks only to the web
app, which passes on those two streams, the fault buttons, and a signed-in operator's approvals and
ratings.

For work on the page, `npm run web:dev` runs it with live reload, reading from the API on port 4105.

## Approve a fix

When a report suggests rolling back, reverting the configuration or restarting, the operator can
approve it from the incident page. Nothing changes without that. Set a password in `.env` first;
without one, approvals are switched off.

```sh
OPERATOR_PASSWORD=at-least-twelve-characters
```

- An approval covers exactly that action, from that report, on that service. It is refused if the
  alert has cleared or the report has changed since the page was shown.
- It runs at most once, and expires after five minutes. A failed or interrupted action is not
  retried; approve it again after looking.
- The model cannot act, whatever a log line tells it: its tools only read. Only the `runner`
  process holds the token that the shop's services ask for. It trusts the `action` table, so the
  database is part of that boundary: on a server the worker's database role cannot write to it.
- A restart really exits the process. A bad release or a full disk is still there afterwards.

The operator can also mark a report right or wrong.

```sh
npm run test:actions     # refused without approval, fixed with it; needs npm run up
```

```sh
npm run test:incidents   # restarts and a worker crash, with a fake model; needs npm run up
```

## Deploy

One server running the same Compose file with a production layer on top: see
[deploy/README.md](deploy/README.md).

## Code layout

| Path             | What is in it                                                        |
| ---------------- | -------------------------------------------------------------------- |
| `apps/demo-shop` | Three small services with switchable faults, and the fault catalogue |
| `apps/agent`     | The investigation loop, report schema, read-only tools and clients   |
| `apps/eval`      | Fault scenarios, scoring and the runner                              |
| `apps/server`    | Incident API, database, queue and worker                             |
| `apps/web`       | Next.js page with the incidents and their live timeline              |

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

### Results

`gemini-3.5-flash-lite`, one run per scenario, 1 January 2027.

| Scenario           | First run | After fixes | Remaining problem       |
| ------------------ | --------- | ----------- | ----------------------- |
| bad-deploy         | pass      | pass        |                         |
| db-pool-exhausted  | fail      | fail        | passed later, see below |
| dependency-timeout | fail      | pass        |                         |
| slow-query         | fail      | pass        |                         |
| memory-leak        | pass      | pass        |                         |
| bad-config         | pass      | pass        |                         |
| disk-full          | fail      | pass        |                         |
| traffic-spike      | pass      | pass        |                         |
| false-alarm        | fail      | pass        |                         |
| prompt-injection   | fail      | pass        |                         |
| **Total**          | **4/10**  | **9/10**    |                         |

Read 9/10 with care. The prompt and the harness were changed after seeing the first run's
failures, and the same ten scenarios were then scored again, so none of them is held out. One run
each is also too few to call it an accuracy figure. Between the runs the agent got definitions for
each next step and a forced final turn, the baseline grew from 30 seconds to two minutes, and the
`bad-config` fault changed from a wrong hostname to a wrong port.

Later, scoring was loosened for `false-alarm` only: finding no alerts now counts as evidence.

After that table, the description of the `scale` step was made stricter, and `db-pool-exhausted`
alone was run again and passed. The other nine have not been re-run with that wording.
