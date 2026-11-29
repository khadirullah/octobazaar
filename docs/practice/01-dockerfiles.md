# Task 1: a Dockerfile for every service

Write a Dockerfile for each of the twelve parts of the shop: ten services and two web apps. They use ten languages, so each one teaches a different build.

The task has two parts. In part 1 you write the plain Dockerfile most people write first, and measure it. In part 2 you apply the best practices and measure again. The numbers show you what each practice is worth.

## What you'll learn

- How each language ships, such as a jar for Java, one fat jar with every library inside for Kotlin, a static binary for Go, a compiled binary with a C library inside for Rust, Ruby code with gems that compiled C while they installed, and plain files for React.
- Measuring an image: its size, how long a clean build takes, and how long a rebuild takes after a small change.
- Multi-stage builds, where one stage compiles the code and a smaller stage only runs it.
- Layer caching, smaller base images and running as a user other than root.

## Before you start

- Docker 23 or newer. From that version, `docker build` uses BuildKit, the build engine that prints `CACHED` for reused steps.
- Read the README of each service. Its "Run it" section lists the exact build and start commands.

## How to measure

You record three numbers for every image, once after part 1 and once after part 2.

### 1. Clean build time

A clean build ignores every cached step, like a build on a new CI machine. Measure it with `time` in front of the build:

```bash
time docker build --no-cache -t octobazaar-catalog:part1 services/catalog
```

`time` prints three lines when the build ends. Read the `real` line. It is the time that passed on the clock. From a test build of a tiny image:

```
real	0m9.766s
user	0m0.206s
sys	0m0.081s
```

The first build also downloads the base image, which makes it slower than the rest. Run the build once and throw that number away. Then run it three more times and write down the middle one of the three, because times change from run to run.

### 2. Rebuild time after a one-line change

**What this number means.** In a company, a developer changes some code and pushes it. Someone reviews the pull request, approves it, and it is merged into the `main` branch. Then the image has to be built again with the new code. Usually a CI pipeline does that, such as GitHub Actions, Jenkins or whatever the company uses. This happens many times a day, so this rebuild is the build people wait for most.

The new image then goes out in steps. Test environments, such as dev and staging, usually get it on their own as soon as the build passes, which is called continuous deployment. Production usually waits until the testers approve the release, and then someone starts the deploy by hand, which is called continuous delivery. In the strict meaning used in interviews, continuous deployment sends every passing change all the way to production with no person involved, so a flow with a manual production step counts as continuous delivery as a whole. [Task 18](18-two-environments.md) sets up this kind of flow.

Here you play the developer. You make a small change to the code by hand, then rebuild and time it, the way the pipeline would.

**Why it can be fast or slow.** Docker remembers the result of every step from the last build. This saved work is called the build cache. On the next build, Docker checks each step in order:

- When nothing a step uses has changed, Docker reuses the saved result and prints `CACHED`. That takes almost no time.
- At the first step whose files changed, Docker runs that step again, and every step after it.

So the rebuild time depends on how early in the Dockerfile your code is copied in.

**Make the change.** Add one comment line at the end of the service's main file. A comment changes nothing about how the service works, but Docker sees that the file is different and acts the same as for a real code change. Run the line for the service you are measuring, from the root of the repo:

```bash
echo '// rebuild test' >> services/catalog/src/server.ts
echo '// rebuild test' >> services/users/public/index.php
echo '# rebuild test'  >> services/cart/app/main.py
echo '// rebuild test' >> services/orders/src/main/java/com/octobazaar/orders/OrdersApplication.java
echo '// rebuild test' >> services/payments/src/Octobazaar.Payments/Program.cs
echo '# rebuild test'  >> services/notifications/app/main.py
echo '// rebuild test' >> services/shipping/cmd/shipping/main.go
echo '// rebuild test' >> services/reviews/src/main.rs
echo '// rebuild test' >> services/invoices/src/main/kotlin/com/octobazaar/invoices/Main.kt
echo '# rebuild test'  >> services/support/app/controllers/application_controller.rb
echo '// rebuild test' >> apps/web/src/main.jsx
echo '// rebuild test' >> apps/admin/src/main.jsx
```

Python and Ruby files use `#` for a comment. The others use `//`.

**Time the rebuild.** Build without `--no-cache`, so Docker can use what it saved. For catalog:

```bash
time docker build -t octobazaar-catalog:part1 services/catalog
```

Read the `real` line, as for the clean build.

**Undo the change**, so the next run starts from the same code:

```bash
git checkout -- services/catalog/src/server.ts
```

`git status` should then show no changed files. Run the change, the build and the undo three times, and keep the middle number.

A real CI machine is often brand new for every run, so it has no build cache at all, unless the pipeline saves the cache somewhere. Task 3 covers that.

To see which steps ran again, add `--progress=plain` to the build. Each step either runs again or prints `CACHED`:

```
#6 [2/3] COPY app.txt /app.txt
#6 CACHED
```

Write down which step is the first one that runs again. Every step after it runs again too. In part 2 you reorder the Dockerfile so the step that copies your code comes as late as it can.

### 3. Image size

```bash
docker image ls octobazaar-catalog
```

Recent Docker versions show two size columns. From a test image:

```
IMAGE            ID             DISK USAGE   CONTENT SIZE   EXTRA
sizetest:plain   c0020591a27d       6.83MB         2.23MB
```

| Column | Meaning |
|---|---|
| `CONTENT SIZE` | The compressed size. This is close to what a registry stores and what a server downloads before it starts the container |
| `DISK USAGE` | The unpacked size on this machine's disk |

Older Docker versions show one `SIZE` column, which is the unpacked size. Compare the same column every time.

### Your results table

Copy this table into your notes and fill it in, one row per image:

| Image | Part 1 size | Part 2 size | Smaller by | Part 1 clean build | Part 2 clean build | Part 1 rebuild | Part 2 rebuild |
|---|---|---|---|---|---|---|---|
| catalog | | | | | | | |
| users | | | | | | | |
| cart | | | | | | | |
| orders | | | | | | | |
| payments | | | | | | | |
| shipping | | | | | | | |
| reviews | | | | | | | |
| invoices | | | | | | | |
| support | | | | | | | |
| notifications | | | | | | | |
| web | | | | | | | |
| admin | | | | | | | |

"Smaller by" is a percentage. Take the part 1 size minus the part 2 size, divide by the part 1 size, and multiply by 100. For example, an image going from 800 MB to 200 MB is 600 divided by 800, times 100, which is 75% smaller.

## Part 1, make it work

Write one plain Dockerfile per service:

- Start from the language's official image, the full one, not a slim one.
- Copy the whole service folder in.
- Install the dependencies, build, and start the service with the commands from its README.

Running as root is fine for part 1. Part 2 fixes it.

<details>
<summary>Hint 1, where to start</summary>

Start with shipping, in Go. It has no dependencies outside Go, so the Dockerfile is the shortest. Then do the others, from the language you know best to the one you know least.
</details>

<details>
<summary>Hint 2, the catalog trap</summary>

The catalog's Kafka client downloads a ready-made native library during `npm ci`. That library is built for one kind of Linux. One built for Debian does not run on Alpine, because Alpine uses a different C library called musl. Install the packages on the same base image the service runs on. [services/catalog/README.md](../../services/catalog/README.md) has the details.

Catalog is also the one Node service with a compile step. `npm run build` turns `src/` into `dist/`, and that needs the dev dependencies, TypeScript among them. The service itself runs only `dist/` with the packages under `dependencies`.
</details>

<details>
<summary>Hint 3, the PHP service</summary>

`php -S` handles one request at a time and is only for a laptop. In the image, serve the `public/` folder with Apache or PHP-FPM. Apache needs `mod_rewrite` and must allow `.htaccess`, because `public/.htaccess` sends every path to `index.php`. The service also needs the `pdo_mysql` extension.
</details>

<details>
<summary>Hint 4, web and admin</summary>

`npm run build` writes plain files to `dist/`. In part 1, serve them with `npx vite preview --host 0.0.0.0`, which listens on port 4173. It forwards `/api/...` to the services the same way the dev server does, reading `CATALOG_URL`, `ORDERS_URL` and the others from the environment.

`vite preview` is for checking a build, not for real traffic. In part 2, the last stage becomes a web server such as nginx, holding only `dist/`. It must send `/api/...` to the services and answer every other unknown path with `index.html`. Both README files explain why.
</details>

<details>
<summary>Hint 5, the Rust service</summary>

reviews uses librdkafka, a Kafka library written in C, and compiles it from source during `cargo build`. That step needs `cmake` and a C and C++ compiler. The official `rust` image has the compilers but not cmake, so the first build stops with `failed to run custom build command for rdkafka-sys`. Read [services/reviews/README.md](../../services/reviews/README.md#how-it-builds) first.

Use the `rust` image tag that matches `rust-toolchain.toml`. If they differ, rustup downloads the pinned version during every build.

Expect the first build to take minutes, not seconds. Cargo compiles every library from source, librdkafka included.
</details>

<details>
<summary>Hint 6, the Kotlin service</summary>

invoices builds with the Gradle wrapper, `./gradlew`, so the image needs a JDK 25 but no Gradle install. On its first run the wrapper downloads Gradle itself, a 135 MB zip, and then every library. Read [services/invoices/README.md](../../services/invoices/README.md#how-it-builds) first, and watch how long that download takes in your clean build.

`./gradlew shadowJar` writes one jar with every library inside, `build/libs/invoices.jar`. It runs with `java -jar` and needs nothing next to it.

The service needs a folder for its PDFs, named by `INVOICE_DIR`. It never creates that folder, so `/health/ready` answers 503 until the folder exists and the service's user can write to it.
</details>

<details>
<summary>Hint 7, the Ruby service</summary>

support installs its gems with Bundler, and nine of them compile C code while they install, mysql2 among them. Start from the full `ruby` image with the tag that matches `.ruby-version`. It has the compiler. Then read the build errors you get when you try the slim image once. [services/support/README.md](../../services/support/README.md#how-it-builds) explains each one.

Two settings matter at start. `RAILS_ENV=production` makes Rails run as a server should, and production refuses to start without `SECRET_KEY_BASE`. Pass that value in when the container runs. Never write it into the image.

The image runs `bundle exec puma -C config/puma.rb`. The tables come from `bin/rails db:migrate`, a separate command, the same way the other services have a `migrate` command.
</details>

### Done when, part 1

- `docker build` works for all twelve, from a clean clone.
- Every service answers `200` on `/health/live` once started with its settings, and web and admin show their home page.
- Your results table has the part 1 columns filled in for all twelve.

## Part 2, make it better

Now apply the best practices, one at a time, and rebuild after each one, so you see what each one is worth:

1. A `.dockerignore` file, so `node_modules`, `target`, `build`, `.gradle`, `bin`, `obj` and `.venv` never reach the build, nor `.bundle`, `vendor/bundle`, `log` and `tmp` for Ruby.
2. Dependencies before code. Copy only the dependency file first, such as `package.json`, `pom.xml` or `go.mod`, and install. Copy the source after that.
3. A multi-stage build. The first stage has the compiler and build tools. The last stage gets only what the service needs to run.
4. A smaller base image for the last stage, such as a slim image, a distroless image or, for Go, an empty one.
5. A user other than root.

Docker's guides on [multi-stage builds](https://docs.docker.com/build/building/multi-stage/) and [building best practices](https://docs.docker.com/build/building/best-practices/) explain each one.

<details>
<summary>Hint 8, why the order of the copy matters</summary>

Docker reuses a cached step only when everything before it is unchanged. When the whole folder is copied before the install, any code change makes the install run again. When only the dependency file is copied first, a code change leaves the install step `CACHED`. Check it with `--progress=plain`.
</details>

<details>
<summary>Hint 9, the smallest image</summary>

shipping builds with `CGO_ENABLED=0` into one static file, which needs no C library at runtime. Its last stage can start from an empty image. Java, Kotlin and .NET still need a runtime in the last stage, but not the full SDK. For the two JVM services that means a JRE image, not a JDK one.
</details>

<details>
<summary>Hint 10, caching the Rust dependency build</summary>

Cargo has no command that only downloads and builds the dependencies, like `npm ci` does. So copying `Cargo.toml` and `Cargo.lock` first is not enough on its own. Two common ways around it:

- Build once with a placeholder `src/main.rs`, so the dependencies land in their own layer, then copy the real `src/` and build again.
- [cargo-chef](https://github.com/LukeMathWalker/cargo-chef), a tool that does the same thing in two commands.

Compare the rebuild time after a one-line change with and without it. A BuildKit cache mount on cargo's registry and target folders is a third option worth measuring.

The release binary needs glibc, so the last stage needs a C library, such as a slim Debian image or a distroless image that includes glibc. Try an empty image or Alpine once and read the error.
</details>

<details>
<summary>Hint 11, caching the Gradle download</summary>

Two downloads happen before Gradle compiles anything, first Gradle itself, then the libraries. Both depend only on a few files: `gradlew`, `gradle/wrapper/`, `settings.gradle.kts`, `build.gradle.kts`, `gradle/libs.versions.toml` and `gradle.lockfile`. Copy those first and run a Gradle task that downloads the libraries without compiling `src/`, so both downloads land in their own layer. Then copy `src/` and build the jar.

Look for a task that resolves every dependency, and check with `--progress=plain` that a code change leaves that layer `CACHED`. A BuildKit cache mount on the Gradle home folder is another option worth measuring.

The JVM sizes its heap from the memory it sees, so try the image once with a memory limit such as `docker run -m 300m`. The invoices README says which setting keeps the JVM inside the limit.
</details>

<details>
<summary>Hint 12, the Ruby gems in two stages</summary>

`Gemfile` and `Gemfile.lock` decide every gem, so copy those two first and run `bundle install`. A code change then leaves that layer `CACHED`.

The compiler and the MySQL client headers are needed only while the gems install. Put them in the build stage only. The final stage needs the compiled gems and the client library they load. A slim Ruby image plus Debian's `libmariadb3` package is enough. Copy only the library file, not the package, and see what MySQL 9.7 says when the service logs in. The support README names the trap.

The tests and WebMock are not needed in production. Look up `bundle config set without`. The Gemfile has one such group, `test`. Also check where Bundler put the gems, because the final stage needs that folder and the setting that points to it.
</details>

### Done when, part 2

- Your results table has every column filled in, and you can say which practice saved the most for each image.
- Every container runs as a user other than root. This prints a user name or number, not an empty line:
  ```bash
  docker inspect --format '{{.Config.User}}' <image>
  ```
- Every service still answers `200` on `/health/live`, and the shop's home page shows products through the new web image.
