using System.IdentityModel.Tokens.Jwt;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using QuotesApi.Auth;
using Microsoft.AspNetCore.Authorization;
using QuotesApi.Authorization;

namespace QuotesApi.Infrastructure;

public static class AuthenticationExtensions
{
    private const string InternalScheme =
        JwtBearerDefaults.AuthenticationScheme;

    private const string EntraScheme = "Entra";
    private const string SmartScheme = "Smart";

    public static WebApplicationBuilder AddJwtAuthentication(
        this WebApplicationBuilder builder)
    {
        builder.Services.AddOptions<JwtOptions>()
            .Bind(builder.Configuration.GetSection(JwtOptions.SectionName))
            .ValidateDataAnnotations()
            .ValidateOnStart();

        builder.Services.AddSingleton<TokenService>();

        var tenantId = builder.Configuration["Entra:TenantId"]
            ?? throw new InvalidOperationException("Entra:TenantId is missing.");

        var audience = builder.Configuration["Entra:Audience"]
            ?? throw new InvalidOperationException("Entra:Audience is missing.");

        var authority =
            $"https://login.microsoftonline.com/{tenantId}/v2.0";

        builder.Services.AddAuthentication(options =>
        {
            options.DefaultScheme = SmartScheme;
            options.DefaultChallengeScheme = SmartScheme;
        })
        .AddPolicyScheme(SmartScheme, SmartScheme, options =>
        {
            options.ForwardDefaultSelector = context =>
            {
                var authorization =
                    context.Request.Headers.Authorization.ToString();

                if (!authorization.StartsWith(
                    "Bearer ", StringComparison.OrdinalIgnoreCase))
                {
                    return InternalScheme;
                }

                var token = authorization["Bearer ".Length..].Trim();

                try
                {
                    var jwt = new JwtSecurityTokenHandler()
                        .ReadJwtToken(token);

                    return jwt.Issuer.StartsWith(
                        authority,
                        StringComparison.OrdinalIgnoreCase)
                        ? EntraScheme
                        : InternalScheme;
                }
                catch
                {
                    return InternalScheme;
                }
            };
        })
        .AddJwtBearer(InternalScheme)
        .AddJwtBearer(EntraScheme, options =>
        {
            options.Authority = authority;
            options.Audience = audience;
            options.MapInboundClaims = false;

            options.TokenValidationParameters =
                new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidIssuer = authority,
                    ValidateAudience = true,
                    ValidAudience = audience,
                    ValidateLifetime = true,
                    ClockSkew = TimeSpan.Zero
                };
        });

        builder.Services.AddOptions<JwtBearerOptions>(EntraScheme)
            .Configure<IHttpClientFactory>((options, httpClientFactory) =>
            {
                options.Backchannel = httpClientFactory.CreateClient(
                    HttpResilienceExtensions.ResilientClientName);
            });

        builder.Services
            .AddOptions<JwtBearerOptions>(InternalScheme)
            .Configure<IOptions<JwtOptions>>((bearer, jwt) =>
            {
                bearer.MapInboundClaims = false;

                bearer.TokenValidationParameters =
                    new TokenValidationParameters
                    {
                        ValidateIssuer = true,
                        ValidIssuer = jwt.Value.Issuer,
                        ValidateAudience = true,
                        ValidAudience = jwt.Value.Audience,
                        ValidateIssuerSigningKey = true,
                        IssuerSigningKey =
                            TokenService.CreateSigningKey(jwt.Value.Key),
                        ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
                        ValidateLifetime = true,
                        ClockSkew = TimeSpan.Zero
                    };
            });

        builder.Services.AddAuthorization(options =>
        {
            options.AddPolicy("can-edit-quotes", policy =>
                policy.RequireAssertion(context =>
                    context.User.Claims
                        .Where(claim => claim.Type is "scope" or "scp")
                        .SelectMany(claim => claim.Value.Split(
                            ' ',
                            StringSplitOptions.RemoveEmptyEntries))
                        .Contains("quotes.write", StringComparer.Ordinal)));

            options.AddPolicy("can-delete-own-quote", policy =>
                policy.AddRequirements(new CanDeleteOwnQuoteRequirement()));
        });

        builder.Services.AddSingleton<IAuthorizationHandler, CanDeleteOwnQuoteHandler>();

        return builder;
    }
}