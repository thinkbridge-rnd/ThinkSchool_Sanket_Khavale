using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Quotes.Tests.Unit.Caching;
using QuotesApi.Abstractions;
using QuotesApi.Features.Quotes.Commands;
using QuotesApi.Models;
using QuotesApi.Repositories;

namespace Quotes.Tests.Unit.Features;

public class CreateQuoteCommandHandlerTests
{
    private static readonly CreateQuoteCommand ValidCommand = new("Author", "Text", 1);

    private readonly IQuoteRepository _repository = Substitute.For<IQuoteRepository>();
    private readonly InvalidationProbe _probe = new();
    private readonly CreateQuoteCommandHandler _handler;

    public CreateQuoteCommandHandlerTests()
    {
        _repository.CreateAsync(Arg.Any<Quote>(), Arg.Any<CancellationToken>())
            .Returns(call => call.Arg<Quote>());
        _handler = new CreateQuoteCommandHandler(
            _repository,
            Substitute.For<IClock>(),
            _probe.Service,
            NullLogger<CreateQuoteCommandHandler>.Instance);
    }

    [Fact]
    public async Task Handle_WhenRequestIsCancelledAfterSave_StillInvalidatesWithoutRequestToken()
    {
        using var request = new CancellationTokenSource();
        _repository.CreateAsync(Arg.Any<Quote>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                // Nothing may be invalidated before the write; the client then disconnects.
                _probe.Cache.ReceivedCalls().Should().BeEmpty();
                request.Cancel();
                return call.Arg<Quote>();
            });

        var result = await _handler.Handle(ValidCommand, request.Token);

        result.IsSuccess.Should().BeTrue();
        await _repository.Received(1).CreateAsync(Arg.Any<Quote>(), request.Token);
        _probe.ShouldHaveInvalidatedOnceWithoutRequestToken();
    }

    [Fact]
    public async Task Handle_WhenValidationFails_DoesNotInvalidate()
    {
        var result = await _handler.Handle(
            ValidCommand with { Author = " " },
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        _probe.ShouldNotHaveInvalidated();
    }

    [Fact]
    public async Task Handle_WhenSaveFails_PropagatesAndDoesNotInvalidate()
    {
        _repository.CreateAsync(Arg.Any<Quote>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException<Quote>(new InvalidOperationException("Save failed")));

        var act = () => _handler.Handle(ValidCommand, CancellationToken.None);

        await act.Should().ThrowAsync<InvalidOperationException>().WithMessage("Save failed");
        _probe.ShouldNotHaveInvalidated();
    }

    [Fact]
    public async Task Handle_WhenInvalidationFails_StillReportsSuccess()
    {
        _probe.FailInvalidation();

        var result = await _handler.Handle(ValidCommand, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        _probe.ShouldHaveInvalidatedOnceWithoutRequestToken();
    }
}
