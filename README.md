# oncall-agent

An AI agent for the first minutes of an incident. When an alert fires, it reads the metrics, logs
and recent changes, says what it thinks broke, and shows the evidence. It changes nothing until a
person approves.

You can also [point it at your own application](#use-it-on-your-own-app) from the browser, without
changing any code.

**Live demo: <https://oncall.dhananjayjaiswal16.dev>**. Press a button to break a demo shop, and
watch the agent work out what happened.

![An incident page with the cause the agent found and its evidence](docs/incident.png)

A [short recording](docs/demo.mp4) shows it from button press to report.

The repository is a complete, runnable system: the agent, a small web shop with switchable faults
for it to investigate, the monitoring around that shop, a web page, and a scoring harness.

**Contents:** [What it does](#what-it-does) · [Architecture](#architecture) ·
[Safety](#safety) · [Run it](#run-it) · [Use it on your own app](#use-it-on-your-own-app) ·
[Deploy](#deploy) · [Testing and evaluation](#testing-and-evaluation) · [Limitations](#limitations)

## What it does

- Opens an incident from an Alertmanager webhook. Repeats and related alerts join it.
- Investigates with read-only tools, and shows each step as it happens.
- Reports a cause, the service it starts in, a confidence, the evidence and a next step.
- Carries out a rollback, config revert or restart, but only after an operator approves it.
- Lets the operator mark each report right or wrong.
- Investigates your own application too, from its logs or metrics, when you describe a problem.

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
    worker -. reads .-> proxy[Read-only Docker proxy<br/>optional]
  end
  worker -. reads .-> yours[(Your logs, containers,<br/>Prometheus, Loki)]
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

For your own application it has `search_logs` over whatever you connected and, if you gave a
Prometheus address, `list_alerts`, `query_metrics` and `list_metrics`, which finds the metric names.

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
- Visitors can read, and switch on four prepared faults at a limited rate. Approving and changing
  settings need a password.
- Nothing can be carried out on your own application. There is no action for it to approve.

## Run it

You need [Docker](https://docs.docker.com/get-docker/) with Compose. Nothing else to install, and
no files to edit.

```sh
git clone https://github.com/dhananjayjaiswal16/oncall-agent.git
cd oncall-agent
docker compose up -d --build --wait
```

Then:

1. Open <http://127.0.0.1:4130/connect> and choose a password.
2. Paste a Gemini API key, free from [AI Studio](https://aistudio.google.com), and press
   **Save and test**. With nothing connected yet, the test says so; the key is saved.
3. Go to the [home page](http://127.0.0.1:4130) and press a button under **Break the demo shop**. An
   incident appears in about a minute.

`docker compose --profile containers down` stops everything and keeps your data. Add `--volumes` to
erase it, which is also how to reset a forgotten password.

The free tier lets Google use what is sent to it, so give the agent only data you can share.

## Use it on your own app

Everything is on the **Connect your app** page. Say in a sentence or two what your application is,
choose one place for the agent to look, then **Save and test**.

| Where to look            | What you do                   | What to know                                                    |
| ------------------------ | ----------------------------- | --------------------------------------------------------------- |
| **Upload or paste logs** | Add log files, or paste lines | Works with any app. Up to 10 files; name each after its service |
| **Running containers**   | Tick the containers to read   | Start with the `containers` profile, below                      |
| **Prometheus and Loki**  | Enter one address or both     | Service and metric names are discovered                         |

Then describe what is wrong under **Investigate**, for example "checkout has been returning errors
for 20 minutes". The report opens with its evidence. Plain text and JSON logs both work.

To read containers, start the stack this way:

```sh
docker compose --profile containers up -d --build --wait
```

This adds a proxy in front of the Docker socket that allows two requests: list containers, and read
a container's logs. It cannot inspect, start or stop them. Logs can hold sensitive data, so tick
only what you are happy to share.

**Addresses.** For something on the same computer, enter `http://localhost:9090` as usual. On Linux
it must listen on more than `127.0.0.1` to be reachable from a container.

**Alerts (optional).** An Alertmanager on the same computer can post to
`http://localhost:4105/webhooks/app`, and each alert is investigated as it arrives. From inside a
container, use `host.docker.internal` for `localhost`.

**Privacy.** The stack listens only on your computer. What the agent reads is sent to Google's
Gemini. Common secrets (keys, tokens, passwords, email addresses) are masked first, but do not rely
on that. Your API key is stored unencrypted in the local database.

**Limits.** The agent only reads your application: rollback and restart work with the demo shop
alone. Each investigation is bounded, so very large or noisy logs may need a narrower description of
the problem.

### Settings

All are optional. To change one, copy `.env.example` to `.env` and set it there.

| Variable                      | Purpose                                    | Default                 |
| ----------------------------- | ------------------------------------------ | ----------------------- |
| `GEMINI_API_KEY`              | Used unless a key was saved in the browser | none                    |
| `GEMINI_MODEL`                | Model to use                               | `gemini-3.5-flash-lite` |
| `GEMINI_DAILY_BUDGET`         | Most model requests per day                | 100 for the default     |
| `MAX_INVESTIGATIONS_PER_HOUR` | Most investigations per hour               | 6                       |
| `OPERATOR_PASSWORD`           | Sets the password instead of choosing it   | chosen in the browser   |

### Working on the code

With Node 24, `npm ci` installs everything. Other faults can be switched on from the command line,
and off again with `-X DELETE`:

```sh
curl -X POST http://127.0.0.1:4101/admin/faults/disk-full
```

Each fault belongs to one service: orders is on port 4101, inventory on 4102 and the traffic
generator on 4104. The [full list](apps/demo-shop/src/faults.ts) is in the demo shop. With a key in
`.env`, `npm run investigate` investigates whatever is firing without the web page.

## Deploy

One small Ubuntu server (4 GB of memory) and a domain name are enough. Caddy is the only part
reachable from outside and gets its own HTTPS certificate. Connecting your own app is switched off
on a server: it is meant for your own computer. Follow
[deploy/README.md](deploy/README.md). To deploy a fork, change the repository address in
[server-setup.sh](deploy/server-setup.sh) and in the download command.

## Testing and evaluation

| Command                   | What it checks                                            |
| ------------------------- | --------------------------------------------------------- |
| `npm run check`           | Format, build, lint, types and unit tests                 |
| `npm run smoke`           | Faults raise their alerts and the web page shows them     |
| `npm run test:incidents`  | Incidents survive restarts and a worker crash             |
| `npm run test:actions`    | An action is refused without approval and works with it   |
| `npm run test:connect`    | Each way of connecting an app, with a fake model          |
| `npm run test:production` | Production setup, database roles, backups and HTTPS       |
| `npm run eval`            | Scores the agent against known faults (uses the real API) |

`smoke`, `test:incidents` and `test:actions` need `npm run up` first. It starts everything except
the agent, so the faults they switch on use no quota. `test:connect` needs the stack started as
described at the top of [connect.mjs](scripts/connect.mjs), on a setup with no password chosen.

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
- For your own app the agent reads one kind of source at a time, and has no runbooks or record of
  deployments.
- One operator password and one server: no user accounts and no high availability.
- No tracing, and no time limit per incident.

## Licence

[MIT](LICENSE)
