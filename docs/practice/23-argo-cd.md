# Task 23: GitOps with Argo CD

**Optional.** Do this one if you want to. Nothing else depends on it.

Make Git the only way to change what runs in the cluster. Argo CD watches your repo and applies it. A merged pull request deploys, and a change someone makes by hand with `kubectl` gets undone.

In part 1 Argo CD deploys the shop when you press sync. In part 2 it syncs on its own, repairs drift, runs the database setup first, and your CI pipeline no longer needs any access to the cluster.

## What you'll learn

- GitOps. The repo holds the state the cluster should be in, and a tool inside the cluster keeps pulling it into that state.
- Drift. That is the difference between Git and the cluster, usually from a hand-made change nobody wrote down.
- Sync waves. They set the order Argo CD applies things in, such as database setup before the services.
- Why a pull-based deploy is safer. The cluster reaches out to Git, so no laptop or CI runner needs a key to the cluster.

## Before you start

- Tasks 3, 4 and 6. Task 20 or task 18 helps, because Argo CD can deploy a Helm chart or a Kustomize overlay directly.
- The Argo CD docs on [getting started](https://argo-cd.readthedocs.io/en/stable/getting_started/), [automated sync](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/), [sync waves](https://argo-cd.readthedocs.io/en/stable/user-guide/sync-waves/), [ApplicationSets](https://argo-cd.readthedocs.io/en/stable/operator-manual/applicationset/) and [webhooks](https://argo-cd.readthedocs.io/en/stable/operator-manual/webhook/).

## How to measure

**What these numbers mean.** When something breaks at 2 AM, the first question is what changed. If people deploy from their laptops, the answer is somewhere in shell histories. With GitOps, it is the Git log, with a name and a review on every change. Auditors ask the same thing, and they also ask who holds keys to production. Every CI runner with a cluster key is a key an attacker could steal.

You record these numbers, once after part 1 and once after part 2.

### 1. Seconds from merge to new pods

Change one image tag in Git and merge it. Note the merge time, then watch the pods until the new ones are ready:

```bash
kubectl get pods -n <namespace> --watch
```

Argo CD checks Git every 3 minutes by default, so expect up to that long in part 1.

### 2. Seconds until a hand-made change is undone

Make a change Git does not know about, note the time, and watch:

```bash
kubectl scale deployment/catalog -n <namespace> --replicas=5
kubectl get deployment catalog -n <namespace> --watch
```

In part 1 the change stays. Write "never".

### 3. Places that hold a key to the cluster

Count every laptop, CI secret and script that can run `kubectl apply` against the cluster.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Seconds from merge to new pods ready | | |
| Seconds until a hand-made change is undone | | |
| Places that hold a key to the cluster | | |

## Part 1, make it work

1. Install Argo CD in its own namespace, as the getting started guide shows, and log in to its web page.
2. Create one Application that points at your manifests, your chart or your overlay, in your repo, and deploys it to the shop's namespace.
3. Press sync, then run the smoke test.

<details>
<summary>Hint 1, the first login</summary>

The first admin password sits in a Secret called `argocd-initial-admin-secret` in the Argo CD namespace. Reach the web page with `kubectl port-forward svc/argocd-server -n argocd 8080:443`. Change the password, then delete that Secret.
</details>

<details>
<summary>Hint 2, a private repo</summary>

If your repo is private, Argo CD needs read access. Give it a deploy key or a token with read access only, never your own account's token.
</details>

### Done when, part 1

- The Application shows `Synced` and `Healthy`, and the smoke test passes.
- A merged change appears in the cluster after you press sync.

## Part 2, make it better

1. **Automated sync, self-heal and prune.** Argo CD applies every merge on its own, undoes hand-made changes, and deletes objects that were removed from Git.
2. **A webhook.** GitHub tells Argo CD about each push, so it does not wait for the 3-minute check.
3. **Database setup first.** Put the migration Jobs from task 6 in an earlier sync wave than the services, so a release never starts a service before its tables exist.
4. **Staging and production from one definition.** An ApplicationSet creates one Application per environment, from task 18's overlays or task 20's values files.
5. **CI only writes to Git.** Change the task 3 pipeline so it builds and pushes the image, then commits the new tag to the repo. Remove every cluster key from CI.

<details>
<summary>Hint 3, Jobs and sync</summary>

A Job cannot be changed after it is created, so a new release with the same Job name fails to sync. Give the Job a hook annotation so Argo CD deletes and recreates it on each sync, or put the release in its name.
</details>

<details>
<summary>Hint 4, the image tag commit</summary>

The pipeline needs write access to the repo to commit the tag, and that commit must not start the pipeline again, or it loops forever. Commit to the file that holds the tags only, and skip the pipeline for changes to that file alone.
</details>

### Done when, part 2

- A merge reached the cluster with no one pressing anything, faster than in part 1.
- `kubectl scale` by hand was undone within seconds.
- The migration Jobs finish before any new service pod starts.
- Staging and production each have their own Application, made from one ApplicationSet.
- No CI secret can reach the cluster, and the smoke test still passes after a release.
