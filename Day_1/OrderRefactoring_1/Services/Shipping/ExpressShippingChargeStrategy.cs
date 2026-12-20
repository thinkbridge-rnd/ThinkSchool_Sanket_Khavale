namespace OrderRefactoring_1.Services.Shipping
{
    public class ExpressShippingChargeStrategy : IShippingChargeStrategy
    {
        private const decimal ExpressShipping = 199m;

        public string DeliveryType => DeliveryTypes.Express;

        public decimal CalculateShipping(decimal subTotal)
        {
            return ExpressShipping;
        }
    }
}
