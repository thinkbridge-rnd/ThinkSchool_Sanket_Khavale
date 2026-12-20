namespace OrderRefactoring_1.Services.Shipping
{
    public interface IShippingChargeStrategy
    {
        string DeliveryType { get; }

        decimal CalculateShipping(decimal subTotal);
    }
}
