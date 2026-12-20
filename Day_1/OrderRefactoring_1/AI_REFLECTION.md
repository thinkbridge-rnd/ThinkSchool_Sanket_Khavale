# AI Reflection – Day 1
## Real AI-Assisted Development

### 1. Claude Code Experience

I used Claude Code to refactor coupon logic in `OrderService.CreateOrderAsync` using the Strategy Design Pattern. The coupon logic was separated into `Save10CouponDiscountStrategy`, `Save5CouponDiscountStrategy`, and `WelcomeCouponDiscountStrategy`.

During the shipping refactoring, I introduced `IShippingChargeStrategy`, `ExpressShippingChargeStrategy`, and `StandardShippingChargeStrategy`. This separated shipping calculations from the main service and made it easier to add new delivery rules.

I reviewed the strategy selection, discount calculations, and shipping conditions instead of accepting generated changes blindly.

### 2. GitHub Copilot Experience

I used GitHub Copilot to generate unit tests for negative, zero, and positive order quantities. One issue in its initial suggestions was the use of NUnit-style syntax, although the project uses xUnit. I corrected the tests using xUnit attributes and assertions such as `Fact`, `ThrowsAsync`, and `Equal`.

### 3. Additional Code Review and Improvement

During code review, I identified that product stock was being reduced inside the product-validation loop, before all order validations were completed. I moved the stock update in `OrderService.CreateOrderAsync` until after amount, coupon, tax, shipping, and customer credit validations. This avoids modifying tracked product entities before the order passes these checks.

I rebuilt and tested the project successfully after this correction.

### 4. My Comparison and Learning

Claude Code was more useful for larger refactoring tasks, while Copilot helped with focused unit tests. If I had to debug a production issue at 2 AM IST, I would reach for Claude Code first to investigate the problem, then use Copilot for targeted tests and fixes.

I learned that AI suggestions must be reviewed carefully. The developer remains responsible for understanding business rules, checking changes, and running tests.