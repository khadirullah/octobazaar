# Task 20: your own Helm chart

**Optional.** Do this one if you want to. Nothing else depends on it.

Package the whole shop as one Helm chart you write yourself. Install it, upgrade it, roll it back, test it, and publish it to a registry so another cluster can install the same chart.

In part 1 you turn your manifests from task 4 into a chart that works. In part 2 you make it short, checked and safe to upgrade.

## What you'll learn

- What a chart is. It is a folder of Kubernetes manifests with placeholders, plus a `values.yaml` file that fills them in.
- Helm's template language, and when a loop saves you from copying the same file twelve times.
- Releases. Helm numbers every install and upgrade, so it can go back to an earlier one.
- Publishing a chart to an OCI registry. That is the same kind of registry that holds container images, such as GHCR or ECR.

## Before you start

- Task 4. Task 18 helps too, because values files per environment are Helm's answer to it.
- Helm 4. The flags in this task are Helm 4's. Several changed name from Helm 3, for example `--atomic` is now `--rollback-on-failure`.
- The Helm docs on [charts](https://helm.sh/docs/topics/charts/), the [template guide](https://helm.sh/docs/chart_template_guide/), [chart tests](https://helm.sh/docs/topics/chart_tests/), [tips and tricks](https://helm.sh/docs/howto/charts_tips_and_tricks/) and [registries](https://helm.sh/docs/topics/registries/).

## How to measure

**What these numbers mean.** A company rarely runs one copy of an app. There is staging, production, maybe one per customer or per region. With plain manifests, every copy is a folder to keep in step by hand. A chart is one package with settings, so a new copy is one command and one values file. When a release goes wrong at night, the question is how fast the shop is back on the last good version, and whether anyone had to wake up for it.

You record these numbers, once after part 1 and once after part 2.

### 1. Lines of YAML you maintain

```bash
find <chart folder> -name '*.yaml' -o -name '*.tpl' | xargs wc -l | tail -1
```

Compare it with the same count for your task 4 manifests folder.

### 2. Files to touch for one new service

Imagine a thirteenth service. Count the files you would add or edit to deploy it.

### 3. Seconds to roll back a bad release

Upgrade with an image tag that does not exist, so the new pods never start. Then time the way back:

```bash
time helm rollback <release> -n <namespace> --wait
```

### 4. Minutes the shop stays broken without anyone acting

Run the same bad upgrade again, with the [request watcher](README.md#the-request-watcher) running, and do nothing. Read the failed seconds from `watch.log` after ten minutes.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Lines of YAML, chart compared with task 4 | | |
| Files to touch for one new service | | |
| Seconds to roll back by hand | | |
| Failed seconds in 10 minutes with nobody acting | | |

## Part 1, make it work

1. `helm create` gives a sample chart. Read it, then delete what you do not need.
2. Move your task 4 manifests into `templates/`. Replace every image tag, replica count and setting that differs between environments with a value from `values.yaml`.
3. Install it into a new namespace, run the smoke test, then upgrade with a new image tag for one service and roll back.

```bash
helm install <release> <chart folder> -n <namespace> --create-namespace
helm history <release> -n <namespace>
```

<details>
<summary>Hint 1, see what Helm will send</summary>

`helm template <chart folder>` prints the finished YAML without touching the cluster. Read it whenever a template does not do what you expect. `helm lint` catches broken templates before an install.
</details>

<details>
<summary>Hint 2, secrets</summary>

Never put secret values in `values.yaml`, because the chart ends up in Git and in a registry. Keep the Secret objects from task 12 outside the chart, and have the chart only refer to them by name.
</details>

### Done when, part 1

- `helm install` from an empty namespace brings up the whole shop, and the smoke test passes.
- `helm history` shows at least three revisions, and a rollback brought back the earlier image tag.
- The part 1 column is filled in.

## Part 2, make it better

1. **One template per kind.** Most services need the same Deployment, Service and probes. Write the Deployment once and loop over a list of services in `values.yaml` with `range`.
2. **Shared labels in a helper.** Put the labels every object needs in `_helpers.tpl`, so they are written once.
3. **A schema for the values.** A `values.schema.json` file makes Helm refuse a typo, such as `replicas: "two"`, before anything reaches the cluster.
4. **Restart on config change.** A pod does not restart when only its ConfigMap changes. A checksum of the ConfigMap in the pod's annotations fixes that. Tips and tricks shows how.
5. **A chart test.** A Pod with the `helm.sh/hook: test` annotation that checks `/health/ready` on every service. `helm test` runs it.
6. **Upgrades that undo themselves.** Upgrade with `--rollback-on-failure`, so a release whose pods never become ready rolls back on its own. Run measure 4 again.
7. **Publish it.** `helm package`, then `helm push` to an OCI registry. Install it from there on a clean namespace.

<details>
<summary>Hint 3, the loop and the per-service differences</summary>

Most services differ only in name, image, port and settings. Keep a map in `values.yaml` keyed by service name, with those few fields each. Inside `range`, the dot changes to the current item, so reach the chart's top-level values with `$.Values`.
</details>

<details>
<summary>Hint 4, the stateful parts</summary>

Databases and Kafka are not like the services. If you run them inside the cluster, as in task 5, keep them in their own chart or use the vendors' charts as dependencies. Most teams put only their own services in their chart and use managed databases, as in task 17.
</details>

### Done when, part 2

- Adding a service means adding one block to `values.yaml`, and nothing else.
- `helm lint --strict` passes, and a typo in a value is refused by the schema.
- `helm test` passes after an install.
- A bad upgrade with `--rollback-on-failure` returned the shop to the last good release with no one acting.
- The chart installs from the registry on a clean namespace, and the smoke test passes.
