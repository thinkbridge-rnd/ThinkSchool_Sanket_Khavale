using Azure.Core;
using Azure.Identity;
using Microsoft.Azure.Functions.Worker.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using QuotesBff;

var builder = FunctionsApplication.CreateBuilder(args);
builder.ConfigureFunctionsWebApplication();

// Fails at startup when a setting is missing or unsafe. None of these is a secret.
var options = BffOptions.From(builder.Configuration.GetSection(BffOptions.SectionName));
builder.Services.AddSingleton(options);

// Managed Identity only: no client secret, and no fallback to another credential.
builder.Services.AddSingleton<TokenCredential>(new ManagedIdentityCredential(
    ManagedIdentityId.FromUserAssignedClientId(options.ManagedIdentityClientId)));

builder.Services.AddSingleton<ServiceTokenProvider>();
builder.Services.AddSingleton<QuotesProxy>();
builder.Services
    .AddHttpClient(QuotesProxy.HttpClientName, client => client.Timeout = QuotesProxy.UpstreamTimeout)
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
    {
        // The proxy talks to one API. It must never be redirected elsewhere or keep cookies.
        AllowAutoRedirect = false,
        UseCookies = false
    });

builder.Build().Run();
