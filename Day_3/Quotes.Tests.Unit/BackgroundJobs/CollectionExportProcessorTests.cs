
using FluentAssertions;
using NSubstitute;
using QuotesApi.BackgroundJobs;
using QuotesApi.Models;
using QuotesApi.Repositories;

namespace Quotes.Tests.Unit.BackgroundJobs;

public class CollectionExportProcessorTests
{
    private readonly ICollectionRepository _collectionRepository =
        Substitute.For<ICollectionRepository>();

    private readonly IQuoteRepository _quoteRepository =
        Substitute.For<IQuoteRepository>();

    private readonly CollectionExportProcessor _processor;

    public CollectionExportProcessorTests()
    {
        _processor = new CollectionExportProcessor(
            _collectionRepository,
            _quoteRepository);
    }
    [Fact]
    public async Task ProcessAsync_ValidCollection_ReturnsCsv()
    {
        var collection = CreateCollection();
        var quote = CreateQuote("Author One", "A useful quote");
        _collectionRepository.GetByIdAsync(
            10, Arg.Any<CancellationToken>())
            .Returns(collection);
        _quoteRepository.GetByIdAsync(
            1, Arg.Any<CancellationToken>())
            .Returns(quote);
        var job = CreateJob();
        var result = await _processor.ProcessAsync(
            job, CancellationToken.None);
        var csv = System.Text.Encoding.UTF8.GetString(result);
        csv.Should().Be(
            $"QuoteId,Author,Text\r\n{quote.Id},\"Author One\",\"A useful quote\"\r\n");
    }
    [Fact]
    public async Task ProcessAsync_QuoteContainsCommasAndQuotes_EscapesCsvFields()
    {
        var collection = CreateCollection();
        var quote = CreateQuote("Author, \"A\"", "Text, with \"quotes\"");
        _collectionRepository.GetByIdAsync(
            10, Arg.Any<CancellationToken>())
            .Returns(collection);
        _quoteRepository.GetByIdAsync(
            1, Arg.Any<CancellationToken>())
            .Returns(quote);
        var result = await _processor.ProcessAsync(
            CreateJob(), CancellationToken.None);
        var csv = System.Text.Encoding.UTF8.GetString(result);
        csv.Should().Contain(
            "\"Author, \"\"A\"\"\",\"Text, with \"\"quotes\"\"\"");
    }
    [Fact]
    public async Task ProcessAsync_CollectionDoesNotExist_ThrowsInvalidOperationException()
    {
        _collectionRepository.GetByIdAsync(
            10, Arg.Any<CancellationToken>())
            .Returns((Collection?)null);
        var act = () => _processor.ProcessAsync(
            CreateJob(), CancellationToken.None);
        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("Collection no longer exists.");
    }
    [Fact]
    public async Task ProcessAsync_OwnerDoesNotMatch_ThrowsUnauthorizedAccessException()
    {
        var collection = new Collection(
            "My collection", 99, DateTimeOffset.UtcNow);
        _collectionRepository.GetByIdAsync(
            10, Arg.Any<CancellationToken>())
            .Returns(collection);
        var act = () => _processor.ProcessAsync(
            CreateJob(), CancellationToken.None);
        await act.Should().ThrowAsync<UnauthorizedAccessException>();
    }
    [Fact]
    public async Task ProcessAsync_TextStartsWithFormulaCharacter_PrefixesApostrophe()
    {
        var collection = CreateCollection();
        var quote = CreateQuote(
            "Author",
            "=HYPERLINK(\"https://example.com\",\"Click\")");
        _collectionRepository.GetByIdAsync(
            10, Arg.Any<CancellationToken>())
            .Returns(collection);
        _quoteRepository.GetByIdAsync(
            1, Arg.Any<CancellationToken>())
            .Returns(quote);
        var result = await _processor.ProcessAsync(
            CreateJob(), CancellationToken.None);
        var csv = System.Text.Encoding.UTF8.GetString(result);
        csv.Should().Contain(
            "\"'=HYPERLINK(\"\"https://example.com\"\",\"\"Click\"\")\"");
    }
    [Fact]
    public async Task ProcessAsync_QuoteDoesNotExist_ThrowsInvalidOperationException()
    {
        var collection = CreateCollection();
        _collectionRepository.GetByIdAsync(
            10, Arg.Any<CancellationToken>())
            .Returns(collection);
        _quoteRepository.GetByIdAsync(
            1, Arg.Any<CancellationToken>())
            .Returns((Quote?)null);
        var act = () => _processor.ProcessAsync(
            CreateJob(), CancellationToken.None);
        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("Quote 1 no longer exists or has been deleted.");
    }
    private static Collection CreateCollection()
    {
        var collection = new Collection(
            "My collection", 20, DateTimeOffset.UtcNow);
        collection.AddItem(1, DateTimeOffset.UtcNow);
        return collection;
    }
    private static Quote CreateQuote(string author, string text)
    {
        var result = Quote.Create(
            author, text, 20, DateTimeOffset.UtcNow);
        return result.Value!;
    }
    private static CollectionExportJob CreateJob()
    {
        return new CollectionExportJob(
            Guid.NewGuid(), 10, 20);
    }
}
