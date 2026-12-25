using Microsoft.AspNetCore.Http;
using Microsoft.Azure.Functions.Worker;

namespace QuotesBff;

/// <summary>
/// The only HTTP trigger. It is anonymous because a browser cannot keep a function
/// key secret; what may pass is decided by <see cref="QuotesProxy"/>.
/// </summary>
public sealed class QuotesProxyFunction(QuotesProxy proxy)
{
    [Function("QuotesProxy")]
    public Task Run(
        [HttpTrigger(AuthorizationLevel.Anonymous, "get", "post", "put", "delete", Route = "{*path}")]
        HttpRequest request) =>
        proxy.HandleAsync(request.HttpContext);
}
