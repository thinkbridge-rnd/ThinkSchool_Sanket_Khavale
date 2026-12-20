# AI Reflection – Day 1
## Real AI-Assisted Development

### 1. Claude Code Experience

I used Claude Code to refactor the coupon logic in `OrderService` using the Strategy Design Pattern. The original implementation handled coupon processing inside the service. Claude helped separate this logic into individual strategies: Save10, Save5, and Welcome. This made the code easier to maintain and extend.

During the resubmission, I also worked on the hardcoded shipping logic. Claude Code helped identify the opportunity to apply the Strategy Pattern. I introduced `IShippingChargeStrategy`, `ExpressShippingChargeStrategy`, and `StandardShippingChargeStrategy`. This separated shipping calculations from `OrderService`.

I learned that AI-generated code requires careful review. I checked strategy selection, shipping calculations, and existing business rules.

### 2. GitHub Copilot Experience

I used GitHub Copilot to help generate unit tests for order quantity validation. I tested three scenarios: negative quantity, zero quantity, and positive quantity. All three tests passed.

One issue in the initial suggestions was the use of NUnit-style syntax, even though my project uses xUnit. I reviewed and adapted the tests using xUnit attributes and assertions such as `Fact`, `ThrowsAsync`, and `Equal`.

### 3. My Comparison and Learning

Claude Code was more useful for understanding and refactoring larger sections of code, while GitHub Copilot helped with repetitive unit tests.

If I had to debug a production issue at 2 AM IST, I would use Claude Code to investigate complex code and Copilot to assist with targeted fixes and tests.

This experience taught me that AI can improve development speed, but reviewing every diff, understanding the code, and testing changes remain the developer's responsibility.