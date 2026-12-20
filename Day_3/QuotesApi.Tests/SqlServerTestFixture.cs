
using Testcontainers.MsSql;

namespace QuotesApi.Tests;

public sealed class SqlServerTestFixture : IAsyncLifetime
{
    private readonly MsSqlContainer _container =
        new MsSqlBuilder(
            "mcr.microsoft.com/mssql/server:2022-CU14-ubuntu-22.04")
            .WithPassword("Quotes_Test!Password_2026")
            .Build();

    public string ConnectionString => _container.GetConnectionString();

    public Task InitializeAsync()
    {
        return _container.StartAsync();
    }

    public Task DisposeAsync()
    {
        return _container.DisposeAsync().AsTask();
    }
}

[CollectionDefinition(Name)]
public sealed class SqlServerTestCollection
    : ICollectionFixture<SqlServerTestFixture>
{
    public const string Name = "QuotesApi SQL Server tests";
}
