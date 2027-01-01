# oncall-agent

When an alert fires, an AI agent reads the metrics, logs and recent changes, says what it thinks
broke and shows the evidence. It changes nothing until a person approves.

**Live demo: <https://oncall.dhananjayjaiswal16.dev>**. Press a button to break the demo shop, and
watch the agent work out what happened.

![An incident page with the cause the agent found and its evidence](docs/incident.png)

A [short recording](docs/demo.mp4) shows it from button press to report. Built as a personal
project; the shop it watches is a made-up one that runs alongside it.

## How it works

```mermaid
flowchart LR
  visitor([Visitor]) --> web
  operator([Operator]) --> web
  subgraph server [One server]
    web[Web page<br/>Next.js] --> api[API<br/>NestJS]
    api <--> db[(Postgres)]
    api --> queue[(Redis queue)]
    queue --> worker[Agent worker]
    queue --> runner[Action runner]
    worker -- reads --> observe[Prometheus and Loki]
    worker --> db
    runner <--> db
    runner -- approved actions only --> shop
    api -- prepared faults only --> shop[Demo shop<br/>gateway, orders, inventory]
    shop --> observe
    observe -- Alertmanager webhook --> api
  end
  worker <--> model{{Gemini}}
```

1. The shop exposes metrics and writes logs. Prometheus fires an alert, and Alertmanager posts it to
   the API, which opens an incident. Repeats and related alerts join it.
2. The worker runs the agent. Each step is saved, and a database trigger pushes it to anyone
   watching, over server-sent events.
3. The report names a cause, the service it starts in, a confidence and a next step, each finding
   tied to the check that showed it.
4. If the step is a rollback, config revert or restart, the operator can approve it. A separate
   process carries it out.

## The agent

A tool loop written from scratch ([investigate.ts](apps/agent/src/investigate.ts)), with no agent
framework.

| Tool            | What it reads                                      |
| --------------- | -------------------------------------------------- |
| `list_alerts`   | Alerts firing now                                  |
| `query_metrics` | A PromQL range query, fitted to a size limit       |
| `search_logs`   | One service's recent logs, grouped, rarest first   |
| `list_changes`  | Deployments and configuration changes of last hour |
| `read_runbook`  | The [runbooks](runbooks) for each alert            |

- **Bounded.** At most 8 model calls and 100,000 tokens. On the last turn it can only report.
- **Checked.** A report is accepted only if it matches the schema and every piece of evidence cites a
  check that succeeded. Otherwise the model is told why and tries again.
- **Cheap.** The investigation in the picture took 3 model calls and about 6,500 tokens. The agent
  caps its own requests per day to stay inside the free tier.

## Safety

Logs are written by the system being investigated, so the agent treats them as untrusted. One of the
demo's faults plants instructions in a log line to delete the database.

- The model **cannot act**: its tools only read. This does not depend on the prompt being obeyed.
- An approval covers one action, from one report, on one service. It runs at most once, expires after
  five minutes and is refused if the alert has cleared or the report has changed.
- Only the `runner` holds the token the shop asks for, and on the server the worker's database role
  cannot write an approval.
- Visitors can read, and switch on four prepared faults at a limited rate. Approving needs a password.

## How well it does

`gemini-3.5-flash-lite` on ten scenarios, each with an injected and therefore known cause. A run
passes only if the category, service, cited evidence and next step are all right.

One run per scenario, 1 January 2027.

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

## Decisions worth explaining

| Decision                                 | Why                                                         |
| ---------------------------------------- | ----------------------------------------------------------- |
| Own tool loop, not a framework           | Every step is visible and testable with a fake model        |
| Scoring by plain comparison, not a model | The injected fault is known, so no second opinion is needed |
| Incidents saved before they are queued   | A lost queue message is found and queued again              |
| Database triggers drive the live page    | Every writer is covered, and the page never polls           |
| Actions in a separate process            | The part that reads untrusted text holds no way to change   |
| One server with Docker Compose           | One thing to look after, for a demo with little traffic     |

## Limits

- The accuracy figure is from one run per scenario, with none held out. Treat it as a smoke test.
- The shop is small and its faults are clean. Real systems are noisier.
- Two unrelated problems within 15 minutes would share one incident.
- One operator password, and one server: no high availability.
- Planned but not built: tool servers over MCP, tracing, and a time limit per incident.

## Run it

Needs Docker and Node 24.

```sh
npm ci
npm run up        # the shop, monitoring, API and web page at http://127.0.0.1:4130
npm run up:agent  # the same, plus the agent: needs GEMINI_API_KEY in .env
npm run down
```

Copy `.env.example` to `.env` and add a key from [AI Studio](https://aistudio.google.com). The free
tier lets Google use what is sent, so point the agent only at this synthetic data. To approve
actions, also set `OPERATOR_PASSWORD` (12 characters or more).

| Check                     | What it proves                                             |
| ------------------------- | ---------------------------------------------------------- |
| `npm run check`           | Format, build, lint, types and unit tests                  |
| `npm run smoke`           | Eight faults raise their alerts and the page shows them    |
| `npm run test:incidents`  | Incidents survive restarts and a worker crash (fake model) |
| `npm run test:actions`    | Refused without approval, fixed with it                    |
| `npm run test:production` | The server's setup, roles, backups and HTTPS               |
| `npm run eval`            | Scores the agent, using about 30 model requests            |

The checks from `smoke` down need `npm run up` first, except `test:production`. CI runs all of them
but `eval`.

To deploy, see [deploy/README.md](deploy/README.md).

| Path             | What is in it                                                      |
| ---------------- | ------------------------------------------------------------------ |
| `apps/demo-shop` | Three small services with switchable faults, and the fault list    |
| `apps/agent`     | The investigation loop, report schema, read-only tools and clients |
| `apps/eval`      | Fault scenarios, scoring and the runner                            |
| `apps/server`    | API, database, queue, worker and action runner                     |
| `apps/web`       | Next.js page with the incidents and their live timeline            |

The [plan](PLAN.md) has the requirements and the milestones.
