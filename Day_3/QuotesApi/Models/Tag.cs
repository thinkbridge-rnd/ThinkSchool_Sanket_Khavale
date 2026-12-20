
using System.Diagnostics.CodeAnalysis;

namespace QuotesApi.Models;

public sealed class Tag
{
    public int TagId { get; private set; }

    public string TagName { get; private set; }

    public string Category { get; private set; }

    private Tag()
    {
        TagName = string.Empty;
        Category = string.Empty;
    }

    public Tag(string tagName, string category)
    {
        SetTagName(tagName);
        SetCategory(category);
    }

    public void Update(string tagName, string category)
    {
        SetTagName(tagName);
        SetCategory(category);
    }

    [MemberNotNull(nameof(TagName))]
    private void SetTagName(string tagName)
    {
        if (string.IsNullOrWhiteSpace(tagName))
            throw new ArgumentException("Tag name is required.");

        TagName = tagName.Trim();
    }

    [MemberNotNull(nameof(Category))]
    private void SetCategory(string category)
    {
        if (string.IsNullOrWhiteSpace(category))
            throw new ArgumentException("Category is required.");

        var normalizedCategory = category.Trim().ToLowerInvariant();

        if (normalizedCategory is not ("classic" or "modern"))
            throw new ArgumentException("Category must be classic or modern.");

        Category = normalizedCategory;
    }
}
