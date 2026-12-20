
using Microsoft.EntityFrameworkCore;
using OrderRefactoring_1.Data;
using OrderRefactoring_1.Repositories;
using OrderRefactoring_1.Services;
using OrderRefactoring_1.Services.Coupons;
using OrderRefactoring_1.Services.Shipping;


var builder = WebApplication.CreateBuilder(args);

// Register Controllers
builder.Services.AddControllers();

// Configure SQLite Database
builder.Services.AddDbContext<ApplicationDbContext>(options =>
    options.UseSqlite(
        builder.Configuration.GetConnectionString("DefaultConnection")));

// Register Repository
builder.Services.AddScoped<IOrderRepository, OrderRepository>();

// Register Coupon Strategies
builder.Services.AddSingleton<ICouponDiscountStrategy, Save10CouponDiscountStrategy>();
builder.Services.AddSingleton<ICouponDiscountStrategy, Save5CouponDiscountStrategy>();
builder.Services.AddSingleton<ICouponDiscountStrategy, WelcomeCouponDiscountStrategy>();

// Register Shipping Charge Strategies
builder.Services.AddSingleton<IShippingChargeStrategy, ExpressShippingChargeStrategy>();
builder.Services.AddSingleton<IShippingChargeStrategy, StandardShippingChargeStrategy>();

// Register Order Service
builder.Services.AddScoped<IOrderService, OrderService>();

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

var app = builder.Build();

// Seed development test data
if (app.Environment.IsDevelopment())
{
    using (var scope = app.Services.CreateScope())
    {
        var db = scope.ServiceProvider
            .GetRequiredService<ApplicationDbContext>();

        await SeedData.InitializeAsync(db);
    }
}

// Configure Middleware
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseHttpsRedirection();

app.MapControllers();

app.Run();

public partial class Program { }
