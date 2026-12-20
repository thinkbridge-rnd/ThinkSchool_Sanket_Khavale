
namespace QuotesApi.Models;

public sealed class QuoteTag
{
    public int QuoteId { get; private set; }

    public int TagId { get; private set; }

    // Navigation properties
    public Quote Quote { get; private set; } = null!;

    public Tag Tag { get; private set; } = null!;

    private QuoteTag()
    {
    }

    public QuoteTag(int quoteId, int tagId)
    {
        if (quoteId <= 0)
            throw new ArgumentException("QuoteId must be greater than zero.");

        if (tagId <= 0)
            throw new ArgumentException("TagId must be greater than zero.");

        QuoteId = quoteId;
        TagId = tagId;
    }
}
