using System.Security.Claims;
using System.Text;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NSubstitute;
using Quotes.Tests.Unit.Caching;
using QuotesApi.Abstractions;
using QuotesApi.Endpoints;
using QuotesApi.Models;
using QuotesApi.Performance;
using QuotesApi.Repositories;
using QuotesApi.Services;

namespace Quotes.Tests.Unit.Endpoints;

/// <summary>
/// Runs the real update and delete endpoint delegates without a server. Routing and
/// authentication middleware are not exercised; the integration tests own those.
/// </summary>
public sealed class QuoteEndpointInvalidationTests : IAsyncLifetime
{
    private const int QuoteId = 12;
    private const string Update = "UpdateQuote";
    private const string Delete = "DeleteQuote";

    private readonly IQuoteRepository _repository = Substitute.For<IQuoteRepository>();
    private readonly IAuthorizationService _authorization = Substitute.For<IAuthorizationService>();
    private readonly InvalidationProbe _probe = new();
    private readonly CancellationTokenSource _request = new();
    private readonly WebApplication _app;

    public QuoteEndpointInvalidationTests()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton(_repository);
        builder.Services.AddSingleton(_authorization);
        builder.Services.AddSingleton(_probe.Service);

        // Only needed so that the other quote endpoints can be mapped.
        builder.Services.AddSingleton(Substitute.For<IQuoteLikeRepository>());
        builder.Services.AddSingleton(Substitute.For<IDapperQuoteRepository>());
        builder.Services.AddSingleton(Substitute.For<IQuoteLikeService>());
        builder.Services.AddSingleton(Substitute.For<IPerformanceService>());
        builder.Services.AddSingleton(Substitute.For<ISender>());
        builder.Services.AddSingleton<QuoteReadBenchmark>();

        _app = builder.Build();
        _app.MapQuoteEndpoints();

        var quote = Quote.Create("Author", "Text", 1, DateTimeOffset.UnixEpoch);
        _repository.UpdateAuthorAsync(QuoteId, "New author", Arg.Any<CancellationToken>())
            .Returns(quote);
        _repository.GetByIdAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(quote.Value);
        _repository.DeleteAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(true);
        Authorize(AuthorizationResult.Success());
    }

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        await _app.DisposeAsync();
        _request.Dispose();
    }

    [Theory]
    [InlineData(Update)]
    [InlineData(Delete)]
    public async Task SuccessfulWrite_InvalidatesOnceWithoutRequestToken(string endpoint)
    {
        (await InvokeAsync(endpoint)).Should().Be(StatusCodes.Status204NoContent);

        await ShouldHaveWrittenWithRequestTokenAsync(endpoint);
        _probe.ShouldHaveInvalidatedOnceWithoutRequestToken();
    }

    [Theory]
    [InlineData(Update)]
    [InlineData(Delete)]
    public async Task SuccessfulWrite_WhenInvalidationFails_StillReturnsNoContent(string endpoint)
    {
        _probe.FailInvalidation();

        (await InvokeAsync(endpoint)).Should().Be(StatusCodes.Status204NoContent);

        _probe.ShouldHaveInvalidatedOnceWithoutRequestToken();
    }

    [Theory]
    [InlineData(Update)]
    [InlineData(Delete)]
    public async Task FailedSave_PropagatesAndDoesNotInvalidate(string endpoint)
    {
        var failure = new InvalidOperationException("Save failed");
        _repository.UpdateAuthorAsync(QuoteId, Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException<Result<Quote>?>(failure));
        _repository.DeleteAsync(QuoteId, Arg.Any<CancellationToken>())
            .Returns(Task.FromException<bool>(failure));

        var act = () => InvokeAsync(endpoint);

        await act.Should().ThrowAsync<InvalidOperationException>().WithMessage("Save failed");
        _probe.ShouldNotHaveInvalidated();
    }

    [Theory]
    [InlineData(Update)]
    [InlineData(Delete)]
    public async Task UnknownQuote_ReturnsNotFoundAndDoesNotInvalidate(string endpoint)
    {
        _repository.UpdateAuthorAsync(QuoteId, Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns((Result<Quote>?)null);
        _repository.GetByIdAsync(QuoteId, Arg.Any<CancellationToken>()).Returns((Quote?)null);

        (await InvokeAsync(endpoint)).Should().Be(StatusCodes.Status404NotFound);

        _probe.ShouldNotHaveInvalidated();
    }

    [Fact]
    public async Task Update_WhenValidationFails_DoesNotInvalidate()
    {
        _repository.UpdateAuthorAsync(QuoteId, Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(Result<Quote>.Failure(new DomainError("Author", "Invalid author.")));

        (await InvokeAsync(Update)).Should().Be(StatusCodes.Status400BadRequest);

        _probe.ShouldNotHaveInvalidated();
    }

    [Fact]
    public async Task Delete_WhenNotAuthorized_DoesNotDeleteOrInvalidate()
    {
        Authorize(AuthorizationResult.Failed());

        // Forbid needs an authentication scheme, which this host does not have.
        // Reaching it is enough: the point is that nothing was deleted or invalidated.
        var act = () => InvokeAsync(Delete);

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*IAuthenticationService*");
        await _repository.DidNotReceive().DeleteAsync(
            Arg.Any<int>(), Arg.Any<CancellationToken>());
        _probe.ShouldNotHaveInvalidated();
    }

    [Fact]
    public async Task Delete_WhenAlreadyDeletedByAnotherRequest_DoesNotInvalidate()
    {
        _repository.DeleteAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(false);

        (await InvokeAsync(Delete)).Should().Be(StatusCodes.Status404NotFound);

        _probe.ShouldNotHaveInvalidated();
    }

    private void Authorize(AuthorizationResult result) =>
        _authorization.AuthorizeAsync(
                Arg.Any<ClaimsPrincipal>(), Arg.Any<object?>(), "can-delete-own-quote")
            .Returns(result);

    private async Task ShouldHaveWrittenWithRequestTokenAsync(string endpoint)
    {
        if (endpoint == Update)
            await _repository.Received(1).UpdateAuthorAsync(QuoteId, "New author", _request.Token);
        else
            await _repository.Received(1).DeleteAsync(QuoteId, _request.Token);
    }

    private async Task<int> InvokeAsync(string endpointName)
    {
        var endpoint = ((IEndpointRouteBuilder)_app).DataSources
            .SelectMany(source => source.Endpoints)
            .Single(item => item.Metadata.GetMetadata<IEndpointNameMetadata>()
                ?.EndpointName == endpointName);

        var context = new DefaultHttpContext
        {
            RequestServices = _app.Services,
            RequestAborted = _request.Token
        };
        context.Request.RouteValues["id"] = QuoteId.ToString();
        context.Response.Body = new MemoryStream();

        if (endpointName == Update)
        {
            var body = Encoding.UTF8.GetBytes("""{"author":"New author"}""");
            context.Request.ContentType = "application/json";
            context.Request.ContentLength = body.Length;
            context.Request.Body = new MemoryStream(body);
            context.Features.Set<IHttpRequestBodyDetectionFeature>(new RequestHasBody());
        }

        await endpoint.RequestDelegate!(context);
        return context.Response.StatusCode;
    }

    private sealed class RequestHasBody : IHttpRequestBodyDetectionFeature
    {
        public bool CanHaveBody => true;
    }
}
