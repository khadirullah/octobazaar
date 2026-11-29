// Builds the invoices service. The versions live in gradle/libs.versions.toml.
//
//   ./gradlew test        runs the tests
//   ./gradlew shadowJar   builds build/libs/invoices.jar, one jar with every library inside

plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.shadow)
    application
}

group = "com.octobazaar"
version = "1.0.0"

kotlin {
    // Java 25, the same as orders. Gradle looks for an installed JDK 25 and
    // stops with an error when it finds none.
    jvmToolchain(25)
}

application {
    mainClass = "com.octobazaar.invoices.MainKt"
}

// gradle.lockfile pins every library, including the ones the libraries below
// pull in. After changing a version, run: ./gradlew dependencies --write-locks
dependencyLocking {
    lockAllConfigurations()
}

dependencies {
    implementation(libs.ktor.server.core)
    implementation(libs.ktor.server.cio)
    implementation(libs.ktor.server.content.negotiation)
    implementation(libs.ktor.server.status.pages)
    implementation(libs.ktor.serialization.kotlinx.json)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kafka.clients)
    implementation(libs.flyway.core)
    implementation(libs.flyway.postgresql)
    implementation(libs.postgresql)
    implementation(libs.hikaricp)
    implementation(libs.jjwt.api)
    runtimeOnly(libs.jjwt.impl)
    runtimeOnly(libs.jjwt.gson)
    implementation(libs.micrometer.prometheus)
    implementation(libs.openpdf)
    implementation(libs.slf4j.api)
    implementation(libs.logback.classic)

    testImplementation(libs.ktor.server.test.host)
    testImplementation(libs.kotlin.test)
    testImplementation(platform(libs.junit.bom))
    testImplementation(libs.junit.jupiter)
    testRuntimeOnly(libs.junit.platform.launcher)
}

tasks.test {
    useJUnitPlatform()
    // The tests are small. A low limit keeps them friendly to small CI runners.
    maxHeapSize = "256m"
    testLogging {
        events("failed")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
    }
}

tasks.shadowJar {
    archiveFileName = "invoices.jar"
    // Flyway, Ktor and the PostgreSQL driver find their parts through files in
    // META-INF/services. Several libraries ship a file with the same name, so
    // the lines are merged instead of the first file winning. Merging only
    // works when those duplicates reach it, hence INCLUDE for these files.
    duplicatesStrategy = DuplicatesStrategy.EXCLUDE
    mergeServiceFiles()
    filesMatching(listOf("META-INF/services/**", "META-INF/*.kotlin_module")) {
        duplicatesStrategy = DuplicatesStrategy.INCLUDE
    }
}
