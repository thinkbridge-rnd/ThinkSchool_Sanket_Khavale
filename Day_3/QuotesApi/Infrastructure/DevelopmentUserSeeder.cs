
using Microsoft.EntityFrameworkCore;
using QuotesApi.Abstractions;
using QuotesApi.Data;
using QuotesApi.Models;

namespace QuotesApi.Infrastructure;

public static class DevelopmentUserSeeder
{
    public static async Task SeedDevelopmentUserAsync(
        this WebApplication app,
        CancellationToken cancellationToken,
        IClock clock)
    {
        // Seed users only in the Development environment.
        if (!app.Environment.IsDevelopment())
        {
            return;
        }

        var email = app.Configuration["SeedUser:Email"];
        var password = app.Configuration["SeedUser:Password"];

        if (string.IsNullOrWhiteSpace(email) ||
            string.IsNullOrWhiteSpace(password))
        {
            return;
        }

        var normalizedEmail = User.NormalizeEmail(email);

        await using var scope = app.Services.CreateAsyncScope();

        var dbContext = scope.ServiceProvider
            .GetRequiredService<ApplicationDbContext>();

        // Avoid inserting an existing development user.
        if (await dbContext.Users.AnyAsync(
            user => user.Email == normalizedEmail,
            cancellationToken))
        {
            return;
        }

        var user = new User(
            normalizedEmail,
            BCrypt.Net.BCrypt.HashPassword(password),
            clock.UtcNow);

        dbContext.Users.Add(user);

        try
        {
            await dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception)
            when (exception.IsUniqueConstraintViolation())
        {
            // Another application instance may have inserted
            // the same user concurrently.
            dbContext.ChangeTracker.Clear();

            var userExists = await dbContext.Users.AnyAsync(
                user => user.Email == normalizedEmail,
                cancellationToken);

            // Ignore the constraint error only if the user exists.
            if (!userExists)
            {
                throw;
            }
        }
    }
}
