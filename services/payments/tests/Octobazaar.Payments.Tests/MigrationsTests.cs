using Octobazaar.Payments.Data;

namespace Octobazaar.Payments.Tests;

public class MigrationsTests
{
    [Fact]
    public void The_sql_files_are_embedded_in_the_dll()
    {
        var names = typeof(Migrator).Assembly.GetManifestResourceNames();

        Assert.Contains("Octobazaar.Payments.migrations.001_create_tables.sql", names);
    }
}
