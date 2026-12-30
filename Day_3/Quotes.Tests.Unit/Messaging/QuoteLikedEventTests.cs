using FluentAssertions;
using QuotesApi.Messaging;

namespace Quotes.Tests.Unit.Messaging;

public class QuoteLikedEventTests
{
    private const string Id = "0b0c7c0e-6a3e-4d0c-9a53-3f0c1f6f2f11";

    [Fact]
    public void Parse_ReadsWhatToJsonWrites()
    {
        var original = new QuoteLikedEvent(
            Guid.Parse(Id),
            QuoteLikedEvent.TypeName,
            25,
            7,
            new DateTimeOffset(2026, 12, 29, 10, 15, 30, TimeSpan.Zero));

        QuoteLikedEvent.Parse(BinaryData.FromString(original.ToJson()), Id)
            .Should().Be(original);
    }

    [Theory]
    [InlineData("not json secret-body")]
    [InlineData("")]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("{}")]
    [InlineData("""{"messageId":"ID","quoteId":25,"userId":7,"likedAt":"2026-12-29T10:15:30Z"}""")]
    [InlineData("""{"eventType":"QuoteLiked","quoteId":25,"userId":7,"likedAt":"2026-12-29T10:15:30Z"}""")]
    [InlineData("""{"messageId":"ID","eventType":"QuoteLiked","userId":7,"likedAt":"2026-12-29T10:15:30Z"}""")]
    [InlineData("""{"messageId":"ID","eventType":"QuoteLiked","quoteId":0,"userId":7,"likedAt":"2026-12-29T10:15:30Z"}""")]
    [InlineData("""{"messageId":"ID","eventType":"QuoteLiked","quoteId":"secret-body","userId":7,"likedAt":"2026-12-29T10:15:30Z"}""")]
    [InlineData("""{"messageId":"ID","eventType":"QuoteLiked","quoteId":25,"likedAt":"2026-12-29T10:15:30Z"}""")]
    [InlineData("""{"messageId":"ID","eventType":"QuoteLiked","quoteId":25,"userId":-1,"likedAt":"2026-12-29T10:15:30Z"}""")]
    [InlineData("""{"messageId":"ID","eventType":"QuoteLiked","quoteId":25,"userId":7}""")]
    [InlineData("""{"messageId":"ID","eventType":"QuoteLiked","quoteId":25,"userId":7,"likedAt":"secret-body"}""")]
    public void Parse_InvalidPayload_IsRejectedWithoutRepeatingTheBody(string body)
    {
        var act = () => QuoteLikedEvent.Parse(
            BinaryData.FromString(body.Replace("ID", Id)), Id);

        var exception = act.Should().Throw<InvalidMessageException>().Which;
        exception.Reason.Should().Be("InvalidPayload");
        exception.ToString().Should().NotContain("secret-body");
    }

    [Theory]
    [InlineData(null)]
    [InlineData("not-a-guid")]
    [InlineData("11111111-1111-1111-1111-111111111111")]
    public void Parse_WhenBrokerMessageIdDiffers_IsRejected(string? brokerMessageId)
    {
        var json = new QuoteLikedEvent(
            Guid.Parse(Id), QuoteLikedEvent.TypeName, 25, 7, DateTimeOffset.UtcNow).ToJson();

        var act = () => QuoteLikedEvent.Parse(BinaryData.FromString(json), brokerMessageId);

        act.Should().Throw<InvalidMessageException>()
            .Which.Reason.Should().Be("InvalidPayload");
    }

    [Fact]
    public void Parse_UnknownEventType_HasItsOwnReason()
    {
        var act = () => QuoteLikedEvent.Parse(
            BinaryData.FromString("""{"eventType":"QuoteUnliked"}"""), Id);

        act.Should().Throw<InvalidMessageException>()
            .Which.Reason.Should().Be("UnsupportedEventType");
    }
}
