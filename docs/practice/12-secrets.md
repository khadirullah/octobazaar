# Task 12: secrets in AWS Secrets Manager

Move `JWT_SECRET`, `INTERNAL_TOKEN`, support's `SECRET_KEY_BASE` and the database passwords out of hand-made Kubernetes Secrets and into AWS Secrets Manager. The cluster reads them from there.

In part 1 you create the Secrets by hand. In part 2 they come from Secrets Manager, and you change one while the shop runs.

## What you'll learn

- Why a Kubernetes Secret is not secret on its own.
- Who in the cluster can read a Secret, and how to check.
- Giving pods AWS access through a role, with no access key.
- Rotating a secret, and what breaks when you do.

## Before you start

- Task 4 on EKS.
- [AWS Secrets Manager](https://docs.aws.amazon.com/secretsmanager/latest/userguide/intro.html), the [External Secrets Operator](https://external-secrets.io/latest/), [Kubernetes Secrets](https://kubernetes.io/docs/concepts/configuration/secret/) and [checking access](https://kubernetes.io/docs/reference/access-authn-authz/authorization/#checking-api-access).

## How to measure

**What these numbers mean.** Leaked secrets are one of the most common causes of breaches. They leak from git history, from a laptop, from a teammate who left. Security teams also ask for secrets to be changed on a schedule, and after anyone with access leaves. If changing a secret means an outage, people stop doing it.

You record these numbers, once after part 1 and once after part 2.

### 1. Places the secret value is stored

List every place a copy of `INTERNAL_TOKEN` lives, such as a file on your laptop, a shell history, the git history, the cluster. Scan the git history for anything that looks like a secret with [gitleaks](https://github.com/gitleaks/gitleaks):

```bash
gitleaks git .
```

It prints each finding with the file and the commit, and a count at the end. Versions older than 8.19 use `gitleaks detect` instead.

### 2. Who can read the Secrets

Check whether a normal account in the namespace can read Secrets:

```bash
kubectl auth can-i get secrets \
  --namespace <your namespace> \
  --as system:serviceaccount:<your namespace>:default
```

It prints `yes` or `no`.

### 3. Failed checkouts while rotating INTERNAL_TOKEN

Run the smoke test in a loop while you change `INTERNAL_TOKEN`, and count the runs that fail:

```bash
for i in $(seq 1 10); do
  scripts/smoke-test.sh > /dev/null 2>&1 && echo pass || echo fail
done | sort | uniq -c
```

Set `BASE_URL` and `MAILPIT_URL` first, as for any smoke test run.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Places the value is stored | | |
| gitleaks findings | | |
| Can the default account read Secrets | | |
| Failed smoke test runs during a rotation | | |

## Part 1, make it work

Create each Secret by hand from your terminal, never from a file in git:

```bash
kubectl create secret generic shop-secrets \
  --from-literal=JWT_SECRET='<value>' \
  --from-literal=INTERNAL_TOKEN='<value>'
```

Then rotate `INTERNAL_TOKEN` by hand while the smoke test loop runs. Change the Secret and restart the services that use it.

<details>
<summary>Hint 1, base64 is not encryption</summary>

Anyone who can read the Secret can read the value:

```bash
kubectl get secret shop-secrets -o jsonpath='{.data.INTERNAL_TOKEN}' | base64 -d
```
</details>

<details>
<summary>Hint 2, rotating INTERNAL_TOKEN</summary>

Seven services share `INTERNAL_TOKEN`: users, catalog, cart, orders, payments, notifications and support. If one restarts with the new value before the others, its calls to `/internal/` paths are refused until the rest catch up. Plan the order of the restarts.
</details>

### Done when, part 1

- The shop runs with Secrets created by hand, and no secret value is in git.
- The part 1 column of your results table is filled in.

## Part 2, make it better

1. **Secrets Manager** holds the values.
2. **The External Secrets Operator** reads them and writes normal Kubernetes Secrets, so the services need no change.
3. **A role for the operator**, through EKS Pod Identity or IAM roles for service accounts, so no AWS access key is stored anywhere.
4. **Tight access.** Only the accounts that need a Secret can read it.
5. **A rotation runbook**, written down, for `INTERNAL_TOKEN` and for `JWT_SECRET`.

<details>
<summary>Hint 3, rotating JWT_SECRET</summary>

Every login token is signed with `JWT_SECRET`, and nine services check it. Change it and every logged-in customer and admin is logged out at once. Try it, and write down what the shop does.
</details>

<details>
<summary>Hint 4, SECRET_KEY_BASE</summary>

Only support uses `SECRET_KEY_BASE`, and Rails refuses to start in production without it. Find out what support signs or encrypts with it, then decide what a new value would break and how often it needs rotating. Rails documents it in its [security guide](https://guides.rubyonrails.org/security.html).
</details>

### Done when, part 2

- The values live only in Secrets Manager and in the cluster.
- gitleaks finds nothing.
- The default account answers `no`.
- You rotated `INTERNAL_TOKEN` with fewer failed smoke test runs than in part 1, and you know why.
