namespace OrderRefactoring_1.DTOs;

public class CreateOrderRequest
{
    public int CustomerId { get; set; }
    public string? ShippingAddress { get; set; }
    public string? Notes { get; set; }
    public string? CouponCode { get; set; }
    public bool ExpressDelivery { get; set; }
    public List<CreateOrderLine>? Items { get; set; }
}

public class CreateOrderLine
{
    public int ProductId { get; set; }
    public int Quantity { get; set; }
}