using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using QuotesApi.Abstractions;
using QuotesApi.Data;
using QuotesApi.Models;

namespace QuotesApi.Messaging;

// Applies an event at most once per consumer, although it may be delivered many
// times. The processed-message record and the business change commit together.
public sealed partial class IdempotentMessageProcessor(
    ApplicationDbContext dbContext,
    IClock clock)
{
    private const int SqlServerConstraintViolation = 2627;
    private const int SqlitePrimaryKeyViolation = 1555;

    /// <summary>
    /// Returns true when the change was applied and committed, or false when this
    /// consumer had already processed the message. Either way it is safe to complete.
    /// </summary>
    public async Task<bool> ProcessAsync(
        IQuoteLikedHandler handler,
        QuoteLikedEvent quoteLiked,
        CancellationToken cancellationToken)
    {
        // Disposing the transaction without a commit rolls everything back.
        await using var transaction = await dbContext.Database
            .BeginTransactionAsync(cancellationToken);

        dbContext.ProcessedMessages.Add(new ProcessedMessage(
            handler.ConsumerName,
            quoteLiked.MessageId,
            clock.UtcNow));

        try
        {
            // Saved first and alone. A concurrent duplicate waits here until this
            // transaction commits (then it is a duplicate) or rolls back (then it
            // does the work instead).
            await dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (IsAlreadyProcessed(exception))
        {
            return false;
        }

        // Outside the catch: a unique violation from the business change is a
        // failure to retry, never a duplicate message.
        await handler.ApplyAsync(quoteLiked, cancellationToken);
        await dbContext.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);

        return true;
    }

    // Only the (ConsumerName, MessageId) primary key counts. SQL Server reports
    // the key's name, but SQLite reports only its columns. Anything else is
    // treated as a failure.
    private static bool IsAlreadyProcessed(DbUpdateException exception) =>
        exception.InnerException switch
        {
            SqlException sqlException =>
                sqlException.Errors.Cast<SqlError>().Any(error =>
                    error.Number == SqlServerConstraintViolation &&
                    PrimaryKeyName().IsMatch(error.Message)),

            SqliteException sqliteException =>
                sqliteException.SqliteExtendedErrorCode == SqlitePrimaryKeyViolation &&
                sqliteException.Message.Contains(
                    "'UNIQUE constraint failed: ProcessedMessages.ConsumerName, ProcessedMessages.MessageId'",
                    StringComparison.Ordinal),

            _ => false
        };

    // Matches the whole name, not a longer one that contains it. The quotes
    // around it are not checked because they vary with the server language.
    [GeneratedRegex(@"(?<!\w)PK_ProcessedMessages(?!\w)")]
    private static partial Regex PrimaryKeyName();
}
