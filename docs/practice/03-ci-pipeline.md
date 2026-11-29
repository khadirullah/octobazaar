# Task 3: a CI pipeline that tests, scans and pushes

Build a pipeline that runs on every push. It runs the tests, builds the images, scans them for known security holes and pushes them to Amazon ECR, the AWS image registry.

The steps below use GitHub Actions. Jenkins, GitLab CI and the others work the same way, with different file formats.

In part 1 you build the plain pipeline most people write first, which does everything on every push. In part 2 you make it fast and safe.

## What you'll learn

- Running tests for ten languages in one pipeline.
- Building only what changed, and reusing the build cache between runs.
- Image scanning, and deciding which findings block a release.
- Logging in to AWS from CI without storing an access key.
- Tagging images so you always know which commit is running.

## Before you start

- Task 1.
- Each service README has a test section with its exact command.
- [GitHub Actions workflow syntax](https://docs.github.com/en/actions/writing-workflows/workflow-syntax-for-github-actions), [Trivy](https://trivy.dev/docs/latest/) and [Amazon ECR](https://docs.aws.amazon.com/AmazonECR/latest/userguide/what-is-ecr.html).

## How to measure

**What these numbers mean.** A developer's pull request is approved and merged into `main`. The pipeline now runs before the new code can reach any environment. While it runs, the developer waits, and a fix for a live bug waits too. A pipeline that rebuilds all twelve images for a one-line change in one service wastes that time on every merge.

There is a second number that matters as much. An AWS access key stored in CI never expires on its own. If it leaks, anyone can use it until someone notices.

You record these numbers, once after part 1 and once after part 2.

### 1. Pipeline time for a change in one service

Make the same kind of one-line change as in [task 1](01-dockerfiles.md#2-rebuild-time-after-a-one-line-change), in one service only, and push it:

```bash
echo '# rebuild test' >> services/cart/app/main.py
git commit -am "Test pipeline timing"
git push
```

Open the run in the repo's **Actions** tab. The run page shows **Total duration** at the top. In Jenkins, the build page shows the duration of each build.

Push three such changes, one after another, and keep the middle time. Undo the test change afterwards with one more commit.

### 2. Jobs that ran

On the same run page, count the jobs that ran. For a change in cart, the useful work is cart's tests and cart's image. Every other job that ran is waste.

### 3. Stored AWS keys

In the repo, open **Settings**, then **Secrets and variables**, then **Actions**. Count the secrets that hold an AWS access key or secret key.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Pipeline time for a change in cart | | |
| Jobs that ran for a change in cart | | |
| Stored AWS keys | | |

## Part 1, make it work

One workflow file that runs on every push to `main`:

1. Runs the tests of all twelve parts.
2. Builds all twelve images.
3. Logs in to ECR with an access key stored in GitHub secrets.
4. Pushes the images with the tag `latest`.

> [!WARNING]
> A stored access key is fine for practice with an IAM user that can only push to ECR. Delete the key when you finish part 2. Production pipelines log in with short-lived tokens instead, which part 2 sets up.

<details>
<summary>Hint 1, the test commands</summary>

| Service | Command |
|---|---|
| catalog | `npm test` |
| users | `vendor/bin/phpunit` |
| cart, notifications | `python -m pytest` |
| orders | `./mvnw test` |
| payments | `dotnet test` |
| shipping | `go test ./...` |
| reviews | `cargo test` |
| invoices | `./gradlew test` |
| support | `bin/rails test` |
| web, admin | `npm test` |

None of them need Kafka. Only support needs a database, which hint 5 covers.
</details>

### Done when, part 1

- A push to `main` runs every test, then pushes all twelve images to ECR.
- A failing test stops the pipeline before any push.
- The part 1 column of your results table is filled in.

## Part 2, make it better

Apply these one at a time and measure after each:

1. **One job per service, with a path filter.** Each job runs only when its own folder changed.
2. **Dependency caching.** The setup steps for Node, Python, Java, .NET and Go can each save downloaded packages between runs. Rust needs a cache step of its own, Gradle has its own setup action, and the Ruby setup action can cache the installed gems.
3. **Build cache for Docker.** Save the image build cache between runs, so a new runner does not start from nothing. Docker's guide is [cache management with GitHub Actions](https://docs.docker.com/build/ci/github-actions/cache/).
4. **A scan gate.** Scan each image with Trivy before the push. A high or critical finding stops the pipeline, unless you wrote down why it is accepted.
5. **No stored keys.** Log in to AWS with OpenID Connect, then delete the stored key.
6. **Commit tags.** Tag each image with the commit hash instead of `latest`.

<details>
<summary>Hint 2, no stored AWS keys</summary>

GitHub can prove to AWS which repo and branch a job runs from, with a token that lasts minutes. AWS then lets that job take on a role you made, limited to that repo and branch. GitHub's guide is [configuring OpenID Connect in AWS](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services).
</details>

<details>
<summary>Hint 3, Rust in CI</summary>

`cargo test` in reviews compiles every library from source first, librdkafka included, so it needs cmake on the runner and takes minutes on a cold runner. Two folders are worth caching between runs, cargo's download folder under `~/.cargo` and the `target` folder, with `Cargo.lock` in the cache key. `rust-toolchain.toml` tells rustup which Rust version to install, so the runner and your laptop build with the same one.
</details>

<details>
<summary>Hint 4, Gradle in CI</summary>

`./gradlew test` in invoices downloads Gradle itself on a new runner, then every library, before it compiles anything. Both land in the Gradle home folder, `~/.gradle`. Cache the wrapper download and the library cache, with `gradle/wrapper/gradle-wrapper.properties`, the `*.gradle.kts` files, `gradle/libs.versions.toml` and `gradle.lockfile` in the cache key. GitHub's `setup-java` action can cache Gradle, and Gradle publishes its own `setup-gradle` action. Compare the test job's time with and without the cache.
</details>

<details>
<summary>Hint 5, Ruby in CI</summary>

support's tests talk to a real MySQL server. They empty a test database and load `db/schema.rb` into it, so the test job needs MySQL running next to it. GitHub Actions can start one as a [service container](https://docs.github.com/en/actions/tutorials/use-containerized-services/use-docker-service-containers) for the length of the job.

Things to work out:

- How the test job waits until MySQL accepts logins, because the container starts before the server inside it is ready.
- Which user and database the tests log in with. The service README lists `DB_HOST`, `DB_USER`, `DB_PASSWORD` and `DB_TEST_NAME`, and the user needs every right on the test database, `DROP` and `CREATE` included.
- How the runner gets Ruby 4.0.10, the version in `.ruby-version`.

`bundle install` compiles nine gems from C source, `mysql2` among them, so it needs a compiler and the MySQL or MariaDB client headers on the runner. The [`ruby/setup-ruby`](https://github.com/ruby/setup-ruby) action reads `.ruby-version` and can cache the installed gems, with `Gemfile.lock` in the cache key.
</details>

<details>
<summary>Hint 6, why not latest</summary>

`latest` changes under you. Two servers can pull `latest` an hour apart and run different code under the same tag, and nobody can tell which commit is live. A commit hash never changes its meaning.
</details>

### Done when, part 2

- A change in cart runs only cart's jobs.
- The pipeline time for a change in cart is lower than in part 1, and your table shows by how much.
- A high or critical finding fails the scan.
- The images in ECR carry the commit hash, and the repo stores no AWS key.
