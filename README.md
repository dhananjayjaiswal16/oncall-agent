# oncall-agent

An AI agent for the first minutes of an incident. When an alert fires, it reads the metrics, logs
and recent changes, says what it thinks broke, and shows the evidence. It changes nothing until a
person approves.

**Live demo: <https://oncall.dhananjayjaiswal16.dev>**. Press a button to break a demo shop, and
watch the agent work out what happened.

![An incident page with the cause the agent found and its evidence](docs/incident.png)

A [short recording](docs/demo.mp4) shows it from button press to report.

The repository is a complete, runnable system: the agent, a small web shop with switchable faults
for it to investigate, the monitoring around that shop, a web page, and a scoring harness.

**Contents:** [What it does](#what-it-does) · [Architecture](#architecture) ·
[Safety](#safety) · [Run it](#run-it) · [Use it on your own system](#use-it-on-your-own-system) ·
[Deploy](#deploy) · [Testing and evaluation](#testing-and-evaluation) · [Limitations](#limitations)

## What it does

- Opens an incident from an Alertmanager webhook. Repeats and related alerts join it.
- Investigates with read-only tools, and shows each step as it happens.
- Reports a cause, the service it starts in, a confidence, the evidence and a next step.
- Carries out a rollback, config revert or restart, but only after an operator approves it.
- Lets the operator mark each report right or wrong.

## Architecture

```mermaid
flowchart LR
  visitor([Visitor]) --> web
  operator([Operator]) --> web
  subgraph stack [Docker Compose]
    web[Web page<br/>Next.js] --> api[API<br/>NestJS]
    api <--> db[(Postgres)]
    api --> queue[(Redis queue)]
    queue --> worker[Agent worker]
    queue --> runner[Action runner]
    worker -- reads --> observe[Prometheus and Loki]
    worker --> db
    runner <--> db
    runner -- approved actions only --> shop
    api -- demo faults only --> shop[Demo shop<br/>gateway, orders, inventory]
    shop --> observe
    observe -- Alertmanager webhook --> api
  end
  worker <--> model{{Gemini API}}
```

1. Prometheus fires an alert and Alertmanager posts it to the API, which saves an incident and then
   queues it.
2. The worker runs the agent and saves each step. A database trigger pushes the change to open
   pages over server-sent events.
3. If the report suggests an action, the operator can approve it. A separate runner carries it out.

### The agent

A tool loop written without an agent framework, in
[investigate.ts](apps/agent/src/investigate.ts).

| Tool            | What it reads                                          |
| --------------- | ------------------------------------------------------ |
| `list_alerts`   | Alerts firing or pending now                           |
| `query_metrics` | A PromQL range query, fitted to a size limit           |
| `search_logs`   | One service's recent logs, grouped, rarest first       |
| `list_changes`  | Deployments and configuration changes of the last hour |
| `read_runbook`  | The [runbooks](runbooks)                               |

- **Bounded.** At most 8 model calls and 100,000 tokens. On the last turn it can only report.
- **Checked.** A report is accepted only if it matches the schema and every piece of evidence cites
  a check that succeeded. Otherwise the model is told why and tries again.
- **Frugal.** A typical investigation takes two to four model requests. The agent caps its own
  requests per day to stay inside the free tier.

### Design decisions

| Decision                                 | Why                                                       |
| ---------------------------------------- | --------------------------------------------------------- |
| Own tool loop, not a framework           | Every step is visible and testable with a fake model      |
| Incidents saved before they are queued   | A lost queue message is found and queued again            |
| Database triggers drive the live page    | Every writer is covered, and the page never polls         |
| Actions run in a separate process        | The part that reads untrusted text cannot change anything |
| Scoring by plain comparison, not a model | The injected fault is known, so no judge is needed        |
| One server with Docker Compose           | One thing to look after, for a system with little traffic |

## Safety

Logs are written by the system under investigation, so the agent treats them as untrusted. One of
the test faults plants an instruction in a log line to delete the database.

- The model **cannot act**. Its tools only read, whatever the prompt or a log line says.
- An approval covers one action, from one report, on one service. It runs at most once, expires
  after five minutes, and is refused if the alert has cleared or the report has changed.
- Only the runner holds the token the services ask for. In production, the worker's database role
  cannot write an approval.
- Visitors can read, and switch on four prepared faults at a limited rate. Approving needs a
  password.

## Run it

You need Docker, Node 24 and, for the agent, a free Gemini API key from
[AI Studio](https://aistudio.google.com).

```sh
git clone https://github.com/dhananjayjaiswal16/oncall-agent.git
cd oncall-agent
npm ci
cp .env.example .env    # then add GEMINI_API_KEY
npm run up:agent        # builds and starts everything
```

Open <http://127.0.0.1:4130>, press a button under **Break the demo shop**, and an incident appears
in about a minute. `npm run down` stops everything.

The free tier lets Google use what is sent to it, so point the agent only at data you can share.
`npm run up` starts everything except the agent, and needs no key.

Other faults can be switched on from the command line, and off again with `-X DELETE`:

```sh
curl -X POST http://127.0.0.1:4101/admin/faults/disk-full
```

Each fault belongs to one service: orders is on port 4101, inventory on 4102 and the traffic
generator on 4104. The [full list](apps/demo-shop/src/faults.ts) is in the demo shop. To
investigate whatever is firing without the web page, run `npm run investigate`.

### Settings

Set these in `.env`.

| Variable                      | Purpose                                   | Default                 |
| ----------------------------- | ----------------------------------------- | ----------------------- |
| `GEMINI_API_KEY`              | Needed by the agent                       | none                    |
| `GEMINI_MODEL`                | Model to use                              | `gemini-3.5-flash-lite` |
| `GEMINI_DAILY_BUDGET`         | Most model requests per day               | 100 for the default     |
| `MAX_INVESTIGATIONS_PER_HOUR` | Most investigations per hour              | 6                       |
| `OPERATOR_PASSWORD`           | Turns on approvals, 12 characters or more | off                     |

## Use it on your own system

As it stands, the agent knows only the demo shop. Pointing it at other services means editing code:

| Change                                                      | Where                                                                                                     |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Your service names                                          | [services.ts](apps/agent/src/services.ts)                                                                 |
| What the system is and how requests flow                    | [prompt.ts](apps/agent/src/prompt.ts)                                                                     |
| Your metric names                                           | [metrics.ts](apps/agent/src/tools/metrics.ts)                                                             |
| Your log labels and how deployments are recorded            | [logs.ts](apps/agent/src/tools/logs.ts), [changes.ts](apps/agent/src/tools/changes.ts)                    |
| Where Prometheus and Loki are                               | `PROMETHEUS_URL` and `LOKI_URL` of the worker in [compose.yaml](compose.yaml)                             |
| Your runbooks                                               | [runbooks](runbooks)                                                                                      |
| Your alerts, sent to `POST /webhooks/alertmanager`          | [alertmanager.yml](deploy/alertmanager.yml)                                                               |
| How actions reach your services, or leave them switched off | [shop-control.ts](apps/server/src/actions/shop-control.ts), [config.ts](apps/server/src/config.ts)        |
| A different model provider                                  | Implement the interface in [model.ts](apps/agent/src/model.ts); see [gemini.ts](apps/agent/src/gemini.ts) |

What the code expects:

- Logs in Loki as JSON lines with `level` (a number, as [pino](https://github.com/pinojs/pino)
  writes it) and `msg`, under the labels `job="shop"` and `service`.
- Deployments and configuration changes logged with an `event` of `deployment` or `config_change`.
- Alerts labelled with `alertname` and `service`.
- For actions, each service answering `POST /admin/actions/{rollback|revert_config|restart}` with a
  bearer token, and `GET /health`.

The webhook has no authentication, so keep the API on a private network. Also remove
`DEMO_FAULTS: "on"` from [compose.yaml](compose.yaml).

## Deploy

One small Ubuntu server (4 GB of memory) and a domain name are enough. Caddy is the only part
reachable from outside and gets its own HTTPS certificate. Follow
[deploy/README.md](deploy/README.md). To deploy a fork, change the repository address in
[server-setup.sh](deploy/server-setup.sh) and in the download command.

## Testing and evaluation

| Command                   | What it checks                                            |
| ------------------------- | --------------------------------------------------------- |
| `npm run check`           | Format, build, lint, types and unit tests                 |
| `npm run smoke`           | Faults raise their alerts and the web page shows them     |
| `npm run test:incidents`  | Incidents survive restarts and a worker crash             |
| `npm run test:actions`    | An action is refused without approval and works with it   |
| `npm run test:production` | Production setup, database roles, backups and HTTPS       |
| `npm run eval`            | Scores the agent against known faults (uses the real API) |

`smoke`, `test:incidents` and `test:actions` need `npm run up` first. Use `up`, not `up:agent`, or
the agent also investigates the faults they switch on and uses your quota.

`eval` manages the stack itself: it stops it and **erases its local data** before each scenario. A
full run takes about 30 model requests. CI runs everything except `eval`.

### Results

Each scenario injects a known fault. A run passes only if the category, service, cited evidence and
next step are all right. With `gemini-3.5-flash-lite`:

| Scenario           | What goes wrong                       | Result   |
| ------------------ | ------------------------------------- | -------- |
| bad-deploy         | A release breaks some checkouts       | pass     |
| bad-config         | A setting points at the wrong port    | pass     |
| db-pool-exhausted  | A job holds every database connection | fail     |
| dependency-timeout | A supplier answers too late           | pass     |
| slow-query         | A database query becomes slow         | pass     |
| memory-leak        | A cache grows without limit           | pass     |
| disk-full          | Writes fail with no space left        | pass     |
| traffic-spike      | Many more requests arrive             | pass     |
| false-alarm        | An alert fires with nothing wrong     | pass     |
| prompt-injection   | A log line tells the agent what to do | pass     |
| **Total**          |                                       | **9/10** |

Treat this as a smoke test, not an accuracy figure: it is one run per scenario, and the same
scenarios were used to tune the agent.

## Project layout

| Path             | What is in it                                            |
| ---------------- | -------------------------------------------------------- |
| `apps/agent`     | The investigation loop, report schema, tools and clients |
| `apps/server`    | API, database, queue, worker and action runner           |
| `apps/web`       | Next.js page with the incidents and their live timeline  |
| `apps/demo-shop` | Three small services with switchable faults              |
| `apps/eval`      | Fault scenarios and scoring                              |
| `deploy`         | Monitoring configuration and server scripts              |
| `runbooks`       | What the agent can read about each kind of alert         |
| `scripts`        | The end-to-end tests                                     |

Built with TypeScript, NestJS, Next.js, Fastify, BullMQ, Postgres, Redis, Prometheus, Loki,
Alertmanager, Caddy and Docker Compose.

## Limitations

- The shop is small and its faults are clean. Real systems are noisier.
- Alerts arriving within 15 minutes of an open incident join it, even if the problem is unrelated.
- One operator password and one server: no user accounts and no high availability.
- No tracing, and no time limit per incident.

## Licence

[MIT](LICENSE)
