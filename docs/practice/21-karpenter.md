# Task 21: node autoscaling with Karpenter

**Optional.** Do this one if you want to. Nothing else depends on it.

On the EKS cluster from task 16, let Karpenter add servers when pods have no room, and remove them when they sit empty. Then run part of the shop on spot instances and keep it up when AWS takes one back.

In part 1 Karpenter adds and removes on-demand nodes. In part 2 you mix in spot instances, set limits, and make sure no service loses all its pods at once.

> **Cost.** This task runs on EKS and starts EC2 instances. Every minute costs money. Destroy everything at the end of each session, and run the cleanup check under "Done when" before you stop.

## What you'll learn

- The difference between scaling pods and scaling nodes. Task 10 added pods. When the nodes are full, new pods wait with nowhere to run, and only more nodes help.
- Karpenter's two objects. A NodePool says what kind of nodes Karpenter may start. An EC2NodeClass says how to start them in AWS, such as which subnets and which IAM role.
- Consolidation. Karpenter moves pods off a node that is barely used and removes it, to save money.
- Spot instances. They are spare EC2 capacity at a large discount, and AWS can take one back with a 2-minute warning.

## Before you start

- Tasks 10, 16 and 17. The databases should already be managed AWS services from task 17, so no data lives on a node Karpenter might remove.
- Karpenter's [getting started guide](https://karpenter.sh/docs/getting-started/getting-started-with-karpenter/), and the pages on [NodePools](https://karpenter.sh/docs/concepts/nodepools/), [NodeClasses](https://karpenter.sh/docs/concepts/nodeclasses/) and [disruption](https://karpenter.sh/docs/concepts/disruption/).
- The Kubernetes page on [PodDisruptionBudgets](https://kubernetes.io/docs/tasks/run-application/configure-pdb/).

## How to measure

**What these numbers mean.** A cluster sized for the busiest hour wastes money the other twenty-three hours. A cluster sized for a normal hour falls over at 8 PM when the sale starts. Node autoscaling closes that gap, but only if new nodes arrive before customers give up, and only if empty nodes really go away afterwards. Spot instances can cut the compute bill by more than half, which is why finance teams ask for them, and why engineers have to prove the shop survives losing one.

You record these numbers, once after part 1 and once after part 2.

### 1. Seconds from waiting pods to running pods

Give orders a CPU request, as in task 10. Then ask for more replicas than the current nodes can hold, and time how long until every pod is ready:

```bash
kubectl scale deployment/orders --replicas=20
time kubectl wait --for=condition=Ready pod \
  -l <orders label> --timeout=10m
```

### 2. Nodes, and what they cost per hour

Before, at the peak, and fifteen minutes after you scale back down, list the nodes with their type and whether they are spot or on-demand:

```bash
kubectl get nodes -L node.kubernetes.io/instance-type,karpenter.sh/capacity-type
```

Look up the hourly price of each instance type for your region on the [EC2 pricing page](https://aws.amazon.com/ec2/pricing/on-demand/), and the spot price in the EC2 console, then add them up.

### 3. Minutes until empty nodes are gone

After scaling orders back to its normal count, note the time, then watch until the extra nodes disappear:

```bash
kubectl get nodes --watch
```

### 4. Failed seconds when a node is taken away

Start the [request watcher](README.md#the-request-watcher). Pick the node that runs the most shop pods and delete its NodeClaim, which is how Karpenter tracks each node it started. That is close to what happens when AWS takes back a spot instance. Count the failed seconds.

```bash
kubectl get nodeclaims
kubectl delete nodeclaim <name>
```

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Seconds from waiting to running, 20 orders pods | | |
| Nodes at start, peak, 15 minutes after | | |
| Cost per hour at the peak | | |
| Minutes until empty nodes were gone | | |
| Failed seconds when a node was taken away | | |

## Part 1, make it work

1. Install Karpenter on your cluster. It needs an IAM role for itself and one for the nodes it starts, and an SQS queue for interruption warnings. The getting started guide creates all of them. Do it in Terraform, next to your task 16 code.
2. Create one NodePool that allows on-demand nodes of a few general-purpose instance types, and one EC2NodeClass.
3. Run measures 1 to 4.

<details>
<summary>Hint 1, the Terraform module</summary>

The community EKS module from task 16 has a `karpenter` submodule that creates the IAM roles, the instance profile and the SQS queue. The Karpenter software itself goes on with its Helm chart.
</details>

<details>
<summary>Hint 2, pods wait and no node comes</summary>

Karpenter decides from the pods' CPU and memory requests, not from what they really use. A pod with no request asks for nothing, so Karpenter sees no reason to add a node. Then read the Karpenter logs, in the namespace you installed it in:

```bash
kubectl logs -n <namespace> -l app.kubernetes.io/name=karpenter
```
</details>

### Done when, part 1

- Scaling orders to 20 made Karpenter start new nodes, and every pod became ready.
- Scaling back down made the extra nodes go away on their own.
- The part 1 column is filled in.

## Part 2, make it better

1. **Spot first.** Allow both spot and on-demand in the NodePool through the `karpenter.sh/capacity-type` requirement. Karpenter picks spot when it can. Allow many instance types, because spot capacity for any single type can run out.
2. **A ceiling.** Set `limits` on the NodePool, so a bug that asks for a thousand pods cannot buy a thousand nodes.
3. **No service loses every pod at once.** Run at least two replicas of each service, and give each one a PodDisruptionBudget that keeps at least one running.
4. **Calm disruption.** Set the NodePool's disruption budget, so Karpenter replaces only a few nodes at a time, and pick a `consolidateAfter` that fits your traffic.
5. **Interruption warnings.** Make sure Karpenter reads the SQS queue, so it moves pods off a spot node during the 2-minute warning instead of after the node is gone.

<details>
<summary>Hint 3, things that should not move</summary>

Kafka and any database still inside the cluster should stay on on-demand nodes. A separate NodePool with a taint, and tolerations only on those pods, keeps them apart. Better still, use the managed services from task 17.
</details>

<details>
<summary>Hint 4, the teardown order</summary>

Terraform did not create the nodes Karpenter started, so it does not know about them. If you destroy the cluster first, Karpenter is gone, and its instances keep running and costing money. Delete the NodePools first with `kubectl delete nodepool --all`, wait until `kubectl get nodeclaims` is empty, then run `terraform destroy`.
</details>

### Done when, part 2

- At the peak, most new nodes are spot, and the cost per hour is lower than in part 1.
- Deleting a NodeClaim cost fewer failed seconds than in part 1, and the smoke test passed straight after.
- Asking for more pods than the limit allows leaves the extra pods waiting, and no node above the limit starts.
- Cleanup: after `terraform destroy`, this prints nothing, so no instance Karpenter started is left running:
  ```bash
  aws ec2 describe-instances \
    --filters Name=tag-key,Values=karpenter.sh/nodepool \
              Name=instance-state-name,Values=running \
    --query 'Reservations[].Instances[].InstanceId' --output text
  ```
