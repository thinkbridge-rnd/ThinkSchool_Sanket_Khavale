using System.Net;
using System.Text;
using Azure.Core;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

namespace QuotesBff.Tests;

/// <summary>Plays the Quotes API: records what the proxy sends and returns a chosen answer.</summary>
internal sealed class FakeApi : HttpMessageHandler, IHttpClientFactory
{
    public List<(string Method, string Url, Dictionary<string, string> Headers, string Body)> Requests { get; } = [];

    public Func<CancellationToken, Task<HttpResponseMessage>> Answer { get; set; } =
        _ => Task.FromResult(Json(HttpStatusCode.OK, """{"items":[]}"""));

    public static HttpResponseMessage Json(HttpStatusCode status, string body) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

    protected override async Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var headers = request.Headers
            .Concat(request.Content?.Headers.AsEnumerable() ?? [])
            .ToDictionary(h => h.Key, h => string.Join(", ", h.Value), StringComparer.OrdinalIgnoreCase);
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
        Requests.Add((request.Method.Method, request.RequestUri!.ToString(), headers, body));
        return await Answer(cancellationToken);
    }
}

internal sealed class FakeCredential : TokenCredential
{
    public const string Signature = "service-signature";

    /// <summary>An unsigned test token with the claims the log line reads.</summary>
    public static readonly string Token = "e30." + Convert.ToBase64String(Encoding.UTF8.GetBytes(
        """{"aud":"api-id","oid":"identity-id","roles":["Quotes.Read.All"]}""")).TrimEnd('=') + "." + Signature;

    public int Calls { get; private set; }
    public string[] Scopes { get; private set; } = [];
    public Exception? Failure { get; set; }

    public override AccessToken GetToken(TokenRequestContext context, CancellationToken cancellationToken)
    {
        Calls++;
        Scopes = context.Scopes;
        return Failure is null ? new AccessToken(Token, new DateTimeOffset(2030, 1, 1, 0, 0, 0, TimeSpan.Zero)) : throw Failure;
    }

    public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext context, CancellationToken cancellationToken) =>
        ValueTask.FromResult(GetToken(context, cancellationToken));
}

/// <summary>Collects every log line, including exception text, to prove that no secret is written.</summary>
internal sealed class LogSink
{
    public List<string> Lines { get; } = [];
    public string All => string.Join('\n', Lines);

    public ILogger<T> For<T>() => new Logger<T>(this);

    private sealed class Logger<T>(LogSink sink) : ILogger<T>
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter) =>
            sink.Lines.Add($"{level}: {formatter(state, exception)} {exception}");
    }
}

internal sealed class ProxyHarness
{
    public FakeApi Api { get; } = new();
    public FakeCredential Credential { get; } = new();
    public LogSink Log { get; } = new();

    public async Task<(int Status, string Body, IHeaderDictionary Headers)> SendAsync(
        string method, string path, string query = "", string? body = null,
        string? contentType = "application/json", bool sendContentLength = true,
        params (string Name, string[] Values)[] headers)
    {
        var options = new BffOptions(
            new Uri("https://api.example"), "api://api-id/.default", Guid.Empty.ToString());
        var proxy = new QuotesProxy(
            Api, new ServiceTokenProvider(Credential, options, Log.For<ServiceTokenProvider>()),
            options, Log.For<QuotesProxy>());

        var context = new DefaultHttpContext();
        context.Request.Method = method;
        context.Request.Path = new PathString(path);
        context.Request.QueryString = new QueryString(query);
        context.Response.Body = new MemoryStream();

        if (body is not null)
        {
            var bytes = Encoding.UTF8.GetBytes(body);
            context.Request.Body = new MemoryStream(bytes);
            context.Request.ContentType = contentType;
            context.Request.ContentLength = sendContentLength ? bytes.Length : null;
        }

        foreach (var (name, values) in headers)
        {
            context.Request.Headers[name] = values;
        }

        await proxy.HandleAsync(context);

        context.Response.Body.Position = 0;
        return (context.Response.StatusCode,
            await new StreamReader(context.Response.Body).ReadToEndAsync(), context.Response.Headers);
    }
}
