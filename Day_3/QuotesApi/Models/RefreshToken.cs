
namespace QuotesApi.Models;

public sealed class RefreshToken
{
    public int Id { get; private set; }

    public string Token { get; private set; } = string.Empty;

    public int UserId { get; private set; }

    public User User { get; private set; } = null!;

    public DateTime ExpiresAt { get; private set; }

    public DateTime? RevokedAt { get; private set; }

    public string? ReplacedByToken { get; private set; }

    // Identifies all tokens created through the same login session.
    public Guid FamilyId { get; private set; }

    private RefreshToken() { }

    public RefreshToken(string token, int userId, Guid familyId, DateTime expiresAt)
    {
        if (string.IsNullOrWhiteSpace(token)) // check previous token is null or empty
            throw new ArgumentException("Token is required.", nameof(token));

        if (userId <= 0)
            throw new ArgumentException("User ID must be Valid.", nameof(userId));

        Token = token;
        UserId = userId;
        FamilyId = familyId;
        ExpiresAt = expiresAt;
    }

    public bool IsExpired(DateTime now) => ExpiresAt <= now; // check if the token is expired

    public bool IsRevoked => RevokedAt.HasValue; // check if the token is revoked

    public void Revoke(DateTime now, string? replacedByToken = null)
    {
        RevokedAt ??= now; // check if the token is already revoked, if not set the revoked time to now
        ReplacedByToken ??= replacedByToken; // check if the token is already replaced, if not set the replaced token to the new token
    }
}
