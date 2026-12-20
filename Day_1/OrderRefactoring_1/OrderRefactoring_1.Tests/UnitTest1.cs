
using Microsoft.Extensions.Logging.Abstractions;
using OrderRefactoring_1.DTOs;
using OrderRefactoring_1.Models;
using OrderRefactoring_1.Repositories;
using OrderRefactoring_1.Services;
using OrderRefactoring_1.Services.Coupons;
using OrderRefactoring_1.Services.Shipping;

namespace OrderRefactoring_1.Tests;

public class UnitTest1
{
    private static readonly IShippingChargeStrategy[] ShippingStrategies =
    {
        new ExpressShippingChargeStrategy(),
        new StandardShippingChargeStrategy()
    };

    // Test 1: Negative quantity must be rejected
    [Fact]
    public async Task CreateOrderAsync_RejectsNegativeQuantityBeforeRepositoryAccess()
    {
        var service = new OrderService(
            new UnexpectedOrderRepository(),
            NullLogger<OrderService>.Instance,
            Array.Empty<ICouponDiscountStrategy>(),
            ShippingStrategies);

        var request = CreateRequest(-1);

        var exception = await Assert.ThrowsAsync<ArgumentException>(
            () => service.CreateOrderAsync(request, CancellationToken.None));

        Assert.Equal(
            "Product ID and quantity must be valid.",
            exception.Message);
    }

    // Test 2: Zero quantity must be rejected
    [Fact]
    public async Task CreateOrderAsync_RejectsZeroQuantityBeforeRepositoryAccess()
    {
        var service = new OrderService(
            new UnexpectedOrderRepository(),
            NullLogger<OrderService>.Instance,
            Array.Empty<ICouponDiscountStrategy>(),
            ShippingStrategies);

        var request = CreateRequest(0);

        var exception = await Assert.ThrowsAsync<ArgumentException>(
            () => service.CreateOrderAsync(request, CancellationToken.None));

        Assert.Equal(
            "Product ID and quantity must be valid.",
            exception.Message);
    }

    // Test 3: Positive quantity must create an order
    [Fact]
    public async Task CreateOrderAsync_AcceptsPositiveQuantity()
    {
        var repository = new FakeOrderRepository();

        var service = new OrderService(
            repository,
            NullLogger<OrderService>.Instance,
            Array.Empty<ICouponDiscountStrategy>(),
            ShippingStrategies);

        var request = CreateRequest(2);

        var response = await service.CreateOrderAsync(
            request, CancellationToken.None);

        Assert.True(response.Success);
        Assert.Equal(1, response.CustomerId);
        Assert.Equal(2, response.ItemCount);
        Assert.Single(response.Items);
        Assert.Equal(2, response.Items[0].Quantity);
        Assert.Equal(100000m, response.SubTotal);
        Assert.True(repository.OrderSaved);
        Assert.Equal(8, repository.Product!.StockQuantity);
    }

    // Test: Stock must remain unchanged when customer credit is exceeded
    [Fact]
    public async Task CreateOrderAsync_DoesNotDecreaseStockWhenCreditLimitExceeded()
    {
        var repository = new FakeOrderRepository(
            productPrice: 50000,
            creditLimit: 100000);

        var service = new OrderService(
            repository,
            NullLogger<OrderService>.Instance,
            Array.Empty<ICouponDiscountStrategy>(),
            ShippingStrategies);

        var request = CreateRequest(2);

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(
            () => service.CreateOrderAsync(request, CancellationToken.None));

        Assert.Equal(
            "Order exceeds available customer credit.",
            exception.Message);

        Assert.Equal(10, repository.Product!.StockQuantity);
        Assert.False(repository.OrderSaved);
    }
    // Test: Zero product ID must be rejected
    [Fact]
    public async Task CreateOrderAsync_RejectsZeroProductId()
    {
        var service = new OrderService(
            new UnexpectedOrderRepository(),
            NullLogger<OrderService>.Instance,
            Array.Empty<ICouponDiscountStrategy>(),
            ShippingStrategies);

        var request = CreateRequest(1);
        request.Items![0].ProductId = 0;

        var exception = await Assert.ThrowsAsync<ArgumentException>(
            () => service.CreateOrderAsync(request, CancellationToken.None));

        Assert.Equal(
            "Product ID and quantity must be valid.",
            exception.Message);
    }
    // Test: Negative product ID must be rejected
    [Fact]
    public async Task CreateOrderAsync_RejectsNegativeProductId()
    {
        var service = new OrderService(
            new UnexpectedOrderRepository(),
            NullLogger<OrderService>.Instance,
            Array.Empty<ICouponDiscountStrategy>(),
            ShippingStrategies);

        var request = CreateRequest(1);
        request.Items![0].ProductId = -1;

        var exception = await Assert.ThrowsAsync<ArgumentException>(
            () => service.CreateOrderAsync(request, CancellationToken.None));

        Assert.Equal(
            "Product ID and quantity must be valid.",
            exception.Message);
    }
    // Tests 4-7: Shipping charge is selected by delivery type
    [Theory]
    [InlineData(true, 1000, 199)]   // Express below free-shipping limit
    [InlineData(true, 2500, 199)]   // Express above limit is still charged
    [InlineData(false, 1000, 79)]   // Standard below limit
    [InlineData(false, 2000, 0)]    // Standard exactly at limit is free
    public async Task CreateOrderAsync_AppliesShippingChargeForDeliveryType(
        bool expressDelivery, int productPrice, int expectedShipping)
    {
        var service = new OrderService(
            new FakeOrderRepository(productPrice),
            NullLogger<OrderService>.Instance,
            Array.Empty<ICouponDiscountStrategy>(),
            ShippingStrategies);

        var request = CreateRequest(1, expressDelivery);

        var response = await service.CreateOrderAsync(
            request, CancellationToken.None);

        Assert.Equal(productPrice, response.SubTotal);
        Assert.Equal(expectedShipping, response.Shipping);
    }

    // Test 8: Unregistered delivery type fails with a clear exception
    [Fact]
    public async Task CreateOrderAsync_ThrowsWhenShippingStrategyIsNotRegistered()
    {
        var repository = new FakeOrderRepository(1000);

        var service = new OrderService(
            repository,
            NullLogger<OrderService>.Instance,
            Array.Empty<ICouponDiscountStrategy>(),
            new IShippingChargeStrategy[] { new StandardShippingChargeStrategy() });

        var request = CreateRequest(1, expressDelivery: true);

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(
            () => service.CreateOrderAsync(request, CancellationToken.None));

        Assert.Equal(
            "No shipping strategy is registered for delivery type 'Express'.",
            exception.Message);
        Assert.False(repository.OrderSaved);
    }

    private static CreateOrderRequest CreateRequest(
        int quantity, bool expressDelivery = false)
    {
        return new CreateOrderRequest
        {
            CustomerId = 1,
            ShippingAddress = "123 Main Street",
            ExpressDelivery = expressDelivery,
            Items = new List<CreateOrderLine>
            {
                new() { ProductId = 1, Quantity = quantity }
            }
        };
    }

    private sealed class UnexpectedOrderRepository : IOrderRepository
    {
        public Task<Customer?> GetCustomerByIdAsync(
            int customerId, CancellationToken cancellationToken)
            => throw new InvalidOperationException(
                "Repository should not be called.");

        public Task<List<Product>> GetProductsByIdsAsync(
            List<int> productIds, CancellationToken cancellationToken)
            => throw new InvalidOperationException(
                "Repository should not be called.");

        public Task SaveOrderAsync(
            Order order, CancellationToken cancellationToken)
            => throw new InvalidOperationException(
                "Repository should not be called.");
    }

    private sealed class FakeOrderRepository : IOrderRepository
    {
        private readonly decimal _productPrice;
        private readonly decimal _creditLimit;
        public Product? Product { get; private set; }
        public FakeOrderRepository(
            decimal productPrice = 50000,
            decimal creditLimit = 500000)
        {
            _productPrice = productPrice;
            _creditLimit = creditLimit;
        }

        public bool OrderSaved { get; private set; }

        public Task<Customer?> GetCustomerByIdAsync(
            int customerId, CancellationToken cancellationToken)
        {
            return Task.FromResult<Customer?>(new Customer
            {
                Id = 1,
                Name = "Ganesh",
                Email = "ganesh@gmail.com",
                IsActive = true,
                CreditLimit = _creditLimit,
                CurrentBalance = 0
            });
        }

        public Task<List<Product>> GetProductsByIdsAsync(
            List<int> productIds, CancellationToken cancellationToken)
        {
            Product = new Product
            {
                Id = 1,
                Name = "Laptop",
                Price = _productPrice,
                StockQuantity = 10,
                IsAvailable = true
            };
            return Task.FromResult(new List<Product>
            {
                Product
            });
        }

        public Task SaveOrderAsync(
            Order order, CancellationToken cancellationToken)
        {
            OrderSaved = true;
            order.Id = 1;
            return Task.CompletedTask;
        }
    }
}
