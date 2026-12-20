using OrderRefactoring_1.DTOs;
using OrderRefactoring_1.Models;
using OrderRefactoring_1.Repositories;
using OrderRefactoring_1.Services.Coupons;
using OrderRefactoring_1.Services.Shipping;

namespace OrderRefactoring_1.Services
{
    public class OrderService : IOrderService
    {
        private readonly IOrderRepository _repository;
        private readonly ILogger<OrderService> _logger;
        private readonly IEnumerable<ICouponDiscountStrategy> _couponDiscountStrategies;
        private readonly IEnumerable<IShippingChargeStrategy> _shippingChargeStrategies;
        private const decimal TaxRate = 0.18m;
        private const decimal MaximumOrderAmount = 1000000m;

        public OrderService(
            IOrderRepository repository,
            ILogger<OrderService> logger,
            IEnumerable<ICouponDiscountStrategy> couponDiscountStrategies,
            IEnumerable<IShippingChargeStrategy> shippingChargeStrategies)
        {
            _repository = repository;
            _logger = logger;
            _couponDiscountStrategies = couponDiscountStrategies;
            _shippingChargeStrategies = shippingChargeStrategies;
        }

        public async Task<CreateOrderResponse> CreateOrderAsync(
            CreateOrderRequest request,
            CancellationToken cancellationToken)
        {
            // 1. Validate request
            if (request == null)
                throw new ArgumentException("Request is required.");

            if (request.CustomerId <= 0)
                throw new ArgumentException(
                    "Customer id is not valid.");

            if (request.Items == null || request.Items.Count == 0)
                throw new ArgumentException(
                    "At least one item must be supplied.");

            if (string.IsNullOrWhiteSpace(request.ShippingAddress))
                throw new ArgumentException(
                    "Shipping address is required.");

            var shipTo = request.ShippingAddress.Trim();

            if (shipTo.Length < 8)
                throw new ArgumentException(
                    "Shipping address is too short.");

            if (shipTo.Length > 250)
                throw new ArgumentException(
                    "Shipping address is too long.");

            if (request.Items.Any(x =>
                x.ProductId <= 0 || x.Quantity <= 0))
            {
                throw new ArgumentException(
                    "Product ID and quantity must be valid.");
            }

            cancellationToken.ThrowIfCancellationRequested();

            // 2. Get customer
            var customer = await _repository.GetCustomerByIdAsync(
                request.CustomerId,
                cancellationToken);

            if (customer == null)
                throw new KeyNotFoundException(
                    "Customer was not found.");

            if (!customer.IsActive)
                throw new InvalidOperationException(
                    "Customer account is inactive.");

            // Corrected null-safe email validation
            if (string.IsNullOrWhiteSpace(customer.Email))
                throw new ArgumentException(
                    "Customer email is missing.");

            if (customer.CurrentBalance > customer.CreditLimit)
                throw new InvalidOperationException(
                    "Customer credit limit exceeded.");

            // 3. Combine duplicate product requests
            var requestedItems = request.Items
                .GroupBy(x => x.ProductId)
                .Select(g => new
                {
                    ProductId = g.Key,
                    Quantity = g.Sum(x => x.Quantity)
                })
                .ToList();

            var productIds = requestedItems
                .Select(x => x.ProductId)
                .ToList();

            // 4. Fetch all products in one query
            var products = await _repository.GetProductsByIdsAsync(
                productIds,
                cancellationToken);

            var productLookup = products.ToDictionary(x => x.Id);

            if (productLookup.Count != productIds.Count)
                throw new KeyNotFoundException(
                    "One or more products do not exist.");

            decimal subTotal = 0;
            int itemCount = 0;

            var orderItems = new List<OrderItem>();
            var productNames = new List<string>();

            // 5. Validate products and calculate subtotal
            foreach (var line in requestedItems)
            {
                var product = productLookup[line.ProductId];

                if (!product.IsAvailable)
                    throw new InvalidOperationException(
                        product.Name + " is currently unavailable.");

                // Fixed off-by-one bug
                if (line.Quantity > product.StockQuantity)
                    throw new InvalidOperationException(
                        "Not enough stock for " + product.Name + ".");

                if (product.Price <= 0)
                    throw new InvalidOperationException(
                        "Product price is not configured for " +
                        product.Name + ".");

                decimal lineTotal = product.Price * line.Quantity;

                subTotal += lineTotal;
                itemCount += line.Quantity;

                orderItems.Add(new OrderItem
                {
                    ProductId = product.Id,
                    Product = product,
                    Quantity = line.Quantity,
                    UnitPrice = product.Price,
                    LineTotal = lineTotal
                });

                productNames.Add(product.Name);
            }
            // 6. Validate order amount
            if (subTotal <= 0)
                throw new ArgumentException(
                    "Order amount must be positive.");

            if (subTotal > MaximumOrderAmount)
                throw new ArgumentException(
                    "Order amount is above the allowed limit.");

            // 7. Calculate coupon discount
            decimal discountAmount = 0;
            var warnings = new List<string>();

            if (!string.IsNullOrWhiteSpace(request.CouponCode))
            {
                var coupon = request.CouponCode.Trim().ToUpperInvariant();
                var strategy = _couponDiscountStrategies
                    .FirstOrDefault(x => x.CouponCode == coupon);

                if (strategy == null)
                {
                    warnings.Add("Coupon code is not valid.");
                }
                else
                {
                    discountAmount = strategy.CalculateDiscount(
                        subTotal,
                        customer);
                }
            }

            discountAmount = Math.Clamp(
                discountAmount, 0, subTotal);

            // 8. Calculate tax
            decimal taxableAmount = subTotal - discountAmount;

            decimal taxAmount = taxableAmount * TaxRate;

            // 9. Calculate shipping
            var deliveryType = request.ExpressDelivery
                ? DeliveryTypes.Express
                : DeliveryTypes.Standard;

            var shippingStrategy = _shippingChargeStrategies
                .FirstOrDefault(x => x.DeliveryType == deliveryType)
                ?? throw new InvalidOperationException(
                    $"No shipping strategy is registered for delivery type '{deliveryType}'.");

            decimal shipping = shippingStrategy.CalculateShipping(subTotal);

            // 10. Calculate final total
            decimal total = taxableAmount + taxAmount + shipping;

            // 11. Check available customer credit
            decimal availableCredit =
                customer.CreditLimit - customer.CurrentBalance;

            if (total > availableCredit)
            {
                throw new InvalidOperationException(
                    "Order exceeds available customer credit.");
            }

            // 12. Create order
            var now = DateTime.UtcNow;

            foreach (var line in requestedItems)
            {
                var product = productLookup[line.ProductId];
                product.StockQuantity -= line.Quantity;
            }

            var order = new Order
            {
                CustomerId = customer.Id,
                Customer = customer,
                CreatedOn = now,
                Status = "Pending",
                ShippingAddress = shipTo,
                SubTotal = subTotal,
                Discount = discountAmount,
                Tax = taxAmount,
                ShippingCharge = shipping,
                GrandTotal = total,
                Notes = request.Notes ?? "",
                Items = orderItems
            };

            // 13. Update customer balance
            customer.CurrentBalance += total;
            availableCredit = customer.CreditLimit - customer.CurrentBalance;

            // 14. Save all changes together
            await _repository.SaveOrderAsync(
                order,
                cancellationToken);

            // 15. Log successful order
            _logger.LogInformation(
                "Order {OrderId} created for customer {CustomerId}",
                order.Id,
                customer.Id);

            // 16. Return strongly typed response
            return new CreateOrderResponse
            {
                Success = true,

                Message = warnings.Count > 0
                    ? "Order created successfully. Some optional information was ignored."
                    : "Order created successfully.",

                OrderId = order.Id,
                CustomerId = customer.Id,
                CustomerName = customer.Name,
                CreatedOn = order.CreatedOn,
                Status = order.Status,
                ShippingAddress = order.ShippingAddress,

                Items = orderItems.Select(item =>
                    new OrderItemResponse
                    {
                        ProductId = item.ProductId,
                        ProductName = item.Product?.Name ?? "Unknown",
                        Quantity = item.Quantity,
                        UnitPrice = item.UnitPrice,
                        LineTotal = item.LineTotal
                    }).ToList(),

                ItemCount = itemCount,
                ProductNames = productNames,

                SubTotal = subTotal,
                Discount = discountAmount,
                Tax = taxAmount,
                Shipping = shipping,
                GrandTotal = total,
                AvailableCredit = availableCredit
            };
        }
    }
}
