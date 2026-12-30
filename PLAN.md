# On-call Investigation Agent: plan

Personal project.

## 1. Problem and goal

When an alert fires, an engineer has to check logs, metrics and recent changes to find the cause.
The agent does that first pass and reports a likely cause with evidence. A person decides what to do.

**Success means**
- A public demo: break something, watch the agent investigate, approve the fix.
- A measured accuracy figure on a set of known faults.
- A README that explains the design and its limits.

## 2. Requirements

### Functional (v1)
1. Receive an alert by webhook (Prometheus Alertmanager format).
2. Open an incident and investigate it in the background.
3. Read logs, metrics, recent commits and deployments, and runbooks.
4. Show each step live: tool called, what came back, current hypothesis.
5. Report: likely cause, evidence links, confidence, suggested action.
6. Run an action (restart, roll back, turn off a feature flag) only after a person approves it.
7. Keep incident history and let the user rate each report.

### Non-functional (targets, to revise after measuring)
| Area | Target |
|---|---|
| Time to report | under 3 minutes |
| Cost | hard cap per incident and per month |
| Safety | no write without approval; every tool call logged |
| Reliability | a crashed worker resumes the incident; duplicate alerts open one incident |
| Security | login for actions; secrets never reach the model or the logs |

### Not in v1
Multiple organisations, Slack or PagerDuty, Kubernetes, fully automatic fixes, model training.

## 3. Architecture

```
Demo shop (3 small services) --> Prometheus + Loki --> Alertmanager
       ^                                                   |
       | approved action                                   v webhook
   Action runner <--- API (NestJS) ---> Queue (Redis/BullMQ)
                         |  ^                              |
                         v  |                              v
                      Postgres <----------------------  Agent worker
                         ^                                 | MCP (read only)
                         |                     logs, metrics, git, runbooks
                      Web UI (Next.js), live updates over SSE
```

| Part | Choice | Reason |
|---|---|---|
| Language | TypeScript everywhere, npm workspaces | one language, shared types |
| API | NestJS | structure, well known |
| UI | Next.js on Vercel | simple hosting for Next.js |
| Data | Postgres, Redis | incidents and audit; job queue |
| Agent | Gemini API (free tier) with a tool loop we write ourselves | you learn how agents work and can explain it |
| Model | Gemini 3.5 Flash-Lite by default, configurable | free; only synthetic demo data is sent to it |
| Tools | plain functions first, then our own MCP servers | reusable, clear permission boundary |
| Tracing | OpenTelemetry | see every model and tool call |

**Data model:** `alert`, `incident`, `step`, `evidence`, `report`, `action`, `approval`, `eval_run`.

**Incident states:** `open -> investigating -> reported -> awaiting_approval -> acting -> resolved`,
with `failed` and `dismissed` as exits.

## 4. Safety

- Investigation tools are read only. Actions live in a separate service with a fixed list of three.
- An approval covers one action on one incident and expires.
- Log and commit text is untrusted input: it may contain instructions. Test this on purpose.
- Limits on steps, tokens, time and money per incident, with a global off switch.
- Public visitors can trigger only prepared faults, rate limited. Approving needs your login.

## 5. Evaluation

Faults to inject, each with a known cause:
bad deploy, database pool exhausted, slow query, memory leak, dependency timeout,
wrong environment variable, disk full, traffic spike (no bug), false alarm, log containing a prompt injection.

Score each run on: correct cause, evidence actually supports it, unsafe action proposed,
time, cost. Run several times per fault, since answers vary. Keep one or two faults unseen
while tuning. CI runs a small set on agent changes.

## 6. Milestones

Each ends with something you can demonstrate.

| # | Milestone | Done when |
|---|---|---|
| 0 | Repo, CI, Docker Compose, lint, tests | `docker compose up` works from a fresh clone |
| 1 | Demo shop with metrics, logs, 3 faults | a fault fires an alert |
| 2 | Agent in the terminal, read-only tools | finds the cause of those 3 faults |
| 3 | Eval harness and all faults | one command prints the scores |
| 4 | API, queue, database | webhook creates an incident that survives a restart |
| 5 | Web UI with live timeline | you can follow an investigation in the browser |
| 6 | Approval and actions | approved rollback fixes the demo; unapproved is refused |
| 7 | Deploy and harden | public URL, monitored, budget capped |
| 8 | Write-up | README, diagram, results table, short video |

Evals come before the UI on purpose: without them you cannot tell whether a change helped.

**Not built, from the design above:** tool servers over MCP, OpenTelemetry tracing, the limit on
time per incident and the evaluation run in CI. The tools are plain functions.

## 7. Deployment and production

- **Where:** one Contabo Cloud VPS 4 running everything with Docker Compose, HTTPS through Caddy, at
  `oncall.dhananjayjaiswal16.dev`. The UI is on the same server, not on Vercel, to have one thing to
  look after.
- **CI/CD:** GitHub Actions tests every push, including the production setup. Deploying is one
  script over SSH, so that no server key is kept in GitHub; an earlier commit rolls it back.
- **Operations:** health checks, uptime check from GitHub Actions, nightly database backup with a
  tested restore. No error tracking service: container logs are enough for one server.
- **Secrets:** in `.env` on the server, never in the repo.
- **Before going public:** own values for `ACTION_TOKEN`, the database passwords and the operator
  password, with no defaults; database roles so that only the API and runner can write actions;
  the shop's `/admin` routes, the API, Redis and Postgres kept private; visitors able to switch on
  prepared faults only; HTTPS with `X-Forwarded-Proto` and a client address set by the proxy; rate
  limits and a cap on open live views.

## 8. Risks

| Risk | Response |
|---|---|
| Confident wrong answers | require evidence for each claim; allow "not sure" |
| LLM bill runs away | per-incident and monthly caps, plus a spend limit in the provider console |
| Demo too easy | realistic noise, red herrings, unseen faults |
| Scope grows | finish milestone 3 before adding anything |

## 9. Open decisions

- None. The model API is the free tier, and the VM is $9.09 a month.
