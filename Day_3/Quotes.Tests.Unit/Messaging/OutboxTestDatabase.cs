using Azure.Messaging.ServiceBus;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using QuotesApi.Abstractions;
using QuotesApi.Data;
using QuotesApi.Messaging;
using QuotesApi.Models;

namespace Quotes.Tests.Unit.Messaging;

internal sealed class OutboxTestDatabase : IAsyncDisposable
{
    public static readonly DateTimeOffset Start =
        new(2026, 12, 29, 10, 0, 0, TimeSpan.Zero);

    private readonly SqliteConnection _connection = new("Data Source=:memory:");

    public TestClock Clock { get; } = new() { UtcNow = Start };

    public static async Task<OutboxTestDatabase> CreateAsync()
    {
        var database = new OutboxTestDatabase();
        await database._connection.OpenAsync();
        await using var dbContext = database.CreateDbContext();
        await dbContext.Database.EnsureCreatedAsync();
        return database;
    }

    public ApplicationDbContext CreateDbContext() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseSqlite(_connection)
            .Options);

    public OutboxPublisher CreatePublisher(
        ServiceBusSender sender,
        ILogger<OutboxPublisher>? logger = null) =>
        new(CreateDbContext(), sender, Clock, logger ?? NullLogger<OutboxPublisher>.Instance);

    public async Task<OutboxMessage> AddMessageAsync(int quoteId = 25)
    {
        var message = OutboxMessage.ForQuoteLiked(new QuoteLike(quoteId, 7, Start));
        await using var dbContext = CreateDbContext();
        dbContext.OutboxMessages.Add(message);
        await dbContext.SaveChangesAsync();
        return message;
    }

    public async Task<OutboxMessage> GetMessageAsync(long id)
    {
        await using var dbContext = CreateDbContext();
        return await dbContext.OutboxMessages.SingleAsync(message => message.Id == id);
    }

    public async Task ExecuteSqlAsync(string sql)
    {
        await using var dbContext = CreateDbContext();
        await dbContext.Database.ExecuteSqlRawAsync(sql);
    }

    public ValueTask DisposeAsync() => _connection.DisposeAsync();
}

internal sealed class TestClock : IClock
{
    public DateTimeOffset UtcNow { get; set; }

    public void Advance(TimeSpan time) => UtcNow += time;
}

// Records what reaches "Service Bus". OnSend can fail, block or change state.
internal sealed class FakeServiceBusSender : ServiceBusSender
{
    public List<ServiceBusMessage> Sent { get; } = [];

    public Func<ServiceBusMessage, CancellationToken, Task>? OnSend { get; set; }

    public override async Task SendMessageAsync(
        ServiceBusMessage message,
        CancellationToken cancellationToken = default)
    {
        lock (Sent)
            Sent.Add(message);

        if (OnSend is not null)
            await OnSend(message, cancellationToken);
    }
}
