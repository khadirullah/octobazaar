# Task 19: keep every version current

Find every version the shop depends on, from the language runtimes down to single libraries, and bring the outdated ones up to date without breaking the shop. Then make the updates arrive on their own every week.

In part 1 you check and upgrade by hand. In part 2 a bot opens the upgrade pull requests, CI tests them, and the small ones merge themselves.

## What you'll learn

- Where each language keeps its list of dependencies, and the command that shows what is out of date.
- Support policies. LTS means long-term support, a release line that gets security fixes for years. End of life means no fixes at all.
- Reading a changelog for breaking changes before you upgrade.
- Dependabot or Renovate, grouped pull requests, and merging only what CI has tested.

## Before you start

- Tasks 1 and 3. The bot in part 2 relies on your CI pipeline to catch a bad upgrade.
- [endoflife.date](https://endoflife.date/), which lists the support dates of most runtimes, databases and tools.
- GitHub's [Dependabot options reference](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference), or the [Renovate docs](https://docs.renovatebot.com/) if you prefer Renovate.

## How to measure

**What these numbers mean.** Every library the shop uses gets security fixes, and every runtime has a date after which it gets none. A team that upgrades a little every week makes small jumps that rarely break anything. A team that waits two years faces one big jump with many breaking changes at once, often in a hurry because a security hole has been announced that day. Security reviews and customer audits ask how old your dependencies are and whether any runtime is past its end of life.

You record these numbers, once after part 1 and once after part 2.

### 1. Outdated packages per service

Each language has its own command. Run it in the service's folder, with its packages installed:

| Service | Language | Command |
|---|---|---|
| catalog, web, admin | Node.js | `npm outdated` |
| users | PHP | `composer outdated --direct` |
| cart, notifications | Python | `pip list --outdated`, inside the service's virtual environment |
| orders | Java | `./mvnw versions:display-dependency-updates` |
| payments | C# | `dotnet list package --outdated` |
| shipping | Go | `go list -u -m -f '{{if .Update}}{{.}}{{end}}' all` |
| reviews | Rust | `cargo outdated --root-deps-only`, after `cargo install cargo-outdated` |
| invoices | Kotlin | Gradle has no built-in command. See hint 1 |
| support | Ruby | `bundle outdated --only-explicit` |

Count only the packages the service names itself, not the packages those pull in. Each command above already does that, except `pip list`, which shows everything installed.

### 2. Libyears

A libyear is how far behind one dependency is, in years. A library whose installed release came out one year before its newest release counts as 1 libyear. Add them up for the whole shop to get one number for how stale it is. [libyear.com](https://libyear.com/) lists a tool for each language. Measure at least the Node.js and Python services.

### 3. Runtimes past or near end of life

For each runtime and database, write down the version in use and its end-of-support date from endoflife.date. The site has an API, so one command per product prints the dates:

```bash
curl -s https://endoflife.date/api/v1/products/nodejs | jq '.result.releases[] | {name, eolFrom}'
```

Count how many are already past end of life, and how many reach it within six months.

### 4. Known vulnerabilities in the images

Scan each image from task 1 with Trivy, the scanner from task 3:

```bash
trivy image --severity HIGH,CRITICAL --quiet <image>
```

Add up the totals across all images.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Outdated packages, all services | | |
| Libyears, Node.js and Python services | | |
| Runtimes past end of life | | |
| Runtimes reaching end of life within six months | | |
| HIGH and CRITICAL vulnerabilities, all images | | |
| Days from a release to its merge, slowest package | | |

## Part 1, make it work

1. **The version table.** One table, in a file in your repo, with every version the shop depends on: each runtime, each framework, each base image, the databases, Kafka, Redis, and the tools you run, such as kubectl and Terraform. Add the end-of-support date beside each.
2. **One upgrade, start to finish.** Pick one service. Read the changelog of each outdated package between your version and the newest. Upgrade, run its tests, build its image, deploy it with the [request watcher](README.md#the-request-watcher) running, and run the smoke test.
3. **The rest, one service at a time.**

Two real cases are waiting for you:

- The cart and notifications tests print a deprecation warning from httpx. Read it, find what replaces the old call, and make the warning go away.
- catalog runs on Node.js 24 while web and admin run on Node.js 26. The [catalog README](../../services/catalog/README.md#what-it-needs) explains why. Check whether that is still true.

<details>
<summary>Hint 1, Gradle</summary>

The [Gradle Versions Plugin](https://github.com/ben-manes/gradle-versions-plugin) adds a `dependencyUpdates` task that lists outdated dependencies. Add it to `build.gradle.kts`, then run `./gradlew dependencyUpdates`.
</details>

<details>
<summary>Hint 2, where breaking changes are written</summary>

Look for a `CHANGELOG.md` in the project's repo, or its GitHub releases page. Search for "breaking", "removed" and "deprecated". A major version, the first number in `2.16.2`, is where breaking changes are allowed. Upgrade one major version at a time, never two at once.
</details>

<details>
<summary>Hint 3, the catalog check</summary>

The Kafka client downloads a binary built for one Node.js version. Each version has a number for its binary interface, which `node -p process.versions.modules` prints. Look at the assets of the client's newest [GitHub release](https://github.com/confluentinc/confluent-kafka-javascript/releases) for a file with `node-v` and that number in its name.
</details>

### Done when, part 1

- The version table exists, and every row has an end-of-support date.
- At least one service is fully upgraded, its tests and the smoke test pass, and the request watcher logged no failed second during its deploy.
- The httpx warning no longer appears in the test output.
- No runtime in the table is past its end of life.

## Part 2, make it better

1. **One bot config for the whole repo.** Dependabot reads `.github/dependabot.yml`. Add an entry for every package ecosystem the shop uses, which is eleven, counting Dockerfiles and GitHub Actions.
2. **Grouped updates.** One pull request per ecosystem per week for minor and patch updates, instead of one per package. Major updates come alone, because each needs reading.
3. **CI decides.** The pipeline from task 3 runs on every bot pull request. A failing test blocks the merge.
4. **Patch updates merge themselves.** Patch versions, the last number in `2.16.2`, promise no breaking changes. Merge those automatically once CI passes. Everything else waits for a person.
5. **Measure the delay.** For a few weeks, note when a new release came out and when its pull request merged.

<details>
<summary>Hint 4, ecosystem names</summary>

Dependabot calls them `npm`, `composer`, `pip`, `maven`, `nuget`, `gomod`, `cargo`, `gradle`, `bundler`, `docker` and `github-actions`. The `directories` key takes a list, so one entry can cover catalog, web and admin together.
</details>

<details>
<summary>Hint 5, merging only patches</summary>

GitHub's page on [automating Dependabot with GitHub Actions](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/automating-dependabot-with-github-actions) shows a workflow that reads the update type with [dependabot/fetch-metadata](https://github.com/dependabot/fetch-metadata) and turns on auto-merge when it is `version-update:semver-patch`. Auto-merge also has to be allowed in the repo settings, and the branch needs a rule that requires CI to pass.
</details>

### Done when, part 2

- One config covers all eleven ecosystems, and the first week's pull requests arrive grouped.
- A patch update merged on its own after CI passed, and a major update is still waiting for review.
- A bot pull request that breaks a test stays unmerged.
- Your table shows both columns, and the slowest package took fewer days to merge than in part 1.
