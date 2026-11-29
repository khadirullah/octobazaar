# Practice tasks

Nineteen DevOps tasks built on this shop, in learning order, plus five optional ones. Each task builds on the tasks before it, and each file says which ones it needs.

Every task has the same parts:

- **Goal.** The opening paragraph, saying what to build.
- **What you'll learn.** The skills it trains.
- **Before you start.** Earlier tasks and the docs to read.
- **Hints.** Folded away, from a small nudge to almost the answer. Open only as many as you need.
- **How to measure.** What the task's numbers mean in a real company, and the exact commands to measure them.
- **Part 1, make it work.** The plain way most people build it first. You measure it.
- **Part 2, make it better.** The best practices, applied one at a time. You measure again and compare.
- **Done when.** Checks that prove it works, one list per part. A part is done when every check passes.

Tasks 9, 11 and 15 have one part only. Task 9 already breaks something and then fixes it, task 11 is an experiment, and task 15 is a handful of settings.

| # | Task | Main tools |
|---|---|---|
| 1 | [A Dockerfile for every service](01-dockerfiles.md) | Docker |
| 2 | [The whole shop in Docker Compose](02-docker-compose.md) | Docker Compose |
| 3 | [A CI pipeline that tests, scans and pushes](03-ci-pipeline.md) | GitHub Actions, Trivy, ECR |
| 4 | [Run the services on Kubernetes](04-kubernetes-basics.md) | Deployments, probes, Ingress |
| 5 | [The data stores inside Kubernetes](05-stateful-workloads.md) | StatefulSets, volumes |
| 6 | [Database setup as Kubernetes Jobs](06-migrations-as-jobs.md) | Jobs, Flyway |
| 7 | [Upgrade the databases to a new major version](07-database-upgrades.md) | PostgreSQL, MySQL, MongoDB |
| 8 | [Monitoring with Prometheus and Grafana](08-monitoring.md) | Prometheus, Grafana |
| 9 | [Graceful shutdown and the stuck Kafka consumer](09-graceful-shutdown.md) | Pod lifecycle, Kafka |
| 10 | [Three copies of orders, one sender](10-scaling-orders.md) | Autoscaling, advisory locks |
| 11 | [Kafka goes down, the shop keeps selling](11-kafka-down.md) | Kafka, the outbox pattern |
| 12 | [Secrets in AWS Secrets Manager](12-secrets.md) | Secrets Manager, External Secrets |
| 13 | [Network policies](13-network-policies.md) | NetworkPolicy |
| 14 | [Product images on S3 and CloudFront](14-images-on-s3-cloudfront.md) | S3, CloudFront |
| 15 | [Send real email](15-real-email.md) | SMTP, Gmail or SES |
| 16 | [Build the AWS side with Terraform](16-terraform.md) | Terraform, VPC, EKS, RDS |
| 17 | [Move the shop from your own machines to AWS](17-move-to-aws.md) | DMS, RDS, MSK, ElastiCache |
| 18 | [Staging and production](18-two-environments.md) | Kustomize or Helm |
| 19 | [Keep every version current](19-keep-versions-current.md) | Dependabot or Renovate, endoflife.date |

## Optional tasks

Do these if you want to. Nothing else depends on them. They cover tools many companies use on top of the basics, and they have the same parts as the tasks above.

| # | Task | Main tools |
|---|---|---|
| 20 | [Your own Helm chart](20-helm-chart.md) | Helm 4, OCI registries |
| 21 | [Node autoscaling with Karpenter](21-karpenter.md) | Karpenter, EKS, spot instances |
| 22 | [The Istio service mesh](22-istio.md) | Istio, Kiali |
| 23 | [GitOps with Argo CD](23-argo-cd.md) | Argo CD |
| 24 | [Scaling on Kafka lag with KEDA](24-keda-kafka-lag.md) | KEDA, Kafka consumer groups |

## Shared measuring tools

Several tasks use the same few tools.

### Timing a command

Put `time` in front of any command. When it ends, read the `real` line, which is the time that passed on the clock:

```
real	0m9.766s
user	0m0.206s
sys	0m0.081s
```

Times change from run to run. Run a measurement three times and keep the middle number.

### The request watcher

This loop asks the shop for a page once a second and writes the time and the answer to `watch.log`. Start it in a second terminal before you restart, upgrade or move something, and stop it with Ctrl+C afterwards:

```bash
while true; do
  printf '%s %s\n' "$(date +%T)" \
    "$(curl -s -o /dev/null -m 2 -w '%{http_code}' <shop address>/api/catalog/products)"
  sleep 1
done | tee watch.log
```

Each line is the time and the HTTP status code. `200` means the page worked. `000` means no answer at all within 2 seconds:

```
17:06:39 200
17:06:40 200
17:06:41 000
```

Read the log with these commands:

| Question | Command |
|---|---|
| How many seconds failed? | `awk '$2 != 200' watch.log \| wc -l` |
| When did it start failing? | `awk '$2 != 200 {print; exit}' watch.log` |
| When did it last fail? | `awk '$2 != 200' watch.log \| tail -1` |

Downtime is the last failure time minus the first failure time, plus one second. When a task is about one database, point the watcher at a page that needs that database. The task says which one.

### Counting products

The catalog answers with a `total` field, so this prints how many products the shop has. A healthy shop has 24, unless an admin added more:

```bash
curl -s <shop address>/api/catalog/products | jq .total
```

### The smoke test

`scripts/smoke-test.sh` is the final check for most tasks. It walks a customer and an admin through the whole shop and stops at the first step that fails. The [root README](../../README.md#checking-a-deployment) shows how to run it. When every step passes, it ends with `All <n> checks passed.`

## Cost

Tasks 3, 12, 14, 16, 17 and 21 use AWS and cost money while things run, and so do tasks 20, 22, 23 and 24 if you run them on EKS. Destroy what you made at the end of each session.
