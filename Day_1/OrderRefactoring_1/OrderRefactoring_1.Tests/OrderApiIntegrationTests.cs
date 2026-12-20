
using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using OrderRefactoring_1.Data;
using OrderRefactoring_1.DTOs;
using OrderRefactoring_1.Models;

namespace OrderRefactoring_1.Tests;

public class OrderApiIntegrationTests
{
    [Fact]
    public async Task CreateOrder_ReturnsSuccessAndPersistsOrder()
    {
        // Arrange: start the real application.
        await using var factory = new OrderApiFactory();
        using var client = factory.CreateClient();

        // Create the schema and test data in the isolated database.
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider
                .GetRequiredService<ApplicationDbContext>();

            await db.Database.EnsureCreatedAsync();

            db.Customers.Add(new Customer
            {
                Id = 1,
                Name = "Integration Test Customer",
                Email = "integration@test.com",
                IsActive = true,
                CreditLimit = 100000,
                CurrentBalance = 0
            });

            db.Products.Add(new Product
            {
                Id = 1,
                Name = "Integration Test Laptop",
                Price = 1000,
                StockQuantity = 10,
                IsAvailable = true
            });

            await db.SaveChangesAsync();
        }

        var request = new CreateOrderRequest
        {
            CustomerId = 1,
            ShippingAddress = "123 Integration Test Street",
            ExpressDelivery = false,
            Items = new List<CreateOrderLine>
            {
                new() { ProductId = 1, Quantity = 2 }
            }
        };

        // Act: send a real HTTP request through the test server.
        var response = await client.PostAsJsonAsync(
            "/api/orders",
            request);

        // Assert: verify the HTTP response.
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var orderResponse =
            await response.Content.ReadFromJsonAsync<CreateOrderResponse>();

        Assert.NotNull(orderResponse);
        Assert.True(orderResponse.Success);
        Assert.Equal(2000m, orderResponse.SubTotal);
        Assert.Equal(0m, orderResponse.Shipping);
        Assert.Equal(2360m, orderResponse.GrandTotal);

        // Assert: verify the database changes.
        using var verificationScope = factory.Services.CreateScope();

        var verificationDb = verificationScope.ServiceProvider
            .GetRequiredService<ApplicationDbContext>();

        var savedOrder = await verificationDb.Orders
            .Include(o => o.Items)
            .SingleOrDefaultAsync(o => o.Id == orderResponse.OrderId);

        Assert.NotNull(savedOrder);
        Assert.Equal(1, savedOrder.CustomerId);
        Assert.Equal(2000m, savedOrder.SubTotal);
        Assert.Equal(2360m, savedOrder.GrandTotal);
        Assert.Single(savedOrder.Items);
        Assert.Equal(2, savedOrder.Items[0].Quantity);

        var savedProduct = await verificationDb.Products
            .SingleAsync(p => p.Id == 1);

        Assert.Equal(8, savedProduct.StockQuantity);

        var savedCustomer = await verificationDb.Customers
            .SingleAsync(c => c.Id == 1);

        Assert.Equal(2360m, savedCustomer.CurrentBalance);
    }
    [Fact]
    public async Task CreateOrder_ReturnsBadRequestForNegativeQuantity()
    {
        await using var factory = new OrderApiFactory();
        using var client = factory.CreateClient();

        var request = new CreateOrderRequest
        {
            CustomerId = 1,
            ShippingAddress = "123 Integration Test Street",
            ExpressDelivery = false,
            Items = new List<CreateOrderLine>
            {
                new() { ProductId = 1, Quantity = -1 }
            }
        };

        var response = await client.PostAsJsonAsync(
            "/api/orders",
            request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
