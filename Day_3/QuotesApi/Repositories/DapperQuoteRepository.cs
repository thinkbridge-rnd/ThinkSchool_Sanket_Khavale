
using System.Data;
using System.Diagnostics;
using Dapper;
using Microsoft.Data.SqlClient;
using QuotesApi.Models;

namespace QuotesApi.Repositories;

public sealed class DapperQuoteRepository(
    SqlConnection connection) : IDapperQuoteRepository
{
    private static readonly ActivitySource ActivitySource =
        new("QuotesApi");

    public async Task<(
        IReadOnlyList<QuoteReadModel> Items,
        int TotalCount)> GetPageAsync(
            int page,
            int size,
            int? currentUserId,
            CancellationToken cancellationToken)
    {
        using var activity =
            ActivitySource.StartActivity("quotes.fetch-page.dapper");

        activity?.SetTag("quotes.page", page);
        activity?.SetTag("quotes.page_size", size);

        const string sql = """
            SELECT COUNT(*)
            FROM Quotes
            WHERE IsDeleted = 0;

            SELECT
                q.Id,
                q.Author,
                q.Text,
                COUNT(l.QuoteId) AS LikeCount,
                CAST(
                    CASE
                        WHEN @CurrentUserId IS NOT NULL
                         AND EXISTS (
                            SELECT 1
                            FROM QuoteLikes ul
                            WHERE ul.QuoteId = q.Id
                              AND ul.UserId = @CurrentUserId
                         )
                        THEN 1
                        ELSE 0
                    END
                AS bit) AS IsLikedByCurrentUser
            FROM Quotes q
            LEFT JOIN QuoteLikes l
                ON l.QuoteId = q.Id
            WHERE q.IsDeleted = 0
            GROUP BY q.Id, q.Author, q.Text
            ORDER BY q.Id
            OFFSET @Offset ROWS
            FETCH NEXT @Size ROWS ONLY;
            """;

        var parameters = new
        {
            CurrentUserId = currentUserId,
            Offset = (page - 1) * size,
            Size = size
        };

        var shouldCloseConnection =
            connection.State != ConnectionState.Open;

        try
        {
            if (shouldCloseConnection)
            {
                await connection.OpenAsync(cancellationToken);
            }

            var command = new CommandDefinition(
                sql,
                parameters,
                cancellationToken: cancellationToken);

            using var results =
                await connection.QueryMultipleAsync(command);

            var totalCount = await results.ReadSingleAsync<int>();

            var items = (await results.ReadAsync<QuoteReadModel>())
                .ToList();

            activity?.SetTag("quotes.total_count", totalCount);
            activity?.SetTag("quotes.returned_count", items.Count);

            return (items, totalCount);
        }
        finally
        {
            if (shouldCloseConnection)
            {
                await connection.CloseAsync();
            }
        }
    }
}
