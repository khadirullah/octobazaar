# Task 16: build the AWS side with Terraform

Write Terraform that creates everything the shop needs in AWS: a VPC, an EKS cluster, RDS databases and the ECR repositories. Run it, use it, then destroy it.

In part 1 you write it as one flat folder with the state on your laptop. In part 2 you make it safe for a team and reusable for a second environment.

## What you'll learn

- Terraform state, and why it lives in S3 with a lock.
- Modules, and when to use a community module instead of writing your own.
- Public and private subnets, and what belongs in each.
- Destroying everything cleanly, so nothing keeps costing money.

## Before you start

- Tasks 3 and 4.
- The [AWS provider docs](https://registry.terraform.io/providers/hashicorp/aws/latest/docs), the [EKS module](https://registry.terraform.io/modules/terraform-aws-modules/eks/aws/latest), the [S3 backend](https://developer.hashicorp.com/terraform/language/backend/s3) and [state locking](https://developer.hashicorp.com/terraform/language/state/locking).

## How to measure

**What these numbers mean.** In a company, several people change the same infrastructure. Terraform remembers what it built in a state file. If that file sits on one laptop, nobody else can safely change anything, and a lost laptop means Terraform forgets what exists. If two people apply at the same moment without a lock, they can break the state. And every environment you can build from code in minutes is one you can also throw away at night to save money.

You record these numbers, once after part 1 and once after part 2.

### 1. Minutes to build and to destroy

```bash
time terraform apply -auto-approve
time terraform destroy -auto-approve
```

Read the `real` line of each. EKS alone usually takes several minutes, so expect a long wait.

### 2. What a teammate sees

Play two people with two clones of your repo in two folders, each with its own terminal.

1. In the first clone, build everything with `terraform apply`.
2. Still in the first clone, make a small change, such as a new tag, run `terraform apply` again and leave it waiting at its `yes` question.
3. In the second clone, run `terraform plan`, then `terraform apply`.

Write down what the second clone does:

- In part 1, the state sits on the first laptop. The second clone has no state, so its plan wants to create everything again, as if nothing existed. If you let it apply, it fails on names that already exist, or builds a second copy that costs money. Answer `no`.
- In part 2, the state is shared and locked. The second clone sees what already exists, and its apply stops with an error that starts with `Error acquiring the state lock` until the first one finishes.

The local state locks too, but only for two terminals on the same machine and folder. A teammate is never in your folder.

### 3. Changes needed for a second environment

Count the files you would copy or edit to build a second, smaller copy of everything, such as a staging environment.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Minutes to build | | |
| Minutes to destroy | | |
| What the second clone did | | |
| Files to copy or edit for a second environment | | |

## Part 1, make it work

One folder with a few `.tf` files, the default local state, and every value written straight into the files. Build it, deploy the shop onto it, and destroy it.

> [!WARNING]
> EKS charges for the control plane every hour it exists, and NAT gateways and RDS charge by the hour too. Run `terraform destroy` at the end of every practice session.

<details>
<summary>Hint 1, which versions RDS offers</summary>

RDS can lag behind the newest PostgreSQL and MySQL releases. Check which major versions RDS offers before you write the engine version. Then decide whether to run an older version on RDS or keep that database in the cluster.
</details>

### Done when, part 1

- `terraform apply` from an empty account builds everything, and the shop runs on it.
- A second `terraform plan` right after shows no changes.
- `terraform destroy` leaves nothing behind. Check the EC2, RDS and VPC pages, and the load balancers.

## Part 2, make it better

1. **Remote state** in an S3 bucket you create by hand once. Make it private, encrypted and versioned. State can hold passwords.
2. **A lock**, so two applies cannot overlap. The S3 backend can lock the state itself. Read about its `use_lockfile` setting.
3. **Modules** for the VPC, the cluster and the databases, either your own or community ones.
4. **Variables** for every value that differs between environments, with one `.tfvars` file per environment.

<details>
<summary>Hint 2, why the state bucket is made by hand</summary>

Terraform needs the bucket before it can store any state, so the bucket cannot be part of the state it holds. Create it once with the AWS console, the CLI or a tiny separate Terraform folder.
</details>

### Done when, part 2

- The second clone sees the same state as the first, and its apply waits with `Error acquiring the state lock`.
- A second environment needs only a new `.tfvars` file.
- No state file and no secret value is in git.
