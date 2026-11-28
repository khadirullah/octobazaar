using System.Reflection;
using Npgsql;

namespace Octobazaar.Payments.Data;

// Applies the SQL files in migrations/ in name order, once each.
// Run it with: dotnet Octobazaar.Payments.dll migrate
public sealed class Migrator(NpgsqlDataSource dataSource, ILogger<Migrator> logger)
{
    // Any fixed number works. Two copies of migrate started at once wait for each other on it.
    private const long MigrationLockId = 4_800_400;

    public async Task RunAsync(CancellationToken cancellationToken = default)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);

        await Execute(connection, null, $"SELECT pg_advisory_lock({MigrationLockId})", cancellationToken);
        try
        {
            await Execute(connection, null, """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    version    TEXT PRIMARY KEY,
                    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
                )
                """, cancellationToken);

            var applied = await AppliedVersions(connection, cancellationToken);
            var pending = MigrationFiles().Where(file => !applied.Contains(file.Version)).ToList();

            if (pending.Count == 0)
            {
                logger.LogInformation("Database is up to date, {Count} migrations applied", applied.Count);
                return;
            }

            foreach (var migration in pending)
            {
                await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
                await Execute(connection, transaction, migration.Sql, cancellationToken);

                await using var record = new NpgsqlCommand("INSERT INTO schema_migrations (version) VALUES (@version)", connection, transaction);
                record.Parameters.AddWithValue("version", migration.Version);
                await record.ExecuteNonQueryAsync(cancellationToken);

                await transaction.CommitAsync(cancellationToken);
                logger.LogInformation("Applied migration {Version}", migration.Version);
            }
        }
        finally
        {
            await Execute(connection, null, $"SELECT pg_advisory_unlock({MigrationLockId})", CancellationToken.None);
        }
    }

    private sealed record MigrationFile(string Version, string Sql);

    // The files are embedded in the dll. A resource name looks like
    // Octobazaar.Payments.migrations.001_create_tables.sql, and the version is 001_create_tables.
    private static IEnumerable<MigrationFile> MigrationFiles()
    {
        var assembly = Assembly.GetExecutingAssembly();
        const string prefix = "Octobazaar.Payments.migrations.";

        foreach (var name in assembly.GetManifestResourceNames().Where(n => n.StartsWith(prefix) && n.EndsWith(".sql")).Order())
        {
            using var stream = assembly.GetManifestResourceStream(name)!;
            using var reader = new StreamReader(stream);
            var version = name[prefix.Length..^".sql".Length];
            yield return new MigrationFile(version, reader.ReadToEnd());
        }
    }

    private static async Task<HashSet<string>> AppliedVersions(NpgsqlConnection connection, CancellationToken cancellationToken)
    {
        var versions = new HashSet<string>();
        await using var command = new NpgsqlCommand("SELECT version FROM schema_migrations", connection);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            versions.Add(reader.GetString(0));
        }
        return versions;
    }

    private static async Task Execute(NpgsqlConnection connection, NpgsqlTransaction? transaction, string sql, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
