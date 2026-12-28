using System.Text;
using QuotesApi.Repositories;

namespace QuotesApi.BackgroundJobs;

public sealed class CollectionExportProcessor : ICollectionExportProcessor
{
    private readonly ICollectionRepository _collectionRepository;
    private readonly IQuoteRepository _quoteRepository;
    public CollectionExportProcessor(
        ICollectionRepository collectionRepository,
        IQuoteRepository quoteRepository)
    {
        _collectionRepository = collectionRepository;
        _quoteRepository = quoteRepository;
    }
    public async Task<byte[]> ProcessAsync(
        CollectionExportJob job,
        CancellationToken cancellationToken)
    {
        var collection = await _collectionRepository.GetByIdAsync(
            job.CollectionId,
            cancellationToken);
        if (collection is null)
        {
            throw new InvalidOperationException(
                "Collection no longer exists.");
        }
        if (collection.OwnerId != job.OwnerId)
        {
            throw new UnauthorizedAccessException(
                "Collection ownership validation failed.");
        }
        var csv = new StringBuilder();
        csv.Append("QuoteId,Author,Text\r\n");
        foreach (var item in collection.Items)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var quote = await _quoteRepository.GetByIdAsync(
                item.QuoteId,
                cancellationToken);
            if (quote is null)
            {
                throw new InvalidOperationException(
                    $"Quote {item.QuoteId} no longer exists or has been deleted.");
            }
            csv.Append(quote.Id);
            csv.Append(',');
            csv.Append(EscapeCsv(quote.Author));
            csv.Append(',');
            csv.Append(EscapeCsv(quote.Text));
            csv.Append("\r\n");
        }
        return Encoding.UTF8.GetBytes(csv.ToString());
    }
    private static string EscapeCsv(string value)
    {
        // Prevent spreadsheet formula injection.
        var firstMeaningfulCharacter = value.FirstOrDefault(
            character => !char.IsWhiteSpace(character));

        if (firstMeaningfulCharacter is '=' or '+' or '-' or '@')
        {
            value = "'" + value;
        }

        // Escape double quotes according to CSV rules.
        return $"\"{value.Replace("\"", "\"\"")}\"";
    }
}
