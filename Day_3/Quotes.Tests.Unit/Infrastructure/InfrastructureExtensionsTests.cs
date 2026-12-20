
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using QuotesApi.Infrastructure;

namespace Quotes.Tests.Unit.Infrastructure;

public class InfrastructureExtensionsTests
{
    [Fact]
    public void AddInfrastructure_MissingConnectionString_ThrowsInvalidOperationException()
    {
        // Arrange
        var builder = WebApplication.CreateBuilder();

        builder.Configuration.AddInMemoryCollection(
            new Dictionary<string, string?>
            {
                ["ConnectionStrings:Quotes"] = null
            });

        // Act
        Action act = () => builder.AddInfrastructure();

        // Assert
        act.Should()
            .Throw<InvalidOperationException>()
            .WithMessage("ConnectionStrings:Quotes is not configured.");
    }
}
