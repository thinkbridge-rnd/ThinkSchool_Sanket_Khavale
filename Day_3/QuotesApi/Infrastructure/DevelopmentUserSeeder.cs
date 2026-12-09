using Microsoft.EntityFrameworkCore;
using QuotesApi.Data;
using QuotesApi.Models;

namespace QuotesApi.Infrastructure;

public static class DevelopmentUserSeeder
{
    /// <summary>
    /// In Development only: adds one user from the SeedUser:Email and SeedUser:Password
    /// settings (set them with dotnet user-secrets), so there is someone to log in as.
    /// The password is stored as a BCrypt hash.
    /// </summary>
    public static async Task SeedDevelopmentUserAsync(
        this WebApplication app,
        CancellationToken cancellationToken)
    {
        if (!app.Environment.IsDevelopment())
        {
            return;
        }

        var email = app.Configuration["SeedUser:Email"];
        var password = app.Configuration["SeedUser:Password"];
        if (string.IsNullOrWhiteSpace(email) || string.IsNullOrWhiteSpace(password))
        {
            return;
        }

        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

        var normalizedEmail = User.NormalizeEmail(email);
        if (await dbContext.Users.AnyAsync(user => user.Email == normalizedEmail, cancellationToken))
        {
            return;
        }

        dbContext.Users.Add(new User(normalizedEmail, BCrypt.Net.BCrypt.HashPassword(password)));
        await dbContext.SaveChangesAsync(cancellationToken);
    }
}
