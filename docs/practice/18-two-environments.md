# Task 18: staging and production

Run two copies of the shop, staging and production, from the same images with different settings. Move a release from staging to production without building it again.

In part 1 you copy the manifests folder once per environment. In part 2 you keep one shared base and only the differences per environment.

## What you'll learn

- Keeping one base set of manifests with a small set of changes per environment.
- Feature flags that must stay off in production.
- Promoting the same image tag instead of rebuilding.

## Before you start

- Tasks 3 and 4, and task 15 for the mail difference.
- The Kubernetes page on [Kustomize](https://kubernetes.io/docs/tasks/manage-kubernetes-objects/kustomization/), or Helm values files if you prefer Helm.

## How to measure

**What these numbers mean.** In a company, a release goes to staging first. Testers check it there, and only then does it go to production. That only works if staging is set up like production. When two copies of the manifests drift apart, a release passes in staging and fails in production, and nobody knows which difference caused it. Building the image again for production is the same risk, because the image that reaches customers is not the one the testers checked.

You record these numbers, once after part 1 and once after part 2.

### 1. Files edited for one change in both environments

Make one change that both environments need, such as a higher memory limit for orders. Count the files you edit.

### 2. Differences between the environments

Render both environments to plain YAML and compare them. With Kustomize:

```bash
kubectl kustomize overlays/staging > staging.yaml
kubectl kustomize overlays/production > production.yaml
diff staging.yaml production.yaml | grep -c '^[<>]'
```

`diff` marks each line found in only one file with `<` or `>`, so the last command counts the lines that differ. In part 1, compare your two copied folders with `diff -r` the same way.

Then read the differences. Every one should be on purpose, such as the replica count. Any other is drift.

### 3. Images built per release

Count how many times the pipeline builds the image for one release, from the merge to production.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Files edited for one change in both | | |
| Lines that differ between the environments | | |
| Differences that are drift | | |
| Images built per release | | |

## Part 1, make it work

Copy your manifests folder from task 4 into `staging/` and `production/`, and edit each copy for its environment. Deploy both, each to its own namespace or cluster.

<details>
<summary>Hint 1, what differs</summary>

| Setting | Staging | Production |
|---|---|---|
| `DEMO_TOOLS_ENABLED` on orders | `true` | `false` |
| Mail server | Mailpit | Gmail or SES |
| `LOG_LEVEL` | `debug` | `info` |
| Replicas | 1 | 2 or more |
| Secrets | their own values | their own values |
</details>

<details>
<summary>Hint 2, the test tool must stay hidden</summary>

`DEMO_TOOLS_ENABLED` lets staff set any order's last day to return. In production it must stay off. With it off, the route answers `404` as if it did not exist. The [orders README](../../services/orders/README.md) explains the tool.
</details>

### Done when, part 1

- Both environments run, and the smoke test passes in staging.
- The part 1 column of your results table is filled in.

## Part 2, make it better

1. **One base and two overlays.** The base holds what both share. Each overlay holds only what differs.
2. **Build once, promote the tag.** The pipeline builds the image once and deploys it to staging. Production gets the same image tag after staging passes the smoke test.
3. **A manual step for production.** Production deploys only when a person approves it. In GitHub Actions, an [environment](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment) with required reviewers does this.

### Done when, part 2

- One change for both environments means one file edited, in the base.
- Every line that differs between the environments is on purpose.
- In staging, the smoke test runs the return deadline step and passes.
- In production, this answers `404`:
  ```bash
  curl -i -X POST <production>/api/orders/admin/orders/1/return-deadline \
    -H "Authorization: Bearer <admin token>" \
    -H "Content-Type: application/json" \
    -d '{"returnWindowEndsAt": "2030-01-01T00:00:00Z"}'
  ```
- Production runs the exact image tag staging tested, and staging and production share no secret value.
