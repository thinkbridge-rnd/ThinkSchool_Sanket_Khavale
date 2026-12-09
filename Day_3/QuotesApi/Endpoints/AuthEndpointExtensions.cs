using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using QuotesApi.Auth;
using QuotesApi.Contracts;
using QuotesApi.Data;
using QuotesApi.Models;

namespace QuotesApi.Endpoints;

public static class AuthEndpointExtensions
{
    // Checked when the email is unknown, so both failure cases take about the same time.
    private static readonly Lazy<string> DummyHash =
        new(() => BCrypt.Net.BCrypt.HashPassword(Guid.NewGuid().ToString()));

    public static WebApplication MapAuthEndpoints(this WebApplication app)
    {
        var auth = app.MapGroup("/api/auth").WithTags("Auth");

        auth.MapPost("/login", async Task<Results<Ok<LoginResponse>, UnauthorizedHttpResult>> (
            LoginRequest request,
            ApplicationDbContext dbContext,
            TokenService tokenService,
            CancellationToken cancellationToken) =>
        {
            var email = User.NormalizeEmail(request.Email);
            var user = await dbContext.Users
                .AsNoTracking()
                .SingleOrDefaultAsync(item => item.Email == email, cancellationToken);

            var passwordIsValid = BCrypt.Net.BCrypt.Verify(
                request.Password, user?.PasswordHash ?? DummyHash.Value);

            // Same response for an unknown email and a wrong password.
            if (user is null || !passwordIsValid)
            {
                return TypedResults.Unauthorized();
            }

            var tokens = tokenService.Issue(user);
            var now = DateTime.UtcNow;

            var refreshToken = new RefreshToken(
                tokens.RefreshTokenHash,
                user.Id,
                tokens.FamilyId,
                now.Add(TokenService.RefreshTokenLifetime));

            dbContext.RefreshTokens.Add(refreshToken);
            await dbContext.SaveChangesAsync(cancellationToken);
            return TypedResults.Ok(new LoginResponse(
                tokens.AccessToken, tokens.RefreshToken, tokens.ExpiresInSeconds));
        })
        .WithName("Login")
        .WithSummary("Log in with email and password and receive a JWT access token")
        .ProducesValidationProblem();


        auth.MapPost("/refresh", async Task<Results<Ok<RefreshResponse>, UnauthorizedHttpResult>> (
            RefreshRequest request,
            ApplicationDbContext dbContext,
            TokenService tokenService,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var logger = loggerFactory.CreateLogger("RefreshTokenSecurity");
            var now = DateTime.UtcNow;
            var tokenHash = TokenService.HashRefreshToken(request.RefreshToken);

            var storedToken = await dbContext.RefreshTokens
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    token => token.Token == tokenHash,
                    cancellationToken);

            if (storedToken is null)
            {
                return TypedResults.Unauthorized();
            }

            // Detect reuse of a token that was already rotated.
            if (storedToken.IsRevoked && storedToken.ReplacedByToken is not null)
            {
                await RevokeActiveTokenFamilyAsync(
                    dbContext,
                    storedToken.FamilyId,
                    now,
                    cancellationToken);

                logger.LogWarning(
                    "Refresh token reuse detected. UserId: {UserId}, FamilyId: {FamilyId}",
                    storedToken.UserId,
                    storedToken.FamilyId);

                return TypedResults.Unauthorized();
            }

            if (storedToken.IsRevoked || storedToken.IsExpired(now))
            {
                return TypedResults.Unauthorized();
            }

            var user = await dbContext.Users
                .SingleOrDefaultAsync(
                    item => item.Id == storedToken.UserId,
                    cancellationToken);

            if (user is null)
            {
                return TypedResults.Unauthorized();
            }

            // Issue new tokens in the same family.
            var tokens = tokenService.Issue(user, storedToken.FamilyId);
            var rotatedAt = DateTime.UtcNow;

            await using var transaction =
                await dbContext.Database.BeginTransactionAsync(cancellationToken);

            // Atomically consume the old token. Concurrent requests can only update this row once.
            var consumedRows = await dbContext.RefreshTokens
                .Where(token =>
                    token.Id == storedToken.Id &&
                    token.RevokedAt == null &&
                    token.ExpiresAt > rotatedAt)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(token => token.RevokedAt, rotatedAt)
                        .SetProperty(token => token.ReplacedByToken, tokens.RefreshTokenHash),
                    cancellationToken);

            if (consumedRows == 0)
            {
                var latestToken = await dbContext.RefreshTokens
                    .AsNoTracking()
                    .SingleOrDefaultAsync(token => token.Id == storedToken.Id, cancellationToken);

                if (latestToken is { IsRevoked: true, ReplacedByToken: not null })
                {
                    await RevokeActiveTokenFamilyAsync(
                        dbContext,
                        latestToken.FamilyId,
                        rotatedAt,
                        cancellationToken);

                    await transaction.CommitAsync(cancellationToken);

                    logger.LogWarning(
                        "Refresh token reuse detected. UserId: {UserId}, FamilyId: {FamilyId}",
                        latestToken.UserId,
                        latestToken.FamilyId);
                }

                return TypedResults.Unauthorized();
            }

            var newRefreshToken = new RefreshToken(
                tokens.RefreshTokenHash,
                user.Id,
                storedToken.FamilyId,
                rotatedAt.Add(TokenService.RefreshTokenLifetime));

            dbContext.RefreshTokens.Add(newRefreshToken);

            await dbContext.SaveChangesAsync(cancellationToken);

            await transaction.CommitAsync(cancellationToken);

            return TypedResults.Ok(new RefreshResponse(
                tokens.AccessToken,
                tokens.RefreshToken,
                tokens.ExpiresInSeconds));
        })
        .WithName("RefreshTokens")
        .WithSummary("Rotate a refresh token and issue a new access token");


        auth.MapPost("/logout", async Task<Ok> (
            LogoutRequest request,
            ApplicationDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var tokenHash = TokenService.HashRefreshToken(request.RefreshToken);

            var storedToken = await dbContext.RefreshTokens
                .SingleOrDefaultAsync(
                    token => token.Token == tokenHash,
                    cancellationToken);

            // Revoke the token if it exists and is still active.
            if (storedToken is not null && !storedToken.IsRevoked)
            {
                storedToken.Revoke(DateTime.UtcNow);
                await dbContext.SaveChangesAsync(cancellationToken);
            }

            // Return success even if the token is unknown or already revoked.
            return TypedResults.Ok();
        })
        .WithName("Logout")
        .WithSummary("Revoke a refresh token");



        return app;
    }

    private static Task<int> RevokeActiveTokenFamilyAsync(
        ApplicationDbContext dbContext,
        Guid familyId,
        DateTime revokedAt,
        CancellationToken cancellationToken) =>
        dbContext.RefreshTokens
            .Where(token => token.FamilyId == familyId && token.RevokedAt == null)
            .ExecuteUpdateAsync(
                setters => setters.SetProperty(token => token.RevokedAt, revokedAt),
                cancellationToken);
}
