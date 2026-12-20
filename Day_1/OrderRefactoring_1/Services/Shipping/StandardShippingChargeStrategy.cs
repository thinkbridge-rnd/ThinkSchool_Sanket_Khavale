namespace OrderRefactoring_1.Services.Shipping
{
    public class StandardShippingChargeStrategy : IShippingChargeStrategy
    {
        private const decimal StandardShipping = 79m;
        private const decimal FreeShippingLimit = 2000m;

        public string DeliveryType => DeliveryTypes.Standard;

        public decimal CalculateShipping(decimal subTotal)
        {
            return subTotal >= FreeShippingLimit ? 0m : StandardShipping;
        }
    }
}
