# REFACTOR NOTES – Order Refactoring

**Project:** Order Refactoring  
**Framework:** ASP.NET Core 10  
**Language:** C#  
**Database:** SQLite  
**ORM:** Entity Framework Core  

## Identified Code Smells

### 1. God Method

**Original Problem:**
- The method was too long and had all the logic in one place.
- Business logic, API handling, and database operations were written in a single method.

**Consequence:**
- The code was difficult to understand, debug, and maintain.
- Making changes or adding new features was difficult.

**Intended Fix:**
- Move business logic into separate methods.
- Divide the large method into smaller and meaningful methods.

### 2. God Controller

**Original Problem:**
- `OrderController` was responsible for almost the entire order-processing workflow.

**Consequence:**
- The controller had too many responsibilities.
- The code became difficult to manage and maintain.

**Intended Fix:**
- Keep the controller responsible for handling HTTP requests and responses.
- Move business logic into `OrderService` and database operations into `OrderRepository`.

### 3. Business Logic Inside Controller

**Original Problem:**
- Customer validation, product availability, coupon discounts, tax, shipping, and credit-limit calculations were written inside the controller.

**Consequence:**
- Business logic was mixed with API code.
- Reusing and testing business logic separately was difficult.

**Intended Fix:**
- Move all business rules and calculations into `OrderService`.

### 4. Direct Database Access from Controller

**Original Problem:**
- The controller directly used `ApplicationDbContext` to get customers and products, create orders, and update inventory.

**Consequence:**
- The controller was directly connected to Entity Framework Core.
- Changing database operations and testing the controller became difficult.

**Intended Fix:**
- Create `IOrderRepository` and `OrderRepository` to handle database operations separately.

### 5. Tight Coupling

**Original Problem:**
- HTTP handling, business logic, and database operations were mixed in the same class.

**Consequence:**
- A change in one part could affect other parts of the application.
- The code was difficult to modify.

**Intended Fix:**
- Use interfaces and Dependency Injection.
- Separate the Controller, Service, and Repository layers.

### 6. Empty Catch Blocks

**Original Problem:**
- The original code contained empty catch blocks around database operations.

**Consequence:**
- Errors were ignored without showing useful information.
- Finding and fixing problems became difficult.

**Intended Fix:**
- Remove empty catch blocks.
- Handle expected errors properly and log useful error information.

### 7. Synchronous Database Operations in an Async Method

**Original Problem:**
- The controller method was asynchronous, but database operations used synchronous methods such as `FirstOrDefault`, `ToList`, and `SaveChanges`.

**Consequence:**
- Database operations could block the application while waiting for results.
- Application performance could decrease when many requests arrived.

**Intended Fix:**
- Use asynchronous methods such as `FirstOrDefaultAsync`, `ToListAsync`, and `SaveChangesAsync`.
- Use CancellationToken to support request cancellation.

### 8. Repeated Database Queries Inside Loops

**Original Problem:**
- Product details were fetched separately inside the order-item loop.

**Consequence:**
- The application made unnecessary database requests.
- Processing orders with multiple products could become slower.

**Intended Fix:**
- Fetch all required products in one database query.
- Use a dictionary to find products easily.

### 9. Off-by-One Stock Validation Bug

**Original Problem:**
- The original stock validation used this condition:

```csharp
if (line.Quantity > product.StockQuantity + 1)
```

**Consequence:**
- The application could allow a customer to order one extra product beyond the available stock.

**Intended Fix:**
- Correct the condition:

```csharp
if (line.Quantity > product.StockQuantity)
```

- This ensures that customers cannot order more products than are available.

### 10. Potential Null Reference Exceptions

**Original Problem:**
- The code used values such as `customer.Email.Trim()` and `request.ShippingAddress!.Trim()` without proper null checking.

**Consequence:**
- If a value was null, the application could generate a runtime error.

**Intended Fix:**
- Check for null values before using customer email and shipping address.

### 11. Anonymous API Response

**Original Problem:**
- The controller returned an anonymous object containing order details and calculated values.

**Consequence:**
- The response structure was difficult to reuse and maintain.
- Managing API response properties became difficult.

**Intended Fix:**
- Create `CreateOrderResponse` and `OrderItemResponse` DTO classes.
- Return a strongly typed response from the API.

### 12. Multiple Database Save Operations

**Original Problem:**
- The original code saved the order, inventory changes, and customer balance separately.

**Consequence:**
- If one database operation failed, some changes might be saved while others were not.
- This could create incorrect order or inventory data.

**Intended Fix:**
- Save the order, inventory, and customer balance changes together using one `SaveChangesAsync` operation.

### 13. Duplicate Stock Validation

**Original Problem:**
- Stock availability was checked more than once in the original code.

**Consequence:**
- The same validation logic was repeated.
- Maintaining and updating the validation became difficult.

**Intended Fix:**
- Keep stock validation in one place inside `OrderService`.

### 14. Poor Exception Handling

**Original Problem:**
- Different errors were not handled properly in the original implementation.

**Consequence:**
- It was difficult to identify whether an error was caused by invalid input, missing data, or a database problem.

**Intended Fix:**
- Use proper exception handling for different error types.
- Log errors when required and allow unexpected errors to reach centralized error handling.

### 15. Hardcoded Business Rules

**Original Problem:**
- Coupon discounts, tax percentage, shipping charges, and credit-limit rules were written directly inside the large controller method.

**Consequence:**
- Changing business rules required modifying the large controller method.
- This increased the chance of introducing errors.

**Intended Fix:**
- Move business rules and calculations into `OrderService`.
- Keep the code organized so that future changes are easier.

### 16. Hardcoded Shipping Rules in `OrderService`

**Original Problem:**
- Shipping charges were calculated with an `if / else if / else` block and three constants (`ExpressShipping`, `StandardShipping`, `FreeShippingLimit`) inside `CreateOrderAsync`.

**Consequence:**
- Every new delivery option or shipping rule change required modifying `OrderService`.
- The free-shipping rule depended on branch order and was easy to break.

**Fix Applied:**
- Introduced `IShippingChargeStrategy` with `ExpressShippingChargeStrategy` and `StandardShippingChargeStrategy` in `Services/Shipping`, following the same pattern as the coupon strategies.
- `OrderService` depends only on `IEnumerable<IShippingChargeStrategy>` (injected via DI) and selects the strategy by `DeliveryType`, using the shared `DeliveryTypes` keys.
- An unregistered delivery type throws `InvalidOperationException` with a clear message.
- Existing behavior is preserved: Express is always 199; Standard is free when the pre-discount subtotal is 2000 or more, otherwise 79. The `ExpressDelivery` API field is unchanged.

---

## Refactoring Architecture

The application is divided into three main layers:

**1. Controller Layer**
- Handles API requests and responses.
- Calls the service layer.
- Returns appropriate HTTP status codes.

**2. Service Layer**
- Handles order business logic.
- Validates customer and product details.
- Calculates subtotal, discount, tax, shipping, and grand total.
- Checks customer credit limits.
- Updates inventory and customer balance.

**3. Repository Layer**
- Handles database operations.
- Retrieves customer and product details.
- Saves order information.
- Uses asynchronous database methods.

---

## Testing Status

| Testing | Status |
|---|---|
| Project Build | Completed |
| SQLite Database Connection | Completed |
| Database Migration | Completed |
| Postman API Testing | Completed |
| Successful Order Creation | Completed |
| Customer Validation | Tested |
| Credit Limit Validation | Tested |
| Unit Tests (8) | Completed |
| Integration Test (1) | Completed |

---

## Conclusion

The original Order Management API had many problems because all the business logic and database operations were written inside one controller method.

After refactoring, the application uses Controller, Service, and Repository layers. This makes the code easier to understand, maintain, test, and update.

SQLite and Entity Framework Core are used for database operations. The application also uses Dependency Injection, asynchronous methods, proper validation, and strongly typed API responses.

Manual testing using Postman confirmed that the API can successfully create an order.